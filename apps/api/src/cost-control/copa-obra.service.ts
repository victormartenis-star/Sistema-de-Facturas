import {
  ConflictException,
  Injectable,
  UnprocessableEntityException,
} from '@nestjs/common';
import { and, asc, eq, inArray, isNull, lte, ne, sql } from 'drizzle-orm';
import {
  budgets,
  complementaryAccrualLines,
  complementaryAccruals,
  copaExecutiveCloses,
  invoiceLines,
  invoices,
  paymentMilestones,
  paymentSettlements,
  projects,
  type CopaExecutiveClose,
  type DbOrTx,
} from '@erp/db';
import {
  cierreCopaDtoSchema,
  cifrasCopaTexto,
  consolidarCopa,
  controlCopaCierre,
  copaDtoSchema,
  copaObra,
  fechasCierreMes,
  mulDivRound,
  toCents,
  type CierreCopaDto,
  type ControlPrevio,
  type CopaDto,
  type EntradaCopaObra,
  type PeriodoAnaliticaInput,
} from '@erp/shared';
import { AuditService } from '../audit/audit.service';
import {
  completarIdempotenciaTx,
  reservarIdempotenciaTx,
} from '../common/idempotencia/idempotencia-transaccional';
import { getRequestContext } from '../common/request-context';
import { DbService } from '../db/db.service';
import { ControlObraService } from './control-obra.service';
import { ControlPresupuestarioService } from './control-presupuestario.service';

/**
 * Opción 2 · Tramo 3 — Cuadro ejecutivo CO-PA por obra y consolidado de la
 * empresa a fin de mes: ingresos devengados (certificado a origen + obra
 * ejecutada no certificada periodificada), costes devengados (real +
 * periodificado, incluidos servicios de subcontrata sin factura), margen
 * devengado y en caja (cobrado − pagado en base) y desviación frente al
 * vigente. El cierre ejecutivo congela las cifras (una vez por obra y mes).
 */
@Injectable()
export class CopaObraService {
  constructor(
    private readonly dbs: DbService,
    private readonly audit: AuditService,
    private readonly control: ControlPresupuestarioService,
    private readonly controlObra: ControlObraService,
  ) {}

  private corte(p: PeriodoAnaliticaInput) {
    try {
      return fechasCierreMes(p.ejercicio, p.mes).hasta;
    } catch {
      throw new UnprocessableEntityException({
        code: 'BUDGET_PERIOD_INVALID',
        message: 'Periodo no válido',
      });
    }
  }

  /** Obras de la empresa visibles para el usuario (rol obra: las suyas). */
  private async obras(ex: DbOrTx) {
    const accesibles = await this.dbs.getObrasAccesibles(ex);
    if (accesibles !== null && accesibles.length === 0) return [];
    return ex
      .select({ id: projects.id, codigo: projects.code, nombre: projects.name })
      .from(projects)
      .where(
        and(
          eq(projects.companyId, this.dbs.getCompanyId()),
          isNull(projects.deletedAt),
          ...(accesibles === null ? [] : [inArray(projects.id, accesibles)]),
        ),
      )
      .orderBy(asc(projects.code));
  }

  /** Pagado en base por obra: base de compra × liquidado / vencimientos. */
  private async pagado(ex: DbOrTx, ids: readonly string[], hasta: string) {
    const out = new Map(ids.map((id) => [id, 0n]));
    if (ids.length === 0) return out;
    const compras = await ex
      .select({
        invoiceId: invoiceLines.invoiceId,
        projectId: invoiceLines.projectId,
        base: sql<string>`sum(${invoiceLines.baseAmount})::text`,
      })
      .from(invoiceLines)
      .innerJoin(invoices, eq(invoices.id, invoiceLines.invoiceId))
      .where(
        and(
          inArray(invoiceLines.projectId, [...ids]),
          eq(invoices.companyId, this.dbs.getCompanyId()),
          eq(invoices.kind, 'compra'),
          ne(invoices.status, 'anulada'),
          isNull(invoices.deletedAt),
          lte(invoices.issueDate, hasta),
        ),
      )
      .groupBy(invoiceLines.invoiceId, invoiceLines.projectId);
    const facturas = [...new Set(compras.map((c) => c.invoiceId))];
    if (facturas.length === 0) return out;
    const venc = await ex
      .select({
        invoiceId: paymentMilestones.invoiceId,
        total: sql<string>`coalesce(sum(${paymentMilestones.amount}), 0)::text`,
        liquidado: sql<string>`coalesce(sum((select coalesce(sum(${paymentSettlements.amount}), 0) from ${paymentSettlements}
          where ${paymentSettlements.milestoneId} = ${paymentMilestones.id}
            and ${paymentSettlements.status} = 'vigente'
            and ${paymentSettlements.settledOn} <= ${hasta})), 0)::text`,
      })
      .from(paymentMilestones)
      .where(
        and(
          inArray(paymentMilestones.invoiceId, facturas),
          eq(paymentMilestones.direction, 'pago'),
        ),
      )
      .groupBy(paymentMilestones.invoiceId);
    const porFactura = new Map(venc.map((v) => [v.invoiceId, v]));
    for (const c of compras) {
      const v = porFactura.get(c.invoiceId);
      const total = v ? toCents(v.total) : 0n;
      if (!v || total === 0n || !c.projectId) continue;
      out.set(
        c.projectId,
        out.get(c.projectId)! +
          mulDivRound(toCents(c.base), toCents(v.liquidado), total),
      );
    }
    return out;
  }

  /** Producción no certificada periodificada (complementaria aprobada del mes). */
  private async produccionNoCertificada(
    ex: DbOrTx,
    ids: readonly string[],
    p: PeriodoAnaliticaInput,
  ) {
    const out = new Map(ids.map((id) => [id, 0n]));
    if (ids.length === 0) return out;
    const filas = await ex
      .select({
        projectId: complementaryAccrualLines.projectId,
        total: sql<string>`sum(${complementaryAccrualLines.amountCents})::text`,
      })
      .from(complementaryAccrualLines)
      .innerJoin(
        complementaryAccruals,
        eq(complementaryAccruals.id, complementaryAccrualLines.accrualId),
      )
      .where(
        and(
          eq(complementaryAccruals.companyId, this.dbs.getCompanyId()),
          eq(complementaryAccruals.status, 'aprobada'),
          eq(complementaryAccruals.year, p.ejercicio),
          eq(complementaryAccruals.month, p.mes),
          eq(complementaryAccrualLines.kind, 'produccion'),
          inArray(complementaryAccrualLines.projectId, [...ids]),
        ),
      )
      .groupBy(complementaryAccrualLines.projectId);
    for (const f of filas) out.set(f.projectId, BigInt(f.total));
    return out;
  }

  private async entradas(
    ex: DbOrTx,
    obras: readonly { id: string }[],
    p: PeriodoAnaliticaInput,
    hasta: string,
  ): Promise<EntradaCopaObra[]> {
    const ids = obras.map((o) => o.id);
    const [mags, periodificado, produccion, pagado] = await Promise.all([
      this.control.magnitudesControlObras(ex, ids, hasta),
      this.controlObra.periodificadoMes(ex, ids, p.ejercicio, p.mes),
      this.produccionNoCertificada(ex, ids, p),
      this.pagado(ex, ids, hasta),
    ]);
    return ids.map((id) => {
      const m = mags.get(id)!;
      return {
        projectId: id,
        vigente: m.original + m.modificaciones,
        certificado: m.certificado,
        produccionNoCertificada: produccion.get(id)!,
        costeReal: m.costeReal,
        periodificado: periodificado
          .get(id)!
          .reduce((s, l) => s + l.importe, 0n),
        cobrado: m.cobrado,
        pagado: pagado.get(id)!,
      };
    });
  }

  async consultar(p: PeriodoAnaliticaInput): Promise<CopaDto> {
    const hasta = this.corte(p);
    const ex = this.dbs.db;
    const obras = await this.obras(ex);
    const c = consolidarCopa(await this.entradas(ex, obras, p, hasta));
    return copaDtoSchema.parse({
      ejercicio: p.ejercicio,
      mes: p.mes,
      fechaCorte: hasta,
      obras: c.obras.map((o, i) => ({
        projectId: o.projectId,
        codigo: obras[i].codigo,
        nombre: obras[i].nombre,
        ...cifrasCopaTexto(o),
      })),
      totales: cifrasCopaTexto(c.totales),
    });
  }

  private cierreDto(
    p: PeriodoAnaliticaInput,
    hasta: string,
    filas: readonly CopaExecutiveClose[],
    obras: ReadonlyMap<string, { codigo: string; nombre: string }>,
  ): CierreCopaDto {
    return cierreCopaDtoSchema.parse({
      ejercicio: p.ejercicio,
      mes: p.mes,
      fechaCorte: hasta,
      cierres: filas
        .filter((f) => obras.has(f.projectId))
        .map((f) => ({
          id: f.id,
          projectId: f.projectId,
          ...obras.get(f.projectId)!,
          ...cifrasCopaTexto(
            copaObra({
              projectId: f.projectId,
              vigente: f.currentBudgetCents,
              certificado: f.certifiedCents,
              produccionNoCertificada: f.uncertifiedProductionCents,
              costeReal: f.actualCostCents,
              periodificado: f.accruedCostCents,
              cobrado: f.collectedCents,
              pagado: f.paidCents,
            }),
          ),
          creadoPor: f.createdBy,
          creadoEn: f.createdAt.toISOString(),
        })),
    });
  }

  async cierres(p: PeriodoAnaliticaInput): Promise<CierreCopaDto> {
    const hasta = this.corte(p);
    const ex = this.dbs.db;
    const obras = await this.obras(ex);
    const filas = await ex
      .select()
      .from(copaExecutiveCloses)
      .where(
        and(
          eq(copaExecutiveCloses.companyId, this.dbs.getCompanyId()),
          eq(copaExecutiveCloses.year, p.ejercicio),
          eq(copaExecutiveCloses.month, p.mes),
        ),
      );
    return this.cierreDto(
      p,
      hasta,
      filas,
      new Map(obras.map((o) => [o.id, o])),
    );
  }

  /**
   * Fase 39 — control `cierre_copa` del checklist de cierre, sobre toda la
   * empresa (sin filtro por obra del usuario): obras con presupuesto activo,
   * CO-PA congelado del mes y aprobación de la complementaria del mes. Con
   * `ex` se recalcula dentro de la transacción del cierre atómico.
   */
  async controlCierre(
    ex: DbOrTx,
    ejercicio: number,
    mes: number,
  ): Promise<ControlPrevio> {
    const companyId = this.dbs.getCompanyId();
    const [[obras], [cierre], [complementaria]] = await Promise.all([
      ex
        .select({ n: sql<number>`count(distinct ${projects.id})::int` })
        .from(projects)
        .innerJoin(budgets, eq(budgets.projectId, projects.id))
        .where(
          and(
            eq(projects.companyId, companyId),
            isNull(projects.deletedAt),
            eq(budgets.companyId, companyId),
            eq(budgets.status, 'activo'),
            isNull(budgets.deletedAt),
          ),
        ),
      ex
        .select({
          obras: sql<number>`count(*)::int`,
          // El último congelado del mes (un CO-PA por obra y mes).
          creadoEnMs: sql<
            number | null
          >`floor(extract(epoch from max(${copaExecutiveCloses.createdAt})) * 1000)::float8`,
        })
        .from(copaExecutiveCloses)
        .where(
          and(
            eq(copaExecutiveCloses.companyId, companyId),
            eq(copaExecutiveCloses.year, ejercicio),
            eq(copaExecutiveCloses.month, mes),
          ),
        ),
      ex
        .select({ en: complementaryAccruals.approvedAt })
        .from(complementaryAccruals)
        .where(
          and(
            eq(complementaryAccruals.companyId, companyId),
            eq(complementaryAccruals.year, ejercicio),
            eq(complementaryAccruals.month, mes),
            eq(complementaryAccruals.status, 'aprobada'),
          ),
        ),
    ]);
    return controlCopaCierre({
      obrasConPresupuesto: obras?.n ?? 0,
      cierre:
        cierre && cierre.obras > 0 && cierre.creadoEnMs !== null
          ? {
              obras: cierre.obras,
              creadoEn: new Date(Number(cierre.creadoEnMs)),
            }
          : null,
      complementariaAprobadaEn: complementaria?.en ?? null,
    });
  }

  /** Congela el CO-PA del mes de todas las obras de la empresa (una vez). */
  async cerrar(
    p: PeriodoAnaliticaInput,
    clave?: string,
  ): Promise<CierreCopaDto> {
    const hasta = this.corte(p);
    const companyId = this.dbs.getCompanyId();
    const userId = getRequestContext()!.userId;
    return this.dbs.db.transaction(async (tx) => {
      const idem = await reservarIdempotenciaTx(tx, {
        companyId,
        userId,
        clave,
        ruta: '/control-presupuestario/copa/cierres',
        metodo: 'POST',
        cuerpo: p,
        contexto: { ejercicio: p.ejercicio, mes: p.mes },
      });
      if (idem.repetida) return cierreCopaDtoSchema.parse(idem.respuesta);
      await tx.execute(
        sql`select pg_advisory_xact_lock(hashtext(${`copa:${companyId}:${p.ejercicio}:${p.mes}`}))`,
      );
      const [existe] = await tx
        .select({ id: copaExecutiveCloses.id })
        .from(copaExecutiveCloses)
        .where(
          and(
            eq(copaExecutiveCloses.companyId, companyId),
            eq(copaExecutiveCloses.year, p.ejercicio),
            eq(copaExecutiveCloses.month, p.mes),
          ),
        )
        .limit(1);
      if (existe)
        throw new ConflictException({
          code: 'COPA_CLOSE_EXISTS',
          message: `El CO-PA de ${p.mes}/${p.ejercicio} ya está cerrado`,
        });
      const obras = await this.obras(tx);
      if (obras.length === 0)
        throw new UnprocessableEntityException({
          code: 'COPA_NO_PROJECTS',
          message: 'No hay obras que cerrar',
        });
      const filas = (await this.entradas(tx, obras, p, hasta)).map(copaObra);
      const creadas = await tx
        .insert(copaExecutiveCloses)
        .values(
          filas.map((f) => ({
            companyId,
            projectId: f.projectId,
            year: p.ejercicio,
            month: p.mes,
            cutOffDate: hasta,
            currentBudgetCents: f.vigente,
            certifiedCents: f.certificado,
            uncertifiedProductionCents: f.produccionNoCertificada,
            revenueCents: f.ingresos,
            actualCostCents: f.costeReal,
            accruedCostCents: f.periodificado,
            costCents: f.costes,
            marginCents: f.margen,
            marginBps: f.margenBps,
            collectedCents: f.cobrado,
            paidCents: f.pagado,
            cashMarginCents: f.margenCaja,
            deviationCents: f.desviacion,
            deviationBps: f.desviacionBps,
            createdBy: userId,
          })),
        )
        .returning();
      const dto = this.cierreDto(
        p,
        hasta,
        creadas,
        new Map(obras.map((o) => [o.id, o])),
      );
      for (const c of dto.cierres)
        await this.audit.registrar(tx, {
          entityType: 'copa_executive_close',
          entityId: c.id,
          action: 'create',
          newData: {
            projectId: c.projectId,
            ejercicio: p.ejercicio,
            mes: p.mes,
            ingresosCentimos: c.ingresosCentimos,
            costesCentimos: c.costesCentimos,
            margenCentimos: c.margenCentimos,
            margenCajaCentimos: c.margenCajaCentimos,
          },
          meta: { opcion: 2, tramo: 3 },
        });
      await completarIdempotenciaTx(tx, idem.id, 201, dto);
      return dto;
    });
  }
}
