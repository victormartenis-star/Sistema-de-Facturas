/**
 * Fase 37 — Facturación B2B y transporte fiscal.
 *
 * Reglas de negocio:
 *  1. Importes exactos en céntimos `BigInt`. Cantidad en milésimas y precio
 *     en diezmilésimas: base de línea = cantidad × precio / 10⁵ con redondeo
 *     half-up simétrico; el IVA se redondea POR TIPO (libro de IVA) y la
 *     retención de garantía se calcula sobre la base. Mismo modo que
 *     `computeVatBreakdown`, para que la factura materializada en `invoices`
 *     cuadre al céntimo.
 *  2. ISP (inversión del sujeto pasivo): el IVA repercutido es cero y se
 *     informa la cuota autorrepercutida teórica; cada línea con ISP exige un
 *     tipo positivo.
 *  3. total = base + IVA; líquido = total − retención.
 *  4. Numeración sin huecos por serie y año (`<prefijo>-<año>-<000001>`),
 *     asignada al EMITIR. Las rectificativas usan una serie rectificativa.
 *  5. Una factura emitida no se edita: se rectifica (total o por
 *     diferencias). Una rectificativa no se rectifica; una total excluye
 *     cualquier otra; la base neta acumulada nunca cambia de signo.
 *  6. Cada línea se imputa a obra O a centro de coste, nunca a ambos.
 *  7. Transporte fiscal: borrador → expedido → entregado; borrador o
 *     expedido → anulado (con motivo, y solo si no está facturado). Solo un
 *     transporte expedido o entregado se vincula a una factura B2B emitida,
 *     del mismo destinatario y con alguna línea en la obra del transporte.
 */
import { z } from 'zod';
import { mulDivRound } from './dinero';
import { nifValido, normalizarNif } from './fase28';
import {
  FACTURAE_REASON_CODES,
  facturaeReasonCodeErrors,
} from './facturae-reason';
import { RECTIFICATION_MOTIVES } from './invoices';
import type { Transiciones } from './maquina-estados';

/* ─────────────────────────────── errores ─────────────────────────────── */

export class ErrorB2b extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly detalle?: Record<string, unknown>,
  ) {
    super(message);
    this.name = 'ErrorB2b';
  }
}

/** Códigos de conflicto de estado (409); el resto de `ErrorB2b` son 422. */
export const CODIGOS_CONFLICTO_B2B = [
  'B2B_INVOICE_NOT_DRAFT',
  'B2B_INVOICE_NOT_RECTIFIABLE',
  'B2B_ALREADY_RECTIFIED_TOTAL',
  'B2B_HAS_DIFFERENCE_RECTIFICATIONS',
  'B2B_SERIES_INACTIVE',
  'TRANSPORT_INVALID_TRANSITION',
  'TRANSPORT_ALREADY_INVOICED',
  'TRANSPORT_NOT_SHIPPED',
  'B2B_INVOICE_NOT_ISSUED',
] as const;

/* ─────────────────────────────── catálogos ─────────────────────────────── */

export const TIPOS_IVA_B2B_BP = [0, 400, 500, 1000, 2100] as const;
export type TipoIvaB2bBp = (typeof TIPOS_IVA_B2B_BP)[number];

export const ESTADOS_FACTURA_B2B = ['borrador', 'emitida', 'anulada'] as const;
export type EstadoFacturaB2b = (typeof ESTADOS_FACTURA_B2B)[number];

/**
 * Factura B2B: el borrador se emite o se anula; una emitida es terminal
 * (se corrige con una rectificativa, que es otra factura).
 */
export const FACTURA_B2B_TRANSITIONS: Transiciones<EstadoFacturaB2b> = {
  borrador: ['emitida', 'anulada'],
  emitida: [],
  anulada: [],
};

export const CLASES_RECTIFICACION_B2B = ['total', 'diferencias'] as const;
export type ClaseRectificacionB2b = (typeof CLASES_RECTIFICACION_B2B)[number];

export const ESTADOS_TRANSPORTE = [
  'borrador',
  'expedido',
  'entregado',
  'anulado',
] as const;
export type EstadoTransporte = (typeof ESTADOS_TRANSPORTE)[number];

export const ESTADOS_FISCALES_TRANSPORTE = [
  'sin_factura',
  'facturado',
] as const;
export type EstadoFiscalTransporte =
  (typeof ESTADOS_FISCALES_TRANSPORTE)[number];

/* ─────────────────────────────── contratos ─────────────────────────────── */

const fecha = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'Formato esperado: AAAA-MM-DD')
  .refine(
    (v) => new Date(`${v}T00:00:00.000Z`).toISOString().slice(0, 10) === v,
    'Fecha no válida',
  );
const centimos = z.string().regex(/^(0|-?[1-9]\d*)$/);
const enteroPositivoTexto = z
  .string()
  .regex(/^[1-9]\d{0,14}$/, 'Entero positivo en texto');
const enteroNoNegativoTexto = z
  .string()
  .regex(/^(0|[1-9]\d{0,14})$/, 'Entero no negativo en texto');
const version = z.number().int().positive().max(2_147_483_647);
const texto = (max: number, min = 1) => z.string().trim().min(min).max(max);

const tipoIvaBp = z
  .number()
  .int()
  .refine((v) => (TIPOS_IVA_B2B_BP as readonly number[]).includes(v), {
    message: 'Tipo de IVA no válido (0, 4, 5, 10 o 21 %)',
  });

export const lineaB2bSchema = z
  .object({
    descripcion: texto(300),
    /** Milésimas de unidad; negativa solo en rectificativas por diferencias. */
    cantidadMilesimas: z
      .string()
      .regex(/^-?[1-9]\d{0,14}$/, 'Cantidad en milésimas distinta de cero'),
    /** Precio unitario en diezmilésimas de euro (12,3456 € = "123456"). */
    precioDiezmilesimas: enteroNoNegativoTexto,
    tipoIvaBp,
    projectId: z.string().uuid().nullish(),
    costCenterId: z.string().uuid().nullish(),
  })
  .refine((l) => !l.projectId !== !l.costCenterId, {
    message: 'Cada línea se imputa a una obra o a un centro de coste',
    path: ['projectId'],
  });
export type LineaB2bInput = z.input<typeof lineaB2bSchema>;
export type LineaB2b = z.output<typeof lineaB2bSchema>;

const reglasIsp = (
  v: { isp: boolean; lineas: { tipoIvaBp: number }[] },
  ctx: z.RefinementCtx,
) => {
  if (v.isp && v.lineas.some((l) => l.tipoIvaBp === 0)) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['lineas'],
      message: 'Con inversión del sujeto pasivo cada línea lleva tipo de IVA',
    });
  }
};

export const serieFacturacionCreateSchema = z.object({
  codigo: z
    .string()
    .trim()
    .regex(/^[A-Z0-9-]{1,10}$/, 'Código: letras mayúsculas, dígitos y guion'),
  nombre: texto(100),
  prefijo: z
    .string()
    .trim()
    .regex(/^[A-Z0-9]{1,6}$/, 'Prefijo de 1 a 6 letras o dígitos')
    .refine((p) => p !== 'R', 'El prefijo R está reservado'),
  rectificativa: z.boolean().default(false),
});
export type SerieFacturacionCreateInput = z.input<
  typeof serieFacturacionCreateSchema
>;

export const serieFacturacionDtoSchema = z.object({
  id: z.string().uuid(),
  codigo: z.string(),
  nombre: z.string(),
  prefijo: z.string(),
  rectificativa: z.boolean(),
  activa: z.boolean(),
  version,
});
export type SerieFacturacionDto = z.infer<typeof serieFacturacionDtoSchema>;

export const facturaB2bCreateSchema = z
  .object({
    serieId: z.string().uuid(),
    contactId: z.string().uuid(),
    fechaEmision: fecha,
    fechaVencimiento: fecha.nullish(),
    isp: z.boolean().default(false),
    /** Retención de garantía en puntos básicos (500 = 5 %), máximo 20 %. */
    retencionBp: z.number().int().min(0).max(2000).default(0),
    fechaLiberacionRetencion: fecha.nullish(),
    notas: z.string().trim().max(1000).nullish(),
    lineas: z.array(lineaB2bSchema).min(1).max(200),
  })
  .superRefine((v, ctx) => {
    reglasIsp(v, ctx);
    if (v.fechaVencimiento && v.fechaVencimiento < v.fechaEmision) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['fechaVencimiento'],
        message: 'El vencimiento no puede ser anterior a la emisión',
      });
    }
    if (v.lineas.some((l) => l.cantidadMilesimas.startsWith('-'))) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['lineas'],
        message: 'Las cantidades negativas solo caben en rectificativas',
      });
    }
  });
export type FacturaB2bCreateInput = z.input<typeof facturaB2bCreateSchema>;
export type FacturaB2bCreate = z.output<typeof facturaB2bCreateSchema>;

export const facturaB2bRectificarSchema = z
  .object({
    clase: z.enum(CLASES_RECTIFICACION_B2B),
    /** Serie rectificativa (`rectificativa = true`). */
    serieId: z.string().uuid(),
    fechaEmision: fecha,
    motivo: texto(240, 5),
    motivoRectificacion: z.enum(RECTIFICATION_MOTIVES),
    codigoFacturae: z
      .string()
      .refine((c) => Object.hasOwn(FACTURAE_REASON_CODES, c), {
        message: 'Código de motivo Facturae no válido',
      }),
    /** Obligatorias por diferencias; prohibidas en la total (se derivan). */
    lineas: z.array(lineaB2bSchema).min(1).max(200).optional(),
  })
  .superRefine((v, ctx) => {
    for (const message of facturaeReasonCodeErrors(
      v.motivoRectificacion,
      v.codigoFacturae,
    )) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['codigoFacturae'],
        message,
      });
    }
    if (v.clase === 'diferencias' && !v.lineas) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['lineas'],
        message: 'La rectificativa por diferencias necesita líneas',
      });
    }
    if (v.clase === 'total' && v.lineas) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['lineas'],
        message: 'La rectificativa total deriva sus líneas de la original',
      });
    }
  });
export type FacturaB2bRectificarInput = z.input<
  typeof facturaB2bRectificarSchema
>;

const desgloseIvaDto = z.object({
  tipoIvaBp: z.number().int(),
  baseCentimos: centimos,
  cuotaCentimos: centimos,
});

export const facturaB2bDtoSchema = z.object({
  id: z.string().uuid(),
  serieId: z.string().uuid(),
  numero: z.string().nullable(),
  contactId: z.string().uuid(),
  fechaEmision: z.string(),
  fechaVencimiento: z.string().nullable(),
  isp: z.boolean(),
  retencionBp: z.number().int(),
  estado: z.enum(ESTADOS_FACTURA_B2B),
  rectificaId: z.string().uuid().nullable(),
  claseRectificacion: z.enum(CLASES_RECTIFICACION_B2B).nullable(),
  motivoRectificacion: z.enum(RECTIFICATION_MOTIVES).nullable(),
  codigoFacturae: z.string().nullable(),
  baseCentimos: centimos,
  ivaCentimos: centimos,
  ivaAutorrepercutidoCentimos: centimos,
  retencionCentimos: centimos,
  totalCentimos: centimos,
  liquidoCentimos: centimos,
  desgloseIva: z.array(desgloseIvaDto),
  lineas: z.array(
    z.object({
      id: z.string().uuid(),
      posicion: z.number().int(),
      descripcion: z.string(),
      cantidadMilesimas: z.string(),
      precioDiezmilesimas: z.string(),
      tipoIvaBp: z.number().int(),
      baseCentimos: centimos,
      projectId: z.string().uuid().nullable(),
      costCenterId: z.string().uuid().nullable(),
    }),
  ),
  /** Factura contable materializada al emitir (asiento y vencimientos). */
  invoiceId: z.string().uuid().nullable(),
  emitidaEn: z.string().nullable(),
  version,
});
export type FacturaB2bDto = z.infer<typeof facturaB2bDtoSchema>;

const matricula = z
  .string()
  .transform(normalizarMatricula)
  .refine((m) => /^[A-Z0-9]{4,10}$/.test(m), 'Matrícula no válida');
const codigoPostal = z
  .string()
  .regex(/^(0[1-9]|[1-4]\d|5[0-2])\d{3}$/, 'Código postal no válido');

export const lineaTransporteSchema = z.object({
  descripcion: texto(300),
  articuloId: z.string().uuid().nullish(),
  cantidadMilesimas: enteroPositivoTexto,
  unidad: texto(10),
  pesoGramos: enteroPositivoTexto,
  valorCentimos: enteroNoNegativoTexto,
});

export const transporteCreateSchema = z
  .object({
    projectId: z.string().uuid(),
    cargadorNombre: texto(200),
    cargadorNif: z
      .string()
      .transform(normalizarNif)
      .refine(nifValido, 'NIF del cargador no válido'),
    transportistaId: z.string().uuid(),
    consignatarioId: z.string().uuid(),
    matricula,
    matriculaRemolque: matricula.nullish(),
    origenDireccion: texto(200),
    origenCp: codigoPostal,
    destinoDireccion: texto(200),
    destinoCp: codigoPostal,
    fechaCarga: fecha,
    lineas: z.array(lineaTransporteSchema).min(1).max(100),
  })
  .refine(
    (v) =>
      v.origenCp !== v.destinoCp ||
      v.origenDireccion.toLowerCase() !== v.destinoDireccion.toLowerCase(),
    {
      message: 'Origen y destino no pueden coincidir',
      path: ['destinoDireccion'],
    },
  );
export type TransporteCreateInput = z.input<typeof transporteCreateSchema>;

export const transporteEntregarSchema = z.object({ fechaEntrega: fecha });
export const transporteAnularSchema = z.object({ motivo: texto(240, 5) });
export const transporteVincularSchema = z.object({
  facturaB2bId: z.string().uuid(),
});

export const transporteDtoSchema = z.object({
  id: z.string().uuid(),
  numero: z.string().nullable(),
  projectId: z.string().uuid(),
  facturaB2bId: z.string().uuid().nullable(),
  cargadorNombre: z.string(),
  cargadorNif: z.string(),
  transportistaId: z.string().uuid(),
  transportistaNif: z.string(),
  consignatarioId: z.string().uuid(),
  matricula: z.string(),
  matriculaRemolque: z.string().nullable(),
  origenDireccion: z.string(),
  origenCp: z.string(),
  destinoDireccion: z.string(),
  destinoCp: z.string(),
  fechaCarga: z.string(),
  fechaEntrega: z.string().nullable(),
  estado: z.enum(ESTADOS_TRANSPORTE),
  estadoFiscal: z.enum(ESTADOS_FISCALES_TRANSPORTE),
  pesoTotalGramos: z.string(),
  valorMercanciaCentimos: centimos,
  motivoAnulacion: z.string().nullable(),
  lineas: z.array(
    z.object({
      id: z.string().uuid(),
      posicion: z.number().int(),
      descripcion: z.string(),
      articuloId: z.string().uuid().nullable(),
      cantidadMilesimas: z.string(),
      unidad: z.string(),
      pesoGramos: z.string(),
      valorCentimos: centimos,
    }),
  ),
  version,
});
export type TransporteDto = z.infer<typeof transporteDtoSchema>;

/* ─────────────────────────── funciones puras ─────────────────────────── */

export function normalizarMatricula(m: string): string {
  return m.toUpperCase().replace(/[\s-]/g, '');
}

/** Base de línea en céntimos: milésimas × diezmilésimas / 10⁵, half-up simétrico. */
export function baseLineaB2bCentimos(
  cantidadMilesimas: bigint,
  precioDiezmilesimas: bigint,
): bigint {
  return mulDivRound(cantidadMilesimas, precioDiezmilesimas, 100_000n);
}

/** `importe × bp / 10 000`, half-up simétrico (igual que `applyPct`). */
export function aplicarBp(centimosBase: bigint, bp: number): bigint {
  return mulDivRound(centimosBase, BigInt(bp), 10_000n);
}

export interface ImportesFacturaB2b {
  basesLinea: bigint[];
  desglose: { tipoIvaBp: number; base: bigint; cuota: bigint }[];
  base: bigint;
  iva: bigint;
  ivaAutorrepercutido: bigint;
  retencion: bigint;
  total: bigint;
  liquido: bigint;
}

export function calcularFacturaB2b(p: {
  lineas: readonly {
    cantidadMilesimas: bigint | string;
    precioDiezmilesimas: bigint | string;
    tipoIvaBp: number;
  }[];
  isp: boolean;
  retencionBp: number;
}): ImportesFacturaB2b {
  const basesLinea = p.lineas.map((l) =>
    baseLineaB2bCentimos(
      BigInt(l.cantidadMilesimas),
      BigInt(l.precioDiezmilesimas),
    ),
  );
  const porTipo = new Map<number, bigint>();
  p.lineas.forEach((l, i) =>
    porTipo.set(l.tipoIvaBp, (porTipo.get(l.tipoIvaBp) ?? 0n) + basesLinea[i]),
  );
  const desglose = [...porTipo.entries()]
    .sort(([a], [b]) => a - b)
    .map(([tipoIvaBp, base]) => ({
      tipoIvaBp,
      base,
      cuota: aplicarBp(base, tipoIvaBp),
    }));
  const base = desglose.reduce((s, g) => s + g.base, 0n);
  const teorico = desglose.reduce((s, g) => s + g.cuota, 0n);
  const iva = p.isp ? 0n : teorico;
  const retencion = aplicarBp(base, p.retencionBp);
  const total = base + iva;
  return {
    basesLinea,
    desglose,
    base,
    iva,
    ivaAutorrepercutido: p.isp ? teorico : 0n,
    retencion,
    total,
    liquido: total - retencion,
  };
}

export function formatearNumeroB2b(
  prefijo: string,
  anio: number,
  secuencia: number,
): string {
  if (!Number.isInteger(secuencia) || secuencia < 1 || secuencia > 999_999) {
    throw new ErrorB2b(
      'B2B_SERIES_EXHAUSTED',
      'La serie ha agotado su numeración',
    );
  }
  return `${prefijo}-${anio}-${String(secuencia).padStart(6, '0')}`;
}

/** Líneas de una rectificativa total: las de la original con cantidad opuesta. */
export function lineasRectificacionTotal<
  T extends { cantidadMilesimas: string },
>(lineas: readonly T[]): T[] {
  return lineas.map((l) => ({
    ...l,
    cantidadMilesimas: (-BigInt(l.cantidadMilesimas)).toString(),
  }));
}

/**
 * Comprueba que la original admite la rectificación. Lanza `ErrorB2b`.
 * `nuevaBase` es la base (con signo) de la rectificativa que se crea.
 */
export function validarRectificacionB2b(p: {
  original: {
    estado: EstadoFacturaB2b;
    esRectificativa: boolean;
    base: bigint;
  };
  existentes: readonly { clase: ClaseRectificacionB2b; base: bigint }[];
  clase: ClaseRectificacionB2b;
  nuevaBase: bigint;
}): void {
  if (p.original.estado !== 'emitida' || p.original.esRectificativa) {
    throw new ErrorB2b(
      'B2B_INVOICE_NOT_RECTIFIABLE',
      'Solo se rectifica una factura B2B emitida que no sea rectificativa',
    );
  }
  if (p.existentes.some((e) => e.clase === 'total')) {
    throw new ErrorB2b(
      'B2B_ALREADY_RECTIFIED_TOTAL',
      'La factura ya tiene una rectificativa total',
    );
  }
  if (p.clase === 'total' && p.existentes.length > 0) {
    throw new ErrorB2b(
      'B2B_HAS_DIFFERENCE_RECTIFICATIONS',
      'La factura ya tiene rectificativas por diferencias',
    );
  }
  const neta =
    p.original.base +
    p.existentes.reduce((s, e) => s + e.base, 0n) +
    p.nuevaBase;
  const signo = (v: bigint) => (v < 0n ? -1 : 1);
  if (neta !== 0n && signo(neta) !== signo(p.original.base)) {
    throw new ErrorB2b(
      'B2B_RECTIFICATION_EXCEEDS',
      'La rectificación supera el importe de la factura original',
      { netaCentimos: neta.toString() },
    );
  }
}

export function totalesTransporte(
  lineas: readonly {
    pesoGramos: string | bigint;
    valorCentimos: string | bigint;
  }[],
): { pesoGramos: bigint; valorCentimos: bigint } {
  return lineas.reduce<{ pesoGramos: bigint; valorCentimos: bigint }>(
    (t, l) => ({
      pesoGramos: t.pesoGramos + BigInt(l.pesoGramos),
      valorCentimos: t.valorCentimos + BigInt(l.valorCentimos),
    }),
    { pesoGramos: 0n, valorCentimos: 0n },
  );
}

const TRANSICIONES_TRANSPORTE: Record<
  EstadoTransporte,
  readonly EstadoTransporte[]
> = {
  borrador: ['expedido', 'anulado'],
  expedido: ['entregado', 'anulado'],
  entregado: [],
  anulado: [],
};

export function exigirTransicionTransporte(
  t: { estado: EstadoTransporte; estadoFiscal: EstadoFiscalTransporte },
  hasta: EstadoTransporte,
): void {
  if (!TRANSICIONES_TRANSPORTE[t.estado].includes(hasta)) {
    throw new ErrorB2b(
      'TRANSPORT_INVALID_TRANSITION',
      `Un transporte ${t.estado} no puede pasar a ${hasta}`,
    );
  }
  if (hasta === 'anulado' && t.estadoFiscal === 'facturado') {
    throw new ErrorB2b(
      'TRANSPORT_ALREADY_INVOICED',
      'Un transporte facturado no se anula: rectifique la factura',
    );
  }
}

/** Reglas para vincular un transporte a una factura B2B. Lanza `ErrorB2b`. */
export function validarVinculoTransporte(p: {
  transporte: {
    estado: EstadoTransporte;
    estadoFiscal: EstadoFiscalTransporte;
    projectId: string;
    consignatarioId: string;
  };
  factura: {
    estado: EstadoFacturaB2b;
    esRectificativa: boolean;
    contactId: string;
    projectIds: readonly (string | null)[];
  };
}): void {
  if (p.transporte.estadoFiscal === 'facturado') {
    throw new ErrorB2b(
      'TRANSPORT_ALREADY_INVOICED',
      'El transporte ya está vinculado a una factura',
    );
  }
  if (
    p.transporte.estado !== 'expedido' &&
    p.transporte.estado !== 'entregado'
  ) {
    throw new ErrorB2b(
      'TRANSPORT_NOT_SHIPPED',
      'Solo se factura un transporte expedido o entregado',
    );
  }
  if (p.factura.estado !== 'emitida' || p.factura.esRectificativa) {
    throw new ErrorB2b(
      'B2B_INVOICE_NOT_ISSUED',
      'El transporte se vincula a una factura B2B ordinaria emitida',
    );
  }
  if (
    p.factura.contactId !== p.transporte.consignatarioId ||
    !p.factura.projectIds.includes(p.transporte.projectId)
  ) {
    throw new ErrorB2b(
      'TRANSPORT_INVOICE_MISMATCH',
      'La factura no corresponde al destinatario ni a la obra del transporte',
    );
  }
}
