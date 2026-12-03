import { Injectable, NotFoundException } from '@nestjs/common';
import { and, eq, inArray, isNull, ne, sql } from 'drizzle-orm';
import {
  budgetItems,
  budgets,
  certifications,
  invoiceLines,
  invoices,
  paymentMilestones,
  partesMaquinaria,
  partesPersonal,
  projectPhases,
  projects,
} from '@erp/db';
import {
  CostControlDto,
  DesviacionPartidaInput,
  FacturaIvaInput,
  ObraEconomicsDto,
  BaseFacturaObra,
  RetencionMovimientoFactura,
  FasePlanificadaInput,
  SobrecostePartidaInput,
  buildCurvaS,
  buildPlannedByPeriodCents,
  pvAcumuladoHasta,
  centsToNumeric,
  computeCostControl,
  computeDesviacionPorPartida,
  computeIvaObra,
  computeMargenBrutoObra,
  computeMargenPrevistoObra,
  computeRetencionesObra,
  prorratearRetencionesDeObra,
  computeSobrecostePorPartida,
  evmConEstimacion,
  fromCents,
  type CuadroMargenesCalculo,
  type PartesPendientesDto,
  sumCents,
  toCents,
  todayIso,
} from '@erp/shared';
import { DbService } from '../db/db.service';
import { ControlPresupuestarioService } from './control-presupuestario.service';
import {
  costeAlmacen,
  costeAmortizacion,
  costeAvales,
  parteAprobado,
  partePersonalImputable,
  partesPendientesPorObra,
} from './costes-imputados';

type CosteFila = {
  projectId: string | null;
  phaseId: string | null;
  total: string;
};

/** Datos de una obra ya cargados por lotes, listos para componer su economía. */
interface DatosEconomiaObra {
  phases: (typeof projectPhases.$inferSelect)[];
  /** Presupuesto (en céntimos) por partida; null mientras no se ha resuelto. */
  budgetByPhase: Map<string | null, bigint> | null;
  invoiceRows: CosteFila[];
  personalRows: CosteFila[];
  maquinariaRows: CosteFila[];
  borradorRows: CosteFila[];
  lastCert: { cumulativeAmount: string } | undefined;
  lineas: {
    invoiceId: string;
    kind: 'compra' | 'venta';
    isp: boolean;
    status: string;
    projectId: string | null;
    baseAmount: string;
    vatPct: string;
  }[];
  movimientos: RetencionMovimientoFactura[];
  /** Consumo neto de almacén y amortización imputada (céntimos, sin partida). */
  almacen: bigint;
  amortizacion: bigint;
  /** Fase 22: partes pendientes de aprobar (no imputados). */
  partesPendientes?: PartesPendientesDto;
}

@Injectable()
export class CostControlService {
  constructor(
    private readonly dbs: DbService,
    private readonly control: ControlPresupuestarioService,
  ) {}

  async get(projectId: string): Promise<CostControlDto> {
    const project = await this.findProject(projectId);

    // BAC: partidas del presupuesto activo si existe; si no, importe de contrato.
    const [activeBudget] = await this.dbs.db
      .select({ id: budgets.id })
      .from(budgets)
      .where(
        and(
          eq(budgets.projectId, projectId),
          eq(budgets.status, 'activo'),
          isNull(budgets.deletedAt),
        ),
      )
      .limit(1);

    const phases = await this.dbs.db
      .select()
      .from(projectPhases)
      .where(
        and(
          eq(projectPhases.projectId, projectId),
          isNull(projectPhases.deletedAt),
        ),
      );

    // Todo el núcleo EVM en céntimos BigInt: BAC, AC, EV y PV exactos.
    const budgetByPhase = new Map<string, bigint>();
    let bacCents = 0n;
    if (activeBudget) {
      const rows = await this.dbs.db
        .select({
          phaseId: budgetItems.phaseId,
          total: sql<string>`coalesce(sum(${budgetItems.totalAmount}), 0)`,
        })
        .from(budgetItems)
        .where(eq(budgetItems.budgetId, activeBudget.id))
        .groupBy(budgetItems.phaseId);
      for (const row of rows) {
        const amount = toCents(row.total);
        bacCents += amount;
        if (row.phaseId) budgetByPhase.set(row.phaseId, amount);
      }
    } else {
      bacCents =
        project.contractAmount === null ? 0n : toCents(project.contractAmount);
      for (const phase of phases) {
        budgetByPhase.set(phase.id, toCents(phase.budgetAmount ?? 0));
      }
    }

    // AC: facturas de compra no anuladas + partes de personal + partes de maquinaria.
    const { invoiceRows, personalRows, maquinariaRows } =
      await this.loadCostRows(projectId);

    const suma = (rows: { total: string }[]) =>
      sumCents(rows.map((r) => toCents(r.total)));
    const facturasCompra = fromCents(suma(invoiceRows));
    const partesPersonalTotal = fromCents(suma(personalRows));
    const partesMaquinariaTotal = fromCents(suma(maquinariaRows));
    // Almacén y amortización imputados (sin partida), como en el cuadro de márgenes.
    // Coste de avales y EAC manual: del cuadro de márgenes (misma fuente de
    // verdad, que ya excluye los asientos de cierre del ejercicio).
    const [almacenMap, amortizacionMap, cuadro, pendientes] = await Promise.all(
      [
        costeAlmacen(this.dbs.db, [projectId]),
        costeAmortizacion(this.dbs.db, [projectId]),
        this.control.cuadroObraHasta(
          this.dbs.db,
          projectId,
          project.contractAmount,
        ),
        partesPendientesPorObra(this.dbs.db, [projectId]),
      ],
    );
    const almacenTotal = fromCents(almacenMap.get(projectId) ?? 0n);
    const amortizacionTotal = fromCents(amortizacionMap.get(projectId) ?? 0n);
    const avalesTotal = cuadro.costeRealDesglose.avales;
    const ac = fromCents(
      sumCents(
        [
          facturasCompra,
          partesPersonalTotal,
          partesMaquinariaTotal,
          almacenTotal,
          amortizacionTotal,
          avalesTotal,
        ].map((v) => toCents(v)),
      ),
    );

    const actualByPhase = new Map<string, bigint>();
    for (const r of [...invoiceRows, ...personalRows, ...maquinariaRows]) {
      if (!r.phaseId) continue;
      actualByPhase.set(
        r.phaseId,
        (actualByPhase.get(r.phaseId) ?? 0n) + toCents(r.total),
      );
    }

    // EV: última certificación (mayor seq) de la obra.
    const [lastCert] = await this.dbs.db
      .select({ cumulativeAmount: certifications.cumulativeAmount })
      .from(certifications)
      .where(
        and(
          eq(certifications.projectId, projectId),
          isNull(certifications.deletedAt),
        ),
      )
      .orderBy(sql`${certifications.seq} desc`)
      .limit(1);
    const ev = lastCert ? lastCert.cumulativeAmount : '0';

    const plannedInput: FasePlanificadaInput[] = phases
      .filter((p) => p.plannedStartDate && p.plannedEndDate)
      .map((p) => ({
        budgetAmount: fromCents(budgetByPhase.get(p.id) ?? 0n),
        plannedStartDate: p.plannedStartDate!,
        plannedEndDate: p.plannedEndDate!,
      }));
    const plannedByPeriod = buildPlannedByPeriodCents(plannedInput);
    // PV a la fecha: lo planificado hasta el mes en curso (SPI = EV / PV).
    const pv = pvAcumuladoHasta(plannedByPeriod, todayIso().slice(0, 7));

    const result = computeCostControl({
      bac: centsToNumeric(bacCents),
      ac: centsToNumeric(toCents(ac)),
      ev,
      pv,
    });
    const evm = evmConEstimacion({
      bac: result.bac,
      ac: result.ac,
      ev: result.ev,
      eacCalculada: result.eac,
      eacManual:
        cuadro.origenEstimacion === 'manual'
          ? cuadro.costeEstimadoCierre
          : null,
    });

    const sobrecosteInput: SobrecostePartidaInput[] = phases.map((phase) => ({
      phaseId: phase.id,
      code: phase.code,
      name: phase.name,
      budget: fromCents(budgetByPhase.get(phase.id) ?? 0n),
      actual: fromCents(actualByPhase.get(phase.id) ?? 0n),
    }));
    const sobrecostePorPartida = computeSobrecostePorPartida(sobrecosteInput);

    const curvaPlanificadaPartidasSinFechas = phases.filter(
      (p) =>
        (budgetByPhase.get(p.id) ?? 0n) > 0n &&
        (!p.plannedStartDate || !p.plannedEndDate),
    ).length;

    const curvaS = await this.buildCurvaSParaObra(projectId, plannedByPeriod);

    return {
      projectId,
      ...result,
      eac: evm.eac,
      varianceAtCompletion: evm.varianceAtCompletion,
      eacCalculada: evm.eacCalculada,
      origenEac: evm.origenEac,
      eacAjustadaAlReal: evm.eacAjustadaAlReal,
      etc: evm.etc,
      tcpi: evm.tcpi,
      acBreakdown: {
        facturasCompra,
        partesPersonal: partesPersonalTotal,
        partesMaquinaria: partesMaquinariaTotal,
        almacen: almacenTotal,
        amortizacion: amortizacionTotal,
        avales: avalesTotal,
      },
      partesPendientes: pendientes.get(projectId),
      sobrecostePorPartida,
      curvaS,
      curvaPlanificadaPartidasSinFechas,
    };
  }

  /** Coste real agrupado por partida y origen (`phaseId` nulo = sin partida). */
  private async loadCostRows(projectId: string, soloBorrador = false) {
    const invoiceRows = await this.dbs.db
      .select({
        phaseId: invoiceLines.phaseId,
        total: sql<string>`coalesce(sum(${invoiceLines.baseAmount}), 0)`,
      })
      .from(invoiceLines)
      .innerJoin(invoices, eq(invoiceLines.invoiceId, invoices.id))
      .where(
        and(
          eq(invoiceLines.projectId, projectId),
          eq(invoices.kind, 'compra'),
          soloBorrador
            ? eq(invoices.status, 'borrador')
            : ne(invoices.status, 'anulada'),
          isNull(invoices.deletedAt),
        ),
      )
      .groupBy(invoiceLines.phaseId);

    const personalRows = await this.dbs.db
      .select({
        phaseId: partesPersonal.phaseId,
        total: sql<string>`coalesce(sum(${partesPersonal.totalCost}), 0)`,
      })
      .from(partesPersonal)
      .where(
        and(
          eq(partesPersonal.projectId, projectId),
          isNull(partesPersonal.deletedAt),
          partePersonalImputable(),
        ),
      )
      .groupBy(partesPersonal.phaseId);

    const maquinariaRows = await this.dbs.db
      .select({
        phaseId: partesMaquinaria.phaseId,
        total: sql<string>`coalesce(sum(${partesMaquinaria.totalCost}), 0)`,
      })
      .from(partesMaquinaria)
      .where(
        and(
          eq(partesMaquinaria.projectId, projectId),
          isNull(partesMaquinaria.deletedAt),
          parteAprobado(partesMaquinaria),
        ),
      )
      .groupBy(partesMaquinaria.phaseId);

    return { invoiceRows, personalRows, maquinariaRows };
  }

  /**
   * Economía de la obra en tiempo real: margen bruto, desviación por partida
   * (con la fila "Sin partida"), retenciones e IVA. Sin caché: agregados SQL
   * y reglas puras de `@erp/shared`.
   */
  async getEconomics(projectId: string): Promise<ObraEconomicsDto> {
    const porObra = await this.getEconomicsMany([projectId]);
    return porObra.get(projectId)!;
  }

  /**
   * Lo mismo que `getEconomics` para varias obras con un número FIJO de
   * consultas (no una tanda por obra). Solo cambia cómo se cargan los datos:
   * cada obra se compone después con exactamente las mismas fórmulas de
   * `@erp/shared`. Lanza 404 si alguna obra no existe o no es accesible.
   */
  async getEconomicsMany(
    projectIds: string[],
  ): Promise<Map<string, ObraEconomicsDto>> {
    const ids = [...new Set(projectIds)];
    const resultado = new Map<string, ObraEconomicsDto>();
    if (ids.length === 0) return resultado;
    const obras = await this.findProjects(ids);
    // Coste de avales y EAC del cuadro de márgenes: una carga por lotes.
    const [datos, cuadros] = await Promise.all([
      this.cargarDatosEconomia(ids),
      this.control.cuadrosObras(
        this.dbs.db,
        ids.map((id) => ({ id, contrato: obras.get(id)!.contractAmount })),
      ),
    ]);
    for (const id of ids) {
      resultado.set(
        id,
        this.componerEconomia(obras.get(id)!, datos.get(id)!, cuadros.get(id)!),
      );
    }
    return resultado;
  }

  /** Carga por lotes (`inArray` / `GROUP BY project_id`) todo lo que necesita `componerEconomia`. */
  private async cargarDatosEconomia(
    ids: string[],
  ): Promise<Map<string, DatosEconomiaObra>> {
    const db = this.dbs.db;
    const datos = new Map<string, DatosEconomiaObra>();
    for (const id of ids) {
      datos.set(id, {
        phases: [],
        budgetByPhase: null,
        invoiceRows: [],
        personalRows: [],
        maquinariaRows: [],
        borradorRows: [],
        lastCert: undefined,
        lineas: [],
        movimientos: [],
        almacen: 0n,
        amortizacion: 0n,
      });
    }
    const de = (projectId: string | null) => datos.get(projectId ?? '');

    const phases = await db
      .select()
      .from(projectPhases)
      .where(
        and(
          inArray(projectPhases.projectId, ids),
          isNull(projectPhases.deletedAt),
        ),
      );
    for (const ph of phases) de(ph.projectId)?.phases.push(ph);

    // Presupuesto por partida: el del presupuesto activo; sin él, el de cada partida.
    const activos = await db
      .select({ id: budgets.id, projectId: budgets.projectId })
      .from(budgets)
      .where(
        and(
          inArray(budgets.projectId, ids),
          eq(budgets.status, 'activo'),
          isNull(budgets.deletedAt),
        ),
      );
    const presupuestoActivo = new Map<string, string>(); // projectId -> budgetId
    for (const b of activos) {
      if (!presupuestoActivo.has(b.projectId))
        presupuestoActivo.set(b.projectId, b.id);
    }
    const idsPresupuestos = [...presupuestoActivo.values()];
    const totalesPartida =
      idsPresupuestos.length === 0
        ? []
        : await db
            .select({
              budgetId: budgetItems.budgetId,
              phaseId: budgetItems.phaseId,
              total: sql<string>`coalesce(sum(${budgetItems.totalAmount}), 0)`,
            })
            .from(budgetItems)
            .where(inArray(budgetItems.budgetId, idsPresupuestos))
            .groupBy(budgetItems.budgetId, budgetItems.phaseId);
    const proyectoDePresupuesto = new Map(
      [...presupuestoActivo].map(([projectId, budgetId]) => [
        budgetId,
        projectId,
      ]),
    );
    for (const projectId of presupuestoActivo.keys()) {
      de(projectId)!.budgetByPhase = new Map();
    }
    for (const r of totalesPartida) {
      de(proyectoDePresupuesto.get(r.budgetId) ?? null)!.budgetByPhase!.set(
        r.phaseId,
        toCents(r.total),
      );
    }
    for (const d of datos.values()) {
      if (d.budgetByPhase) continue;
      d.budgetByPhase = new Map();
      for (const ph of d.phases) {
        d.budgetByPhase.set(ph.id, toCents(ph.budgetAmount ?? 0));
      }
    }

    // Costes por partida y origen.
    const costes = await this.loadCostRowsMany(ids, false);
    for (const r of costes.invoiceRows) de(r.projectId)?.invoiceRows.push(r);
    for (const r of costes.personalRows) de(r.projectId)?.personalRows.push(r);
    for (const r of costes.maquinariaRows)
      de(r.projectId)?.maquinariaRows.push(r);
    const borrador = await this.loadCostRowsMany(ids, true);
    for (const r of borrador.invoiceRows) de(r.projectId)?.borradorRows.push(r);

    // Almacén y amortización imputados (mismo criterio que el cuadro de márgenes).
    const [almacenMap, amortizacionMap, pendientes] = await Promise.all([
      costeAlmacen(db, ids),
      costeAmortizacion(db, ids),
      partesPendientesPorObra(db, ids),
    ]);
    for (const [projectId, v] of pendientes) {
      de(projectId)!.partesPendientes = v;
    }
    for (const [projectId, v] of almacenMap) de(projectId)!.almacen = v;
    for (const [projectId, v] of amortizacionMap) {
      de(projectId)!.amortizacion = v;
    }

    // EV: última certificación (mayor seq) de cada obra.
    const ultimas = await db
      .selectDistinctOn([certifications.projectId], {
        projectId: certifications.projectId,
        cumulativeAmount: certifications.cumulativeAmount,
      })
      .from(certifications)
      .where(
        and(
          inArray(certifications.projectId, ids),
          isNull(certifications.deletedAt),
        ),
      )
      .orderBy(certifications.projectId, sql`${certifications.seq} desc`);
    for (const c of ultimas) {
      de(c.projectId)!.lastCert = { cumulativeAmount: c.cumulativeAmount };
    }

    // TODAS las líneas de las facturas no anuladas que tocan alguna de las
    // obras. Las de otras obras solo sirven de peso para el prorrateo (cada
    // obra recibe únicamente las facturas que la tocan).
    const lineas = await db
      .select({
        invoiceId: invoiceLines.invoiceId,
        kind: invoices.kind,
        isp: invoices.isp,
        status: invoices.status,
        projectId: invoiceLines.projectId,
        baseAmount: invoiceLines.baseAmount,
        vatPct: invoiceLines.vatPct,
      })
      .from(invoiceLines)
      .innerJoin(invoices, eq(invoiceLines.invoiceId, invoices.id))
      .where(
        and(
          ne(invoices.status, 'anulada'),
          isNull(invoices.deletedAt),
          inArray(
            invoiceLines.invoiceId,
            db
              .select({ id: invoiceLines.invoiceId })
              .from(invoiceLines)
              .where(inArray(invoiceLines.projectId, ids)),
          ),
        ),
      );
    const obrasDeFactura = new Map<string, Set<string>>();
    for (const l of lineas) {
      if (l.projectId && datos.has(l.projectId)) {
        const set = obrasDeFactura.get(l.invoiceId) ?? new Set<string>();
        set.add(l.projectId);
        obrasDeFactura.set(l.invoiceId, set);
      }
    }
    for (const l of lineas) {
      for (const projectId of obrasDeFactura.get(l.invoiceId) ?? []) {
        datos.get(projectId)!.lineas.push(l);
      }
    }

    // Movimientos de retención de esas facturas (en el orden de la consulta).
    if (obrasDeFactura.size > 0) {
      const movimientos = await db
        .select({
          invoiceId: paymentMilestones.invoiceId,
          direction: paymentMilestones.direction,
          amount: paymentMilestones.amount,
          dueDate: paymentMilestones.dueDate,
          status: paymentMilestones.status,
        })
        .from(paymentMilestones)
        .where(
          and(
            inArray(paymentMilestones.invoiceId, [...obrasDeFactura.keys()]),
            eq(paymentMilestones.kind, 'retencion'),
          ),
        );
      for (const m of movimientos) {
        for (const projectId of obrasDeFactura.get(m.invoiceId) ?? []) {
          datos.get(projectId)!.movimientos.push(m);
        }
      }
    }

    return datos;
  }

  /** Igual que `loadCostRows`, pero para varias obras (agrupa también por `project_id`). */
  private async loadCostRowsMany(ids: string[], soloBorrador: boolean) {
    const db = this.dbs.db;
    const invoiceRows = await db
      .select({
        projectId: invoiceLines.projectId,
        phaseId: invoiceLines.phaseId,
        total: sql<string>`coalesce(sum(${invoiceLines.baseAmount}), 0)`,
      })
      .from(invoiceLines)
      .innerJoin(invoices, eq(invoiceLines.invoiceId, invoices.id))
      .where(
        and(
          inArray(invoiceLines.projectId, ids),
          eq(invoices.kind, 'compra'),
          soloBorrador
            ? eq(invoices.status, 'borrador')
            : ne(invoices.status, 'anulada'),
          isNull(invoices.deletedAt),
        ),
      )
      .groupBy(invoiceLines.projectId, invoiceLines.phaseId);
    if (soloBorrador) {
      return {
        invoiceRows,
        personalRows: [] as CosteFila[],
        maquinariaRows: [] as CosteFila[],
      };
    }
    const personalRows = await db
      .select({
        projectId: partesPersonal.projectId,
        phaseId: partesPersonal.phaseId,
        total: sql<string>`coalesce(sum(${partesPersonal.totalCost}), 0)`,
      })
      .from(partesPersonal)
      .where(
        and(
          inArray(partesPersonal.projectId, ids),
          isNull(partesPersonal.deletedAt),
          partePersonalImputable(),
        ),
      )
      .groupBy(partesPersonal.projectId, partesPersonal.phaseId);
    const maquinariaRows = await db
      .select({
        projectId: partesMaquinaria.projectId,
        phaseId: partesMaquinaria.phaseId,
        total: sql<string>`coalesce(sum(${partesMaquinaria.totalCost}), 0)`,
      })
      .from(partesMaquinaria)
      .where(
        and(
          inArray(partesMaquinaria.projectId, ids),
          isNull(partesMaquinaria.deletedAt),
          parteAprobado(partesMaquinaria),
        ),
      )
      .groupBy(partesMaquinaria.projectId, partesMaquinaria.phaseId);
    return { invoiceRows, personalRows, maquinariaRows };
  }

  /** Composición de una obra con sus datos ya cargados: las fórmulas son las de `@erp/shared`. */
  private componerEconomia(
    project: typeof projects.$inferSelect,
    d: DatosEconomiaObra,
    cuadro: CuadroMargenesCalculo,
  ): ObraEconomicsDto {
    const projectId = project.id;
    const phases = d.phases;
    const budgetByPhase = d.budgetByPhase!;
    const { invoiceRows, personalRows, maquinariaRows, borradorRows } = d;
    const lastCert = d.lastCert;
    const lineas = d.lineas;
    const movimientos = d.movimientos;
    type Origen =
      | 'facturasCompra'
      | 'partesPersonal'
      | 'partesMaquinaria'
      | 'almacen'
      | 'amortizacion'
      | 'avales';
    const costes = new Map<string | null, Record<Origen, bigint>>();
    const imputa = (
      rows: { phaseId: string | null; total: string }[],
      origen: Origen,
    ) => {
      for (const r of rows) {
        const fila = costes.get(r.phaseId) ?? {
          facturasCompra: 0n,
          partesPersonal: 0n,
          partesMaquinaria: 0n,
          almacen: 0n,
          amortizacion: 0n,
          avales: 0n,
        };
        fila[origen] += toCents(r.total);
        costes.set(r.phaseId, fila);
      }
    };
    imputa(invoiceRows, 'facturasCompra');
    imputa(personalRows, 'partesPersonal');
    imputa(maquinariaRows, 'partesMaquinaria');
    // Almacén y amortización no tienen partida: van a «Sin partida».
    imputa([{ phaseId: null, total: centsToNumeric(d.almacen) }], 'almacen');
    imputa(
      [{ phaseId: null, total: centsToNumeric(d.amortizacion) }],
      'amortizacion',
    );
    // Avales: sin partida, del cuadro de márgenes (excluye asientos de cierre).
    if (cuadro.costeRealDesglose.avales !== 0) {
      imputa(
        [
          {
            phaseId: null,
            total: centsToNumeric(toCents(cuadro.costeRealDesglose.avales)),
          },
        ],
        'avales',
      );
    }

    const cero = {
      facturasCompra: 0n,
      partesPersonal: 0n,
      partesMaquinaria: 0n,
      almacen: 0n,
      amortizacion: 0n,
      avales: 0n,
    };
    const filaDe = (
      phaseId: string | null,
      key: string | null,
      code: string,
      name: string,
    ): DesviacionPartidaInput => {
      const c = costes.get(key) ?? cero;
      return {
        phaseId,
        code,
        name,
        budget: fromCents(budgetByPhase.get(key) ?? 0n),
        facturasCompra: fromCents(c.facturasCompra),
        partesPersonal: fromCents(c.partesPersonal),
        partesMaquinaria: fromCents(c.partesMaquinaria),
        almacen: fromCents(c.almacen),
        amortizacion: fromCents(c.amortizacion),
        avales: fromCents(c.avales),
      };
    };
    const desviacionRows = phases.map((ph) =>
      filaDe(ph.id, ph.id, ph.code, ph.name),
    );
    // Sin partida (o de una partida ya borrada): todo cae en "Sin partida".
    const idsPartidas = new Set(phases.map((ph) => ph.id));
    for (const key of new Set([...budgetByPhase.keys(), ...costes.keys()])) {
      if (key !== null && idsPartidas.has(key)) continue;
      desviacionRows.push(filaDe(null, key, '', ''));
    }

    const totalOrigen = (o: Origen) =>
      fromCents(sumCents([...costes.values()].map((c) => c[o])));

    // Facturación emitida (aprobada, pagada o rectificada); las rectificativas
    // entran con su signo, así original y rectificativa netean. La base es
    // exacta por línea: no se prorratea.
    const emitidas = lineas.filter((l) =>
      (['aprobada', 'pagada', 'rectificada'] as string[]).includes(l.status),
    );
    const facturadoVenta = sumCents(
      emitidas
        .filter((l) => l.projectId === projectId && l.kind === 'venta')
        .map((l) => toCents(l.baseAmount)),
    );
    const porFactura = new Map<string, FacturaIvaInput>();
    for (const l of emitidas) {
      const f = porFactura.get(l.invoiceId) ?? {
        kind: l.kind,
        isp: l.isp,
        lines: [],
      };
      f.lines.push({
        baseAmount: Number(l.baseAmount),
        vatPct: Number(l.vatPct),
        projectId: l.projectId,
      });
      porFactura.set(l.invoiceId, f);
    }

    // Retenciones: la retención es de cabecera (sobre la base total de la
    // factura). Una factura repartida entre obras aporta a cada una su parte,
    // en proporción a su base (resto mayor; ver prorratearRetencionesDeObra).
    const bases: BaseFacturaObra[] = lineas.map((l) => ({
      invoiceId: l.invoiceId,
      projectId: l.projectId,
      baseAmount: l.baseAmount,
    }));
    const margen = computeMargenBrutoObra({
      certificado: lastCert?.cumulativeAmount ?? 0,
      facturadoVenta: fromCents(facturadoVenta),
      costes: {
        facturasCompra: totalOrigen('facturasCompra'),
        partesPersonal: totalOrigen('partesPersonal'),
        partesMaquinaria: totalOrigen('partesMaquinaria'),
        almacen: totalOrigen('almacen'),
        amortizacion: totalOrigen('amortizacion'),
        avales: totalOrigen('avales'),
      },
      facturasCompraEnBorrador: fromCents(
        sumCents(borradorRows.map((r) => toCents(r.total))),
      ),
    });
    return {
      projectId: project.id,
      generadoEn: new Date().toISOString(),
      margen,
      desviaciones: computeDesviacionPorPartida(desviacionRows),
      retenciones: computeRetencionesObra(
        prorratearRetencionesDeObra(movimientos, bases, projectId),
        todayIso(),
      ),
      iva: computeIvaObra([...porFactura.values()], projectId),
      // El presupuesto activo se trata como coste previsto.
      previsto: computeMargenPrevistoObra({
        contrato: project.contractAmount,
        totalPresupuestado: fromCents(sumCents([...budgetByPhase.values()])),
        margenActualPct: margen.margenSobreCertificadoPct,
      }),
      estimacionCierre: {
        automatica: cuadro.costeEstimadoCierreAutomatico,
        efectiva: cuadro.costeEstimadoCierre,
        origen: cuadro.origenEstimacion,
        ajustadaAlReal: cuadro.estimacionAjustadaAlReal,
        margenProyectado: cuadro.margenProyectado,
        margenProyectadoPct: cuadro.margenProyectadoPct,
      },
      partesPendientes: d.partesPendientes,
    };
  }

  /**
   * Serie mensual: coste real acumulado (facturas de compra + partes)
   * frente a valor ganado acumulado (importe de periodo de cada
   * certificación) y, si hay partidas con cronograma planificado, el Valor
   * Planificado (PV) acumulado — ver `buildPlannedByPeriod` en `@erp/shared`.
   */
  private async buildCurvaSParaObra(
    projectId: string,
    plannedByPeriod: Map<string, bigint>,
  ): Promise<ReturnType<typeof buildCurvaS>> {
    const invoiceRows = await this.dbs.db
      .select({ date: invoices.issueDate, amount: invoiceLines.baseAmount })
      .from(invoiceLines)
      .innerJoin(invoices, eq(invoiceLines.invoiceId, invoices.id))
      .where(
        and(
          eq(invoiceLines.projectId, projectId),
          eq(invoices.kind, 'compra'),
          ne(invoices.status, 'anulada'),
          isNull(invoices.deletedAt),
        ),
      );
    const personalRows = await this.dbs.db
      .select({
        date: partesPersonal.workDate,
        amount: partesPersonal.totalCost,
      })
      .from(partesPersonal)
      .where(
        and(
          eq(partesPersonal.projectId, projectId),
          isNull(partesPersonal.deletedAt),
          partePersonalImputable(),
        ),
      );
    const maquinariaRows = await this.dbs.db
      .select({
        date: partesMaquinaria.workDate,
        amount: partesMaquinaria.totalCost,
      })
      .from(partesMaquinaria)
      .where(
        and(
          eq(partesMaquinaria.projectId, projectId),
          isNull(partesMaquinaria.deletedAt),
          parteAprobado(partesMaquinaria),
        ),
      );
    const certRows = await this.dbs.db
      .select({
        date: certifications.certDate,
        amount: certifications.periodAmount,
      })
      .from(certifications)
      .where(
        and(
          eq(certifications.projectId, projectId),
          isNull(certifications.deletedAt),
        ),
      );

    // Serie mensual en céntimos BigInt (sin acumular coma flotante).
    const actualByPeriod = new Map<string, bigint>();
    const suma = (mapa: Map<string, bigint>, period: string, v: bigint) =>
      mapa.set(period, (mapa.get(period) ?? 0n) + v);
    const [almacenMes, amortizacionMes, avalesMes] = await Promise.all([
      costeAlmacen(this.dbs.db, [projectId], { porMes: true }),
      costeAmortizacion(this.dbs.db, [projectId], { porMes: true }),
      costeAvales(this.dbs.db, [projectId], { porMes: true }),
    ]);
    for (const mapa of [almacenMes, amortizacionMes, avalesMes]) {
      for (const [clave, v] of mapa) {
        suma(actualByPeriod, clave.slice(clave.indexOf('|') + 1), v);
      }
    }
    for (const row of [...invoiceRows, ...personalRows, ...maquinariaRows]) {
      suma(actualByPeriod, row.date.slice(0, 7), toCents(row.amount ?? 0));
    }
    const earnedByPeriod = new Map<string, bigint>();
    for (const row of certRows) {
      suma(earnedByPeriod, row.date.slice(0, 7), toCents(row.amount ?? 0));
    }
    return buildCurvaS(actualByPeriod, earnedByPeriod, plannedByPeriod);
  }

  /** Como `findProject` para varias obras: 404 si alguna no existe o no es accesible. */
  private async findProjects(
    projectIds: string[],
  ): Promise<Map<string, typeof projects.$inferSelect>> {
    const companyId = await this.dbs.getCompanyId();
    const allowed = await this.dbs.getObrasAccesibles();
    if (allowed !== null && projectIds.some((id) => !allowed.includes(id))) {
      throw new NotFoundException({
        code: 'PROJECT_NOT_FOUND',
        message: 'Obra no encontrada',
      });
    }
    const rows = await this.dbs.db
      .select()
      .from(projects)
      .where(
        and(
          inArray(projects.id, projectIds),
          eq(projects.companyId, companyId),
          isNull(projects.deletedAt),
        ),
      );
    const porId = new Map(rows.map((r) => [r.id, r]));
    if (projectIds.some((id) => !porId.has(id))) {
      throw new NotFoundException({
        code: 'PROJECT_NOT_FOUND',
        message: 'Obra no encontrada',
      });
    }
    return porId;
  }

  private async findProject(projectId: string) {
    const companyId = await this.dbs.getCompanyId();
    const allowed = await this.dbs.getObrasAccesibles();
    if (allowed !== null && !allowed.includes(projectId)) {
      throw new NotFoundException({
        code: 'PROJECT_NOT_FOUND',
        message: 'Obra no encontrada',
      });
    }
    const [row] = await this.dbs.db
      .select()
      .from(projects)
      .where(
        and(
          eq(projects.id, projectId),
          eq(projects.companyId, companyId),
          isNull(projects.deletedAt),
        ),
      )
      .limit(1);
    if (!row)
      throw new NotFoundException({
        code: 'PROJECT_NOT_FOUND',
        message: 'Obra no encontrada',
      });
    return row;
  }
}
