/**
 * Fase 68. Comercial: oportunidades, ofertas, licitaciones y cartera
 * contratada. Reglas puras: importes en céntimos `BigInt`, márgenes y
 * probabilidades en puntos básicos enteros (1 pb = 0,0001), mediciones en
 * milésimas. Ni base de datos ni reloj: las fechas entran como parámetro.
 * El margen mínimo de oferta es un parámetro de la empresa que fija gerencia.
 */
import { z } from 'zod';
import { addMonths } from './calculo';
import { mulDivRound } from './dinero';
import { TIPOLOGIAS_OBRA, margenPb } from './fase65';
import type { Transiciones } from './maquina-estados';

const UNO_PB = 10_000n;
const MIL = 1_000n;

/** Embudo: prospecto → estudio → presentada → adjudicada | perdida; o descartada. */
export const ETAPAS_OPORTUNIDAD = [
  'prospecto',
  'estudio',
  'presentada',
  'adjudicada',
  'perdida',
  'descartada',
] as const;
export type EtapaOportunidad = (typeof ETAPAS_OPORTUNIDAD)[number];
export const OPORTUNIDAD_TRANSITIONS: Transiciones<EtapaOportunidad> = {
  prospecto: ['estudio', 'descartada'],
  estudio: ['presentada', 'descartada'],
  // Una versión nueva de la oferta vuelve a estudio.
  presentada: ['estudio', 'adjudicada', 'perdida', 'descartada'],
  adjudicada: [],
  perdida: [],
  descartada: [],
};
export const ETAPAS_ABIERTAS: readonly EtapaOportunidad[] = [
  'prospecto',
  'estudio',
  'presentada',
];

/** Cada versión de la oferta: una sola viva (borrador o presentada) por oportunidad. */
export const ESTADOS_OFERTA = [
  'borrador',
  'presentada',
  'adjudicada',
  'perdida',
  'sustituida',
] as const;
export type EstadoOferta = (typeof ESTADOS_OFERTA)[number];
export const OFERTA_TRANSITIONS: Transiciones<EstadoOferta> = {
  borrador: ['presentada', 'sustituida'],
  presentada: ['adjudicada', 'perdida', 'sustituida'],
  adjudicada: [],
  perdida: [],
  sustituida: [],
};

export const TIPOS_CONTRATACION = ['privada', 'publica'] as const;
export type TipoContratacion = (typeof TIPOS_CONTRATACION)[number];

/** De dónde sale el coste unitario de una línea del estudio. */
export const ORIGENES_COSTE = ['manual', 'bc3', 'banco'] as const;
export type OrigenCoste = (typeof ORIGENES_COSTE)[number];

export const PARAMETROS_COMERCIAL = {
  /** Margen mínimo de oferta por defecto (10 %), hasta que gerencia fije otro. */
  margenMinimoPb: 1_000,
  /** Meses de la previsión de ventas por defecto. */
  mesesPrevision: 12,
  /** Líneas máximas del estudio de costes. */
  maxLineasEstudio: 5_000,
} as const;

export const CODIGOS_ERROR_FASE68 = {
  OPORTUNIDAD_NO_ENCONTRADA: 'OPPORTUNITY_NOT_FOUND',
  CODIGO_DUPLICADO: 'OPPORTUNITY_CODE_TAKEN',
  OPORTUNIDAD_CERRADA: 'OPPORTUNITY_CLOSED',
  OFERTA_NO_ENCONTRADA: 'BID_NOT_FOUND',
  OFERTA_NO_BORRADOR: 'BID_NOT_DRAFT',
  OFERTA_NO_PRESENTADA: 'BID_NOT_SUBMITTED',
  OFERTA_SIN_ESTUDIO: 'BID_STUDY_INCOMPLETE',
  APROBACION_MARGEN: 'BID_MARGIN_APPROVAL_REQUIRED',
  MARGEN_SUFICIENTE: 'BID_MARGIN_APPROVAL_NOT_NEEDED',
  GANADOR_DUPLICADO: 'BID_WINNER_EXISTS',
  BC3_VACIO: 'BID_BC3_INVALID',
  LICITACION_NO_ENCONTRADA: 'TENDER_NOT_FOUND',
  LICITACION_DUPLICADA: 'TENDER_REFERENCE_TAKEN',
  LICITACION_CERRADA: 'TENDER_CLOSED',
  CLIENTE_NO_VALIDO: 'OPPORTUNITY_CLIENT_INVALID',
} as const;

/* ─────────────────────────── estudio de costes ─────────────────────────── */

export interface LineaEstudio {
  codigo: string;
  concepto: string;
  unidad: string;
  /** Medición en milésimas. */
  cantidadMilesimas: bigint;
  /** Coste unitario en céntimos; nulo mientras falte. */
  costeUnitarioCentimos: bigint | null;
}

/** Coste de una línea: medición × coste unitario, redondeado al céntimo. */
export function costeLinea(l: LineaEstudio): bigint | null {
  if (l.costeUnitarioCentimos === null) return null;
  return mulDivRound(l.cantidadMilesimas, l.costeUnitarioCentimos, MIL);
}

export interface CosteEstudio {
  costeCentimos: bigint;
  /** Líneas sin coste unitario: la oferta no se presenta así. */
  sinCoste: number;
}

/** Coste total del estudio y cuántas líneas faltan por valorar. */
export function costeEstudio(lineas: readonly LineaEstudio[]): CosteEstudio {
  let coste = 0n;
  let sinCoste = 0;
  for (const l of lineas) {
    const c = costeLinea(l);
    if (c === null) sinCoste++;
    else coste += c;
  }
  return { costeCentimos: coste, sinCoste };
}

/** Precio de venta que deja el margen pedido sobre la venta: coste / (1 − m). */
export function precioPorMargen(
  costeCentimos: bigint,
  margenPb: number,
): bigint {
  if (!Number.isInteger(margenPb) || margenPb >= 10_000 || margenPb <= -10_000)
    throw new RangeError('Margen fuera de rango');
  return mulDivRound(costeCentimos, UNO_PB, UNO_PB - BigInt(margenPb));
}

/** Por debajo del margen mínimo la oferta necesita el visto bueno de dirección. */
export const requiereAprobacionMargen = (
  margen: number | null,
  minimoPb: number,
) => margen === null || margen < minimoPb;

/* ─────────────────────────── embudo e indicadores ─────────────────────────── */

/** Importe × probabilidad. */
export function importePonderado(
  importeCentimos: bigint,
  probabilidadPb: number,
): bigint {
  if (
    !Number.isInteger(probabilidadPb) ||
    probabilidadPb < 0 ||
    probabilidadPb > 10_000
  )
    throw new RangeError('Probabilidad fuera de rango');
  return mulDivRound(importeCentimos, BigInt(probabilidadPb), UNO_PB);
}

export interface OfertaDecidida {
  importeCentimos: bigint;
  adjudicada: boolean;
}

export interface TasaExito {
  decididas: number;
  adjudicadas: number;
  importeDecidido: bigint;
  importeAdjudicado: bigint;
  /** Nulas sin ofertas decididas. */
  tasaNumeroPb: number | null;
  tasaImportePb: number | null;
}

/** Adjudicadas sobre decididas, en número y en importe. */
export function tasaExito(ofertas: readonly OfertaDecidida[]): TasaExito {
  let adjudicadas = 0;
  let decidido = 0n;
  let adjudicado = 0n;
  for (const o of ofertas) {
    decidido += o.importeCentimos;
    if (o.adjudicada) {
      adjudicadas++;
      adjudicado += o.importeCentimos;
    }
  }
  return {
    decididas: ofertas.length,
    adjudicadas,
    importeDecidido: decidido,
    importeAdjudicado: adjudicado,
    tasaNumeroPb: ofertas.length
      ? Number(mulDivRound(BigInt(adjudicadas), UNO_PB, BigInt(ofertas.length)))
      : null,
    tasaImportePb:
      decidido > 0n ? Number(mulDivRound(adjudicado, UNO_PB, decidido)) : null,
  };
}

export interface MargenComparado {
  ofertadoPb: number | null;
  realPb: number | null;
  /** Real − ofertado; negativo es margen perdido en la ejecución. */
  desviacionPb: number | null;
}

/** Margen de la oferta frente al de la obra (contrato y coste a fin de obra). */
export function margenOfertadoVsReal(
  oferta: { ventaCentimos: bigint; costeCentimos: bigint },
  real: {
    contratoCentimos: bigint | null;
    margenFinObraCentimos: bigint | null;
  },
): MargenComparado {
  const ofertadoPb = margenPb(
    oferta.ventaCentimos - oferta.costeCentimos,
    oferta.ventaCentimos,
  );
  const realPb =
    real.contratoCentimos !== null &&
    real.contratoCentimos > 0n &&
    real.margenFinObraCentimos !== null
      ? Number(
          mulDivRound(
            real.margenFinObraCentimos,
            UNO_PB,
            real.contratoCentimos,
          ),
        )
      : null;
  return {
    ofertadoPb,
    realPb,
    desviacionPb:
      ofertadoPb !== null && realPb !== null ? realPb - ofertadoPb : null,
  };
}

export interface OportunidadAbierta {
  importeCentimos: bigint;
  probabilidadPb: number;
  /** Fecha prevista de decisión, AAAA-MM-DD; nula si no se sabe. */
  fechaDecision: string | null;
}

export interface MesPrevision {
  periodo: string;
  importeCentimos: bigint;
  ponderadoCentimos: bigint;
  oportunidades: number;
}

export interface PrevisionVentas {
  meses: MesPrevision[];
  /** Decisión ya vencida (antes del primer mes): hay que actualizarla. */
  vencidas: MesPrevision;
  /** Decisión más allá del horizonte. */
  posteriores: MesPrevision;
  sinFecha: MesPrevision;
  totalPonderadoCentimos: bigint;
}

/** Ventas esperadas por mes de decisión, ponderadas por probabilidad. */
export function previsionVentas(
  abiertas: readonly OportunidadAbierta[],
  desde: string,
  meses: number,
): PrevisionVentas {
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(desde))
    throw new RangeError('Mes AAAA-MM');
  if (!Number.isInteger(meses) || meses < 1 || meses > 60)
    throw new RangeError('Horizonte de 1 a 60 meses');
  const vacio = (periodo: string): MesPrevision => ({
    periodo,
    importeCentimos: 0n,
    ponderadoCentimos: 0n,
    oportunidades: 0,
  });
  const lista = Array.from({ length: meses }, (_, i) =>
    vacio(addMonths(`${desde}-01`, i).slice(0, 7)),
  );
  const r: PrevisionVentas = {
    meses: lista,
    vencidas: vacio('vencidas'),
    posteriores: vacio('posteriores'),
    sinFecha: vacio('sin_fecha'),
    totalPonderadoCentimos: 0n,
  };
  const ultimo = lista[lista.length - 1]!.periodo;
  for (const o of abiertas) {
    const p = o.fechaDecision?.slice(0, 7) ?? null;
    const destino =
      p === null
        ? r.sinFecha
        : p < desde
          ? r.vencidas
          : p > ultimo
            ? r.posteriores
            : lista.find((m) => m.periodo === p)!;
    const ponderado = importePonderado(o.importeCentimos, o.probabilidadPb);
    destino.importeCentimos += o.importeCentimos;
    destino.ponderadoCentimos += ponderado;
    destino.oportunidades++;
    r.totalPonderadoCentimos += ponderado;
  }
  return r;
}

/* ─────────────────────────── contratos Zod ─────────────────────────── */

const fecha = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'Fecha esperada: AAAA-MM-DD')
  .refine((f) => {
    const d = new Date(`${f}T00:00:00Z`);
    return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === f;
  }, 'Fecha inexistente');
const periodo = z
  .string()
  .regex(/^\d{4}-(0[1-9]|1[0-2])$/, 'Mes esperado: AAAA-MM');
const centimos = z
  .string()
  .regex(/^(0|[1-9]\d{0,13})$/, 'Céntimos enteros, en texto');
const milesimas = z
  .string()
  .regex(
    /^(0|[1-9]\d{0,12})$/,
    'Medición en milésimas, en texto (hasta 10.000 millones)',
  );
/** Coste unitario: cabe en `numeric(14,4)` del presupuesto (< 10.000 millones €). */
const costeUnitario = z
  .string()
  .regex(/^(0|[1-9]\d{0,11})$/, 'Coste unitario en céntimos, en texto');
const positivo = z
  .string()
  .regex(/^[1-9]\d{0,13}$/, 'Céntimos enteros positivos, en texto');
const texto = (min: number, max: number) => z.string().trim().min(min).max(max);
const pb = z.number().int().min(0).max(10_000);
const codigo = z
  .string()
  .trim()
  .regex(
    /^[A-Za-z0-9][A-Za-z0-9._/-]{1,29}$/,
    'Código: 2–30 letras, cifras o . _ / -',
  );

export const oportunidadSchema = z
  .object({
    codigo,
    titulo: texto(3, 200),
    clienteId: z.string().uuid().nullable().optional(),
    tipologia: z.enum(TIPOLOGIAS_OBRA),
    contratacion: z.enum(TIPOS_CONTRATACION),
    licitacionId: z.string().uuid().nullable().optional(),
    importeEstimadoCentimos: centimos.nullable().optional(),
    probabilidadPb: pb,
    fechaDecision: fecha.nullable().optional(),
    notas: texto(1, 2000).nullable().optional(),
  })
  .strict()
  .refine((o) => !o.licitacionId || o.contratacion === 'publica', {
    message: 'Una licitación es contratación pública',
    path: ['contratacion'],
  });
export type OportunidadInput = z.infer<typeof oportunidadSchema>;

export const oportunidadesQuerySchema = z
  .object({
    etapa: z.enum(ETAPAS_OPORTUNIDAD).optional(),
    clienteId: z.string().uuid().optional(),
  })
  .strict();
export type OportunidadesQuery = z.infer<typeof oportunidadesQuerySchema>;

export const motivoSchema = z.object({ motivo: texto(10, 500) }).strict();
export type MotivoFase68Input = z.infer<typeof motivoSchema>;

export const perderSchema = z
  .object({
    motivo: texto(10, 500),
    ganador: texto(2, 200).nullable().optional(),
    importeGanadorCentimos: centimos.nullable().optional(),
  })
  .strict()
  .refine((v) => !v.importeGanadorCentimos || v.ganador, {
    message: 'El importe del ganador va con su nombre',
    path: ['ganador'],
  });
export type PerderOportunidadInput = z.infer<typeof perderSchema>;

export const lineaEstudioSchema = z
  .object({
    codigo: texto(1, 40),
    concepto: texto(1, 500),
    unidad: z.string().trim().max(10),
    cantidadMilesimas: milesimas,
    costeUnitarioCentimos: costeUnitario.nullable(),
    origen: z.enum(ORIGENES_COSTE).default('manual'),
  })
  .strict();
export type LineaEstudioInput = z.infer<typeof lineaEstudioSchema>;

export const ofertaSchema = z
  .object({
    lineas: z
      .array(lineaEstudioSchema)
      .max(PARAMETROS_COMERCIAL.maxLineasEstudio)
      .default([]),
    /** Sin venta, se calcula con este margen sobre el coste. */
    margenObjetivoPb: z
      .number()
      .int()
      .min(-9_999)
      .max(9_999)
      .nullable()
      .optional(),
    ventaCentimos: centimos.nullable().optional(),
    validaHasta: fecha.nullable().optional(),
    notas: texto(1, 2000).nullable().optional(),
  })
  .strict()
  .refine((o) => o.ventaCentimos != null || o.margenObjetivoPb != null, {
    message: 'Indica el precio de venta o el margen objetivo',
    path: ['ventaCentimos'],
  })
  .refine(
    (o) => new Set(o.lineas.map((l) => l.codigo)).size === o.lineas.length,
    { message: 'Códigos de línea repetidos', path: ['lineas'] },
  );
export type OfertaInput = z.infer<typeof ofertaSchema>;

/** Contenido de un .bc3 (FIEBDC-3) en texto; sustituye las líneas del borrador. */
export const importarBc3OfertaSchema = z
  .object({
    contenido: z.string().min(10).max(10_000_000),
    /** Completa el coste con la mediana del banco de precios (Fase 66). */
    usarBanco: z.boolean().default(true),
  })
  .strict();
export type ImportarBc3OfertaInput = z.infer<typeof importarBc3OfertaSchema>;

export const competidorSchema = z
  .object({
    nombre: texto(2, 200),
    importeCentimos: centimos.nullable().optional(),
    ganador: z.boolean().default(false),
    notas: texto(1, 1000).nullable().optional(),
  })
  .strict();
export type CompetidorInput = z.infer<typeof competidorSchema>;

export const adjudicarOfertaSchema = z
  .object({
    codigoObra: texto(1, 30),
    nombreObra: texto(3, 200).nullable().optional(),
    fechaAdjudicacion: fecha,
    fechaInicio: fecha.nullable().optional(),
    fechaFin: fecha.nullable().optional(),
  })
  .strict()
  .refine((v) => !v.fechaInicio || !v.fechaFin || v.fechaInicio <= v.fechaFin, {
    message: 'El fin es anterior al inicio',
    path: ['fechaFin'],
  });
export type AdjudicarOfertaInput = z.infer<typeof adjudicarOfertaSchema>;

export const licitacionSchema = z
  .object({
    expediente: texto(2, 60),
    organismo: texto(2, 200),
    titulo: texto(3, 300),
    tipologia: z.enum(TIPOLOGIAS_OBRA),
    valorEstimadoCentimos: positivo,
    plazoMeses: z.number().int().min(1).max(600),
    fechaLimite: fecha,
    fechaApertura: fecha.nullable().optional(),
    grupo: z
      .string()
      .regex(/^[A-K]$/, 'Grupo de la A a la K')
      .nullable()
      .optional(),
    subgrupo: z.number().int().min(1).max(9).nullable().optional(),
    garantiaProvisionalCentimos: centimos.nullable().optional(),
    solvencia: texto(1, 2000).nullable().optional(),
    notas: texto(1, 2000).nullable().optional(),
  })
  .strict()
  .refine((v) => (v.grupo == null) === (v.subgrupo == null), {
    message: 'Grupo y subgrupo van juntos',
    path: ['subgrupo'],
  })
  .refine((v) => !v.fechaApertura || v.fechaLimite <= v.fechaApertura, {
    message: 'La apertura es anterior al límite de presentación',
    path: ['fechaApertura'],
  });
export type LicitacionInput = z.infer<typeof licitacionSchema>;

export const parametrosComercialSchema = z
  .object({ margenMinimoPb: z.number().int().min(-9_999).max(9_999) })
  .strict();
export type ParametrosComercialInput = z.infer<
  typeof parametrosComercialSchema
>;

export const indicadoresComercialQuerySchema = z
  .object({
    /** Ofertas decididas desde / hasta (fecha de decisión). */
    desde: fecha.optional(),
    hasta: fecha.optional(),
    /** Primer mes de la previsión; el actual si se omite. */
    periodo: periodo.optional(),
    meses: z.coerce.number().int().min(1).max(36).optional(),
  })
  .strict();
export type IndicadoresComercialQuery = z.infer<
  typeof indicadoresComercialQuerySchema
>;

/** Licitación captada: abierta hasta que se descarta. */
export const ESTADOS_LICITACION = ['abierta', 'descartada'] as const;
export type EstadoLicitacion = (typeof ESTADOS_LICITACION)[number];
export const LICITACION_TRANSITIONS: Transiciones<EstadoLicitacion> = {
  abierta: ['descartada'],
  descartada: [],
};
