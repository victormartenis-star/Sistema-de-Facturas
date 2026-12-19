import { ForbiddenException, Injectable } from '@nestjs/common';
import { and, asc, desc, eq, inArray, sql } from 'drizzle-orm';
import {
  financialPlanDrivers,
  financialPlanLines,
  financialPlans,
  fiscalPeriods,
  forecastRuns,
  type Tx,
} from '@erp/db';
import {
  AJUSTES_POR_DEFECTO,
  CODIGOS_ERROR_FASE69 as E,
  CONCEPTOS_LINEA,
  MASAS_BALANCE,
  aperturaDeEntrada,
  aplicarEscenarioPlan,
  balanceDeSaldos,
  capacidadDividendo,
  ceros,
  decisionDeEntrada,
  descuadreApertura,
  distanciaMeses,
  filasAPalancas,
  lineasDeProyeccion,
  mesesDeCaja,
  palancasAFilas,
  palancasDeEntrada,
  periodoMas,
  periodosPlan,
  proyectar,
  pruebaTension,
  pygDeSaldos,
  rollingForecast,
  simularDecisiones,
  tensionDeEntrada,
  type AjustesEscenario,
  type BalanceApertura,
  type BalanceAperturaInput,
  type ComparativaPlanQuery,
  type EntradaPlan,
  type EscenarioPlanInput,
  type EstadoFinanciero,
  type FuentesPlanQuery,
  type Palancas,
  type PlanFinancieroInput,
  type PlanesFinancierosQuery,
  type Proyeccion,
  type Pyg,
  type ReestimarPlanInput,
  type SimularPlanInput,
} from '@erp/shared';
import { AuditService } from '../audit/audit.service';
import { exigirIfMatchPositivo, verificarVersion } from '../common/version';
import { DbService } from '../db/db.service';
import { dto55 } from '../fase55/ambito';
import {
  conflicto,
  noEncontrado,
  noValido,
  sha256,
  sodConflicto,
} from '../fase64/comun';
import { EconomiaObraService } from '../fase65/economia.service';
import { escribir67 } from '../fase67/comun';
import { ComercialService } from '../fase68/comercial.service';

type Plan = typeof financialPlans.$inferSelect;
type Run = typeof forecastRuns.$inferSelect;
type Ex = Tx | DbService['db'];
type Saldo = { codigo: string; netoDeudor: bigint };

const planNoEncontrado = () =>
  noEncontrado(E.PLAN_NO_ENCONTRADO, 'Plan financiero no encontrado');
const mesHoy = () => new Date().toISOString().slice(0, 7);
const LOTE = 500;

/** Céntimos del motor → texto para JSON y jsonb. */
const textoBalance = (b: BalanceApertura) =>
  Object.fromEntries(MASAS_BALANCE.map((k) => [k, b[k].toString()]));

/**
 * Plan financiero integrado (Fase 69): presupuesto y forecast a 12–36 meses
 * con PyG, balance y tesorería enlazados, escenarios, aprobación por
 * dirección (SoD), reestimación tras cada cierre y simulación de decisiones
 * y tensiones. Es información de toda la empresa: quien solo ve algunas
 * obras no entra.
 */
@Injectable()
export class PlanFinancieroService {
  constructor(
    private readonly dbs: DbService,
    private readonly audit: AuditService,
    private readonly economia: EconomiaObraService,
    private readonly comercial: ComercialService,
  ) {}

  /* ─────────────────────────── comunes ─────────────────────────── */

  private async ambitoEmpresa() {
    if ((await this.dbs.getObrasAccesibles()) !== null)
      throw new ForbiddenException({
        code: 'FINANCIAL_PLAN_SCOPE_RESTRICTED',
        message:
          'El plan financiero abarca toda la empresa y tu acceso está limitado a algunas obras',
      });
  }

  private async escribir<T>(
    o: {
      ruta: string;
      metodo: 'POST' | 'PUT';
      cuerpo: unknown;
      clave: string | undefined;
      version?: number;
      cerrojo: string;
    },
    ejecutar: Parameters<typeof escribir67<T>>[3],
  ) {
    await this.ambitoEmpresa();
    return escribir67<T>(
      this.dbs,
      this.audit,
      {
        ...o,
        entidad: 'financial_plan',
        ruta: `plan-financiero/${o.ruta}`,
        fase: 69,
      },
      ejecutar,
    );
  }

  private async plan(ex: Ex, companyId: string, id: string, bloquear = false) {
    const q = ex
      .select()
      .from(financialPlans)
      .where(
        and(eq(financialPlans.id, id), eq(financialPlans.companyId, companyId)),
      );
    const [p] = bloquear ? await q.for('no key update') : await q;
    if (!p) throw planNoEncontrado();
    return p;
  }

  private borrador(p: Plan) {
    if (p.status !== 'borrador')
      throw conflicto(
        E.PLAN_NO_BORRADOR,
        `El plan ${p.code} está ${p.status}: crea otro o un escenario`,
      );
  }

  /** Con el mismo cerrojo que el alta: dos planes no se quedan el mismo código. */
  private async exigirCodigoLibre(tx: Tx, companyId: string, code: string) {
    await tx.execute(
      sql`select pg_advisory_xact_lock(hashtext(${`fase69:${companyId}:codigo:${code}`}))`,
    );
    const [o] = await tx
      .select({ id: financialPlans.id })
      .from(financialPlans)
      .where(
        and(
          eq(financialPlans.companyId, companyId),
          eq(financialPlans.code, code),
        ),
      );
    if (o)
      throw conflicto(E.PLAN_CODIGO_DUPLICADO, `El código ${code} ya existe`);
  }

  /* ─────────────────────── mayor (fuente real) ─────────────────────── */

  /** Saldos deudores netos acumulados al cierre del mes (año natural = ejercicio). */
  private async saldosAcumulados(
    ex: Ex,
    companyId: string,
    periodo: string,
  ): Promise<Saldo[]> {
    const { rows } = await ex.execute<{ codigo: string; neto: string }>(sql`
      select a.code as codigo, sum(b.debit_cents - b.credit_cents)::text as neto
      from ledger_balances_monthly b
      join ledger_accounts a on a.company_id = b.company_id and a.id = b.account_id
      where b.company_id = ${companyId}
        and b.fiscal_year = ${Number(periodo.slice(0, 4))}
        and b.month between 0 and ${Number(periodo.slice(5, 7))}
      group by a.code`);
    return rows.map((r) => ({ codigo: r.codigo, netoDeudor: BigInt(r.neto) }));
  }

  /** PyG real de cada mes entre `desde` y `hasta` (sin apertura ni cierre). */
  private async pygReal(
    ex: Ex,
    companyId: string,
    desde: string,
    hasta: string,
  ): Promise<Map<string, Pyg>> {
    const clave = (p: string) =>
      Number(p.slice(0, 4)) * 12 + Number(p.slice(5, 7));
    const { rows } = await ex.execute<{
      codigo: string;
      anio: number;
      mes: number;
      neto: string;
    }>(sql`
      select a.code as codigo, b.fiscal_year as anio, b.month as mes,
        sum(b.debit_cents - b.credit_cents)::text as neto
      from ledger_balances_monthly b
      join ledger_accounts a on a.company_id = b.company_id and a.id = b.account_id
      where b.company_id = ${companyId} and b.month between 1 and 12
        and b.fiscal_year * 12 + b.month between ${clave(desde)} and ${clave(hasta)}
        and (a.code like '6%' or a.code like '7%')
      group by a.code, b.fiscal_year, b.month`);
    const porMes = new Map<string, Saldo[]>();
    for (const r of rows) {
      const p = `${r.anio}-${String(r.mes).padStart(2, '0')}`;
      porMes.set(p, [
        ...(porMes.get(p) ?? []),
        { codigo: r.codigo, netoDeudor: BigInt(r.neto) },
      ]);
    }
    const out = new Map<string, Pyg>();
    const n = distanciaMeses(desde, hasta) + 1;
    for (const p of periodosPlan(desde, Math.max(n, 0)))
      out.set(p, pygDeSaldos(porMes.get(p) ?? []));
    return out;
  }

  private async ultimoCerrado(ex: Ex, companyId: string) {
    const [r] = await ex
      .select({ year: fiscalPeriods.year, month: fiscalPeriods.month })
      .from(fiscalPeriods)
      .where(
        and(
          eq(fiscalPeriods.companyId, companyId),
          eq(fiscalPeriods.status, 'cerrado'),
        ),
      )
      .orderBy(desc(fiscalPeriods.year), desc(fiscalPeriods.month))
      .limit(1);
    return r ? `${r.year}-${String(r.month).padStart(2, '0')}` : null;
  }

  /* ─────────────────────── plan ↔ motor ─────────────────────── */

  private async filas(ex: Ex, plan: Plan) {
    const rows = await ex
      .select()
      .from(financialPlanDrivers)
      .where(
        and(
          eq(financialPlanDrivers.companyId, plan.companyId),
          eq(financialPlanDrivers.planId, plan.id),
        ),
      );
    return rows.map((r) => ({
      clave: r.key,
      periodo: r.month,
      valor: r.value,
    }));
  }

  /** Entrada del motor con el escenario ya aplicado. */
  private async entrada(ex: Ex, plan: Plan) {
    const { palancas, ajustes, cajaMinima } = filasAPalancas(
      plan.startMonth,
      plan.months,
      await this.filas(ex, plan),
    );
    const e: EntradaPlan = {
      inicio: plan.startMonth,
      apertura: aperturaDeEntrada(plan.opening as BalanceAperturaInput),
      palancas: ajustes ? aplicarEscenarioPlan(palancas, ajustes) : palancas,
    };
    return { e, palancas, ajustes, cajaMinima };
  }

  private async guardarPalancas(
    tx: Tx,
    plan: Plan,
    palancas: Palancas,
    ajustes: AjustesEscenario | null,
    cajaMinima: bigint,
  ) {
    await tx
      .delete(financialPlanDrivers)
      .where(
        and(
          eq(financialPlanDrivers.companyId, plan.companyId),
          eq(financialPlanDrivers.planId, plan.id),
        ),
      );
    const filas = palancasAFilas(plan.startMonth, palancas, {
      ajustes,
      cajaMinima,
    });
    await tx.insert(financialPlanDrivers).values(
      filas.map((f) => ({
        companyId: plan.companyId,
        planId: plan.id,
        key: f.clave,
        month: f.periodo,
        value: f.valor,
      })),
    );
  }

  /** Huella de lo calculado: mismas entradas, misma huella. */
  private huella(e: EntradaPlan, extra: unknown) {
    return sha256(
      JSON.stringify(
        dto55({
          inicio: e.inicio,
          apertura: e.apertura,
          palancas: e.palancas,
          extra,
        }),
      ),
    );
  }

  private resumenDto(p: Proyeccion, cajaMinima: bigint) {
    return dto55({
      ...p.resumen,
      mesesDeCaja: mesesDeCaja(p, cajaMinima),
      cajaMinimaExigida: cajaMinima,
    });
  }

  /** Guarda un cálculo (o reestimación) con sus líneas por mes. */
  private async guardarCalculo(
    tx: Tx,
    plan: Plan,
    o: {
      kind: 'calculo' | 'rolling';
      planVersion: number;
      entrada: EntradaPlan;
      proy: Proyeccion;
      cajaMinima: bigint;
      userId: string;
      cierre?: string;
      reales?: ReadonlyMap<string, Pyg>;
    },
  ) {
    const [run] = await tx
      .insert(forecastRuns)
      .values({
        companyId: plan.companyId,
        planId: plan.id,
        kind: o.kind,
        planVersion: o.planVersion,
        closedThrough: o.cierre ?? null,
        inputsHash: this.huella(o.entrada, { cierre: o.cierre ?? null }),
        summary: this.resumenDto(o.proy, o.cajaMinima),
        maxImbalanceCents: o.proy.resumen.descuadreMaximo,
        createdBy: o.userId,
      })
      .returning();
    const lineas = [
      ...[...(o.reales ?? new Map<string, Pyg>())].flatMap(([periodo, pyg]) =>
        CONCEPTOS_LINEA.pyg.map((concepto) => ({
          month: periodo,
          statement: 'pyg' as const,
          concept: concepto,
          origin: 'real' as const,
          amountCents: pyg[concepto],
        })),
      ),
      ...lineasDeProyeccion(o.proy).map((l) => ({
        month: l.periodo,
        statement: l.estado,
        concept: l.concepto,
        origin: 'plan' as const,
        amountCents: l.importe,
      })),
    ].map((l) => ({ ...l, companyId: plan.companyId, runId: run!.id }));
    for (let i = 0; i < lineas.length; i += LOTE)
      await tx.insert(financialPlanLines).values(lineas.slice(i, i + LOTE));
    return run!;
  }

  private async ultimoRun(
    ex: Ex,
    plan: Plan,
    kind: 'calculo' | 'rolling',
  ): Promise<Run | null> {
    const [r] = await ex
      .select()
      .from(forecastRuns)
      .where(
        and(
          eq(forecastRuns.companyId, plan.companyId),
          eq(forecastRuns.planId, plan.id),
          eq(forecastRuns.kind, kind),
        ),
      )
      .orderBy(desc(forecastRuns.createdAt), desc(forecastRuns.id))
      .limit(1);
    return r ?? null;
  }

  private async runPorId(ex: Ex, plan: Plan, id: string) {
    const [r] = await ex
      .select()
      .from(forecastRuns)
      .where(
        and(
          eq(forecastRuns.companyId, plan.companyId),
          eq(forecastRuns.id, id),
        ),
      );
    return r ?? null;
  }

  /** Líneas de un cálculo → meses con sus tres estados. */
  private async meses(ex: Ex, run: Run) {
    const rows = await ex
      .select()
      .from(financialPlanLines)
      .where(
        and(
          eq(financialPlanLines.companyId, run.companyId),
          eq(financialPlanLines.runId, run.id),
        ),
      )
      .orderBy(asc(financialPlanLines.month));
    const porMes = new Map<
      string,
      { origen: string } & Record<EstadoFinanciero, Record<string, bigint>>
    >();
    for (const r of rows) {
      const m = porMes.get(r.month) ?? {
        origen: 'plan',
        pyg: {},
        balance: {},
        tesoreria: {},
      };
      if (r.origin === 'real') m.origen = 'real';
      m[r.statement as EstadoFinanciero][r.concept] = r.amountCents;
      porMes.set(r.month, m);
    }
    return [...porMes].map(([periodo, m]) => ({
      periodo,
      origen: m.origen,
      pyg: m.pyg,
      balance: Object.keys(m.balance).length ? m.balance : null,
      tesoreria: Object.keys(m.tesoreria).length ? m.tesoreria : null,
    }));
  }

  private palancasDto(p: Palancas, cajaMinima: bigint) {
    return dto55({
      ventas: p.ventas,
      ventasExtra: p.ventasExtra,
      costeVentasExtra: p.costeVentasExtra,
      costeVentasPb: p.costeVentasPb,
      personalMensualCentimos: p.personalMensual,
      personalExtra: p.personalExtra,
      estructuraMensualCentimos: p.estructuraMensual,
      amortizacionMensualCentimos: p.amortizacionMensual,
      pmcDias: p.pmcDias,
      pmpDias: p.pmpDias,
      tipoInteresPb: p.tipoInteresPb,
      amortizacionDeudaMensualCentimos: p.amortizacionDeudaMensual,
      tipoImpuestoPb: p.tipoImpuestoPb,
      vidaInversionesMeses: p.vidaInversionesMeses,
      inversiones: p.inversiones,
      dividendos: p.dividendos,
      nuevaDeuda: p.nuevaDeuda,
      cajaMinimaCentimos: cajaMinima,
    });
  }

  /** Apertura escrita o, sin ella, la del mayor al cierre del mes anterior. */
  private async apertura(
    tx: Tx,
    companyId: string,
    d: PlanFinancieroInput,
  ): Promise<{ b: BalanceApertura; origen: 'mayor' | 'manual' }> {
    if (d.apertura)
      return { b: aperturaDeEntrada(d.apertura), origen: 'manual' };
    const b = balanceDeSaldos(
      await this.saldosAcumulados(tx, companyId, periodoMas(d.inicio, -1)),
    );
    if (descuadreApertura(b) !== 0n)
      throw noValido(
        E.APERTURA_DESCUADRADA,
        'El balance del mayor al mes anterior no cuadra: revisa la contabilidad o escribe la apertura',
      );
    return { b, origen: 'mayor' };
  }

  private proyectarOValidar(e: EntradaPlan) {
    try {
      return proyectar(e);
    } catch (err) {
      if (err instanceof RangeError)
        throw noValido('FINANCIAL_PLAN_INVALID', err.message);
      throw err;
    }
  }

  /* ─────────────────────────── lecturas ─────────────────────────── */

  /** GET /plan-financiero */
  async listar(q: PlanesFinancierosQuery) {
    await this.ambitoEmpresa();
    const companyId = this.dbs.getCompanyId();
    const planes = await this.dbs.db
      .select()
      .from(financialPlans)
      .where(
        and(
          eq(financialPlans.companyId, companyId),
          q.tipo ? eq(financialPlans.kind, q.tipo) : undefined,
          q.estado ? eq(financialPlans.status, q.estado) : undefined,
        ),
      )
      .orderBy(desc(financialPlans.startMonth), asc(financialPlans.code));
    const ids = planes.map((p) => p.id);
    const runs = ids.length
      ? await this.dbs.db
          .select({
            planId: forecastRuns.planId,
            summary: forecastRuns.summary,
            createdAt: forecastRuns.createdAt,
          })
          .from(forecastRuns)
          .where(
            and(
              eq(forecastRuns.companyId, companyId),
              inArray(forecastRuns.planId, ids),
              eq(forecastRuns.kind, 'calculo'),
            ),
          )
          .orderBy(desc(forecastRuns.createdAt), desc(forecastRuns.id))
      : [];
    const ultimo = new Map<string, unknown>();
    for (const r of runs)
      if (!ultimo.has(r.planId)) ultimo.set(r.planId, r.summary);
    return dto55(
      planes.map((p) => ({ ...p, resumen: ultimo.get(p.id) ?? null })),
    );
  }

  /** GET /plan-financiero/:id: palancas, último cálculo y escenarios. */
  async detalle(id: string) {
    await this.ambitoEmpresa();
    const companyId = this.dbs.getCompanyId();
    const db = this.dbs.db;
    const plan = await this.plan(db, companyId, id);
    const { palancas, ajustes, cajaMinima } = await this.entrada(db, plan);
    const calculo = await this.ultimoRun(db, plan, 'calculo');
    const rolling = await this.ultimoRun(db, plan, 'rolling');
    const hijos = await db
      .select()
      .from(financialPlans)
      .where(
        and(
          eq(financialPlans.companyId, companyId),
          eq(financialPlans.basePlanId, plan.id),
        ),
      )
      .orderBy(asc(financialPlans.scenario));
    const escenarios = [];
    for (const h of hijos) {
      const r = await this.ultimoRun(db, h, 'calculo');
      escenarios.push({
        id: h.id,
        codigo: h.code,
        escenario: h.scenario,
        estado: h.status,
        resumen: r?.summary ?? null,
      });
    }
    return dto55({
      plan,
      palancas: this.palancasDto(palancas, cajaMinima),
      ajustes,
      calculo: calculo && {
        id: calculo.id,
        planVersion: calculo.planVersion,
        actualizado:
          calculo.planVersion === plan.version || plan.status !== 'borrador',
        resumen: calculo.summary,
        meses: await this.meses(db, calculo),
      },
      ultimaReestimacion: rolling && {
        id: rolling.id,
        cierre: rolling.closedThrough,
        creada: rolling.createdAt,
        resumen: rolling.summary,
      },
      escenarios,
    });
  }

  /**
   * GET /plan-financiero/:id/comparativa: presupuesto (lo aprobado o el
   * último cálculo), forecast (la última reestimación) y real del mayor
   * hasta el último mes cerrado.
   */
  async comparativa(id: string, q: ComparativaPlanQuery) {
    await this.ambitoEmpresa();
    const companyId = this.dbs.getCompanyId();
    const db = this.dbs.db;
    const plan = await this.plan(db, companyId, id);
    const presupuesto = plan.approvedRunId
      ? await this.runPorId(db, plan, plan.approvedRunId)
      : await this.ultimoRun(db, plan, 'calculo');
    if (!presupuesto)
      throw conflicto(E.PLAN_SIN_CALCULO, 'El plan no tiene cálculo todavía');
    const rolling = await this.ultimoRun(db, plan, 'rolling');
    const mesesP = await this.meses(db, presupuesto);
    const mesesF = rolling ? await this.meses(db, rolling) : mesesP;
    const fin = periodoMas(plan.startMonth, plan.months - 1);
    const cerrado = await this.ultimoCerrado(db, companyId);
    const candidatos = [cerrado, rolling?.closedThrough ?? null].filter(
      (p): p is string => p !== null,
    );
    const hastaReal = candidatos.sort().at(-1) ?? null;
    const corte = hastaReal && hastaReal > fin ? fin : hastaReal;
    const real =
      q.real === '1' && corte && corte >= plan.startMonth
        ? await this.pygReal(db, companyId, plan.startMonth, corte)
        : new Map<string, Pyg>();
    const corto = (
      p: Record<string, bigint> | undefined,
      caja?: bigint | null,
    ) =>
      p && {
        ventas: p.ventas!,
        margenBruto: p.margenBruto!,
        ebitda: p.ebitda!,
        resultado: p.resultado!,
        ...(caja === undefined ? {} : { caja }),
      };
    const porPeriodo = (m: typeof mesesP) =>
      new Map(m.map((x) => [x.periodo, x]));
    const mp = porPeriodo(mesesP);
    const mf = porPeriodo(mesesF);
    const filas = periodosPlan(plan.startMonth, plan.months).map((periodo) => {
      const p = mp.get(periodo);
      const f = mf.get(periodo);
      const r = real.get(periodo);
      const base = corto(p?.pyg, p?.balance?.caja ?? null)!;
      return {
        periodo,
        presupuesto: base,
        forecast: {
          ...corto(f?.pyg, f?.balance?.caja ?? null)!,
          origen: f?.origen ?? 'plan',
        },
        real: r ? corto(r as unknown as Record<string, bigint>) : null,
        desviacionReal: r
          ? {
              ventas: r.ventas - base.ventas,
              ebitda: r.ebitda - base.ebitda,
              resultado: r.resultado - base.resultado,
            }
          : null,
      };
    });
    const total = (
      k: 'ventas' | 'ebitda' | 'resultado',
      de: 'presupuesto' | 'forecast',
    ) => filas.reduce((s, x) => s + x[de][k], 0n);
    return dto55({
      planId: plan.id,
      presupuestoRunId: presupuesto.id,
      forecastRunId: rolling?.id ?? null,
      cierreForecast: rolling?.closedThrough ?? null,
      ultimoMesCerrado: cerrado,
      reestimacionPendiente:
        !!cerrado &&
        cerrado >= plan.startMonth &&
        cerrado < fin &&
        cerrado > (rolling?.closedThrough ?? ''),
      meses: filas,
      totales: {
        presupuesto: {
          ventas: total('ventas', 'presupuesto'),
          ebitda: total('ebitda', 'presupuesto'),
          resultado: total('resultado', 'presupuesto'),
        },
        forecast: {
          ventas: total('ventas', 'forecast'),
          ebitda: total('ebitda', 'forecast'),
          resultado: total('resultado', 'forecast'),
        },
      },
    });
  }

  /**
   * GET /plan-financiero/fuentes: palancas sugeridas desde el ERP. Ventas de
   * la cartera contratada (65) más el embudo ponderado (68); coste, personal,
   * estructura, amortización, plazos y tipo de los últimos 12 meses del
   * mayor; apertura al cierre del mes anterior.
   */
  async fuentes(q: FuentesPlanQuery) {
    await this.ambitoEmpresa();
    const companyId = this.dbs.getCompanyId();
    const db = this.dbs.db;
    const periodos = periodosPlan(q.inicio, q.meses);
    const indice = new Map(periodos.map((p, i) => [p, i]));
    const cartera = ceros(q.meses);
    const embudo = ceros(q.meses);
    const c = await this.economia.cartera();
    for (const m of c.total.calendario) {
      const i = indice.get(m.periodo);
      if (i !== undefined) cartera[i] = cartera[i]! + BigInt(m.importe);
    }
    const ind = await this.comercial.indicadores({});
    for (const m of ind.prevision.meses) {
      const i = indice.get(m.periodo);
      if (i !== undefined) embudo[i] = embudo[i]! + BigInt(m.ponderadoCentimos);
    }
    const anterior = periodoMas(q.inicio, -1);
    const doce = await this.pygReal(
      db,
      companyId,
      periodoMas(q.inicio, -12),
      anterior,
    );
    const suma = (k: keyof Pyg) =>
      [...doce.values()].reduce((s, p) => s + p[k], 0n);
    const ventas12 = suma('ventas');
    const coste12 = suma('costeVentas');
    const saldos = await this.saldosAcumulados(db, companyId, anterior);
    const b = balanceDeSaldos(saldos);
    const div = (a: bigint, d: bigint, por: bigint) =>
      d > 0n ? Number((a * por + d / 2n) / d) : null;
    const carteraTotal = BigInt(c.total.cartera ?? '0');
    const margenCartera = BigInt(c.total.margenCartera ?? '0');
    const costeVentasPb =
      carteraTotal > 0n
        ? div(carteraTotal - margenCartera, carteraTotal, 10_000n)
        : div(coste12, ventas12, 10_000n);
    const media = (k: keyof Pyg) => {
      const v = suma(k);
      return (v > 0n ? (v + 6n) / 12n : 0n).toString();
    };
    const lim = (v: number | null, max: number) =>
      v === null ? null : Math.min(max, Math.max(0, v));
    return dto55({
      inicio: q.inicio,
      meses: q.meses,
      apertura: textoBalance(b),
      aperturaCuadra: descuadreApertura(b) === 0n,
      origen: {
        ventasCartera: cartera,
        ventasEmbudoPonderado: embudo,
        carteraTotal,
        ventasDoceMeses: ventas12,
      },
      palancas: {
        ventas: cartera.map((v, i) => (v + embudo[i]!).toString()),
        costeVentasPb: lim(costeVentasPb, 20_000) ?? 7_000,
        personalMensualCentimos: media('personal'),
        estructuraMensualCentimos: media('estructura'),
        amortizacionMensualCentimos: media('amortizacion'),
        pmcDias: lim(div(b.clientes, ventas12, 365n), 365) ?? 60,
        pmpDias:
          lim(div(b.proveedores, coste12 + suma('estructura'), 365n), 365) ??
          60,
        tipoInteresPb:
          lim(div(suma('gastosFinancieros'), b.deuda, 10_000n), 5_000) ?? 0,
        amortizacionDeudaMensualCentimos: '0',
      },
    });
  }

  /* ─────────────────────────── escrituras ─────────────────────────── */

  /** POST /plan-financiero: crea el plan en borrador y lo calcula. */
  crear(d: PlanFinancieroInput, clave: string | undefined) {
    return this.escribir(
      {
        ruta: '',
        metodo: 'POST',
        cuerpo: d,
        clave,
        cerrojo: `codigo:${d.codigo}`,
      },
      async (tx, companyId, userId) => {
        await this.exigirCodigoLibre(tx, companyId, d.codigo);
        const { b, origen } = await this.apertura(tx, companyId, d);
        const palancas = palancasDeEntrada(d.palancas, d.meses);
        const e: EntradaPlan = { inicio: d.inicio, apertura: b, palancas };
        const proy = this.proyectarOValidar(e);
        const [plan] = await tx
          .insert(financialPlans)
          .values({
            companyId,
            code: d.codigo,
            name: d.nombre,
            kind: d.tipo,
            startMonth: d.inicio,
            months: d.meses,
            opening: textoBalance(b),
            openingSource: origen,
            notes: d.notas ?? null,
            createdBy: userId,
            updatedBy: userId,
          })
          .returning();
        const cajaMinima = BigInt(d.palancas.cajaMinimaCentimos);
        await this.guardarPalancas(tx, plan!, palancas, null, cajaMinima);
        const run = await this.guardarCalculo(tx, plan!, {
          kind: 'calculo',
          planVersion: 1,
          entrada: e,
          proy,
          cajaMinima,
          userId,
        });
        return {
          respuesta: { ...plan!, calculoId: run.id, resumen: run.summary },
          entidadId: plan!.id,
          meta: { calculoId: run.id },
        };
      },
    );
  }

  /** PUT /plan-financiero/:id: cambia palancas o apertura en borrador y recalcula. */
  editar(
    id: string,
    d: PlanFinancieroInput,
    ifMatch: string | undefined,
    clave: string | undefined,
  ) {
    const version = exigirIfMatchPositivo(ifMatch, 'el plan');
    return this.escribir(
      {
        ruta: id,
        metodo: 'PUT',
        cuerpo: d,
        clave,
        version,
        cerrojo: `plan:${id}`,
      },
      async (tx, companyId, userId) => {
        const antes = await this.plan(tx, companyId, id, true);
        verificarVersion(antes.version, version);
        this.borrador(antes);
        if (d.codigo !== antes.code)
          await this.exigirCodigoLibre(tx, companyId, d.codigo);
        if (
          antes.basePlanId &&
          (d.inicio !== antes.startMonth || d.meses !== antes.months)
        )
          throw noValido(
            'FINANCIAL_PLAN_SCENARIO_SHAPE',
            'Un escenario conserva el inicio y el horizonte de su plan base',
          );
        const { ajustes } = filasAPalancas(
          antes.startMonth,
          antes.months,
          await this.filas(tx, antes),
        );
        const { b, origen } = await this.apertura(tx, companyId, d);
        const palancas = palancasDeEntrada(d.palancas, d.meses);
        const e: EntradaPlan = {
          inicio: d.inicio,
          apertura: b,
          palancas: ajustes
            ? aplicarEscenarioPlan(palancas, ajustes)
            : palancas,
        };
        const proy = this.proyectarOValidar(e);
        const [plan] = await tx
          .update(financialPlans)
          .set({
            code: d.codigo,
            name: d.nombre,
            kind: d.tipo,
            startMonth: d.inicio,
            months: d.meses,
            opening: textoBalance(b),
            openingSource: origen,
            notes: d.notas ?? null,
            updatedBy: userId,
            updatedAt: new Date(),
            version: sql`${financialPlans.version} + 1`,
          })
          .where(eq(financialPlans.id, id))
          .returning();
        const cajaMinima = BigInt(d.palancas.cajaMinimaCentimos);
        await this.guardarPalancas(tx, plan!, palancas, ajustes, cajaMinima);
        const run = await this.guardarCalculo(tx, plan!, {
          kind: 'calculo',
          planVersion: plan!.version,
          entrada: e,
          proy,
          cajaMinima,
          userId,
        });
        return {
          respuesta: { ...plan!, calculoId: run.id, resumen: run.summary },
          entidadId: id,
          anterior: antes,
          meta: { calculoId: run.id },
        };
      },
    );
  }

  /** POST /plan-financiero/:id/escenarios: pesimista u optimista sobre la base. */
  escenario(id: string, d: EscenarioPlanInput, clave: string | undefined) {
    return this.escribir(
      {
        ruta: `${id}/escenarios`,
        metodo: 'POST',
        cuerpo: d,
        clave,
        cerrojo: `plan:${id}`,
      },
      async (tx, companyId, userId) => {
        const base = await this.plan(tx, companyId, id, true);
        if (base.scenario !== 'base')
          throw conflicto(
            E.PLAN_ESCENARIO_BASE,
            'Los escenarios se crean sobre el plan base',
          );
        const [existe] = await tx
          .select({ id: financialPlans.id })
          .from(financialPlans)
          .where(
            and(
              eq(financialPlans.companyId, companyId),
              eq(financialPlans.basePlanId, id),
              eq(financialPlans.scenario, d.escenario),
            ),
          );
        if (existe)
          throw conflicto(
            E.PLAN_ESCENARIO_EXISTE,
            `El plan ya tiene escenario ${d.escenario}`,
          );
        await this.exigirCodigoLibre(tx, companyId, d.codigo);
        const { e: eBase, palancas, cajaMinima } = await this.entrada(tx, base);
        const ajustes = d.ajustes ?? AJUSTES_POR_DEFECTO[d.escenario];
        const e: EntradaPlan = {
          ...eBase,
          palancas: aplicarEscenarioPlan(palancas, ajustes),
        };
        const proy = this.proyectarOValidar(e);
        const [plan] = await tx
          .insert(financialPlans)
          .values({
            companyId,
            code: d.codigo,
            name: `${base.name.slice(0, 197 - d.escenario.length)} · ${d.escenario}`,
            kind: base.kind,
            scenario: d.escenario,
            basePlanId: base.id,
            startMonth: base.startMonth,
            months: base.months,
            opening: base.opening,
            openingSource: base.openingSource,
            createdBy: userId,
            updatedBy: userId,
          })
          .returning();
        await this.guardarPalancas(tx, plan!, palancas, ajustes, cajaMinima);
        const run = await this.guardarCalculo(tx, plan!, {
          kind: 'calculo',
          planVersion: 1,
          entrada: e,
          proy,
          cajaMinima,
          userId,
        });
        return {
          respuesta: { ...plan!, calculoId: run.id, resumen: run.summary },
          entidadId: plan!.id,
          meta: { basePlanId: base.id, escenario: d.escenario },
        };
      },
    );
  }

  /**
   * POST /plan-financiero/:id/aprobar: dirección congela el presupuesto base
   * con su último cálculo (cuadrado y de la versión vigente). Quien lo
   * preparó no lo aprueba. Sustituye al aprobado del mismo ejercicio.
   */
  aprobar(id: string, ifMatch: string | undefined, clave: string | undefined) {
    const version = exigirIfMatchPositivo(ifMatch, 'el plan');
    return this.escribir(
      {
        ruta: `${id}/aprobar`,
        metodo: 'POST',
        cuerpo: {},
        clave,
        version,
        cerrojo: 'aprobar',
      },
      async (tx, companyId, userId) => {
        const antes = await this.plan(tx, companyId, id, true);
        verificarVersion(antes.version, version);
        this.borrador(antes);
        if (antes.kind !== 'presupuesto' || antes.scenario !== 'base')
          throw conflicto(
            E.PLAN_NO_APROBABLE,
            'Solo se aprueba un presupuesto en su escenario base',
          );
        if (antes.createdBy === userId || antes.updatedBy === userId)
          throw sodConflicto('El presupuesto lo aprueba quien no lo preparó');
        const run = await this.ultimoRun(tx, antes, 'calculo');
        if (!run || run.planVersion !== antes.version)
          throw conflicto(
            E.PLAN_SIN_CALCULO,
            'El plan no está calculado en su versión vigente',
          );
        if (run.maxImbalanceCents !== 0n)
          throw conflicto(
            E.PLAN_DESCUADRADO,
            'El balance proyectado no cuadra',
          );
        const ejercicio = antes.startMonth.slice(0, 4);
        const previos = await tx
          .select()
          .from(financialPlans)
          .where(
            and(
              eq(financialPlans.companyId, companyId),
              eq(financialPlans.kind, 'presupuesto'),
              eq(financialPlans.status, 'aprobado'),
              sql`left(${financialPlans.startMonth}, 4) = ${ejercicio}`,
            ),
          )
          .for('no key update');
        const ahora = new Date();
        for (const p of previos)
          await tx
            .update(financialPlans)
            .set({
              status: 'sustituido',
              supersededBy: id,
              supersededAt: ahora,
              version: sql`${financialPlans.version} + 1`,
              updatedAt: ahora,
            })
            .where(eq(financialPlans.id, p.id));
        const [plan] = await tx
          .update(financialPlans)
          .set({
            status: 'aprobado',
            approvedBy: userId,
            approvedAt: ahora,
            approvedRunId: run.id,
            version: sql`${financialPlans.version} + 1`,
            updatedAt: ahora,
          })
          .where(eq(financialPlans.id, id))
          .returning();
        for (const p of previos)
          await this.audit.registrar(tx, {
            entityType: 'financial_plan',
            entityId: p.id,
            action: 'update',
            oldData: dto55(p),
            newData: { status: 'sustituido', supersededBy: id },
            meta: { fase: 69 },
          });
        return {
          respuesta: plan!,
          entidadId: id,
          anterior: antes,
          meta: {
            calculoId: run.id,
            sustituidos: previos.map((p) => p.id),
          },
        };
      },
    );
  }

  /**
   * POST /plan-financiero/:id/reestimar: rolling forecast tras un cierre.
   * Los meses cerrados toman la PyG real y el resto se reproyecta desde el
   * balance real. No cambia el plan (sirve también para el aprobado).
   */
  reestimar(id: string, d: ReestimarPlanInput, clave: string | undefined) {
    return this.escribir(
      {
        ruta: `${id}/reestimar`,
        metodo: 'POST',
        cuerpo: d,
        clave,
        cerrojo: `plan:${id}`,
      },
      async (tx, companyId, userId) => {
        const plan = await this.plan(tx, companyId, id, true);
        const ultimo = await this.ultimoCerrado(tx, companyId);
        const cierre = d.cierre ?? ultimo;
        if (!cierre)
          throw conflicto(
            E.PLAN_SIN_CIERRE,
            'Todavía no hay ningún mes cerrado: se reestima tras un cierre',
          );
        const fin = periodoMas(plan.startMonth, plan.months - 1);
        if (cierre < plan.startMonth || cierre >= fin)
          throw noValido(
            E.PLAN_CIERRE_FUERA,
            `El cierre ${cierre} tiene que estar entre ${plan.startMonth} y el penúltimo mes del plan`,
          );
        if (cierre >= mesHoy())
          throw noValido(
            E.PLAN_CIERRE_FUERA,
            `El mes ${cierre} todavía no ha terminado`,
          );
        // Todos los meses que pasan a real tienen que estar cerrados.
        const clave = (p: string) =>
          Number(p.slice(0, 4)) * 12 + Number(p.slice(5, 7));
        const [{ n }] = (
          await tx.execute<{ n: number }>(sql`
            select count(*)::int as n from fiscal_periods
            where company_id = ${companyId} and status = 'cerrado'
              and year * 12 + month between ${clave(plan.startMonth)} and ${clave(cierre)}`)
        ).rows as [{ n: number }];
        if (n !== distanciaMeses(plan.startMonth, cierre) + 1)
          throw conflicto(
            E.PLAN_MES_ABIERTO,
            `Hay meses sin cerrar entre ${plan.startMonth} y ${cierre}`,
          );
        const { e, cajaMinima } = await this.entrada(tx, plan);
        // Año del cierre desde enero: BAI e impuesto que arrastra la reproyección.
        const ytd = await this.pygReal(
          tx,
          companyId,
          `${cierre.slice(0, 4)}-01`,
          cierre,
        );
        const sumaYtd = (k: 'bai' | 'impuesto') =>
          [...ytd.values()].reduce((s, p) => s + p[k], 0n);
        const balance = balanceDeSaldos(
          await this.saldosAcumulados(tx, companyId, cierre),
        );
        if (descuadreApertura(balance) !== 0n)
          throw noValido(
            E.APERTURA_DESCUADRADA,
            `El balance del mayor a ${cierre} no cuadra`,
          );
        const reales = await this.pygReal(
          tx,
          companyId,
          plan.startMonth,
          cierre,
        );
        let r: ReturnType<typeof rollingForecast>;
        try {
          const impuestoAnio = sumaYtd('impuesto');
          r = rollingForecast(e, {
            cierre,
            balance,
            pyg: reales,
            arrastre: {
              baiAnio: sumaYtd('bai'),
              impuestoAnio: impuestoAnio > 0n ? impuestoAnio : 0n,
            },
          });
        } catch (err) {
          if (err instanceof RangeError)
            throw noValido('FINANCIAL_PLAN_INVALID', err.message);
          throw err;
        }
        const run = await this.guardarCalculo(tx, plan, {
          kind: 'rolling',
          planVersion: plan.version,
          entrada: { ...e, apertura: balance },
          proy: r.proyeccion,
          cajaMinima,
          userId,
          cierre,
          reales,
        });
        return {
          respuesta: {
            id: run.id,
            planId: plan.id,
            cierre,
            resumen: run.summary,
            mesesReales: reales.size,
          },
          entidadId: run.id,
          entidad: 'forecast_run',
          meta: { planId: plan.id, cierre },
        };
      },
    );
  }

  /**
   * POST /plan-financiero/:id/simular: decisiones, tensiones y capacidad de
   * dividendo sobre el plan, sin guardar nada.
   */
  async simular(id: string, d: SimularPlanInput) {
    await this.ambitoEmpresa();
    const companyId = this.dbs.getCompanyId();
    const plan = await this.plan(this.dbs.db, companyId, id);
    const { e, cajaMinima } = await this.entrada(this.dbs.db, plan);
    try {
      const base = proyectar(e);
      const corto = (p: Proyeccion) =>
        p.meses.map((m) => ({
          periodo: m.periodo,
          caja: m.balance.caja,
          resultado: m.pyg.resultado,
        }));
      const decisiones = d.decisiones.length
        ? (() => {
            const s = simularDecisiones(
              e,
              d.decisiones.map(decisionDeEntrada),
              cajaMinima,
            );
            return {
              resumen: s.resumen,
              mesesDeCaja: s.mesesDeCaja,
              efecto: s.efecto,
              meses: corto(s.proyeccion),
            };
          })()
        : null;
      const tensiones = d.tensiones.map((t) => {
        const r = pruebaTension(e, tensionDeEntrada(t), cajaMinima);
        return {
          tension: t,
          resumen: r.resumen,
          mesesDeCaja: r.mesesDeCaja,
          efectoCajaFinal: r.efectoCajaFinal,
          efectoCajaMinima: r.efectoCajaMinima,
        };
      });
      const dividendo = d.dividendo
        ? capacidadDividendo(e, {
            periodo: d.dividendo.periodo,
            cajaMinima: BigInt(d.dividendo.cajaMinimaCentimos),
            limitePatrimonio:
              d.dividendo.limitePatrimonioCentimos === undefined
                ? undefined
                : BigInt(d.dividendo.limitePatrimonioCentimos),
          })
        : null;
      return dto55({
        planId: plan.id,
        base: {
          resumen: base.resumen,
          mesesDeCaja: mesesDeCaja(base, cajaMinima),
        },
        decisiones,
        tensiones,
        dividendo,
      });
    } catch (err) {
      if (err instanceof RangeError)
        throw noValido('FINANCIAL_PLAN_INVALID', err.message);
      throw err;
    }
  }
}
