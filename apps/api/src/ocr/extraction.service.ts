import { ConflictException, Inject, Injectable, Logger } from '@nestjs/common';
import { posix } from 'node:path';
import { and, asc, desc, eq, isNull, ne, sql } from 'drizzle-orm';
import { Document, documents, extractions, projects } from '@erp/db';
import { ExtractionConfidence, ExtractionPayload } from '@erp/shared';
import { DbService } from '../db/db.service';
import { StorageService } from '../documents/storage.service';
import { OCR_PROVIDER, OcrProvider } from './ocr.provider';

/** Tolerancia de cuadre base + IVA = total (redondeos al céntimo). */
const AMOUNT_TOLERANCE = 0.01;

/**
 * Referencia mínima a un documento: SIEMPRE con su empresa. Todas las
 * lecturas y escrituras del pipeline filtran por este `companyId` — nunca
 * por el contexto HTTP (`getCompanyId()`, que no existe en el worker) ni por
 * la empresa por defecto (`getDefaultCompanyId()`, que en multiempresa es la
 * última creada, no la del documento).
 */
export type ReferenciaDocumento = Pick<Document, 'id' | 'companyId'>;

function documentoDeEmpresa({ id, companyId }: ReferenciaDocumento) {
  return and(
    eq(documents.id, id),
    eq(documents.companyId, companyId),
    isNull(documents.deletedAt),
  );
}

@Injectable()
export class ExtractionService {
  private readonly logger = new Logger(ExtractionService.name);

  constructor(
    private readonly dbs: DbService,
    private readonly storage: StorageService,
    @Inject(OCR_PROVIDER) private readonly provider: OcrProvider,
  ) {}

  /** El pipeline solo está activo si el lector externo está configurado. */
  get enabled(): boolean {
    return this.provider.enabled;
  }

  get model(): string {
    return this.provider.model;
  }

  /**
   * Reclama de forma atómica el siguiente documento `subido` de cualquier
   * empresa y lo pasa a `procesando` en la misma sentencia.
   * `FOR UPDATE SKIP LOCKED` evita que dos workers (dos réplicas de la API o
   * dos ticks solapados) reclamen el mismo documento; la condición
   * `status = 'subido'` del UPDATE externo lo rechequea tras el bloqueo.
   * Devuelve la fila con su `companyId`, que a partir de aquí viaja explícito.
   */
  async reclamarSiguiente(): Promise<Document | undefined> {
    const [documento] = await this.dbs.db
      .update(documents)
      .set({ status: 'procesando', updatedAt: new Date() })
      .where(
        and(
          eq(documents.status, 'subido'),
          isNull(documents.deletedAt),
          sql`${documents.id} = (
            select d.id from documents d
            where d.status = 'subido' and d.deleted_at is null
            order by d.created_at, d.id
            limit 1
            for update skip locked
          )`,
        ),
      )
      .returning();
    return documento;
  }

  /** Un paso del worker: reclama y procesa. `false` si no había pendientes. */
  async procesarSiguiente(): Promise<boolean> {
    const documento = await this.reclamarSiguiente();
    if (!documento) return false;
    await this.procesar(documento);
    return true;
  }

  /**
   * Relanza la lectura de un documento ya autorizado por la bandeja de
   * validación (que comprueba la empresa del usuario). Solo lo pasa a
   * `procesando` si sigue siendo de esa empresa y no lo está leyendo ya otro.
   */
  async extract(referencia: ReferenciaDocumento): Promise<void> {
    const [documento] = await this.dbs.db
      .update(documents)
      .set({ status: 'procesando', updatedAt: new Date() })
      .where(
        and(documentoDeEmpresa(referencia), ne(documents.status, 'procesando')),
      )
      .returning();
    if (!documento) {
      throw new ConflictException({
        code: 'DOCUMENT_OCR_UNAVAILABLE',
        message: 'El documento no está disponible para su lectura',
      });
    }
    if (!(await this.procesar(documento))) {
      throw new ConflictException({
        code: 'DOCUMENT_OCR_UNAVAILABLE',
        message:
          'El documento cambió durante la lectura (borrado o reprocesado); no se ha guardado el resultado',
      });
    }
  }

  /**
   * Lee un documento ya reclamado (`procesando`) y guarda el resultado.
   * Lo mueve a `extraido` (o `error` si la lectura falla). Cada consulta
   * usa `document.companyId`; las escrituras exigen además que el documento
   * siga en `procesando` dentro de esa empresa. Devuelve `false` si el
   * documento cambió mientras se leía y el resultado se descartó.
   */
  private async procesar(document: Document): Promise<boolean> {
    const { companyId } = document;
    const enProceso = and(
      documentoDeEmpresa(document),
      eq(documents.status, 'procesando'),
    );
    try {
      this.assertStorageKeyDeEmpresa(document);
      const contenido = await this.storage.readBuffer(document.storageKey);
      const obras = await this.projectHintList(companyId);
      const result = await this.provider.leer({
        companyId,
        documentId: document.id,
        fileName: document.fileName,
        mimeType: document.mimeType,
        contenido,
        obras,
      });
      const warnings = [
        ...result.warnings,
        ...(await this.checkPayload(document, result.payload)),
      ];

      const guardada = await this.dbs.db.transaction(async (tx) => {
        // La extracción propone el tipo documental si el usuario no lo fijó
        const [actualizado] = await tx
          .update(documents)
          .set({
            status: 'extraido',
            docType: sql`coalesce(${documents.docType}, ${result.payload.docType}::doc_type)`,
            updatedAt: new Date(),
          })
          .where(enProceso)
          .returning({ id: documents.id });
        if (!actualizado) return false;
        await tx.insert(extractions).values({
          documentId: actualizado.id,
          model: this.model,
          payload: result.payload,
          confidence: result.confidence,
          warnings,
        });
        return true;
      });

      if (guardada) {
        this.logger.log(
          `Documento "${document.fileName}" extraído (${warnings.length} avisos)`,
        );
      } else {
        this.logger.warn(
          `Documento "${document.fileName}" cambió durante la lectura (borrado o reprocesado); se descarta el resultado`,
        );
      }
      return guardada;
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      this.logger.error(`Fallo al extraer "${document.fileName}": ${message}`);
      await this.dbs.db
        .update(documents)
        .set({ status: 'error', updatedAt: new Date() })
        .where(enProceso);
      throw err;
    }
  }

  /** El original debe estar bajo `documents/<companyId>/` de su empresa. */
  private assertStorageKeyDeEmpresa({ companyId, storageKey }: Document) {
    if (
      !storageKey.startsWith(`documents/${companyId}/`) ||
      storageKey.includes('\\') ||
      posix.normalize(storageKey) !== storageKey
    ) {
      throw new Error('El original no pertenece a la empresa del documento');
    }
  }

  /**
   * Validaciones de negocio sobre lo extraído. Son avisos para el humano que
   * valida, nunca bloquean: el original manda y el usuario corrige en la bandeja.
   */
  private async checkPayload(
    document: ReferenciaDocumento,
    payload: ExtractionPayload,
  ): Promise<string[]> {
    const warnings: string[] = [];
    const { baseAmount, vatAmount, totalAmount } = payload;

    if (baseAmount !== null && vatAmount !== null && totalAmount !== null) {
      const diff = Math.abs(baseAmount + vatAmount - totalAmount);
      if (diff > AMOUNT_TOLERANCE) {
        warnings.push(
          `Descuadre: base (${baseAmount.toFixed(2)} €) + IVA (${vatAmount.toFixed(2)} €) ` +
            `no suma el total (${totalAmount.toFixed(2)} €); difiere en ${diff.toFixed(2)} €`,
        );
      }
    }
    if (payload.issuerTaxId && !isValidSpanishTaxId(payload.issuerTaxId)) {
      warnings.push(
        `El NIF/CIF "${payload.issuerTaxId}" no supera la validación de dígito de control`,
      );
    }
    if (payload.issueDate) {
      const issued = new Date(`${payload.issueDate}T00:00:00Z`);
      if (Number.isNaN(issued.getTime())) {
        warnings.push(`Fecha de emisión no reconocida: "${payload.issueDate}"`);
      } else if (issued.getTime() > Date.now() + 86_400_000) {
        warnings.push(
          `La fecha de emisión (${payload.issueDate}) está en el futuro`,
        );
      }
    }
    if (payload.invoiceNumber && payload.issuerTaxId) {
      const duplicate = await this.findDuplicate(
        document,
        payload.invoiceNumber,
        payload.issuerTaxId,
      );
      if (duplicate) {
        warnings.push(
          `Posible duplicado: la factura "${payload.invoiceNumber}" de este emisor ` +
            `ya se leyó en el documento "${duplicate}"`,
        );
      }
    }
    return warnings;
  }

  /**
   * Misma clave natural (número + emisor) en otro documento ya extraído de
   * la MISMA empresa. Se compara en SQL sobre el `jsonb` en lugar de escanear
   * las 200 últimas lecturas, que dejaba fuera duplicados más antiguos.
   */
  private async findDuplicate(
    { id: documentId, companyId }: ReferenciaDocumento,
    invoiceNumber: string,
    issuerTaxId: string,
  ): Promise<string | null> {
    const [row] = await this.dbs.db
      .select({ fileName: documents.fileName })
      .from(extractions)
      .innerJoin(documents, eq(extractions.documentId, documents.id))
      .where(
        and(
          eq(documents.companyId, companyId),
          isNull(documents.deletedAt),
          // Se compara por documento, no por nombre: dos facturas distintas
          // pueden llegar ambas como "factura.pdf"
          ne(documents.id, documentId),
          sql`${extractions.payload}->>'invoiceNumber' = ${invoiceNumber}`,
          sql`${extractions.payload}->>'issuerTaxId' = ${issuerTaxId}`,
        ),
      )
      .orderBy(desc(extractions.createdAt))
      .limit(1);
    return row?.fileName ?? null;
  }

  /** Obras abiertas de la empresa del documento, como pista para el lector. */
  private async projectHintList(
    companyId: string,
  ): Promise<{ code: string; name: string }[]> {
    return this.dbs.db
      .select({ code: projects.code, name: projects.name })
      .from(projects)
      .where(and(eq(projects.companyId, companyId), isNull(projects.deletedAt)))
      .orderBy(asc(projects.code))
      .limit(50);
  }
}

/** Dígito de control de NIF, NIE y CIF españoles. */
export function isValidSpanishTaxId(raw: string): boolean {
  const id = raw.toUpperCase().replace(/[\s-]/g, '');

  const nif = /^(\d{8})([A-Z])$/.exec(id);
  if (nif) {
    return 'TRWAGMYFPDXBNJZSQVHLCKE'[Number(nif[1]) % 23] === nif[2];
  }

  const nie = /^([XYZ])(\d{7})([A-Z])$/.exec(id);
  if (nie) {
    const number = Number(`${'XYZ'.indexOf(nie[1])}${nie[2]}`);
    return 'TRWAGMYFPDXBNJZSQVHLCKE'[number % 23] === nie[3];
  }

  const cif = /^([ABCDEFGHJNPQRSUVW])(\d{7})([0-9A-J])$/.exec(id);
  if (cif) {
    const digits = cif[2];
    let sum = 0;
    for (let i = 0; i < digits.length; i++) {
      const digit = Number(digits[i]);
      // Posiciones impares (1-indexadas) se duplican y se suman sus cifras
      sum +=
        i % 2 === 0 ? ((digit * 2) % 10) + Math.floor((digit * 2) / 10) : digit;
    }
    const control = (10 - (sum % 10)) % 10;
    return cif[3] === String(control) || cif[3] === 'JABCDEFGHI'[control];
  }

  return false;
}

export type { ExtractionConfidence };
