import {
  ConflictException,
  Injectable,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { and, asc, desc, eq, inArray, ne, sql } from 'drizzle-orm';
import {
  companies,
  contacts,
  invoiceLines,
  invoices,
  registrosFiscales,
  type RegistroFiscal,
  type Tx,
} from '@erp/db';
import {
  CODIGOS_ERROR_FASE28,
  ESTADOS_FACTURA_EMITIDA,
  HUELLA_GENESIS_FISCAL,
  centsToNumeric,
  fechaHoraHuso,
  huellaRegistroAlta,
  normalizarNif,
  puedeTransitarRegistro,
  registroFiscalCreateSchema,
  registroFiscalRespuestaSchema,
  registrosFiscalesQuerySchema,
  tipoFacturaFiscal,
  toCents,
  verificarCadenaFiscal,
  type DatosHuellaAlta,
  type EstadoRegistroFiscal,
  type InvoiceDto,
  type LibroFiscal,
  type RegistroFiscalCreateInput,
  type RegistroFiscalDto,
  type RegistroFiscalRespuestaInput,
  type RegistrosFiscalesQuery,
  type SistemaFiscal,
  type TipoFacturaFiscal,
  type TipoRegistroFiscal,
  type VerificacionCadenaFiscalDto,
} from '@erp/shared';
import { AuditService } from '../audit/audit.service';
import {
  condicionVersion,
  falloActualizacion,
  incrementarVersion,
  verificarVersion,
} from '../common/version';
import { DbService } from '../db/db.service';
import { InvoicesService } from './invoices.service';

function noEncontrado(): NotFoundException {
  return new NotFoundException({
    code: CODIGOS_ERROR_FASE28.REGISTRO_NO_ENCONTRADO,
    message: 'Registro fiscal no encontrado',
  });
}

function aDto(r: RegistroFiscal, invoiceNumber: string): RegistroFiscalDto {
  return {
    id: r.id,
    invoiceId: r.invoiceId,
    invoiceNumber,
    sistema: r.sistema as SistemaFiscal,
    libro: r.libro as LibroFiscal,
    tipoRegistro: r.tipoRegistro as TipoRegistroFiscal,
    tipoFactura: r.tipoFactura as TipoFacturaFiscal,
    secuencia: r.secuencia,
    huella: r.huella,
    huellaAnterior: r.huellaAnterior,
    fechaHoraHuso: r.fechaHoraHuso,
    nifEmisor: r.nifEmisor,
    nifContraparte: r.nifContraparte,
    fechaExpedicion: r.fechaExpedicion,
    base: Number(r.base),
    cuota: Number(r.cuota),
    importeTotal: Number(r.importeTotal),
    estado: r.estado as EstadoRegistroFiscal,
    intentos: r.intentos,
    codigoRespuesta: r.codigoRespuesta,
    descripcionRespuesta: r.descripcionRespuesta,
    csv: r.csv,
    remitidoAt: r.remitidoAt?.toISOString() ?? null,
    respuestaAt: r.respuestaAt?.toISOString() ?? null,
    subsanaId: r.subsanaId,
    createdAt: r.createdAt.toISOString(),
    version: r.version,
  };
}

/** Datos de la huella de una fila (el número de serie sale de la factura). */
function datosHuella(r: RegistroFiscal, numSerie: string): DatosHuellaAlta {
  return {
    nifEmisor: r.nifEmisor,
    numSerie,
    fechaExpedicion: r.fechaExpedicion,
    tipoFactura: r.tipoFactura as TipoFacturaFiscal,
    cuotaTotalCentimos: toCents(r.cuota),
    importeTotalCentimos: toCents(r.importeTotal),
    fechaHoraHuso: r.fechaHoraHuso,
  };
}

function resumen(r: RegistroFiscal) {
  return {
    estado: r.estado,
    intentos: r.intentos,
    codigoRespuesta: r.codigoRespuesta,
    descripcionRespuesta: r.descripcionRespuesta,
    csv: r.csv,
    version: r.version,
  };
}

/**
 * Libro de registros fiscales SII / VeriFactu (Fase 28). VeriFactu se
 * encadena por orden de registro con huella SHA-256 calculada por la función
 * pura de `@erp/shared` (la misma que verifica la cadena); el SII guarda los
 * mismos datos sin huella. Registrar, remitir o responder nunca toca la
 * factura, sus asientos ni sus períodos. La remisión real a la AEAT sigue
 * siendo opt-in (`VerifactuSubmissionService`, Fase 14): aquí se registra el
 * envío y la respuesta, con reintento idempotente.
 */
@Injectable()
export class RegistrosFiscalesService {
  constructor(
    private readonly dbs: DbService,
    private readonly invoicesService: InvoicesService,
    private readonly audit: AuditService,
  ) {}

  private bloqueo(tx: Tx, companyId: string, sistema: string) {
    return tx.execute(
      sql`select pg_advisory_xact_lock(hashtext(${`registro-fiscal:${companyId}:${sistema}`}))`,
    );
  }

  /** Último eslabón, con su huella recalculada (409 si la cadena está rota). */
  private async cabeza(
    tx: Tx,
    companyId: string,
    sistema: SistemaFiscal,
  ): Promise<{ secuencia: number; huella: string }> {
    const [ultimo] = await tx
      .select({ r: registrosFiscales, numSerie: invoices.invoiceNumber })
      .from(registrosFiscales)
      .innerJoin(invoices, eq(invoices.id, registrosFiscales.invoiceId))
      .where(
        and(
          eq(registrosFiscales.companyId, companyId),
          eq(registrosFiscales.sistema, sistema),
        ),
      )
      .orderBy(desc(registrosFiscales.secuencia))
      .limit(1);
    if (!ultimo) return { secuencia: 0, huella: HUELLA_GENESIS_FISCAL };
    if (sistema === 'verifactu') {
      const esperada = huellaRegistroAlta(
        datosHuella(ultimo.r, ultimo.numSerie),
        ultimo.r.huellaAnterior ?? '',
      );
      if (esperada !== ultimo.r.huella) {
        throw new ConflictException({
          code: CODIGOS_ERROR_FASE28.REGISTRO_CADENA_ROTA,
          message: `La huella del registro ${ultimo.r.secuencia} no corresponde a sus datos: revisa la cadena antes de registrar más`,
          secuencia: ultimo.r.secuencia,
        });
      }
    }
    return { secuencia: ultimo.r.secuencia, huella: ultimo.r.huella ?? '' };
  }

  /** Datos fiscales de la factura (valida estado, sistema, tipo y NIF). */
  private async datosFactura(invoice: InvoiceDto, sistema: SistemaFiscal) {
    if (sistema === 'verifactu' && invoice.kind !== 'venta') {
      throw new UnprocessableEntityException({
        code: CODIGOS_ERROR_FASE28.REGISTRO_SISTEMA_INVALIDO,
        message: 'VeriFactu solo registra facturas emitidas (de venta)',
      });
    }
    if (
      !(ESTADOS_FACTURA_EMITIDA as readonly string[]).includes(invoice.status)
    ) {
      throw new ConflictException({
        code: CODIGOS_ERROR_FASE28.REGISTRO_FACTURA_NO_EMITIDA,
        message: `La factura está «${invoice.status}»: solo se registran facturas aprobadas, pagadas o rectificadas`,
      });
    }
    const tipoFactura = tipoFacturaFiscal({
      rectificativa: Boolean(invoice.rectifiesInvoiceId),
      motivo: invoice.rectificationMotive,
    });
    if (!tipoFactura) {
      throw new ConflictException({
        code: CODIGOS_ERROR_FASE28.REGISTRO_RECTIFICATIVA_SIN_MOTIVO,
        message:
          'La rectificativa no tiene motivo R1-R4 (rectificativa legada o de certificación): no se puede registrar',
      });
    }
    const companyId = this.dbs.getCompanyId();
    const [company] = await this.dbs.db
      .select({ taxId: companies.taxId })
      .from(companies)
      .where(eq(companies.id, companyId))
      .limit(1);
    const [contact] = await this.dbs.db
      .select({ taxId: contacts.taxId })
      .from(contacts)
      .where(
        and(
          eq(contacts.id, invoice.contactId),
          eq(contacts.companyId, companyId),
        ),
      )
      .limit(1);
    const propio = company?.taxId?.trim() || null;
    const tercero = contact?.taxId?.trim() || null;
    const libro: LibroFiscal =
      invoice.kind === 'venta' ? 'emitidas' : 'recibidas';
    const nifEmisor = libro === 'emitidas' ? propio : tercero;
    const nifContraparte = libro === 'emitidas' ? tercero : propio;
    if (!nifEmisor || (sistema === 'sii' && !nifContraparte)) {
      throw new UnprocessableEntityException({
        code: CODIGOS_ERROR_FASE28.REGISTRO_NIF_REQUERIDO,
        message:
          libro === 'emitidas'
            ? 'Falta el NIF de la empresa o del cliente'
            : 'Falta el NIF del proveedor o de la empresa',
      });
    }
    return {
      libro,
      tipoFactura,
      nifEmisor: normalizarNif(nifEmisor),
      nifContraparte: nifContraparte ? normalizarNif(nifContraparte) : null,
      base: toCents(invoice.baseAmount),
      cuota: toCents(invoice.vatAmount),
    };
  }

  /** Inserta un registro al final de la cadena (dentro de la tx bloqueada). */
  private async insertar(
    tx: Tx,
    invoice: InvoiceDto,
    sistema: SistemaFiscal,
    d: Awaited<ReturnType<RegistrosFiscalesService['datosFactura']>>,
    subsanaId: string | null,
  ): Promise<RegistroFiscal> {
    const ctx = this.dbs.getContext();
    const cabeza = await this.cabeza(tx, ctx.companyId, sistema);
    const marca = fechaHoraHuso(new Date());
    const huella =
      sistema === 'verifactu'
        ? huellaRegistroAlta(
            {
              nifEmisor: d.nifEmisor,
              numSerie: invoice.invoiceNumber,
              fechaExpedicion: invoice.issueDate,
              tipoFactura: d.tipoFactura,
              cuotaTotalCentimos: d.cuota,
              importeTotalCentimos: d.base + d.cuota,
              fechaHoraHuso: marca,
            },
            cabeza.huella,
          )
        : null;
    const [r] = await tx
      .insert(registrosFiscales)
      .values({
        companyId: ctx.companyId,
        invoiceId: invoice.id,
        sistema,
        libro: d.libro,
        tipoRegistro: subsanaId ? 'subsanacion' : 'alta',
        tipoFactura: d.tipoFactura,
        secuencia: cabeza.secuencia + 1,
        huella,
        huellaAnterior: sistema === 'verifactu' ? cabeza.huella : null,
        fechaHoraHuso: marca,
        nifEmisor: d.nifEmisor,
        nifContraparte: d.nifContraparte,
        fechaExpedicion: invoice.issueDate,
        base: centsToNumeric(d.base),
        cuota: centsToNumeric(d.cuota),
        importeTotal: centsToNumeric(d.base + d.cuota),
        subsanaId,
        createdBy: ctx.userId,
      })
      .returning();
    return r!;
  }

  /** Alta de un registro fiscal (`POST /registros-fiscales`). */
  async crear(input: RegistroFiscalCreateInput): Promise<RegistroFiscalDto> {
    const { invoiceId, sistema } = registroFiscalCreateSchema.parse(input);
    const invoice = await this.invoicesService.get(invoiceId);
    const d = await this.datosFactura(invoice, sistema);
    const companyId = this.dbs.getCompanyId();
    const r = await this.dbs.db.transaction(async (tx) => {
      await this.bloqueo(tx, companyId, sistema);
      const [vivo] = await tx
        .select({ id: registrosFiscales.id })
        .from(registrosFiscales)
        .where(
          and(
            eq(registrosFiscales.companyId, companyId),
            eq(registrosFiscales.sistema, sistema),
            eq(registrosFiscales.invoiceId, invoiceId),
            ne(registrosFiscales.estado, 'subsanado'),
          ),
        )
        .limit(1);
      if (vivo) {
        throw new ConflictException({
          code: CODIGOS_ERROR_FASE28.REGISTRO_DUPLICADO,
          message: `La factura ya tiene un registro ${sistema} vivo`,
          registroId: vivo.id,
        });
      }
      const nuevo = await this.insertar(tx, invoice, sistema, d, null);
      await this.audit.registrar(tx, {
        entityType: 'registro_fiscal',
        entityId: nuevo.id,
        action: 'create',
        newData: {
          invoiceId,
          sistema,
          secuencia: nuevo.secuencia,
          huella: nuevo.huella,
          huellaAnterior: nuevo.huellaAnterior,
          estado: nuevo.estado,
        },
      });
      return nuevo;
    });
    return aDto(r, invoice.invoiceNumber);
  }

  async list(query: RegistrosFiscalesQuery): Promise<RegistroFiscalDto[]> {
    const q = registrosFiscalesQuerySchema.parse(query);
    const companyId = this.dbs.getCompanyId();
    const obras = await this.dbs.getObrasAccesibles();
    if (obras !== null && obras.length === 0) return [];
    const rows = await this.dbs.db
      .select({ r: registrosFiscales, invoiceNumber: invoices.invoiceNumber })
      .from(registrosFiscales)
      .innerJoin(invoices, eq(invoices.id, registrosFiscales.invoiceId))
      .where(
        and(
          eq(registrosFiscales.companyId, companyId),
          q.sistema ? eq(registrosFiscales.sistema, q.sistema) : undefined,
          q.estado ? eq(registrosFiscales.estado, q.estado) : undefined,
          q.invoiceId
            ? eq(registrosFiscales.invoiceId, q.invoiceId)
            : undefined,
          obras !== null
            ? inArray(
                registrosFiscales.invoiceId,
                this.dbs.db
                  .selectDistinct({ id: invoiceLines.invoiceId })
                  .from(invoiceLines)
                  .where(inArray(invoiceLines.projectId, obras)),
              )
            : undefined,
        ),
      )
      .orderBy(
        desc(registrosFiscales.createdAt),
        desc(registrosFiscales.secuencia),
      )
      .limit(q.limite);
    return rows.map((x) => aDto(x.r, x.invoiceNumber));
  }

  private async cargar(id: string) {
    const [r] = await this.dbs.db
      .select()
      .from(registrosFiscales)
      .where(
        and(
          eq(registrosFiscales.id, id),
          eq(registrosFiscales.companyId, this.dbs.getCompanyId()),
        ),
      )
      .limit(1);
    if (!r) throw noEncontrado();
    try {
      return { fila: r, invoice: await this.invoicesService.get(r.invoiceId) };
    } catch (e) {
      if (e instanceof NotFoundException) throw noEncontrado();
      throw e;
    }
  }

  async get(id: string): Promise<RegistroFiscalDto> {
    const { fila, invoice } = await this.cargar(id);
    return aDto(fila, invoice.invoiceNumber);
  }

  private transicionInvalida(desde: string, hacia: string) {
    return new ConflictException({
      code: CODIGOS_ERROR_FASE28.REGISTRO_TRANSICION_INVALIDA,
      message: `El registro está «${desde}»: no puede pasar a «${hacia}»`,
      estadoActual: desde,
    });
  }

  private async transicion(
    id: string,
    hacia: EstadoRegistroFiscal,
    cambios: (
      fila: RegistroFiscal,
    ) => Partial<typeof registrosFiscales.$inferInsert>,
    versionEsperada: number | undefined,
    meta: Record<string, unknown>,
  ): Promise<RegistroFiscalDto> {
    const { fila, invoice } = await this.cargar(id);
    verificarVersion(fila.version, versionEsperada);
    const desde = fila.estado as EstadoRegistroFiscal;
    if (!puedeTransitarRegistro(desde, hacia)) {
      throw this.transicionInvalida(desde, hacia);
    }
    const r = await this.dbs.db.transaction(async (tx) => {
      const [row] = await tx
        .update(registrosFiscales)
        .set({
          ...cambios(fila),
          estado: hacia,
          updatedAt: new Date(),
          version: incrementarVersion(registrosFiscales),
        })
        .where(
          and(
            eq(registrosFiscales.id, id),
            eq(registrosFiscales.estado, desde),
            condicionVersion(registrosFiscales, versionEsperada),
          ),
        )
        .returning();
      if (!row) {
        return falloActualizacion(
          tx,
          registrosFiscales,
          id,
          versionEsperada,
          () => this.transicionInvalida(desde, hacia),
        );
      }
      await this.audit.registrar(tx, {
        entityType: 'registro_fiscal',
        entityId: id,
        action: 'update',
        oldData: resumen(fila),
        newData: resumen(row),
        meta: { transicion: `${desde}->${hacia}`, ...meta },
      });
      return row;
    });
    return aDto(r, invoice.invoiceNumber);
  }

  /**
   * Remite (o reintenta tras un error de envío) el registro: +1 intento.
   * Un remitido o ya respondido no se remite otra vez (409).
   */
  remitir(id: string, version?: number) {
    return this.transicion(
      id,
      'remitido',
      (f) => ({ intentos: f.intentos + 1, remitidoAt: new Date() }),
      version,
      { reintento: true },
    );
  }

  /** Respuesta de la AEAT (o fallo del transporte) sobre un registro remitido. */
  respuesta(id: string, input: RegistroFiscalRespuestaInput, version?: number) {
    const d = registroFiscalRespuestaSchema.parse(input);
    return this.transicion(
      id,
      d.resultado,
      () => ({
        codigoRespuesta: d.codigo ?? null,
        descripcionRespuesta: d.descripcion ?? null,
        csv: d.csv ?? null,
        respuestaAt: new Date(),
      }),
      version,
      {},
    );
  }

  /**
   * Subsana un registro rechazado o aceptado con errores: el original pasa a
   * `subsanado` y se encadena al final un registro de subsanación con los
   * datos actuales de la factura. Nada se recalcula ni se borra.
   */
  async subsanar(
    id: string,
    versionEsperada?: number,
  ): Promise<RegistroFiscalDto> {
    const { fila, invoice } = await this.cargar(id);
    verificarVersion(fila.version, versionEsperada);
    const desde = fila.estado as EstadoRegistroFiscal;
    if (!puedeTransitarRegistro(desde, 'subsanado')) {
      throw this.transicionInvalida(desde, 'subsanado');
    }
    const sistema = fila.sistema as SistemaFiscal;
    const d = await this.datosFactura(invoice, sistema);
    const companyId = this.dbs.getCompanyId();
    const nuevo = await this.dbs.db.transaction(async (tx) => {
      await this.bloqueo(tx, companyId, sistema);
      const [original] = await tx
        .update(registrosFiscales)
        .set({
          estado: 'subsanado',
          updatedAt: new Date(),
          version: incrementarVersion(registrosFiscales),
        })
        .where(
          and(
            eq(registrosFiscales.id, id),
            eq(registrosFiscales.estado, desde),
            condicionVersion(registrosFiscales, versionEsperada),
          ),
        )
        .returning();
      if (!original) {
        return falloActualizacion(
          tx,
          registrosFiscales,
          id,
          versionEsperada,
          () => this.transicionInvalida(desde, 'subsanado'),
        );
      }
      const r = await this.insertar(tx, invoice, sistema, d, id);
      await this.audit.registrar(tx, [
        {
          entityType: 'registro_fiscal',
          entityId: id,
          action: 'update',
          oldData: resumen(fila),
          newData: resumen(original),
          meta: { transicion: `${desde}->subsanado`, subsanadoPor: r.id },
        },
        {
          entityType: 'registro_fiscal',
          entityId: r.id,
          action: 'create',
          newData: {
            invoiceId: invoice.id,
            sistema,
            secuencia: r.secuencia,
            huella: r.huella,
            huellaAnterior: r.huellaAnterior,
            subsanaId: id,
            estado: r.estado,
          },
        },
      ]);
      return r;
    });
    return aDto(nuevo, invoice.invoiceNumber);
  }

  /** Recalcula toda la cadena VeriFactu de la empresa. */
  async verificar(): Promise<VerificacionCadenaFiscalDto> {
    const rows = await this.dbs.db
      .select({ r: registrosFiscales, numSerie: invoices.invoiceNumber })
      .from(registrosFiscales)
      .innerJoin(invoices, eq(invoices.id, registrosFiscales.invoiceId))
      .where(
        and(
          eq(registrosFiscales.companyId, this.dbs.getCompanyId()),
          eq(registrosFiscales.sistema, 'verifactu'),
        ),
      )
      .orderBy(asc(registrosFiscales.secuencia));
    const v = verificarCadenaFiscal(
      rows.map((x) => ({
        id: x.r.id,
        secuencia: x.r.secuencia,
        huella: x.r.huella ?? '',
        huellaAnterior: x.r.huellaAnterior ?? '',
        datos: datosHuella(x.r, x.numSerie),
      })),
    );
    return { sistema: 'verifactu', ...v };
  }
}
