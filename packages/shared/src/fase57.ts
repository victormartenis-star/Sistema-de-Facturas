/**
 * Opción 4 · Fase 57 — Impuesto sobre Sociedades.
 * Reglas puras: céntimos y puntos básicos en `bigint`, sin flotantes. Ningún
 * tipo, límite ni umbral legal vive aquí: llegan como parámetros del ejercicio.
 */
import { z } from 'zod';
import { mulDivRound } from './dinero';
import type { SEVERIDADES_ALERTA_CIERRE } from './fase56';
import type { Transiciones } from './maquina-estados';

const BPS = 10_000n;
const max = (a: bigint, b: bigint) => (a > b ? a : b);
const min = (a: bigint, b: bigint) => (a < b ? a : b);
const positivo = (a: bigint) => max(a, 0n);
const abs = (a: bigint) => (a < 0n ? -a : a);
const suma = <T>(filas: readonly T[], f: (x: T) => bigint) =>
  filas.reduce((t, x) => t + f(x), 0n);

/* ───────────────────────────── estados ───────────────────────────── */

export type EstadoModeloSociedades = 'revisado' | 'presentado' | 'anulado';
export const MODELO_SOCIEDADES_TRANSITIONS: Transiciones<EstadoModeloSociedades> =
  { revisado: ['presentado', 'anulado'], presentado: [], anulado: [] };

export type EstadoAjusteFiscal =
  'propuesta' | 'aprobada' | 'rechazada' | 'anulada';
export const AJUSTE_FISCAL_TRANSITIONS: Transiciones<EstadoAjusteFiscal> = {
  propuesta: ['aprobada', 'rechazada'],
  aprobada: ['anulada'],
  rechazada: [],
  anulada: [],
};

export type EstadoSaldoFiscal = 'activa' | 'anulada';
export const SALDO_FISCAL_TRANSITIONS: Transiciones<EstadoSaldoFiscal> = {
  activa: ['anulada'],
  anulada: [],
};

/* ──────────────────────────── parámetros ──────────────────────────── */

export interface TramoIs {
  /** Tope acumulado de la base; nulo en el último tramo. */
  hastaCentimos: bigint | null;
  tipoBps: bigint;
}
export interface ParametrosIs {
  tramos: readonly TramoIs[];
  tipoDiferidoBps: bigint;
  binLimiteBps: bigint;
  binMinimoCentimos: bigint;
  deduccionesLimiteBps: bigint;
  capitalizacionBps: bigint;
  capitalizacionLimiteBps: bigint;
  capitalizacionAniosMantenimiento: number;
  capitalizacionAniosPendiente: number;
  nivelacionBps: bigint;
  nivelacionMaximoCentimos: bigint;
  nivelacionAnios: number;
  umbralReducidaDimensionCentimos: bigint;
  cifraNegociosAnteriorCentimos: bigint | null;
}

/** Cuota por tramos, con un único redondeo al céntimo al final. */
export function cuotaIntegra(
  baseCentimos: bigint,
  tramos: readonly TramoIs[],
): bigint {
  let desde = 0n;
  let numerador = 0n;
  for (const t of tramos) {
    if (baseCentimos <= desde) break;
    const hasta =
      t.hastaCentimos === null
        ? baseCentimos
        : min(baseCentimos, t.hastaCentimos);
    numerador += (hasta - desde) * t.tipoBps;
    desde = hasta;
  }
  return mulDivRound(numerador, 1n, BPS);
}

/* ───────────────────────── saldos fiscales ───────────────────────── */

export const CLASES_SALDO_FISCAL = [
  'base_negativa',
  'deduccion',
  'nivelacion',
  'capitalizacion',
  'capitalizacion_pendiente',
  'temporaria_deducible',
  'temporaria_imponible',
] as const;
export type ClaseSaldoFiscal = (typeof CLASES_SALDO_FISCAL)[number];

export interface SaldoFiscal {
  id: string;
  clase: ClaseSaldoFiscal;
  ejercicioOrigen: number;
  ejercicioLimite: number | null;
  pendienteCentimos: bigint;
  diferidoCentimos: bigint;
}
export interface MovimientoSaldo {
  saldoId: string;
  clase: ClaseSaldoFiscal;
  importeCentimos: bigint;
  diferidoCentimos: bigint;
}
export interface NuevoSaldoFiscal {
  clase: ClaseSaldoFiscal;
  ejercicioLimite: number | null;
  importeCentimos: bigint;
  diferidoCentimos: bigint;
  descripcion: string;
}

/** Consume un saldo; el diferido se revierte en proporción y se agota con él. */
const consumir = (s: SaldoFiscal, importe: bigint): MovimientoSaldo => ({
  saldoId: s.id,
  clase: s.clase,
  importeCentimos: importe,
  diferidoCentimos:
    importe === s.pendienteCentimos
      ? s.diferidoCentimos
      : mulDivRound(s.diferidoCentimos, importe, s.pendienteCentimos),
});

/** Aplica hasta `tope` empezando por lo que antes caduca y lo más antiguo. */
export function aplicarSaldos(
  saldos: readonly SaldoFiscal[],
  tope: bigint,
): MovimientoSaldo[] {
  const limite = (s: SaldoFiscal) => s.ejercicioLimite ?? 9_999;
  const salida: MovimientoSaldo[] = [];
  let resto = tope;
  for (const s of [...saldos].sort(
    (a, b) =>
      limite(a) - limite(b) ||
      a.ejercicioOrigen - b.ejercicioOrigen ||
      (a.id < b.id ? -1 : 1),
  )) {
    const uso = min(resto, s.pendienteCentimos);
    if (uso <= 0n) continue;
    salida.push(consumir(s, uso));
    resto -= uso;
  }
  return salida;
}

/** Nivelación pendiente por el ejercicio en que, como tarde, se adiciona. */
export function calendarioReversionNivelacion(saldos: readonly SaldoFiscal[]) {
  const anios = new Map<number, bigint>();
  for (const s of saldos)
    if (
      s.clase === 'nivelacion' &&
      s.ejercicioLimite !== null &&
      s.pendienteCentimos > 0n
    )
      anios.set(
        s.ejercicioLimite,
        (anios.get(s.ejercicioLimite) ?? 0n) + s.pendienteCentimos,
      );
  return [...anios]
    .sort(([a], [b]) => a - b)
    .map(([ejercicio, importeCentimos]) => ({ ejercicio, importeCentimos }));
}

/* ─────────────────────────── liquidación ─────────────────────────── */

export interface AjusteIs {
  origen: 'cuenta' | 'manual';
  /** Código de la cuenta o identificador del ajuste. */
  referencia: string;
  concepto: string;
  clase: 'permanente' | 'temporaria';
  /** Aumenta (+) o disminuye (−) la base. */
  importeCentimos: bigint;
  /** Diferencia temporaria anterior que revierte. */
  saldoId: string | null;
}

/** Una cuenta con tratamiento fiscal devuelve su saldo deudor a la base. */
export const ajustesDeCuentas = (
  saldos: readonly {
    codigo: string;
    nombre: string;
    tratamiento: string | null;
    netoDeudorCentimos: bigint;
  }[],
): AjusteIs[] =>
  saldos
    .filter(
      (s) =>
        s.netoDeudorCentimos !== 0n &&
        /^[67]/.test(s.codigo) &&
        // El propio impuesto no está en el resultado antes de impuestos.
        !s.codigo.startsWith('630') &&
        ['no_deducible', 'diferencia_temporaria'].includes(s.tratamiento ?? ''),
    )
    .sort((a, b) => (a.codigo < b.codigo ? -1 : 1))
    .map((s) => ({
      origen: 'cuenta',
      referencia: s.codigo,
      concepto: s.nombre,
      clase: s.tratamiento === 'no_deducible' ? 'permanente' : 'temporaria',
      importeCentimos: s.netoDeudorCentimos,
      saldoId: null,
    }));

/** Lo que la ley permite pero no obliga: lo decide la empresa al liquidar. */
export interface DecisionesIs {
  incrementoFondosPropiosCentimos: bigint;
  nivelacionCentimos: bigint;
  bonificacionesCentimos: bigint;
  /** Reconoce en el mayor el crédito por la base negativa del ejercicio. */
  activarCreditos: boolean;
}
export const SIN_DECISIONES: DecisionesIs = {
  incrementoFondosPropiosCentimos: 0n,
  nivelacionCentimos: 0n,
  bonificacionesCentimos: 0n,
  activarCreditos: false,
};

/** Avisos que impiden cerrar un 200 o un 202. */
export const AVISOS_BLOQUEANTES_IS: readonly string[] = [
  'AJUSTES_SIN_DECIDIR',
  'BONIFICACION_EXCEDE_CUOTA',
  'FALTA_CIFRA_NEGOCIOS',
  'FALTA_CUOTA_REFERENCIA',
  'FRACCIONADO_SIN_PAGAR',
  'NIVELACION_EXCEDE_LIMITE',
  'PAGOS_A_CUENTA_DESCUADRADOS',
];

export interface EntradaIs {
  ejercicio: number;
  resultadoAntesImpuestosCentimos: bigint;
  ajustes: readonly AjusteIs[];
  saldos: readonly SaldoFiscal[];
  parametros: ParametrosIs;
  decisiones: DecisionesIs;
  retencionesCentimos: bigint;
  fraccionadosCentimos: bigint;
}

/** A ingresar (+) o a devolver (−). */
export const cuotaDiferencial = (
  liquida: bigint,
  retenciones: bigint,
  fraccionados: bigint,
) => liquida - retenciones - fraccionados;

/**
 * Resultado → base → cuota, en este orden: ajustes, reserva de capitalización,
 * bases negativas, nivelación, cuota por tramos, bonificaciones, deducciones y
 * pagos a cuenta. Devuelve también los saldos que consume y los que nacen.
 */
export function liquidarSociedades(e: EntradaIs) {
  const { parametros: p, decisiones: d, ejercicio } = e;
  const avisos = new Set<string>();
  const movimientos: MovimientoSaldo[] = [];
  const nuevos: NuevoSaldoFiscal[] = [];
  // Una deducción se aplica ya en su año; lo demás, desde el siguiente.
  const anteriores = e.saldos.filter(
    (s) =>
      s.pendienteCentimos > 0n &&
      (s.ejercicioOrigen < ejercicio ||
        (s.clase === 'deduccion' && s.ejercicioOrigen === ejercicio)),
  );
  const vivos = (clase: ClaseSaldoFiscal) =>
    anteriores.filter(
      (s) =>
        s.clase === clase &&
        (s.ejercicioLimite === null || s.ejercicioLimite >= ejercicio),
    );
  const diferido = (importe: bigint) =>
    mulDivRound(importe, p.tipoDiferidoBps, BPS);

  // Una temporaria nueva abre un saldo; una reversión lo consume.
  const revertido = new Map<string, bigint>();
  for (const a of e.ajustes) {
    if (a.clase !== 'temporaria') continue;
    if (a.saldoId !== null) {
      revertido.set(
        a.saldoId,
        (revertido.get(a.saldoId) ?? 0n) + a.importeCentimos,
      );
      continue;
    }
    const importe = abs(a.importeCentimos);
    nuevos.push({
      clase:
        a.importeCentimos > 0n
          ? 'temporaria_deducible'
          : 'temporaria_imponible',
      ejercicioLimite: null,
      importeCentimos: importe,
      diferidoCentimos: diferido(importe),
      descripcion: a.concepto,
    });
  }
  for (const [id, importe] of revertido) {
    const s = anteriores.find((x) => x.id === id);
    const signo =
      s?.clase === 'temporaria_deducible'
        ? -1n
        : s?.clase === 'temporaria_imponible'
          ? 1n
          : 0n;
    const uso = importe * signo;
    if (!s || uso <= 0n || uso > s.pendienteCentimos)
      throw new RangeError(
        'Una reversión no corresponde a una diferencia temporaria pendiente',
      );
    movimientos.push(consumir(s, uso));
  }
  const totalDe = (clase: AjusteIs['clase']) =>
    suma(
      e.ajustes.filter((a) => a.clase === clase),
      (a) => a.importeCentimos,
    );
  const permanentes = totalDe('permanente');
  const temporarias = totalDe('temporaria');
  const basePrevia =
    e.resultadoAntesImpuestosCentimos + permanentes + temporarias;
  const previaPositiva = positivo(basePrevia);

  // Reserva de capitalización: primero lo pendiente de años anteriores.
  const derecho = mulDivRound(
    d.incrementoFondosPropiosCentimos,
    p.capitalizacionBps,
    BPS,
  );
  const topeCapitalizacion = mulDivRound(
    previaPositiva,
    p.capitalizacionLimiteBps,
    BPS,
  );
  const capPendiente = aplicarSaldos(
    vivos('capitalizacion_pendiente'),
    topeCapitalizacion,
  );
  movimientos.push(...capPendiente);
  const capAnterior = suma(capPendiente, (m) => m.importeCentimos);
  const capEjercicio = min(derecho, topeCapitalizacion - capAnterior);
  const capitalizacion = capAnterior + capEjercicio;
  if (derecho > 0n) {
    avisos.add('DOTAR_RESERVA_CAPITALIZACION');
    nuevos.push({
      clase: 'capitalizacion',
      ejercicioLimite: ejercicio + p.capitalizacionAniosMantenimiento,
      importeCentimos: derecho,
      diferidoCentimos: 0n,
      descripcion: `Reserva de capitalización ${ejercicio}, indisponible`,
    });
  }
  if (derecho > capEjercicio)
    nuevos.push({
      clase: 'capitalizacion_pendiente',
      ejercicioLimite: ejercicio + p.capitalizacionAniosPendiente,
      importeCentimos: derecho - capEjercicio,
      diferidoCentimos: 0n,
      descripcion: `Reducción por capitalización ${ejercicio} no aplicada`,
    });

  // Bases negativas: porcentaje de la base previa, con un mínimo admitido.
  const trasCapitalizacion = basePrevia - capitalizacion;
  const topeBin = min(
    positivo(trasCapitalizacion),
    max(mulDivRound(previaPositiva, p.binLimiteBps, BPS), p.binMinimoCentimos),
  );
  const bins = aplicarSaldos(vivos('base_negativa'), topeBin);
  movimientos.push(...bins);
  const compensado = suma(bins, (m) => m.importeCentimos);
  const antesNivelacion = trasCapitalizacion - compensado;

  // Nivelación: se adiciona lo vencido y lo que absorba una base negativa.
  const niveladas = anteriores.filter((s) => s.clase === 'nivelacion');
  const vence = (s: SaldoFiscal) =>
    s.ejercicioLimite !== null && s.ejercicioLimite <= ejercicio;
  const adiciones = niveladas
    .filter(vence)
    .map((s) => consumir(s, s.pendienteCentimos));
  const negativa = positivo(
    -(antesNivelacion + suma(adiciones, (m) => m.importeCentimos)),
  );
  adiciones.push(
    ...aplicarSaldos(
      niveladas.filter((s) => !vence(s)),
      negativa,
    ),
  );
  movimientos.push(...adiciones);
  const adicion = suma(adiciones, (m) => m.importeCentimos);
  const reducida =
    p.cifraNegociosAnteriorCentimos === null
      ? null
      : p.cifraNegociosAnteriorCentimos < p.umbralReducidaDimensionCentimos;
  const nivelacionMaxima = reducida
    ? min(
        mulDivRound(positivo(antesNivelacion), p.nivelacionBps, BPS),
        p.nivelacionMaximoCentimos,
      )
    : 0n;
  if (d.nivelacionCentimos > 0n && reducida === null)
    avisos.add('FALTA_CIFRA_NEGOCIOS');
  else if (d.nivelacionCentimos > nivelacionMaxima)
    avisos.add('NIVELACION_EXCEDE_LIMITE');
  const minoracion = min(d.nivelacionCentimos, nivelacionMaxima);
  if (minoracion > 0n) {
    avisos.add('DOTAR_RESERVA_NIVELACION');
    nuevos.push({
      clase: 'nivelacion',
      ejercicioLimite: ejercicio + p.nivelacionAnios,
      importeCentimos: minoracion,
      diferidoCentimos: diferido(minoracion),
      descripcion: `Reserva de nivelación ${ejercicio}`,
    });
  }

  const base = antesNivelacion + adicion - minoracion;
  if (base < 0n)
    nuevos.push({
      clase: 'base_negativa',
      ejercicioLimite: null,
      importeCentimos: -base,
      diferidoCentimos: d.activarCreditos ? diferido(-base) : 0n,
      descripcion: `Base imponible negativa ${ejercicio}`,
    });

  const integra = cuotaIntegra(positivo(base), p.tramos);
  if (d.bonificacionesCentimos > integra)
    avisos.add('BONIFICACION_EXCEDE_CUOTA');
  const bonificaciones = min(d.bonificacionesCentimos, integra);
  const ajustada = integra - bonificaciones;
  const usadas = aplicarSaldos(
    vivos('deduccion'),
    mulDivRound(ajustada, p.deduccionesLimiteBps, BPS),
  );
  movimientos.push(...usadas);
  const deducciones = suma(usadas, (m) => m.importeCentimos);
  const liquida = ajustada - deducciones;
  if (e.retencionesCentimos < 0n) avisos.add('PAGOS_A_CUENTA_DESCUADRADOS');
  // Crédito reconocido en el mayor que ya no se podrá aplicar.
  if (
    anteriores.some(
      (s) =>
        s.clase !== 'nivelacion' &&
        s.diferidoCentimos > 0n &&
        s.ejercicioLimite !== null &&
        s.ejercicioLimite < ejercicio,
    )
  )
    avisos.add('CREDITO_FISCAL_CADUCADO');

  const gastoDiferido = suma(
    diferidosPorCuenta(movimientos, nuevos),
    (x) => -x.importeCentimos,
  );
  const gasto = liquida + gastoDiferido;
  const sobreResultado = (x: bigint) =>
    e.resultadoAntesImpuestosCentimos > 0n
      ? mulDivRound(x, BPS, e.resultadoAntesImpuestosCentimos)
      : null;
  return {
    resultadoAntesImpuestosCentimos: e.resultadoAntesImpuestosCentimos,
    ajustes: e.ajustes,
    permanentesCentimos: permanentes,
    temporariasCentimos: temporarias,
    basePreviaCentimos: basePrevia,
    capitalizacion: {
      derechoCentimos: derecho,
      limiteCentimos: topeCapitalizacion,
      aplicadaCentimos: capitalizacion,
    },
    basesNegativas: {
      limiteCentimos: topeBin,
      compensadasCentimos: compensado,
    },
    nivelacion: {
      empresaReducidaDimension: reducida,
      maximaCentimos: nivelacionMaxima,
      minoracionCentimos: minoracion,
      adicionCentimos: adicion,
    },
    baseImponibleCentimos: base,
    cuotaIntegraCentimos: integra,
    bonificacionesCentimos: bonificaciones,
    deduccionesCentimos: deducciones,
    cuotaLiquidaCentimos: liquida,
    retencionesCentimos: e.retencionesCentimos,
    fraccionadosCentimos: e.fraccionadosCentimos,
    cuotaDiferencialCentimos: cuotaDiferencial(
      liquida,
      e.retencionesCentimos,
      e.fraccionadosCentimos,
    ),
    gastoDiferidoCentimos: gastoDiferido,
    gastoImpuestoCentimos: gasto,
    resultadoDespuesImpuestosCentimos:
      e.resultadoAntesImpuestosCentimos - gasto,
    tipoEfectivo: {
      contableBps: sobreResultado(gasto),
      cajaBps: sobreResultado(liquida),
    },
    movimientos,
    nuevosSaldos: nuevos,
    avisos: [...avisos].sort(),
  };
}
export type LiquidacionIs = ReturnType<typeof liquidarSociedades>;

/* ───────────────────────────── asientos ───────────────────────────── */

export const CUENTAS_SOCIEDADES = {
  corriente: '6300',
  diferido: '6301',
  pagosACuenta: '4730',
  acreedora: '4752',
  deudora: '4709',
  activoTemporarias: '4740',
  activoDeducciones: '4742',
  activoPerdidas: '4745',
  pasivoTemporarias: '4790',
} as const;

/** Importe con signo: debe (+) o haber (−). */
export interface ApunteIs {
  cuenta: string;
  importeCentimos: bigint;
}

const CUENTA_DIFERIDO: Partial<Record<ClaseSaldoFiscal, [string, bigint]>> = {
  temporaria_deducible: [CUENTAS_SOCIEDADES.activoTemporarias, 1n],
  base_negativa: [CUENTAS_SOCIEDADES.activoPerdidas, 1n],
  deduccion: [CUENTAS_SOCIEDADES.activoDeducciones, 1n],
  temporaria_imponible: [CUENTAS_SOCIEDADES.pasivoTemporarias, -1n],
  nivelacion: [CUENTAS_SOCIEDADES.pasivoTemporarias, -1n],
};

/** Variación de los activos (debe) y pasivos (haber) por impuesto diferido. */
function diferidosPorCuenta(
  movimientos: readonly MovimientoSaldo[],
  nuevos: readonly NuevoSaldoFiscal[],
): ApunteIs[] {
  const netos = new Map<string, bigint>();
  const sumar = (clase: ClaseSaldoFiscal, importe: bigint) => {
    const c = CUENTA_DIFERIDO[clase];
    if (c) netos.set(c[0], (netos.get(c[0]) ?? 0n) + importe * c[1]);
  };
  for (const n of nuevos) sumar(n.clase, n.diferidoCentimos);
  for (const m of movimientos) sumar(m.clase, -m.diferidoCentimos);
  return [...netos].map(([cuenta, importeCentimos]) => ({
    cuenta,
    importeCentimos,
  }));
}

/**
 * Asiento anual, antes de la regularización. El corriente se lleva a la cuota
 * líquida descontando lo ya devengado cada mes (6300 a 4752), los pagos a
 * cuenta se saldan y queda la cuota diferencial en 4752 o en 4709.
 */
export function asientoImpuestoAnual(
  l: LiquidacionIs,
  contable: {
    /** Neto deudor de 6300 en el ejercicio. */
    devengadoCentimos: bigint;
    /** Neto deudor de cada cuenta 473. */
    pagosACuenta: readonly { cuenta: string; netoDeudorCentimos: bigint }[];
  },
): ApunteIs[] {
  const c = CUENTAS_SOCIEDADES;
  const { devengadoCentimos: devengado } = contable;
  const diferencial = l.cuotaDiferencialCentimos;
  return [
    {
      cuenta: c.corriente,
      importeCentimos: l.cuotaLiquidaCentimos - devengado,
    },
    { cuenta: c.diferido, importeCentimos: l.gastoDiferidoCentimos },
    ...diferidosPorCuenta(l.movimientos, l.nuevosSaldos),
    ...contable.pagosACuenta.map((p) => ({
      cuenta: p.cuenta,
      importeCentimos: -p.netoDeudorCentimos,
    })),
    {
      cuenta: c.acreedora,
      importeCentimos: devengado - positivo(diferencial),
    },
    { cuenta: c.deudora, importeCentimos: positivo(-diferencial) },
  ].filter((a) => a.importeCentimos !== 0n);
}

/** Ingreso o devolución del 200; un fraccionado siempre es un pago a cuenta. */
export const asientoPagoSociedades = (
  modelo: '200' | '202',
  importe: bigint,
  cuentaTesoreria: string,
): ApunteIs[] => [
  {
    cuenta:
      modelo === '202'
        ? CUENTAS_SOCIEDADES.pagosACuenta
        : importe > 0n
          ? CUENTAS_SOCIEDADES.acreedora
          : CUENTAS_SOCIEDADES.deudora,
    importeCentimos: importe,
  },
  { cuenta: cuentaTesoreria, importeCentimos: -importe },
];

/**
 * Impuesto devengado hasta un mes para el cierre mensual. Las temporarias no
 * cambian el gasto total (corriente más diferido): se separan al cerrar el año.
 */
export const provisionImpuesto = (
  resultadoAntesImpuestosCentimos: bigint,
  permanentesCentimos: bigint,
  tramos: readonly TramoIs[],
) =>
  cuotaIntegra(
    positivo(resultadoAntesImpuestosCentimos + permanentesCentimos),
    tramos,
  );

/* ──────────────────────── pagos fraccionados ──────────────────────── */

export const PERIODOS_FRACCIONADO = ['1P', '2P', '3P'] as const;
export type PeriodoFraccionado = (typeof PERIODOS_FRACCIONADO)[number];
/** Último mes que abarca cada pago en un ejercicio natural. */
export const MES_FRACCIONADO: Record<PeriodoFraccionado, number> = {
  '1P': 3,
  '2P': 9,
  '3P': 11,
};

export interface ParametrosFraccionado {
  umbralBaseCentimos: bigint;
  opcionBase: boolean;
  cuotaBps: bigint;
  baseBps: bigint;
  umbralMinimoCentimos: bigint;
  minimoBps: bigint;
  cifraNegociosAnteriorCentimos: bigint | null;
}

/** Nula si falta la cifra de negocios anterior y nadie optó por la base. */
export function modalidadPagoFraccionado(
  p: ParametrosFraccionado,
): 'cuota' | 'base' | null {
  if (p.opcionBase) return 'base';
  if (p.cifraNegociosAnteriorCentimos === null) return null;
  return p.cifraNegociosAnteriorCentimos > p.umbralBaseCentimos
    ? 'base'
    : 'cuota';
}

export function pagoFraccionado(e: {
  parametros: ParametrosFraccionado;
  /** Cuota del último ejercicio declarado, neta de deducciones y retenciones. */
  cuotaReferenciaCentimos: bigint | null;
  baseAcumuladaCentimos: bigint;
  resultadoAcumuladoCentimos: bigint;
  retencionesCentimos: bigint;
  anterioresCentimos: bigint;
}) {
  const { parametros: p } = e;
  const modalidad = modalidadPagoFraccionado(p);
  const avisos: string[] = [];
  let importe = 0n;
  let minimo = 0n;
  if (modalidad === null) avisos.push('FALTA_CIFRA_NEGOCIOS');
  else if (modalidad === 'cuota') {
    if (e.cuotaReferenciaCentimos === null)
      avisos.push('FALTA_CUOTA_REFERENCIA');
    else
      importe = mulDivRound(
        positivo(e.cuotaReferenciaCentimos),
        p.cuotaBps,
        BPS,
      );
  } else {
    importe = positivo(
      mulDivRound(positivo(e.baseAcumuladaCentimos), p.baseBps, BPS) -
        e.retencionesCentimos -
        e.anterioresCentimos,
    );
    if (
      p.cifraNegociosAnteriorCentimos !== null &&
      p.cifraNegociosAnteriorCentimos >= p.umbralMinimoCentimos
    )
      minimo = positivo(
        mulDivRound(positivo(e.resultadoAcumuladoCentimos), p.minimoBps, BPS) -
          e.anterioresCentimos,
      );
    importe = max(importe, minimo);
  }
  return {
    modalidad,
    minimoCentimos: minimo,
    importeCentimos: importe,
    avisos,
  };
}

/* ─────────────────────────── Modelo 200 ─────────────────────────── */

/**
 * Casillas principales del 200. La numeración depende de la orden de cada
 * campaña: es orientativa hasta que la asesoría la valide.
 */
export function casillas200(
  l: LiquidacionIs,
  fraccionados: Partial<Record<PeriodoFraccionado, bigint>>,
) {
  const correcciones = l.ajustes.map((a) => a.importeCentimos);
  const filas: [string, string, bigint][] = [
    [
      '00501',
      'Resultado de la cuenta de pérdidas y ganancias',
      l.resultadoDespuesImpuestosCentimos,
    ],
    [
      l.gastoImpuestoCentimos < 0n ? '00302' : '00301',
      'Corrección por Impuesto sobre Sociedades',
      abs(l.gastoImpuestoCentimos),
    ],
    ['00417', 'Aumentos', suma(correcciones, positivo)],
    ['00418', 'Disminuciones', suma(correcciones, (x) => positivo(-x))],
    ['01032', 'Reserva de capitalización', l.capitalizacion.aplicadaCentimos],
    [
      '00547',
      'Compensación de bases imponibles negativas',
      l.basesNegativas.compensadasCentimos,
    ],
    [
      '01033',
      'Reserva de nivelación: minoración',
      l.nivelacion.minoracionCentimos,
    ],
    ['01034', 'Reserva de nivelación: adición', l.nivelacion.adicionCentimos],
    ['00552', 'Base imponible', l.baseImponibleCentimos],
    ['00562', 'Cuota íntegra', l.cuotaIntegraCentimos],
    ['00592', 'Cuota líquida positiva', l.cuotaLiquidaCentimos],
    ['00595', 'Retenciones e ingresos a cuenta', l.retencionesCentimos],
    ['00601', 'Primer pago fraccionado', fraccionados['1P'] ?? 0n],
    ['00603', 'Segundo pago fraccionado', fraccionados['2P'] ?? 0n],
    ['00605', 'Tercer pago fraccionado', fraccionados['3P'] ?? 0n],
    ['00611', 'Cuota diferencial', l.cuotaDiferencialCentimos],
  ];
  return filas.map(([casilla, concepto, importeCentimos]) => ({
    casilla,
    concepto,
    importeCentimos,
  }));
}

/* ───────────────────────────── alertas ───────────────────────────── */

export const CODIGOS_ALERTA_SOCIEDADES = [
  'sin_parametros',
  'plazo_vencido',
  'vencimiento_proximo',
  'sin_fecha_limite',
  'desfasado',
  'fraccionado_insuficiente',
  'ajustes_sin_decidir',
  'pendiente_presentar',
  'pendiente_pago',
] as const;
export interface AlertaSociedades {
  codigo: (typeof CODIGOS_ALERTA_SOCIEDADES)[number];
  severidad: (typeof SEVERIDADES_ALERTA_CIERRE)[number];
  detalle: string;
  /** Modelo y periodo a los que se refiere. */
  referencias: string[];
}
export interface EstadoModeloIs {
  modelo: '200' | '202';
  periodo: string;
  terminado: boolean;
  limite: string | null;
  diasRestantes: number | null;
  estado: 'sin_preparar' | 'revisado' | 'presentado';
  importeCentimos: bigint | null;
  pagado: boolean;
  desfasado: boolean;
  insuficienteCentimos: bigint;
}

/** Alertas del impuesto en un ejercicio. Se calculan al consultar. */
export function alertasSociedades(p: {
  conParametros: boolean;
  diasAviso: number;
  modelos: readonly EstadoModeloIs[];
  ajustesSinDecidir: number;
}): AlertaSociedades[] {
  if (!p.conParametros)
    return [
      {
        codigo: 'sin_parametros',
        severidad: 'aviso',
        detalle:
          'Faltan los parámetros del Impuesto sobre Sociedades del ejercicio',
        referencias: [],
      },
    ];
  const salida: AlertaSociedades[] = [];
  const anotar = (
    codigo: AlertaSociedades['codigo'],
    severidad: AlertaSociedades['severidad'],
    detalle: string,
    cumple: (m: EstadoModeloIs) => boolean,
  ) => {
    const referencias = p.modelos
      .filter(cumple)
      .map((m) => `${m.modelo} · ${m.periodo}`);
    if (referencias.length)
      salida.push({ codigo, severidad, detalle, referencias });
  };
  const pendiente = (m: EstadoModeloIs) => m.estado !== 'presentado';
  anotar(
    'plazo_vencido',
    'critica',
    'Modelos sin presentar con el plazo vencido',
    (m) => pendiente(m) && m.diasRestantes !== null && m.diasRestantes < 0,
  );
  anotar(
    'vencimiento_proximo',
    'aviso',
    `Modelos sin presentar que vencen en ${p.diasAviso} días o menos`,
    (m) =>
      pendiente(m) &&
      m.diasRestantes !== null &&
      m.diasRestantes >= 0 &&
      m.diasRestantes <= p.diasAviso,
  );
  // Un 202 presentado que se queda corto ya tiene su propia alerta.
  anotar(
    'desfasado',
    'critica',
    'El mayor o los ajustes han cambiado desde que se cerró el modelo',
    (m) => m.desfasado && (m.modelo === '200' || pendiente(m)),
  );
  anotar(
    'fraccionado_insuficiente',
    'aviso',
    'Pagos fraccionados por debajo de lo que resultaría hoy',
    (m) => m.insuficienteCentimos > 0n,
  );
  if (p.ajustesSinDecidir > 0)
    salida.push({
      codigo: 'ajustes_sin_decidir',
      severidad: 'aviso',
      detalle: `Ajustes fiscales propuestos y sin decidir: ${p.ajustesSinDecidir}`,
      referencias: [],
    });
  anotar(
    'pendiente_pago',
    'aviso',
    'Modelos presentados sin su pago o cobro contabilizado',
    (m) => !pendiente(m) && !m.pagado && (m.importeCentimos ?? 0n) !== 0n,
  );
  anotar(
    'pendiente_presentar',
    'info',
    'Modelos cerrados: debe presentarlos otra persona',
    (m) => m.estado === 'revisado',
  );
  anotar(
    'sin_fecha_limite',
    'info',
    'Modelos sin fecha límite en los parámetros',
    (m) => pendiente(m) && m.limite === null,
  );
  return salida;
}

/* ──────────────────────────── entradas Zod ──────────────────────────── */

const CENTIMOS = /^-?(0|[1-9]\d{0,13})$/;
const centimos = z.string().regex(CENTIMOS, 'Céntimos: entero en texto');
const noNegativo = z
  .string()
  .regex(/^(0|[1-9]\d{0,13})$/, 'Céntimos: entero no negativo en texto');
/** Los refinamientos también corren sobre textos que ya han fallado. */
const aBigInt = (v: string) => (CENTIMOS.test(v) ? BigInt(v) : 0n);
const fecha = z.string().date();
const texto = (tope: number) => z.string().trim().min(3).max(tope);
const puntos = z.number().int().min(0).max(10_000);
const anios = z.number().int().min(0).max(20);

export const ejercicio57Schema = z.coerce.number().int().min(2000).max(2099);
export const periodoFraccionadoSchema = z.enum(PERIODOS_FRACCIONADO);

export const parametrosSociedadesSchema = z
  .object({
    tramos: z
      .array(
        z
          .object({ hastaCentimos: noNegativo.nullable(), tipoBps: puntos })
          .strict(),
      )
      .min(1)
      .max(10)
      .refine(
        (t) =>
          t.every(
            (x, i) => (x.hastaCentimos === null) === (i === t.length - 1),
          ),
        'Solo el último tramo va sin tope',
      )
      .refine(
        (t) =>
          t.every(
            (x, i) =>
              x.hastaCentimos === null ||
              aBigInt(x.hastaCentimos) >
                (i === 0 ? 0n : aBigInt(t[i - 1].hastaCentimos ?? '0')),
          ),
        'Los topes de los tramos deben crecer',
      ),
    tipoDiferidoBps: puntos,
    binLimiteBps: puntos,
    binMinimoCentimos: noNegativo,
    deduccionesLimiteBps: puntos,
    capitalizacionBps: puntos,
    capitalizacionLimiteBps: puntos,
    capitalizacionAniosMantenimiento: anios,
    capitalizacionAniosPendiente: anios,
    nivelacionBps: puntos,
    nivelacionMaximoCentimos: noNegativo,
    nivelacionAnios: anios.min(1),
    umbralReducidaDimensionCentimos: noNegativo,
    cifraNegociosAnteriorCentimos: noNegativo.nullable().default(null),
    umbralFraccionadoBaseCentimos: noNegativo,
    fraccionadoOpcionBase: z.boolean().default(false),
    fraccionadoCuotaBps: puntos,
    fraccionadoBaseBps: puntos,
    umbralFraccionadoMinimoCentimos: noNegativo,
    fraccionadoMinimoBps: puntos,
    /** Solo se usan si el 200 de referencia no está en el ERP. */
    cuotaReferencia1PCentimos: noNegativo.nullable().default(null),
    cuotaReferenciaRestoCentimos: noNegativo.nullable().default(null),
    calendario: z
      .array(
        z
          .object({
            modelo: z.enum(['200', '202']),
            periodo: z.string().regex(/^(\d{4}|[123]P)$/),
            limite: fecha,
          })
          .strict()
          .refine(
            (c) => (c.modelo === '202') === c.periodo.endsWith('P'),
            'El periodo no corresponde al modelo',
          ),
      )
      .max(4)
      .default([])
      .refine(
        (c) => new Set(c.map((x) => x.periodo)).size === c.length,
        'Plazos repetidos',
      ),
    norma: texto(240),
  })
  .strict();
export type ParametrosSociedadesInput = z.infer<
  typeof parametrosSociedadesSchema
>;

export const ajusteFiscalSchema = z
  .object({
    fecha,
    clase: z.enum(['permanente', 'temporaria']),
    importeCentimos: centimos.refine((v) => aBigInt(v) !== 0n, 'Importe nulo'),
    /** Saldo temporario que revierte. */
    saldoId: z.string().uuid().nullable().default(null),
    motivo: texto(500),
    referencia: texto(240),
  })
  .strict()
  .refine(
    (a) => a.saldoId === null || a.clase === 'temporaria',
    'Solo una diferencia temporaria revierte un saldo',
  );
export type AjusteFiscalInput = z.infer<typeof ajusteFiscalSchema>;

export const decidirAjusteFiscalSchema = z
  .object({
    estado: z.enum(['aprobada', 'rechazada', 'anulada']),
    motivo: texto(500).optional(),
  })
  .strict()
  .refine(
    (d) => d.estado === 'aprobada' || d.motivo !== undefined,
    'Rechazar o anular exige un motivo',
  );
export type DecidirAjusteFiscalInput = z.infer<
  typeof decidirAjusteFiscalSchema
>;

export const saldoFiscalSchema = z
  .object({
    clase: z.enum(CLASES_SALDO_FISCAL),
    ejercicioOrigen: z.number().int().min(1990).max(2099),
    ejercicioLimite: z
      .number()
      .int()
      .min(1990)
      .max(2119)
      .nullable()
      .default(null),
    importeCentimos: noNegativo.refine(
      (v) => aBigInt(v) !== 0n,
      'Importe nulo',
    ),
    /** Impuesto diferido ya reconocido en el mayor por este saldo. */
    diferidoCentimos: noNegativo.default('0'),
    descripcion: texto(240),
  })
  .strict()
  .refine(
    (s) => s.ejercicioLimite === null || s.ejercicioLimite >= s.ejercicioOrigen,
    'El límite no puede ser anterior al origen',
  )
  .refine(
    (s) => s.clase !== 'nivelacion' || s.ejercicioLimite !== null,
    'La reserva de nivelación necesita su ejercicio límite',
  )
  .refine(
    (s) => aBigInt(s.diferidoCentimos) <= aBigInt(s.importeCentimos),
    'El diferido no puede superar el saldo',
  )
  .refine(
    (s) =>
      !s.clase.startsWith('capitalizacion') ||
      aBigInt(s.diferidoCentimos) === 0n,
    'La reserva de capitalización no genera impuesto diferido',
  );
export type SaldoFiscalInput = z.infer<typeof saldoFiscalSchema>;

const importesDecididos = {
  incrementoFondosPropiosCentimos: noNegativo.default('0'),
  nivelacionCentimos: noNegativo.default('0'),
  bonificacionesCentimos: noNegativo.default('0'),
};
/** Las mismas decisiones viajan en la URL del borrador y en el cierre. */
export const decisionesSociedadesQuerySchema = z
  .object({
    ...importesDecididos,
    activarCreditos: z
      .enum(['true', 'false'])
      .default('false')
      .transform((v) => v === 'true'),
  })
  .strict();
export type DecisionesSociedades = z.output<
  typeof decisionesSociedadesQuerySchema
>;
const huella = z.string().regex(/^[0-9a-f]{64}$/, 'Huella no válida');
export const cerrar200Schema = z
  .object({
    ...importesDecididos,
    activarCreditos: z.boolean().default(false),
    huella,
  })
  .strict();
export type Cerrar200Input = z.infer<typeof cerrar200Schema>;
export const cerrar202Schema = z.object({ huella }).strict();
export type Cerrar202Input = z.infer<typeof cerrar202Schema>;

export const simuladorSociedadesSchema = z
  .object({
    ...importesDecididos,
    activarCreditos: z.boolean().default(false),
    ejercicio: z.number().int().min(2000).max(2099),
    /** Sustituye al resultado del mayor, p. ej. por el previsto al cierre. */
    resultadoAntesImpuestosCentimos: centimos.optional(),
  })
  .strict();
export type SimuladorSociedadesInput = z.infer<
  typeof simuladorSociedadesSchema
>;

export const conciliacionSociedadesQuerySchema = z
  .object({ mes: z.coerce.number().int().min(1).max(12).default(12) })
  .strict();
export type ConciliacionSociedadesQuery = z.infer<
  typeof conciliacionSociedadesQuerySchema
>;
export const estadoSociedadesQuerySchema = z
  .object({ diasAviso: z.coerce.number().int().min(0).max(60).default(15) })
  .strict();
export type EstadoSociedadesQuery = z.infer<typeof estadoSociedadesQuerySchema>;
export const ajustesFiscalesQuerySchema = z
  .object({ ejercicio: ejercicio57Schema })
  .strict();
export type AjustesFiscalesQuery = z.infer<typeof ajustesFiscalesQuerySchema>;
