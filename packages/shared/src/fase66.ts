/**
 * Fase 66. Compra estratégica de obra y subcontratación. Reglas puras:
 * importes en céntimos `BigInt`, porcentajes en puntos básicos enteros e
 * índices de precios en milésimas. Los datos (adjudicaciones, facturas,
 * evaluaciones) los reúne la API: aquí solo se calculan.
 */
import { z } from 'zod';
import { mulDivRound } from './dinero';
import type { Transiciones } from './maquina-estados';

export const ORIGENES_PRECIO = ['comparativo', 'peticion', 'manual'] as const;
export type OrigenPrecio = (typeof ORIGENES_PRECIO)[number];

export const RESULTADOS_EVALUACION = [
  'homologado',
  'condicionado',
  'vetado',
] as const;
export type ResultadoEvaluacion = (typeof RESULTADOS_EVALUACION)[number];

export const CRITERIOS_EVALUACION = [
  'calidad',
  'plazo',
  'prl',
  'incidencias',
  'postventa',
] as const;
export type CriterioEvaluacion = (typeof CRITERIOS_EVALUACION)[number];
/** Peso de cada criterio sobre 100; si uno no aplica se reparte entre el resto. */
export const PESOS_EVALUACION: Record<CriterioEvaluacion, number> = {
  calidad: 30,
  plazo: 25,
  prl: 20,
  incidencias: 15,
  postventa: 10,
};

export const ESTADOS_ACUERDO_MARCO = [
  'borrador',
  'vigente',
  'cancelado',
] as const;
export type EstadoAcuerdoMarco = (typeof ESTADOS_ACUERDO_MARCO)[number];
/** Vencido no es un estado: se deduce de la fecha de fin. */
export const ACUERDO_MARCO_TRANSITIONS: Transiciones<EstadoAcuerdoMarco> = {
  borrador: ['vigente', 'cancelado'],
  vigente: ['cancelado'],
  cancelado: [],
};

export const TIPOS_EXCEPCION_COMPRA = [
  'pocas_ofertas',
  'no_mas_barato',
] as const;
export type TipoExcepcionCompra = (typeof TIPOS_EXCEPCION_COMPRA)[number];
export const LOTES_COMPRA = ['comparativo', 'peticion'] as const;
export type LoteCompra = (typeof LOTES_COMPRA)[number];
export const ESTADOS_EXCEPCION_COMPRA = [
  'pendiente',
  'aprobada',
  'rechazada',
] as const;
export type EstadoExcepcionCompra = (typeof ESTADOS_EXCEPCION_COMPRA)[number];
export const EXCEPCION_COMPRA_TRANSITIONS: Transiciones<EstadoExcepcionCompra> =
  {
    pendiente: ['aprobada', 'rechazada'],
    aprobada: [],
    rechazada: [],
  };

/** Umbrales del plan (Fase 66). Revisables con dirección antes de datos reales. */
export const UMBRALES_COMPRAS = {
  minimoOfertas: 3,
  /** Precio por encima de la referencia que salta como alerta. */
  desviacionPrecioPb: 1_500,
  /** Peso de DINTEL en la facturación del proveedor que salta como alerta. */
  dependenciaPb: 3_000,
  homologadoPb: 7_000,
  condicionadoPb: 5_000,
  /** PRL por debajo de esta nota veta al proveedor sea cual sea su media. */
  prlCritico: 50,
  /** Precios necesarios para que haya referencia de mercado. */
  muestraMinima: 3,
  /** Días hacia atrás en los que se revisan pedidos al buscar alertas. */
  diasAlertasPedidos: 90,
  /** Plazo máximo legal de pago entre empresas (Ley 3/2004). */
  plazoPagoMaximoDias: 60,
} as const;

export const CODIGOS_ERROR_FASE66 = {
  PERIODO_ABIERTO: 'PROCUREMENT_PERIOD_NOT_CLOSED',
  INDICADORES_CERRADOS: 'PROCUREMENT_KPIS_ALREADY_CLOSED',
  ACUERDO_NO_EDITABLE: 'FRAMEWORK_AGREEMENT_NOT_DRAFT',
  ACUERDO_SOLAPADO: 'FRAMEWORK_AGREEMENT_OVERLAP',
  EXCEPCION_DECIDIDA: 'PROCUREMENT_EXCEPTION_DECIDED',
  EXCEPCION_INNECESARIA: 'PROCUREMENT_EXCEPTION_NOT_NEEDED',
  EXCEPCION_DUPLICADA: 'PROCUREMENT_EXCEPTION_DUPLICATED',
  LOTE_NO_ADJUDICADO: 'PROCUREMENT_LOT_NOT_AWARDED',
  PRECIO_ANULADO: 'PRICE_BANK_ITEM_VOIDED',
  INDICE_NO_DISPONIBLE: 'PRICE_INDEX_MISSING',
} as const;

const DIEZ_MIL = 10_000n;

/**
 * Clave de búsqueda de un concepto: minúsculas, sin tildes y con un solo
 * espacio. La migración aplica la misma tabla de letras en SQL.
 */
const CON_TILDE = 'áéíóúàèìòùäëïöüâêîôûñç';
const SIN_TILDE = 'aeiouaeiouaeiouaeiounc';
export function normalizarConcepto(texto: string): string {
  let r = '';
  for (const c of texto.toLowerCase()) {
    const i = CON_TILDE.indexOf(c);
    r += i < 0 ? c : SIN_TILDE[i];
  }
  // Los mismos espacios que la versión SQL, ni uno más.
  return r.replace(/[ \t\n\r\f\v]+/g, ' ').replace(/^ | $/g, '');
}

/** Precio llevado de un índice a otro (índices en milésimas). */
export function actualizarPrecioConIndice(
  precioCents: bigint,
  indiceOrigen: bigint,
  indiceDestino: bigint,
): bigint {
  if (indiceOrigen <= 0n || indiceDestino <= 0n)
    throw new RangeError('Los índices de precios tienen que ser positivos');
  return mulDivRound(precioCents, indiceDestino, indiceOrigen);
}

export interface ReferenciaPrecio {
  n: number;
  medianaCents: bigint | null;
  minimoCents: bigint | null;
  maximoCents: bigint | null;
}

/** Mediana, mínimo y máximo de una muestra de precios ya actualizados. */
export function precioReferencia(precios: readonly bigint[]): ReferenciaPrecio {
  if (precios.length === 0)
    return { n: 0, medianaCents: null, minimoCents: null, maximoCents: null };
  const o = [...precios].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  const m = Math.floor(o.length / 2);
  const mediana = o.length % 2 ? o[m]! : mulDivRound(o[m - 1]! + o[m]!, 1n, 2n);
  return {
    n: o.length,
    medianaCents: mediana,
    minimoCents: o[0]!,
    maximoCents: o[o.length - 1]!,
  };
}

/** Diferencia en puntos básicos de un precio sobre su referencia. */
export function desviacionPrecio(
  precioCents: bigint,
  referenciaCents: bigint,
): number | null {
  if (referenciaCents <= 0n) return null;
  return Number(
    mulDivRound(precioCents - referenciaCents, DIEZ_MIL, referenciaCents),
  );
}

export interface Ahorro {
  presupuestoCents: bigint | null;
  adjudicadoCents: bigint;
  ahorroCents: bigint | null;
  /** Sobre el presupuesto; negativo si se adjudicó por encima. */
  ahorroPb: number | null;
}

/** Presupuesto de coste frente a lo adjudicado. Sin presupuesto no hay ahorro. */
export function ahorroContratacion(
  presupuestoCents: bigint | null,
  adjudicadoCents: bigint,
): Ahorro {
  if (presupuestoCents === null || presupuestoCents <= 0n)
    return {
      presupuestoCents,
      adjudicadoCents,
      ahorroCents: null,
      ahorroPb: null,
    };
  const ahorro = presupuestoCents - adjudicadoCents;
  return {
    presupuestoCents,
    adjudicadoCents,
    ahorroCents: ahorro,
    ahorroPb: Number(mulDivRound(ahorro, DIEZ_MIL, presupuestoCents)),
  };
}

/** Suma de ahorros: solo cuentan los lotes con presupuesto. */
export function sumarAhorros(a: readonly Ahorro[]): Ahorro {
  let presupuesto = 0n;
  let adjudicado = 0n;
  for (const x of a)
    if (x.presupuestoCents !== null && x.presupuestoCents > 0n) {
      presupuesto += x.presupuestoCents;
      adjudicado += x.adjudicadoCents;
    }
  return ahorroContratacion(presupuesto > 0n ? presupuesto : null, adjudicado);
}

export interface LoteOfertas {
  /** Importe total de cada oferta comparable (mismo alcance). */
  ofertas: readonly { contactId: string; importeCents: bigint }[];
  adjudicadoCents: bigint;
  /**
   * Lo más barato posible si no es la menor oferta entera: en una petición
   * adjudicada por líneas, la suma del mejor precio de cada línea.
   */
  masBaratoCents?: bigint;
  /** Excepciones aprobadas para el lote. */
  excepciones: readonly TipoExcepcionCompra[];
}

export interface DisciplinaLote {
  numeroOfertas: number;
  masBaratoCents: bigint | null;
  /** Se adjudicó por encima de la oferta más barata. */
  noMasBarato: boolean;
  /** Lo que el lote incumple y nadie ha justificado. */
  sinJustificar: TipoExcepcionCompra[];
}

/** Al menos tres ofertas y adjudicación a la más barata, o excepción aprobada. */
export function disciplinaOfertas(l: LoteOfertas): DisciplinaLote {
  const n = new Set(l.ofertas.map((o) => o.contactId)).size;
  let min: bigint | null = null;
  for (const o of l.ofertas)
    if (min === null || o.importeCents < min) min = o.importeCents;
  if (l.masBaratoCents !== undefined) min = l.masBaratoCents;
  const noMasBarato = min !== null && l.adjudicadoCents > min;
  const incumple: TipoExcepcionCompra[] = [];
  if (n < UMBRALES_COMPRAS.minimoOfertas) incumple.push('pocas_ofertas');
  if (noMasBarato) incumple.push('no_mas_barato');
  return {
    numeroOfertas: n,
    masBaratoCents: min,
    noMasBarato,
    sinJustificar: incumple.filter((t) => !l.excepciones.includes(t)),
  };
}

export type NotasEvaluacion = Partial<
  Record<CriterioEvaluacion, number | null>
>;

export interface Puntuacion {
  puntuacionPb: number;
  resultado: ResultadoEvaluacion;
  /** Por qué sale vetado aunque la media dé más. */
  motivoVeto: 'prl' | null;
}

/**
 * Media ponderada de las notas (0–100) que aplican, en puntos básicos.
 * Una nota de PRL bajo el mínimo veta: la CAE no se compensa con calidad.
 */
export function puntuacionProveedor(notas: NotasEvaluacion): Puntuacion {
  let peso = 0n;
  let suma = 0n;
  for (const c of CRITERIOS_EVALUACION) {
    const v = notas[c];
    if (v === null || v === undefined) continue;
    if (!Number.isInteger(v) || v < 0 || v > 100)
      throw new RangeError(`Nota de ${c} fuera de 0–100: ${v}`);
    peso += BigInt(PESOS_EVALUACION[c]);
    suma += BigInt(PESOS_EVALUACION[c] * v);
  }
  if (peso === 0n) throw new RangeError('La evaluación necesita alguna nota');
  // nota media (0–100) × 100 = puntos básicos
  const pb = Number(mulDivRound(suma, 100n, peso));
  const prl = notas.prl;
  if (prl !== null && prl !== undefined && prl < UMBRALES_COMPRAS.prlCritico)
    return { puntuacionPb: pb, resultado: 'vetado', motivoVeto: 'prl' };
  const resultado =
    pb >= UMBRALES_COMPRAS.homologadoPb
      ? 'homologado'
      : pb >= UMBRALES_COMPRAS.condicionadoPb
        ? 'condicionado'
        : 'vetado';
  return { puntuacionPb: pb, resultado, motivoVeto: null };
}

/** Peso de nuestras compras en la facturación del proveedor; null sin dato. */
export function dependenciaProveedor(
  comprasCents: bigint,
  facturacionCents: bigint | null,
): number | null {
  if (facturacionCents === null || facturacionCents <= 0n) return null;
  return Number(mulDivRound(comprasCents, DIEZ_MIL, facturacionCents));
}

export interface CuotaProveedor {
  contactId: string;
  importeCents: bigint;
  cuotaPb: number;
  acumuladoPb: number;
}

export interface Concentracion {
  totalCents: bigint;
  proveedores: number;
  top: CuotaProveedor[];
  /** Cuota de los diez primeros. */
  top10Pb: number;
  /** Herfindahl–Hirschman en escala 0–10 000. */
  hhi: number;
}

/** Top de proveedores por importe, con su cuota y el índice HHI. */
export function concentracionProveedores(
  importes: readonly { contactId: string; importeCents: bigint }[],
  limite = 10,
): Concentracion {
  const porProveedor = new Map<string, bigint>();
  for (const i of importes)
    if (i.importeCents > 0n)
      porProveedor.set(
        i.contactId,
        (porProveedor.get(i.contactId) ?? 0n) + i.importeCents,
      );
  const orden = [...porProveedor.entries()].sort((a, b) =>
    a[1] === b[1] ? a[0].localeCompare(b[0]) : a[1] > b[1] ? -1 : 1,
  );
  const total = orden.reduce((s, [, v]) => s + v, 0n);
  const cuota = (v: bigint) =>
    total > 0n ? Number(mulDivRound(v, DIEZ_MIL, total)) : 0;
  let acumulado = 0n;
  const top = orden.slice(0, limite).map(([contactId, v]) => {
    acumulado += v;
    return {
      contactId,
      importeCents: v,
      cuotaPb: cuota(v),
      acumuladoPb: cuota(acumulado),
    };
  });
  let hhi = 0n;
  // Σ cuota² con cuota en tanto por uno, llevado a 0–10 000.
  if (total > 0n) for (const [, v] of orden) hhi += v * v * DIEZ_MIL;
  return {
    totalCents: total,
    proveedores: orden.length,
    top,
    top10Pb: cuota(orden.slice(0, 10).reduce((s, [, v]) => s + v, 0n)),
    hhi: total > 0n ? Number(mulDivRound(hhi, 1n, total * total)) : 0,
  };
}

export interface TramoRappel {
  desdeCentimos: string;
  pb: number;
}

export interface Rappel {
  volumenCents: bigint;
  /** Porcentaje del tramo alcanzado; 0 si no llega al primero. */
  pb: number;
  rappelCents: bigint;
  siguiente: { desdeCents: bigint; pb: number; faltaCents: bigint } | null;
}

/**
 * Rappel «a origen»: el porcentaje del tramo alcanzado se aplica a todo el
 * volumen del acuerdo, que es como se pactan en obra.
 */
export function rappelDevengado(
  volumenCents: bigint,
  tramos: readonly TramoRappel[],
): Rappel {
  const t = [...tramos]
    .map((x) => ({ desde: BigInt(x.desdeCentimos), pb: x.pb }))
    .sort((a, b) => (a.desde < b.desde ? -1 : 1));
  let pb = 0;
  let siguiente: Rappel['siguiente'] = null;
  for (const x of t) {
    if (volumenCents >= x.desde) pb = x.pb;
    else {
      siguiente = {
        desdeCents: x.desde,
        pb: x.pb,
        faltaCents: x.desde - volumenCents,
      };
      break;
    }
  }
  return {
    volumenCents,
    pb,
    rappelCents: mulDivRound(volumenCents, BigInt(pb), DIEZ_MIL),
    siguiente,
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
const nota = z.number().int().min(0).max(100).nullable().optional();
const familia = texto(2, 60);

export const periodoComprasSchema = periodo;
export const serieIndiceSchema = z
  .string()
  .regex(/^[a-z0-9_-]{2,40}$/, 'Serie: minúsculas, cifras, - o _');

export const bancoPreciosQuerySchema = z
  .object({
    q: texto(2, 100).optional(),
    unidad: texto(1, 10).optional(),
    familia: familia.optional(),
    zona: texto(2, 60).optional(),
    proveedorId: z.string().uuid().optional(),
    projectId: z.string().uuid().optional(),
    desde: fecha.optional(),
    hasta: fecha.optional(),
    /** Serie de índices para llevar los precios a hoy; sin ella, sin actualizar. */
    serie: serieIndiceSchema.optional(),
  })
  .strict()
  .refine((v) => !v.desde || !v.hasta || v.desde <= v.hasta, {
    message: 'El intervalo de fechas está al revés',
    path: ['hasta'],
  });
export type BancoPreciosQuery = z.infer<typeof bancoPreciosQuerySchema>;

export const precioManualSchema = z
  .object({
    concepto: texto(3, 500),
    unidad: texto(1, 10),
    precioCentimos: centimos,
    fecha,
    familia: familia.nullable().optional(),
    zona: texto(2, 60).nullable().optional(),
    proveedorId: z.string().uuid().nullable().optional(),
    projectId: z.string().uuid().nullable().optional(),
  })
  .strict();
export type PrecioManualInput = z.infer<typeof precioManualSchema>;

export const anularPrecioSchema = z.object({ motivo: texto(10, 500) }).strict();
export type AnularPrecioInput = z.infer<typeof anularPrecioSchema>;

export const indicePrecioSchema = z
  .object({
    /** Valor del índice en milésimas (104,235 → 104235). */
    valorMilesimas: z.number().int().positive().max(1_000_000_000),
    fuente: texto(3, 200).nullable().optional(),
  })
  .strict();
export type IndicePrecioInput = z.infer<typeof indicePrecioSchema>;

export const evaluacionProveedorSchema = z
  .object({
    fecha,
    projectId: z.string().uuid().nullable().optional(),
    familia: familia.nullable().optional(),
    calidad: nota,
    plazo: nota,
    prl: nota,
    incidencias: nota,
    postventa: nota,
    /** Facturación anual del proveedor, aportada o de fuente externa. */
    facturacionProveedorCentimos: centimos.nullable().optional(),
    notas: texto(3, 2000).nullable().optional(),
  })
  .strict()
  .refine((v) => CRITERIOS_EVALUACION.some((c) => v[c] != null), {
    message: 'La evaluación necesita alguna nota',
    path: ['calidad'],
  });
export type EvaluacionProveedorInput = z.infer<
  typeof evaluacionProveedorSchema
>;

const tramo = z
  .object({ desdeCentimos: centimos, pb: z.number().int().min(1).max(5_000) })
  .strict();

export const acuerdoMarcoSchema = z
  .object({
    codigo: z
      .string()
      .trim()
      .regex(
        /^[A-Za-z0-9._/-]{2,30}$/,
        'Código: 2–30 letras, cifras o . _ / -',
      ),
    proveedorId: z.string().uuid(),
    familia,
    desde: fecha,
    hasta: fecha,
    plazoPagoDias: z
      .number()
      .int()
      .min(0)
      .max(
        UMBRALES_COMPRAS.plazoPagoMaximoDias,
        'El plazo de pago no puede pasar de 60 días (Ley 3/2004)',
      ),
    tramos: z.array(tramo).max(10),
    notas: texto(3, 2000).nullable().optional(),
  })
  .strict()
  .superRefine((v, ctx) => {
    if (v.desde > v.hasta)
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['hasta'],
        message: 'El acuerdo acaba antes de empezar',
      });
    const desdes = v.tramos.map((t) => BigInt(t.desdeCentimos));
    for (let i = 1; i < desdes.length; i++)
      if (
        desdes[i]! <= desdes[i - 1]! ||
        v.tramos[i]!.pb <= v.tramos[i - 1]!.pb
      )
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['tramos', i],
          message: 'Los tramos van de menor a mayor volumen y porcentaje',
        });
  });
export type AcuerdoMarcoInput = z.infer<typeof acuerdoMarcoSchema>;

export const acuerdosMarcoQuerySchema = z
  .object({
    estado: z.enum(ESTADOS_ACUERDO_MARCO).optional(),
    proveedorId: z.string().uuid().optional(),
  })
  .strict();
export type AcuerdosMarcoQuery = z.infer<typeof acuerdosMarcoQuerySchema>;

export const excepcionCompraSchema = z
  .object({
    lote: z.enum(LOTES_COMPRA),
    loteId: z.string().uuid(),
    tipo: z.enum(TIPOS_EXCEPCION_COMPRA),
    motivo: texto(10, 1000),
  })
  .strict();
export type ExcepcionCompraInput = z.infer<typeof excepcionCompraSchema>;

export const decidirExcepcionSchema = z
  .object({ aprobar: z.boolean(), nota: texto(3, 1000) })
  .strict();
export type DecidirExcepcionInput = z.infer<typeof decidirExcepcionSchema>;

export const excepcionesCompraQuerySchema = z
  .object({ estado: z.enum(ESTADOS_EXCEPCION_COMPRA).optional() })
  .strict();
export type ExcepcionesCompraQuery = z.infer<
  typeof excepcionesCompraQuerySchema
>;

export const indicadoresComprasQuerySchema = z
  .object({ periodo: periodo.optional() })
  .strict();
export type IndicadoresComprasQuery = z.infer<
  typeof indicadoresComprasQuerySchema
>;
