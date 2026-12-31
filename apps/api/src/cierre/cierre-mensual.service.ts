import {
  ConflictException,
  ForbiddenException,
  HttpException,
  Injectable,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import {
  and,
  asc,
  desc,
  eq,
  inArray,
  isNotNull,
  isNull,
  lte,
  sql,
} from 'drizzle-orm';
import {
  budgetItems,
  budgets,
  cashReceipts,
  costAccrualLines,
  costAccruals,
  deliveryNotes,
  fiscalPeriodReopenings,
  fiscalPeriods,
  invoiceLines,
  invoices,
  prlCaeAlertas,
  type CostAccrual,
  type DbOrTx,
  type Tx,
} from '@erp/db';
import {
  CODIGOS_CONFLICTO_CIERRE_MENSUAL,
  ErrorCierreMensual,
  asientoPeriodificacion,
  calcularPeriodificacion,
  controlAviso,
  controlPeriodificacion,
  cuadreAsiento,
  desviacionesObra,
  fechasCierreMes,
  fromCents,
  periodificacionDtoSchema,
  propuestaPeriodificacionDtoSchema,
  reaperturaPeriodoDtoSchema,
  toCents,
  validarAprobacionPeriodificacion,
  validarReapertura,
  type AlbaranDevengado,
  type ControlAutomaticoDto,
  type ControlPrevio,
  type LineaPeriodificacion,
  type PeriodificacionDto,
  type PropuestaPeriodificacionDto,
  type ReaperturaPeriodoDto,
} from '@erp/shared';
import { AuditService } from '../audit/audit.service';
import {
  completarIdempotenciaTx,
  reservarIdempotenciaTx,
} from '../common/idempotencia/idempotencia-transaccional';
import { getRequestContext } from '../common/request-context';
import { exigirIfMatchPositivo } from '../common/version';
import { ContabilidadService } from '../contabilidad/contabilidad.service';
import { CopaObraService } from '../cost-control/copa-obra.service';
import { PeriodificacionComplementariaService } from './periodificacion-complementaria.service';
import { DevengoInteresesPolizasService } from '../devengo-intereses-polizas/devengo-intereses-polizas.service';
import { RevaloracionDivisasService } from '../revaloracion-divisas/revaloracion-divisas.service';
import { DbService } from '../db/db.service';

const CONFLICTOS = new Set<string>(CODIGOS_CONFLICTO_CIERRE_MENSUAL);

const precondicionFallida = (versionActual: number) =>
  new HttpException({ code: 'VERSION_CONFLICT', versionActual }, 412);

/** `ErrorCierreMensual` → RFC 7807 (403 / 404 / 409 / 422). */
function errorCierre(
  code: string,
  message: string,
  detalle?: Record<string, unknown>,
): HttpException {
  const cuerpo = { code, message, ...detalle };
  if (code === 'SOD_CONFLICT') return new ForbiddenException(cuerpo);
  if (code.endsWith('_NOT_FOUND')) return new NotFoundException(cuerpo);
  return CONFLICTOS.has(code)
    ? new ConflictException(cuerpo)
    : new UnprocessableEntityException(cuerpo);
}

function regla<T>(fn: () => T): T {
  try {
    return fn();
  } catch (e) {
    if (e instanceof ErrorCierreMensual)
      throw errorCierre(e.code, e.message, e.detalle);
    throw e;
  }
}

const enEuros = (c: ControlPrevio): ControlAutomaticoDto => ({
  estado: c.estado,
  detalle: c.detalle,
  incidencias: c.incidencias,
  importe: c.importe === null ? null : fromCents(c.importe),
});

type AlbaranConNumero = AlbaranDevengado & { numero: string };

/**
 * Opción 2 · Tramo 1 — Cierre mensual asistido: periodificación de costes
 * devengados no facturados (asiento a fin de mes y reversión el día 1 del
 * siguiente, en la misma transacción), controles previos del checklist y
 * reapertura justificada del mes. Contabiliza solo a través de
 * `ContabilidadService` (cuadre, periodo cerrado, numeración y auditoría).
 */
@Injectable()
export class CierreMensualService {
  constructor(
    private readonly dbs: DbService,
    private readonly audit: AuditService,
    private readonly contabilidad: ContabilidadService,
    private readonly revaloracion: RevaloracionDivisasService,
    private readonly devengoIntereses: DevengoInteresesPolizasService,
    private readonly complementaria: PeriodificacionComplementariaService,
    private readonly copa: CopaObraService,
  ) {}

  private usuario(): string {
    return getRequestContext()!.userId;
  }

  private fechas(ejercicio: number, mes: number) {
    return regla(() => fechasCierreMes(ejercicio, mes));
  }

  /** Serializa preparar, recalcular, aprobar y anular de un mismo mes. */
  private async bloquearMes(tx: Tx, ejercicio: number, mes: number) {
    await tx.execute(
      sql`select pg_advisory_xact_lock(hashtext(${`cierre-mensual:${this.dbs.getCompanyId()}:${ejercicio}:${mes}`}))`,
    );
  }

  /* ───────────────────────── costes devengados ───────────────────────── */

  /**
   * Albaranes validados (o facturados después del corte, o con factura sin
   * aprobar) con fecha hasta el corte e imputados a obra: su coste aún no
   * está en la cuenta de resultados del mes.
   */
  async albaranesDevengados(
    ex: DbOrTx,
    hasta: string,
  ): Promise<AlbaranConNumero[]> {
    const filas = await ex
      .select({
        id: deliveryNotes.id,
        numero: deliveryNotes.noteNumber,
        obraId: deliveryNotes.projectId,
        proveedorId: deliveryNotes.contactId,
        fecha: deliveryNotes.noteDate,
        importe: deliveryNotes.amount,
      })
      .from(deliveryNotes)
      .leftJoin(invoices, eq(invoices.id, deliveryNotes.invoiceId))
      .where(
        and(
          eq(deliveryNotes.companyId, this.dbs.getCompanyId()),
          isNull(deliveryNotes.deletedAt),
          inArray(deliveryNotes.status, ['validado', 'facturado']),
          lte(deliveryNotes.noteDate, hasta),
          isNotNull(deliveryNotes.projectId),
          sql`(${invoices.id} is null
            or ${invoices.deletedAt} is not null
            or ${invoices.issueDate} > ${hasta}
            or ${invoices.status} not in ('aprobada', 'pagada', 'rectificada'))`,
        ),
      );
    return filas.map((f) => ({
      albaranId: f.id,
      numero: f.numero,
      obraId: f.obraId!,
      proveedorId: f.proveedorId,
      fecha: f.fecha,
      importe: toCents(f.importe),
    }));
  }

  private async aprobadaDelMes(
    ex: DbOrTx,
    ejercicio: number,
    mes: number,
  ): Promise<CostAccrual | undefined> {
    const [a] = await ex
      .select()
      .from(costAccruals)
      .where(
        and(
          eq(costAccruals.companyId, this.dbs.getCompanyId()),
          eq(costAccruals.year, ejercicio),
          eq(costAccruals.month, mes),
          eq(costAccruals.status, 'aprobada'),
        ),
      );
    return a;
  }

  /* ───────────────────────── controles previos ───────────────────────── */

  /**
   * Controles del checklist de la Opción 2 (null si el código no es suyo).
   * `ex` permite recalcularlos dentro de la transacción del cierre.
   */
  async controlPrevio(
    codigo: string,
    p: { ejercicio: number; mes: number; hasta: string },
    ex: DbOrTx = this.dbs.db,
  ): Promise<ControlAutomaticoDto | null> {
    const companyId = this.dbs.getCompanyId();
    switch (codigo) {
      case 'periodificacion_costes': {
        const pendientes = await this.albaranesDevengados(ex, p.hasta);
        const aprobada = await this.aprobadaDelMes(ex, p.ejercicio, p.mes);
        const cubiertos = aprobada
          ? (
              await ex
                .select({ id: costAccrualLines.deliveryNoteId })
                .from(costAccrualLines)
                .where(eq(costAccrualLines.accrualId, aprobada.id))
            ).map((l) => l.id)
          : [];
        return enEuros(
          controlPeriodificacion({
            pendientes,
            aprobada: aprobada ? { albaranes: cubiertos } : null,
          }),
        );
      }
      case 'revaloracion_divisas':
        return enEuros(
          await this.revaloracion.controlCierre(ex, p.ejercicio, p.mes),
        );
      case 'devengo_intereses_polizas':
        return enEuros(
          await this.devengoIntereses.controlCierre(ex, p.ejercicio, p.mes),
        );
      case 'periodificacion_complementaria':
        return enEuros(
          await this.complementaria.controlCierre(ex, p.ejercicio, p.mes),
        );
      case 'cierre_copa':
        return enEuros(await this.copa.controlCierre(ex, p.ejercicio, p.mes));
      case 'facturas_borrador': {
        const [f] = await ex
          .select({
            n: sql<number>`count(*)::int`,
            importe: sql<string>`coalesce(sum(${invoices.totalAmount}), 0)::text`,
          })
          .from(invoices)
          .where(
            and(
              eq(invoices.companyId, companyId),
              eq(invoices.status, 'borrador'),
              isNull(invoices.deletedAt),
              lte(invoices.issueDate, p.hasta),
            ),
          );
        return enEuros(
          controlAviso(f.n, toCents(f.importe), {
            ok: 'Sin facturas en borrador hasta fin de mes',
            aviso: (n) => `${n} factura(s) en borrador hasta fin de mes`,
          }),
        );
      }
      case 'cobros_sin_aplicar': {
        const [f] = await ex
          .select({
            n: sql<number>`count(*)::int`,
            importe: sql<string>`coalesce(sum(${cashReceipts.amountCents}), 0)::text`,
          })
          .from(cashReceipts)
          .where(
            and(
              eq(cashReceipts.companyId, companyId),
              eq(cashReceipts.status, 'borrador'),
              lte(cashReceipts.receivedOn, p.hasta),
            ),
          );
        return enEuros(
          controlAviso(f.n, BigInt(f.importe), {
            ok: 'Sin cobros recibidos pendientes de aplicar',
            aviso: (n) => `${n} cobro(s) recibido(s) sin aplicar`,
          }),
        );
      }
      case 'alertas_prl_cae': {
        const [f] = await ex
          .select({ n: sql<number>`count(*)::int` })
          .from(prlCaeAlertas)
          .where(
            and(
              eq(prlCaeAlertas.companyId, companyId),
              eq(prlCaeAlertas.estado, 'abierta'),
              lte(prlCaeAlertas.fecha, p.hasta),
            ),
          );
        return enEuros(
          controlAviso(f.n, null, {
            ok: 'Sin alertas PRL/CAE abiertas',
            aviso: (n) => `${n} alerta(s) PRL/CAE abierta(s) hasta fin de mes`,
          }),
        );
      }
      default:
        return null;
    }
  }

  /* ─────────────────────────── DTO y cálculo ─────────────────────────── */

  private async desviaciones(
    ex: DbOrTx,
    hasta: string,
    devengado: Map<string, bigint>,
  ) {
    const obras = [...devengado.keys()];
    if (obras.length === 0) return [];
    const companyId = this.dbs.getCompanyId();
    const [pres, inc] = await Promise.all([
      ex
        .select({
          obraId: budgets.projectId,
          total: sql<string>`coalesce(sum(${budgetItems.totalAmount}), 0)::text`,
        })
        .from(budgetItems)
        .innerJoin(budgets, eq(budgets.id, budgetItems.budgetId))
        .where(
          and(
            eq(budgets.companyId, companyId),
            eq(budgets.status, 'activo'),
            isNull(budgets.deletedAt),
            inArray(budgets.projectId, obras),
          ),
        )
        .groupBy(budgets.projectId),
      ex
        .select({
          obraId: invoiceLines.projectId,
          total: sql<string>`coalesce(sum(${invoiceLines.baseAmount}), 0)::text`,
        })
        .from(invoiceLines)
        .innerJoin(invoices, eq(invoices.id, invoiceLines.invoiceId))
        .where(
          and(
            eq(invoices.companyId, companyId),
            eq(invoices.kind, 'compra'),
            inArray(invoices.status, ['aprobada', 'pagada', 'rectificada']),
            isNull(invoices.deletedAt),
            lte(invoices.issueDate, hasta),
            inArray(invoiceLines.projectId, obras),
          ),
        )
        .groupBy(invoiceLines.projectId),
    ]);
    return desviacionesObra({
      obras,
      presupuesto: new Map(pres.map((r) => [r.obraId!, toCents(r.total)])),
      incurrido: new Map(inc.map((r) => [r.obraId!, toCents(r.total)])),
      devengado,
    }).map((d) => ({
      obraId: d.obraId,
      presupuestoCentimos: d.presupuesto?.toString() ?? null,
      incurridoCentimos: d.incurrido.toString(),
      devengadoCentimos: d.devengado.toString(),
      totalCentimos: d.total.toString(),
      desviacionCentimos: d.desviacion?.toString() ?? null,
      desviacionBp: d.desviacionBp?.toString() ?? null,
    }));
  }

  private async cuerpo(
    ex: DbOrTx,
    ejercicio: number,
    mes: number,
    lineas: (LineaPeriodificacion & { numero: string })[],
  ): Promise<PropuestaPeriodificacionDto> {
    const f = this.fechas(ejercicio, mes);
    const allowed = await this.dbs.getObrasAccesibles(ex);
    const visibles = lineas.filter(
      (l) => allowed === null || allowed.includes(l.obraId),
    );
    const devengado = new Map<string, bigint>();
    for (const l of visibles)
      devengado.set(l.obraId, (devengado.get(l.obraId) ?? 0n) + l.importe);
    const c = cuadreAsiento(asientoPeriodificacion(visibles, 'cuadre'));
    return {
      ejercicio,
      mes,
      fechaCorte: f.hasta,
      fechaReversion: f.reversion,
      totalCentimos: visibles.reduce((s, l) => s + l.importe, 0n).toString(),
      lineas: visibles.map((l) => ({
        posicion: l.posicion,
        albaranId: l.albaranId,
        numeroAlbaran: l.numero,
        obraId: l.obraId,
        proveedorId: l.proveedorId,
        fecha: l.fecha,
        importeCentimos: l.importe.toString(),
        cuenta: l.cuenta,
      })),
      obras: await this.desviaciones(ex, f.hasta, devengado),
      cuadre: {
        debeCentimos: c.debe.toString(),
        haberCentimos: c.haber.toString(),
      },
    };
  }

  private async calcular(ex: DbOrTx, ejercicio: number, mes: number) {
    const f = this.fechas(ejercicio, mes);
    const albaranes = await this.albaranesDevengados(ex, f.hasta);
    const numeros = new Map(albaranes.map((a) => [a.albaranId, a.numero]));
    const r = calcularPeriodificacion({ hasta: f.hasta, albaranes });
    return {
      fechas: f,
      calculo: r,
      lineas: r.lineas.map((l) => ({
        ...l,
        numero: numeros.get(l.albaranId)!,
      })),
    };
  }

  private async lineasDe(ex: DbOrTx, accrualId: string) {
    const filas = await ex
      .select({
        posicion: costAccrualLines.position,
        albaranId: costAccrualLines.deliveryNoteId,
        numero: deliveryNotes.noteNumber,
        obraId: costAccrualLines.projectId,
        proveedorId: costAccrualLines.contactId,
        fecha: costAccrualLines.noteDate,
        importe: costAccrualLines.amountCents,
        cuenta: costAccrualLines.expenseAccount,
      })
      .from(costAccrualLines)
      .innerJoin(
        deliveryNotes,
        eq(deliveryNotes.id, costAccrualLines.deliveryNoteId),
      )
      .where(eq(costAccrualLines.accrualId, accrualId))
      .orderBy(asc(costAccrualLines.position));
    return filas;
  }

  private async dto(ex: DbOrTx, a: CostAccrual): Promise<PeriodificacionDto> {
    const base = await this.cuerpo(
      ex,
      a.year,
      a.month,
      await this.lineasDe(ex, a.id),
    );
    return periodificacionDtoSchema.parse({
      ...base,
      id: a.id,
      estado: a.status,
      asientoId: a.journalEntryId,
      asientoReversionId: a.reversalEntryId,
      preparadaPor: a.preparedBy,
      aprobadaPor: a.approvedBy,
      aprobadaEn: a.approvedAt?.toISOString() ?? null,
      anuladaEn: a.cancelledAt?.toISOString() ?? null,
      motivoAnulacion: a.cancelReason,
      version: a.version,
    });
  }

  private async leer(ex: DbOrTx, id: string): Promise<CostAccrual> {
    const [a] = await ex
      .select()
      .from(costAccruals)
      .where(
        and(
          eq(costAccruals.id, id),
          eq(costAccruals.companyId, this.dbs.getCompanyId()),
        ),
      );
    if (!a)
      throw errorCierre('ACCRUAL_NOT_FOUND', 'Periodificación no encontrada');
    return a;
  }

  private async exigirMesAbierto(tx: Tx, ejercicio: number, mes: number) {
    const [p] = await tx
      .select({ status: fiscalPeriods.status })
      .from(fiscalPeriods)
      .where(
        and(
          eq(fiscalPeriods.companyId, this.dbs.getCompanyId()),
          eq(fiscalPeriods.year, ejercicio),
          eq(fiscalPeriods.month, mes),
        ),
      );
    if (p?.status === 'cerrado')
      throw errorCierre(
        'CLOSE_PERIOD_CLOSED',
        `El periodo ${mes}/${ejercicio} está cerrado`,
      );
  }

  /* ───────────────────────────── lecturas ───────────────────────────── */

  async propuesta(
    ejercicio: number,
    mes: number,
  ): Promise<PropuestaPeriodificacionDto> {
    const { lineas } = await this.calcular(this.dbs.db, ejercicio, mes);
    return propuestaPeriodificacionDtoSchema.parse(
      await this.cuerpo(this.dbs.db, ejercicio, mes, lineas),
    );
  }

  async listar(ejercicio: number, mes: number): Promise<PeriodificacionDto[]> {
    this.fechas(ejercicio, mes);
    const filas = await this.dbs.db
      .select()
      .from(costAccruals)
      .where(
        and(
          eq(costAccruals.companyId, this.dbs.getCompanyId()),
          eq(costAccruals.year, ejercicio),
          eq(costAccruals.month, mes),
        ),
      )
      .orderBy(desc(costAccruals.createdAt));
    const out: PeriodificacionDto[] = [];
    for (const a of filas) out.push(await this.dto(this.dbs.db, a));
    return out;
  }

  async obtener(id: string): Promise<PeriodificacionDto> {
    return this.dto(this.dbs.db, await this.leer(this.dbs.db, id));
  }

  /* ───────────────────────────── mutaciones ───────────────────────────── */

  private async guardarLineas(
    tx: Tx,
    accrualId: string,
    lineas: LineaPeriodificacion[],
  ) {
    if (lineas.length === 0) return;
    await tx.insert(costAccrualLines).values(
      lineas.map((l) => ({
        companyId: this.dbs.getCompanyId(),
        accrualId,
        position: l.posicion,
        projectId: l.obraId,
        contactId: l.proveedorId,
        deliveryNoteId: l.albaranId,
        noteDate: l.fecha,
        amountCents: l.importe,
        expenseAccount: l.cuenta,
      })),
    );
  }

  /** Prepara la periodificación del mes en borrador (una viva por mes). */
  async preparar(
    ejercicio: number,
    mes: number,
    clave?: string,
  ): Promise<PeriodificacionDto> {
    const companyId = this.dbs.getCompanyId();
    this.fechas(ejercicio, mes);
    return this.dbs.db.transaction(async (tx) => {
      const idem = await reservarIdempotenciaTx(tx, {
        companyId,
        userId: this.usuario(),
        clave,
        ruta: `/cierre-mensual/${ejercicio}/${mes}/periodificacion`,
        metodo: 'POST',
        cuerpo: {},
        contexto: { ejercicio, mes },
      });
      if (idem.repetida) return periodificacionDtoSchema.parse(idem.respuesta);
      await this.bloquearMes(tx, ejercicio, mes);
      await this.exigirMesAbierto(tx, ejercicio, mes);
      const [viva] = await tx
        .select({ id: costAccruals.id })
        .from(costAccruals)
        .where(
          and(
            eq(costAccruals.companyId, companyId),
            eq(costAccruals.year, ejercicio),
            eq(costAccruals.month, mes),
            inArray(costAccruals.status, ['borrador', 'aprobada']),
          ),
        );
      if (viva)
        throw errorCierre(
          'ACCRUAL_EXISTS',
          `Ya hay una periodificación viva para ${mes}/${ejercicio}`,
          { periodificacionId: viva.id },
        );
      const { fechas, calculo } = await this.calcular(tx, ejercicio, mes);
      const [a] = await tx
        .insert(costAccruals)
        .values({
          companyId,
          year: ejercicio,
          month: mes,
          cutOffDate: fechas.hasta,
          reversalDate: fechas.reversion,
          totalCents: calculo.total,
          linesCount: calculo.lineas.length,
          preparedBy: this.usuario(),
        })
        .returning();
      await this.guardarLineas(tx, a.id, calculo.lineas);
      const dto = await this.dto(tx, a);
      await completarIdempotenciaTx(tx, idem.id, 201, dto);
      await this.audit.registrar(tx, {
        entityType: 'cost_accrual',
        entityId: a.id,
        action: 'create',
        newData: {
          ejercicio,
          mes,
          estado: dto.estado,
          totalCentimos: dto.totalCentimos,
          lineas: dto.lineas.length,
        },
        meta: { opcion: 2, accion: 'preparar' },
      });
      return dto;
    });
  }

  private accion(
    id: string,
    ifMatch: string | undefined,
    clave: string | undefined,
    nombre: 'recalcular' | 'aprobar' | 'anular',
    cuerpo: object,
    hacer: (tx: Tx, a: CostAccrual) => Promise<CostAccrual>,
  ): Promise<PeriodificacionDto> {
    const version = exigirIfMatchPositivo(ifMatch, 'la periodificación');
    const companyId = this.dbs.getCompanyId();
    return this.dbs.db.transaction(async (tx) => {
      const previa = await this.leer(tx, id);
      const idem = await reservarIdempotenciaTx(tx, {
        companyId,
        userId: this.usuario(),
        clave,
        ruta: `/cierre-mensual/periodificaciones/${id}/${nombre}`,
        metodo: 'POST',
        cuerpo,
        contexto: { version },
      });
      if (idem.repetida) return periodificacionDtoSchema.parse(idem.respuesta);
      await this.bloquearMes(tx, previa.year, previa.month);
      const a = await this.leer(tx, id);
      if (a.version !== version) throw precondicionFallida(a.version);
      const antes = {
        estado: a.status,
        totalCentimos: a.totalCents.toString(),
        lineas: a.linesCount,
        version: a.version,
      };
      const act = await hacer(tx, a);
      const dto = await this.dto(tx, act);
      await completarIdempotenciaTx(tx, idem.id, 200, dto);
      await this.audit.registrar(tx, {
        entityType: 'cost_accrual',
        entityId: a.id,
        action: 'update',
        oldData: antes,
        newData: {
          estado: dto.estado,
          totalCentimos: dto.totalCentimos,
          lineas: dto.lineas.length,
          asientoId: dto.asientoId,
          asientoReversionId: dto.asientoReversionId,
          version: dto.version,
          ...cuerpo,
        },
        meta: { opcion: 2, accion: nombre, ejercicio: a.year, mes: a.month },
      });
      return dto;
    });
  }

  private async guardar(
    tx: Tx,
    a: CostAccrual,
    cambios: Partial<typeof costAccruals.$inferInsert>,
  ): Promise<CostAccrual> {
    const [act] = await tx
      .update(costAccruals)
      .set({
        ...cambios,
        version: sql`${costAccruals.version} + 1`,
        updatedAt: new Date(),
      })
      .where(
        and(eq(costAccruals.id, a.id), eq(costAccruals.version, a.version)),
      )
      .returning();
    if (!act) throw precondicionFallida(a.version);
    return act;
  }

  private exigirBorrador(a: CostAccrual, accion: string) {
    if (a.status !== 'borrador')
      throw errorCierre(
        'ACCRUAL_NOT_DRAFT',
        `Solo se puede ${accion} una periodificación en borrador`,
      );
  }

  /** Recalcula las líneas de un borrador con los albaranes vigentes. */
  recalcular(id: string, ifMatch?: string, clave?: string) {
    return this.accion(id, ifMatch, clave, 'recalcular', {}, async (tx, a) => {
      this.exigirBorrador(a, 'recalcular');
      await this.exigirMesAbierto(tx, a.year, a.month);
      const { calculo } = await this.calcular(tx, a.year, a.month);
      await tx
        .delete(costAccrualLines)
        .where(
          and(
            eq(costAccrualLines.companyId, a.companyId),
            eq(costAccrualLines.accrualId, a.id),
          ),
        );
      await this.guardarLineas(tx, a.id, calculo.lineas);
      return this.guardar(tx, a, {
        totalCents: calculo.total,
        linesCount: calculo.lineas.length,
        preparedBy: this.usuario(),
      });
    });
  }

  /**
   * Aprueba (otra persona) y contabiliza: asiento 6000/4009 a fin de mes y
   * su contra-asiento el día 1 del mes siguiente, en la misma transacción.
   * Si los albaranes devengados cambiaron desde el borrador: 409 STALE.
   */
  aprobar(id: string, ifMatch?: string, clave?: string) {
    return this.accion(id, ifMatch, clave, 'aprobar', {}, async (tx, a) => {
      const guardadas = await this.lineasDe(tx, a.id);
      const lineas: LineaPeriodificacion[] = guardadas.map((l) => ({
        posicion: l.posicion,
        albaranId: l.albaranId,
        obraId: l.obraId,
        proveedorId: l.proveedorId,
        fecha: l.fecha,
        importe: l.importe,
        cuenta: l.cuenta,
      }));
      const concepto = `Periodificación de costes devengados ${a.month}/${a.year}`;
      const asiento = asientoPeriodificacion(lineas, concepto);
      const c = cuadreAsiento(asiento);
      regla(() =>
        validarAprobacionPeriodificacion({
          estado: a.status as 'borrador' | 'aprobada' | 'anulada',
          preparadaPor: a.preparedBy,
          usuario: this.usuario(),
          lineas: lineas.length,
          cuadra: c.cuadra && c.debe === a.totalCents,
        }),
      );
      const actuales = await this.albaranesDevengados(tx, a.cutOffDate);
      const clave = (xs: { albaranId: string; importe: bigint }[]) =>
        xs
          .map((x) => `${x.albaranId}:${x.importe}`)
          .sort()
          .join('|');
      if (clave(actuales) !== clave(lineas))
        throw errorCierre(
          'ACCRUAL_STALE',
          'Los albaranes devengados cambiaron desde el borrador: recalcula la periodificación',
        );
      const original = await this.contabilidad.contabilizarEnTx(tx, {
        companyId: a.companyId,
        fecha: a.cutOffDate,
        concepto,
        origen: 'periodificacion',
        origenId: a.id,
        lineas: asiento,
      });
      const reversion = await this.contabilidad.anularEnTx(
        tx,
        a.companyId,
        original.id,
        `Reversión automática de la periodificación ${a.month}/${a.year}`,
        a.reversalDate,
      );
      return this.guardar(tx, a, {
        status: 'aprobada',
        approvedBy: this.usuario(),
        approvedAt: new Date(),
        journalEntryId: original.id,
        reversalEntryId: reversion.id,
      });
    });
  }

  /** Anula un borrador con motivo (una aprobada se corrige con asientos). */
  anular(id: string, motivo: string, ifMatch?: string, clave?: string) {
    return this.accion(
      id,
      ifMatch,
      clave,
      'anular',
      { motivo },
      async (tx, a) => {
        this.exigirBorrador(a, 'anular');
        return this.guardar(tx, a, {
          status: 'anulada',
          cancelledBy: this.usuario(),
          cancelledAt: new Date(),
          cancelReason: motivo,
        });
      },
    );
  }

  /* ───────────────────────────── reapertura ───────────────────────────── */

  /**
   * Reabre un mes cerrado con motivo (≥ 10), `If-Match` de la versión del
   * periodo e `Idempotency-Key`. Quien lo cerró no puede reabrirlo.
   */
  async reabrir(
    ejercicio: number,
    mes: number,
    motivo: string,
    ifMatch?: string,
    clave?: string,
  ): Promise<ReaperturaPeriodoDto> {
    const version = exigirIfMatchPositivo(ifMatch, 'el periodo');
    this.fechas(ejercicio, mes);
    const companyId = this.dbs.getCompanyId();
    return this.dbs.db.transaction(async (tx) => {
      const idem = await reservarIdempotenciaTx(tx, {
        companyId,
        userId: this.usuario(),
        clave,
        ruta: `/cierre-mensual/${ejercicio}/${mes}/reabrir`,
        metodo: 'POST',
        cuerpo: { motivo },
        contexto: { version },
      });
      if (idem.repetida)
        return reaperturaPeriodoDtoSchema.parse(idem.respuesta);
      await this.contabilidad.bloquearPeriodoEnTx(
        tx,
        companyId,
        ejercicio,
        mes,
      );
      const [p] = await tx
        .select()
        .from(fiscalPeriods)
        .where(
          and(
            eq(fiscalPeriods.companyId, companyId),
            eq(fiscalPeriods.year, ejercicio),
            eq(fiscalPeriods.month, mes),
          ),
        );
      if (p && p.version !== version) throw precondicionFallida(p.version);
      regla(() =>
        validarReapertura({
          estado: (p?.status ?? 'abierto') as 'abierto' | 'cerrado',
          cerradoPor: p?.closedBy ?? null,
          usuario: this.usuario(),
          motivo,
        }),
      );
      const [r] = await tx
        .insert(fiscalPeriodReopenings)
        .values({
          companyId,
          year: ejercicio,
          month: mes,
          reason: motivo.trim(),
          reopenedBy: this.usuario(),
          previouslyClosedBy: p!.closedBy,
          previouslyClosedAt: p!.closedAt,
        })
        .returning();
      const fila = await this.contabilidad.fijarEstadoPeriodoEnTx(
        tx,
        companyId,
        ejercicio,
        mes,
        'abierto',
        { via: 'cierre_mensual', motivo: motivo.trim(), reaperturaId: r.id },
      );
      const dto = reaperturaPeriodoDtoSchema.parse({
        id: r.id,
        ejercicio,
        mes,
        motivo: r.reason,
        reabiertoPor: r.reopenedBy,
        cerradoPorAnterior: r.previouslyClosedBy,
        cerradoEnAnterior: r.previouslyClosedAt?.toISOString() ?? null,
        creadoEn: r.createdAt.toISOString(),
        versionPeriodo: fila.version,
      });
      await completarIdempotenciaTx(tx, idem.id, 200, dto);
      await this.audit.registrar(tx, {
        entityType: 'fiscal_period_reopening',
        entityId: r.id,
        action: 'create',
        oldData: { estado: 'cerrado', version: p!.version },
        newData: { estado: 'abierto', version: fila.version, motivo: r.reason },
        meta: { opcion: 2, ejercicio, mes },
      });
      return dto;
    });
  }

  async reaperturas(
    ejercicio: number,
    mes: number,
  ): Promise<ReaperturaPeriodoDto[]> {
    this.fechas(ejercicio, mes);
    const filas = await this.dbs.db
      .select()
      .from(fiscalPeriodReopenings)
      .where(
        and(
          eq(fiscalPeriodReopenings.companyId, this.dbs.getCompanyId()),
          eq(fiscalPeriodReopenings.year, ejercicio),
          eq(fiscalPeriodReopenings.month, mes),
        ),
      )
      .orderBy(desc(fiscalPeriodReopenings.createdAt));
    // La versión vigente del mes; cada reapertura guarda su estado en auditoría.
    const [p] = await this.dbs.db
      .select({ version: fiscalPeriods.version })
      .from(fiscalPeriods)
      .where(
        and(
          eq(fiscalPeriods.companyId, this.dbs.getCompanyId()),
          eq(fiscalPeriods.year, ejercicio),
          eq(fiscalPeriods.month, mes),
        ),
      );
    return filas.map((r) =>
      reaperturaPeriodoDtoSchema.parse({
        id: r.id,
        ejercicio,
        mes,
        motivo: r.reason,
        reabiertoPor: r.reopenedBy,
        cerradoPorAnterior: r.previouslyClosedBy,
        cerradoEnAnterior: r.previouslyClosedAt?.toISOString() ?? null,
        creadoEn: r.createdAt.toISOString(),
        versionPeriodo: p?.version ?? 1,
      }),
    );
  }
}
