import { z } from 'zod';
import { fromCents, mulDivRound, repartirCents, toCents } from './dinero';
import { sha256Hex } from './fase28';
import { jsonCanonico } from './json-canonico';

/**
 * Fase 29 — Analítica ejecutiva de obra, Earned Value Management (EVM) y
 * simulación de escenarios what-if.
 *
 * Todo es aritmética pura en céntimos `BigInt`: importes exactos e índices
 * (CPI, SPI, avance) en escala fija ×10 000 (4 decimales, half-up con
 * `mulDivRound`), sin coma flotante. Un divisor cero nunca es un valor: el
 * índice queda `null` y el motivo (`AC_CERO`, `PV_CERO`, `SIN_PLAN`…) se
 * informa aparte para que la UI y los agentes lo distingan de un cero real.
 */

const isoDate = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'Formato de fecha esperado: AAAA-MM-DD');
const periodo = z
  .string()
  .regex(/^\d{4}-(0[1-9]|1[0-2])$/, 'Formato de periodo esperado: AAAA-MM');

export const CODIGOS_ERROR_FASE29 = {
  EVM_PERIODO_INVALIDO: 'EVM_PERIODO_INVALIDO',
  ESCENARIO_NO_ENCONTRADO: 'WHAT_IF_ESCENARIO_NO_ENCONTRADO',
  ESCENARIO_DUPLICADO: 'WHAT_IF_ESCENARIO_DUPLICADO',
  OBRA_NO_ACCESIBLE: 'WHAT_IF_OBRA_NO_ACCESIBLE',
  SIN_CALCULAR: 'WHAT_IF_SIN_CALCULAR',
} as const;

/* ───────────────────────────── periodos ───────────────────────────── */

/** `AAAA-MM` de una fecha ISO. */
export function mesDeFechaIso(fechaIso: string): string {
  return fechaIso.slice(0, 7);
}

/** Suma `n` meses (puede ser negativo) a un periodo `AAAA-MM`. */
export function sumarMesesPeriodo(p: string, n: number): string {
  const total = Number(p.slice(0, 4)) * 12 + Number(p.slice(5, 7)) - 1 + n;
  const anio = Math.floor(total / 12);
  const mes = total - anio * 12 + 1;
  return `${anio}-${String(mes).padStart(2, '0')}`;
}

/**
 * Meses de obra que quedan desde `hoy` hasta el fin previsto (ambos meses
 * incluidos, mínimo 1). Sin fin previsto o ya vencido: `porDefecto` / 1.
 */
export function mesesRestantesObra(
  hoy: string,
  finPrevisto: string | null,
  porDefecto = 6,
): number {
  if (!finPrevisto) return porDefecto;
  if (finPrevisto < hoy) return 1;
  const a = mesDeFechaIso(hoy);
  const b = mesDeFechaIso(finPrevisto);
  const meses =
    (Number(b.slice(0, 4)) - Number(a.slice(0, 4))) * 12 +
    (Number(b.slice(5, 7)) - Number(a.slice(5, 7))) +
    1;
  return Math.max(1, meses);
}

/* ──────────────────────────────── EVM ──────────────────────────────── */

/** Escala fija de los índices EVM: 4 decimales. */
export const ESCALA_INDICE_EVM = 10_000n;

export const MOTIVOS_EVM = [
  'BAC_CERO',
  'SIN_PLAN',
  'PV_CERO',
  'AC_CERO',
  'EV_CERO',
  'EV_SUPERA_BAC',
  'EAC_MANUAL',
  'EAC_MANUAL_AJUSTADA',
] as const;
export type MotivoEvm = (typeof MOTIVOS_EVM)[number];

export type OrigenEacEvm = 'cpi' | 'lineal' | 'manual';
export type SemaforoEjecutivo = 'verde' | 'ambar' | 'rojo';

export interface EntradaEvm {
  /** Budget at Completion (céntimos). */
  bac: bigint;
  /** Planned Value acumulado; `null` sin cronograma. */
  pv: bigint | null;
  /** Earned Value acumulado (producción certificada). */
  ev: bigint;
  /** Actual Cost acumulado (solo partes aprobados, Fase 22). */
  ac: bigint;
  /** EAC manual vigente (nunca por debajo del AC). */
  eacManual?: bigint | null;
}

export interface IndicadoresEvm {
  bac: bigint;
  pv: bigint | null;
  ev: bigint;
  ac: bigint;
  /** CV = EV − AC. */
  cv: bigint;
  /** SV = EV − PV; null sin PV. */
  sv: bigint | null;
  /** CPI = EV / AC en escala ×10 000; null si AC = 0. */
  cpi: bigint | null;
  /** SPI = EV / PV en escala ×10 000; null sin PV o PV = 0. */
  spi: bigint | null;
  /** EAC = BAC / CPI = BAC × AC / EV; null si AC = 0 o EV = 0. */
  eacPorCpi: bigint | null;
  /** EAC = AC + (BAC − EV): lo pendiente cuesta lo presupuestado. */
  eacLineal: bigint;
  /** EAC = AC + (BAC − EV) / (CPI × SPI); null sin CPI o SPI. */
  eacCpiSpi: bigint | null;
  /** EAC efectiva: manual si la hay; si no, por CPI; si no, lineal. */
  eac: bigint;
  origenEac: OrigenEacEvm;
  /** ETC = EAC − AC (nunca negativo). */
  etc: bigint;
  /** VAC = BAC − EAC. */
  vac: bigint;
  /** EV / BAC en escala ×10 000; null si BAC = 0. */
  avanceFisico: bigint | null;
  motivos: MotivoEvm[];
}

/** a / b en escala ×10 000 (half-up); null si b ≤ 0. */
function indice(a: bigint, b: bigint): bigint | null {
  return b > 0n ? mulDivRound(a, ESCALA_INDICE_EVM, b) : null;
}

/**
 * Indicadores EVM de una obra a un corte. Determinista y sin coma flotante.
 * Casos límite explícitos: AC = 0 → CPI y EAC por CPI nulos (EAC lineal);
 * PV nulo o 0 → SPI y SV/EAC CPI·SPI según corresponda; EV = 0 → EAC por
 * CPI nula; EV > BAC (certificado por encima del presupuesto) se marca.
 */
export function calcularIndicadoresEvm(e: EntradaEvm): IndicadoresEvm {
  const { bac, pv, ev, ac } = e;
  const motivos: MotivoEvm[] = [];
  if (bac === 0n) motivos.push('BAC_CERO');
  if (pv === null) motivos.push('SIN_PLAN');
  else if (pv === 0n) motivos.push('PV_CERO');
  if (ac === 0n) motivos.push('AC_CERO');
  if (ev === 0n) motivos.push('EV_CERO');
  if (bac > 0n && ev > bac) motivos.push('EV_SUPERA_BAC');

  const cpi = indice(ev, ac);
  const spi = pv === null ? null : indice(ev, pv);
  const eacLineal = ac + (bac - ev);
  const eacPorCpi = ac > 0n && ev > 0n ? mulDivRound(bac, ac, ev) : null;
  // (BAC − EV) / (CPI × SPI) = (BAC − EV) × AC × PV / EV².
  const eacCpiSpi =
    ac > 0n && ev > 0n && pv !== null && pv > 0n
      ? ac + mulDivRound((bac - ev) * ac, pv, ev * ev)
      : null;

  let eac: bigint;
  let origenEac: OrigenEacEvm;
  if (e.eacManual !== undefined && e.eacManual !== null) {
    motivos.push('EAC_MANUAL');
    if (e.eacManual < ac) motivos.push('EAC_MANUAL_AJUSTADA');
    eac = e.eacManual < ac ? ac : e.eacManual;
    origenEac = 'manual';
  } else if (eacPorCpi !== null) {
    eac = eacPorCpi;
    origenEac = 'cpi';
  } else {
    eac = eacLineal;
    origenEac = 'lineal';
  }

  return {
    bac,
    pv,
    ev,
    ac,
    cv: ev - ac,
    sv: pv === null ? null : ev - pv,
    cpi,
    spi,
    eacPorCpi,
    eacLineal,
    eacCpiSpi,
    eac,
    origenEac,
    etc: eac > ac ? eac - ac : 0n,
    vac: bac - eac,
    avanceFisico: indice(ev, bac),
    motivos,
  };
}

/** Umbrales del semáforo (índices en escala ×10 000; márgenes en puntos básicos). */
export const UMBRALES_EJECUTIVOS = {
  cpiAmbar: 9_500n,
  cpiRojo: 9_000n,
  spiAmbar: 9_500n,
  spiRojo: 9_000n,
  /** Margen proyectado sobre contrato por debajo del 3 % → ámbar. */
  margenAmbarBp: 300n,
  /** Un proveedor por encima del 40 % del coste de facturas → ámbar. */
  concentracionBp: 4_000n,
} as const;

const RANGO_SEMAFORO: Record<SemaforoEjecutivo, number> = {
  verde: 0,
  ambar: 1,
  rojo: 2,
};

function peor(a: SemaforoEjecutivo, b: SemaforoEjecutivo): SemaforoEjecutivo {
  return RANGO_SEMAFORO[b] > RANGO_SEMAFORO[a] ? b : a;
}

/** Semáforo solo con CPI y SPI. */
export function semaforoEvm(i: {
  cpi: bigint | null;
  spi: bigint | null;
}): SemaforoEjecutivo {
  let s: SemaforoEjecutivo = 'verde';
  const u = UMBRALES_EJECUTIVOS;
  if (i.cpi !== null) {
    if (i.cpi < u.cpiRojo) s = peor(s, 'rojo');
    else if (i.cpi < u.cpiAmbar) s = peor(s, 'ambar');
  }
  if (i.spi !== null) {
    if (i.spi < u.spiRojo) s = peor(s, 'rojo');
    else if (i.spi < u.spiAmbar) s = peor(s, 'ambar');
  }
  return s;
}

export interface IndicadoresEvmDto {
  bac: number;
  pv: number | null;
  ev: number;
  ac: number;
  cv: number;
  sv: number | null;
  cpi: number | null;
  spi: number | null;
  eac: number;
  eacPorCpi: number | null;
  eacLineal: number;
  eacCpiSpi: number | null;
  origenEac: OrigenEacEvm;
  etc: number;
  vac: number;
  /** EV / BAC en %, 2 decimales. */
  avanceFisicoPct: number | null;
  motivos: MotivoEvm[];
  semaforo: SemaforoEjecutivo;
}

const euros = (v: bigint | null) => (v === null ? null : fromCents(v));
const indiceNum = (v: bigint | null) =>
  v === null ? null : Number(v) / Number(ESCALA_INDICE_EVM);

export function indicadoresEvmDto(i: IndicadoresEvm): IndicadoresEvmDto {
  return {
    bac: fromCents(i.bac),
    pv: euros(i.pv),
    ev: fromCents(i.ev),
    ac: fromCents(i.ac),
    cv: fromCents(i.cv),
    sv: euros(i.sv),
    cpi: indiceNum(i.cpi),
    spi: indiceNum(i.spi),
    eac: fromCents(i.eac),
    eacPorCpi: euros(i.eacPorCpi),
    eacLineal: fromCents(i.eacLineal),
    eacCpiSpi: euros(i.eacCpiSpi),
    origenEac: i.origenEac,
    etc: fromCents(i.etc),
    vac: fromCents(i.vac),
    avanceFisicoPct:
      i.avanceFisico === null ? null : Number(i.avanceFisico) / 100,
    motivos: i.motivos,
    semaforo: semaforoEvm(i),
  };
}

/** Punto de la curva S ya acumulado (euros), como lo da `GET /projects/:id/cost-control`. */
export interface PuntoCurvaEvm {
  period: string;
  actualCumulative: number;
  earnedCumulative: number;
  plannedCumulative: number | null;
}

export interface PuntoSerieEvm {
  periodo: string;
  /** Incrementos del mes (céntimos); PV null sin cronograma. */
  pvPeriodo: bigint | null;
  evPeriodo: bigint;
  acPeriodo: bigint;
  indicadores: IndicadoresEvm;
}

export interface SerieEvm {
  periodoCorte: string;
  puntos: PuntoSerieEvm[];
  /** Indicadores al corte (con la EAC manual, si la hay). */
  actual: IndicadoresEvm;
}

/**
 * Serie EVM por periodo a partir de la curva S acumulada, hasta el corte
 * (incluido). Los meses futuros de la curva (solo planificados) se ignoran.
 * La EAC manual solo se aplica al corte: los meses anteriores usan la fórmula.
 */
export function serieEvm(
  curva: readonly PuntoCurvaEvm[],
  bac: bigint,
  periodoCorte: string,
  eacManual: bigint | null = null,
): SerieEvm {
  const conPlan = curva.some((p) => p.plannedCumulative !== null);
  const orden = [...curva]
    .filter((p) => p.period <= periodoCorte)
    .sort((a, b) => (a.period < b.period ? -1 : a.period > b.period ? 1 : 0));
  let pvPrev = 0n;
  let evPrev = 0n;
  let acPrev = 0n;
  const puntos: PuntoSerieEvm[] = orden.map((p) => {
    const pv =
      p.plannedCumulative === null ? null : toCents(p.plannedCumulative);
    const ev = toCents(p.earnedCumulative);
    const ac = toCents(p.actualCumulative);
    const punto: PuntoSerieEvm = {
      periodo: p.period,
      pvPeriodo: pv === null ? null : pv - pvPrev,
      evPeriodo: ev - evPrev,
      acPeriodo: ac - acPrev,
      indicadores: calcularIndicadoresEvm({ bac, pv, ev, ac }),
    };
    pvPrev = pv ?? pvPrev;
    evPrev = ev;
    acPrev = ac;
    return punto;
  });
  const ultimo = puntos[puntos.length - 1];
  const base = ultimo?.indicadores;
  const actual = calcularIndicadoresEvm({
    bac,
    pv: base ? base.pv : conPlan ? 0n : null,
    ev: base?.ev ?? 0n,
    ac: base?.ac ?? 0n,
    eacManual,
  });
  return { periodoCorte, puntos, actual };
}

/**
 * EVM de una cartera: suma BAC, EV, AC y las EAC/ETC de cada obra; PV suma
 * solo las obras con cronograma (null si ninguna lo tiene). CPI y SPI se
 * recalculan sobre los totales (no se promedian índices).
 */
export function agregarEvm(lista: readonly IndicadoresEvm[]): IndicadoresEvm {
  let bac = 0n;
  let ev = 0n;
  let ac = 0n;
  let eac = 0n;
  let pv: bigint | null = null;
  for (const i of lista) {
    bac += i.bac;
    ev += i.ev;
    ac += i.ac;
    eac += i.eac;
    if (i.pv !== null) pv = (pv ?? 0n) + i.pv;
  }
  const r = calcularIndicadoresEvm({ bac, pv, ev, ac });
  if (lista.length === 0) return r;
  return {
    ...r,
    eac,
    origenEac: lista.every((i) => i.origenEac === lista[0]!.origenEac)
      ? lista[0]!.origenEac
      : 'lineal',
    etc: eac > ac ? eac - ac : 0n,
    vac: bac - eac,
  };
}

/* ─────────────────────── cuadro ejecutivo: alertas ─────────────────────── */

export const CODIGOS_ALERTA_EJECUTIVA = [
  'CPI_BAJO',
  'SPI_BAJO',
  'MARGEN_PROYECTADO_NEGATIVO',
  'MARGEN_PROYECTADO_BAJO',
  'PRESUPUESTO_EXCEDIDO',
  'PRESUPUESTO_EN_AVISO',
  'CONCENTRACION_PROVEEDOR',
] as const;
export type CodigoAlertaEjecutiva = (typeof CODIGOS_ALERTA_EJECUTIVA)[number];

export interface AlertaEjecutivaDto {
  codigo: CodigoAlertaEjecutiva;
  nivel: Exclude<SemaforoEjecutivo, 'verde'>;
  mensaje: string;
}

export interface EntradaSemaforoObra {
  cpi: bigint | null;
  spi: bigint | null;
  contrato: bigint | null;
  margenProyectado: bigint | null;
  /** Estado del control presupuestario (`ok`, `aviso`, `excedido`, …). */
  controlEstado: string;
  /** Peso del mayor proveedor en el coste de facturas (puntos básicos). */
  concentracionMaxBp: bigint | null;
}

const pctTexto = (v: bigint) => (Number(v) / 100).toFixed(2);

/** Semáforo y alertas accionables de una obra (el peor nivel manda). */
export function evaluarSemaforoObra(e: EntradaSemaforoObra): {
  semaforo: SemaforoEjecutivo;
  alertas: AlertaEjecutivaDto[];
} {
  const u = UMBRALES_EJECUTIVOS;
  const alertas: AlertaEjecutivaDto[] = [];
  if (e.cpi !== null && e.cpi < u.cpiAmbar) {
    alertas.push({
      codigo: 'CPI_BAJO',
      nivel: e.cpi < u.cpiRojo ? 'rojo' : 'ambar',
      mensaje: `CPI ${(Number(e.cpi) / 10_000).toFixed(4)}: cada euro gastado produce menos de lo previsto`,
    });
  }
  if (e.spi !== null && e.spi < u.spiAmbar) {
    alertas.push({
      codigo: 'SPI_BAJO',
      nivel: e.spi < u.spiRojo ? 'rojo' : 'ambar',
      mensaje: `SPI ${(Number(e.spi) / 10_000).toFixed(4)}: la obra va por detrás del plan`,
    });
  }
  if (e.margenProyectado !== null && e.margenProyectado < 0n) {
    alertas.push({
      codigo: 'MARGEN_PROYECTADO_NEGATIVO',
      nivel: 'rojo',
      mensaje: `Margen proyectado negativo: ${fromCents(e.margenProyectado)} €`,
    });
  } else if (
    e.margenProyectado !== null &&
    e.contrato !== null &&
    e.contrato > 0n &&
    mulDivRound(e.margenProyectado, 10_000n, e.contrato) < u.margenAmbarBp
  ) {
    alertas.push({
      codigo: 'MARGEN_PROYECTADO_BAJO',
      nivel: 'ambar',
      mensaje: `Margen proyectado del ${pctTexto(mulDivRound(e.margenProyectado, 10_000n, e.contrato))} % sobre contrato`,
    });
  }
  if (e.controlEstado === 'excedido') {
    alertas.push({
      codigo: 'PRESUPUESTO_EXCEDIDO',
      nivel: 'rojo',
      mensaje: 'El consumo supera el límite del control presupuestario',
    });
  } else if (e.controlEstado === 'aviso') {
    alertas.push({
      codigo: 'PRESUPUESTO_EN_AVISO',
      nivel: 'ambar',
      mensaje: 'El consumo está en el umbral de aviso del presupuesto',
    });
  }
  if (
    e.concentracionMaxBp !== null &&
    e.concentracionMaxBp > u.concentracionBp
  ) {
    alertas.push({
      codigo: 'CONCENTRACION_PROVEEDOR',
      nivel: 'ambar',
      mensaje: `Un proveedor concentra el ${pctTexto(e.concentracionMaxBp)} % del coste de facturas`,
    });
  }
  const semaforo = alertas.reduce<SemaforoEjecutivo>(
    (s, a) => peor(s, a.nivel),
    'verde',
  );
  return { semaforo, alertas };
}

export interface PartidaConcentracion {
  clave: string;
  nombre: string;
  importe: bigint;
}

export interface ConcentracionDto {
  clave: string;
  nombre: string;
  importe: number;
  /** Peso sobre el total en %, 2 decimales; null si el total no es positivo. */
  pesoPct: number | null;
}

/**
 * Concentración de costes: partidas con importe ≠ 0 ordenadas de mayor a
 * menor (desempate por clave) con su peso exacto en puntos básicos.
 */
export function concentracionCostes(
  partidas: readonly PartidaConcentracion[],
  top = 10,
): { total: bigint; maxPesoBp: bigint | null; items: ConcentracionDto[] } {
  const vivas = partidas.filter((p) => p.importe !== 0n);
  const total = vivas.reduce((s, p) => s + p.importe, 0n);
  const orden = [...vivas].sort((a, b) =>
    a.importe === b.importe
      ? a.clave < b.clave
        ? -1
        : a.clave > b.clave
          ? 1
          : 0
      : a.importe > b.importe
        ? -1
        : 1,
  );
  const peso = (v: bigint) =>
    total > 0n ? mulDivRound(v, 10_000n, total) : null;
  const max = orden[0] ? peso(orden[0].importe) : null;
  return {
    total,
    maxPesoBp: max,
    items: orden.slice(0, top).map((p) => {
      const bp = peso(p.importe);
      return {
        clave: p.clave,
        nombre: p.nombre,
        importe: fromCents(p.importe),
        pesoPct: bp === null ? null : Number(bp) / 100,
      };
    }),
  };
}

/* ──────────────────────── simulador what-if ──────────────────────── */

export const FAMILIAS_COSTE_WHAT_IF = [
  'materiales',
  'manoObra',
  'maquinaria',
  'indirectos',
] as const;
export type FamiliaCosteWhatIf = (typeof FAMILIAS_COSTE_WHAT_IF)[number];

export const FAMILIA_COSTE_WHAT_IF_LABELS: Record<FamiliaCosteWhatIf, string> =
  {
    materiales: 'Materiales y subcontratas (directos)',
    manoObra: 'Mano de obra',
    maquinaria: 'Maquinaria',
    indirectos: 'Indirectos (dependen del plazo)',
  };

const dosDecimales = (n: number) =>
  Math.abs(n * 100 - Math.round(n * 100)) < 1e-6;
const pctVariacion = z
  .number()
  .min(-100)
  .max(500)
  .refine(dosDecimales, { message: 'Porcentaje con dos decimales' });
const importeVariacion = z
  .number()
  .min(-1_000_000_000)
  .max(1_000_000_000)
  .refine(dosDecimales, { message: 'Importe en euros con dos decimales' });

export const variacionCosteWhatIfSchema = z
  .object({
    pct: pctVariacion.default(0),
    importe: importeVariacion.default(0),
  })
  .strict();

export const parametrosWhatIfSchema = z
  .object({
    costes: z
      .object({
        materiales: variacionCosteWhatIfSchema.optional(),
        manoObra: variacionCosteWhatIfSchema.optional(),
        maquinaria: variacionCosteWhatIfSchema.optional(),
        indirectos: variacionCosteWhatIfSchema.optional(),
      })
      .strict()
      .default({}),
    /** 100 = certifica lo pendiente de forma lineal en el plazo. */
    ritmoCertificacionPct: z.number().int().min(10).max(300).default(100),
    diasCobro: z.number().int().min(0).max(365).default(60),
    diasPago: z.number().int().min(0).max(365).default(60),
    /** Plazo restante base en meses; null = desde el fin previsto de cada obra. */
    plazoMesesBase: z.number().int().min(1).max(120).nullable().default(null),
    variacionPlazoMeses: z.number().int().min(-60).max(120).default(0),
    /** Coste anual de la financiación de los saldos negativos (%). */
    tipoFinanciacionPct: z
      .number()
      .min(0)
      .max(30)
      .refine(dosDecimales, { message: 'Porcentaje con dos decimales' })
      .default(0),
    saldoInicial: importeVariacion.default(0),
  })
  .strict();
export type ParametrosWhatIfInput = z.input<typeof parametrosWhatIfSchema>;
export type ParametrosWhatIf = z.output<typeof parametrosWhatIfSchema>;

export const escenarioWhatIfCreateSchema = z.object({
  nombre: z.string().trim().min(1).max(120),
  descripcion: z.string().trim().max(500).nullable().optional(),
  projectIds: z
    .array(z.string().uuid())
    .min(1)
    .max(50)
    .refine((v) => new Set(v).size === v.length, {
      message: 'Obras repetidas',
    }),
  parametros: parametrosWhatIfSchema.default({}),
});
export type EscenarioWhatIfCreateInput = z.input<
  typeof escenarioWhatIfCreateSchema
>;

export const escenarioWhatIfUpdateSchema = z
  .object({
    nombre: z.string().trim().min(1).max(120).optional(),
    descripcion: z.string().trim().max(500).nullable().optional(),
    projectIds: z
      .array(z.string().uuid())
      .min(1)
      .max(50)
      .refine((v) => new Set(v).size === v.length, {
        message: 'Obras repetidas',
      })
      .optional(),
    parametros: parametrosWhatIfSchema.optional(),
  })
  .refine((v) => Object.values(v).some((x) => x !== undefined), {
    message: 'Nada que actualizar',
  });
export type EscenarioWhatIfUpdateInput = z.input<
  typeof escenarioWhatIfUpdateSchema
>;

export const ESTADOS_ESCENARIO_WHAT_IF = ['borrador', 'calculado'] as const;
export type EstadoEscenarioWhatIf = (typeof ESTADOS_ESCENARIO_WHAT_IF)[number];

export const escenariosWhatIfQuerySchema = z.object({
  estado: z.enum(ESTADOS_ESCENARIO_WHAT_IF).optional(),
  limite: z.coerce.number().int().min(1).max(200).default(100),
});
export type EscenariosWhatIfQuery = z.input<typeof escenariosWhatIfQuerySchema>;

export const evmObraQuerySchema = z.object({ periodo: periodo.optional() });
export type EvmObraQuery = z.input<typeof evmObraQuerySchema>;

export const cuadroEjecutivoQuerySchema = z.object({
  hasta: isoDate.optional(),
  sociedades: z.enum(['propia', 'todas']).default('propia'),
  q: z.string().trim().max(80).optional(),
  estado: z.string().trim().max(20).optional(),
  soloAlertas: z
    .enum(['true', 'false'])
    .transform((v) => v === 'true')
    .optional(),
});
export type CuadroEjecutivoQuery = z.input<typeof cuadroEjecutivoQuerySchema>;

/** Foto de una obra con la que se calcula el escenario (euros). */
export interface BaseWhatIfObra {
  projectId: string;
  codigo: string;
  nombre: string;
  contrato: number | null;
  presupuestado: number;
  costeReal: number;
  /** EAC efectiva del cuadro de márgenes (manual vigente o automática). */
  costeEstimadoCierre: number;
  costeRealFamilias: Record<FamiliaCosteWhatIf, number>;
  certificado: number;
  cobrado: number;
  mesesRestantes: number;
}

export interface BaseWhatIf {
  /** Mes 1 de la proyección (AAAA-MM). */
  periodoInicial: string;
  obras: BaseWhatIfObra[];
}

export interface ResultadoWhatIfObra {
  projectId: string;
  codigo: string;
  nombre: string;
  sinContrato: boolean;
  plazoBase: number;
  plazoSimulado: number;
  etcBase: number;
  etcSimulado: number;
  etcFamiliasBase: Record<FamiliaCosteWhatIf, number>;
  etcFamiliasSimulado: Record<FamiliaCosteWhatIf, number>;
  eacBase: number;
  eacSimulado: number;
  margenBase: number | null;
  margenSimulado: number | null;
  deltaMargen: number | null;
  pendienteCertificar: number;
  pendienteCobro: number;
}

export interface FlujoMesWhatIf {
  mes: number;
  periodo: string;
  certificado: number;
  cobros: number;
  pagos: number;
  neto: number;
  interes: number;
  saldo: number;
}

export interface ResultadoWhatIf {
  obras: ResultadoWhatIfObra[];
  totales: {
    eacBase: number;
    eacSimulado: number;
    margenBase: number | null;
    margenSimulado: number | null;
    deltaMargen: number | null;
    costeFinanciero: number;
    /** Margen simulado − coste financiero (null sin contratos). */
    margenTrasFinanciacion: number | null;
    /** Mayor saldo negativo de la proyección, en positivo (0 si nunca). */
    necesidadMaximaFinanciacion: number;
    mesesSaldoNegativo: number;
    saldoFinal: number;
  };
  flujos: FlujoMesWhatIf[];
}

const desfaseMeses = (dias: number) => (dias === 0 ? 0 : Math.ceil(dias / 30));

const familiasCero = (): Record<FamiliaCosteWhatIf, bigint> => ({
  materiales: 0n,
  manoObra: 0n,
  maquinaria: 0n,
  indirectos: 0n,
});

const familiasEuros = (
  f: Record<FamiliaCosteWhatIf, bigint>,
): Record<FamiliaCosteWhatIf, number> => ({
  materiales: fromCents(f.materiales),
  manoObra: fromCents(f.manoObra),
  maquinaria: fromCents(f.maquinaria),
  indirectos: fromCents(f.indirectos),
});

/**
 * Simula un escenario sobre la foto `base` sin tocar datos reales.
 *
 * Por obra: ETC base = EAC efectiva − AC (≥ 0), repartido por familias en
 * proporción al coste real (sin coste real, todo a materiales). Cada familia
 * se varía en % y en importe (nunca por debajo de 0); los indirectos además
 * escalan con el plazo (plazo simulado / plazo base). EAC simulada = AC +
 * ETC simulado; margen = contrato − EAC.
 *
 * Caja (cartera, mes 1 = `periodoInicial`): lo pendiente de certificar se
 * certifica al ritmo indicado (100 = lineal en el plazo; el resto en el
 * último mes) y se cobra con el desfase de `diasCobro`; lo certificado y no
 * cobrado se cobra en el primer mes del desfase; el ETC simulado se paga a
 * partes iguales en el plazo con el desfase de `diasPago`. Los saldos
 * negativos devengan `tipoFinanciacionPct` / 12 cada mes y se capitalizan.
 */
export function simularWhatIf(
  base: BaseWhatIf,
  parametros: ParametrosWhatIfInput,
): ResultadoWhatIf {
  const p = parametrosWhatIfSchema.parse(parametros);
  const lagCobro = desfaseMeses(p.diasCobro);
  const lagPago = desfaseMeses(p.diasPago);
  const tipoBp = toCents(p.tipoFinanciacionPct);

  const obras: ResultadoWhatIfObra[] = [];
  const cobrosMes = new Map<number, bigint>();
  const pagosMes = new Map<number, bigint>();
  const certMes = new Map<number, bigint>();
  const suma = (m: Map<number, bigint>, k: number, v: bigint) =>
    m.set(k, (m.get(k) ?? 0n) + v);
  let horizonte = 1;
  let eacBaseTot = 0n;
  let eacSimTot = 0n;
  let margenBaseTot: bigint | null = null;
  let margenSimTot: bigint | null = null;

  for (const o of base.obras) {
    const ac = toCents(o.costeReal);
    const eacBase = toCents(o.costeEstimadoCierre);
    const etcBase = eacBase > ac ? eacBase - ac : 0n;
    const pesos = FAMILIAS_COSTE_WHAT_IF.map((f) =>
      toCents(o.costeRealFamilias[f] ?? 0),
    );
    const sinPesos = pesos.every((w) => w <= 0n);
    const reparto = sinPesos
      ? [etcBase, 0n, 0n, 0n]
      : repartirCents(
          etcBase,
          pesos.map((w) => (w > 0n ? w : 0n)),
        );
    const plazoBase = p.plazoMesesBase ?? Math.max(1, o.mesesRestantes);
    const plazoSim = Math.max(1, plazoBase + p.variacionPlazoMeses);

    const etcFamBase = familiasCero();
    const etcFamSim = familiasCero();
    FAMILIAS_COSTE_WHAT_IF.forEach((f, i) => {
      const b = reparto[i]!;
      etcFamBase[f] = b;
      const v = p.costes[f];
      let s =
        b +
        (v ? mulDivRound(b, toCents(v.pct), 10_000n) : 0n) +
        (v ? toCents(v.importe) : 0n);
      if (s < 0n) s = 0n;
      if (f === 'indirectos' && plazoSim !== plazoBase) {
        s = mulDivRound(s, BigInt(plazoSim), BigInt(plazoBase));
      }
      etcFamSim[f] = s;
    });
    const etcSim =
      etcFamSim.materiales +
      etcFamSim.manoObra +
      etcFamSim.maquinaria +
      etcFamSim.indirectos;
    const eacSim = ac + etcSim;
    const contrato = o.contrato === null ? null : toCents(o.contrato);
    const margenBase = contrato === null ? null : contrato - eacBase;
    const margenSim = contrato === null ? null : contrato - eacSim;
    eacBaseTot += eacBase;
    eacSimTot += eacSim;
    if (margenBase !== null) margenBaseTot = (margenBaseTot ?? 0n) + margenBase;
    if (margenSim !== null) margenSimTot = (margenSimTot ?? 0n) + margenSim;

    // Certificación y cobros.
    const certificado = toCents(o.certificado);
    const cobrado = toCents(o.cobrado);
    const pendienteCert =
      contrato !== null && contrato > certificado ? contrato - certificado : 0n;
    const pendienteCobro = certificado > cobrado ? certificado - cobrado : 0n;
    if (pendienteCobro > 0n)
      suma(cobrosMes, Math.max(1, lagCobro), pendienteCobro);
    const cuota = mulDivRound(
      pendienteCert,
      BigInt(p.ritmoCertificacionPct),
      100n * BigInt(plazoSim),
    );
    let restante = pendienteCert;
    for (let m = 1; m <= plazoSim && restante > 0n; m++) {
      const c = m === plazoSim ? restante : cuota < restante ? cuota : restante;
      restante -= c;
      suma(certMes, m, c);
      suma(cobrosMes, m + lagCobro, c);
    }
    // Pagos del ETC simulado.
    const pagos = repartirCents(
      etcSim,
      Array.from({ length: plazoSim }, () => 1n),
    );
    pagos.forEach((v, i) => suma(pagosMes, i + 1 + lagPago, v));
    horizonte = Math.max(
      horizonte,
      plazoSim + Math.max(lagCobro, lagPago),
      Math.max(1, lagCobro),
    );

    obras.push({
      projectId: o.projectId,
      codigo: o.codigo,
      nombre: o.nombre,
      sinContrato: contrato === null,
      plazoBase,
      plazoSimulado: plazoSim,
      etcBase: fromCents(etcBase),
      etcSimulado: fromCents(etcSim),
      etcFamiliasBase: familiasEuros(etcFamBase),
      etcFamiliasSimulado: familiasEuros(etcFamSim),
      eacBase: fromCents(eacBase),
      eacSimulado: fromCents(eacSim),
      margenBase: euros(margenBase),
      margenSimulado: euros(margenSim),
      deltaMargen:
        margenBase === null || margenSim === null
          ? null
          : fromCents(margenSim - margenBase),
      pendienteCertificar: fromCents(pendienteCert),
      pendienteCobro: fromCents(pendienteCobro),
    });
  }

  // Tesorería de la cartera con coste financiero.
  let saldo = toCents(p.saldoInicial);
  let costeFinanciero = 0n;
  let minimo = saldo < 0n ? saldo : 0n;
  let mesesNegativos = 0;
  const flujos: FlujoMesWhatIf[] = [];
  for (let m = 1; m <= horizonte; m++) {
    const cobros = cobrosMes.get(m) ?? 0n;
    const pagos = pagosMes.get(m) ?? 0n;
    const neto = cobros - pagos;
    saldo += neto;
    const interes =
      saldo < 0n && tipoBp > 0n ? mulDivRound(-saldo, tipoBp, 120_000n) : 0n;
    saldo -= interes;
    costeFinanciero += interes;
    if (saldo < 0n) mesesNegativos++;
    if (saldo < minimo) minimo = saldo;
    flujos.push({
      mes: m,
      periodo: sumarMesesPeriodo(base.periodoInicial, m - 1),
      certificado: fromCents(certMes.get(m) ?? 0n),
      cobros: fromCents(cobros),
      pagos: fromCents(pagos),
      neto: fromCents(neto),
      interes: fromCents(interes),
      saldo: fromCents(saldo),
    });
  }

  return {
    obras,
    totales: {
      eacBase: fromCents(eacBaseTot),
      eacSimulado: fromCents(eacSimTot),
      margenBase: euros(margenBaseTot),
      margenSimulado: euros(margenSimTot),
      deltaMargen:
        margenBaseTot === null || margenSimTot === null
          ? null
          : fromCents(margenSimTot - margenBaseTot),
      costeFinanciero: fromCents(costeFinanciero),
      margenTrasFinanciacion:
        margenSimTot === null
          ? null
          : fromCents(margenSimTot - costeFinanciero),
      necesidadMaximaFinanciacion: fromCents(-minimo),
      mesesSaldoNegativo: mesesNegativos,
      saldoFinal: fromCents(saldo),
    },
    flujos,
  };
}

/** Huella SHA-256 (hex) de la foto y los parámetros: identifica el cálculo. */
export function huellaWhatIf(
  base: BaseWhatIf,
  parametros: ParametrosWhatIfInput,
): string {
  return sha256Hex(
    jsonCanonico({
      base,
      parametros: parametrosWhatIfSchema.parse(parametros),
    }),
  );
}

/* ─────────────────────────────── DTO ─────────────────────────────── */

export interface PuntoEvmDto {
  periodo: string;
  pvPeriodo: number | null;
  evPeriodo: number;
  acPeriodo: number;
  indicadores: IndicadoresEvmDto;
}

export interface EvmObraDto {
  projectId: string;
  codigo: string;
  nombre: string;
  periodoCorte: string;
  actual: IndicadoresEvmDto;
  serie: PuntoEvmDto[];
}

export function evmObraDto(
  obra: { projectId: string; codigo: string; nombre: string },
  s: SerieEvm,
): EvmObraDto {
  return {
    ...obra,
    periodoCorte: s.periodoCorte,
    actual: indicadoresEvmDto(s.actual),
    serie: s.puntos.map((p) => ({
      periodo: p.periodo,
      pvPeriodo: euros(p.pvPeriodo),
      evPeriodo: fromCents(p.evPeriodo),
      acPeriodo: fromCents(p.acPeriodo),
      indicadores: indicadoresEvmDto(p.indicadores),
    })),
  };
}

export interface FilaEjecutivaObraDto {
  projectId: string;
  codigo: string;
  nombre: string;
  estadoObra: string;
  contrato: number | null;
  presupuestado: number;
  costeReal: number;
  certificado: number;
  cobrado: number;
  margenReal: number;
  margenRealPct: number | null;
  margenProyectado: number | null;
  margenProyectadoPct: number | null;
  desviacion: number;
  desviacionPct: number | null;
  controlEstado: string;
  evm: IndicadoresEvmDto;
  semaforo: SemaforoEjecutivo;
  alertas: AlertaEjecutivaDto[];
}

export interface TotalesEjecutivosDto {
  contrato: number | null;
  presupuestado: number;
  costeReal: number;
  certificado: number;
  cobrado: number;
  margenReal: number;
  margenProyectado: number | null;
  evm: IndicadoresEvmDto;
}

export interface CuadroEjecutivoSociedadDto {
  companyId: string;
  nombre: string;
  moneda: string;
  propia: boolean;
  obras: FilaEjecutivaObraDto[];
  totales: TotalesEjecutivosDto;
  concentraciones: {
    proveedores: ConcentracionDto[];
    familias: ConcentracionDto[];
  };
  semaforos: Record<SemaforoEjecutivo, number>;
}

export interface CuadroEjecutivoDto {
  generadoEn: string;
  hasta: string | null;
  periodoCorte: string;
  sociedades: CuadroEjecutivoSociedadDto[];
  /** Suma del grupo; null si las sociedades tienen monedas distintas. */
  totalGrupo: (TotalesEjecutivosDto & { moneda: string }) | null;
  avisos: string[];
}

export interface EscenarioWhatIfDto {
  id: string;
  nombre: string;
  descripcion: string | null;
  alcance: 'obra' | 'cartera';
  projectIds: string[];
  parametros: ParametrosWhatIf;
  estado: EstadoEscenarioWhatIf;
  base: BaseWhatIf | null;
  resultado: ResultadoWhatIf | null;
  huella: string | null;
  calculadoAt: string | null;
  createdAt: string;
  updatedAt: string;
  version: number;
}

export interface VerificacionWhatIfDto {
  id: string;
  reproducible: boolean;
  huellaGuardada: string;
  huellaRecalculada: string;
  resultadoCoincide: boolean;
}
