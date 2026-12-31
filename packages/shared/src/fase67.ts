/**
 * Fase 67. Revisión de precios y contratación pública. Reglas puras:
 * importes en céntimos `BigInt`, coeficientes y porcentajes en puntos básicos
 * enteros (1 pb = 0,0001), índices y Kt en millonésimas. Ni base de datos ni
 * reloj: las fechas entran como parámetro. Los parámetros legales (20 %
 * ejecutado, dos años, 5 % de garantía, plazos de la Administración) son
 * valores por defecto que se cargan por contrato y valida la asesoría.
 */
import { z } from 'zod';
import { addDays, addMonths, daysBetween } from './calculo';
import { mulDivRound } from './dinero';
import type { Transiciones } from './maquina-estados';

const UNO_PB = 10_000n;
const UNO_MICRO = 1_000_000n;

export const TIPOS_FORMULA_REVISION = ['oficial', 'pactada'] as const;
export type TipoFormulaRevision = (typeof TIPOS_FORMULA_REVISION)[number];

export const ESTADOS_FORMULA_REVISION = [
  'borrador',
  'vigente',
  'anulada',
] as const;
export type EstadoFormulaRevision = (typeof ESTADOS_FORMULA_REVISION)[number];
export const FORMULA_REVISION_TRANSITIONS: Transiciones<EstadoFormulaRevision> =
  {
    borrador: ['vigente', 'anulada'],
    vigente: ['anulada'],
    anulada: [],
  };

export const ESTADOS_REVISION_PRECIOS = [
  'calculada',
  'facturada',
  'anulada',
] as const;
export type EstadoRevisionPrecios = (typeof ESTADOS_REVISION_PRECIOS)[number];
export const REVISION_PRECIOS_TRANSITIONS: Transiciones<EstadoRevisionPrecios> =
  {
    calculada: ['facturada', 'anulada'],
    facturada: [],
    anulada: [],
  };

export const ESTADOS_RECLAMACION_DEMORA = [
  'reclamada',
  'cobrada',
  'anulada',
] as const;
export type EstadoReclamacionDemora =
  (typeof ESTADOS_RECLAMACION_DEMORA)[number];
export const RECLAMACION_DEMORA_TRANSITIONS: Transiciones<EstadoReclamacionDemora> =
  {
    reclamada: ['cobrada', 'anulada'],
    cobrada: [],
    anulada: [],
  };

/** Grupos de clasificación de obras (A–K) y su número máximo de subgrupo. */
export const SUBGRUPOS_CLASIFICACION: Record<string, number> = {
  A: 5,
  B: 4,
  C: 9,
  D: 5,
  E: 7,
  F: 8,
  G: 6,
  H: 1,
  I: 9,
  J: 5,
  K: 9,
};

/**
 * Parámetros por defecto (LCSP y RD 773/2015). Cada contrato puede pactar
 * otros; los cambios de norma los carga administración.
 */
export const PARAMETROS_CONTRATACION_PUBLICA = {
  /** Revisión: ejecutado mínimo antes de revisar (20 %). */
  minimoEjecutadoPb: 2_000,
  /** Revisión: meses desde la formalización antes de revisar. */
  mesesMinimos: 24,
  /** Decimales de Kt. */
  decimalesKt: 3,
  /** Garantía definitiva sobre el precio adjudicado sin IVA (5 %). */
  garantiaDefinitivaPb: 500,
  /** Días de la Administración para aprobar la certificación. */
  diasAprobacion: 30,
  /** Días de la Administración para pagar desde la aprobación. */
  diasPago: 30,
  /** Valor estimado desde el que se exige clasificación en obras (500.000 €). */
  umbralClasificacionCentimos: 50_000_000n,
  /** Aviso de caducidad de la clasificación, en días. */
  avisoCaducidadDias: 60,
  /** Límite superior (incluido) de cada categoría 1–5 por anualidad media. */
  tramosCategoriaCentimos: [
    15_000_000n,
    36_000_000n,
    84_000_000n,
    240_000_000n,
    500_000_000n,
  ] as readonly bigint[],
} as const;

export const CODIGOS_ERROR_FASE67 = {
  CONTRATO_NO_CLIENTE: 'PRICE_REVISION_CONTRACT_NOT_CLIENT',
  FORMULA_DUPLICADA: 'PRICE_REVISION_FORMULA_EXISTS',
  FORMULA_NO_BORRADOR: 'PRICE_REVISION_FORMULA_NOT_DRAFT',
  FORMULA_NO_VIGENTE: 'PRICE_REVISION_FORMULA_NOT_ACTIVE',
  FORMULA_DESCUADRADA: 'PRICE_REVISION_FORMULA_UNBALANCED',
  INDICE_NO_DISPONIBLE: 'PRICE_REVISION_INDEX_MISSING',
  INDICE_DEFINITIVO: 'PRICE_INDEX_DEFINITIVE',
  CERTIFICACION_AJENA: 'PRICE_REVISION_CERTIFICATION_MISMATCH',
  CERTIFICACION_NO_FACTURADA: 'PRICE_REVISION_CERTIFICATION_NOT_INVOICED',
  YA_CALCULADA: 'PRICE_REVISION_ALREADY_CALCULATED',
  NO_CALCULADA: 'PRICE_REVISION_NOT_PENDING',
  SIN_IMPORTE: 'PRICE_REVISION_NOT_INVOICEABLE',
  TRASLADO_SIN_CERTIFICACION: 'PRICE_REVISION_TRANSFER_NOT_SUBCONTRACT',
  CLASIFICACION_DUPLICADA: 'CONTRACTOR_CLASSIFICATION_EXISTS',
  RECLAMACION_DUPLICADA: 'LATE_INTEREST_CLAIM_EXISTS',
  RECLAMACION_NO_PENDIENTE: 'LATE_INTEREST_CLAIM_NOT_PENDING',
  SIN_DEMORA: 'LATE_INTEREST_NOT_DUE',
  FACTURA_NO_VALIDA: 'LATE_INTEREST_INVOICE_INVALID',
} as const;

/* ─────────────────────────── índices ─────────────────────────── */

/** `"1.4823"` (hasta 6 decimales) → 1482300 millonésimas. */
export function indiceAMicro(valor: string): bigint {
  const m = /^(\d{1,9})(?:\.(\d{1,6}))?$/.exec(valor);
  if (!m) throw new RangeError(`Índice no válido: ${valor}`);
  return BigInt(m[1]) * UNO_MICRO + BigInt((m[2] ?? '').padEnd(6, '0'));
}

/** 1482300 → `"1.482300"`. */
export function microATexto(micro: bigint): string {
  const neg = micro < 0n;
  const a = neg ? -micro : micro;
  return `${neg ? '-' : ''}${a / UNO_MICRO}.${(a % UNO_MICRO).toString().padStart(6, '0')}`;
}

/* ─────────────────────────── revisión de precios ─────────────────────────── */

export interface TerminoFormula {
  indice: string;
  coeficientePb: number;
}

/** Los coeficientes y la parte fija suman exactamente 1 (10.000 pb). */
export function formulaCuadrada(
  terminos: readonly TerminoFormula[],
  fijoPb: number,
): boolean {
  return terminos.reduce((s, t) => s + t.coeficientePb, fijoPb) === 10_000;
}

export interface TerminoKt {
  coeficientePb: number;
  baseMicro: bigint;
  actualMicro: bigint;
}

/**
 * Kt = Σ coeficiente × Iₜ / I₀ + parte fija, en millonésimas, redondeado
 * half-up a `decimales` (2–6). Cada término se calcula a 10⁻¹⁸ para que el
 * redondeo de los términos no mueva el resultado.
 */
export function coeficienteRevision(
  terminos: readonly TerminoKt[],
  fijoPb: number,
  decimales: number,
): bigint {
  if (!Number.isInteger(decimales) || decimales < 2 || decimales > 6)
    throw new RangeError('Decimales de Kt entre 2 y 6');
  const ESCALA = 10n ** 14n; // pb (10⁻⁴) × 10¹⁴ = 10⁻¹⁸
  let total = BigInt(fijoPb) * ESCALA;
  for (const t of terminos) {
    if (t.baseMicro <= 0n || t.actualMicro <= 0n)
      throw new RangeError('Índice no positivo');
    total += mulDivRound(
      BigInt(t.coeficientePb) * ESCALA,
      t.actualMicro,
      t.baseMicro,
    );
  }
  // total está en 10⁻¹⁸; se pasa a 10⁻decimales y luego a millonésimas.
  const paso = 10n ** BigInt(18 - decimales);
  const redondeado = mulDivRound(total, 1n, paso);
  return redondeado * 10n ** BigInt(6 - decimales);
}

/**
 * Importe de la revisión: Pr = Pa × (Kt − 1). Si |Kt − 1| no supera la
 * franquicia pactada (en pb), no hay revisión. Puede ser negativa.
 */
export function importeRevision(
  revisableCentimos: bigint,
  ktMicro: bigint,
  franquiciaPb = 0,
): bigint {
  const variacion = ktMicro - UNO_MICRO;
  const abs = variacion < 0n ? -variacion : variacion;
  if (abs <= BigInt(franquiciaPb) * 100n) return 0n;
  return mulDivRound(revisableCentimos, variacion, UNO_MICRO);
}

export interface PeriodoExcluido {
  desde: string;
  hasta: string;
  motivo: string;
}

export interface CondicionesRevision {
  /** Fecha de formalización del contrato. */
  inicio: string;
  mesesMinimos: number;
  minimoEjecutadoPb: number;
  importeContratoCentimos: bigint;
  periodosExcluidos: readonly PeriodoExcluido[];
}

export interface TramoCertificado {
  /** Mes (AAAA-MM) de la obra certificada: fija los índices Iₜ. */
  periodo: string;
  /** Ejecutado a origen antes y después de esta certificación. */
  anteriorCentimos: bigint;
  origenCentimos: bigint;
}

export type MotivoSinRevision =
  'plazo_minimo' | 'ejecutado_minimo' | 'periodo_excluido' | 'sin_produccion';

export interface AplicacionRevision {
  aplica: boolean;
  motivo: MotivoSinRevision | null;
  /** Parte del periodo que se revisa: lo que pasa del umbral ejecutado. */
  revisableCentimos: bigint;
  /** Lo ejecutado hasta el umbral: no se revisa nunca. */
  excluidoCentimos: bigint;
}

/**
 * ¿Se revisa esta certificación? Solo pasados los meses mínimos desde la
 * formalización y por la parte ejecutada por encima del umbral (el primer
 * 20 % no se revisa). Un mes dentro de un periodo excluido no se revisa.
 */
export function aplicaRevision(
  c: CondicionesRevision,
  t: TramoCertificado,
): AplicacionRevision {
  const periodoCert = t.origenCentimos - t.anteriorCentimos;
  const no = (motivo: MotivoSinRevision): AplicacionRevision => ({
    aplica: false,
    motivo,
    revisableCentimos: 0n,
    excluidoCentimos: periodoCert > 0n ? periodoCert : 0n,
  });
  if (periodoCert <= 0n) return no('sin_produccion');
  if (
    c.periodosExcluidos.some(
      (p) => p.desde <= t.periodo && t.periodo <= p.hasta,
    )
  )
    return no('periodo_excluido');
  // El mes entero tiene que caer después del plazo mínimo.
  if (`${t.periodo}-01` < addMonths(c.inicio, c.mesesMinimos))
    return no('plazo_minimo');
  const umbral = mulDivRound(
    c.importeContratoCentimos,
    BigInt(c.minimoEjecutadoPb),
    UNO_PB,
  );
  if (t.origenCentimos <= umbral) return no('ejecutado_minimo');
  const desde = t.anteriorCentimos > umbral ? t.anteriorCentimos : umbral;
  const revisable = t.origenCentimos - desde;
  return {
    aplica: true,
    motivo: null,
    revisableCentimos: revisable,
    excluidoCentimos: periodoCert - revisable,
  };
}

/** Parte de la revisión que se traslada a la subcontrata. */
export function revisionTrasladada(
  importeCentimos: bigint,
  trasladoPb: number,
): bigint {
  return mulDivRound(importeCentimos, BigInt(trasladoPb), UNO_PB);
}

/* ─────────────────────────── clasificación ─────────────────────────── */

/**
 * Anualidad media de un contrato: valor estimado ÷ años de plazo; con un año
 * o menos, el valor estimado entero.
 */
export function anualidadMedia(
  valorEstimadoCentimos: bigint,
  plazoMeses: number,
): bigint {
  if (!Number.isInteger(plazoMeses) || plazoMeses <= 0)
    throw new RangeError('Plazo en meses positivo');
  if (plazoMeses <= 12) return valorEstimadoCentimos;
  return mulDivRound(valorEstimadoCentimos, 12n, BigInt(plazoMeses));
}

/** Categoría 1–6 que exige una anualidad media. */
export function categoriaPorAnualidad(
  anualidadCentimos: bigint,
  tramos: readonly bigint[] = PARAMETROS_CONTRATACION_PUBLICA.tramosCategoriaCentimos,
): number {
  const i = tramos.findIndex((limite) => anualidadCentimos <= limite);
  return i < 0 ? tramos.length + 1 : i + 1;
}

export interface ClasificacionVigente {
  grupo: string;
  subgrupo: number;
  categoria: number;
  caducidad: string;
}

export type EstadoClasificacion = 'vigente' | 'por_caducar' | 'caducada';

export function estadoClasificacion(
  caducidad: string,
  hoy: string,
  avisoDias: number = PARAMETROS_CONTRATACION_PUBLICA.avisoCaducidadDias,
): EstadoClasificacion {
  if (caducidad < hoy) return 'caducada';
  return caducidad <= addDays(hoy, avisoDias) ? 'por_caducar' : 'vigente';
}

export interface RequisitoClasificacion {
  exigible: boolean;
  anualidadCentimos: bigint;
  categoriaExigida: number;
  /** null si no hay clasificación en ese grupo y subgrupo. */
  categoriaPropia: number | null;
  estado: EstadoClasificacion | null;
  cumple: boolean;
}

/** ¿Podemos licitar este contrato con la clasificación que tenemos? */
export function requisitoClasificacion(
  clasificaciones: readonly ClasificacionVigente[],
  pedido: {
    grupo: string;
    subgrupo: number;
    valorEstimadoCentimos: bigint;
    plazoMeses: number;
  },
  hoy: string,
): RequisitoClasificacion {
  const anualidad = anualidadMedia(
    pedido.valorEstimadoCentimos,
    pedido.plazoMeses,
  );
  const exigida = categoriaPorAnualidad(anualidad);
  const exigible =
    pedido.valorEstimadoCentimos >=
    PARAMETROS_CONTRATACION_PUBLICA.umbralClasificacionCentimos;
  const propia = clasificaciones.find(
    (c) => c.grupo === pedido.grupo && c.subgrupo === pedido.subgrupo,
  );
  const estado = propia ? estadoClasificacion(propia.caducidad, hoy) : null;
  return {
    exigible,
    anualidadCentimos: anualidad,
    categoriaExigida: exigida,
    categoriaPropia: propia?.categoria ?? null,
    estado,
    cumple:
      !exigible ||
      (propia !== undefined &&
        estado !== 'caducada' &&
        propia.categoria >= exigida),
  };
}

/* ─────────────────────────── garantías y demora ─────────────────────────── */

/** Garantía definitiva exigible: % del precio adjudicado sin IVA. */
export function garantiaDefinitiva(
  adjudicacionCentimos: bigint,
  pctPb: number = PARAMETROS_CONTRATACION_PUBLICA.garantiaDefinitivaPb,
): bigint {
  return mulDivRound(adjudicacionCentimos, BigInt(pctPb), UNO_PB);
}

/**
 * Vencimiento del pago de la Administración: aprobación de la certificación
 * y pago, contados desde la fecha de la certificación.
 */
export function vencimientoAdministracion(
  fechaCertificacion: string,
  diasAprobacion: number = PARAMETROS_CONTRATACION_PUBLICA.diasAprobacion,
  diasPago: number = PARAMETROS_CONTRATACION_PUBLICA.diasPago,
): string {
  return addDays(fechaCertificacion, diasAprobacion + diasPago);
}

export interface InteresesDemora {
  dias: number;
  interesCentimos: bigint;
}

/**
 * Intereses de demora de la Administración: interés simple al tipo legal
 * (en pb) desde el día siguiente al vencimiento hasta el pago, base 365.
 */
export function interesesDemoraAdministracion(
  principalCentimos: bigint,
  vencimiento: string,
  pago: string,
  tipoPb: number,
): InteresesDemora {
  const dias = daysBetween(vencimiento, pago);
  if (dias <= 0 || principalCentimos <= 0n)
    return { dias: Math.max(dias, 0), interesCentimos: 0n };
  return {
    dias,
    interesCentimos: mulDivRound(
      principalCentimos,
      BigInt(tipoPb) * BigInt(dias),
      UNO_PB * 365n,
    ),
  };
}

/* ─────────────────────────── contratos Zod ─────────────────────────── */

const periodo = z
  .string()
  .regex(/^\d{4}-(0[1-9]|1[0-2])$/, 'Mes esperado: AAAA-MM');
const fecha = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'Fecha esperada: AAAA-MM-DD')
  .refine((f) => {
    const d = new Date(`${f}T00:00:00Z`);
    return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === f;
  }, 'Fecha inexistente');
const centimos = z
  .string()
  .regex(/^(0|[1-9]\d{0,13})$/, 'Céntimos enteros, en texto');
const texto = (min: number, max: number) => z.string().trim().min(min).max(max);
const pb = z.number().int().min(0).max(10_000);
export const codigoIndiceSchema = z
  .string()
  .regex(/^[A-Za-z0-9_-]{1,20}$/, 'Código de índice: letras, cifras, - o _');
const valorIndice = z
  .string()
  .regex(/^\d{1,9}(\.\d{1,6})?$/, 'Índice decimal con punto, hasta 6 decimales')
  .refine((v) => !/^0+(\.0+)?$/.test(v), 'Índice positivo');

export const periodoRevisionSchema = periodo;

export const importarIndicesSchema = z
  .object({
    fuente: texto(3, 200),
    indices: z
      .array(
        z
          .object({
            codigo: codigoIndiceSchema,
            periodo,
            valor: valorIndice,
            definitivo: z.boolean().default(false),
          })
          .strict(),
      )
      .min(1)
      .max(500),
  })
  .strict()
  .refine(
    (v) =>
      new Set(v.indices.map((i) => `${i.codigo}|${i.periodo}`)).size ===
      v.indices.length,
    { message: 'Índice repetido en el mismo mes', path: ['indices'] },
  );
export type ImportarIndicesInput = z.infer<typeof importarIndicesSchema>;

export const indicesQuerySchema = z
  .object({
    codigo: codigoIndiceSchema.optional(),
    desde: periodo.optional(),
    hasta: periodo.optional(),
  })
  .strict();
export type IndicesQuery = z.infer<typeof indicesQuerySchema>;

const periodoExcluido = z
  .object({ desde: periodo, hasta: periodo, motivo: texto(5, 200) })
  .strict()
  .refine((p) => p.desde <= p.hasta, {
    message: 'Periodo excluido al revés',
    path: ['hasta'],
  });

const formulaBase = z
  .object({
    tipo: z.enum(TIPOS_FORMULA_REVISION),
    referencia: texto(2, 120),
    terminos: z
      .array(
        z
          .object({
            indice: codigoIndiceSchema,
            coeficientePb: z.number().int().min(1).max(10_000),
          })
          .strict(),
      )
      .min(1)
      .max(20),
    fijoPb: pb.default(0),
    periodoBase: periodo,
    fechaFormalizacion: fecha,
    mesesMinimos: z
      .number()
      .int()
      .min(0)
      .max(120)
      .default(PARAMETROS_CONTRATACION_PUBLICA.mesesMinimos),
    minimoEjecutadoPb: pb.default(
      PARAMETROS_CONTRATACION_PUBLICA.minimoEjecutadoPb,
    ),
    franquiciaPb: pb.default(0),
    decimalesKt: z
      .number()
      .int()
      .min(2)
      .max(6)
      .default(PARAMETROS_CONTRATACION_PUBLICA.decimalesKt),
    periodosExcluidos: z.array(periodoExcluido).max(50).default([]),
    notas: texto(1, 2000).nullable().optional(),
  })
  .strict();

const cuadre = <T extends { terminos: TerminoFormula[]; fijoPb: number }>(
  v: T,
) => formulaCuadrada(v.terminos, v.fijoPb);
const sinIndiceRepetido = <T extends { terminos: TerminoFormula[] }>(v: T) =>
  new Set(v.terminos.map((t) => t.indice)).size === v.terminos.length;

export const formulaRevisionSchema = formulaBase
  .refine(cuadre, {
    message: 'Los coeficientes y la parte fija deben sumar 1 (10.000 pb)',
    path: ['terminos'],
  })
  .refine(sinIndiceRepetido, {
    message: 'Índice repetido en la fórmula',
    path: ['terminos'],
  });
export type FormulaRevisionInput = z.infer<typeof formulaRevisionSchema>;

export const anularSchema = z.object({ motivo: texto(10, 500) }).strict();
export type AnularFase67Input = z.infer<typeof anularSchema>;

export const trasladoRevisionSchema = z
  .object({
    contratoSubcontrataId: z.string().uuid(),
    /** Parte de la revisión que se traslada (10.000 = toda). */
    trasladoPb: z.number().int().min(1).max(10_000),
    notas: texto(1, 2000).nullable().optional(),
  })
  .strict();
export type TrasladoRevisionInput = z.infer<typeof trasladoRevisionSchema>;

export const calcularRevisionSchema = z
  .object({
    certificationId: z.string().uuid().optional(),
    certSubcontrataId: z.string().uuid().optional(),
    /** Mes de la obra certificada; por defecto, el de la certificación. */
    periodo: periodo.optional(),
  })
  .strict()
  .refine(
    (v) =>
      (v.certificationId === undefined) !== (v.certSubcontrataId === undefined),
    {
      message: 'Indica una certificación de cliente o una de subcontrata',
      path: ['certificationId'],
    },
  );
export type CalcularRevisionInput = z.infer<typeof calcularRevisionSchema>;

export const facturarRevisionSchema = z
  .object({
    invoiceNumber: texto(1, 60),
    issueDate: fecha,
    dueDate: fecha.nullable().optional(),
    /** A la Administración no se factura con inversión del sujeto pasivo. */
    isp: z.boolean().default(false),
  })
  .strict();
export type FacturarRevisionInput = z.infer<typeof facturarRevisionSchema>;

export const clasificacionSchema = z
  .object({
    grupo: z.string().regex(/^[A-K]$/, 'Grupo de la A a la K'),
    subgrupo: z.number().int().min(1).max(9),
    categoria: z.number().int().min(1).max(6),
    fechaResolucion: fecha,
    caducidad: fecha,
    referencia: texto(2, 60).nullable().optional(),
  })
  .strict()
  .refine((v) => v.subgrupo <= (SUBGRUPOS_CLASIFICACION[v.grupo] ?? 0), {
    message: 'Subgrupo inexistente en ese grupo',
    path: ['subgrupo'],
  })
  .refine((v) => v.fechaResolucion <= v.caducidad, {
    message: 'La caducidad es anterior a la resolución',
    path: ['caducidad'],
  });
export type ClasificacionInput = z.infer<typeof clasificacionSchema>;

export const requisitoClasificacionQuerySchema = z
  .object({
    grupo: z.string().regex(/^[A-K]$/),
    subgrupo: z.coerce.number().int().min(1).max(9),
    valorEstimadoCentimos: centimos,
    plazoMeses: z.coerce.number().int().min(1).max(600),
  })
  .strict();
export type RequisitoClasificacionQuery = z.infer<
  typeof requisitoClasificacionQuerySchema
>;

export const reclamacionDemoraSchema = z
  .object({
    invoiceId: z.string().uuid(),
    /** Fecha de la certificación aprobada: fija el vencimiento legal. */
    fechaCertificacion: fecha,
    fechaPago: fecha,
    /** Tipo legal de demora del semestre, en pb (BCE + 8 puntos). */
    tipoPb: z.number().int().min(1).max(5_000),
    notas: texto(1, 2000).nullable().optional(),
  })
  .strict()
  .refine((v) => v.fechaCertificacion <= v.fechaPago, {
    message: 'El pago es anterior a la certificación',
    path: ['fechaPago'],
  });
export type ReclamacionDemoraInput = z.infer<typeof reclamacionDemoraSchema>;

export const cobrarDemoraSchema = z.object({ fechaCobro: fecha }).strict();
export type CobrarDemoraInput = z.infer<typeof cobrarDemoraSchema>;
