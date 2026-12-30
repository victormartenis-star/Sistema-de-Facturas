import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { and, desc, eq, inArray, isNull, SQL } from 'drizzle-orm';
import {
  Document,
  Extraction,
  contacts,
  documents,
  extractions,
  projects,
} from '@erp/db';
import {
  DocStatus,
  ExtractionConfidence,
  ExtractionDto,
  ExtractionPayload,
  ExtractionValidateInput,
  ValidationItemDto,
  ValidationResultDto,
  extractionValidateSchema,
  hoyMadrid,
} from '@erp/shared';
import { DbService } from '../db/db.service';
import { InvoicesService } from '../invoices/invoices.service';
import { PurchaseOrdersService } from '../purchase-orders/purchase-orders.service';
import { DeliveryNotesService } from '../delivery-notes/delivery-notes.service';
import { exigirObraAccesible } from '../common/acceso-obra';
import { ExtractionService } from './extraction.service';

function documentoDeEmpresa(doc: Pick<Document, 'id' | 'companyId'>) {
  return and(
    eq(documents.id, doc.id),
    eq(documents.companyId, doc.companyId),
    isNull(documents.deletedAt),
  );
}

function toExtractionDto(row: Extraction): ExtractionDto {
  return {
    id: row.id,
    documentId: row.documentId,
    model: row.model,
    payload: row.payload as ExtractionPayload,
    confidence: row.confidence as ExtractionConfidence,
    warnings: (row.warnings as string[]) ?? [],
    createdAt: row.createdAt.toISOString(),
  };
}

@Injectable()
export class ValidationService {
  constructor(
    private readonly dbs: DbService,
    private readonly extraction: ExtractionService,
    private readonly invoices: InvoicesService,
    private readonly orders: PurchaseOrdersService,
    private readonly deliveryNotesSvc: DeliveryNotesService,
  ) {}

  /**
   * Bandeja de validación: documentos leídos por la IA pendientes de que un
   * humano confirme. Cada fila trae la última extracción y las sugerencias de
   * contacto (por NIF) y obra (por código) para que validar sea un clic.
   */
  async pending(status?: DocStatus): Promise<ValidationItemDto[]> {
    const companyId = await this.dbs.getCompanyId();
    const filters: SQL[] = [
      eq(documents.companyId, companyId),
      isNull(documents.deletedAt),
    ];
    filters.push(
      status
        ? eq(documents.status, status)
        : inArray(documents.status, ['extraido', 'procesando', 'error']),
    );

    const docs = await this.dbs.db
      .select()
      .from(documents)
      .where(and(...filters))
      .orderBy(desc(documents.createdAt));
    if (docs.length === 0) return [];

    const latest = await this.latestByDocument(
      companyId,
      docs.map((d) => d.id),
    );
    const items: ValidationItemDto[] = [];

    for (const doc of docs) {
      const row = latest.get(doc.id);
      const payload = row ? (row.payload as ExtractionPayload) : null;
      const contact = payload?.issuerTaxId
        ? await this.findContactByTaxId(companyId, payload.issuerTaxId)
        : null;
      const project = payload?.projectHint
        ? await this.findProjectByHint(companyId, payload.projectHint)
        : null;
      const order =
        payload?.docType === 'albaran' && contact
          ? await this.findMatchingOrder(
              contact.id,
              project?.id,
              payload.totalAmount ?? payload.baseAmount,
            )
          : null;

      items.push({
        documentId: doc.id,
        fileName: doc.fileName,
        mimeType: doc.mimeType,
        fileSize: doc.fileSize,
        status: doc.status,
        projectId: doc.projectId,
        createdAt: doc.createdAt.toISOString(),
        extraction: row ? toExtractionDto(row) : null,
        suggestedContactId: contact?.id ?? null,
        suggestedContactName: contact?.legalName ?? null,
        suggestedProjectId: project?.id ?? null,
        suggestedProjectCode: project?.code ?? null,
        suggestedOrderId: order?.id ?? null,
        suggestedOrderNumber: order?.orderNumber ?? null,
      });
    }
    return items;
  }

  /** Relanza la lectura de un documento (por ejemplo tras un error). */
  async reprocess(documentId: string): Promise<void> {
    const doc = await this.findDocument(documentId);
    if (!this.extraction.enabled) {
      throw new BadRequestException({
        code: 'AI_NOT_CONFIGURED',
        message:
          'El pipeline OCR/IA está desactivado: falta ANTHROPIC_API_KEY en el .env',
      });
    }
    await this.extraction.extract(doc);
  }

  /**
   * El humano confirma lo leído. Marca el documento como validado y, si se
   * pide, crea la factura de compra en borrador con los datos corregidos.
   */
  async validate(
    documentId: string,
    input: ExtractionValidateInput,
  ): Promise<ValidationResultDto> {
    const doc = await this.findDocument(documentId);
    const data = extractionValidateSchema.parse(input);
    // La FK de `project_id` no comprueba la empresa: sin esto se podía colgar
    // el documento (y la factura/albarán) de una obra de otra empresa.
    if (data.projectId) await exigirObraAccesible(this.dbs, data.projectId);
    const [latest] = await this.dbs.db
      .select()
      .from(extractions)
      .where(eq(extractions.documentId, doc.id))
      .orderBy(desc(extractions.createdAt))
      .limit(1);
    if (!latest) {
      throw new BadRequestException({
        code: 'OCR_READING_MISSING',
        message: 'Este documento todavía no tiene ninguna lectura de la IA',
      });
    }
    const payload = latest.payload as ExtractionPayload;

    let invoiceId: string | null = null;
    if (data.createInvoice) {
      invoiceId = await this.createInvoiceFrom(doc, payload, data);
    }
    let deliveryNoteId: string | null = null;
    if (data.createDeliveryNote) {
      deliveryNoteId = await this.createDeliveryNoteFrom(doc, payload, data);
    }

    await this.dbs.db
      .update(documents)
      .set({
        status: 'validado',
        ...(data.projectId !== undefined && { projectId: data.projectId }),
        updatedAt: new Date(),
      })
      .where(documentoDeEmpresa(doc));

    const messages: string[] = ['Documento validado'];
    if (invoiceId) messages.push('factura creada en borrador');
    if (deliveryNoteId) messages.push('albarán creado');

    return {
      documentId,
      status: 'validado',
      invoiceId,
      deliveryNoteId,
      message: messages.join(' y '),
    };
  }

  /** Descarta el documento: no es un gasto contable o la lectura no sirve. */
  async reject(documentId: string): Promise<void> {
    const doc = await this.findDocument(documentId);
    await this.dbs.db
      .update(documents)
      .set({ status: 'rechazado', updatedAt: new Date() })
      .where(documentoDeEmpresa(doc));
  }

  private async createInvoiceFrom(
    doc: Document,
    payload: ExtractionPayload,
    data: ReturnType<typeof extractionValidateSchema.parse>,
  ): Promise<string> {
    const contactId = data.contactId ?? null;
    if (!contactId) {
      throw new BadRequestException({
        code: 'INVOICE_SUPPLIER_REQUIRED',
        message:
          'Para crear la factura hay que indicar el proveedor. Si no existe, créalo antes en Contactos.',
      });
    }
    const invoiceNumber = data.invoiceNumber ?? payload.invoiceNumber;
    const issueDate = data.issueDate ?? payload.issueDate;
    const baseAmount = data.baseAmount ?? payload.baseAmount;
    const vatAmount = data.vatAmount ?? payload.vatAmount;
    if (!invoiceNumber || !issueDate || baseAmount === null) {
      throw new BadRequestException({
        code: 'INVOICE_DATA_MISSING',
        message:
          'Faltan datos para crear la factura: número, fecha de emisión y base imponible son obligatorios',
      });
    }

    // La base manda: el % de IVA se deduce de la cuota leída para no perder
    // céntimos con tipos poco habituales (4, 5, 10, 21…).
    const vatPct =
      baseAmount > 0 && vatAmount !== null
        ? Math.round(((vatAmount / baseAmount) * 100 + Number.EPSILON) * 100) /
          100
        : 21;

    const invoice = await this.invoices.create({
      kind: payload.docType === 'factura_venta' ? 'venta' : 'compra',
      contactId,
      invoiceNumber,
      issueDate,
      isp: vatAmount === 0,
      retentionPct: 0,
      notes: `Creada desde el documento "${doc.fileName}" leído por IA`,
      lines: [
        {
          description: payload.summary || doc.fileName,
          baseAmount,
          vatPct,
          projectId: data.projectId ?? doc.projectId ?? null,
          categoryId: data.categoryId ?? null,
        },
      ],
      deliveryNoteIds: [],
    });
    return invoice.id;
  }

  private async createDeliveryNoteFrom(
    doc: Document,
    payload: ExtractionPayload,
    data: ReturnType<typeof extractionValidateSchema.parse>,
  ): Promise<string> {
    const contactId = data.contactId ?? null;
    if (!contactId) {
      throw new BadRequestException({
        code: 'DELIVERY_NOTE_SUPPLIER_REQUIRED',
        message:
          'Para crear el albarán hay que indicar el proveedor. Si no existe, créalo antes en Contactos.',
      });
    }
    const noteNumber = data.noteNumber ?? payload.invoiceNumber;
    const amount = data.baseAmount ?? payload.totalAmount ?? payload.baseAmount;
    if (!noteNumber || amount === null) {
      throw new BadRequestException({
        code: 'DELIVERY_NOTE_DATA_MISSING',
        message:
          'Faltan datos para crear el albarán: número e importe son obligatorios',
      });
    }
    const note = await this.deliveryNotesSvc.create({
      contactId,
      projectId: data.projectId ?? doc.projectId ?? null,
      orderId: data.orderId ?? null,
      noteNumber,
      noteDate: data.issueDate ?? payload.issueDate ?? hoyMadrid(),
      description: payload.summary || doc.fileName,
      amount,
    });
    return note.id;
  }

  /**
   * Pedido abierto del mismo proveedor (y obra si se conoce) cuyo importe
   * pendiente de servir más se acerca al importe leído en el albarán.
   * Cotejo automático albarán↔pedido; el humano confirma o corrige.
   */
  private async findMatchingOrder(
    contactId: string,
    projectId: string | undefined,
    amount: number | null,
  ) {
    const candidates = await this.orders.list({
      contactId,
      projectId,
      receiving: true,
    });
    if (candidates.length === 0) return null;
    if (amount === null) return candidates[0];
    return candidates.reduce((best, current) =>
      Math.abs(current.pendingToDeliver - amount) <
      Math.abs(best.pendingToDeliver - amount)
        ? current
        : best,
    );
  }

  /** Última lectura de cada documento, solo de documentos de `companyId`. */
  private async latestByDocument(
    companyId: string,
    ids: string[],
  ): Promise<Map<string, Extraction>> {
    const rows = await this.dbs.db
      .select({ extraccion: extractions })
      .from(extractions)
      .innerJoin(documents, eq(extractions.documentId, documents.id))
      .where(
        and(
          inArray(extractions.documentId, ids),
          eq(documents.companyId, companyId),
          isNull(documents.deletedAt),
        ),
      )
      .orderBy(desc(extractions.createdAt));
    const map = new Map<string, Extraction>();
    for (const { extraccion: row } of rows) {
      if (!map.has(row.documentId)) map.set(row.documentId, row);
    }
    return map;
  }

  private async findContactByTaxId(companyId: string, taxId: string) {
    const [row] = await this.dbs.db
      .select({ id: contacts.id, legalName: contacts.legalName })
      .from(contacts)
      .where(
        and(
          eq(contacts.companyId, companyId),
          eq(contacts.taxId, taxId.toUpperCase().replace(/[\s-]/g, '')),
          isNull(contacts.deletedAt),
        ),
      )
      .limit(1);
    return row ?? null;
  }

  /** La pista puede ser el código exacto o un texto que lo contenga. */
  private async findProjectByHint(companyId: string, hint: string) {
    const rows = await this.dbs.db
      .select({ id: projects.id, code: projects.code })
      .from(projects)
      .where(
        and(eq(projects.companyId, companyId), isNull(projects.deletedAt)),
      );
    const needle = hint.toUpperCase();
    return (
      rows.find((p) => p.code.toUpperCase() === needle) ??
      rows.find((p) => needle.includes(p.code.toUpperCase())) ??
      null
    );
  }

  private async findDocument(id: string): Promise<Document> {
    const companyId = await this.dbs.getCompanyId();
    const [row] = await this.dbs.db
      .select()
      .from(documents)
      .where(
        and(
          eq(documents.id, id),
          eq(documents.companyId, companyId),
          isNull(documents.deletedAt),
        ),
      )
      .limit(1);
    if (!row) {
      throw new NotFoundException({
        code: 'DOCUMENT_NOT_FOUND',
        message: 'Documento no encontrado',
      });
    }
    return row;
  }
}
