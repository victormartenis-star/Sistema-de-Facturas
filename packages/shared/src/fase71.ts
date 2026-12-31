/**
 * Fase 71 · Financiación bancaria, pool bancario y covenants. Reglas puras en
 * céntimos `bigint` y puntos básicos (pb), sin base de datos ni reloj: la
 * fecha entra como parámetro.
 *
 * - Cuadro de préstamo (sistema francés, el mismo motor que el leasing de la
 *   Fase 42) y su reparto entre corto (12 meses) y largo plazo.
 * - Coste efectivo anual de cada línea con sus comisiones.
 * - Covenants: evaluación exacta (sin redondeo previo), holgura y estado.
 * - Conciliación del informe CIRBE con el pool, por entidad.
 * - Rendimiento de una colocación de excedentes.
 */
import { z } from 'zod';
import { daysBetween } from './calculo';
import { mulDivRound } from './dinero';
import {
  cuadroLeasing,
  sumarMeses42,
  type CuadroLeasing,
  type FilaCuadro,
} from './fase42';

/** Posiciones que toman sus cifras de un registro que ya existe. */
export const TIPOS_POSICION_ENLAZADA = ['poliza', 'leasing', 'avales'] as const;
/** Posiciones con el dispuesto informado a mano. */
export const TIPOS_POSICION_INFORMADA = [
  'confirming',
  'factoring',
  'descuento',
] as const;
export const TIPOS_POSICION = [
  'cuenta',
  ...TIPOS_POSICION_ENLAZADA,
  'prestamo',
  ...TIPOS_POSICION_INFORMADA,
] as const;
export type TipoPosicion = (typeof TIPOS_POSICION)[number];

export const METRICAS_COVENANT = [
  'dfn_ebitda',
  'endeudamiento',
  'autonomia',
  'cobertura_intereses',
  'liquidez_general',
  'fondos_propios',
] as const;
export type MetricaCovenant = (typeof METRICAS_COVENANT)[number];
/** Métricas con tope máximo; el resto son mínimos. */
const CON_MAXIMO: readonly MetricaCovenant[] = ['dfn_ebitda', 'endeudamiento'];
export const RESULTADOS_COVENANT = [
  'cumple',
  'en_riesgo',
  'incumplido',
  'sin_datos',
] as const;
export type ResultadoCovenant = (typeof RESULTADOS_COVENANT)[number];
export const TIPOS_COLOCACION = [
  'deposito',
  'cuenta_remunerada',
  'letras',
] as const;
export type TipoColocacion = (typeof TIPOS_COLOCACION)[number];
export const ESTADOS_COLOCACION = [
  'propuesta',
  'vigente',
  'rechazada',
  'liquidada',
  'anulada',
] as const;
export type EstadoColocacion = (typeof ESTADOS_COLOCACION)[number];
export const COLOCACION_TRANSITIONS: Record<
  EstadoColocacion,
  readonly EstadoColocacion[]
> = {
  propuesta: ['vigente', 'rechazada'],
  vigente: ['liquidada', 'anulada'],
  rechazada: [],
  liquidada: [],
  anulada: [],
};
export type EstadoPosicion = 'activa' | 'cancelada';
export const POSICION_TRANSITIONS: Record<
  EstadoPosicion,
  readonly EstadoPosicion[]
> = { activa: ['cancelada'], cancelada: [] };
export type EstadoCovenant = 'vigente' | 'baja';
export const COVENANT_TRANSITIONS: Record<
  EstadoCovenant,
  readonly EstadoCovenant[]
> = { vigente: ['baja'], baja: [] };
export const GRUPOS_CIERRE_FINANCIERO = ['prestamos', 'leasing'] as const;
export type GrupoCierreFinanciero = (typeof GRUPOS_CIERRE_FINANCIERO)[number];

/** Aviso de covenant con holgura inferior al 10 %. */
const HOLGURA_RIESGO_PB = 1_000n;
/** Aviso de vencimiento de línea. */
export const DIAS_AVISO_VENCIMIENTO = 90;

/** Cuentas del PGC de la fase (código, nombre y tipo). */
export const CUENTAS_FASE71: readonly [
  string,
  string,
  'activo' | 'pasivo' | 'gasto' | 'ingreso',
][] = [
  ['170', 'Deudas a largo plazo con entidades de crédito', 'pasivo'],
  ['1700', 'Préstamos a largo plazo', 'pasivo'],
  ['174', 'Acreedores por arrendamiento financiero a largo plazo', 'pasivo'],
  ['1740', 'Acreedores por arrendamiento financiero a largo plazo', 'pasivo'],
  ['473', 'Hacienda Pública, retenciones y pagos a cuenta', 'activo'],
  ['4730', 'Hacienda Pública, retenciones y pagos a cuenta', 'activo'],
  ['520', 'Deudas a corto plazo con entidades de crédito', 'pasivo'],
  ['5200', 'Préstamos a corto plazo de entidades de crédito', 'pasivo'],
  ['524', 'Acreedores por arrendamiento financiero a corto plazo', 'pasivo'],
  ['5240', 'Acreedores por arrendamiento financiero a corto plazo', 'pasivo'],
  ['527', 'Intereses a corto plazo de deudas con entidades', 'pasivo'],
  ['5270', 'Intereses a corto plazo de deudas con entidades', 'pasivo'],
  ['541', 'Valores representativos de deuda a corto plazo', 'activo'],
  ['5410', 'Valores representativos de deuda a corto plazo', 'activo'],
  ['547', 'Intereses a corto plazo de créditos', 'activo'],
  ['5470', 'Intereses a corto plazo de créditos', 'activo'],
  ['548', 'Imposiciones a corto plazo', 'activo'],
  ['5480', 'Imposiciones a corto plazo', 'activo'],
  ['662', 'Intereses de deudas', 'gasto'],
  ['6623', 'Intereses de deudas con entidades de crédito', 'gasto'],
  ['769', 'Otros ingresos financieros', 'ingreso'],
  ['7690', 'Otros ingresos financieros', 'ingreso'],
];

export const CODIGOS_ERROR_FASE71 = {
  ALCANCE: 'BANKING_SCOPE_RESTRICTED',
  DATOS: 'BANKING_INVALID',
  FECHA: 'BANKING_DATE_INVALID',
  POSICION: 'BANK_FACILITY_NOT_FOUND',
  ORIGEN: 'BANK_FACILITY_SOURCE_NOT_FOUND',
  ORIGEN_ENLAZADO: 'BANK_FACILITY_ALREADY_LINKED',
  REFERENCIA: 'BANKING_REFERENCE_TAKEN',
  POSICION_CERRADA: 'BANK_FACILITY_NOT_ACTIVE',
  POSICION_CAMPO: 'BANK_FACILITY_FIELD_FROM_SOURCE',
  COVENANT: 'COVENANT_NOT_FOUND',
  COVENANT_ESTADO: 'COVENANT_INVALID_STATE',
  COVENANT_DUPLICADO: 'COVENANT_DUPLICATED',
  CIRBE: 'CIRBE_IMPORT_NOT_FOUND',
  DESCUADRE: 'BANK_LEDGER_MISMATCH',
  CIERRE_POSTERIOR: 'FINANCING_CLOSE_OUT_OF_ORDER',
  COLOCACION: 'CASH_INVESTMENT_NOT_FOUND',
  COLOCACION_ESTADO: 'CASH_INVESTMENT_INVALID_STATE',
  ASIENTO: 'CASH_INVESTMENT_REVERSE_FROM_SOURCE',
  CAJA: 'CASH_INVESTMENT_INSUFFICIENT_CASH',
} as const;

export class ErrorFase71 extends Error {
  constructor(
    readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = 'ErrorFase71';
  }
}
const fallo = (m: string) => new ErrorFase71(CODIGOS_ERROR_FASE71.DATOS, m);

/* ─────────────────────────── préstamos ─────────────────────────── */

export interface CondicionesPrestamo {
  principal: bigint;
  tipoPb: number;
  plazoMeses: number;
  fechaPrimeraCuota: string;
}

/** Cuadro francés de un préstamo: cuotas mensuales constantes, sin residual. */
export function cuadroPrestamo(c: CondicionesPrestamo): CuadroLeasing {
  return cuadroLeasing({ ...c, opcionCompra: 0n });
}

/**
 * Capital vivo a una fecha y su reparto: a corto lo que vence en los doce
 * meses siguientes; el resto, a largo.
 */
export function repartoPlazos(
  filas: readonly Pick<FilaCuadro, 'fecha' | 'capital'>[],
  fecha: string,
) {
  const fin = sumarMeses42(fecha, 12);
  let corto = 0n;
  let largo = 0n;
  for (const f of filas) {
    if (f.fecha <= fecha) continue;
    if (f.fecha <= fin) corto += f.capital;
    else largo += f.capital;
  }
  return { vivo: corto + largo, corto, largo };
}

/**
 * Traspaso a corto plazo (positivo, del largo al corto; negativo, al revés)
 * para que el mayor quede como el cuadro. Exige que el total ya cuadre: la
 * reclasificación reparte la deuda, no la corrige.
 */
export function reclasificacionCortoPlazo(
  cuadro: { corto: bigint; largo: bigint },
  mayor: { corto: bigint; largo: bigint },
) {
  const diferencia = mayor.corto + mayor.largo - cuadro.corto - cuadro.largo;
  return {
    diferencia,
    cuadra: diferencia === 0n,
    traspaso: diferencia === 0n ? cuadro.corto - mayor.corto : 0n,
  };
}

/**
 * Intereses devengados y no vencidos a una fecha: los de la siguiente cuota
 * por los días corridos desde la anterior (o desde el inicio).
 */
export function interesesDevengadosCuadro(
  filas: readonly Pick<FilaCuadro, 'fecha' | 'intereses'>[],
  fecha: string,
  /** Firma del contrato; sin ella, un mes antes de la primera cuota. */
  inicio?: string,
): bigint {
  const i = filas.findIndex((f) => f.fecha > fecha);
  if (i < 0) return 0n;
  const siguiente = filas[i]!;
  const desde =
    i > 0 ? filas[i - 1]!.fecha : (inicio ?? sumarMeses42(siguiente.fecha, -1));
  const dias = daysBetween(desde, fecha);
  if (dias <= 0) return 0n;
  return mulDivRound(
    siguiente.intereses,
    BigInt(dias),
    BigInt(daysBetween(desde, siguiente.fecha)),
  );
}

/* ─────────────────────────── coste efectivo ─────────────────────────── */

export interface ComisionesLinea {
  aperturaPb: number;
  estudio: bigint;
  /** Comisión anual sobre lo no dispuesto. */
  noDisposicionPb: number;
}

/**
 * Coste anual de una línea y su tipo efectivo sobre lo dispuesto. Apertura y
 * estudio se reparten por los días de vigencia (base 365). Sin nada dispuesto
 * hay coste, pero no tipo efectivo.
 */
export function costeEfectivoLinea(p: {
  limite: bigint;
  dispuesto: bigint;
  tipoPb: number;
  comisiones: ComisionesLinea;
  inicio: string;
  vencimiento: string;
}) {
  const dias = daysBetween(p.inicio, p.vencimiento);
  if (dias <= 0) throw fallo('El vencimiento debe ser posterior al inicio');
  if (p.limite < 0n || p.dispuesto < 0n)
    throw fallo('Límite y dispuesto no pueden ser negativos');
  const libre = p.limite > p.dispuesto ? p.limite - p.dispuesto : 0n;
  const intereses = mulDivRound(p.dispuesto, BigInt(p.tipoPb), 10_000n);
  const noDisposicion = mulDivRound(
    libre,
    BigInt(p.comisiones.noDisposicionPb),
    10_000n,
  );
  const iniciales =
    mulDivRound(p.limite, BigInt(p.comisiones.aperturaPb), 10_000n) +
    p.comisiones.estudio;
  const comisiones = noDisposicion + mulDivRound(iniciales, 365n, BigInt(dias));
  const costeAnual = intereses + comisiones;
  return {
    interesesAnuales: intereses,
    comisionesAnuales: comisiones,
    costeAnual,
    costeEfectivoPb:
      p.dispuesto > 0n ? mulDivRound(costeAnual, 10_000n, p.dispuesto) : null,
  };
}

/**
 * Tipo efectivo anual simple de un préstamo o un leasing en toda su vida:
 * intereses y comisiones iniciales entre el capital vivo medio por año.
 */
export function costeEfectivoCuadro(
  principal: bigint,
  filas: readonly FilaCuadro[],
  comisiones: Pick<ComisionesLinea, 'aperturaPb' | 'estudio'>,
): bigint {
  let vivo = principal;
  let saldoMeses = 0n;
  let intereses = 0n;
  for (const f of filas) {
    if (f.tipo === 'cuota') saldoMeses += vivo;
    intereses += f.intereses;
    vivo = f.pendiente;
  }
  const iniciales =
    mulDivRound(principal, BigInt(comisiones.aperturaPb), 10_000n) +
    comisiones.estudio;
  return mulDivRound(intereses + iniciales, 120_000n, saldoMeses);
}

/* ─────────────────────────── covenants ─────────────────────────── */

/** Magnitudes de balance y resultados (12 meses) de las que salen los ratios. */
export interface MagnitudesCovenant {
  deudaFinanciera: bigint;
  efectivo: bigint;
  activoTotal: bigint;
  patrimonioNeto: bigint;
  activoCorriente: bigint | null;
  pasivoCorriente: bigint | null;
  /** Doce meses; `null` si no hay base completa. */
  ebitda: bigint | null;
  gastosFinancieros: bigint | null;
}

/** Numerador y denominador de una métrica; `null` si falta la base. */
export function fraccionCovenant(
  metrica: MetricaCovenant,
  m: MagnitudesCovenant,
): { numerador: bigint; denominador: bigint } | null {
  const f = (numerador: bigint | null, denominador: bigint | null) =>
    numerador === null || denominador === null
      ? null
      : { numerador, denominador };
  switch (metrica) {
    case 'dfn_ebitda':
      return f(m.deudaFinanciera - m.efectivo, m.ebitda);
    case 'endeudamiento':
      return f(m.activoTotal - m.patrimonioNeto, m.patrimonioNeto);
    case 'autonomia':
      return f(m.patrimonioNeto, m.activoTotal);
    case 'cobertura_intereses':
      return f(m.ebitda, m.gastosFinancieros);
    case 'liquidez_general':
      return f(m.activoCorriente, m.pasivoCorriente);
    case 'fondos_propios':
      return f(m.patrimonioNeto, 1n);
  }
}

/**
 * Holgura en pb respecto al umbral: (límite − valor) / límite si es un máximo
 * y (valor − límite) / límite si es un mínimo. Negativa, incumplido.
 */
export function holguraCovenant(p: {
  metrica: MetricaCovenant;
  umbral: bigint;
  numerador: bigint;
  denominador: bigint;
}): bigint | null {
  const h = holguraExacta(p);
  return h && mulDivRound(h.n, 10_000n, h.d);
}

function holguraExacta(p: Parameters<typeof holguraCovenant>[0]) {
  if (p.umbral <= 0n) throw fallo('El umbral del covenant debe ser positivo');
  if (p.denominador <= 0n) return null;
  const escala = p.metrica === 'fondos_propios' ? 1n : 10_000n;
  const valor = p.numerador * escala;
  const limite = p.umbral * p.denominador;
  return {
    n: CON_MAXIMO.includes(p.metrica) ? limite - valor : valor - limite,
    d: limite,
  };
}

/**
 * Estado de un covenant. El umbral se compara sin redondear. Con denominador
 * nulo o negativo el cociente no dice nada: caja neta sin EBITDA cumple, deuda
 * neta sin EBITDA o patrimonio negativo incumple, y sin intereses o sin
 * pasivo corriente que cubrir se cumple.
 */
export function evaluarCovenant(p: {
  metrica: MetricaCovenant;
  umbral: bigint;
  fraccion: { numerador: bigint; denominador: bigint } | null;
}): {
  resultado: ResultadoCovenant;
  /** Pb del cociente (céntimos en `fondos_propios`). */
  valor: bigint | null;
  holguraPb: bigint | null;
} {
  if (!p.fraccion)
    return { resultado: 'sin_datos', valor: null, holguraPb: null };
  const { numerador, denominador } = p.fraccion;
  const h = holguraExacta({ ...p, numerador, denominador });
  if (!h) {
    const cumple =
      p.metrica === 'dfn_ebitda'
        ? numerador <= 0n
        : p.metrica === 'liquidez_general' ||
          p.metrica === 'cobertura_intereses';
    return {
      resultado: cumple ? 'cumple' : 'incumplido',
      valor: null,
      holguraPb: null,
    };
  }
  return {
    resultado:
      h.n < 0n
        ? 'incumplido'
        : h.n * 10_000n < h.d * HOLGURA_RIESGO_PB
          ? 'en_riesgo'
          : 'cumple',
    valor:
      p.metrica === 'fondos_propios'
        ? numerador
        : mulDivRound(numerador, 10_000n, denominador),
    holguraPb: mulDivRound(h.n, 10_000n, h.d),
  };
}

/* ─────────────────────────── CIRBE ─────────────────────────── */

/** Nombre de entidad comparable: sin tildes, signos ni forma jurídica. */
export function normalizarEntidad(nombre: string): string {
  return nombre
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/\bs\.?\s?(a|l|coop)\.?(?=\s|,|$)/g, ' ')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

export interface RiesgoEntidad {
  entidad: string;
  codigoEntidad?: string | null;
  clase: 'financiero' | 'avales';
  dispuesto: bigint;
  disponible: bigint;
}

/**
 * Pool frente a CIRBE, por entidad y clase de riesgo. Las entidades se casan
 * por su código del Banco de España y, si alguna parte no lo trae, por el
 * nombre normalizado.
 */
export function conciliarCirbe(
  pool: readonly RiesgoEntidad[],
  cirbe: readonly RiesgoEntidad[],
  tolerancia = 0n,
) {
  if (tolerancia < 0n) throw fallo('La tolerancia no puede ser negativa');
  const codigos = new Map<string, string>();
  for (const r of [...pool, ...cirbe])
    if (r.codigoEntidad)
      codigos.set(normalizarEntidad(r.entidad), r.codigoEntidad);
  const filas = new Map<
    string,
    {
      entidad: string;
      codigoEntidad: string | null;
      clase: RiesgoEntidad['clase'];
      dispuestoPool: bigint;
      dispuestoCirbe: bigint;
      disponiblePool: bigint;
      disponibleCirbe: bigint;
    }
  >();
  const sumar = (r: RiesgoEntidad, lado: 'Pool' | 'Cirbe') => {
    const nombre = normalizarEntidad(r.entidad);
    const codigo = r.codigoEntidad ?? codigos.get(nombre) ?? null;
    const clave = `${codigo ?? nombre}|${r.clase}`;
    const f = filas.get(clave) ?? {
      entidad: r.entidad,
      codigoEntidad: codigo,
      clase: r.clase,
      dispuestoPool: 0n,
      dispuestoCirbe: 0n,
      disponiblePool: 0n,
      disponibleCirbe: 0n,
    };
    f[`dispuesto${lado}`] += r.dispuesto;
    f[`disponible${lado}`] += r.disponible;
    filas.set(clave, f);
  };
  for (const r of pool) sumar(r, 'Pool');
  for (const r of cirbe) sumar(r, 'Cirbe');
  const fuera = (n: bigint) => (n < 0n ? -n : n) > tolerancia;
  const lineas = [...filas.values()]
    .map((f) => {
      const diferenciaDispuesto = f.dispuestoCirbe - f.dispuestoPool;
      const diferenciaDisponible = f.disponibleCirbe - f.disponiblePool;
      return {
        ...f,
        diferenciaDispuesto,
        diferenciaDisponible,
        cuadra: !fuera(diferenciaDispuesto) && !fuera(diferenciaDisponible),
      };
    })
    .sort((a, b) =>
      `${a.entidad}|${a.clase}`.localeCompare(`${b.entidad}|${b.clase}`, 'es'),
    );
  return { cuadra: lineas.every((l) => l.cuadra), lineas };
}

/* ─────────────────────────── excedentes ─────────────────────────── */

/**
 * Rendimiento de una colocación: interés simple act/365 devengado a una fecha
 * (sin pasar del vencimiento) y total esperado.
 */
export function rendimientoColocacion(
  c: { principal: bigint; tipoPb: number; inicio: string; vencimiento: string },
  fecha: string,
) {
  const interes = (hasta: string) =>
    mulDivRound(
      c.principal * BigInt(Math.max(daysBetween(c.inicio, hasta), 0)),
      BigInt(c.tipoPb),
      3_650_000n,
    );
  return {
    dias: daysBetween(c.inicio, c.vencimiento),
    esperado: interes(c.vencimiento),
    devengado: interes(fecha < c.vencimiento ? fecha : c.vencimiento),
  };
}

/** Cuenta de la colocación: las letras son valores; el resto, imposiciones. */
export const cuentaColocacion = (tipo: TipoColocacion) =>
  tipo === 'letras' ? '5410' : '5480';

/* ─────────────────────────── esquemas de entrada ─────────────────────────── */

const centimos = z
  .string()
  .regex(/^(0|[1-9]\d{0,13})$/, 'Céntimos enteros no negativos, en texto');
const centimosPositivos = centimos.refine((c) => c !== '0', 'Mayor que cero');
const fecha = z
  .string()
  .date()
  .refine((f) => f >= '2000-01-01' && f < '9900-01-01', 'Fecha fuera de rango');
const texto = (max: number) => z.string().trim().min(1).max(max);
const motivo = z.string().trim().min(10).max(500);
const pb = (max: number) => z.number().int().min(0).max(max);
const codigoEntidad = z
  .string()
  .regex(/^\d{4}$/, 'Código del Banco de España de 4 cifras');
const uuidId = z.string().uuid();

const comisiones = {
  comisionAperturaPb: pb(2000).optional(),
  gastosEstudioCentimos: centimos.optional(),
  comisionNoDisposicionPb: pb(2000).optional(),
};
const comunes = {
  referencia: texto(60),
  codigoEntidad: codigoEntidad.optional(),
};
const enlazada = { ...comunes, ...comisiones };

export const posicionBancariaSchema = z
  .discriminatedUnion('tipo', [
    z
      .object({
        tipo: z.enum(TIPOS_POSICION_ENLAZADA),
        /** Póliza, contrato de leasing o línea de avales que ya existe. */
        origenId: uuidId,
        /** Solo leasing sin entidad en su contrato. */
        entidad: texto(120).optional(),
        ...enlazada,
      })
      .strict(),
    z
      .object({
        tipo: z.literal('prestamo'),
        entidad: texto(120),
        principalCentimos: centimosPositivos,
        tipoInteresPb: pb(10_000),
        plazoMeses: z.number().int().min(1).max(360),
        fechaInicio: fecha,
        fechaPrimeraCuota: fecha,
        ...comunes,
        comisionAperturaPb: comisiones.comisionAperturaPb,
        gastosEstudioCentimos: comisiones.gastosEstudioCentimos,
      })
      .strict(),
    z
      .object({
        tipo: z.enum(TIPOS_POSICION_INFORMADA),
        entidad: texto(120),
        limiteCentimos: centimosPositivos,
        dispuestoCentimos: centimos,
        fechaDispuesto: fecha,
        tipoInteresPb: pb(10_000),
        fechaInicio: fecha,
        fechaVencimiento: fecha,
        ...enlazada,
      })
      .strict(),
  ])
  .superRefine((d, ctx) => {
    const error = (path: string, message: string) =>
      ctx.addIssue({ code: 'custom', path: [path], message });
    if (d.tipo === 'prestamo' && d.fechaPrimeraCuota <= d.fechaInicio)
      error('fechaPrimeraCuota', 'La primera cuota es posterior al inicio');
    if ('fechaVencimiento' in d) {
      if (d.fechaVencimiento <= d.fechaInicio)
        error('fechaVencimiento', 'El vencimiento es posterior al inicio');
      if (BigInt(d.dispuestoCentimos) > BigInt(d.limiteCentimos))
        error('dispuestoCentimos', 'El dispuesto no supera el límite');
    }
  });
export type PosicionBancariaInput = z.input<typeof posicionBancariaSchema>;

export const actualizarPosicionSchema = z
  .object({
    codigoEntidad: codigoEntidad.optional(),
    ...comisiones,
    limiteCentimos: centimosPositivos.optional(),
    dispuestoCentimos: centimos.optional(),
    fechaDispuesto: fecha.optional(),
    tipoInteresPb: pb(10_000).optional(),
    fechaVencimiento: fecha.optional(),
  })
  .strict()
  .refine((d) => Object.keys(d).length > 0, 'Sin cambios')
  .refine(
    (d) =>
      (d.dispuestoCentimos === undefined) === (d.fechaDispuesto === undefined),
    'El dispuesto se informa con su fecha',
  )
  .refine(
    (d) => d.limiteCentimos === undefined || d.dispuestoCentimos !== undefined,
    'Un límite nuevo se informa con el dispuesto y su fecha',
  );
export type ActualizarPosicionInput = z.input<typeof actualizarPosicionSchema>;

export const cancelarPosicionSchema = z.object({ fecha, motivo }).strict();
export type CancelarPosicionInput = z.input<typeof cancelarPosicionSchema>;

export const fechaBancosQuerySchema = z.object({ fecha: fecha.optional() });
export type FechaBancosQuery = z.input<typeof fechaBancosQuerySchema>;

export const covenantSchema = z
  .object({
    nombre: texto(120),
    entidad: texto(120),
    posicionId: uuidId.optional(),
    metrica: z.enum(METRICAS_COVENANT),
    /** Pb del cociente (30000 = 3,00 veces) o céntimos en `fondos_propios`. */
    umbral: centimosPositivos,
    ebitdaRecurrente: z.boolean().optional(),
    fechaInicio: fecha,
    fechaFin: fecha.optional(),
  })
  .strict()
  .refine((d) => !d.fechaFin || d.fechaFin >= d.fechaInicio, {
    path: ['fechaFin'],
    message: 'La fecha de fin no es anterior al inicio',
  });
export type CovenantInput = z.input<typeof covenantSchema>;

export const evaluarCovenantsSchema = z
  .object({
    ejercicio: z.number().int().min(2000).max(9899),
    mes: z.number().int().min(1).max(12),
  })
  .strict();
export type EvaluarCovenantsInput = z.input<typeof evaluarCovenantsSchema>;

export const motivoBancosSchema = z.object({ motivo }).strict();
export type MotivoBancosInput = z.input<typeof motivoBancosSchema>;

export const importarCirbeSchema = z
  .object({
    fecha,
    fichero: texto(200).optional(),
    /** Diferencia admitida por entidad (redondeos del informe). */
    toleranciaCentimos: centimos.optional(),
    lineas: z
      .array(
        z
          .object({
            entidad: texto(120),
            codigoEntidad: codigoEntidad.optional(),
            clase: z.enum(['financiero', 'avales']),
            producto: texto(120).optional(),
            dispuestoCentimos: centimos,
            disponibleCentimos: centimos,
          })
          .strict(),
      )
      .min(1)
      .max(500),
  })
  .strict();
export type ImportarCirbeInput = z.input<typeof importarCirbeSchema>;

export const cierreFinancieroSchema = z
  .object({
    /** Último día de un mes. */
    fecha: fecha.refine(
      (f) => new Date(Date.parse(f) + 86_400_000).getUTCDate() === 1,
      'El cierre financiero va a fin de mes',
    ),
    grupos: z
      .array(z.enum(GRUPOS_CIERRE_FINANCIERO))
      .refine((g) => new Set(g).size === g.length, 'Grupos repetidos')
      .optional(),
  })
  .strict();
export type CierreFinancieroInput = z.input<typeof cierreFinancieroSchema>;

/** Misma fecha del año siguiente (cota de texto para el tope de un año). */
const masUnAno = (f: string) =>
  `${String(Number(f.slice(0, 4)) + 1).padStart(4, '0')}${f.slice(4)}`;

export const colocacionSchema = z
  .object({
    referencia: texto(60),
    tipo: z.enum(TIPOS_COLOCACION),
    entidad: texto(120),
    principalCentimos: centimosPositivos,
    tipoInteresPb: pb(10_000),
    fechaInicio: fecha,
    fechaVencimiento: fecha,
    notas: texto(500).optional(),
  })
  .strict()
  .refine(
    (d) =>
      d.fechaVencimiento > d.fechaInicio &&
      d.fechaVencimiento <= masUnAno(d.fechaInicio),
    {
      path: ['fechaVencimiento'],
      message: 'La colocación de excedentes dura como mucho un año',
    },
  );
export type ColocacionInput = z.input<typeof colocacionSchema>;

export const colocacionesQuerySchema = z.object({
  estado: z.enum(ESTADOS_COLOCACION).optional(),
});
export type ColocacionesQuery = z.input<typeof colocacionesQuerySchema>;

export const liquidarColocacionSchema = z
  .object({
    fecha,
    interesesCentimos: centimos,
    retencionCentimos: centimos,
  })
  .strict()
  .refine((d) => BigInt(d.retencionCentimos) <= BigInt(d.interesesCentimos), {
    path: ['retencionCentimos'],
    message: 'No supera los intereses',
  });
export type LiquidarColocacionInput = z.input<typeof liquidarColocacionSchema>;

export const excedentesQuerySchema = z.object({
  fecha: fecha.optional(),
  /** Caja que se quiere conservar siempre disponible. */
  colchonCentimos: centimos.optional(),
});
export type ExcedentesQuery = z.input<typeof excedentesQuerySchema>;
