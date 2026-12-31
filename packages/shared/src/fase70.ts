/**
 * Fase 70 · Riesgo de crédito de clientes y gestión del cobro. Reglas puras en
 * céntimos `bigint` y puntos básicos (pb), sin base de datos ni reloj: la
 * fecha de referencia entra como parámetro.
 *
 * - Exposición total por cliente: pendiente de cobro, retenciones, producción
 *   certificada sin facturar, avales emitidos a su favor y ofertas ponderadas.
 * - Límite de riesgo (aviso o bloqueo) y su evaluación con un importe nuevo.
 * - Scoring interno (0–100, clases A–E) por historial de pago, vencido,
 *   antigüedad, incidencias y tamaño.
 * - Nivel de reclamación escalonada y candidato a dudoso (6 meses, Fase 59).
 * - Probabilidad y fecha esperada de cobro por el historial del cliente.
 * - Intereses de demora (Ley 3/2004) y la indemnización fija de 40 €.
 */
import { z } from 'zod';
import type { Transiciones } from './maquina-estados';
import { addDays, addMonths, daysBetween } from './calculo';
import { mulDivRound } from './dinero';

export const MODOS_LIMITE = ['aviso', 'bloqueo'] as const;
export type ModoLimite = (typeof MODOS_LIMITE)[number];
export const ESTADOS_LIMITE = [
  'propuesto',
  'aprobado',
  'rechazado',
  'sustituido',
] as const;
export type EstadoLimite = (typeof ESTADOS_LIMITE)[number];
export const LIMITE_CREDITO_TRANSITIONS: Transiciones<EstadoLimite> = {
  propuesto: ['aprobado', 'rechazado'],
  aprobado: ['sustituido'],
  rechazado: [],
  sustituido: [],
};
export const CLASES_SCORING = ['A', 'B', 'C', 'D', 'E'] as const;
export type ClaseScoring = (typeof CLASES_SCORING)[number];
export const PLANTILLAS_RECLAMACION = [
  'recordatorio',
  'reclamacion',
  'requerimiento',
] as const;
export type PlantillaReclamacion = (typeof PLANTILLAS_RECLAMACION)[number];

/** Días de retraso desde el vencimiento para cada carta. */
export const UMBRALES_RECLAMACION = {
  recordatorio: 7,
  reclamacion: 30,
  requerimiento: 60,
} as const;
/**
 * Meses naturales desde el vencimiento (art. 13.1.a LIS) para que el crédito
 * pase a candidato a dudoso (Fase 59).
 */
export const MESES_DUDOSO = 6;

/** Indemnización fija por costes de cobro (art. 8 Ley 3/2004): 40 €. */
export const INDEMNIZACION_COBRO_CENTIMOS = 4000n;

export const CODIGOS_ERROR_FASE70 = {
  CLIENTE: 'CUSTOMER_NOT_FOUND',
  DATOS: 'CREDIT_RISK_INVALID',
  LIMITE_NO_ENCONTRADO: 'CREDIT_LIMIT_NOT_FOUND',
  LIMITE_ESTADO: 'CREDIT_LIMIT_INVALID_STATE',
  LIMITE_ABIERTO: 'CREDIT_LIMIT_OPEN',
  LIMITE_SUPERADO: 'CREDIT_LIMIT_EXCEEDED',
  EJECUCION_REPETIDA: 'DUNNING_RUN_EXISTS',
  EJECUCION_FUERA_ORDEN: 'DUNNING_RUN_OUT_OF_ORDER',
  SEGURO_REPETIDO: 'CREDIT_INSURANCE_EXISTS',
  ALCANCE: 'CREDIT_RISK_SCOPE_RESTRICTED',
} as const;

export class ErrorFase70 extends Error {
  constructor(
    readonly code: (typeof CODIGOS_ERROR_FASE70)[keyof typeof CODIGOS_ERROR_FASE70],
    message: string,
  ) {
    super(message);
    this.name = 'ErrorFase70';
  }
}

const fallo = (message: string) =>
  new ErrorFase70(CODIGOS_ERROR_FASE70.DATOS, message);
const noNegativo = (v: bigint, que: string) => {
  if (v < 0n) throw fallo(`${que} no puede ser negativo`);
  return v;
};
const enPb = (v: number, que: string) => {
  if (!Number.isInteger(v) || v < 0 || v > 10_000)
    throw fallo(`${que} debe estar entre 0 y 10 000 pb`);
  return BigInt(v);
};

/* ─────────────────────────── exposición ─────────────────────────── */

export interface ComponentesExposicion {
  /** Vencimientos ordinarios pendientes de cobro (con IVA). */
  pendienteCobro: bigint;
  /** Retenciones de garantía pendientes. */
  retenciones: bigint;
  /** Producción certificada aún sin facturar (base, en borrador; neto). */
  produccionSinFacturar: bigint;
  /** Avales emitidos a favor del cliente, vivos. */
  avales: bigint;
  /** Abonos en firme (rectificativas aprobadas) aún sin devolver al cliente. */
  abonosPendientes: bigint;
  ofertas: { importe: bigint; probabilidadPb: number }[];
}

export interface Exposicion extends Omit<ComponentesExposicion, 'ofertas'> {
  ofertasPonderadas: bigint;
  total: bigint;
}

/** Exposición total: suma de componentes y ofertas por su probabilidad. */
/**
 * Lo que una operación nueva añade a la exposición: el abono que no ha hecho
 * falta para dejarla en cero también la compensa.
 */
export function adicionalNeto(e: Exposicion, importe: bigint): bigint {
  const sobrante =
    e.abonosPendientes -
    e.pendienteCobro -
    e.retenciones -
    e.produccionSinFacturar -
    e.avales -
    e.ofertasPonderadas;
  if (sobrante <= 0n) return importe;
  return importe > sobrante ? importe - sobrante : 0n;
}

export function exposicionCliente(c: ComponentesExposicion): Exposicion {
  const ofertasPonderadas = c.ofertas.reduce(
    (s, o) =>
      s +
      mulDivRound(
        noNegativo(o.importe, 'El importe de la oferta'),
        enPb(o.probabilidadPb, 'La probabilidad'),
        10_000n,
      ),
    0n,
  );
  const base = {
    pendienteCobro: noNegativo(c.pendienteCobro, 'El pendiente de cobro'),
    retenciones: noNegativo(c.retenciones, 'La retención'),
    // Una rectificativa a la baja en borrador puede dejar el neto negativo:
    // reduce la exposición hasta cero, nunca la hace negativa.
    produccionSinFacturar:
      c.produccionSinFacturar > 0n ? c.produccionSinFacturar : 0n,
    avales: noNegativo(c.avales, 'El aval'),
    abonosPendientes: noNegativo(c.abonosPendientes, 'El abono'),
  };
  const bruta =
    base.pendienteCobro +
    base.retenciones +
    base.produccionSinFacturar +
    base.avales +
    ofertasPonderadas;
  return {
    ...base,
    ofertasPonderadas,
    // Los abonos restan, pero nunca dejan la exposición por debajo de cero.
    total: bruta > base.abonosPendientes ? bruta - base.abonosPendientes : 0n,
  };
}

/* ─────────────────────────── límite ─────────────────────────── */

export interface EvaluacionLimite {
  estado: 'sin_limite' | 'dentro' | 'superado';
  /** Solo un límite en modo bloqueo superado impide la operación. */
  bloquea: boolean;
  exposicion: bigint;
  limite: bigint | null;
  disponible: bigint | null;
  exceso: bigint;
  /** Uso del límite en pb (null sin límite; tope 99 999). */
  usoPb: number | null;
}

/** Evalúa la exposición (más un importe nuevo) frente al límite vigente. */
export function evaluarLimite(
  exposicion: bigint,
  limite: { importe: bigint; modo: ModoLimite } | null,
  adicional = 0n,
): EvaluacionLimite {
  const total =
    noNegativo(exposicion, 'La exposición') +
    noNegativo(adicional, 'El importe nuevo');
  if (!limite)
    return {
      estado: 'sin_limite',
      bloquea: false,
      exposicion: total,
      limite: null,
      disponible: null,
      exceso: 0n,
      usoPb: null,
    };
  const tope = noNegativo(limite.importe, 'El límite');
  const superado = total > tope;
  const uso =
    tope === 0n
      ? total === 0n
        ? 0n
        : 99_999n
      : mulDivRound(total, 10_000n, tope);
  return {
    estado: superado ? 'superado' : 'dentro',
    bloquea: superado && limite.modo === 'bloqueo',
    exposicion: total,
    limite: tope,
    disponible: superado ? 0n : tope - total,
    exceso: superado ? total - tope : 0n,
    usoPb: Number(uso > 99_999n ? 99_999n : uso),
  };
}

/* ─────────────────────────── scoring ─────────────────────────── */

export interface HistorialCliente {
  /** Retraso medio ponderado por importe de los cobros, en días (≥ 0). */
  retrasoMedioDias: number;
  /** Parte del pendiente ordinario ya vencida, en pb. */
  vencidoPb: number;
  /** Meses desde la primera factura al cliente. */
  antiguedadMeses: number;
  /** Créditos dudosos y requerimientos formales de los últimos 12 meses. */
  incidencias: number;
  /** Facturado al cliente en los últimos 12 meses (con IVA). */
  volumen12m: bigint;
}

export interface Scoring {
  puntos: number;
  clase: ClaseScoring;
  factores: { factor: string; puntos: number }[];
}

const entero = (v: number, que: string) => {
  if (!Number.isInteger(v) || v < 0)
    throw fallo(`${que} debe ser un entero no negativo`);
  return v;
};

/**
 * Scoring interno: parte de 100 y resta por retraso (½ punto por día, máx.
 * 35), vencido (hasta 25), incidencias (10 por incidencia, máx. 30),
 * antigüedad corta (10 si < 12 meses, 5 si < 36) y poco volumen (5 si
 * < 10 000 €/año, historial poco representativo).
 */
export function scoringCliente(h: HistorialCliente): Scoring {
  const retraso = Math.min(
    35,
    Math.floor(entero(h.retrasoMedioDias, 'El retraso medio') / 2),
  );
  const vencido = Math.min(
    25,
    Math.floor(Number(enPb(h.vencidoPb, 'El vencido')) / 400),
  );
  const incidencias = Math.min(
    30,
    10 * entero(h.incidencias, 'Las incidencias'),
  );
  const meses = entero(h.antiguedadMeses, 'La antigüedad');
  const antiguedad = meses < 12 ? 10 : meses < 36 ? 5 : 0;
  const tamano = noNegativo(h.volumen12m, 'El volumen') < 1_000_000n ? 5 : 0;
  const factores = [
    { factor: 'retraso', puntos: -retraso },
    { factor: 'vencido', puntos: -vencido },
    { factor: 'incidencias', puntos: -incidencias },
    { factor: 'antiguedad', puntos: -antiguedad },
    { factor: 'tamano', puntos: -tamano },
  ];
  const puntos = Math.max(
    0,
    100 - retraso - vencido - incidencias - antiguedad - tamano,
  );
  const clase: ClaseScoring =
    puntos >= 85
      ? 'A'
      : puntos >= 70
        ? 'B'
        : puntos >= 55
          ? 'C'
          : puntos >= 40
            ? 'D'
            : 'E';
  return { puntos, clase, factores };
}

/* ─────────────────────────── reclamación ─────────────────────────── */

export interface NivelReclamacion {
  /** 0 sin reclamar, 1–3 cartas, 4 candidato a dudoso. */
  nivel: 0 | 1 | 2 | 3 | 4;
  plantilla: PlantillaReclamacion | null;
  /** Hay que emitir carta: nivel 1–3 aún no enviado. */
  enviar: boolean;
  proponerDudoso: boolean;
}

/**
 * Escalón que toca a la fecha por el retraso del vencimiento. Una carta de un
 * nivel ya enviado no se repite; un salto (p. ej. de nada a 60 días) emite
 * solo el nivel actual. A los seis meses naturales, candidato a dudoso.
 */
export function nivelReclamacion(
  vencimiento: string,
  fecha: string,
  ultimoNivelEnviado = 0,
): NivelReclamacion {
  const d = Math.max(0, daysBetween(vencimiento, fecha));
  const u = UMBRALES_RECLAMACION;
  const nivel =
    d > 0 && addMonths(vencimiento, MESES_DUDOSO) <= fecha
      ? 4
      : d >= u.requerimiento
        ? 3
        : d >= u.reclamacion
          ? 2
          : d >= u.recordatorio
            ? 1
            : 0;
  const carta = Math.min(nivel, 3) as 0 | 1 | 2 | 3;
  return {
    nivel,
    plantilla: carta === 0 ? null : PLANTILLAS_RECLAMACION[carta - 1]!,
    enviar: carta > 0 && carta > ultimoNivelEnviado,
    proponerDudoso: nivel === 4,
  };
}

/* ─────────────────────────── previsión ─────────────────────────── */

export interface PrevisionCobro {
  fechaEsperada: string;
  probabilidadPb: number;
  esperado: bigint;
}

/**
 * Probabilidad y fecha esperada de un vencimiento: la base cae con los días
 * vencidos a la fecha (95 %, 85 %, 65 %, 40 %, 15 %) y se reduce por el
 * retraso medio del cliente (25 pb por día, máx. 3000). Un crédito dudoso
 * cuenta al 0 %. La fecha esperada es el vencimiento más el retraso medio,
 * nunca antes de la fecha de referencia.
 */
export function probabilidadCobro(
  v: { importe: bigint; vencimiento: string; dudoso?: boolean },
  retrasoMedioDias: number,
  fecha: string,
): PrevisionCobro {
  const importe = noNegativo(v.importe, 'El importe');
  const retraso = entero(retrasoMedioDias, 'El retraso medio');
  const vencido = Math.max(0, daysBetween(v.vencimiento, fecha));
  const base =
    vencido === 0
      ? 9500
      : vencido <= 30
        ? 8500
        : vencido <= 90
          ? 6500
          : vencido <= 180
            ? 4000
            : 1500;
  const probabilidadPb = v.dudoso
    ? 0
    : Math.max(0, base - Math.min(3000, retraso * 25));
  const esperada = addDays(v.vencimiento, retraso);
  return {
    fechaEsperada: esperada < fecha ? fecha : esperada,
    probabilidadPb,
    esperado: mulDivRound(importe, BigInt(probabilidadPb), 10_000n),
  };
}

/* ─────────────────────────── intereses de demora ─────────────────────────── */

/**
 * Intereses de demora simples desde el día siguiente al vencimiento hasta la
 * fecha, sobre el saldo vivo de cada tramo: el importe del vencimiento por sus
 * días de retraso menos cada cobro por los días que ya no se debía (un cobro
 * anterior al vencimiento cuenta desde el vencimiento). Saldo-días × tipo /
 * 365, con redondeo comercial. El tipo legal (BCE + 8 puntos) lo fija quien
 * ejecuta.
 */
export function interesesDemora(
  importe: bigint,
  vencimiento: string,
  hasta: string,
  tipoPb: number,
  cobros: { fecha: string; importe: bigint }[] = [],
): bigint {
  noNegativo(importe, 'El importe');
  if (!Number.isInteger(tipoPb) || tipoPb < 0 || tipoPb > 3000)
    throw fallo('El tipo de demora debe estar entre 0 y 3000 pb');
  const dias = daysBetween(vencimiento, hasta);
  if (dias <= 0) return 0n;
  let saldoDias = importe * BigInt(dias);
  for (const c of cobros) {
    if (c.fecha > hasta) continue;
    const desde = c.fecha > vencimiento ? c.fecha : vencimiento;
    saldoDias -=
      noNegativo(c.importe, 'El cobro') * BigInt(daysBetween(desde, hasta));
  }
  if (saldoDias <= 0n) return 0n;
  return mulDivRound(saldoDias, BigInt(tipoPb), 3_650_000n);
}

/* ─────────────────────────── esquemas de entrada ─────────────────────────── */

const centimos = z
  .string()
  .regex(/^(0|[1-9]\d{0,13})$/, 'Céntimos enteros no negativos, en texto');
const fecha = z
  .string()
  .date()
  .refine((f) => f >= '2000-01-01' && f < '9900-01-01', 'Fecha fuera de rango');

export const limiteRiesgoSchema = z
  .object({
    importeCentimos: centimos,
    modo: z.enum(MODOS_LIMITE),
    fechaRevision: fecha,
    motivo: z.string().trim().min(10).max(500),
  })
  .strict();
export type LimiteRiesgoInput = z.input<typeof limiteRiesgoSchema>;

export const limitesRiesgoQuerySchema = z.object({
  estado: z.enum(ESTADOS_LIMITE).optional(),
});
export type LimitesRiesgoQuery = z.input<typeof limitesRiesgoQuerySchema>;

export const rechazarLimiteSchema = z
  .object({ motivo: z.string().trim().min(10).max(500) })
  .strict();
export type RechazarLimiteInput = z.input<typeof rechazarLimiteSchema>;

export const riesgoClienteQuerySchema = z.object({
  fecha: fecha.optional(),
  /** Importe que se quiere ofertar, certificar o aceptar (simulación). */
  importe: centimos.optional(),
});
export type RiesgoClienteQuery = z.input<typeof riesgoClienteQuerySchema>;

export const ejecutarReclamacionesSchema = z
  .object({
    fecha,
    /** Tipo legal de demora vigente (BCE + 8 puntos), en pb. */
    tipoDemoraPb: z.number().int().min(0).max(3000),
  })
  .strict();
export type EjecutarReclamacionesInput = z.input<
  typeof ejecutarReclamacionesSchema
>;

export const reclamacionesQuerySchema = z
  .object({ desde: fecha.optional(), hasta: fecha.optional() })
  .refine((d) => !d.desde || !d.hasta || d.hasta >= d.desde, {
    message: 'hasta no puede ser anterior a desde',
    path: ['hasta'],
  });
export type ReclamacionesQuery = z.input<typeof reclamacionesQuerySchema>;

export const previsionCobrosQuerySchema = z.object({
  fecha: fecha.optional(),
  meses: z.coerce.number().int().min(1).max(12).default(3),
});
export type PrevisionCobrosQuery = z.input<typeof previsionCobrosQuerySchema>;

export const fechaRiesgoQuerySchema = z.object({ fecha: fecha.optional() });
export type FechaRiesgoQuery = z.input<typeof fechaRiesgoQuerySchema>;

export const seguroCreditoSchema = z
  .object({
    contactId: z.string().uuid(),
    aseguradora: z.string().trim().min(2).max(120),
    poliza: z
      .string()
      .trim()
      .regex(
        /^[A-Za-z0-9][A-Za-z0-9._/-]{0,39}$/,
        'Póliza sin espacios (máx. 40)',
      ),
    coberturaCentimos: centimos.refine(
      (c) => c !== '0',
      'La cobertura debe ser positiva',
    ),
    coberturaPb: z.number().int().min(1).max(10_000),
    desde: fecha,
    hasta: fecha,
    plazoAvisoDias: z.number().int().min(1).max(365),
  })
  .strict()
  .refine((d) => d.hasta >= d.desde, {
    message: 'hasta no puede ser anterior a desde',
    path: ['hasta'],
  });
export type SeguroCreditoInput = z.input<typeof seguroCreditoSchema>;
