import {
  ConflictException,
  HttpException,
  Injectable,
  Logger,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { and, asc, desc, eq, inArray, isNull, sql } from 'drizzle-orm';
import {
  costCenterAccounts,
  costCenters,
  costControlRules,
  costPlanLines,
  costPlans,
  projects,
  type CostControlRule,
  type CostPlan,
  type DbOrTx,
  type Tx,
} from '@erp/db';
import {
  CODIGOS_CONFLICTO_PLAN_COSTE,
  CODIGOS_ERROR_PLAN_COSTE,
  ErrorPlanCoste,
  OBJETIVO_COMPRAS_VENTAS_PCT,
  ROLES_APROBADOR,
  asignarRealAClases,
  centroPorCuenta,
  combinarResultadosControl,
  compararVersionesPlan,
  comparacionPlanesDtoSchema,
  controlPreventivoPlanDtoSchema,
  controlPreventivoPlanSchema,
  desviacionPlan,
  evaluarControlPreventivo,
  evaluarCuentaCajon,
  planCosteCreateSchema,
  planCosteDtoSchema,
  planCosteLineasSchema,
  planCosteListQuerySchema,
  planCosteSeguimientoQuerySchema,
  ratioComprasVentas,
  reglaControlPlanCreateSchema,
  reglaControlPlanDtoSchema,
  reglaControlPlanUpdateSchema,
  repartirPlanMensual,
  seguimientoPlanCosteDtoSchema,
  sumCents,
  tieneRol,
  toCents,
  type ComparacionPlanesDto,
  type ControlPreventivoPlanDto,
  type ControlPreventivoPlanInput,
  type EvaluacionControlPlan,
  type MetodoRepartoPlan,
  type NivelControlPlan,
  type PlanCosteCreateInput,
  type PlanCosteDto,
  type PlanCosteLineaDto,
  type PlanCosteLineasInput,
  type PlanCosteListQuery,
  type PlanCosteSeguimientoQuery,
  type RatioComprasDto,
  type ReglaControlPlanCreateInput,
  type ReglaControlPlanDto,
  type ReglaControlPlanUpdateInput,
  type SeguimientoPlanCosteDto,
} from '@erp/shared';
import { AuditService, type EntradaAuditoria } from '../audit/audit.service';
import { cambiarEstado } from '../common/cambiar-estado';
import {
  completarIdempotenciaTx,
  reservarIdempotenciaTx,
} from '../common/idempotencia/idempotencia-transaccional';
import { anotarAvisoRespuesta } from '../common/request-context';
import { exigirIfMatchPositivo } from '../common/version';
import { SIN_CIERRE } from '../control-analitico/analitica';
import { centroNoEncontrado } from '../control-analitico/centros-coste.service';
import { DbService } from '../db/db.service';

const META = { opcion: 4, fase: '41' } as const;

type EntradaControl = EntradaAuditoria;
const PEDIDOS_ABIERTOS = ['emitido', 'servido_parcial', 'servido'] as const;
const CONFLICTOS = new Set<string>(CODIGOS_CONFLICTO_PLAN_COSTE);
const MESES = 12;

const precondicionFallida = (versionActual: number) =>
  new HttpException({ code: 'VERSION_CONFLICT', versionActual }, 412);

function errorPlan(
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
    if (e instanceof ErrorPlanCoste)
      throw errorPlan(e.code, e.message, e.detalle);
    throw e;
  }
}

const planNoEncontrado = () =>
  errorPlan(
    CODIGOS_ERROR_PLAN_COSTE.noEncontrado,
    'Plan de costes no encontrado',
  );
const reglaNoEncontrada = () =>
  errorPlan(
    CODIGOS_ERROR_PLAN_COSTE.reglaNoEncontrada,
    'Regla de control no encontrada',
  );

const txt = (v: bigint) => v.toString();
const txtBp = (v: bigint | null) => (v === null ? null : v.toString());
const ceros = () => Array<bigint>(MESES).fill(0n);

interface CentroVisible {
  id: string;
  codigo: string;
  nombre: string;
  obraId: string | null;
}

/** Real del grupo 6 por centro, cuenta y mes del ejercicio (céntimos). */
type RealCentros = Map<string, Map<string, bigint[]>>;

/**
 * Opción 4 · Fase 41 — Plan de costes por centro y clase con control
 * preventivo. El plan (`cost_plans` + líneas mensuales) se aprueba por
 * dirección; el aprobado vigente del ejercicio (no forecast) es el que
 * controla. Consumido = mayor analítico (apuntes del grupo 6: con obra → su
 * centro de obra; sin obra → centro explícito o de la cuenta asignada; más
 * lo recibido por repartos contabilizados). Comprometido = pedidos abiertos
 * menos lo ya facturado (líneas con centro → ese centro; el resto → el
 * centro de la obra). El rol `obra` solo ve los centros de sus obras.
 */
@Injectable()
export class PlanCostesService {
  private readonly logger = new Logger(PlanCostesService.name);

  constructor(
    private readonly dbs: DbService,
    private readonly audit: AuditService,
  ) {}

  private ctx() {
    return this.dbs.getContext();
  }

  /* ─────────────────────────── lectura ─────────────────────────── */

  /** Centros de la empresa visibles para el usuario (rol obra: sus obras). */
  private async centrosVisibles(ex: DbOrTx): Promise<CentroVisible[]> {
    const companyId = this.ctx().companyId;
    const permitidas = await this.dbs.getObrasAccesibles(ex);
    if (permitidas !== null && permitidas.length === 0) return [];
    const filas = await ex
      .select({
        id: costCenters.id,
        codigo: costCenters.code,
        nombre: costCenters.name,
        obraId: costCenters.projectId,
      })
      .from(costCenters)
      .where(
        and(
          eq(costCenters.companyId, companyId),
          ...(permitidas !== null
            ? [inArray(costCenters.projectId, permitidas)]
            : []),
        ),
      )
      .orderBy(asc(costCenters.code));
    return filas;
  }

  private async leerPlan(ex: DbOrTx, id: string, bloquear = false) {
    const q = ex
      .select()
      .from(costPlans)
      .where(
        and(
          eq(costPlans.id, id),
          eq(costPlans.companyId, this.ctx().companyId),
        ),
      );
    const [r] = bloquear ? await q.for('update') : await q;
    if (!r) throw planNoEncontrado();
    return r;
  }

  private dto(r: CostPlan, lineas?: PlanCosteLineaDto[]): PlanCosteDto {
    return planCosteDtoSchema.parse({
      id: r.id,
      ejercicio: r.year,
      tipo: r.kind,
      estado: r.status,
      nombre: r.name,
      basePlanId: r.basePlanId,
      notas: r.notes,
      totalCentimos: txt(r.totalCents),
      creadoPor: r.createdBy,
      aprobadoPor: r.approvedBy,
      aprobadoEn: r.approvedAt?.toISOString() ?? null,
      sustituidoEn: r.supersededAt?.toISOString() ?? null,
      version: r.version,
      ...(lineas && { lineas }),
    });
  }

  /** Líneas del plan agrupadas por centro y clase (12 meses), visibles. */
  private async lineas(
    ex: DbOrTx,
    planId: string,
    visibles: ReadonlySet<string> | null,
  ): Promise<PlanCosteLineaDto[]> {
    const filas = await ex
      .select()
      .from(costPlanLines)
      .where(
        and(
          eq(costPlanLines.planId, planId),
          eq(costPlanLines.companyId, this.ctx().companyId),
        ),
      )
      .orderBy(
        asc(costPlanLines.costCenterId),
        asc(costPlanLines.accountPrefix),
        asc(costPlanLines.month),
      );
    const m = new Map<
      string,
      { centroId: string; clase: string; metodo: string; meses: bigint[] }
    >();
    for (const f of filas) {
      if (visibles && !visibles.has(f.costCenterId)) continue;
      const k = `${f.costCenterId}|${f.accountPrefix}`;
      const v = m.get(k) ?? {
        centroId: f.costCenterId,
        clase: f.accountPrefix,
        metodo: f.distribution,
        meses: ceros(),
      };
      v.meses[f.month - 1] = f.amountCents;
      m.set(k, v);
    }
    return [...m.values()].map((v) => ({
      centroId: v.centroId,
      clase: v.clase,
      metodo: v.metodo as MetodoRepartoPlan,
      anualCentimos: txt(sumCents(v.meses)),
      mesesCentimos: v.meses.map(txt),
    }));
  }

  private async conjuntoVisible(ex: DbOrTx): Promise<Set<string> | null> {
    const permitidas = await this.dbs.getObrasAccesibles(ex);
    if (permitidas === null) return null;
    return new Set((await this.centrosVisibles(ex)).map((c) => c.id));
  }

  async listar(q: PlanCosteListQuery): Promise<PlanCosteDto[]> {
    const f = planCosteListQuerySchema.parse(q);
    const filas = await this.dbs.db
      .select()
      .from(costPlans)
      .where(
        and(
          eq(costPlans.companyId, this.ctx().companyId),
          ...(f.ejercicio !== undefined
            ? [eq(costPlans.year, f.ejercicio)]
            : []),
          ...(f.estado ? [eq(costPlans.status, f.estado)] : []),
        ),
      )
      .orderBy(desc(costPlans.year), asc(costPlans.createdAt));
    const visibles = await this.conjuntoVisible(this.dbs.db);
    if (visibles === null) return filas.map((r) => this.dto(r));
    const out: PlanCosteDto[] = [];
    for (const r of filas) {
      out.push(
        this.acotar(
          this.dto(r),
          await this.lineas(this.dbs.db, r.id, visibles),
        ),
      );
    }
    return out;
  }

  /**
   * Rol restringido por obra: el total y las notas del plan son de toda la
   * empresa; se sustituyen por el total de sus centros y sin notas.
   */
  private acotar(
    dto: PlanCosteDto,
    lineas: PlanCosteLineaDto[],
    conLineas = false,
  ): PlanCosteDto {
    return planCosteDtoSchema.parse({
      ...dto,
      notas: null,
      totalCentimos: txt(sumCents(lineas.map((l) => BigInt(l.anualCentimos)))),
      ...(conLineas ? { lineas } : { lineas: undefined }),
    });
  }

  async obtener(id: string): Promise<PlanCosteDto> {
    const r = await this.leerPlan(this.dbs.db, id);
    const visibles = await this.conjuntoVisible(this.dbs.db);
    const lineas = await this.lineas(this.dbs.db, id, visibles);
    return visibles === null
      ? this.dto(r, lineas)
      : this.acotar(this.dto(r), lineas, true);
  }

  async comparar(id: string, conId: string): Promise<ComparacionPlanesDto> {
    const [a, b] = [
      await this.leerPlan(this.dbs.db, id),
      await this.leerPlan(this.dbs.db, conId),
    ];
    const visibles = await this.conjuntoVisible(this.dbs.db);
    const anual = async (p: CostPlan) =>
      (await this.lineas(this.dbs.db, p.id, visibles)).map((l) => ({
        centroId: l.centroId,
        clase: l.clase,
        importe: BigInt(l.anualCentimos),
      }));
    const c = compararVersionesPlan(await anual(a), await anual(b));
    return comparacionPlanesDtoSchema.parse({
      planAId: a.id,
      planBId: b.id,
      filas: c.filas.map((f) => ({
        centroId: f.centroId,
        clase: f.clase,
        importeACentimos: txt(f.importeA),
        importeBCentimos: txt(f.importeB),
        diferenciaCentimos: txt(f.diferencia),
      })),
      totalACentimos: txt(c.totalA),
      totalBCentimos: txt(c.totalB),
      diferenciaCentimos: txt(c.diferencia),
    });
  }

  /* ─────────────────────────── mutaciones ─────────────────────────── */

  async crear(
    input: PlanCosteCreateInput,
    clave?: string,
  ): Promise<PlanCosteDto> {
    const d = planCosteCreateSchema.parse(input);
    const { companyId, userId } = this.ctx();
    return this.dbs.db.transaction(async (tx) => {
      const idem = await reservarIdempotenciaTx(tx, {
        companyId,
        userId,
        clave,
        ruta: '/planes-coste',
        metodo: 'POST',
        cuerpo: d,
        contexto: {},
      });
      if (idem.repetida) return planCosteDtoSchema.parse(idem.respuesta);
      let base: CostPlan | null = null;
      if (d.basePlanId) {
        base = await this.leerPlan(tx, d.basePlanId);
        if (base.year !== d.ejercicio) {
          throw errorPlan(
            CODIGOS_ERROR_PLAN_COSTE.baseInvalida,
            `El plan base es de ${base.year}, no de ${d.ejercicio}`,
          );
        }
        if (d.tipo !== 'inicial' && base.status === 'borrador') {
          throw errorPlan(
            CODIGOS_ERROR_PLAN_COSTE.noAprobado,
            'Una versión revisada o forecast parte de un plan aprobado',
          );
        }
      }
      const [r] = await tx
        .insert(costPlans)
        .values({
          companyId,
          year: d.ejercicio,
          kind: d.tipo,
          name: d.nombre,
          basePlanId: base?.id ?? null,
          notes: d.notas ?? null,
          totalCents: base?.totalCents ?? 0n,
          createdBy: userId,
        })
        .returning();
      if (base) {
        await tx.execute(sql`
          insert into cost_plan_lines
            (company_id, plan_id, cost_center_id, account_prefix, distribution, month, amount_cents)
          select company_id, ${r.id}, cost_center_id, account_prefix, distribution, month, amount_cents
          from cost_plan_lines where plan_id = ${base.id} and company_id = ${companyId}`);
      }
      const dto = this.dto(r);
      await completarIdempotenciaTx(tx, idem.id, 201, dto);
      await this.audit.registrar(tx, {
        entityType: 'cost_plan',
        entityId: r.id,
        action: 'create',
        newData: {
          ejercicio: r.year,
          tipo: r.kind,
          estado: r.status,
          basePlanId: r.basePlanId,
          totalCentimos: txt(r.totalCents),
        },
        meta: META,
      });
      return dto;
    });
  }

  /**
   * Sustituye las líneas del plan en borrador: cada centro × clase se
   * reparte en 12 meses (`repartirPlanMensual`). If-Match obligatorio.
   */
  async reemplazarLineas(
    id: string,
    input: PlanCosteLineasInput,
    ifMatch: string | undefined,
    clave?: string,
  ): Promise<PlanCosteDto> {
    const version = exigirIfMatchPositivo(ifMatch, 'el plan de costes');
    const d = planCosteLineasSchema.parse(input);
    const { companyId, userId } = this.ctx();
    return this.dbs.db.transaction(async (tx) => {
      const idem = await reservarIdempotenciaTx(tx, {
        companyId,
        userId,
        clave,
        ruta: `/planes-coste/${id}/lineas`,
        metodo: 'PUT',
        cuerpo: d,
        contexto: { version },
      });
      if (idem.repetida) return planCosteDtoSchema.parse(idem.respuesta);
      const r = await this.leerPlan(tx, id, true);
      if (r.version !== version) throw precondicionFallida(r.version);
      if (r.status !== 'borrador')
        throw this.noBorrador('modifican las líneas de');
      const ids = [...new Set(d.lineas.map((l) => l.centroId))];
      if (ids.length > 0) {
        const existen = await tx
          .select({ id: costCenters.id })
          .from(costCenters)
          .where(
            and(
              eq(costCenters.companyId, companyId),
              inArray(costCenters.id, ids),
            ),
          );
        if (existen.length !== ids.length) throw centroNoEncontrado();
      }
      const filas = d.lineas.flatMap((l) => {
        const meses = regla(() =>
          repartirPlanMensual({
            metodo: l.metodo,
            anual:
              l.anualCentimos === undefined ? null : BigInt(l.anualCentimos),
            pesos: l.pesos ?? null,
            meses: l.mesesCentimos?.map((m) => BigInt(m)) ?? null,
          }),
        );
        return meses.map((importe, i) => ({
          companyId,
          planId: id,
          costCenterId: l.centroId,
          accountPrefix: l.clase,
          distribution: l.metodo,
          month: i + 1,
          amountCents: importe,
        }));
      });
      const antes = await tx
        .select({ n: sql<number>`count(*)::int` })
        .from(costPlanLines)
        .where(
          and(
            eq(costPlanLines.planId, id),
            eq(costPlanLines.companyId, companyId),
          ),
        );
      await tx
        .delete(costPlanLines)
        .where(
          and(
            eq(costPlanLines.planId, id),
            eq(costPlanLines.companyId, companyId),
          ),
        );
      for (let i = 0; i < filas.length; i += 1000) {
        await tx.insert(costPlanLines).values(filas.slice(i, i + 1000));
      }
      const total = sumCents(filas.map((f) => f.amountCents));
      const [act] = await tx
        .update(costPlans)
        .set({
          totalCents: total,
          version: sql`${costPlans.version} + 1`,
          updatedAt: new Date(),
        })
        .where(and(eq(costPlans.id, id), eq(costPlans.version, r.version)))
        .returning();
      if (!act) throw precondicionFallida(r.version);
      const dto = this.dto(act, await this.lineas(tx, id, null));
      await completarIdempotenciaTx(tx, idem.id, 200, dto);
      await this.audit.registrar(tx, {
        entityType: 'cost_plan',
        entityId: id,
        action: 'update',
        oldData: {
          totalCentimos: txt(r.totalCents),
          lineasMensuales: antes[0]?.n ?? 0,
          version: r.version,
        },
        newData: {
          totalCentimos: txt(total),
          lineasMensuales: filas.length,
          version: act.version,
        },
        meta: { ...META, accion: 'lineas' },
      });
      return dto;
    });
  }

  private noBorrador(accion: string) {
    return errorPlan(
      CODIGOS_ERROR_PLAN_COSTE.noBorrador,
      `Solo se ${accion} un plan de costes en borrador`,
    );
  }

  /**
   * Aprueba el borrador. Si ya había un plan aprobado del mismo ámbito
   * (vigente o forecast) en el ejercicio, pasa a `sustituido` en la misma
   * transacción y queda en la misma entrada de auditoría.
   */
  async aprobar(
    id: string,
    ifMatch: string | undefined,
    clave?: string,
  ): Promise<PlanCosteDto> {
    const version = exigirIfMatchPositivo(ifMatch, 'el plan de costes');
    const { companyId, userId } = this.ctx();
    return this.dbs.db.transaction(async (tx) => {
      const idem = await reservarIdempotenciaTx(tx, {
        companyId,
        userId,
        clave,
        ruta: `/planes-coste/${id}/aprobar`,
        metodo: 'POST',
        cuerpo: {},
        contexto: { version },
      });
      if (idem.repetida) return planCosteDtoSchema.parse(idem.respuesta);
      const r = await this.leerPlan(tx, id, true);
      if (r.version !== version) throw precondicionFallida(r.version);
      if (r.status !== 'borrador') throw this.noBorrador('aprueba');
      const [{ n }] = await tx
        .select({ n: sql<number>`count(*)::int` })
        .from(costPlanLines)
        .where(
          and(
            eq(costPlanLines.planId, id),
            eq(costPlanLines.companyId, companyId),
          ),
        );
      if (n === 0) {
        throw errorPlan(
          CODIGOS_ERROR_PLAN_COSTE.vacio,
          'No se aprueba un plan de costes sin líneas',
        );
      }
      // Serializa las aprobaciones de la empresa y ejercicio.
      await tx.execute(
        sql`select pg_advisory_xact_lock(hashtext(${`plan-costes:${companyId}:${r.year}`}))`,
      );
      const forecast = r.kind === 'forecast';
      const [previo] = await tx
        .select()
        .from(costPlans)
        .where(
          and(
            eq(costPlans.companyId, companyId),
            eq(costPlans.year, r.year),
            eq(costPlans.status, 'aprobado'),
            forecast
              ? eq(costPlans.kind, 'forecast')
              : sql`${costPlans.kind} <> 'forecast'`,
          ),
        )
        .for('update');
      const ahora = new Date();
      if (previo) {
        await cambiarEstado(
          tx,
          costPlans,
          'cost_plan',
          previo.id,
          'aprobado',
          'sustituido',
          { supersededAt: ahora },
        );
      }
      const act = (await cambiarEstado(
        tx,
        costPlans,
        'cost_plan',
        id,
        'borrador',
        'aprobado',
        { approvedAt: ahora, approvedBy: userId },
        version,
      )) as CostPlan;
      const dto = this.dto(act, await this.lineas(tx, id, null));
      await completarIdempotenciaTx(tx, idem.id, 200, dto);
      await this.audit.registrar(tx, [
        ...(previo
          ? [
              {
                entityType: 'cost_plan' as const,
                entityId: previo.id,
                action: 'update' as const,
                oldData: { estado: previo.status, version: previo.version },
                newData: { estado: 'sustituido', sustituidoPor: id },
                meta: { ...META, accion: 'sustituir' },
              },
            ]
          : []),
        {
          entityType: 'cost_plan',
          entityId: id,
          action: 'update',
          oldData: { estado: r.status, version: r.version },
          newData: {
            estado: act.status,
            aprobadoPor: userId,
            totalCentimos: txt(act.totalCents),
            version: act.version,
            sustituye: previo?.id ?? null,
          },
          meta: { ...META, accion: 'aprobar' },
        },
      ]);
      return dto;
    });
  }

  /* ────────────────────── consumido y comprometido ────────────────────── */

  /**
   * Real del grupo 6 del ejercicio hasta `hasta` por centro, cuenta y mes:
   * apuntes con obra → centro de esa obra; sin obra → centro explícito o
   * de la cuenta asignada; más lo recibido por repartos contabilizados.
   * Sin asientos de regularización, cierre ni apertura.
   */
  private async realCentros(
    ex: DbOrTx,
    ejercicio: number,
    hasta: string,
    centros: readonly CentroVisible[],
  ): Promise<RealCentros> {
    const companyId = this.ctx().companyId;
    const out: RealCentros = new Map();
    if (centros.length === 0) return out;
    const ids = new Set(centros.map((c) => c.id));
    const porObra = new Map(
      centros.filter((c) => c.obraId).map((c) => [c.obraId!, c.id]),
    );
    const asignaciones = (
      await ex
        .select({
          prefijo: costCenterAccounts.accountPrefix,
          centroId: costCenterAccounts.costCenterId,
        })
        .from(costCenterAccounts)
        .where(eq(costCenterAccounts.companyId, companyId))
    ).map((a) => ({ prefijo: a.prefijo, centroId: a.centroId }));
    const acumula = (
      centro: string,
      cuenta: string,
      mes: number,
      v: bigint,
    ) => {
      if (!ids.has(centro)) return;
      const porCuenta = out.get(centro) ?? new Map<string, bigint[]>();
      const serie = porCuenta.get(cuenta) ?? ceros();
      serie[mes - 1] += v;
      porCuenta.set(cuenta, serie);
      out.set(centro, porCuenta);
    };
    const desde = `${ejercicio}-01-01`;
    const primarias = await ex.execute(sql`
      select jl.cost_center_id as centro, jl.project_id as obra, la.code as cuenta,
        extract(month from je.entry_date)::int as mes,
        coalesce(sum(jl.debit - jl.credit), 0)::text as saldo
      from journal_entry_lines jl
      join ledger_accounts la on la.id = jl.account_id
      join journal_entries je on je.id = jl.entry_id
      where jl.company_id = ${companyId} and la.code like '6%'
        and je.entry_date between ${desde} and ${hasta}
        and ${SIN_CIERRE}
      group by 1, 2, 3, 4`);
    for (const r of primarias.rows as {
      centro: string | null;
      obra: string | null;
      cuenta: string;
      mes: number;
      saldo: string;
    }[]) {
      const centro = r.obra
        ? (porObra.get(r.obra) ?? null)
        : (r.centro ?? centroPorCuenta(r.cuenta, asignaciones));
      if (centro) acumula(centro, r.cuenta, Number(r.mes), toCents(r.saldo));
    }
    // Repartos contabilizados: el emisor deja de soportar lo repartido y el
    // receptor lo recibe (primario + recibido − repartido, como saldosCentros).
    const repartos = await ex.execute(sql`
      select l.sender_cost_center_id as emisor, l.receiver_cost_center_id as receptor,
        l.account_code as cuenta, extract(month from r.period_to)::int as mes,
        coalesce(sum(l.amount), 0)::text as importe
      from allocation_run_lines l
      join allocation_runs r on r.id = l.run_id
      where l.company_id = ${companyId} and r.status = 'contabilizado'
        and r.period_to between ${desde} and ${hasta}
      group by 1, 2, 3, 4`);
    for (const r of repartos.rows as {
      emisor: string;
      receptor: string | null;
      cuenta: string;
      mes: number;
      importe: string;
    }[]) {
      const v = toCents(r.importe);
      acumula(r.emisor, r.cuenta, Number(r.mes), -v);
      if (r.receptor) acumula(r.receptor, r.cuenta, Number(r.mes), v);
    }
    return out;
  }

  /**
   * Comprometido vivo por centro: pedidos abiertos menos lo ya facturado
   * (por albaranes facturados o facturas contra sus líneas). Las líneas con
   * centro propio comprometen ese centro; el resto del pedido, el de su obra.
   */
  private async comprometidoCentros(
    ex: DbOrTx,
    centros: readonly CentroVisible[],
  ): Promise<Map<string, bigint>> {
    const companyId = this.ctx().companyId;
    const out = new Map<string, bigint>();
    if (centros.length === 0) return out;
    const ids = new Set(centros.map((c) => c.id));
    const porObra = new Map(
      centros.filter((c) => c.obraId).map((c) => [c.obraId!, c.id]),
    );
    const suma = (centro: string, v: bigint) => {
      if (ids.has(centro) && v > 0n)
        out.set(centro, (out.get(centro) ?? 0n) + v);
    };
    const abiertos = sql.join(
      PEDIDOS_ABIERTOS.map((s) => sql`${s}`),
      sql`, `,
    );
    const filas = await ex.execute(sql`
      with po as (
        select p.id, p.project_id, p.amount,
          coalesce((select sum(dn.amount) from delivery_notes dn
            where dn.order_id = p.id and dn.invoice_id is not null and dn.deleted_at is null), 0)
          + coalesce((select sum(il.base_amount) from invoice_lines il
              join purchase_order_lines pol on pol.id = il.purchase_order_line_id
              join invoices i on i.id = il.invoice_id
              where pol.order_id = p.id and i.status in ('aprobada', 'pagada')
                and i.deleted_at is null), 0) as ejecutado
        from purchase_orders p
        where p.company_id = ${companyId} and p.deleted_at is null
          and p.status in (${abiertos})
      ),
      lc as (
        select pol.order_id, pol.cost_center_id,
          greatest(pol.amount - coalesce((select sum(il.base_amount) from invoice_lines il
            join invoices i on i.id = il.invoice_id
            where il.purchase_order_line_id = pol.id and i.status in ('aprobada', 'pagada')
              and i.deleted_at is null), 0), 0) as pendiente
        from purchase_order_lines pol
        join po on po.id = pol.order_id
        where pol.cost_center_id is not null
      )
      select 'centro' as tipo, lc.cost_center_id::text as clave, sum(lc.pendiente)::text as importe
      from lc group by lc.cost_center_id
      union all
      select 'obra', po.project_id::text,
        sum(greatest(greatest(po.amount - po.ejecutado, 0)
          - coalesce((select sum(lc.pendiente) from lc where lc.order_id = po.id), 0), 0))::text
      from po group by po.project_id`);
    for (const r of filas.rows as {
      tipo: 'centro' | 'obra';
      clave: string;
      importe: string;
    }[]) {
      const centro = r.tipo === 'centro' ? r.clave : porObra.get(r.clave);
      if (centro) suma(centro, toCents(r.importe));
    }
    return out;
  }

  /** Plan aprobado vigente (no forecast) del ejercicio, o null. */
  private async planVigente(ex: DbOrTx, ejercicio: number) {
    const [p] = await ex
      .select()
      .from(costPlans)
      .where(
        and(
          eq(costPlans.companyId, this.ctx().companyId),
          eq(costPlans.year, ejercicio),
          eq(costPlans.status, 'aprobado'),
          sql`${costPlans.kind} <> 'forecast'`,
        ),
      );
    return p ?? null;
  }

  /** Plan mensual del centro (todas sus clases), en céntimos. */
  private async planCentro(
    ex: DbOrTx,
    planId: string,
    centroId: string,
  ): Promise<bigint[]> {
    const filas = await ex
      .select({ mes: costPlanLines.month, importe: costPlanLines.amountCents })
      .from(costPlanLines)
      .where(
        and(
          eq(costPlanLines.planId, planId),
          eq(costPlanLines.companyId, this.ctx().companyId),
          eq(costPlanLines.costCenterId, centroId),
        ),
      );
    const meses = ceros();
    for (const f of filas) meses[f.mes - 1] += f.importe;
    return meses;
  }

  /* ─────────────────────────── seguimiento ─────────────────────────── */

  /** Ratio de compras (60) sobre ventas (70) por obra y agregado, de enero a `hasta`. */
  private async ratios(
    ex: DbOrTx,
    ejercicio: number,
    hasta: string,
    obrasVisibles: string[] | null,
  ): Promise<{ agregado: RatioComprasDto; obras: RatioComprasDto[] }> {
    const companyId = this.ctx().companyId;
    const reglas = await this.reglasActivas(ex, 'ratio_compras');
    const general = reglas.find((r) => r.projectId === null) ?? null;
    const filas = await ex.execute(sql`
      select jl.project_id as obra,
        coalesce(sum(case when la.code like '60%' then jl.debit - jl.credit else 0 end), 0)::text as compras,
        coalesce(sum(case when la.code like '70%' then jl.credit - jl.debit else 0 end), 0)::text as ventas
      from journal_entry_lines jl
      join ledger_accounts la on la.id = jl.account_id
      join journal_entries je on je.id = jl.entry_id
      where jl.company_id = ${companyId} and (la.code like '60%' or la.code like '70%')
        and je.entry_date between ${`${ejercicio}-01-01`} and ${hasta}
        and ${SIN_CIERRE}
      group by jl.project_id`);
    const datos = (
      filas.rows as { obra: string | null; compras: string; ventas: string }[]
    ).filter(
      (r) =>
        obrasVisibles === null || (r.obra && obrasVisibles.includes(r.obra)),
    );
    if (obrasVisibles !== null) {
      for (const o of obrasVisibles) {
        if (!datos.some((r) => r.obra === o)) {
          datos.push({ obra: o, compras: '0', ventas: '0' });
        }
      }
    }
    const codigos = new Map<string, string>();
    const conObra = datos.filter((r) => r.obra).map((r) => r.obra!);
    if (conObra.length > 0) {
      for (const p of await ex
        .select({ id: projects.id, code: projects.code })
        .from(projects)
        .where(
          and(eq(projects.companyId, companyId), inArray(projects.id, conObra)),
        )) {
        codigos.set(p.id, p.code);
      }
    }
    const dto = (
      obraId: string | null,
      compras: bigint,
      ventas: bigint,
      r: CostControlRule | null,
    ): RatioComprasDto => {
      const c = ratioComprasVentas({
        compras,
        ventas,
        objetivoPct: r?.thresholdPct ?? OBJETIVO_COMPRAS_VENTAS_PCT,
      });
      return {
        obraId,
        codigo: obraId ? (codigos.get(obraId) ?? null) : null,
        objetivoBp: txt(c.objetivoBp),
        comprasCentimos: txt(c.compras),
        ventasCentimos: txt(c.ventas),
        ratioBp: txtBp(c.ratioBp),
        cumple: c.cumple,
        excesoCentimos: txt(c.exceso),
        nivel: (r?.level as NivelControlPlan | undefined) ?? null,
      };
    };
    const obras = datos
      .filter((r) => r.obra)
      .map((r) =>
        dto(
          r.obra,
          toCents(r.compras),
          toCents(r.ventas),
          reglas.find((x) => x.projectId === r.obra) ?? general,
        ),
      )
      .sort((a, b) => (a.codigo ?? '').localeCompare(b.codigo ?? ''));
    return {
      agregado: dto(
        null,
        sumCents(datos.map((r) => toCents(r.compras))),
        sumCents(datos.map((r) => toCents(r.ventas))),
        general,
      ),
      obras,
    };
  }

  /**
   * Seguimiento del plan hasta el mes `mes`: por centro y clase, plan, real
   * (mayor analítico), desviación y semáforo; por centro, comprometido y
   * disponible anual; y el ratio de compras sobre ventas. Solo planes
   * aprobados o sustituidos (409 COST_PLAN_NOT_APPROVED en borrador).
   */
  async seguimiento(
    id: string,
    input: PlanCosteSeguimientoQuery,
  ): Promise<SeguimientoPlanCosteDto> {
    const q = planCosteSeguimientoQuerySchema.parse(input);
    const ex = this.dbs.db;
    const plan = await this.leerPlan(ex, id);
    if (plan.status === 'borrador') {
      throw errorPlan(
        CODIGOS_ERROR_PLAN_COSTE.noAprobado,
        'El seguimiento es de un plan aprobado: aprueba el borrador',
      );
    }
    const hasta = new Date(Date.UTC(plan.year, q.mes, 0))
      .toISOString()
      .slice(0, 10);
    const visibles = await this.centrosVisibles(ex);
    const lineas = await this.lineas(
      ex,
      id,
      new Set(visibles.map((c) => c.id)),
    );
    const conPlan = visibles.filter((c) =>
      lineas.some((l) => l.centroId === c.id),
    );
    // Real de todo el ejercicio: la desviación usa enero–mes y el disponible
    // anual resta todo lo ya contabilizado.
    const [real, comprometido] = [
      await this.realCentros(ex, plan.year, `${plan.year}-12-31`, conPlan),
      await this.comprometidoCentros(ex, conPlan),
    ];
    let tPlanAnual = 0n;
    let tPlanHasta = 0n;
    let tRealHasta = 0n;
    let tComp = 0n;
    let tDisp = 0n;
    const centros = conPlan.map((c) => {
      const propias = lineas.filter((l) => l.centroId === c.id);
      const realCuentas = [
        ...(real.get(c.id) ?? new Map<string, bigint[]>()),
      ].map(([cuenta, meses]) => ({ cuenta, meses }));
      const porClase = asignarRealAClases(
        propias.map((l) => l.clase),
        realCuentas,
      );
      const clases = [...propias.map((l) => l.clase), ''].flatMap((clase) => {
        const planMeses =
          propias
            .find((l) => l.clase === clase)
            ?.mesesCentimos.map((m) => BigInt(m)) ?? ceros();
        const realMeses = porClase.get(clase) ?? ceros();
        if (clase === '' && realMeses.every((m) => m === 0n)) return [];
        const dv = desviacionPlan({
          plan: planMeses,
          real: realMeses,
          mesHasta: q.mes,
          umbralAvisoPct: q.umbralAvisoPct,
        });
        return [
          {
            clase,
            planAnualCentimos: txt(dv.planAnual),
            planHastaCentimos: txt(dv.planHasta),
            realHastaCentimos: txt(dv.realHasta),
            desviacionCentimos: txt(dv.desviacion),
            consumoBp: txtBp(dv.consumoBp),
            semaforo: dv.semaforo,
          },
        ];
      });
      const planMeses = ceros();
      for (const l of propias)
        l.mesesCentimos.forEach((m, i) => (planMeses[i] += BigInt(m)));
      const realMeses = ceros();
      for (const r of realCuentas)
        r.meses.forEach((m, i) => (realMeses[i] += m));
      const dv = desviacionPlan({
        plan: planMeses,
        real: realMeses,
        mesHasta: q.mes,
        umbralAvisoPct: q.umbralAvisoPct,
      });
      const comp = comprometido.get(c.id) ?? 0n;
      const realAnual = sumCents(realMeses);
      const disponible = dv.planAnual - realAnual - comp;
      tPlanAnual += dv.planAnual;
      tPlanHasta += dv.planHasta;
      tRealHasta += dv.realHasta;
      tComp += comp;
      tDisp += disponible;
      return {
        centroId: c.id,
        codigo: c.codigo,
        nombre: c.nombre,
        obraId: c.obraId,
        planAnualCentimos: txt(dv.planAnual),
        planHastaCentimos: txt(dv.planHasta),
        realHastaCentimos: txt(dv.realHasta),
        realAnualCentimos: txt(realAnual),
        comprometidoCentimos: txt(comp),
        disponibleAnualCentimos: txt(disponible),
        desviacionCentimos: txt(dv.desviacion),
        consumoBp: txtBp(dv.consumoBp),
        semaforo: dv.semaforo,
        clases,
      };
    });
    return seguimientoPlanCosteDtoSchema.parse({
      planId: plan.id,
      ejercicio: plan.year,
      mes: q.mes,
      estado: plan.status,
      version: plan.version,
      centros,
      totales: {
        planAnualCentimos: txt(tPlanAnual),
        planHastaCentimos: txt(tPlanHasta),
        realHastaCentimos: txt(tRealHasta),
        comprometidoCentimos: txt(tComp),
        disponibleAnualCentimos: txt(tDisp),
      },
      ratioCompras: await this.ratios(
        ex,
        plan.year,
        hasta,
        await this.dbs.getObrasAccesibles(ex),
      ),
    });
  }

  /* ───────────────────────────── reglas ───────────────────────────── */

  private reglaDto(r: CostControlRule): ReglaControlPlanDto {
    return reglaControlPlanDtoSchema.parse({
      id: r.id,
      tipo: r.kind,
      nivel: r.level,
      centroId: r.costCenterId,
      obraId: r.projectId,
      clase: r.accountPrefix,
      umbralPct: r.thresholdPct,
      umbralCentimos: r.thresholdCents === null ? null : txt(r.thresholdCents),
      activa: r.isActive,
      notas: r.notes,
      version: r.version,
    });
  }

  private async reglasActivas(
    ex: DbOrTx,
    tipo: CostControlRule['kind'],
  ): Promise<CostControlRule[]> {
    return ex
      .select()
      .from(costControlRules)
      .where(
        and(
          eq(costControlRules.companyId, this.ctx().companyId),
          eq(costControlRules.kind, tipo),
          eq(costControlRules.isActive, true),
        ),
      );
  }

  async listarReglas(): Promise<ReglaControlPlanDto[]> {
    const filas = await this.dbs.db
      .select()
      .from(costControlRules)
      .where(eq(costControlRules.companyId, this.ctx().companyId))
      .orderBy(asc(costControlRules.kind), asc(costControlRules.createdAt));
    return filas.map((r) => this.reglaDto(r));
  }

  /** Una regla activa por tipo y ámbito (centro / obra / cuenta). */
  private async exigirAmbitoLibre(
    tx: Tx,
    r: {
      kind: string;
      costCenterId: string | null;
      projectId: string | null;
      accountPrefix: string | null;
    },
    excluirId?: string,
  ) {
    const companyId = this.ctx().companyId;
    await tx.execute(
      sql`select pg_advisory_xact_lock(hashtext(${`reglas-plan-costes:${companyId}:${r.kind}`}))`,
    );
    const [otra] = await tx
      .select({ id: costControlRules.id })
      .from(costControlRules)
      .where(
        and(
          eq(costControlRules.companyId, companyId),
          eq(costControlRules.kind, r.kind),
          eq(costControlRules.isActive, true),
          r.costCenterId === null
            ? isNull(costControlRules.costCenterId)
            : eq(costControlRules.costCenterId, r.costCenterId),
          r.projectId === null
            ? isNull(costControlRules.projectId)
            : eq(costControlRules.projectId, r.projectId),
          r.accountPrefix === null
            ? isNull(costControlRules.accountPrefix)
            : eq(costControlRules.accountPrefix, r.accountPrefix),
          ...(excluirId ? [sql`${costControlRules.id} <> ${excluirId}`] : []),
        ),
      );
    if (otra) {
      throw errorPlan(
        CODIGOS_ERROR_PLAN_COSTE.reglaDuplicada,
        'Ya hay una regla activa de ese tipo y ámbito: modifícala',
        { reglaId: otra.id },
      );
    }
  }

  async crearRegla(
    input: ReglaControlPlanCreateInput,
    clave?: string,
  ): Promise<ReglaControlPlanDto> {
    const d = reglaControlPlanCreateSchema.parse(input);
    const { companyId, userId } = this.ctx();
    return this.dbs.db.transaction(async (tx) => {
      const idem = await reservarIdempotenciaTx(tx, {
        companyId,
        userId,
        clave,
        ruta: '/planes-coste/reglas',
        metodo: 'POST',
        cuerpo: d,
        contexto: {},
      });
      if (idem.repetida) return reglaControlPlanDtoSchema.parse(idem.respuesta);
      if (d.centroId) {
        const [c] = await tx
          .select({ id: costCenters.id })
          .from(costCenters)
          .where(
            and(
              eq(costCenters.id, d.centroId),
              eq(costCenters.companyId, companyId),
            ),
          );
        if (!c) throw centroNoEncontrado();
      }
      if (d.obraId) {
        const [p] = await tx
          .select({ id: projects.id })
          .from(projects)
          .where(
            and(eq(projects.id, d.obraId), eq(projects.companyId, companyId)),
          );
        if (!p) {
          throw new NotFoundException({
            code: 'PROJECT_NOT_FOUND',
            message: 'Obra no encontrada',
          });
        }
      }
      const valores = {
        companyId,
        kind: d.tipo,
        level: d.nivel,
        costCenterId: d.centroId ?? null,
        projectId: d.obraId ?? null,
        accountPrefix: d.clase ?? null,
        thresholdPct: d.umbralPct ?? null,
        thresholdCents:
          d.umbralCentimos === undefined ? null : BigInt(d.umbralCentimos),
        notes: d.notas ?? null,
        createdBy: userId,
      };
      await this.exigirAmbitoLibre(tx, valores);
      const [r] = await tx.insert(costControlRules).values(valores).returning();
      const dto = this.reglaDto(r);
      await completarIdempotenciaTx(tx, idem.id, 201, dto);
      await this.audit.registrar(tx, {
        entityType: 'cost_control_rule',
        entityId: r.id,
        action: 'create',
        newData: dto,
        meta: META,
      });
      return dto;
    });
  }

  async actualizarRegla(
    id: string,
    input: ReglaControlPlanUpdateInput,
    ifMatch: string | undefined,
  ): Promise<ReglaControlPlanDto> {
    const version = exigirIfMatchPositivo(ifMatch, 'la regla de control');
    const d = reglaControlPlanUpdateSchema.parse(input);
    const companyId = this.ctx().companyId;
    return this.dbs.db.transaction(async (tx) => {
      const [r] = await tx
        .select()
        .from(costControlRules)
        .where(
          and(
            eq(costControlRules.id, id),
            eq(costControlRules.companyId, companyId),
          ),
        )
        .for('update');
      if (!r) throw reglaNoEncontrada();
      if (r.version !== version) throw precondicionFallida(r.version);
      if (d.umbralPct !== undefined && r.kind === 'cuenta_cajon') {
        throw errorPlan(
          CODIGOS_ERROR_PLAN_COSTE.lineasInvalidas,
          'La regla de cuenta cajón usa umbral en céntimos',
        );
      }
      if (d.umbralCentimos !== undefined && r.kind !== 'cuenta_cajon') {
        throw errorPlan(
          CODIGOS_ERROR_PLAN_COSTE.lineasInvalidas,
          'Solo la regla de cuenta cajón usa umbral en céntimos',
        );
      }
      if (d.nivel === 'bloquear' && r.kind === 'ratio_compras') {
        throw errorPlan(
          CODIGOS_ERROR_PLAN_COSTE.lineasInvalidas,
          'El ratio de compras solo informa o avisa',
        );
      }
      if (d.activa === true && !r.isActive)
        await this.exigirAmbitoLibre(tx, r, id);
      const [n] = await tx
        .update(costControlRules)
        .set({
          ...(d.nivel !== undefined && { level: d.nivel }),
          ...(d.umbralPct !== undefined && { thresholdPct: d.umbralPct }),
          ...(d.umbralCentimos !== undefined && {
            thresholdCents: BigInt(d.umbralCentimos),
          }),
          ...(d.activa !== undefined && { isActive: d.activa }),
          ...(d.notas !== undefined && { notes: d.notas ?? null }),
          version: sql`${costControlRules.version} + 1`,
          updatedAt: new Date(),
        })
        .where(
          and(
            eq(costControlRules.id, id),
            eq(costControlRules.version, r.version),
          ),
        )
        .returning();
      if (!n) throw precondicionFallida(r.version);
      const antes = this.reglaDto(r);
      const dto = this.reglaDto(n);
      await this.audit.registrar(tx, {
        entityType: 'cost_control_rule',
        entityId: id,
        action: 'update',
        oldData: antes,
        newData: dto,
        meta: META,
      });
      return dto;
    });
  }

  /* ─────────────────────── control preventivo ─────────────────────── */

  /** Centro de la obra (o null). */
  private async centroDeObra(ex: DbOrTx, obraId: string) {
    const [c] = await ex
      .select({ id: costCenters.id })
      .from(costCenters)
      .where(
        and(
          eq(costCenters.companyId, this.ctx().companyId),
          eq(costCenters.projectId, obraId),
        ),
      );
    return c?.id ?? null;
  }

  /**
   * Evalúa un gasto antes de comprometerlo: presupuesto del centro (plan
   * vigente del ejercicio de `fecha`), cuenta cajón (si llega `cuenta`) y
   * ratio de compras de la obra (si llega `obraId`; solo informa o avisa).
   */
  private async evaluar(
    ex: DbOrTx,
    e: {
      fecha: string;
      importe: bigint;
      centroId: string | null;
      obraId: string | null;
      cuenta: string | null;
      autorizar: boolean;
    },
  ): Promise<{
    dto: ControlPreventivoPlanDto;
    ev: EvaluacionControlPlan | null;
  }> {
    const ejercicio = Number(e.fecha.slice(0, 4));
    const puedeAutorizar = tieneRol(this.ctx().role, ROLES_APROBADOR);
    const plan = await this.planVigente(ex, ejercicio);
    let presupuesto: ControlPreventivoPlanDto['presupuesto'] = null;
    let ev: EvaluacionControlPlan | null = null;
    let resPresupuesto: ControlPreventivoPlanDto['resultado'] = 'sin_plan';
    if (e.centroId && plan) {
      const reglas = await this.reglasActivas(ex, 'presupuesto');
      const r =
        reglas.find((x) => x.costCenterId === e.centroId) ??
        reglas.find((x) => x.costCenterId === null) ??
        null;
      // La obra del centro sale de la BD (no del llamador).
      const [cc] = await ex
        .select({ obraId: costCenters.projectId })
        .from(costCenters)
        .where(
          and(
            eq(costCenters.id, e.centroId),
            eq(costCenters.companyId, this.ctx().companyId),
          ),
        );
      const centro: CentroVisible = {
        id: e.centroId,
        codigo: '',
        nombre: '',
        obraId: cc?.obraId ?? null,
      };
      const [planMeses, real, comp] = [
        await this.planCentro(ex, plan.id, e.centroId),
        await this.realCentros(ex, ejercicio, `${ejercicio}-12-31`, [centro]),
        await this.comprometidoCentros(ex, [centro]),
      ];
      const consumido = sumCents(
        [...(real.get(e.centroId)?.values() ?? [])].map((m) => sumCents(m)),
      );
      ev = evaluarControlPreventivo({
        importe: e.importe,
        plan: sumCents(planMeses),
        consumido,
        comprometido: comp.get(e.centroId) ?? 0n,
        nivel: (r?.level as NivelControlPlan | undefined) ?? null,
        toleranciaPct: r?.thresholdPct ?? 0,
        autorizar: e.autorizar,
        puedeAutorizar,
      });
      resPresupuesto = ev.resultado;
      presupuesto = {
        resultado: ev.resultado,
        nivel: (r?.level as NivelControlPlan | undefined) ?? null,
        planCentimos: txt(ev.plan),
        limiteCentimos: txt(ev.limite),
        consumidoCentimos: txt(ev.consumido),
        comprometidoCentimos: txt(ev.comprometido),
        importeCentimos: txt(ev.importe),
        excesoCentimos: txt(ev.exceso),
        disponibleAntesCentimos: txt(ev.disponibleAntes),
        disponibleTrasCentimos: txt(ev.disponibleTras),
      };
    }
    let cuentaCajon: ControlPreventivoPlanDto['cuentaCajon'] = null;
    if (e.cuenta) {
      const c = evaluarCuentaCajon({
        cuenta: e.cuenta,
        importe: e.importe,
        reglas: (await this.reglasActivas(ex, 'cuenta_cajon')).map((r) => ({
          id: r.id,
          prefijo: r.accountPrefix!,
          umbral: r.thresholdCents!,
          nivel: r.level as NivelControlPlan,
        })),
        autorizar: e.autorizar,
        puedeAutorizar,
      });
      cuentaCajon = {
        resultado: c.resultado,
        prefijo: c.prefijo,
        umbralCentimos: c.umbral === null ? null : txt(c.umbral),
        excesoCentimos: txt(c.exceso),
      };
    }
    let ratio: RatioComprasDto | null = null;
    if (e.obraId) {
      const rs = await this.ratios(ex, ejercicio, e.fecha, [e.obraId]);
      const actual = rs.obras[0] ?? { ...rs.agregado, obraId: e.obraId };
      // El gasto evaluado suma a las compras de la obra.
      const tras = ratioComprasVentas({
        compras: BigInt(actual.comprasCentimos) + e.importe,
        ventas: BigInt(actual.ventasCentimos),
        objetivoBp: BigInt(actual.objetivoBp),
      });
      ratio = {
        ...actual,
        comprasCentimos: txt(tras.compras),
        ratioBp: txtBp(tras.ratioBp),
        cumple: tras.cumple,
        excesoCentimos: txt(tras.exceso),
      };
    }
    const resRatio: ControlPreventivoPlanDto['resultado'] =
      ratio === null || ratio.nivel === null
        ? 'sin_regla'
        : ratio.cumple
          ? 'ok'
          : ratio.nivel;
    const resultado = combinarResultadosControl([
      resPresupuesto,
      cuentaCajon?.resultado ?? 'sin_regla',
      resRatio,
    ]);
    const codigos = [
      ...(ev?.excede && ev.resultado !== 'sin_regla'
        ? [CODIGOS_ERROR_PLAN_COSTE.excedido]
        : []),
      ...(cuentaCajon && BigInt(cuentaCajon.excesoCentimos) > 0n
        ? [CODIGOS_ERROR_PLAN_COSTE.cuentaCajon]
        : []),
      ...(resRatio !== 'ok' && resRatio !== 'sin_regla'
        ? [CODIGOS_ERROR_PLAN_COSTE.ratioCompras]
        : []),
    ];
    return {
      ev,
      dto: controlPreventivoPlanDtoSchema.parse({
        resultado,
        bloquea: resultado === 'bloquear',
        avisa: resultado === 'avisar' || resultado === 'autorizado',
        planId: plan?.id ?? null,
        centroId: e.centroId,
        presupuesto,
        cuentaCajon,
        ratioCompras: ratio,
        codigos,
      }),
    };
  }

  /**
   * POST /planes-coste/control-preventivo: consulta sin efectos (no
   * compromete nada). Rol obra: solo centros u obras accesibles (404).
   */
  async controlPreventivo(
    input: ControlPreventivoPlanInput,
  ): Promise<ControlPreventivoPlanDto> {
    const d = controlPreventivoPlanSchema.parse(input);
    const ex = this.dbs.db;
    const visibles = await this.centrosVisibles(ex);
    const permitidas = await this.dbs.getObrasAccesibles(ex);
    let centroId = d.centroId ?? null;
    if (centroId && !visibles.some((c) => c.id === centroId)) {
      throw centroNoEncontrado();
    }
    if (d.obraId) {
      const [p] = await ex
        .select({ id: projects.id })
        .from(projects)
        .where(
          and(
            eq(projects.id, d.obraId),
            eq(projects.companyId, this.ctx().companyId),
          ),
        );
      if (!p || (permitidas !== null && !permitidas.includes(d.obraId))) {
        throw new NotFoundException({
          code: 'PROJECT_NOT_FOUND',
          message: 'Obra no encontrada',
        });
      }
      centroId ??= await this.centroDeObra(ex, d.obraId);
    }
    const obraId =
      d.obraId ?? visibles.find((c) => c.id === centroId)?.obraId ?? null;
    return (
      await this.evaluar(ex, {
        fecha: d.fecha,
        importe: BigInt(d.importeCentimos),
        centroId,
        obraId,
        cuenta: d.cuenta ?? null,
        autorizar: d.autorizar ?? false,
      })
    ).dto;
  }

  /**
   * Audita un rechazo DESPUÉS de que la transacción de la operación se
   * deshaga: esa transacción puede tener ya bloqueada la cabeza de la cadena
   * de auditoría (p. ej. por un aviso del control presupuestario de obra) y
   * una transacción aparte esperada dentro de ella quedaría bloqueada hasta
   * el timeout (503 AUDIT_CHAIN_BUSY en lugar del 422 de negocio).
   */
  private registrarRechazoDiferido(entradas: EntradaControl[]): void {
    const { companyId, userId } = this.ctx();
    void this.dbs.db
      .transaction((trx) =>
        this.audit.registrar(trx, entradas, { companyId, actorId: userId }),
      )
      .catch((e: unknown) =>
        this.logger.error(
          `No se pudo auditar el rechazo del plan de costes: ${(e as Error).message}`,
        ),
      );
  }

  /**
   * Control activo de un pedido de compra dentro de su transacción (antes
   * de que el pedido escriba en `audit_log`). Cada imputación se evalúa
   * contra su centro (línea con centro propio → ese centro; el resto → el
   * centro de la obra). Sin centro, sin plan vigente o sin regla: no hace
   * nada. Serializa por centro (bloqueos en orden estable).
   *  - bloquear: audita el rechazo tras el rollback y lanza 422
   *    COST_PLAN_EXCEEDED (autorizable por `ROLES_APROBADOR` con
   *    `autorizarExcesoPlan`).
   *  - avisar / autorizado / informar: audita en la transacción y, salvo
   *    informar, añade el aviso a la respuesta.
   */
  async verificarPedidoEnTx(
    tx: Tx,
    p: {
      projectId: string;
      importe: string | number;
      fecha: string;
      referencia: string;
      autorizar?: boolean;
      /** Reparto del importe por centro de las líneas (null = la obra). */
      imputaciones?: { centroId: string | null; importe: string | number }[];
    },
  ): Promise<void> {
    const centroObra = await this.centroDeObra(tx, p.projectId);
    const porCentro = new Map<string, bigint>();
    for (const x of p.imputaciones ?? [
      { centroId: null, importe: p.importe },
    ]) {
      const c = x.centroId ?? centroObra;
      const v = toCents(x.importe);
      if (c && v > 0n) porCentro.set(c, (porCentro.get(c) ?? 0n) + v);
    }
    if (porCentro.size === 0) return;
    const ids = [...porCentro.keys()].sort();
    await this.verificarCentrosEnTx(
      tx,
      ids.map((centroId) => ({
        centroId,
        obraId: centroId === centroObra ? p.projectId : null,
        importe: porCentro.get(centroId)!,
      })),
      {
        fecha: p.fecha,
        operacion: 'pedido_compra',
        referencia: p.referencia,
        autorizar: p.autorizar ?? false,
        documento: 'El pedido',
      },
    );
  }

  /** Núcleo común del control activo (pedidos y facturas). */
  private async verificarCentrosEnTx(
    tx: Tx,
    partes: { centroId: string; obraId: string | null; importe: bigint }[],
    o: {
      fecha: string;
      operacion: 'pedido_compra' | 'factura_compra';
      referencia: string;
      autorizar: boolean;
      documento: string;
    },
  ): Promise<void> {
    const companyId = this.ctx().companyId;
    for (const x of partes) {
      await tx.execute(
        sql`select pg_advisory_xact_lock(hashtext(${`plan-costes-centro:${companyId}:${x.centroId}`}))`,
      );
    }
    const entradas: EntradaControl[] = [];
    const avisos: string[] = [];
    let bloqueo: {
      entrada: EntradaControl;
      planId: string;
      centroId: string;
      ev: EvaluacionControlPlan;
    } | null = null;
    for (const x of partes) {
      const { dto, ev } = await this.evaluar(tx, {
        fecha: o.fecha,
        importe: x.importe,
        centroId: x.centroId,
        obraId: x.obraId,
        cuenta: null,
        autorizar: o.autorizar,
      });
      if (!ev || !ev.excede || ev.resultado === 'sin_regla') continue;
      const entrada: EntradaControl = {
        entityType: 'cost_plan',
        entityId: dto.planId!,
        action: 'create',
        newData: {
          evento: ev.resultado,
          operacion: o.operacion,
          referencia: o.referencia,
          centroId: x.centroId,
          planCentimos: txt(ev.plan),
          limiteCentimos: txt(ev.limite),
          consumidoCentimos: txt(ev.consumido),
          comprometidoCentimos: txt(ev.comprometido),
          importeCentimos: txt(ev.importe),
          excesoCentimos: txt(ev.exceso),
        },
        meta: { ...META, accion: 'control_preventivo' },
      };
      if (ev.bloquea) {
        bloqueo ??= { entrada, planId: dto.planId!, centroId: x.centroId, ev };
        continue;
      }
      entradas.push(entrada);
      if (ev.resultado !== 'informar') {
        avisos.push(
          `${CODIGOS_ERROR_PLAN_COSTE.excedido}; centro=${x.centroId}; exceso=${txt(ev.exceso)}`,
        );
      }
    }
    if (bloqueo) {
      this.registrarRechazoDiferido([bloqueo.entrada]);
      throw errorPlan(
        CODIGOS_ERROR_PLAN_COSTE.excedido,
        `${o.documento} ${o.referencia} excede el plan de costes del centro en ${txt(bloqueo.ev.exceso)} céntimos`,
        {
          planId: bloqueo.planId,
          centroId: bloqueo.centroId,
          excesoCentimos: txt(bloqueo.ev.exceso),
          disponibleCentimos: txt(bloqueo.ev.disponibleAntes),
          autorizable: true,
        },
      );
    }
    if (entradas.length > 0) await this.audit.registrar(tx, entradas);
    for (const a of avisos) anotarAvisoRespuesta(a);
  }

  /**
   * Cuenta cajón al registrar una factura de compra (dentro de su
   * transacción, antes de que la factura escriba en `audit_log`): la base
   * imputada a la cuenta de gasto de destino se compara con la regla
   * `cuenta_cajon` de prefijo más largo. Sin regla o bajo el umbral: nada.
   *  - bloquear: audita el rechazo tras el rollback y lanza 422
   *    COST_PLAN_CATCH_ALL_ACCOUNT (autorizable por `ROLES_APROBADOR`).
   *  - avisar / autorizado / informar: audita en la transacción y, salvo
   *    informar, añade el aviso a `X-Budget-Warning`.
   */
  async verificarCuentaCajonEnTx(
    tx: Tx,
    p: {
      cuenta: string;
      importe: bigint;
      referencia: string;
      autorizar?: boolean;
    },
  ): Promise<void> {
    if (p.importe <= 0n) return;
    const reglas = await this.reglasActivas(tx, 'cuenta_cajon');
    if (reglas.length === 0) return;
    const c = evaluarCuentaCajon({
      cuenta: p.cuenta,
      importe: p.importe,
      reglas: reglas.map((r) => ({
        id: r.id,
        prefijo: r.accountPrefix!,
        umbral: r.thresholdCents!,
        nivel: r.level as NivelControlPlan,
      })),
      autorizar: p.autorizar ?? false,
      puedeAutorizar: tieneRol(this.ctx().role, ROLES_APROBADOR),
    });
    if (c.resultado === 'sin_regla' || c.resultado === 'ok') return;
    const entrada: EntradaControl = {
      entityType: 'cost_control_rule',
      entityId: c.reglaId!,
      action: 'create',
      newData: {
        evento: c.resultado,
        operacion: 'factura_compra',
        referencia: p.referencia,
        cuenta: p.cuenta,
        prefijo: c.prefijo,
        umbralCentimos: txt(c.umbral!),
        importeCentimos: txt(c.importe),
        excesoCentimos: txt(c.exceso),
      },
      meta: { ...META, accion: 'cuenta_cajon' },
    };
    if (c.bloquea) {
      this.registrarRechazoDiferido([entrada]);
      throw errorPlan(
        CODIGOS_ERROR_PLAN_COSTE.cuentaCajon,
        `La factura ${p.referencia} imputa ${txt(c.importe)} céntimos a la cuenta ${p.cuenta}, por encima del umbral de ${txt(c.umbral!)}: desglósala en una subcuenta propia`,
        {
          reglaId: c.reglaId,
          prefijo: c.prefijo,
          excesoCentimos: txt(c.exceso),
          autorizable: true,
        },
      );
    }
    await this.audit.registrar(tx, entrada);
    if (c.resultado !== 'informar') {
      anotarAvisoRespuesta(
        `${CODIGOS_ERROR_PLAN_COSTE.cuentaCajon}; cuenta=${p.cuenta}; exceso=${txt(c.exceso)}`,
      );
    }
  }
}
