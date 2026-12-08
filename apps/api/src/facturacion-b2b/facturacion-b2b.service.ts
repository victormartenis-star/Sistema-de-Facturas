import {
  ConflictException,
  HttpException,
  Injectable,
  InternalServerErrorException,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import {
  and,
  asc,
  desc,
  eq,
  exists,
  inArray,
  isNull,
  ne,
  sql,
} from 'drizzle-orm';
import {
  b2bInvoiceLines,
  b2bInvoices,
  contacts,
  fiscalTransportLines,
  fiscalTransports,
  invoiceSeries,
  invoiceSeriesCounters,
  stockArticles,
  type B2bInvoice,
  type FiscalTransport,
  type InvoiceSeries,
  type Tx,
} from '@erp/db';
import {
  CODIGOS_CONFLICTO_B2B,
  ErrorB2b,
  calcularFacturaB2b,
  computeInvoiceAmounts,
  exigirTransicionTransporte,
  facturaB2bDtoSchema,
  formatearNumeroB2b,
  fromCents,
  invoiceCreateSchema,
  lineasRectificacionTotal,
  nifValido,
  normalizarNif,
  serieFacturacionDtoSchema,
  toCents,
  totalesTransporte,
  transporteDtoSchema,
  validarRectificacionB2b,
  validarVinculoTransporte,
  type ClaseRectificacionB2b,
  type EstadoFacturaB2b,
  type EstadoFiscalTransporte,
  type EstadoTransporte,
  type FacturaB2bCreate,
  type FacturaB2bDto,
  type LineaB2b,
  type RectificationMotive,
  type SerieFacturacionDto,
  type TransporteDto,
} from '@erp/shared';
import type { z } from 'zod';
import type {
  facturaB2bRectificarSchema,
  serieFacturacionCreateSchema,
  transporteCreateSchema,
} from '@erp/shared';
import { AuditService } from '../audit/audit.service';
import { exigirObraAccesible } from '../common/acceso-obra';
import {
  completarIdempotenciaTx,
  reservarIdempotenciaTx,
} from '../common/idempotencia/idempotencia-transaccional';
import { getRequestContext } from '../common/request-context';
import { exigirIfMatchPositivo } from '../common/version';
import { ContabilidadService } from '../contabilidad/contabilidad.service';
import { DbService } from '../db/db.service';
import { InvoicesService } from '../invoices/invoices.service';

type SerieCreate = z.output<typeof serieFacturacionCreateSchema>;
type Rectificar = z.output<typeof facturaB2bRectificarSchema>;
type TransporteCreate = z.output<typeof transporteCreateSchema>;

const UNIQUE_VIOLATION = '23505';
const CONFLICTOS = new Set<string>(CODIGOS_CONFLICTO_B2B);

const precondicionFallida = (versionActual: number) =>
  new HttpException({ code: 'VERSION_CONFLICT', versionActual }, 412);

/** `ErrorB2b` de `@erp/shared` → RFC 7807 (404 / 409 / 422). */
function errorB2b(
  code: string,
  message: string,
  detalle?: Record<string, unknown>,
): HttpException {
  const cuerpo = { code, message, ...detalle };
  if (code.endsWith('_NOT_FOUND')) return new NotFoundException(cuerpo);
  return CONFLICTOS.has(code)
    ? new ConflictException(cuerpo)
    : new UnprocessableEntityException(cuerpo);
}

function regla<T>(fn: () => T): T {
  try {
    return fn();
  } catch (e) {
    if (e instanceof ErrorB2b) throw errorB2b(e.code, e.message, e.detalle);
    throw e;
  }
}

const esUnica = (e: unknown) =>
  (e as { code?: string; cause?: { code?: string } })?.code ===
    UNIQUE_VIOLATION ||
  (e as { cause?: { code?: string } })?.cause?.code === UNIQUE_VIOLATION;

/**
 * Fase 37 — Facturación B2B (series sin huecos, ISP, retenciones,
 * rectificativas) y transporte fiscal (carta de porte ligada a obra y
 * factura). Al emitir, la factura B2B se materializa como venta aprobada en
 * `invoices` (vencimientos y efectos de rectificativa) y se contabiliza en la
 * misma transacción con el servicio contable.
 */
@Injectable()
export class FacturacionB2bService {
  constructor(
    private readonly dbs: DbService,
    private readonly audit: AuditService,
    private readonly invoices: InvoicesService,
    private readonly contabilidad: ContabilidadService,
  ) {}

  private usuario(): string {
    return getRequestContext()!.userId;
  }

  /* ───────────────────────────── series ───────────────────────────── */

  async series(): Promise<SerieFacturacionDto[]> {
    const filas = await this.dbs.db
      .select()
      .from(invoiceSeries)
      .where(eq(invoiceSeries.companyId, this.dbs.getCompanyId()))
      .orderBy(asc(invoiceSeries.code));
    return filas.map(serieDto);
  }

  async crearSerie(
    input: SerieCreate,
    clave?: string,
  ): Promise<SerieFacturacionDto> {
    const companyId = this.dbs.getCompanyId();
    try {
      return await this.dbs.db.transaction(async (tx) => {
        const idem = await reservarIdempotenciaTx(tx, {
          companyId,
          userId: this.usuario(),
          clave,
          ruta: '/facturacion-b2b/series',
          metodo: 'POST',
          cuerpo: input,
          contexto: {},
        });
        if (idem.repetida)
          return serieFacturacionDtoSchema.parse(idem.respuesta);
        const [fila] = await tx
          .insert(invoiceSeries)
          .values({
            companyId,
            code: input.codigo,
            name: input.nombre,
            prefix: input.prefijo,
            rectificativa: input.rectificativa,
          })
          .returning();
        const dto = serieDto(fila);
        await completarIdempotenciaTx(tx, idem.id, 201, dto);
        await this.audit.registrar(tx, {
          entityType: 'invoice_series',
          entityId: fila.id,
          action: 'create',
          newData: dto,
          meta: { fase: 37 },
        });
        return dto;
      });
    } catch (e) {
      if (esUnica(e))
        throw new ConflictException({
          code: 'B2B_SERIES_DUPLICATE',
          message: 'Ya existe una serie con ese código o prefijo',
        });
      throw e;
    }
  }

  private async serieDeEmpresa(
    tx: Tx,
    companyId: string,
    id: string,
  ): Promise<InvoiceSeries> {
    const [s] = await tx
      .select()
      .from(invoiceSeries)
      .where(
        and(eq(invoiceSeries.id, id), eq(invoiceSeries.companyId, companyId)),
      );
    if (!s)
      throw errorB2b(
        'B2B_SERIES_NOT_FOUND',
        'Serie de facturación no encontrada',
      );
    return s;
  }

  /* ─────────────────────────── facturas B2B ─────────────────────────── */

  async facturas(): Promise<FacturaB2bDto[]> {
    const companyId = this.dbs.getCompanyId();
    const allowed = await this.dbs.getObrasAccesibles();
    const visibles =
      allowed === null
        ? undefined
        : allowed.length === 0
          ? sql`false`
          : exists(
              this.dbs.db
                .select({ x: sql`1` })
                .from(b2bInvoiceLines)
                .where(
                  and(
                    eq(b2bInvoiceLines.b2bInvoiceId, b2bInvoices.id),
                    inArray(b2bInvoiceLines.projectId, allowed),
                  ),
                ),
            );
    const filas = await this.dbs.db
      .select()
      .from(b2bInvoices)
      .where(and(eq(b2bInvoices.companyId, companyId), visibles))
      .orderBy(desc(b2bInvoices.createdAt))
      .limit(500);
    return Promise.all(filas.map((f) => this.facturaDto(this.dbs.db, f)));
  }

  async factura(id: string): Promise<FacturaB2bDto> {
    const f = await this.leerFactura(this.dbs.db, id);
    return this.facturaDto(this.dbs.db, f);
  }

  /** Factura de la empresa y visible por obra; 404 si no. */
  private async leerFactura(
    db: Tx | DbService['db'],
    id: string,
    bloquear = false,
  ): Promise<B2bInvoice> {
    const consulta = db
      .select()
      .from(b2bInvoices)
      .where(
        and(
          eq(b2bInvoices.id, id),
          eq(b2bInvoices.companyId, this.dbs.getCompanyId()),
        ),
      );
    const [f] = bloquear ? await consulta.for('update') : await consulta;
    const noEncontrada = () =>
      errorB2b('B2B_INVOICE_NOT_FOUND', 'Factura B2B no encontrada');
    if (!f) throw noEncontrada();
    const allowed = await this.dbs.getObrasAccesibles(
      bloquear ? (db as Tx) : undefined,
    );
    if (allowed !== null) {
      const obras = await db
        .select({ p: b2bInvoiceLines.projectId })
        .from(b2bInvoiceLines)
        .where(eq(b2bInvoiceLines.b2bInvoiceId, f.id));
      if (!obras.some((o) => o.p && allowed.includes(o.p)))
        throw noEncontrada();
    }
    return f;
  }

  private async exigirContacto(tx: Tx, companyId: string, id: string) {
    const [c] = await tx
      .select()
      .from(contacts)
      .where(
        and(
          eq(contacts.id, id),
          eq(contacts.companyId, companyId),
          isNull(contacts.deletedAt),
        ),
      );
    if (!c)
      throw new NotFoundException({
        code: 'CONTACT_NOT_FOUND',
        message: 'Contacto no encontrado',
      });
    return c;
  }

  /** Imputación de las líneas: obras accesibles; en venta no hay centro. */
  private async exigirImputacion(
    tx: Tx,
    lineas: readonly Pick<LineaB2b, 'projectId' | 'costCenterId'>[],
  ): Promise<void> {
    if (lineas.some((l) => l.costCenterId))
      throw new UnprocessableEntityException({
        code: 'COST_CENTER_INVOICE_KIND_INVALID',
        message:
          'Una factura emitida se imputa a obra: el centro de coste es solo de compras',
      });
    for (const p of new Set(lineas.map((l) => l.projectId!))) {
      await exigirObraAccesible(this.dbs, p, { tx });
    }
  }

  async crearFactura(
    input: FacturaB2bCreate,
    clave?: string,
  ): Promise<FacturaB2bDto> {
    const companyId = this.dbs.getCompanyId();
    return this.dbs.db.transaction(async (tx) => {
      const idem = await reservarIdempotenciaTx(tx, {
        companyId,
        userId: this.usuario(),
        clave,
        ruta: '/facturacion-b2b/facturas',
        metodo: 'POST',
        cuerpo: input,
        contexto: {},
      });
      if (idem.repetida) return facturaB2bDtoSchema.parse(idem.respuesta);
      const serie = await this.serieDeEmpresa(tx, companyId, input.serieId);
      if (serie.rectificativa)
        throw errorB2b(
          'B2B_SERIES_KIND_INVALID',
          'Una factura ordinaria no usa una serie rectificativa',
        );
      if (!serie.active)
        throw errorB2b('B2B_SERIES_INACTIVE', 'La serie está inactiva');
      await this.exigirContacto(tx, companyId, input.contactId);
      await this.exigirImputacion(tx, input.lineas);
      const fila = await this.insertarFactura(tx, companyId, {
        seriesId: serie.id,
        contactId: input.contactId,
        issueDate: input.fechaEmision,
        dueDate: input.fechaVencimiento ?? null,
        isp: input.isp,
        retentionBp: input.retencionBp,
        retentionReleaseDate: input.fechaLiberacionRetencion ?? null,
        notes: input.notas ?? null,
        lineas: input.lineas,
      });
      const dto = await this.facturaDto(tx, fila);
      await completarIdempotenciaTx(tx, idem.id, 201, dto);
      await this.audit.registrar(tx, {
        entityType: 'b2b_invoice',
        entityId: fila.id,
        action: 'create',
        newData: resumenAuditoria(dto),
        meta: { fase: 37 },
      });
      return dto;
    });
  }

  private async insertarFactura(
    tx: Tx,
    companyId: string,
    p: {
      seriesId: string;
      contactId: string;
      issueDate: string;
      dueDate: string | null;
      isp: boolean;
      retentionBp: number;
      retentionReleaseDate: string | null;
      notes: string | null;
      lineas: readonly LineaB2b[];
      rectificacion?: {
        rectifiesId: string;
        kind: ClaseRectificacionB2b;
        motive: RectificationMotive;
        reason: string;
        facturaeReasonCode: string;
      };
    },
  ): Promise<B2bInvoice> {
    const imp = calcularFacturaB2b({
      lineas: p.lineas,
      isp: p.isp,
      retencionBp: p.retentionBp,
    });
    const [fila] = await tx
      .insert(b2bInvoices)
      .values({
        companyId,
        seriesId: p.seriesId,
        contactId: p.contactId,
        issueDate: p.issueDate,
        dueDate: p.dueDate,
        isp: p.isp,
        retentionBp: p.retentionBp,
        retentionReleaseDate: p.retentionReleaseDate,
        notes: p.notes,
        rectifiesId: p.rectificacion?.rectifiesId ?? null,
        rectificationKind: p.rectificacion?.kind ?? null,
        rectificationMotive: p.rectificacion?.motive ?? null,
        rectificationReason: p.rectificacion?.reason ?? null,
        facturaeReasonCode: p.rectificacion?.facturaeReasonCode ?? null,
        baseCents: imp.base,
        vatCents: imp.iva,
        selfAssessedVatCents: imp.ivaAutorrepercutido,
        retentionCents: imp.retencion,
        totalCents: imp.total,
        payableCents: imp.liquido,
        createdBy: this.usuario(),
      })
      .returning();
    await tx.insert(b2bInvoiceLines).values(
      p.lineas.map((l, i) => ({
        companyId,
        b2bInvoiceId: fila.id,
        position: i + 1,
        description: l.descripcion,
        quantityMilli: BigInt(l.cantidadMilesimas),
        unitPriceTenThousandths: BigInt(l.precioDiezmilesimas),
        baseCents: imp.basesLinea[i],
        vatRateBp: l.tipoIvaBp,
        projectId: l.projectId ?? null,
        costCenterId: l.costCenterId ?? null,
      })),
    );
    return fila;
  }

  async rectificar(
    id: string,
    input: Rectificar,
    ifMatch: string | undefined,
    clave?: string,
  ): Promise<FacturaB2bDto> {
    const version = exigirIfMatchPositivo(ifMatch, 'la factura B2B');
    const companyId = this.dbs.getCompanyId();
    return this.dbs.db.transaction(async (tx) => {
      const orig = await this.leerFactura(tx, id, true);
      const idem = await reservarIdempotenciaTx(tx, {
        companyId,
        userId: this.usuario(),
        clave,
        ruta: `/facturacion-b2b/facturas/${id}/rectificar`,
        metodo: 'POST',
        cuerpo: input,
        contexto: { version },
      });
      if (idem.repetida) return facturaB2bDtoSchema.parse(idem.respuesta);
      if (orig.version !== version) throw precondicionFallida(orig.version);
      const serie = await this.serieDeEmpresa(tx, companyId, input.serieId);
      if (!serie.rectificativa)
        throw errorB2b(
          'B2B_SERIES_KIND_INVALID',
          'La rectificativa necesita una serie rectificativa',
        );
      if (!serie.active)
        throw errorB2b('B2B_SERIES_INACTIVE', 'La serie está inactiva');
      const lineasOrig = await tx
        .select()
        .from(b2bInvoiceLines)
        .where(eq(b2bInvoiceLines.b2bInvoiceId, orig.id))
        .orderBy(asc(b2bInvoiceLines.position));
      const lineas: LineaB2b[] =
        input.clase === 'total'
          ? lineasRectificacionTotal(
              lineasOrig.map((l) => ({
                descripcion: l.description,
                cantidadMilesimas: l.quantityMilli.toString(),
                precioDiezmilesimas: l.unitPriceTenThousandths.toString(),
                tipoIvaBp: l.vatRateBp,
                projectId: l.projectId,
                costCenterId: l.costCenterId,
              })),
            )
          : input.lineas!;
      if (input.clase === 'diferencias')
        await this.exigirImputacion(tx, lineas);
      await this.validarRectificacionEnTx(tx, orig, input.clase, lineas);
      const fila = await this.insertarFactura(tx, companyId, {
        seriesId: serie.id,
        contactId: orig.contactId,
        issueDate: input.fechaEmision,
        dueDate: null,
        isp: orig.isp,
        retentionBp: orig.retentionBp,
        retentionReleaseDate: orig.retentionReleaseDate,
        notes: null,
        lineas,
        rectificacion: {
          rectifiesId: orig.id,
          kind: input.clase,
          motive: input.motivoRectificacion,
          reason: input.motivo,
          facturaeReasonCode: input.codigoFacturae,
        },
      });
      const dto = await this.facturaDto(tx, fila);
      await completarIdempotenciaTx(tx, idem.id, 201, dto);
      await this.audit.registrar(tx, {
        entityType: 'b2b_invoice',
        entityId: fila.id,
        action: 'create',
        newData: { ...resumenAuditoria(dto), rectifica: orig.id },
        meta: { fase: 37, accion: 'rectificar' },
      });
      return dto;
    });
  }

  /** Reglas de rectificación con la original bloqueada (borradores incluidos). */
  private async validarRectificacionEnTx(
    tx: Tx,
    orig: B2bInvoice,
    clase: ClaseRectificacionB2b,
    lineas: readonly LineaB2b[],
    excluirId?: string,
  ): Promise<void> {
    const existentes = await tx
      .select({
        id: b2bInvoices.id,
        clase: b2bInvoices.rectificationKind,
        base: b2bInvoices.baseCents,
      })
      .from(b2bInvoices)
      .where(
        and(
          eq(b2bInvoices.companyId, orig.companyId),
          eq(b2bInvoices.rectifiesId, orig.id),
          ne(b2bInvoices.status, 'anulada'),
        ),
      );
    regla(() =>
      validarRectificacionB2b({
        original: {
          estado: orig.status as EstadoFacturaB2b,
          esRectificativa: orig.rectifiesId !== null,
          base: orig.baseCents,
        },
        existentes: existentes
          .filter((e) => e.id !== excluirId)
          .map((e) => ({
            clase: e.clase as ClaseRectificacionB2b,
            base: e.base,
          })),
        clase,
        nuevaBase: calcularFacturaB2b({
          lineas,
          isp: orig.isp,
          retencionBp: orig.retentionBp,
        }).base,
      }),
    );
  }

  async emitir(
    id: string,
    ifMatch: string | undefined,
    clave?: string,
  ): Promise<FacturaB2bDto> {
    const version = exigirIfMatchPositivo(ifMatch, 'la factura B2B');
    const companyId = this.dbs.getCompanyId();
    return this.dbs.db.transaction(async (tx) => {
      const f = await this.leerFactura(tx, id, true);
      const idem = await reservarIdempotenciaTx(tx, {
        companyId,
        userId: this.usuario(),
        clave,
        ruta: `/facturacion-b2b/facturas/${id}/emitir`,
        metodo: 'POST',
        cuerpo: {},
        contexto: { version },
      });
      if (idem.repetida) return facturaB2bDtoSchema.parse(idem.respuesta);
      if (f.version !== version) throw precondicionFallida(f.version);
      if (f.status !== 'borrador')
        throw errorB2b(
          'B2B_INVOICE_NOT_DRAFT',
          'Solo se emite una factura B2B en borrador',
        );
      const serie = await this.serieDeEmpresa(tx, companyId, f.seriesId);
      if (!serie.active)
        throw errorB2b('B2B_SERIES_INACTIVE', 'La serie está inactiva');
      const contacto = await this.exigirContacto(tx, companyId, f.contactId);
      const lineas = await tx
        .select()
        .from(b2bInvoiceLines)
        .where(eq(b2bInvoiceLines.b2bInvoiceId, f.id))
        .orderBy(asc(b2bInvoiceLines.position));
      const lineasB2b: LineaB2b[] = lineas.map((l) => ({
        descripcion: l.description,
        cantidadMilesimas: l.quantityMilli.toString(),
        precioDiezmilesimas: l.unitPriceTenThousandths.toString(),
        tipoIvaBp: l.vatRateBp,
        projectId: l.projectId,
        costCenterId: l.costCenterId,
      }));
      await this.exigirImputacion(tx, lineasB2b);

      let original: B2bInvoice | undefined;
      if (f.rectifiesId) {
        [original] = await tx
          .select()
          .from(b2bInvoices)
          .where(
            and(
              eq(b2bInvoices.id, f.rectifiesId),
              eq(b2bInvoices.companyId, companyId),
            ),
          )
          .for('update');
        await this.validarRectificacionEnTx(
          tx,
          original,
          f.rectificationKind as ClaseRectificacionB2b,
          lineasB2b,
          f.id,
        );
      }

      // Número sin huecos: el contador se incrementa en esta transacción.
      const anio = Number(f.issueDate.slice(0, 4));
      const [contador] = await tx
        .insert(invoiceSeriesCounters)
        .values({ companyId, seriesId: serie.id, year: anio, lastNumber: 1 })
        .onConflictDoUpdate({
          target: [invoiceSeriesCounters.seriesId, invoiceSeriesCounters.year],
          set: { lastNumber: sql`${invoiceSeriesCounters.lastNumber} + 1` },
        })
        .returning({ n: invoiceSeriesCounters.lastNumber });
      const numero = regla(() =>
        formatearNumeroB2b(serie.prefix, anio, contador.n),
      );

      // Materialización contable: venta aprobada en `invoices` + asiento.
      const data = invoiceCreateSchema.parse({
        kind: 'venta',
        contactId: f.contactId,
        invoiceNumber: numero,
        issueDate: f.issueDate,
        dueDate: f.dueDate,
        isp: f.isp,
        retentionPct: f.retentionBp / 100,
        retentionReleaseDate: f.retentionReleaseDate,
        notes: `Factura B2B ${numero}`,
        lines: lineas.map((l) => ({
          description: l.description.slice(0, 300),
          baseAmount: fromCents(l.baseCents),
          vatPct: l.vatRateBp / 100,
          projectId: l.projectId,
        })),
        deliveryNoteIds: [],
      });
      const amounts = computeInvoiceAmounts(
        data.lines,
        data.isp,
        data.retentionPct,
      );
      if (
        toCents(amounts.baseAmount) !== f.baseCents ||
        toCents(amounts.vatAmount) !== f.vatCents ||
        toCents(amounts.totalAmount) !== f.totalCents ||
        toCents(amounts.retentionAmount) !== f.retentionCents
      )
        throw new InternalServerErrorException({
          code: 'B2B_LEDGER_MISMATCH',
          message: 'Los importes B2B no cuadran con la factura contable',
        });
      const rectificacion = original
        ? {
            invoiceId: original.invoiceId!,
            kind: f.rectificationKind as ClaseRectificacionB2b,
            reason: f.rectificationReason!,
            motive: f.rectificationMotive as RectificationMotive,
            type: (f.rectificationKind === 'total' ? 'S' : 'I') as 'S' | 'I',
            facturaeReasonCode: f.facturaeReasonCode,
          }
        : undefined;
      const factura = await this.invoices.crearEnTx(
        tx,
        companyId,
        data,
        amounts,
        rectificacion,
      );
      await this.invoices.aprobarEnTx(tx, factura, contacto);
      const asiento = await this.contabilidad.contabilizarFacturaMedidaEnTx(
        tx,
        companyId,
        factura.id,
      );

      const [act] = await tx
        .update(b2bInvoices)
        .set({
          status: 'emitida',
          number: numero,
          year: anio,
          sequence: contador.n,
          invoiceId: factura.id,
          issuedBy: this.usuario(),
          issuedAt: new Date(),
          version: sql`${b2bInvoices.version} + 1`,
          updatedAt: new Date(),
        })
        .where(and(eq(b2bInvoices.id, f.id), eq(b2bInvoices.version, version)))
        .returning();
      const dto = await this.facturaDto(tx, act);
      await completarIdempotenciaTx(tx, idem.id, 200, dto);
      await this.audit.registrar(tx, {
        entityType: 'b2b_invoice',
        entityId: f.id,
        action: 'update',
        oldData: { status: f.status, number: null, version: f.version },
        newData: {
          status: act.status,
          number: numero,
          invoiceId: factura.id,
          asientoId: asiento.id,
          version: act.version,
        },
        meta: { fase: 37, accion: 'emitir' },
      });
      return dto;
    });
  }

  async anularBorrador(
    id: string,
    ifMatch: string | undefined,
    clave?: string,
  ): Promise<FacturaB2bDto> {
    const version = exigirIfMatchPositivo(ifMatch, 'la factura B2B');
    const companyId = this.dbs.getCompanyId();
    return this.dbs.db.transaction(async (tx) => {
      const f = await this.leerFactura(tx, id, true);
      const idem = await reservarIdempotenciaTx(tx, {
        companyId,
        userId: this.usuario(),
        clave,
        ruta: `/facturacion-b2b/facturas/${id}/anular`,
        metodo: 'POST',
        cuerpo: {},
        contexto: { version },
      });
      if (idem.repetida) return facturaB2bDtoSchema.parse(idem.respuesta);
      if (f.version !== version) throw precondicionFallida(f.version);
      if (f.status !== 'borrador')
        throw errorB2b(
          'B2B_INVOICE_NOT_DRAFT',
          'Una factura emitida no se anula: se rectifica',
        );
      const [act] = await tx
        .update(b2bInvoices)
        .set({
          status: 'anulada',
          version: sql`${b2bInvoices.version} + 1`,
          updatedAt: new Date(),
        })
        .where(and(eq(b2bInvoices.id, f.id), eq(b2bInvoices.version, version)))
        .returning();
      const dto = await this.facturaDto(tx, act);
      await completarIdempotenciaTx(tx, idem.id, 200, dto);
      await this.audit.registrar(tx, {
        entityType: 'b2b_invoice',
        entityId: f.id,
        action: 'update',
        oldData: { status: f.status, version: f.version },
        newData: { status: act.status, version: act.version },
        meta: { fase: 37, accion: 'anular' },
      });
      return dto;
    });
  }

  private async facturaDto(
    db: Tx | DbService['db'],
    f: B2bInvoice,
  ): Promise<FacturaB2bDto> {
    const lineas = await db
      .select()
      .from(b2bInvoiceLines)
      .where(eq(b2bInvoiceLines.b2bInvoiceId, f.id))
      .orderBy(asc(b2bInvoiceLines.position));
    const { desglose } = calcularFacturaB2b({
      lineas: lineas.map((l) => ({
        cantidadMilesimas: l.quantityMilli,
        precioDiezmilesimas: l.unitPriceTenThousandths,
        tipoIvaBp: l.vatRateBp,
      })),
      isp: f.isp,
      retencionBp: f.retentionBp,
    });
    return facturaB2bDtoSchema.parse({
      id: f.id,
      serieId: f.seriesId,
      numero: f.number,
      contactId: f.contactId,
      fechaEmision: f.issueDate,
      fechaVencimiento: f.dueDate,
      isp: f.isp,
      retencionBp: f.retentionBp,
      estado: f.status,
      rectificaId: f.rectifiesId,
      claseRectificacion: f.rectificationKind,
      motivoRectificacion: f.rectificationMotive,
      codigoFacturae: f.facturaeReasonCode,
      baseCentimos: f.baseCents.toString(),
      ivaCentimos: f.vatCents.toString(),
      ivaAutorrepercutidoCentimos: f.selfAssessedVatCents.toString(),
      retencionCentimos: f.retentionCents.toString(),
      totalCentimos: f.totalCents.toString(),
      liquidoCentimos: f.payableCents.toString(),
      desgloseIva: desglose.map((g) => ({
        tipoIvaBp: g.tipoIvaBp,
        baseCentimos: g.base.toString(),
        cuotaCentimos: (f.isp ? 0n : g.cuota).toString(),
      })),
      lineas: lineas.map((l) => ({
        id: l.id,
        posicion: l.position,
        descripcion: l.description,
        cantidadMilesimas: l.quantityMilli.toString(),
        precioDiezmilesimas: l.unitPriceTenThousandths.toString(),
        tipoIvaBp: l.vatRateBp,
        baseCentimos: l.baseCents.toString(),
        projectId: l.projectId,
        costCenterId: l.costCenterId,
      })),
      invoiceId: f.invoiceId,
      emitidaEn: f.issuedAt?.toISOString() ?? null,
      version: f.version,
    });
  }

  /* ───────────────────────── transporte fiscal ───────────────────────── */

  async transportes(projectId?: string): Promise<TransporteDto[]> {
    const companyId = this.dbs.getCompanyId();
    const allowed = await this.dbs.getObrasAccesibles();
    if (projectId) await exigirObraAccesible(this.dbs, projectId);
    if (allowed !== null && allowed.length === 0) return [];
    const filas = await this.dbs.db
      .select()
      .from(fiscalTransports)
      .where(
        and(
          eq(fiscalTransports.companyId, companyId),
          projectId ? eq(fiscalTransports.projectId, projectId) : undefined,
          allowed !== null
            ? inArray(fiscalTransports.projectId, allowed)
            : undefined,
        ),
      )
      .orderBy(desc(fiscalTransports.createdAt))
      .limit(500);
    return Promise.all(filas.map((t) => this.transporteDto(this.dbs.db, t)));
  }

  async transporte(id: string): Promise<TransporteDto> {
    const t = await this.leerTransporte(this.dbs.db, id);
    return this.transporteDto(this.dbs.db, t);
  }

  private async leerTransporte(
    db: Tx | DbService['db'],
    id: string,
    bloquear = false,
  ): Promise<FiscalTransport> {
    const consulta = db
      .select()
      .from(fiscalTransports)
      .where(
        and(
          eq(fiscalTransports.id, id),
          eq(fiscalTransports.companyId, this.dbs.getCompanyId()),
        ),
      );
    const [t] = bloquear ? await consulta.for('update') : await consulta;
    const allowed = await this.dbs.getObrasAccesibles(
      bloquear ? (db as Tx) : undefined,
    );
    if (!t || (allowed !== null && !allowed.includes(t.projectId)))
      throw errorB2b('TRANSPORT_NOT_FOUND', 'Transporte no encontrado');
    return t;
  }

  async crearTransporte(
    input: TransporteCreate,
    clave?: string,
  ): Promise<TransporteDto> {
    const companyId = this.dbs.getCompanyId();
    return this.dbs.db.transaction(async (tx) => {
      await exigirObraAccesible(this.dbs, input.projectId, { tx });
      const idem = await reservarIdempotenciaTx(tx, {
        companyId,
        userId: this.usuario(),
        clave,
        ruta: '/facturacion-b2b/transportes',
        metodo: 'POST',
        cuerpo: input,
        contexto: { obraId: input.projectId },
      });
      if (idem.repetida) return transporteDtoSchema.parse(idem.respuesta);
      const transportista = await this.exigirContacto(
        tx,
        companyId,
        input.transportistaId,
      );
      await this.exigirContacto(tx, companyId, input.consignatarioId);
      const nifTransportista = normalizarNif(transportista.taxId ?? '');
      if (!nifValido(nifTransportista))
        throw errorB2b(
          'TRANSPORT_CARRIER_TAX_ID_INVALID',
          'El transportista no tiene un NIF válido',
        );
      const articulos = [
        ...new Set(input.lineas.map((l) => l.articuloId).filter(Boolean)),
      ] as string[];
      if (articulos.length > 0) {
        const ok = await tx
          .select({ id: stockArticles.id })
          .from(stockArticles)
          .where(
            and(
              eq(stockArticles.companyId, companyId),
              inArray(stockArticles.id, articulos),
            ),
          );
        if (ok.length !== articulos.length)
          throw new NotFoundException({
            code: 'ARTICLE_NOT_FOUND',
            message: 'Artículo no encontrado',
          });
      }
      const totales = totalesTransporte(input.lineas);
      const [fila] = await tx
        .insert(fiscalTransports)
        .values({
          companyId,
          projectId: input.projectId,
          shipperName: input.cargadorNombre,
          shipperTaxId: input.cargadorNif,
          carrierContactId: transportista.id,
          carrierTaxId: nifTransportista,
          consigneeContactId: input.consignatarioId,
          vehiclePlate: input.matricula,
          trailerPlate: input.matriculaRemolque ?? null,
          originAddress: input.origenDireccion,
          originPostalCode: input.origenCp,
          destinationAddress: input.destinoDireccion,
          destinationPostalCode: input.destinoCp,
          loadDate: input.fechaCarga,
          totalWeightGrams: totales.pesoGramos,
          goodsValueCents: totales.valorCentimos,
          createdBy: this.usuario(),
        })
        .returning();
      await tx.insert(fiscalTransportLines).values(
        input.lineas.map((l, i) => ({
          companyId,
          transportId: fila.id,
          position: i + 1,
          description: l.descripcion,
          articleId: l.articuloId ?? null,
          quantityMilli: BigInt(l.cantidadMilesimas),
          unit: l.unidad,
          weightGrams: BigInt(l.pesoGramos),
          valueCents: BigInt(l.valorCentimos),
        })),
      );
      const dto = await this.transporteDto(tx, fila);
      await completarIdempotenciaTx(tx, idem.id, 201, dto);
      await this.audit.registrar(tx, {
        entityType: 'fiscal_transport',
        entityId: fila.id,
        action: 'create',
        newData: {
          projectId: fila.projectId,
          estado: fila.status,
          pesoTotalGramos: dto.pesoTotalGramos,
          valorMercanciaCentimos: dto.valorMercanciaCentimos,
        },
        meta: { fase: 37 },
      });
      return dto;
    });
  }

  /** Transición de estado del transporte con bloqueo, versión e idempotencia. */
  private async transitar(
    id: string,
    accion: 'expedir' | 'entregar' | 'anular' | 'vincular',
    ifMatch: string | undefined,
    clave: string | undefined,
    cuerpo: Record<string, unknown>,
    aplicar: (
      tx: Tx,
      t: FiscalTransport,
    ) => Promise<Partial<typeof fiscalTransports.$inferInsert>>,
  ): Promise<TransporteDto> {
    const version = exigirIfMatchPositivo(ifMatch, 'el transporte');
    const companyId = this.dbs.getCompanyId();
    return this.dbs.db.transaction(async (tx) => {
      const t = await this.leerTransporte(tx, id, true);
      const idem = await reservarIdempotenciaTx(tx, {
        companyId,
        userId: this.usuario(),
        clave,
        ruta: `/facturacion-b2b/transportes/${id}/${accion}`,
        metodo: 'POST',
        cuerpo,
        contexto: { version, obraId: t.projectId },
      });
      if (idem.repetida) return transporteDtoSchema.parse(idem.respuesta);
      if (t.version !== version) throw precondicionFallida(t.version);
      const cambios = await aplicar(tx, t);
      const [act] = await tx
        .update(fiscalTransports)
        .set({
          ...cambios,
          version: sql`${fiscalTransports.version} + 1`,
          updatedAt: new Date(),
        })
        .where(
          and(
            eq(fiscalTransports.id, t.id),
            eq(fiscalTransports.version, version),
          ),
        )
        .returning();
      const dto = await this.transporteDto(tx, act);
      await completarIdempotenciaTx(tx, idem.id, 200, dto);
      await this.audit.registrar(tx, {
        entityType: 'fiscal_transport',
        entityId: t.id,
        action: 'update',
        oldData: {
          estado: t.status,
          estadoFiscal: t.fiscalStatus,
          numero: t.number,
          facturaB2bId: t.b2bInvoiceId,
          version: t.version,
        },
        newData: {
          estado: act.status,
          estadoFiscal: act.fiscalStatus,
          numero: act.number,
          facturaB2bId: act.b2bInvoiceId,
          version: act.version,
        },
        meta: { fase: 37, accion },
      });
      return dto;
    });
  }

  expedir(id: string, ifMatch: string | undefined, clave?: string) {
    return this.transitar(id, 'expedir', ifMatch, clave, {}, async (tx, t) => {
      regla(() => exigirTransicionTransporte(estadoDe(t), 'expedido'));
      return { status: 'expedido', number: await this.numeroTransporte(tx, t) };
    });
  }

  entregar(
    id: string,
    fechaEntrega: string,
    ifMatch: string | undefined,
    clave?: string,
  ) {
    return this.transitar(
      id,
      'entregar',
      ifMatch,
      clave,
      { fechaEntrega },
      async (_tx, t) => {
        regla(() => exigirTransicionTransporte(estadoDe(t), 'entregado'));
        if (fechaEntrega < t.loadDate)
          throw errorB2b(
            'TRANSPORT_DELIVERY_BEFORE_LOAD',
            'La entrega no puede ser anterior a la carga',
          );
        return { status: 'entregado', deliveryDate: fechaEntrega };
      },
    );
  }

  anularTransporte(
    id: string,
    motivo: string,
    ifMatch: string | undefined,
    clave?: string,
  ) {
    return this.transitar(
      id,
      'anular',
      ifMatch,
      clave,
      { motivo },
      async (_tx, t) => {
        regla(() => exigirTransicionTransporte(estadoDe(t), 'anulado'));
        return { status: 'anulado', cancelReason: motivo };
      },
    );
  }

  vincularFactura(
    id: string,
    facturaB2bId: string,
    ifMatch: string | undefined,
    clave?: string,
  ) {
    return this.transitar(
      id,
      'vincular',
      ifMatch,
      clave,
      { facturaB2bId },
      async (tx, t) => {
        const f = await this.leerFactura(tx, facturaB2bId, true);
        const obras = await tx
          .select({ p: b2bInvoiceLines.projectId })
          .from(b2bInvoiceLines)
          .where(eq(b2bInvoiceLines.b2bInvoiceId, f.id));
        regla(() =>
          validarVinculoTransporte({
            transporte: {
              ...estadoDe(t),
              projectId: t.projectId,
              consignatarioId: t.consigneeContactId,
            },
            factura: {
              estado: f.status as EstadoFacturaB2b,
              esRectificativa: f.rectifiesId !== null,
              contactId: f.contactId,
              projectIds: obras.map((o) => o.p),
            },
          }),
        );
        return { b2bInvoiceId: f.id, fiscalStatus: 'facturado' };
      },
    );
  }

  /** `CP-<año>-<000001>` por empresa, serializado con un candado de transacción. */
  private async numeroTransporte(tx: Tx, t: FiscalTransport): Promise<string> {
    const anio = t.loadDate.slice(0, 4);
    const prefijo = `CP-${anio}-`;
    await tx.execute(
      sql`select pg_advisory_xact_lock(hashtext(${`fiscal_transport:${t.companyId}:${anio}`}))`,
    );
    const [r] = await tx
      .select({
        max: sql<number>`coalesce(max(substr(${fiscalTransports.number}, ${prefijo.length + 1})::int), 0)`,
      })
      .from(fiscalTransports)
      .where(
        and(
          eq(fiscalTransports.companyId, t.companyId),
          sql`${fiscalTransports.number} like ${`${prefijo}%`}`,
        ),
      );
    return `${prefijo}${String(Number(r.max) + 1).padStart(6, '0')}`;
  }

  private async transporteDto(
    db: Tx | DbService['db'],
    t: FiscalTransport,
  ): Promise<TransporteDto> {
    const lineas = await db
      .select()
      .from(fiscalTransportLines)
      .where(eq(fiscalTransportLines.transportId, t.id))
      .orderBy(asc(fiscalTransportLines.position));
    return transporteDtoSchema.parse({
      id: t.id,
      numero: t.number,
      projectId: t.projectId,
      facturaB2bId: t.b2bInvoiceId,
      cargadorNombre: t.shipperName,
      cargadorNif: t.shipperTaxId,
      transportistaId: t.carrierContactId,
      transportistaNif: t.carrierTaxId,
      consignatarioId: t.consigneeContactId,
      matricula: t.vehiclePlate,
      matriculaRemolque: t.trailerPlate,
      origenDireccion: t.originAddress,
      origenCp: t.originPostalCode,
      destinoDireccion: t.destinationAddress,
      destinoCp: t.destinationPostalCode,
      fechaCarga: t.loadDate,
      fechaEntrega: t.deliveryDate,
      estado: t.status,
      estadoFiscal: t.fiscalStatus,
      pesoTotalGramos: t.totalWeightGrams.toString(),
      valorMercanciaCentimos: t.goodsValueCents.toString(),
      motivoAnulacion: t.cancelReason,
      lineas: lineas.map((l) => ({
        id: l.id,
        posicion: l.position,
        descripcion: l.description,
        articuloId: l.articleId,
        cantidadMilesimas: l.quantityMilli.toString(),
        unidad: l.unit,
        pesoGramos: l.weightGrams.toString(),
        valorCentimos: l.valueCents.toString(),
      })),
      version: t.version,
    });
  }
}

function serieDto(s: InvoiceSeries): SerieFacturacionDto {
  return serieFacturacionDtoSchema.parse({
    id: s.id,
    codigo: s.code,
    nombre: s.name,
    prefijo: s.prefix,
    rectificativa: s.rectificativa,
    activa: s.active,
    version: s.version,
  });
}

function estadoDe(t: FiscalTransport) {
  return {
    estado: t.status as EstadoTransporte,
    estadoFiscal: t.fiscalStatus as EstadoFiscalTransporte,
  };
}

function resumenAuditoria(dto: FacturaB2bDto) {
  return {
    estado: dto.estado,
    serieId: dto.serieId,
    contactId: dto.contactId,
    baseCentimos: dto.baseCentimos,
    ivaCentimos: dto.ivaCentimos,
    retencionCentimos: dto.retencionCentimos,
    totalCentimos: dto.totalCentimos,
    version: dto.version,
  };
}
