import {
  ConflictException,
  Injectable,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { and, desc, eq, inArray, isNull, sql } from 'drizzle-orm';
import {
  companies,
  contacts,
  efacturas,
  invoiceLines,
  invoices,
  type EFactura,
} from '@erp/db';
import {
  CODIGOS_ERROR_FASE28,
  ESTADOS_EFACTURA_VIVOS,
  FORMATO_EFACTURA,
  efacturaAcuseSchema,
  efacturaAnularSchema,
  efacturaEnvioSchema,
  efacturasQuerySchema,
  puedeTransitarEFactura,
  sha256Hex,
  hoyMadrid,
  validacionEFacturaDto,
  validarEFactura,
  type CanalEFactura,
  type EFacturaAcuseInput,
  type EFacturaAnularInput,
  type EFacturaDto,
  type EFacturaEnvioInput,
  type EFacturasQuery,
  type EstadoEFactura,
  type IncidenciaFase28,
  type InvoiceDto,
  type ValidacionEFacturaDto,
} from '@erp/shared';
import { AuditService } from '../audit/audit.service';
import {
  condicionVersion,
  falloActualizacion,
  incrementarVersion,
  verificarVersion,
} from '../common/version';
import { DbService } from '../db/db.service';
import { FacturaeSigningService } from './facturae-signing.service';
import { FacturaeService } from './facturae.service';
import { InvoicesService } from './invoices.service';

function esUnicaViolada(e: unknown): boolean {
  const err = e as { code?: string; cause?: { code?: string } };
  return err?.code === '23505' || err?.cause?.code === '23505';
}

function noEncontrada(): NotFoundException {
  return new NotFoundException({
    code: CODIGOS_ERROR_FASE28.EFACTURA_NO_ENCONTRADA,
    message: 'E-factura no encontrada',
  });
}

function aDto(
  r: EFactura,
  extra: { invoiceNumber: string; contactName: string | null },
): EFacturaDto {
  return {
    id: r.id,
    invoiceId: r.invoiceId,
    invoiceNumber: extra.invoiceNumber,
    contactName: extra.contactName,
    formato: FORMATO_EFACTURA,
    numeroEmision: r.numeroEmision,
    estado: r.estado as EstadoEFactura,
    xmlSha256: r.xmlSha256,
    bytes: Buffer.byteLength(r.xml, 'utf8'),
    firmada: r.firmada,
    xsdValida: r.xsdValida,
    avisos: r.avisos as IncidenciaFase28[],
    canal: r.canal as CanalEFactura | null,
    referenciaEnvio: r.referenciaEnvio,
    enviadaAt: r.enviadaAt?.toISOString() ?? null,
    referenciaAcuse: r.referenciaAcuse,
    acuseAt: r.acuseAt?.toISOString() ?? null,
    motivo: r.motivo,
    createdAt: r.createdAt.toISOString(),
    version: r.version,
  };
}

/** Datos que no entran en la auditoría (el XML ya queda resumido en su huella). */
function resumen(r: EFactura) {
  return {
    estado: r.estado,
    numeroEmision: r.numeroEmision,
    xmlSha256: r.xmlSha256,
    canal: r.canal,
    referenciaEnvio: r.referenciaEnvio,
    referenciaAcuse: r.referenciaAcuse,
    motivo: r.motivo,
    version: r.version,
  };
}

/**
 * E-factura (Fase 28): validación previa, generación determinista del XML
 * Facturae (reutiliza `FacturaeService`, que aplica el RBAC por obra de
 * `InvoicesService.get`), huella SHA-256 del XML y estados de envío y acuse.
 * No toca la factura, sus asientos ni sus vencimientos.
 */
@Injectable()
export class EFacturaService {
  constructor(
    private readonly dbs: DbService,
    private readonly invoicesService: InvoicesService,
    private readonly facturae: FacturaeService,
    private readonly signing: FacturaeSigningService,
    private readonly audit: AuditService,
  ) {}

  private async validacion(invoice: InvoiceDto) {
    const companyId = this.dbs.getCompanyId();
    const [company] = await this.dbs.db
      .select({ taxId: companies.taxId, name: companies.name })
      .from(companies)
      .where(eq(companies.id, companyId))
      .limit(1);
    const [contact] = await this.dbs.db
      .select({ taxId: contacts.taxId, name: contacts.legalName })
      .from(contacts)
      .where(
        and(
          eq(contacts.id, invoice.contactId),
          eq(contacts.companyId, companyId),
        ),
      )
      .limit(1);
    return validarEFactura({
      kind: invoice.kind,
      status: invoice.status,
      invoiceNumber: invoice.invoiceNumber,
      issueDate: invoice.issueDate,
      hoy: hoyMadrid(),
      emisor: { nif: company?.taxId ?? null, nombre: company?.name ?? '' },
      receptor: {
        nif: contact?.taxId ?? null,
        nombre: contact?.name ?? invoice.contactName,
      },
      lineas: invoice.lines.map((l) => ({
        descripcion: l.description,
        base: l.baseAmount,
        vatPct: l.vatPct,
      })),
      isp: invoice.isp,
      base: invoice.baseAmount,
      cuota: invoice.vatAmount,
      total: invoice.totalAmount,
      retencionPct: invoice.retentionPct,
      retencion: invoice.retentionAmount,
      rectificativa: invoice.rectifiesInvoiceId
        ? {
            reasonCode: invoice.facturaeReasonCode,
            tipo: invoice.rectificationType,
          }
        : null,
      firmaConfigurada: this.signing.enabled,
      direccionEstructurada: false,
    });
  }

  /** Validación previa sin efectos (`GET /invoices/:id/efactura/validacion`). */
  async validar(invoiceId: string): Promise<ValidacionEFacturaDto> {
    const invoice = await this.invoicesService.get(invoiceId);
    return validacionEFacturaDto(invoiceId, await this.validacion(invoice));
  }

  private async viva(invoiceId: string): Promise<EFactura | undefined> {
    const [r] = await this.dbs.db
      .select()
      .from(efacturas)
      .where(
        and(
          eq(efacturas.companyId, this.dbs.getCompanyId()),
          eq(efacturas.invoiceId, invoiceId),
          inArray(efacturas.estado, [...ESTADOS_EFACTURA_VIVOS]),
        ),
      )
      .limit(1);
    return r;
  }

  /**
   * Genera y guarda la e-factura. Si la factura ya tiene una viva, la
   * devuelve (`reutilizada: true`): generar dos veces no duplica nada.
   * Con errores de validación → 422 `EFACTURA_NO_VALIDA` con `errores`.
   */
  async generar(invoiceId: string): Promise<EFacturaDto> {
    const invoice = await this.invoicesService.get(invoiceId);
    const extra = {
      invoiceNumber: invoice.invoiceNumber,
      contactName: invoice.contactName,
    };
    const existente = await this.viva(invoiceId);
    if (existente) return { ...aDto(existente, extra), reutilizada: true };

    const v = await this.validacion(invoice);
    if (!v.valida) {
      throw new UnprocessableEntityException({
        code: CODIGOS_ERROR_FASE28.EFACTURA_NO_VALIDA,
        message: `La factura no supera la validación de e-factura: ${v.errores.map((e) => e.codigo).join(', ')}`,
        errores: v.errores,
        avisos: v.avisos,
      });
    }
    const fichero = await this.facturae.generate(invoiceId);
    const [xsd] = await this.dbs.db
      .select({ estado: invoices.facturaeXsdStatus })
      .from(invoices)
      .where(eq(invoices.id, invoiceId))
      .limit(1);
    const ctx = this.dbs.getContext();
    try {
      const fila = await this.dbs.db.transaction(async (tx) => {
        await tx.execute(
          sql`select pg_advisory_xact_lock(hashtext(${'efactura:' + invoiceId}))`,
        );
        const [ya] = await tx
          .select()
          .from(efacturas)
          .where(
            and(
              eq(efacturas.companyId, ctx.companyId),
              eq(efacturas.invoiceId, invoiceId),
              inArray(efacturas.estado, [...ESTADOS_EFACTURA_VIVOS]),
            ),
          )
          .limit(1);
        if (ya) return { fila: ya, reutilizada: true };
        const [{ n }] = await tx
          .select({
            n: sql<number>`coalesce(max(${efacturas.numeroEmision}), 0)::int`,
          })
          .from(efacturas)
          .where(
            and(
              eq(efacturas.companyId, ctx.companyId),
              eq(efacturas.invoiceId, invoiceId),
            ),
          );
        const [nueva] = await tx
          .insert(efacturas)
          .values({
            companyId: ctx.companyId,
            invoiceId,
            numeroEmision: Number(n) + 1,
            xml: fichero.xml,
            xmlSha256: sha256Hex(fichero.xml),
            firmada: fichero.signed,
            xsdValida:
              xsd?.estado === 'valido'
                ? true
                : xsd?.estado === 'no_valido'
                  ? false
                  : null,
            avisos: v.avisos,
            createdBy: ctx.userId,
          })
          .returning();
        await this.audit.registrar(tx, {
          entityType: 'efactura',
          entityId: nueva!.id,
          action: 'create',
          newData: { invoiceId, ...resumen(nueva!) },
        });
        return { fila: nueva!, reutilizada: false };
      });
      return {
        ...aDto(fila.fila, extra),
        ...(fila.reutilizada ? { reutilizada: true } : {}),
      };
    } catch (e) {
      if (esUnicaViolada(e)) {
        const ya = await this.viva(invoiceId);
        if (ya) return { ...aDto(ya, extra), reutilizada: true };
      }
      throw e;
    }
  }

  /** Lista de e-facturas visibles (el rol obra solo las de sus obras). */
  async list(query: EFacturasQuery): Promise<EFacturaDto[]> {
    const q = efacturasQuerySchema.parse(query);
    const companyId = this.dbs.getCompanyId();
    const obras = await this.dbs.getObrasAccesibles();
    if (obras !== null && obras.length === 0) return [];
    const rows = await this.dbs.db
      .select({
        e: efacturas,
        invoiceNumber: invoices.invoiceNumber,
        contactName: contacts.legalName,
      })
      .from(efacturas)
      .innerJoin(invoices, eq(invoices.id, efacturas.invoiceId))
      .leftJoin(contacts, eq(contacts.id, invoices.contactId))
      .where(
        and(
          eq(efacturas.companyId, companyId),
          isNull(invoices.deletedAt),
          q.estado ? eq(efacturas.estado, q.estado) : undefined,
          q.invoiceId ? eq(efacturas.invoiceId, q.invoiceId) : undefined,
          obras !== null
            ? inArray(
                efacturas.invoiceId,
                this.dbs.db
                  .selectDistinct({ id: invoiceLines.invoiceId })
                  .from(invoiceLines)
                  .where(inArray(invoiceLines.projectId, obras)),
              )
            : undefined,
        ),
      )
      .orderBy(desc(efacturas.createdAt))
      .limit(q.limite);
    return rows.map((r) =>
      aDto(r.e, { invoiceNumber: r.invoiceNumber, contactName: r.contactName }),
    );
  }

  /** Fila de la empresa con acceso comprobado sobre su factura (404 si no). */
  private async cargar(id: string) {
    const [r] = await this.dbs.db
      .select()
      .from(efacturas)
      .where(
        and(
          eq(efacturas.id, id),
          eq(efacturas.companyId, this.dbs.getCompanyId()),
        ),
      )
      .limit(1);
    if (!r) throw noEncontrada();
    let invoice: InvoiceDto;
    try {
      invoice = await this.invoicesService.get(r.invoiceId);
    } catch (e) {
      if (e instanceof NotFoundException) throw noEncontrada();
      throw e;
    }
    return {
      fila: r,
      extra: {
        invoiceNumber: invoice.invoiceNumber,
        contactName: invoice.contactName,
      },
    };
  }

  async get(id: string): Promise<EFacturaDto> {
    const { fila, extra } = await this.cargar(id);
    return aDto(fila, extra);
  }

  async xml(
    id: string,
  ): Promise<{ xml: string; fileName: string; sha256: string }> {
    const { fila, extra } = await this.cargar(id);
    return {
      xml: fila.xml,
      fileName: `facturae-${extra.invoiceNumber.replace(/[^a-zA-Z0-9_.-]+/g, '_')}-${fila.numeroEmision}.xml`,
      sha256: fila.xmlSha256,
    };
  }

  private async transicion(
    id: string,
    hacia: EstadoEFactura,
    cambios: Partial<typeof efacturas.$inferInsert>,
    versionEsperada: number | undefined,
  ): Promise<EFacturaDto> {
    const { fila, extra } = await this.cargar(id);
    verificarVersion(fila.version, versionEsperada);
    const invalida = () =>
      new ConflictException({
        code: CODIGOS_ERROR_FASE28.EFACTURA_TRANSICION_INVALIDA,
        message: `La e-factura está «${fila.estado}»: no puede pasar a «${hacia}»`,
        estadoActual: fila.estado,
      });
    if (!puedeTransitarEFactura(fila.estado as EstadoEFactura, hacia)) {
      throw invalida();
    }
    const nueva = await this.dbs.db.transaction(async (tx) => {
      const [row] = await tx
        .update(efacturas)
        .set({
          ...cambios,
          estado: hacia,
          updatedAt: new Date(),
          version: incrementarVersion(efacturas),
        })
        .where(
          and(
            eq(efacturas.id, id),
            eq(efacturas.estado, fila.estado),
            condicionVersion(efacturas, versionEsperada),
          ),
        )
        .returning();
      if (!row) {
        return falloActualizacion(tx, efacturas, id, versionEsperada, invalida);
      }
      await this.audit.registrar(tx, {
        entityType: 'efactura',
        entityId: id,
        action: 'update',
        oldData: resumen(fila),
        newData: resumen(row),
        meta: { transicion: `${fila.estado}->${hacia}` },
      });
      return row;
    });
    return aDto(nueva, extra);
  }

  /** Registra el envío (canal y referencia de registro, p. ej. el nº de FACe). */
  enviar(id: string, input: EFacturaEnvioInput, version?: number) {
    const d = efacturaEnvioSchema.parse(input);
    return this.transicion(
      id,
      'enviada',
      { canal: d.canal, referenciaEnvio: d.referencia, enviadaAt: new Date() },
      version,
    );
  }

  /** Acuse del destinatario: aceptada o rechazada (con motivo). */
  acuse(id: string, input: EFacturaAcuseInput, version?: number) {
    const d = efacturaAcuseSchema.parse(input);
    return this.transicion(
      id,
      d.resultado,
      {
        referenciaAcuse: d.referencia ?? null,
        acuseAt: new Date(),
        motivo: d.resultado === 'rechazada' ? (d.motivo ?? null) : null,
      },
      version,
    );
  }

  /** Anula una e-factura generada y no enviada (permite emitir otra). */
  anular(id: string, input: EFacturaAnularInput, version?: number) {
    const d = efacturaAnularSchema.parse(input);
    return this.transicion(id, 'anulada', { motivo: d.motivo }, version);
  }
}
