import { Injectable, NotFoundException } from '@nestjs/common';
import {
  and,
  eq,
  inArray,
  isNull,
  ne,
  sql,
  type SQLWrapper,
} from 'drizzle-orm';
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
  serieEvm,
  mesDeFechaIso,
  sumCents,
  toCents,
  hoyMadrid,
} from '@erp/shared';
import { DbService } from '../db/db.service';
import { ControlPresupuestarioService } from './control-presupuestario.service';
import {
  costeAlmacen,
  costeDirectoLineaCompra,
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

    const { bacCents, phases, budgetByPhase, plannedByPeriod } = (
      await this.cargarPlan([project])
    ).get(projectId)!;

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

    // PV a la fecha: lo planificado hasta el mes en curso (SPI = EV / PV).
    const pv = pvAcumuladoHasta(plannedByPeriod, hoyMadrid().slice(0, 7));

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

    const { real, ganado } = (
      await this.cargarSeriesMensuales([projectId])
    ).get(projectId)!;
    const curvaS = buildCurvaS(real, ganado, plannedByPeriod);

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
        total: sql<string>`coalesce(sum(${soloBorrador ? invoiceLines.baseAmount : costeDirectoLineaCompra()}), 0)`,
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
        total: sql<string>`coalesce(sum(${soloBorrador ? invoiceLines.baseAmount : costeDirectoLineaCompra()}), 0)`,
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
        hoyMadrid(),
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

  /** EVM de cartera con una carga por sociedad. */
  async evmCartera(ids: string[], corte: string) {
    if (ids.length === 0)
      return new Map<string, ReturnType<typeof serieEvm>['actual']>();
    const obras = [...(await this.findProjects(ids)).values()];
    const mismoMesOPosterior = corte >= mesDeFechaIso(hoyMadrid());
    const plan = await this.cargarPlan(obras);
    const series = await this.cargarSeriesMensuales(ids);
    const cuadros = mismoMesOPosterior
      ? await this.control.cuadrosObras(
          this.dbs.db,
          obras.map((p) => ({ id: p.id, contrato: p.contractAmount })),
        )
      : undefined;
    return new Map(
      ids.map((id) => {
        const { bacCents, plannedByPeriod } = plan.get(id)!;
        const { real, ganado } = series.get(id)!;
        const cuadro = cuadros?.get(id);
        const estimacion =
          cuadro?.origenEstimacion === 'manual'
            ? toCents(cuadro.costeEstimadoCierre)
            : null;
        const curva = buildCurvaS(real, ganado, plannedByPeriod);
        return [id, serieEvm(curva, bacCents, corte, estimacion).actual];
      }),
    );
  }

  private async cargarPlan(obras: (typeof projects.$inferSelect)[]) {
    const db = this.dbs.db;
    const ids = obras.map((p) => p.id);
    const fases = await db
      .select()
      .from(projectPhases)
      .where(
        and(
          inArray(projectPhases.projectId, ids),
          isNull(projectPhases.deletedAt),
        ),
      );
    const activos = await db
      .selectDistinctOn([budgets.projectId], {
        id: budgets.id,
        projectId: budgets.projectId,
      })
      .from(budgets)
      .where(
        and(
          inArray(budgets.projectId, ids),
          eq(budgets.status, 'activo'),
          isNull(budgets.deletedAt),
        ),
      )
      .orderBy(budgets.projectId, budgets.id);
    const obraPorPresupuesto = new Map(activos.map((a) => [a.id, a.projectId]));
    const totales = activos.length
      ? await db
          .select({
            budgetId: budgetItems.budgetId,
            phaseId: budgetItems.phaseId,
            total: sql<string>`sum(${budgetItems.totalAmount})`,
          })
          .from(budgetItems)
          .where(
            inArray(
              budgetItems.budgetId,
              activos.map((a) => a.id),
            ),
          )
          .groupBy(budgetItems.budgetId, budgetItems.phaseId)
      : [];

    const activosPorObra = new Set(obraPorPresupuesto.values());
    const datos = new Map(
      obras.map((p) => [
        p.id,
        {
          bacCents: activosPorObra.has(p.id)
            ? 0n
            : toCents(p.contractAmount ?? 0),
          budgetByPhase: new Map<string, bigint>(),
          phases: [] as (typeof projectPhases.$inferSelect)[],
        },
      ]),
    );
    for (const f of fases) {
      const obra = datos.get(f.projectId)!;
      obra.phases.push(f);
      if (!activosPorObra.has(f.projectId))
        obra.budgetByPhase.set(f.id, toCents(f.budgetAmount ?? 0));
    }
    for (const total of totales) {
      const obra = datos.get(obraPorPresupuesto.get(total.budgetId)!)!;
      const importe = toCents(total.total);
      obra.bacCents += importe;
      if (total.phaseId) obra.budgetByPhase.set(total.phaseId, importe);
    }
    return new Map(
      [...datos].map(([id, obra]) => {
        const plan: FasePlanificadaInput[] = obra.phases
          .filter((f) => f.plannedStartDate && f.plannedEndDate)
          .map((f) => ({
            budgetAmount: fromCents(obra.budgetByPhase.get(f.id) ?? 0n),
            plannedStartDate: f.plannedStartDate!,
            plannedEndDate: f.plannedEndDate!,
          }));
        return [
          id,
          { ...obra, plannedByPeriod: buildPlannedByPeriodCents(plan) },
        ];
      }),
    );
  }

  /** Agrega en PostgreSQL y entrega una fila por obra, origen y mes. */
  private async cargarSeriesMensuales(ids: string[]) {
    const db = this.dbs.db;
    const companyId = this.dbs.getCompanyId();
    const mes = (fecha: SQLWrapper) =>
      sql<string>`to_char(${fecha}, 'YYYY-MM')`;
    const compraMes = mes(invoices.issueDate);
    const personalMes = mes(partesPersonal.workDate);
    const maquinariaMes = mes(partesMaquinaria.workDate);
    const certMes = mes(certifications.certDate);
    const compras = await db
      .select({
        obra: invoiceLines.projectId,
        mes: compraMes,
        importe: sql<string>`sum(${costeDirectoLineaCompra()})`,
      })
      .from(invoiceLines)
      .innerJoin(invoices, eq(invoiceLines.invoiceId, invoices.id))
      .where(
        and(
          inArray(invoiceLines.projectId, ids),
          eq(invoices.companyId, companyId),
          eq(invoices.kind, 'compra'),
          ne(invoices.status, 'anulada'),
          isNull(invoices.deletedAt),
        ),
      )
      .groupBy(invoiceLines.projectId, compraMes);
    const personal = await db
      .select({
        obra: partesPersonal.projectId,
        mes: personalMes,
        importe: sql<string>`sum(${partesPersonal.totalCost})`,
      })
      .from(partesPersonal)
      .where(
        and(
          inArray(partesPersonal.projectId, ids),
          isNull(partesPersonal.deletedAt),
          partePersonalImputable(),
        ),
      )
      .groupBy(partesPersonal.projectId, personalMes);
    const maquinaria = await db
      .select({
        obra: partesMaquinaria.projectId,
        mes: maquinariaMes,
        importe: sql<string>`sum(${partesMaquinaria.totalCost})`,
      })
      .from(partesMaquinaria)
      .where(
        and(
          inArray(partesMaquinaria.projectId, ids),
          isNull(partesMaquinaria.deletedAt),
          parteAprobado(partesMaquinaria),
        ),
      )
      .groupBy(partesMaquinaria.projectId, maquinariaMes);
    const certificados = await db
      .select({
        obra: certifications.projectId,
        mes: certMes,
        importe: sql<string>`sum(${certifications.periodAmount})`,
      })
      .from(certifications)
      .where(
        and(
          inArray(certifications.projectId, ids),
          isNull(certifications.deletedAt),
        ),
      )
      .groupBy(certifications.projectId, certMes);

    const opciones = { porMes: true };
    const almacen = await costeAlmacen(db, ids, opciones);
    const amortizacion = await costeAmortizacion(db, ids, opciones);
    const avales = await costeAvales(db, ids, opciones);
    const series = new Map(
      ids.map((id) => [
        id,
        {
          real: new Map<string, bigint>(),
          ganado: new Map<string, bigint>(),
        },
      ]),
    );
    const suma = (mapa: Map<string, bigint>, periodo: string, valor: bigint) =>
      mapa.set(periodo, (mapa.get(periodo) ?? 0n) + valor);
    for (const origen of [almacen, amortizacion, avales]) {
      for (const [clave, importe] of origen) {
        const [obra, periodo] = clave.split('|');
        suma(series.get(obra)!.real, periodo, importe);
      }
    }
    for (const fila of [...compras, ...personal, ...maquinaria]) {
      if (fila.obra)
        suma(series.get(fila.obra)!.real, fila.mes, toCents(fila.importe));
    }
    for (const fila of certificados)
      suma(series.get(fila.obra)!.ganado, fila.mes, toCents(fila.importe));
    return series;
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
