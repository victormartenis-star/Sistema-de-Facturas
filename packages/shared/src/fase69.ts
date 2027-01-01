/**
 * Fase 69. Plan financiero integrado a 12–36 meses: PyG, balance y tesorería
 * enlazados mes a mes, escenarios, presupuesto aprobado, rolling forecast,
 * decisiones simulables y pruebas de tensión.
 *
 * Reglas puras: importes en céntimos `BigInt` (sin IVA), porcentajes en
 * puntos básicos enteros (1 pb = 0,01 %), plazos en días. Ni base de datos
 * ni reloj: los meses entran como parámetro «AAAA-MM».
 *
 * El balance cuadra por construcción: la caja de cada mes sale de la caja
 * anterior más el flujo del mes, y el flujo se obtiene de los mismos
 * movimientos que mueven la PyG y el resto del balance.
 */
import { z } from 'zod';
import type { Transiciones } from './maquina-estados';
import { addMonths, esCuentaDeResultados } from './calculo';
import { masaPgc, type CuentaClasificable } from './clasificacion-balance';
import { mulDivRound } from './dinero';

const UNO_PB = 10_000n;

export const ESCENARIOS_PLAN = ['base', 'pesimista', 'optimista'] as const;
export type EscenarioPlan = (typeof ESCENARIOS_PLAN)[number];
export const TIPOS_PLAN_FINANCIERO = ['presupuesto', 'forecast'] as const;
export type TipoPlanFinanciero = (typeof TIPOS_PLAN_FINANCIERO)[number];
/** borrador → aprobado → sustituido (al aprobar otro del mismo ejercicio). */
export const ESTADOS_PLAN = ['borrador', 'aprobado', 'sustituido'] as const;
export type EstadoPlan = (typeof ESTADOS_PLAN)[number];
export const PLAN_FINANCIERO_TRANSITIONS: Transiciones<EstadoPlan> = {
  borrador: ['aprobado'],
  aprobado: ['sustituido'],
  sustituido: [],
};
export const TIPOS_EJECUCION_PLAN = ['calculo', 'rolling'] as const;
export type TipoEjecucionPlan = (typeof TIPOS_EJECUCION_PLAN)[number];

export const PARAMETROS_PLAN = {
  mesesMin: 12,
  mesesMax: 36,
  /** Impuesto sobre sociedades general. */
  tipoImpuestoPb: 2_500,
  /** El impuesto del ejercicio anterior se paga en julio (modelo 200). */
  mesPagoImpuesto: 7,
  vidaInversionesMeses: 60,
  maxDecisiones: 10,
} as const;

export const CODIGOS_ERROR_FASE69 = {
  PLAN_NO_ENCONTRADO: 'FINANCIAL_PLAN_NOT_FOUND',
  PLAN_NO_BORRADOR: 'FINANCIAL_PLAN_NOT_DRAFT',
  PLAN_CODIGO_DUPLICADO: 'FINANCIAL_PLAN_CODE_TAKEN',
  PLAN_NO_APROBABLE: 'FINANCIAL_PLAN_NOT_APPROVABLE',
  PLAN_DESCUADRADO: 'FINANCIAL_PLAN_UNBALANCED',
  PLAN_SIN_CALCULO: 'FINANCIAL_PLAN_NOT_CALCULATED',
  PLAN_ESCENARIO_BASE: 'FINANCIAL_PLAN_SCENARIO_NEEDS_BASE',
  PLAN_ESCENARIO_EXISTE: 'FINANCIAL_PLAN_SCENARIO_EXISTS',
  PLAN_SIN_CIERRE: 'FINANCIAL_PLAN_NO_CLOSED_MONTH',
  PLAN_MES_ABIERTO: 'FINANCIAL_PLAN_MONTH_NOT_CLOSED',
  PLAN_CIERRE_FUERA: 'FINANCIAL_PLAN_CLOSE_OUT_OF_RANGE',
  APERTURA_DESCUADRADA: 'FINANCIAL_PLAN_OPENING_UNBALANCED',
} as const;

/* ───────────────────────────── tipos ───────────────────────────── */

/** Balance de partida (o real a un cierre), agregado en masas. */
export interface BalanceApertura {
  caja: bigint;
  clientes: bigint;
  inmovilizado: bigint;
  otrosActivos: bigint;
  proveedores: bigint;
  deuda: bigint;
  impuestoPendiente: bigint;
  otrosPasivos: bigint;
  patrimonioNeto: bigint;
}
export const MASAS_BALANCE = [
  'caja',
  'clientes',
  'inmovilizado',
  'otrosActivos',
  'proveedores',
  'deuda',
  'impuestoPendiente',
  'otrosPasivos',
  'patrimonioNeto',
] as const satisfies readonly (keyof BalanceApertura)[];

/** Palancas del plan. Los vectores tienen un importe por mes del horizonte. */
export interface Palancas {
  /** Ventas de la cartera y del embudo (sin IVA); su coste va por `costeVentasPb`. */
  ventas: readonly bigint[];
  /** Ventas añadidas con su propio coste (p. ej. una licitación grande). */
  ventasExtra: readonly bigint[];
  costeVentasExtra: readonly bigint[];
  /** Compras y subcontratas sobre las ventas de base. */
  costeVentasPb: number;
  personalMensual: bigint;
  personalExtra: readonly bigint[];
  estructuraMensual: bigint;
  /** Dotación del inmovilizado existente, hasta agotarlo. */
  amortizacionMensual: bigint;
  pmcDias: number;
  pmpDias: number;
  /** Tipo anual sobre la deuda viva al empezar el mes. */
  tipoInteresPb: number;
  amortizacionDeudaMensual: bigint;
  tipoImpuestoPb: number;
  vidaInversionesMeses: number;
  inversiones: readonly bigint[];
  dividendos: readonly bigint[];
  nuevaDeuda: readonly bigint[];
  /** Cobros perdidos: gasto por deterioro y menos caja. */
  perdidasCredito: readonly bigint[];
}
export const VECTORES_PALANCAS = [
  'ventas',
  'ventasExtra',
  'costeVentasExtra',
  'personalExtra',
  'inversiones',
  'dividendos',
  'nuevaDeuda',
  'perdidasCredito',
] as const satisfies readonly (keyof Palancas)[];

export interface EntradaPlan {
  /** Primer mes proyectado. */
  inicio: string;
  apertura: BalanceApertura;
  palancas: Palancas;
  /**
   * Año ya empezado (reestimaciones): BAI acumulado y el impuesto devengado
   * del año que sigue pendiente. Si el plan empieza en enero no se usa.
   */
  arrastre?: { baiAnio: bigint; impuestoAnio: bigint };
  /** Cuotas ya programadas de inversiones anteriores, por mes del horizonte. */
  amortizacionPrevia?: readonly bigint[];
}

export interface Pyg {
  ventas: bigint;
  costeVentas: bigint;
  margenBruto: bigint;
  personal: bigint;
  estructura: bigint;
  deterioro: bigint;
  ebitda: bigint;
  amortizacion: bigint;
  ebit: bigint;
  gastosFinancieros: bigint;
  bai: bigint;
  impuesto: bigint;
  resultado: bigint;
}
export interface BalanceMes extends BalanceApertura {
  totalActivo: bigint;
  totalPasivoPn: bigint;
  /** Siempre 0: se comprueba en cada mes. */
  descuadre: bigint;
}
export interface Tesoreria {
  cobros: bigint;
  pagosProveedores: bigint;
  pagosPersonal: bigint;
  pagoImpuesto: bigint;
  intereses: bigint;
  inversiones: bigint;
  financiacionNeta: bigint;
  dividendos: bigint;
  flujoNeto: bigint;
  cajaFinal: bigint;
}
export interface MesProyectado {
  periodo: string;
  pyg: Pyg;
  balance: BalanceMes;
  tesoreria: Tesoreria;
}
export interface ResumenProyeccion {
  meses: number;
  ventas: bigint;
  ebitda: bigint;
  resultado: bigint;
  cajaFinal: bigint;
  cajaMinima: { periodo: string; caja: bigint };
  /** Mayor descuadre en valor absoluto: 0 si todo cuadra. */
  descuadreMaximo: bigint;
}
export interface Proyeccion {
  meses: MesProyectado[];
  resumen: ResumenProyeccion;
}

/* ─────────────────────────── utilidades ─────────────────────────── */

const PERIODO = /^\d{4}-(0[1-9]|1[0-2])$/;
export const esPeriodo = (p: string) => PERIODO.test(p);
export const periodoMas = (p: string, n: number) =>
  addMonths(`${p}-01`, n).slice(0, 7);
/** Meses de `a` a `b` (b − a); negativo si `b` es anterior. */
export function distanciaMeses(a: string, b: string): number {
  const n = (p: string) => Number(p.slice(0, 4)) * 12 + Number(p.slice(5, 7));
  return n(b) - n(a);
}
export const periodosPlan = (inicio: string, meses: number) =>
  Array.from({ length: meses }, (_, i) => periodoMas(inicio, i));

export const ceros = (meses: number): bigint[] =>
  Array.from({ length: meses }, () => 0n);
const abs = (v: bigint) => (v < 0n ? -v : v);
const max0 = (v: bigint) => (v > 0n ? v : 0n);

export function activosApertura(b: BalanceApertura) {
  return b.caja + b.clientes + b.inmovilizado + b.otrosActivos;
}
export function pasivosPnApertura(b: BalanceApertura) {
  return (
    b.proveedores +
    b.deuda +
    b.impuestoPendiente +
    b.otrosPasivos +
    b.patrimonioNeto
  );
}
export const descuadreApertura = (b: BalanceApertura) =>
  activosApertura(b) - pasivosPnApertura(b);

function entero(v: number, min: number, max: number, nombre: string) {
  if (!Number.isInteger(v) || v < min || v > max)
    throw new RangeError(`${nombre} fuera de rango (${min}–${max})`);
}

/** Comprueba la entrada; lanza RangeError con el primer problema. */
export function validarEntrada(e: EntradaPlan) {
  if (!esPeriodo(e.inicio)) throw new RangeError('Mes de inicio AAAA-MM');
  const n = e.palancas.ventas.length;
  entero(n, 1, 60, 'Horizonte');
  for (const k of VECTORES_PALANCAS) {
    if (e.palancas[k].length !== n)
      throw new RangeError(`El vector ${k} no tiene ${n} meses`);
  }
  for (const k of [
    'ventas',
    'ventasExtra',
    'personalExtra',
    'inversiones',
    'dividendos',
    'nuevaDeuda',
    'perdidasCredito',
  ] as const)
    if (e.palancas[k].some((v) => v < 0n))
      throw new RangeError(`El vector ${k} no admite negativos`);
  const p = e.palancas;
  entero(p.costeVentasPb, 0, 20_000, 'Coste de ventas');
  entero(p.pmcDias, 0, 365, 'PMC');
  entero(p.pmpDias, 0, 365, 'PMP');
  entero(p.tipoInteresPb, 0, 5_000, 'Tipo de interés');
  entero(p.tipoImpuestoPb, 0, 5_000, 'Tipo del impuesto');
  entero(p.vidaInversionesMeses, 1, 600, 'Vida de las inversiones');
  for (const k of [
    'personalMensual',
    'estructuraMensual',
    'amortizacionMensual',
    'amortizacionDeudaMensual',
  ] as const)
    if (p[k] < 0n) throw new RangeError(`${k} no admite negativos`);
  if (
    e.amortizacionPrevia &&
    (e.amortizacionPrevia.length !== n ||
      e.amortizacionPrevia.some((v) => v < 0n))
  )
    throw new RangeError('Amortización previa: un importe no negativo por mes');
  if (e.arrastre && e.arrastre.impuestoAnio < 0n)
    throw new RangeError('El impuesto del año no puede ser negativo');
  if (descuadreApertura(e.apertura) !== 0n)
    throw new RangeError('El balance de apertura no cuadra');
}

/* ─────────────────────────── el motor ─────────────────────────── */

/**
 * Proyección enlazada de los tres estados. Convenciones:
 * - Clientes al cierre = ventas del mes × PMC / 30; proveedores = (coste de
 *   ventas + estructura) × PMP / 30. El personal se paga en el mes.
 * - Intereses del mes sobre la deuda viva al empezar el mes.
 * - Impuesto: se devenga sobre el BAI acumulado del año natural (nunca por
 *   debajo de cero) y lo del año anterior se paga en julio. Sin pagos
 *   fraccionados (202) en esta versión.
 * - Inversiones: se amortizan linealmente desde el mes siguiente.
 */
export function proyectar(e: EntradaPlan): Proyeccion {
  validarEntrada(e);
  const p = e.palancas;
  const n = p.ventas.length;
  const a = e.apertura;
  let caja = a.caja;
  let clientes = a.clientes;
  let proveedores = a.proveedores;
  let deuda = a.deuda;
  let inmovilizado = a.inmovilizado;
  let inmBaseRestante = max0(a.inmovilizado);
  let pn = a.patrimonioNeto;
  const arr =
    e.arrastre && Number(e.inicio.slice(5, 7)) !== 1 ? e.arrastre : null;
  let pendienteAnio = arr?.impuestoAnio ?? 0n;
  let pendienteAnterior = a.impuestoPendiente - pendienteAnio;
  let baiAnio = arr?.baiAnio ?? 0n;
  let devengadoAnio = arr?.impuestoAnio ?? 0n;
  const vida = BigInt(p.vidaInversionesMeses);
  const meses: MesProyectado[] = [];

  for (let t = 0; t < n; t++) {
    const periodo = periodoMas(e.inicio, t);
    const mes = Number(periodo.slice(5, 7));
    if (mes === 1 && t > 0) {
      pendienteAnterior += pendienteAnio;
      pendienteAnio = 0n;
      baiAnio = 0n;
      devengadoAnio = 0n;
    }
    // PyG
    const ventas = p.ventas[t]! + p.ventasExtra[t]!;
    const costeVentas =
      mulDivRound(p.ventas[t]!, BigInt(p.costeVentasPb), UNO_PB) +
      p.costeVentasExtra[t]!;
    const personal = p.personalMensual + p.personalExtra[t]!;
    const estructura = p.estructuraMensual;
    const deterioro = p.perdidasCredito[t]!;
    const amortBase =
      p.amortizacionMensual < inmBaseRestante
        ? p.amortizacionMensual
        : inmBaseRestante;
    inmBaseRestante -= amortBase;
    let amortNueva = 0n;
    for (let s = 0; s < t; s++) {
      const k = BigInt(t - s);
      const imp = p.inversiones[s]!;
      if (imp === 0n || k > vida) continue;
      amortNueva += mulDivRound(imp, k, vida) - mulDivRound(imp, k - 1n, vida);
    }
    const amortizacion =
      amortBase + amortNueva + (e.amortizacionPrevia?.[t] ?? 0n);
    const intereses = mulDivRound(
      max0(deuda),
      BigInt(p.tipoInteresPb),
      12n * UNO_PB,
    );
    const margenBruto = ventas - costeVentas;
    const ebitda = margenBruto - personal - estructura - deterioro;
    const ebit = ebitda - amortizacion;
    const bai = ebit - intereses;
    baiAnio += bai;
    const devengo = max0(
      mulDivRound(baiAnio, BigInt(p.tipoImpuestoPb), UNO_PB),
    );
    const impuesto = devengo - devengadoAnio;
    devengadoAnio = devengo;
    const resultado = bai - impuesto;

    // Balance y tesorería
    const clientesFin = mulDivRound(ventas, BigInt(p.pmcDias), 30n);
    const proveedoresFin = mulDivRound(
      costeVentas + estructura,
      BigInt(p.pmpDias),
      30n,
    );
    const cobros = ventas - (clientesFin - clientes) - deterioro;
    const pagosProveedores =
      costeVentas + estructura - (proveedoresFin - proveedores);
    pendienteAnio += impuesto;
    let pagoImpuesto = 0n;
    if (mes === PARAMETROS_PLAN.mesPagoImpuesto) {
      pagoImpuesto = pendienteAnterior;
      pendienteAnterior = 0n;
    }
    const amortDeuda =
      deuda <= 0n
        ? 0n
        : p.amortizacionDeudaMensual < deuda
          ? p.amortizacionDeudaMensual
          : deuda;
    const financiacionNeta = p.nuevaDeuda[t]! - amortDeuda;
    const flujoNeto =
      cobros -
      pagosProveedores -
      personal -
      pagoImpuesto -
      intereses -
      p.inversiones[t]! +
      financiacionNeta -
      p.dividendos[t]!;
    caja += flujoNeto;
    clientes = clientesFin;
    proveedores = proveedoresFin;
    deuda += financiacionNeta;
    inmovilizado += p.inversiones[t]! - amortizacion;
    pn += resultado - p.dividendos[t]!;
    const impuestoPendiente = pendienteAnterior + pendienteAnio;

    const balance: BalanceApertura = {
      caja,
      clientes,
      inmovilizado,
      otrosActivos: a.otrosActivos,
      proveedores,
      deuda,
      impuestoPendiente,
      otrosPasivos: a.otrosPasivos,
      patrimonioNeto: pn,
    };
    const totalActivo = activosApertura(balance);
    const totalPasivoPn = pasivosPnApertura(balance);
    meses.push({
      periodo,
      pyg: {
        ventas,
        costeVentas,
        margenBruto,
        personal,
        estructura,
        deterioro,
        ebitda,
        amortizacion,
        ebit,
        gastosFinancieros: intereses,
        bai,
        impuesto,
        resultado,
      },
      balance: {
        ...balance,
        totalActivo,
        totalPasivoPn,
        descuadre: totalActivo - totalPasivoPn,
      },
      tesoreria: {
        cobros,
        pagosProveedores,
        pagosPersonal: personal,
        pagoImpuesto,
        intereses,
        inversiones: p.inversiones[t]!,
        financiacionNeta,
        dividendos: p.dividendos[t]!,
        flujoNeto,
        cajaFinal: caja,
      },
    });
  }
  return { meses, resumen: resumir(meses) };
}

export function resumir(meses: readonly MesProyectado[]): ResumenProyeccion {
  let ventas = 0n;
  let ebitda = 0n;
  let resultado = 0n;
  let descuadreMaximo = 0n;
  let minima = { periodo: meses[0]!.periodo, caja: meses[0]!.balance.caja };
  for (const m of meses) {
    ventas += m.pyg.ventas;
    ebitda += m.pyg.ebitda;
    resultado += m.pyg.resultado;
    if (abs(m.balance.descuadre) > descuadreMaximo)
      descuadreMaximo = abs(m.balance.descuadre);
    if (m.balance.caja < minima.caja)
      minima = { periodo: m.periodo, caja: m.balance.caja };
  }
  return {
    meses: meses.length,
    ventas,
    ebitda,
    resultado,
    cajaFinal: meses[meses.length - 1]!.balance.caja,
    cajaMinima: minima,
    descuadreMaximo,
  };
}

export const proyectarPyg = (e: EntradaPlan) =>
  proyectar(e).meses.map((m) => ({ periodo: m.periodo, ...m.pyg }));
export const proyectarBalance = (e: EntradaPlan) =>
  proyectar(e).meses.map((m) => ({ periodo: m.periodo, ...m.balance }));
export const proyectarTesoreria = (e: EntradaPlan) =>
  proyectar(e).meses.map((m) => ({ periodo: m.periodo, ...m.tesoreria }));

/* ─────────────────────────── escenarios ─────────────────────────── */

/** Variaciones de un escenario sobre la base (pb y días con signo). */
export interface AjustesEscenario {
  ventasPb: number;
  costeVentasPb: number;
  pmcDias: number;
  pmpDias: number;
  plantillaPb: number;
  tipoInteresPb: number;
}
export const AJUSTES_NEUTROS: AjustesEscenario = {
  ventasPb: 0,
  costeVentasPb: 0,
  pmcDias: 0,
  pmpDias: 0,
  plantillaPb: 0,
  tipoInteresPb: 0,
};
export const AJUSTES_POR_DEFECTO: Record<
  Exclude<EscenarioPlan, 'base'>,
  AjustesEscenario
> = {
  pesimista: {
    ventasPb: -1_500,
    costeVentasPb: 200,
    pmcDias: 15,
    pmpDias: 0,
    plantillaPb: 0,
    tipoInteresPb: 100,
  },
  optimista: {
    ventasPb: 1_000,
    costeVentasPb: -100,
    pmcDias: -5,
    pmpDias: 0,
    plantillaPb: 0,
    tipoInteresPb: 0,
  },
};

const recorte = (v: number, min: number, max: number) =>
  Math.min(max, Math.max(min, v));
const escalar = (v: bigint, pb: number) =>
  mulDivRound(v, BigInt(10_000 + pb), UNO_PB);

/**
 * Aplica un escenario: las ventas de base y el personal se escalan; coste,
 * plazos y tipo se desplazan (sin salir de sus rangos). Las ventas extra
 * (decisiones) no se escalan.
 */
export function aplicarEscenarioPlan(
  p: Palancas,
  a: AjustesEscenario,
): Palancas {
  if (a.ventasPb < -10_000 || a.plantillaPb < -10_000)
    throw new RangeError('Una caída no puede pasar del 100 %');
  return {
    ...p,
    ventas: p.ventas.map((v) => escalar(v, a.ventasPb)),
    costeVentasPb: recorte(p.costeVentasPb + a.costeVentasPb, 0, 20_000),
    pmcDias: recorte(p.pmcDias + a.pmcDias, 0, 365),
    pmpDias: recorte(p.pmpDias + a.pmpDias, 0, 365),
    personalMensual: escalar(p.personalMensual, a.plantillaPb),
    personalExtra: p.personalExtra.map((v) => escalar(v, a.plantillaPb)),
    tipoInteresPb: recorte(p.tipoInteresPb + a.tipoInteresPb, 0, 5_000),
  };
}

/* ─────────────────────── caja, dividendo y tensión ─────────────────────── */

/** Meses que la caja aguanta por encima del mínimo; `rotura` es el primero que no. */
export function mesesDeCaja(
  proy: Proyeccion,
  cajaMinima = 0n,
): { meses: number; rotura: string | null; aguantaTodo: boolean } {
  const i = proy.meses.findIndex((m) => m.balance.caja < cajaMinima);
  return i < 0
    ? { meses: proy.meses.length, rotura: null, aguantaTodo: true }
    : { meses: i, rotura: proy.meses[i]!.periodo, aguantaTodo: false };
}

/**
 * Mayor dividendo pagadero en `periodo` sin que la caja baje del mínimo en
 * ningún mes posterior. Es exacto porque el dividendo solo resta caja (no
 * cambia intereses ni impuesto). Con `limitePatrimonio` (reservas
 * disponibles), además no lo supera.
 */
export function capacidadDividendo(
  e: EntradaPlan,
  o: { periodo: string; cajaMinima: bigint; limitePatrimonio?: bigint },
): {
  maximoCentimos: bigint;
  mesLimitante: string;
  limitadoPor: 'caja' | 'patrimonio';
} {
  const i = distanciaMeses(e.inicio, o.periodo);
  if (i < 0 || i >= e.palancas.ventas.length)
    throw new RangeError('El mes del dividendo está fuera del plan');
  const proy = proyectar(e);
  let holgura = proy.meses[i]!.balance.caja - o.cajaMinima;
  let mesLimitante = proy.meses[i]!.periodo;
  for (const m of proy.meses.slice(i + 1))
    if (m.balance.caja - o.cajaMinima < holgura) {
      holgura = m.balance.caja - o.cajaMinima;
      mesLimitante = m.periodo;
    }
  const porCaja = max0(holgura);
  if (o.limitePatrimonio !== undefined && max0(o.limitePatrimonio) < porCaja)
    return {
      maximoCentimos: max0(o.limitePatrimonio),
      mesLimitante,
      limitadoPor: 'patrimonio',
    };
  return { maximoCentimos: porCaja, mesLimitante, limitadoPor: 'caja' };
}

export type Tension =
  | { tipo: 'caida_ventas'; pb: number }
  | { tipo: 'impago_cliente'; importeCentimos: bigint; periodo: string }
  | { tipo: 'sin_financiacion_proveedores' };

function vectorCon(v: readonly bigint[], i: number, mas: bigint) {
  const r = [...v];
  r[i] = r[i]! + mas;
  return r;
}
function indice(e: EntradaPlan, periodo: string) {
  const i = distanciaMeses(e.inicio, periodo);
  if (!esPeriodo(periodo) || i < 0 || i >= e.palancas.ventas.length)
    throw new RangeError(`El mes ${periodo} está fuera del plan`);
  return i;
}

/** Palancas tras la tensión: caída de ventas, impago o PMP a cero. */
export function aplicarTension(e: EntradaPlan, t: Tension): Palancas {
  switch (t.tipo) {
    case 'caida_ventas':
      entero(t.pb, 0, 10_000, 'Caída de ventas');
      return aplicarEscenarioPlan(e.palancas, {
        ...AJUSTES_NEUTROS,
        ventasPb: -t.pb,
      });
    case 'impago_cliente':
      if (t.importeCentimos <= 0n)
        throw new RangeError('El impago tiene que ser positivo');
      return {
        ...e.palancas,
        perdidasCredito: vectorCon(
          e.palancas.perdidasCredito,
          indice(e, t.periodo),
          t.importeCentimos,
        ),
      };
    case 'sin_financiacion_proveedores':
      return { ...e.palancas, pmpDias: 0 };
  }
}

export function pruebaTension(e: EntradaPlan, t: Tension, cajaMinima = 0n) {
  const base = proyectar(e);
  const tensa = proyectar({ ...e, palancas: aplicarTension(e, t) });
  return {
    tension: t,
    resumen: tensa.resumen,
    mesesDeCaja: mesesDeCaja(tensa, cajaMinima),
    efectoCajaFinal: tensa.resumen.cajaFinal - base.resumen.cajaFinal,
    efectoCajaMinima:
      tensa.resumen.cajaMinima.caja - base.resumen.cajaMinima.caja,
    proyeccion: tensa,
  };
}

/* ─────────────────────── decisiones simulables ─────────────────────── */

export type Decision =
  | { tipo: 'dividendo'; importeCentimos: bigint; periodo: string }
  | {
      tipo: 'inversion';
      importeCentimos: bigint;
      periodo: string;
      financiadaCentimos?: bigint;
    }
  | { tipo: 'plazo_pago'; dias: number }
  | { tipo: 'contratacion'; costeMensualCentimos: bigint; desde: string }
  | {
      tipo: 'licitacion';
      importeCentimos: bigint;
      desde: string;
      meses: number;
      margenPb: number;
    };

/** Traduce una decisión a palancas (la inversión se amortiza con la vida del plan). */
export function aplicarDecision(e: EntradaPlan, d: Decision): Palancas {
  const p = e.palancas;
  const n = p.ventas.length;
  switch (d.tipo) {
    case 'dividendo':
      if (d.importeCentimos <= 0n) throw new RangeError('Dividendo positivo');
      return {
        ...p,
        dividendos: vectorCon(
          p.dividendos,
          indice(e, d.periodo),
          d.importeCentimos,
        ),
      };
    case 'inversion': {
      if (d.importeCentimos <= 0n) throw new RangeError('Inversión positiva');
      const i = indice(e, d.periodo);
      const fin = d.financiadaCentimos ?? 0n;
      if (fin < 0n || fin > d.importeCentimos)
        throw new RangeError('La financiación no puede superar la inversión');
      return {
        ...p,
        inversiones: vectorCon(p.inversiones, i, d.importeCentimos),
        nuevaDeuda: vectorCon(p.nuevaDeuda, i, fin),
      };
    }
    case 'plazo_pago':
      entero(d.dias, 0, 365, 'Plazo de pago');
      return { ...p, pmpDias: d.dias };
    case 'contratacion': {
      if (d.costeMensualCentimos <= 0n)
        throw new RangeError('Coste mensual positivo');
      const i = indice(e, d.desde);
      return {
        ...p,
        personalExtra: p.personalExtra.map((v, t) =>
          t >= i ? v + d.costeMensualCentimos : v,
        ),
      };
    }
    case 'licitacion': {
      if (d.importeCentimos <= 0n)
        throw new RangeError('Importe de la licitación positivo');
      entero(d.meses, 1, 120, 'Duración de la licitación');
      entero(d.margenPb, -9_999, 9_999, 'Margen de la licitación');
      const i = indice(e, d.desde);
      const m = BigInt(d.meses);
      const ventasExtra = [...p.ventasExtra];
      const costeVentasExtra = [...p.costeVentasExtra];
      for (let k = 0n; k < m && i + Number(k) < n; k++) {
        const t = i + Number(k);
        const cuota =
          mulDivRound(d.importeCentimos, k + 1n, m) -
          mulDivRound(d.importeCentimos, k, m);
        ventasExtra[t] = ventasExtra[t]! + cuota;
        costeVentasExtra[t] =
          costeVentasExtra[t]! +
          mulDivRound(cuota, BigInt(10_000 - d.margenPb), UNO_PB);
      }
      return { ...p, ventasExtra, costeVentasExtra };
    }
  }
}

export function simularDecisiones(
  e: EntradaPlan,
  decisiones: readonly Decision[],
  cajaMinima = 0n,
) {
  const base = proyectar(e);
  let palancas = e.palancas;
  for (const d of decisiones) palancas = aplicarDecision({ ...e, palancas }, d);
  const sim = proyectar({ ...e, palancas });
  return {
    resumen: sim.resumen,
    mesesDeCaja: mesesDeCaja(sim, cajaMinima),
    efecto: {
      cajaFinal: sim.resumen.cajaFinal - base.resumen.cajaFinal,
      cajaMinima: sim.resumen.cajaMinima.caja - base.resumen.cajaMinima.caja,
      resultado: sim.resumen.resultado - base.resumen.resultado,
      ventas: sim.resumen.ventas - base.resumen.ventas,
    },
    proyeccion: sim,
  };
}

/* ─────────────────────────── rolling forecast ─────────────────────────── */

/**
 * Tras un cierre: los meses cerrados toman la PyG real y el resto se
 * reproyecta desde el balance real al cierre con las palancas que quedan.
 */
export function rollingForecast(
  e: EntradaPlan,
  real: {
    cierre: string;
    balance: BalanceApertura;
    pyg: ReadonlyMap<string, Pyg>;
    /** Sin él, se toma de los meses reales del año del cierre que haya en `pyg`. */
    arrastre?: { baiAnio: bigint; impuestoAnio: bigint };
  },
) {
  const n = e.palancas.ventas.length;
  const cerrados = distanciaMeses(e.inicio, real.cierre) + 1;
  if (cerrados < 1 || cerrados >= n)
    throw new RangeError('El cierre tiene que caer dentro del plan');
  const corta = <T>(v: readonly T[]) => v.slice(cerrados);
  const palancas: Palancas = { ...e.palancas };
  for (const k of VECTORES_PALANCAS)
    (palancas as unknown as Record<string, readonly bigint[]>)[k] = corta(
      e.palancas[k],
    );
  // Cuotas pendientes de las inversiones de los meses ya cerrados.
  const vida = BigInt(e.palancas.vidaInversionesMeses);
  const previa = ceros(n - cerrados).map((_, i) => {
    let cuota = 0n;
    for (let s = 0; s < cerrados; s++) {
      const imp = e.palancas.inversiones[s]!;
      const k = BigInt(cerrados + i - s);
      if (imp !== 0n && k <= vida)
        cuota += mulDivRound(imp, k, vida) - mulDivRound(imp, k - 1n, vida);
    }
    return cuota;
  });
  const anio = real.cierre.slice(0, 4);
  const delAnio = [...real.pyg].filter(([p]) => p.startsWith(anio));
  const pendiente = max0(real.balance.impuestoPendiente);
  const impuestoAnio =
    real.arrastre?.impuestoAnio ??
    max0(delAnio.reduce((s, [, p]) => s + p.impuesto, 0n));
  const resto = proyectar({
    inicio: periodoMas(real.cierre, 1),
    apertura: real.balance,
    palancas,
    amortizacionPrevia: previa,
    arrastre: {
      baiAnio:
        real.arrastre?.baiAnio ?? delAnio.reduce((s, [, p]) => s + p.bai, 0n),
      impuestoAnio: impuestoAnio < pendiente ? impuestoAnio : pendiente,
    },
  });
  const vacia = pygVacia();
  const meses = [
    ...periodosPlan(e.inicio, cerrados).map((periodo) => ({
      periodo,
      origen: 'real' as const,
      pyg: real.pyg.get(periodo) ?? vacia,
      caja: null as bigint | null,
    })),
    ...resto.meses.map((m) => ({
      periodo: m.periodo,
      origen: 'forecast' as const,
      pyg: m.pyg,
      caja: m.balance.caja as bigint | null,
    })),
  ];
  return { cierre: real.cierre, meses, proyeccion: resto };
}

export function pygVacia(): Pyg {
  return {
    ventas: 0n,
    costeVentas: 0n,
    margenBruto: 0n,
    personal: 0n,
    estructura: 0n,
    deterioro: 0n,
    ebitda: 0n,
    amortizacion: 0n,
    ebit: 0n,
    gastosFinancieros: 0n,
    bai: 0n,
    impuesto: 0n,
    resultado: 0n,
  };
}

/* ─────────────────────── lectura del mayor (PGC) ─────────────────────── */

export const CONCEPTOS_PYG_BASICOS = [
  'ventas',
  'costeVentas',
  'personal',
  'estructura',
  'deterioro',
  'amortizacion',
  'gastosFinancieros',
  'impuesto',
] as const;
export type ConceptoPygBasico = (typeof CONCEPTOS_PYG_BASICOS)[number];

/**
 * Concepto de la PyG de una cuenta del PGC (grupos 6 y 7). Los ingresos que
 * compensan un gasto (74, 75, 77, 79, 76) restan en su concepto.
 */
export function conceptoPygDeCuenta(codigo: string): ConceptoPygBasico | null {
  const c = codigo.trim();
  if (/^(70|71|73)/.test(c)) return 'ventas';
  if (/^(60|61)/.test(c)) return 'costeVentas';
  if (/^64/.test(c)) return 'personal';
  if (/^(630|633|638)/.test(c)) return 'impuesto';
  if (/^(69|79)/.test(c)) return 'deterioro';
  if (/^68/.test(c)) return 'amortizacion';
  if (/^(66|76)/.test(c)) return 'gastosFinancieros';
  if (/^(62|63|65|67|74|75|77)/.test(c)) return 'estructura';
  return null;
}

/** Suma de saldos deudores netos de un mes → PyG (ventas en positivo). */
export function pygDeSaldos(
  saldos: readonly { codigo: string; netoDeudor: bigint }[],
): Pyg {
  const b: Record<ConceptoPygBasico, bigint> = {
    ventas: 0n,
    costeVentas: 0n,
    personal: 0n,
    estructura: 0n,
    deterioro: 0n,
    amortizacion: 0n,
    gastosFinancieros: 0n,
    impuesto: 0n,
  };
  for (const s of saldos) {
    const k = conceptoPygDeCuenta(s.codigo);
    if (!k) continue;
    b[k] += k === 'ventas' ? -s.netoDeudor : s.netoDeudor;
  }
  return completarPyg(b);
}

export function completarPyg(b: Record<ConceptoPygBasico, bigint>): Pyg {
  const margenBruto = b.ventas - b.costeVentas;
  const ebitda = margenBruto - b.personal - b.estructura - b.deterioro;
  const ebit = ebitda - b.amortizacion;
  const bai = ebit - b.gastosFinancieros;
  return {
    ...b,
    margenBruto,
    ebitda,
    ebit,
    bai,
    resultado: bai - b.impuesto,
  };
}

/**
 * Balance agregado desde saldos acumulados (deudor neto por cuenta). Cuadra
 * si el mayor cuadra: la PyG del ejercicio (6, 7) y los grupos 8 y 9 van al
 * patrimonio neto. El lado de cada cuenta lo decide `masaPgc`, igual que en
 * las Fases 55 y 64; aquí solo se agrupa en las líneas que usa el plan. Lo que
 * queda sin clasificar va a otros activos o pasivos según su signo.
 */
export function balanceDeSaldos(
  saldos: readonly CuentaClasificable[],
): BalanceApertura {
  const b: BalanceApertura = {
    caja: 0n,
    clientes: 0n,
    inmovilizado: 0n,
    otrosActivos: 0n,
    proveedores: 0n,
    deuda: 0n,
    impuestoPendiente: 0n,
    otrosPasivos: 0n,
    patrimonioNeto: 0n,
  };
  for (const s of saldos) {
    const { codigo: c, netoDeudorCentimos: v } = s;
    const m = masaPgc(s);
    if (
      esCuentaDeResultados(c) ||
      m === 'pn' ||
      (m === null && /^[89]/.test(c))
    )
      b.patrimonioNeto -= v;
    else if (m === 'tesoreria') b.caja += v;
    else if (m === 'pnc' || m === 'pc' || (m === null && v < 0n)) {
      if (/^(40|41)/.test(c)) b.proveedores -= v;
      else if (/^(16|17|51|52)/.test(c)) b.deuda -= v;
      else if (/^4752/.test(c)) b.impuestoPendiente -= v;
      else b.otrosPasivos -= v;
    } else if (m === 'anc' && /^2/.test(c)) b.inmovilizado += v;
    else if (m === 'deudores' && /^(43|44)/.test(c)) b.clientes += v;
    else b.otrosActivos += v;
  }
  return b;
}

/* ─────────────────────── palancas ↔ filas guardadas ─────────────────────── */

/** Palancas escalares: clave guardada → campo. */
export const CLAVES_ESCALARES = {
  coste_ventas_pb: 'costeVentasPb',
  personal_mensual: 'personalMensual',
  estructura_mensual: 'estructuraMensual',
  amortizacion_mensual: 'amortizacionMensual',
  pmc_dias: 'pmcDias',
  pmp_dias: 'pmpDias',
  tipo_interes_pb: 'tipoInteresPb',
  amortizacion_deuda_mensual: 'amortizacionDeudaMensual',
  tipo_impuesto_pb: 'tipoImpuestoPb',
  vida_inversiones_meses: 'vidaInversionesMeses',
} as const satisfies Record<string, keyof Palancas>;
export const CLAVES_VECTORES = {
  ventas: 'ventas',
  ventas_extra: 'ventasExtra',
  coste_ventas_extra: 'costeVentasExtra',
  personal_extra: 'personalExtra',
  inversion: 'inversiones',
  dividendo: 'dividendos',
  nueva_deuda: 'nuevaDeuda',
  perdida_credito: 'perdidasCredito',
} as const satisfies Record<string, keyof Palancas>;
export const CLAVES_ESCENARIO = {
  esc_ventas_pb: 'ventasPb',
  esc_coste_ventas_pb: 'costeVentasPb',
  esc_pmc_dias: 'pmcDias',
  esc_pmp_dias: 'pmpDias',
  esc_plantilla_pb: 'plantillaPb',
  esc_tipo_interes_pb: 'tipoInteresPb',
} as const satisfies Record<string, keyof AjustesEscenario>;
export const CLAVE_CAJA_MINIMA = 'caja_minima';

export interface FilaPalanca {
  clave: string;
  /** Solo en los vectores. */
  periodo: string | null;
  valor: bigint;
}

const ENTEROS: ReadonlySet<keyof Palancas> = new Set([
  'costeVentasPb',
  'pmcDias',
  'pmpDias',
  'tipoInteresPb',
  'tipoImpuestoPb',
  'vidaInversionesMeses',
]);

/** Filas a guardar: escalares siempre; de los vectores, los meses distintos de 0. */
export function palancasAFilas(
  inicio: string,
  p: Palancas,
  extra: { ajustes?: AjustesEscenario | null; cajaMinima: bigint },
): FilaPalanca[] {
  const filas: FilaPalanca[] = [];
  for (const [clave, campo] of Object.entries(CLAVES_ESCALARES)) {
    const v = p[campo];
    filas.push({ clave, periodo: null, valor: BigInt(v as bigint | number) });
  }
  for (const [clave, campo] of Object.entries(CLAVES_VECTORES))
    p[campo].forEach((v, i) => {
      if (v !== 0n)
        filas.push({ clave, periodo: periodoMas(inicio, i), valor: v });
    });
  if (extra.ajustes)
    for (const [clave, campo] of Object.entries(CLAVES_ESCENARIO))
      filas.push({ clave, periodo: null, valor: BigInt(extra.ajustes[campo]) });
  filas.push({
    clave: CLAVE_CAJA_MINIMA,
    periodo: null,
    valor: extra.cajaMinima,
  });
  return filas;
}

export function filasAPalancas(
  inicio: string,
  meses: number,
  filas: readonly FilaPalanca[],
): {
  palancas: Palancas;
  ajustes: AjustesEscenario | null;
  cajaMinima: bigint;
} {
  const p: Record<string, unknown> = {};
  for (const campo of Object.values(CLAVES_VECTORES)) p[campo] = ceros(meses);
  let ajustes: AjustesEscenario | null = null;
  let cajaMinima = 0n;
  for (const f of filas) {
    if (f.clave in CLAVES_ESCALARES) {
      const campo = CLAVES_ESCALARES[f.clave as keyof typeof CLAVES_ESCALARES];
      p[campo] = ENTEROS.has(campo) ? Number(f.valor) : f.valor;
    } else if (f.clave in CLAVES_VECTORES) {
      const i = f.periodo ? distanciaMeses(inicio, f.periodo) : -1;
      if (i < 0 || i >= meses) continue;
      (p[CLAVES_VECTORES[f.clave as keyof typeof CLAVES_VECTORES]] as bigint[])[
        i
      ] = f.valor;
    } else if (f.clave in CLAVES_ESCENARIO) {
      ajustes ??= { ...AJUSTES_NEUTROS };
      ajustes[CLAVES_ESCENARIO[f.clave as keyof typeof CLAVES_ESCENARIO]] =
        Number(f.valor);
    } else if (f.clave === CLAVE_CAJA_MINIMA) cajaMinima = f.valor;
  }
  for (const campo of Object.values(CLAVES_ESCALARES))
    if (p[campo] === undefined)
      throw new RangeError(`Falta la palanca ${campo}`);
  return { palancas: p as unknown as Palancas, ajustes, cajaMinima };
}

/* ─────────────────────────── contratos Zod ─────────────────────────── */

const periodo = z.string().regex(PERIODO, 'Mes AAAA-MM');
const centimos = z
  .string()
  .regex(/^(0|[1-9]\d{0,13})$/, 'Céntimos enteros, en texto');
const centimosConSigno = z
  .string()
  .regex(/^(0|-?[1-9]\d{0,13})$/, 'Céntimos enteros con signo, en texto');
const texto = (min: number, max: number) => z.string().trim().min(min).max(max);
const vector = z.array(centimos).max(PARAMETROS_PLAN.mesesMax);
const vectorConSigno = z.array(centimosConSigno).max(PARAMETROS_PLAN.mesesMax);
const pbCon = (min: number, max: number) => z.number().int().min(min).max(max);

export const balanceAperturaSchema = z
  .object(
    Object.fromEntries(MASAS_BALANCE.map((k) => [k, centimosConSigno])) as {
      [K in (typeof MASAS_BALANCE)[number]]: typeof centimosConSigno;
    },
  )
  .strict();
export type BalanceAperturaInput = z.infer<typeof balanceAperturaSchema>;

export const palancasSchema = z
  .object({
    ventas: vector,
    ventasExtra: vector.optional(),
    costeVentasExtra: vectorConSigno.optional(),
    costeVentasPb: pbCon(0, 20_000),
    personalMensualCentimos: centimos,
    personalExtra: vector.optional(),
    estructuraMensualCentimos: centimos,
    amortizacionMensualCentimos: centimos,
    pmcDias: pbCon(0, 365),
    pmpDias: pbCon(0, 365),
    tipoInteresPb: pbCon(0, 5_000),
    amortizacionDeudaMensualCentimos: centimos,
    tipoImpuestoPb: pbCon(0, 5_000).default(PARAMETROS_PLAN.tipoImpuestoPb),
    vidaInversionesMeses: pbCon(1, 600).default(
      PARAMETROS_PLAN.vidaInversionesMeses,
    ),
    inversiones: vector.optional(),
    dividendos: vector.optional(),
    nuevaDeuda: vector.optional(),
    cajaMinimaCentimos: centimos.default('0'),
  })
  .strict();
export type PalancasInput = z.infer<typeof palancasSchema>;

export const ajustesEscenarioSchema = z
  .object({
    ventasPb: pbCon(-10_000, 10_000),
    costeVentasPb: pbCon(-10_000, 10_000),
    pmcDias: pbCon(-365, 365),
    pmpDias: pbCon(-365, 365),
    plantillaPb: pbCon(-10_000, 10_000),
    tipoInteresPb: pbCon(-5_000, 5_000),
  })
  .strict();
export type AjustesEscenarioInput = z.infer<typeof ajustesEscenarioSchema>;

const VECTORES_ENTRADA = [
  'ventas',
  'ventasExtra',
  'costeVentasExtra',
  'personalExtra',
  'inversiones',
  'dividendos',
  'nuevaDeuda',
] as const;

export const planFinancieroSchema = z
  .object({
    codigo: texto(1, 30).regex(/^[A-Za-z0-9._-]+$/, 'Código sin espacios'),
    nombre: texto(1, 200),
    tipo: z.enum(TIPOS_PLAN_FINANCIERO),
    inicio: periodo,
    meses: z
      .number()
      .int()
      .min(PARAMETROS_PLAN.mesesMin)
      .max(PARAMETROS_PLAN.mesesMax),
    /** Sin apertura, se toma del mayor al cierre del mes anterior. */
    apertura: balanceAperturaSchema.nullable().default(null),
    palancas: palancasSchema,
    notas: texto(1, 2000).nullable().optional(),
  })
  .strict()
  .superRefine((d, ctx) => {
    for (const k of VECTORES_ENTRADA) {
      const v = d.palancas[k];
      if (v && v.length !== d.meses)
        ctx.addIssue({
          code: 'custom',
          path: ['palancas', k],
          message: `Hace falta un importe por mes (${d.meses})`,
        });
    }
    if (d.apertura) {
      const b = Object.fromEntries(
        MASAS_BALANCE.map((k) => [k, BigInt(d.apertura![k])]),
      ) as unknown as BalanceApertura;
      if (descuadreApertura(b) !== 0n)
        ctx.addIssue({
          code: 'custom',
          path: ['apertura'],
          message: 'El activo tiene que igualar al pasivo más el patrimonio',
        });
    }
  });
export type PlanFinancieroInput = z.infer<typeof planFinancieroSchema>;

export const escenarioPlanSchema = z
  .object({
    escenario: z.enum(['pesimista', 'optimista']),
    codigo: texto(1, 30).regex(/^[A-Za-z0-9._-]+$/, 'Código sin espacios'),
    ajustes: ajustesEscenarioSchema.optional(),
  })
  .strict();
export type EscenarioPlanInput = z.infer<typeof escenarioPlanSchema>;

const decisionSchema = z.discriminatedUnion('tipo', [
  z
    .object({
      tipo: z.literal('dividendo'),
      importeCentimos: centimos,
      periodo,
    })
    .strict(),
  z
    .object({
      tipo: z.literal('inversion'),
      importeCentimos: centimos,
      periodo,
      financiadaCentimos: centimos.optional(),
    })
    .strict(),
  z.object({ tipo: z.literal('plazo_pago'), dias: pbCon(0, 365) }).strict(),
  z
    .object({
      tipo: z.literal('contratacion'),
      costeMensualCentimos: centimos,
      desde: periodo,
    })
    .strict(),
  z
    .object({
      tipo: z.literal('licitacion'),
      importeCentimos: centimos,
      desde: periodo,
      meses: pbCon(1, 120),
      margenPb: pbCon(-9_999, 9_999),
    })
    .strict(),
]);
export type DecisionInput = z.infer<typeof decisionSchema>;

const tensionSchema = z.discriminatedUnion('tipo', [
  z.object({ tipo: z.literal('caida_ventas'), pb: pbCon(0, 10_000) }).strict(),
  z
    .object({
      tipo: z.literal('impago_cliente'),
      importeCentimos: centimos,
      periodo,
    })
    .strict(),
  z.object({ tipo: z.literal('sin_financiacion_proveedores') }).strict(),
]);
export type TensionInput = z.infer<typeof tensionSchema>;

export const simularPlanSchema = z
  .object({
    decisiones: z
      .array(decisionSchema)
      .max(PARAMETROS_PLAN.maxDecisiones)
      .default([]),
    tensiones: z.array(tensionSchema).max(5).default([]),
    dividendo: z
      .object({
        periodo,
        cajaMinimaCentimos: centimos,
        limitePatrimonioCentimos: centimos.optional(),
      })
      .strict()
      .optional(),
  })
  .strict()
  .refine(
    (d) => d.decisiones.length + d.tensiones.length > 0 || !!d.dividendo,
    { message: 'Indica una decisión, una tensión o un dividendo' },
  );
export type SimularPlanInput = z.infer<typeof simularPlanSchema>;

export const reestimarPlanSchema = z
  .object({ cierre: periodo.optional() })
  .strict();
export type ReestimarPlanInput = z.infer<typeof reestimarPlanSchema>;

export const comparativaPlanQuerySchema = z
  .object({ real: z.enum(['0', '1']).default('1') })
  .strict();
export type ComparativaPlanQuery = z.infer<typeof comparativaPlanQuerySchema>;

export const fuentesPlanQuerySchema = z
  .object({
    inicio: periodo,
    meses: z.coerce
      .number()
      .int()
      .min(PARAMETROS_PLAN.mesesMin)
      .max(PARAMETROS_PLAN.mesesMax),
  })
  .strict();
export type FuentesPlanQuery = z.infer<typeof fuentesPlanQuerySchema>;

export const planesFinancierosQuerySchema = z
  .object({
    tipo: z.enum(TIPOS_PLAN_FINANCIERO).optional(),
    estado: z.enum(ESTADOS_PLAN).optional(),
  })
  .strict();
export type PlanesFinancierosQuery = z.infer<
  typeof planesFinancierosQuerySchema
>;

/* ─────────────────────── de la entrada al motor ─────────────────────── */

export function palancasDeEntrada(d: PalancasInput, meses: number): Palancas {
  const v = (x: readonly string[] | undefined) =>
    x ? x.map((s) => BigInt(s)) : ceros(meses);
  return {
    ventas: v(d.ventas),
    ventasExtra: v(d.ventasExtra),
    costeVentasExtra: v(d.costeVentasExtra),
    costeVentasPb: d.costeVentasPb,
    personalMensual: BigInt(d.personalMensualCentimos),
    personalExtra: v(d.personalExtra),
    estructuraMensual: BigInt(d.estructuraMensualCentimos),
    amortizacionMensual: BigInt(d.amortizacionMensualCentimos),
    pmcDias: d.pmcDias,
    pmpDias: d.pmpDias,
    tipoInteresPb: d.tipoInteresPb,
    amortizacionDeudaMensual: BigInt(d.amortizacionDeudaMensualCentimos),
    tipoImpuestoPb: d.tipoImpuestoPb,
    vidaInversionesMeses: d.vidaInversionesMeses,
    inversiones: v(d.inversiones),
    dividendos: v(d.dividendos),
    nuevaDeuda: v(d.nuevaDeuda),
    perdidasCredito: ceros(meses),
  };
}

export const aperturaDeEntrada = (d: BalanceAperturaInput): BalanceApertura =>
  Object.fromEntries(
    MASAS_BALANCE.map((k) => [k, BigInt(d[k])]),
  ) as unknown as BalanceApertura;

export function decisionDeEntrada(d: DecisionInput): Decision {
  switch (d.tipo) {
    case 'dividendo':
      return { ...d, importeCentimos: BigInt(d.importeCentimos) };
    case 'inversion':
      return {
        ...d,
        importeCentimos: BigInt(d.importeCentimos),
        financiadaCentimos:
          d.financiadaCentimos === undefined
            ? undefined
            : BigInt(d.financiadaCentimos),
      };
    case 'plazo_pago':
      return d;
    case 'contratacion':
      return { ...d, costeMensualCentimos: BigInt(d.costeMensualCentimos) };
    case 'licitacion':
      return { ...d, importeCentimos: BigInt(d.importeCentimos) };
  }
}

export function tensionDeEntrada(t: TensionInput): Tension {
  return t.tipo === 'impago_cliente'
    ? { ...t, importeCentimos: BigInt(t.importeCentimos) }
    : t;
}

/* ─────────────────── conceptos guardados por estado ─────────────────── */

export const CONCEPTOS_LINEA = {
  pyg: [
    'ventas',
    'costeVentas',
    'margenBruto',
    'personal',
    'estructura',
    'deterioro',
    'ebitda',
    'amortizacion',
    'ebit',
    'gastosFinancieros',
    'bai',
    'impuesto',
    'resultado',
  ],
  balance: [...MASAS_BALANCE, 'totalActivo', 'totalPasivoPn', 'descuadre'],
  tesoreria: [
    'cobros',
    'pagosProveedores',
    'pagosPersonal',
    'pagoImpuesto',
    'intereses',
    'inversiones',
    'financiacionNeta',
    'dividendos',
    'flujoNeto',
    'cajaFinal',
  ],
} as const;
export type EstadoFinanciero = keyof typeof CONCEPTOS_LINEA;

/** Proyección → filas (mes, estado, concepto, importe) para guardar. */
export function lineasDeProyeccion(proy: Proyeccion) {
  const filas: {
    periodo: string;
    estado: EstadoFinanciero;
    concepto: string;
    importe: bigint;
  }[] = [];
  for (const m of proy.meses)
    for (const estado of Object.keys(CONCEPTOS_LINEA) as EstadoFinanciero[]) {
      const fuente = m[estado] as unknown as Record<string, bigint>;
      for (const concepto of CONCEPTOS_LINEA[estado])
        filas.push({
          periodo: m.periodo,
          estado,
          concepto,
          importe: fuente[concepto]!,
        });
    }
  return filas;
}
