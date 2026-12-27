/**
 * Fase 42 · Equipos: coste total, leasing frente a compra y mantenimiento
 * predictivo. Reglas puras en céntimos `bigint` y puntos básicos (pb), sin
 * base de datos ni reloj: la fecha de referencia entra como parámetro.
 *
 * - Cuadro de leasing por el sistema francés con opción de compra (174/524,
 *   intereses 6623), en aritmética racional exacta: (1 + i)^n con
 *   i = pb / 120 000 se calcula como fracción de enteros.
 * - Valor actual de una corriente de pagos descontada por meses enteros.
 * - Comprar frente a arrendar y cancelación anticipada, con la caja.
 * - Coste total y coste horario del equipo (TCO de la Fase 26 + intereses).
 * - Previsión de la próxima revisión por el ritmo de uso de los contadores.
 */
import { z } from 'zod';
import type { Transiciones } from './maquina-estados';
import { daysBetween } from './calculo';
import { mulDivRound } from './dinero';

export const ESTADOS_LEASING = ['vigente', 'cancelado'] as const;
export type EstadoLeasing = (typeof ESTADOS_LEASING)[number];
export const LEASING_TRANSITIONS: Transiciones<EstadoLeasing> = {
  vigente: ['cancelado'],
  cancelado: [],
};
export const TIPOS_ESTUDIO_LEASING = ['compra_leasing', 'cancelacion'] as const;
export type TipoEstudioLeasing = (typeof TIPOS_ESTUDIO_LEASING)[number];
export const ESTADOS_ESTUDIO_LEASING = [
  'propuesto',
  'aprobado',
  'rechazado',
] as const;
export type EstadoEstudioLeasing = (typeof ESTADOS_ESTUDIO_LEASING)[number];
export const ESTUDIO_LEASING_TRANSITIONS: Transiciones<EstadoEstudioLeasing> = {
  propuesto: ['aprobado', 'rechazado'],
  aprobado: [],
  rechazado: [],
};
export const RECOMENDACIONES_LEASING = [
  'comprar',
  'leasing',
  'cancelar',
  'mantener',
] as const;
export type RecomendacionLeasing = (typeof RECOMENDACIONES_LEASING)[number];

/** Cuentas del leasing (Anexo D del plan): largo y corto plazo e intereses. */
export const CUENTAS_FASE42 = {
  LARGO: '1740',
  CORTO: '5240',
  INTERESES: '6623',
} as const;

export const CODIGOS_ERROR_FASE42 = {
  NO_ENCONTRADO: 'LEASE_NOT_FOUND',
  REFERENCIA: 'LEASE_REFERENCE_TAKEN',
  DATOS: 'LEASE_INVALID',
  EQUIPO: 'LEASE_EQUIPMENT_INVALID',
  ENTIDAD: 'LEASE_LENDER_INVALID',
  NO_VIGENTE: 'LEASE_NOT_ACTIVE',
  SIN_PENDIENTE: 'LEASE_NOTHING_PENDING',
  ESTUDIO_NO_ENCONTRADO: 'LEASE_STUDY_NOT_FOUND',
  ESTUDIO_ESTADO: 'LEASE_STUDY_INVALID_STATE',
  ESTUDIO_ABIERTO: 'LEASE_STUDY_OPEN',
  ESTUDIO_DESFASADO: 'LEASE_STUDY_STALE',
  POLIZA: 'FLEET_POLICY_NOT_FOUND',
  ALCANCE: 'LEASE_SCOPE_RESTRICTED',
  RANGO: 'EQUIPMENT_COST_RANGE_INVALID',
} as const;

export class ErrorFase42 extends Error {
  constructor(
    readonly code: (typeof CODIGOS_ERROR_FASE42)[keyof typeof CODIGOS_ERROR_FASE42],
    message: string,
  ) {
    super(message);
    this.name = 'ErrorFase42';
  }
}

const fallo = (message: string) =>
  new ErrorFase42(CODIGOS_ERROR_FASE42.DATOS, message);

/** 12 meses × 10 000 pb: el tipo mensual es pb / BASE_MENSUAL. */
const BASE_MENSUAL = 120_000n;
/** Tope de plazo: 30 años de cuotas mensuales. */
export const PLAZO_MAXIMO_MESES = 360;

/* ─────────────────────────── fechas ─────────────────────────── */

/** Suma meses a una fecha de día ≤ 28 (el día de pago nunca se desborda). */
export function sumarMeses42(iso: string, meses: number): string {
  const total = Number(iso.slice(0, 4)) * 12 + Number(iso.slice(5, 7)) - 1;
  const t = total + meses;
  const y = Math.floor(t / 12);
  const m = (t % 12) + 1;
  return `${String(y).padStart(4, '0')}-${String(m).padStart(2, '0')}-${iso.slice(8, 10)}`;
}

/** Meses enteros cumplidos de `desde` a `hasta` (0 si `hasta` ≤ `desde`). */
export function mesesEnteros(desde: string, hasta: string): number {
  if (hasta <= desde) return 0;
  const m =
    (Number(hasta.slice(0, 4)) - Number(desde.slice(0, 4))) * 12 +
    Number(hasta.slice(5, 7)) -
    Number(desde.slice(5, 7)) -
    (Number(hasta.slice(8, 10)) < Number(desde.slice(8, 10)) ? 1 : 0);
  return Math.max(m, 0);
}

/* ─────────────────────────── cuadro de leasing ─────────────────────────── */

export interface CondicionesLeasing {
  principal: bigint;
  /** Tipo nominal anual en puntos básicos (450 = 4,50 %). */
  tipoPb: number;
  plazoMeses: number;
  /** Opción de compra, pagada con la última cuota. */
  opcionCompra: bigint;
  fechaPrimeraCuota: string;
}

function validarCondiciones(c: CondicionesLeasing) {
  if (c.principal <= 0n) throw fallo('El principal debe ser positivo');
  if (c.opcionCompra < 0n || c.opcionCompra >= c.principal)
    throw fallo('La opción de compra va de 0 al principal (sin llegar)');
  if (
    !Number.isInteger(c.plazoMeses) ||
    c.plazoMeses < 1 ||
    c.plazoMeses > PLAZO_MAXIMO_MESES
  )
    throw fallo(`El plazo va de 1 a ${PLAZO_MAXIMO_MESES} meses`);
  if (!Number.isInteger(c.tipoPb) || c.tipoPb < 0 || c.tipoPb > 10_000)
    throw fallo('El tipo va de 0 a 10 000 pb');
  if (Number(c.fechaPrimeraCuota.slice(8, 10)) > 28)
    throw fallo('El día de pago de las cuotas no puede pasar del 28');
}

/**
 * Cuota constante del sistema francés con valor residual V:
 * c = (P·Aⁿ − V·Bⁿ)·r / (B·(Aⁿ − Bⁿ)), con A = B + r y B = 120 000.
 * Sin interés, (P − V) / n. Redondeo half-up al céntimo.
 */
export function cuotaLeasing(c: CondicionesLeasing): bigint {
  validarCondiciones(c);
  const n = BigInt(c.plazoMeses);
  const r = BigInt(c.tipoPb);
  if (r === 0n) return mulDivRound(c.principal - c.opcionCompra, 1n, n);
  const an = (BASE_MENSUAL + r) ** n;
  const bn = BASE_MENSUAL ** n;
  return mulDivRound(
    c.principal * an - c.opcionCompra * bn,
    r,
    BASE_MENSUAL * (an - bn),
  );
}

export interface FilaCuadro {
  numero: number;
  /** `cancelacion`: pago del capital vivo con la comisión (importe − capital). */
  tipo: 'cuota' | 'opcion' | 'cancelacion';
  fecha: string;
  importe: bigint;
  intereses: bigint;
  capital: bigint;
  /** Capital vivo tras el pago. */
  pendiente: bigint;
}

export interface CuadroLeasing {
  cuota: bigint;
  filas: FilaCuadro[];
  totalIntereses: bigint;
  totalPagos: bigint;
}

/**
 * Cuadro completo: intereses sobre el capital vivo (half-up), la última cuota
 * absorbe el redondeo y deja exactamente la opción de compra, que cierra el
 * cuadro en la misma fecha.
 */
export function cuadroLeasing(c: CondicionesLeasing): CuadroLeasing {
  const cuota = cuotaLeasing(c);
  const r = BigInt(c.tipoPb);
  const filas: FilaCuadro[] = [];
  let pendiente = c.principal;
  let totalIntereses = 0n;
  // Importes ínfimos para el plazo: el redondeo de la cuota al céntimo
  // amortizaría de más (o nada) antes de la última cuota.
  const demasiadoPequeno = () =>
    fallo('El importe es demasiado pequeño para ese plazo');
  if (cuota <= 0n) throw demasiadoPequeno();
  for (let k = 1; k <= c.plazoMeses; k++) {
    const intereses = mulDivRound(pendiente, r, BASE_MENSUAL);
    const capital =
      k === c.plazoMeses ? pendiente - c.opcionCompra : cuota - intereses;
    if (capital < 0n || pendiente - capital < c.opcionCompra)
      throw demasiadoPequeno();
    pendiente -= capital;
    totalIntereses += intereses;
    filas.push({
      numero: k,
      tipo: 'cuota',
      fecha: sumarMeses42(c.fechaPrimeraCuota, k - 1),
      importe: capital + intereses,
      intereses,
      capital,
      pendiente,
    });
  }
  if (c.opcionCompra > 0n)
    filas.push({
      numero: c.plazoMeses + 1,
      tipo: 'opcion',
      fecha: filas[filas.length - 1]!.fecha,
      importe: c.opcionCompra,
      intereses: 0n,
      capital: c.opcionCompra,
      pendiente: 0n,
    });
  return {
    cuota,
    filas,
    totalIntereses,
    totalPagos: c.principal + totalIntereses,
  };
}

export interface SituacionLeasing {
  /** Capital vivo tras los pagos con fecha ≤ la de referencia. */
  capitalVivo: bigint;
  /** Capital que vence en los 12 meses siguientes (5240). */
  cortoPlazo: bigint;
  /** Resto del capital vivo (1740). */
  largoPlazo: bigint;
  cuotasPendientes: number;
  pagosPendientes: bigint;
  interesesPendientes: bigint;
  proximaCuota: { fecha: string; importe: bigint } | null;
}

/** Situación del leasing a una fecha: vivo, corto y largo plazo, pendiente. */
export function situacionLeasing(
  cuadro: CuadroLeasing,
  principal: bigint,
  fecha: string,
): SituacionLeasing {
  // Misma fecha un año después; como cota de texto vale aunque el día no exista.
  const fin = sumarMeses42(fecha, 12);
  let capitalVivo = principal;
  let cortoPlazo = 0n;
  let pagosPendientes = 0n;
  let interesesPendientes = 0n;
  let cuotasPendientes = 0;
  let proximaCuota: SituacionLeasing['proximaCuota'] = null;
  for (const f of cuadro.filas) {
    if (f.fecha <= fecha) {
      capitalVivo -= f.capital;
      continue;
    }
    if (f.tipo === 'cuota') cuotasPendientes++;
    pagosPendientes += f.importe;
    interesesPendientes += f.intereses;
    if (f.fecha <= fin) cortoPlazo += f.capital;
    proximaCuota ??= { fecha: f.fecha, importe: f.importe };
  }
  return {
    capitalVivo,
    cortoPlazo,
    largoPlazo: capitalVivo - cortoPlazo,
    cuotasPendientes,
    pagosPendientes,
    interesesPendientes,
    proximaCuota,
  };
}

/**
 * Cuadro de un leasing cancelado: los pagos hasta la fecha de cancelación y,
 * ese día, el pago del capital vivo más la comisión (`coste`).
 */
export function cuadroCancelado(
  cuadro: CuadroLeasing,
  principal: bigint,
  fecha: string,
  coste: bigint,
): CuadroLeasing {
  const filas = cuadro.filas.filter((f) => f.fecha <= fecha);
  const vivo = filas.reduce((s, f) => s - f.capital, principal);
  if (vivo > 0n)
    filas.push({
      numero: filas.length + 1,
      tipo: 'cancelacion',
      fecha,
      importe: coste,
      intereses: 0n,
      capital: vivo,
      pendiente: 0n,
    });
  const totalIntereses = filas.reduce((s, f) => s + f.intereses, 0n);
  return {
    cuota: cuadro.cuota,
    filas,
    totalIntereses,
    totalPagos: filas.reduce((s, f) => s + f.importe, 0n),
  };
}

/** Intereses de las cuotas con fecha en [desde, hasta] (gasto 6623 del periodo). */
export function interesesPeriodo(
  cuadro: CuadroLeasing,
  desde: string,
  hasta: string,
): bigint {
  return cuadro.filas
    .filter((f) => f.fecha >= desde && f.fecha <= hasta)
    .reduce((s, f) => s + f.intereses, 0n);
}

/* ─────────────────────────── valor actual ─────────────────────────── */

/**
 * Valor actual a `fecha` de los pagos posteriores, descontados por meses
 * enteros al tipo anual `tasaPb`: Σ importe·Bᵐ / Dᵐ con D = B + tasa,
 * sumado con denominador común Dᴹ y redondeado una sola vez.
 */
export function valorActual(
  pagos: readonly { fecha: string; importe: bigint }[],
  fecha: string,
  tasaPb: number,
): bigint {
  if (!Number.isInteger(tasaPb) || tasaPb < 0 || tasaPb > 10_000)
    throw fallo('La tasa de descuento va de 0 a 10 000 pb');
  const futuros = pagos
    .filter((p) => p.fecha > fecha)
    .map((p) => ({ m: BigInt(mesesEnteros(fecha, p.fecha)), i: p.importe }));
  if (futuros.length === 0) return 0n;
  const d = BASE_MENSUAL + BigInt(tasaPb);
  const M = futuros.reduce((a, p) => (p.m > a ? p.m : a), 0n);
  const numerador = futuros.reduce(
    (s, p) => s + p.i * BASE_MENSUAL ** p.m * d ** (M - p.m),
    0n,
  );
  return mulDivRound(numerador, 1n, d ** M);
}

/* ─────────────────────── comprar frente a arrendar ─────────────────────── */

export interface Caja {
  disponible: bigint;
  /** Colchón mínimo que debe quedar tras pagar. */
  colchon: bigint;
}

export interface EstudioCompra {
  cuota: bigint;
  totalPagosLeasing: bigint;
  interesesLeasing: bigint;
  valorActualLeasing: bigint;
  costeCompra: bigint;
  /** VA del leasing − precio: positivo, comprar al contado sale más barato. */
  ventajaCompra: bigint;
  cajaTrasCompra: bigint;
  cajaSuficiente: boolean;
  recomendacion: 'comprar' | 'leasing';
  motivos: string[];
}

/**
 * Comprar al contado con la caja frente a financiar con leasing: el coste de
 * oportunidad de la caja es la tasa de descuento. Sin caja por encima del
 * colchón, leasing aunque comprar salga más barato.
 */
export function estudioCompraLeasing(p: {
  precioContado: bigint;
  leasing: CondicionesLeasing;
  fecha: string;
  tasaDescuentoPb: number;
  caja: Caja;
}): EstudioCompra {
  if (p.precioContado <= 0n)
    throw fallo('El precio al contado debe ser positivo');
  if (p.caja.disponible < 0n || p.caja.colchon < 0n)
    throw fallo('Caja y colchón no pueden ser negativos');
  if (p.leasing.fechaPrimeraCuota <= p.fecha)
    throw fallo('La primera cuota debe ser posterior a la fecha del estudio');
  const cuadro = cuadroLeasing(p.leasing);
  const va = valorActual(cuadro.filas, p.fecha, p.tasaDescuentoPb);
  const ventaja = va - p.precioContado;
  const cajaTras = p.caja.disponible - p.precioContado;
  const suficiente = cajaTras >= p.caja.colchon;
  const motivos: string[] = [];
  if (!suficiente)
    motivos.push('Comprar dejaría la caja por debajo del colchón mínimo');
  motivos.push(
    ventaja > 0n
      ? 'El valor actual de las cuotas supera el precio al contado'
      : 'El valor actual de las cuotas no supera el precio al contado',
  );
  return {
    cuota: cuadro.cuota,
    totalPagosLeasing: cuadro.totalPagos,
    interesesLeasing: cuadro.totalIntereses,
    valorActualLeasing: va,
    costeCompra: p.precioContado,
    ventajaCompra: ventaja,
    cajaTrasCompra: cajaTras,
    cajaSuficiente: suficiente,
    recomendacion: suficiente && ventaja > 0n ? 'comprar' : 'leasing',
    motivos,
  };
}

/* ─────────────────────── cancelación anticipada ─────────────────────── */

export interface EstudioCancelacion {
  capitalVivo: bigint;
  comision: bigint;
  costeCancelar: bigint;
  pagosPendientes: bigint;
  interesesEvitados: bigint;
  valorActualContinuar: bigint;
  /** VA de seguir pagando − coste de cancelar hoy: positivo, cancelar ahorra. */
  ahorro: bigint;
  cajaTrasCancelar: bigint;
  cajaSuficiente: boolean;
  recomendacion: 'cancelar' | 'mantener';
  motivos: string[];
}

/**
 * Cancelar hoy (capital vivo + comisión sobre él) frente a seguir pagando las
 * cuotas y la opción, descontadas a la rentabilidad de la caja.
 */
export function estudioCancelacion(p: {
  cuadro: CuadroLeasing;
  principal: bigint;
  fecha: string;
  comisionPb: number;
  tasaDescuentoPb: number;
  caja: Caja;
}): EstudioCancelacion {
  if (
    !Number.isInteger(p.comisionPb) ||
    p.comisionPb < 0 ||
    p.comisionPb > 1000
  )
    throw fallo('La comisión de cancelación va de 0 a 1 000 pb');
  if (p.caja.disponible < 0n || p.caja.colchon < 0n)
    throw fallo('Caja y colchón no pueden ser negativos');
  const s = situacionLeasing(p.cuadro, p.principal, p.fecha);
  if (s.capitalVivo <= 0n)
    throw new ErrorFase42(
      CODIGOS_ERROR_FASE42.SIN_PENDIENTE,
      'El leasing no tiene capital vivo a esa fecha',
    );
  const comision = mulDivRound(s.capitalVivo, BigInt(p.comisionPb), 10_000n);
  const coste = s.capitalVivo + comision;
  const va = valorActual(p.cuadro.filas, p.fecha, p.tasaDescuentoPb);
  const ahorro = va - coste;
  const cajaTras = p.caja.disponible - coste;
  const suficiente = cajaTras >= p.caja.colchon;
  const motivos: string[] = [];
  if (!suficiente)
    motivos.push('Cancelar dejaría la caja por debajo del colchón mínimo');
  motivos.push(
    ahorro > 0n
      ? 'Cancelar cuesta menos que el valor actual de lo que queda por pagar'
      : 'Seguir pagando cuesta menos que cancelar hoy',
  );
  return {
    capitalVivo: s.capitalVivo,
    comision,
    costeCancelar: coste,
    pagosPendientes: s.pagosPendientes,
    interesesEvitados: s.interesesPendientes,
    valorActualContinuar: va,
    ahorro,
    cajaTrasCancelar: cajaTras,
    cajaSuficiente: suficiente,
    recomendacion: suficiente && ahorro > 0n ? 'cancelar' : 'mantener',
    motivos,
  };
}

/* ─────────────────────── coste total del equipo ─────────────────────── */

export interface CosteTotalEquipo {
  amortizacion: bigint;
  mantenimiento: bigint;
  combustible: bigint;
  seguro: bigint;
  otros: bigint;
  interesesLeasing: bigint;
  total: bigint;
  /** Céntimos por hora trabajada; null sin horas. */
  costeHora: bigint | null;
  /** Coste horario con el margen, para imputar a obra y ofertar (68). */
  tarifaConMargen: bigint | null;
}

/**
 * Coste total del equipo en el periodo: el TCO de la Fase 26 (amortización
 * contabilizada, mantenimiento, combustible, seguro y otros) más los
 * intereses del leasing. El capital de las cuotas no se suma: ya está en la
 * amortización del activo. Horas en centésimas.
 */
export function costeTotalEquipo(p: {
  amortizacion: bigint;
  mantenimiento: bigint;
  combustible: bigint;
  seguro: bigint;
  otros: bigint;
  interesesLeasing: bigint;
  horasCentesimas: bigint;
  margenPb: number;
}): CosteTotalEquipo {
  const partes = [
    p.amortizacion,
    p.mantenimiento,
    p.combustible,
    p.seguro,
    p.otros,
    p.interesesLeasing,
  ];
  if (partes.some((x) => x < 0n) || p.horasCentesimas < 0n)
    throw fallo('Costes y horas no pueden ser negativos');
  if (!Number.isInteger(p.margenPb) || p.margenPb < 0 || p.margenPb > 10_000)
    throw fallo('El margen va de 0 a 10 000 pb');
  const total = partes.reduce((s, x) => s + x, 0n);
  const costeHora =
    p.horasCentesimas > 0n ? mulDivRound(total, 100n, p.horasCentesimas) : null;
  return {
    amortizacion: p.amortizacion,
    mantenimiento: p.mantenimiento,
    combustible: p.combustible,
    seguro: p.seguro,
    otros: p.otros,
    interesesLeasing: p.interesesLeasing,
    total,
    costeHora,
    tarifaConMargen:
      costeHora === null
        ? null
        : mulDivRound(costeHora, 10_000n + BigInt(p.margenPb), 10_000n),
  };
}

/* ─────────────────────── mantenimiento predictivo ─────────────────────── */

/**
 * Ritmo de uso en centésimas por día: (última − primera lectura) / días entre
 * ellas. Null con menos de dos lecturas en fechas distintas.
 */
export function ritmoUso(
  lecturas: readonly { fecha: string; valor: bigint }[],
): bigint | null {
  if (lecturas.length < 2) return null;
  const orden = [...lecturas].sort((a, b) =>
    a.fecha === b.fecha ? 0 : a.fecha < b.fecha ? -1 : 1,
  );
  const a = orden[0]!;
  const b = orden[orden.length - 1]!;
  const dias = daysBetween(a.fecha, b.fecha);
  if (dias <= 0 || b.valor < a.valor) return null;
  return mulDivRound(b.valor - a.valor, 1n, BigInt(dias));
}

export interface PrevisionCriterio {
  criterio: 'horas' | 'km' | 'ciclos' | 'calendario';
  /** Centésimas que faltan (días en calendario); negativo, vencido. */
  restante: bigint;
  fechaPrevista: string | null;
}

/**
 * Próxima revisión de un plan: por cada criterio de uso, lo que falta entre
 * el ritmo diario; por calendario, la última fecha más la periodicidad. Manda
 * la fecha más temprana. Contadores en centésimas.
 */
export function previsionRevision(p: {
  hoy: string;
  periodicidadDias?: number | null;
  ultimaFecha?: string | null;
  usos: readonly {
    criterio: 'horas' | 'km' | 'ciclos';
    intervalo: bigint;
    ultima: bigint;
    actual: bigint;
    ritmoDia: bigint | null;
  }[];
}): {
  criterios: PrevisionCriterio[];
  fechaPrevista: string | null;
  vencido: boolean;
} {
  const criterios: PrevisionCriterio[] = [];
  for (const u of p.usos) {
    const restante = u.ultima + u.intervalo - u.actual;
    let fecha: string | null = null;
    if (restante <= 0n) fecha = p.hoy;
    else if (u.ritmoDia !== null && u.ritmoDia > 0n) {
      const dias = (restante + u.ritmoDia - 1n) / u.ritmoDia;
      // Más allá del horizonte no hay previsión útil (ni fecha representable).
      if (dias <= HORIZONTE_DIAS) fecha = sumarDias42(p.hoy, Number(dias));
    }
    criterios.push({ criterio: u.criterio, restante, fechaPrevista: fecha });
  }
  if (p.periodicidadDias) {
    // Sin revisión previa, vence ya (misma regla que el preventivo, eam.ts).
    const fecha = p.ultimaFecha
      ? sumarDias42(p.ultimaFecha, p.periodicidadDias)
      : p.hoy;
    criterios.push({
      criterio: 'calendario',
      restante: BigInt(daysBetween(p.hoy, fecha)),
      fechaPrevista: fecha < p.hoy ? p.hoy : fecha,
    });
  }
  const fechas = criterios
    .map((c) => c.fechaPrevista)
    .filter((f): f is string => f !== null)
    .sort();
  return {
    criterios,
    fechaPrevista: fechas[0] ?? null,
    vencido: criterios.some((c) => c.restante <= 0n),
  };
}

/** Horizonte máximo de la previsión: 100 años. */
const HORIZONTE_DIAS = 36_500n;

function sumarDias42(iso: string, dias: number): string {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + dias);
  return d.toISOString().slice(0, 10);
}

/* ─────────────────────────── esquemas de entrada ─────────────────────────── */

const centimos = z
  .string()
  .regex(/^(0|[1-9]\d{0,13})$/, 'Céntimos enteros no negativos, en texto');
const fecha = z.string().date();
/** Céntimos ya validados como enteros; si no lo son, el regex ya ha fallado. */
const entero = (t: string | undefined) =>
  t !== undefined && /^\d+$/.test(t) ? BigInt(t) : null;
const pb = (max: number) => z.number().int().min(0).max(max);
const referencia = z
  .string()
  .trim()
  .regex(
    /^[A-Za-z0-9][A-Za-z0-9._/-]{0,39}$/,
    'Referencia sin espacios (máx. 40)',
  );
const diaPago = fecha
  .refine(
    (f) => Number(f.slice(8, 10)) <= 28,
    'El día de pago no puede pasar del 28',
  )
  // El cuadro (hasta 360 meses) debe seguir siendo una fecha AAAA-MM-DD.
  .refine((f) => f < '9900-01-01', 'Fecha de pago fuera de rango');

export const leasingSchema = z
  .object({
    referencia,
    equipoId: z.string().uuid(),
    contactId: z.string().uuid().optional(),
    fechaPrimeraCuota: diaPago,
    plazoMeses: z.number().int().min(1).max(PLAZO_MAXIMO_MESES),
    principalCentimos: centimos,
    tipoInteresPb: pb(10_000),
    opcionCompraCentimos: centimos.default('0'),
    comisionCancelacionPb: pb(1000).default(0),
    notas: z.string().trim().max(1000).optional(),
  })
  .strict()
  .refine((d) => (entero(d.principalCentimos) ?? 1n) > 0n, {
    message: 'El principal debe ser positivo',
    path: ['principalCentimos'],
  })
  .refine(
    (d) =>
      (entero(d.opcionCompraCentimos) ?? 0n) <
      (entero(d.principalCentimos) ?? 1n),
    {
      message: 'La opción de compra debe ser menor que el principal',
      path: ['opcionCompraCentimos'],
    },
  );
export type LeasingInput = z.input<typeof leasingSchema>;

const caja = {
  tasaDescuentoPb: pb(10_000),
  cajaDisponibleCentimos: centimos,
  colchonCajaCentimos: centimos.default('0'),
};

export const estudioCompraSchema = z
  .object({
    equipoId: z.string().uuid().optional(),
    fecha,
    descripcion: z.string().trim().min(3).max(240),
    precioContadoCentimos: centimos,
    /** Por defecto, el precio al contado. */
    principalCentimos: centimos.optional(),
    plazoMeses: z.number().int().min(1).max(PLAZO_MAXIMO_MESES),
    tipoInteresPb: pb(10_000),
    opcionCompraCentimos: centimos.default('0'),
    fechaPrimeraCuota: diaPago,
    ...caja,
  })
  .strict()
  .refine((d) => (entero(d.precioContadoCentimos) ?? 1n) > 0n, {
    message: 'El precio al contado debe ser positivo',
    path: ['precioContadoCentimos'],
  })
  .refine((d) => d.fechaPrimeraCuota > d.fecha, {
    message: 'La primera cuota debe ser posterior a la fecha del estudio',
    path: ['fechaPrimeraCuota'],
  });
export type EstudioCompraInput = z.input<typeof estudioCompraSchema>;

export const estudioCancelacionSchema = z.object({ fecha, ...caja }).strict();
export type EstudioCancelacionInput = z.input<typeof estudioCancelacionSchema>;

export const rechazarEstudioSchema = z
  .object({ motivo: z.string().trim().min(10).max(500) })
  .strict();
export type RechazarEstudioInput = z.input<typeof rechazarEstudioSchema>;

export const estudiosLeasingQuerySchema = z.object({
  estado: z.enum(ESTADOS_ESTUDIO_LEASING).optional(),
  leasingId: z.string().uuid().optional(),
});
export type EstudiosLeasingQuery = z.input<typeof estudiosLeasingQuerySchema>;

export const fechaOpcionalQuerySchema = z.object({ fecha: fecha.optional() });
export type FechaOpcionalQuery = z.input<typeof fechaOpcionalQuerySchema>;

export const costeEquipoQuerySchema = z
  .object({
    desde: fecha,
    hasta: fecha,
    margenPb: z.coerce.number().int().min(0).max(10_000).default(0),
  })
  .refine((d) => d.hasta >= d.desde, {
    message: 'hasta no puede ser anterior a desde',
    path: ['hasta'],
  });
export type CosteEquipoQuery = z.input<typeof costeEquipoQuerySchema>;

export const vincularSeguroSchema = z
  .object({ equipoId: z.string().uuid().nullable() })
  .strict();
export type VincularSeguroInput = z.input<typeof vincularSeguroSchema>;
