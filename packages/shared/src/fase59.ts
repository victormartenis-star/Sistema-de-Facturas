/**
 * Fase 59 · Calidad de activos: deterioros, dudoso cobro y retenciones de
 * obra. Reglas puras en céntimos `bigint`, sin base de datos ni reloj: la
 * fecha de referencia entra como parámetro.
 */
import { z } from 'zod';
import type { Transiciones } from './maquina-estados';
import { daysBetween } from './calculo';

export const TIPOS_DETERIORO = ['existencias', 'credito'] as const;
export type TipoDeterioro = (typeof TIPOS_DETERIORO)[number];
/** 3930 obra / productos en curso; 3950 productos terminados (ADR-F1). */
export const CUENTAS_DETERIORO_EXISTENCIAS = ['3930', '3950'] as const;
export type CuentaDeterioroExistencias =
  (typeof CUENTAS_DETERIORO_EXISTENCIAS)[number];
export const ESTADOS_DETERIORO = [
  'propuesto',
  'aprobado',
  'rechazado',
  'revertido',
  'baja',
] as const;
export type EstadoDeterioro = (typeof ESTADOS_DETERIORO)[number];
/** Una reversión parcial no cambia el estado. Igual que el trigger de la base. */
export const DETERIORO_TRANSITIONS: Transiciones<EstadoDeterioro> = {
  propuesto: ['aprobado', 'rechazado'],
  aprobado: ['revertido', 'baja'],
  rechazado: [],
  revertido: [],
  baja: [],
};
export const TIPOS_GESTION_COBRO = [
  'llamada',
  'correo',
  'burofax',
  'requerimiento',
  'reclamacion_judicial',
  'concurso',
  /** Auto de apertura de la fase de liquidación del concurso. */
  'concurso_liquidacion',
  /** Procedimiento judicial o arbitral sobre la existencia o la cuantía. */
  'litigio_existencia',
  'acuerdo_pago',
  'otra',
] as const;
export type TipoGestionCobro = (typeof TIPOS_GESTION_COBRO)[number];
/** Días sin gestión a partir de los que un dudoso salta en la revisión. */
export const DIAS_SIN_GESTION = 60;
/** Plazo de garantía por defecto tras la recepción (art. 243 LCSP: mínimo un año). */
export const MESES_GARANTIA = 12;

export const CODIGOS_ERROR_FASE59 = {
  NO_ENCONTRADO: 'IMPAIRMENT_NOT_FOUND',
  ESTADO: 'IMPAIRMENT_INVALID_STATE',
  REFERENCIA: 'IMPAIRMENT_REFERENCE_TAKEN',
  FACTURA: 'IMPAIRMENT_INVOICE_INVALID',
  SIN_PENDIENTE: 'IMPAIRMENT_NOTHING_PENDING',
  OBRA: 'IMPAIRMENT_PROJECT_INVALID',
  DOCUMENTO: 'IMPAIRMENT_DOCUMENT_INVALID',
  IMPORTE: 'IMPAIRMENT_AMOUNT_INVALID',
  DESDE_EXPEDIENTE: 'IMPAIRMENT_REVERSE_FROM_FILE',
  REVISION_ABIERTA: 'ASSET_REVIEW_OPEN_FILES',
  REVISION_FIRMADA: 'ASSET_REVIEW_ALREADY_SIGNED',
  RETENCION: 'RETENTION_NOT_FOUND',
  ALCANCE: 'ASSET_QUALITY_SCOPE_RESTRICTED',
} as const;

/** Cuentas que la fase necesita (Fase 53 + 650 del PGC), con su nombre. */
export const CUENTAS_FASE59: readonly [
  string,
  string,
  'activo' | 'gasto' | 'ingreso',
][] = [
  ['393', 'Deterioro de productos en curso', 'activo'],
  ['3930', 'Deterioro de productos en curso', 'activo'],
  ['395', 'Deterioro de productos terminados', 'activo'],
  ['3950', 'Deterioro de productos terminados', 'activo'],
  ['436', 'Clientes de dudoso cobro', 'activo'],
  ['4360', 'Clientes de dudoso cobro', 'activo'],
  ['490', 'Deterioro de créditos comerciales', 'activo'],
  ['4900', 'Deterioro de créditos comerciales', 'activo'],
  ['650', 'Pérdidas de créditos comerciales incobrables', 'gasto'],
  ['6500', 'Pérdidas de créditos comerciales incobrables', 'gasto'],
  ['693', 'Pérdidas por deterioro de existencias', 'gasto'],
  ['6930', 'Pérdidas por deterioro de existencias', 'gasto'],
  ['694', 'Pérdidas por deterioro de créditos comerciales', 'gasto'],
  ['6940', 'Pérdidas por deterioro de créditos comerciales', 'gasto'],
  ['793', 'Reversión del deterioro de existencias', 'ingreso'],
  ['7930', 'Reversión del deterioro de existencias', 'ingreso'],
  ['794', 'Reversión del deterioro de créditos comerciales', 'ingreso'],
  ['7940', 'Reversión del deterioro de créditos comerciales', 'ingreso'],
];

export interface LineaAsiento59 {
  cuenta: string;
  debeCentimos: bigint;
  haberCentimos: bigint;
}
const debe = (cuenta: string, c: bigint): LineaAsiento59 => ({
  cuenta,
  debeCentimos: c,
  haberCentimos: 0n,
});
const haber = (cuenta: string, c: bigint): LineaAsiento59 => ({
  cuenta,
  debeCentimos: 0n,
  haberCentimos: c,
});
const positivas = (l: LineaAsiento59[]) =>
  l.filter((x) => x.debeCentimos > 0n || x.haberCentimos > 0n);

/** Deterioro = valor contable − valor recuperable (VNR), nunca negativo. */
export function deterioroPropuesto(
  valorContable: bigint,
  recuperable: bigint,
): bigint {
  return valorContable > recuperable ? valorContable - recuperable : 0n;
}

/**
 * Asiento de la aprobación. Existencias: 693 a 393/395. Crédito: 4360 a
 * 4300 por el pendiente reclasificado y 694 a 490 por el deterioro.
 */
export function asientoDeterioro(o: {
  tipo: TipoDeterioro;
  cuenta: string;
  importe: bigint;
  reclasificado: bigint;
}): LineaAsiento59[] {
  return o.tipo === 'existencias'
    ? [debe('6930', o.importe), haber(o.cuenta, o.importe)]
    : positivas([
        debe('4360', o.reclasificado),
        haber('4300', o.reclasificado),
        debe('6940', o.importe),
        haber('4900', o.importe),
      ]);
}

/**
 * Reversión (total o parcial): 393/395 a 793, o 490 a 794; en un crédito,
 * lo cobrado vuelve de 4360 a 4300, donde lo salda el cobro de la cartera.
 */
export function asientoReversion(o: {
  tipo: TipoDeterioro;
  cuenta: string;
  importe: bigint;
  cobrado: bigint;
}): LineaAsiento59[] {
  return o.tipo === 'existencias'
    ? positivas([debe(o.cuenta, o.importe), haber('7930', o.importe)])
    : positivas([
        debe('4900', o.importe),
        haber('7940', o.importe),
        debe('4300', o.cobrado),
        haber('4360', o.cobrado),
      ]);
}

/**
 * Baja definitiva del crédito: se cancela lo que queda en 4360 contra el
 * deterioro dotado (490) y, si no alcanza, contra 650; si el deterioro
 * vigente supera lo que queda, el exceso revierte a 794.
 */
export function asientoBaja(o: {
  deterioroVigente: bigint;
  pendiente4360: bigint;
}): LineaAsiento59[] {
  const aplicado =
    o.deterioroVigente < o.pendiente4360 ? o.deterioroVigente : o.pendiente4360;
  const exceso = o.deterioroVigente - aplicado;
  return positivas([
    debe('4900', aplicado),
    debe('6500', o.pendiente4360 - aplicado),
    haber('4360', o.pendiente4360),
    debe('4900', exceso),
    haber('7940', exceso),
  ]);
}

/** Suma meses a una fecha ISO sin desbordar el mes (31-ene + 1 = 28/29-feb). */
export function sumarMesesFecha(iso: string, meses: number): string {
  const a = Number(iso.slice(0, 4));
  const m = Number(iso.slice(5, 7)) - 1 + meses;
  const anio = a + Math.floor(m / 12);
  const mes = ((m % 12) + 12) % 12;
  const ultimo = new Date(Date.UTC(anio, mes + 1, 0)).getUTCDate();
  const dia = Math.min(Number(iso.slice(8, 10)), ultimo);
  return `${anio}-${String(mes + 1).padStart(2, '0')}-${String(dia).padStart(2, '0')}`;
}

export interface RequisitosDeducibilidad {
  deducible: boolean;
  cumplidos: string[];
  faltan: string[];
}

/**
 * Deducibilidad fiscal del deterioro (art. 13.1 LIS). El de existencias no
 * está entre las exclusiones; el de un crédito exige, a la fecha, alguna de
 * estas circunstancias: seis meses desde el vencimiento pendiente más
 * antiguo, deudor en concurso o reclamación judicial o arbitral. Con deudor
 * público solo vale un procedimiento sobre la existencia o la cuantía del
 * crédito; con deudor vinculado, solo el auto de apertura de la liquidación.
 */
export function requisitosDeducibilidadDeterioro(o: {
  tipo: TipoDeterioro;
  fecha: string;
  vencimiento: string | null;
  concurso: boolean;
  liquidacionConcursal: boolean;
  reclamacionJudicial: boolean;
  litigioExistencia: boolean;
  deudorPublico: boolean;
  deudorVinculado: boolean;
}): RequisitosDeducibilidad {
  if (o.tipo === 'existencias')
    return {
      deducible: true,
      cumplidos: [
        'Deterioro de existencias (fuera de las exclusiones del art. 13.2 LIS)',
      ],
      faltan: [],
    };
  const seisMeses =
    o.vencimiento !== null && sumarMesesFecha(o.vencimiento, 6) <= o.fecha;
  const hechos: [boolean, string][] = [
    [seisMeses, 'Seis meses desde el vencimiento'],
    [o.concurso || o.liquidacionConcursal, 'Deudor en concurso'],
    [
      o.reclamacionJudicial || o.litigioExistencia,
      'Reclamación judicial o arbitral',
    ],
  ];
  const cumplidos = hechos.filter(([v]) => v).map(([, t]) => t);
  const especial = (vale: boolean, si: string, no: string) =>
    vale
      ? { deducible: true, cumplidos: [si], faltan: [] }
      : { deducible: false, cumplidos, faltan: [no] };
  if (o.deudorVinculado)
    return especial(
      o.liquidacionConcursal,
      'Deudor vinculado con auto de apertura de la liquidación concursal',
      'Deudor vinculado: solo deducible con el auto de apertura de la fase de liquidación',
    );
  if (o.deudorPublico)
    return especial(
      o.litigioExistencia,
      'Deudor público con procedimiento sobre la existencia o la cuantía',
      'Deudor público: solo deducible con procedimiento judicial o arbitral sobre la existencia o la cuantía',
    );
  return cumplidos.length
    ? { deducible: true, cumplidos, faltan: [] }
    : {
        deducible: false,
        cumplidos,
        faltan: [
          'Ninguna circunstancia del art. 13.1 LIS: seis meses desde el vencimiento, concurso o reclamación judicial',
        ],
      };
}

export type FuentePrevision =
  'manual' | 'liberacion' | 'acta_definitiva' | 'fin_garantia' | 'vencimiento';

/**
 * Fecha prevista de liberación de una retención de garantía, por orden: la
 * fijada a mano, la liberación vigente (hito o aval), el acta de recepción
 * definitiva firmada, el fin de la garantía (provisional + plazo) y, si no
 * hay nada, el vencimiento pactado en la factura.
 */
export function previsionLiberacion(o: {
  vencimiento: string;
  manual?: string | null;
  liberacion?: string | null;
  actaDefinitiva?: string | null;
  actaProvisional?: string | null;
  mesesGarantia?: number;
}): { fecha: string; fuente: FuentePrevision } {
  if (o.manual) return { fecha: o.manual, fuente: 'manual' };
  if (o.liberacion) return { fecha: o.liberacion, fuente: 'liberacion' };
  if (o.actaDefinitiva)
    return { fecha: o.actaDefinitiva, fuente: 'acta_definitiva' };
  if (o.actaProvisional)
    return {
      fecha: sumarMesesFecha(
        o.actaProvisional,
        o.mesesGarantia ?? MESES_GARANTIA,
      ),
      fuente: 'fin_garantia',
    };
  return { fecha: o.vencimiento, fuente: 'vencimiento' };
}

export const TRAMOS_RETENCION = ['hasta_1', '1_2', '2_3', 'mas_3'] as const;
export type TramoRetencion = (typeof TRAMOS_RETENCION)[number];

/** Tramo de antigüedad (en años desde la factura) de una retención. */
export function tramoRetencion(
  fechaFactura: string,
  fecha: string,
): TramoRetencion {
  if (sumarMesesFecha(fechaFactura, 12) > fecha) return 'hasta_1';
  if (sumarMesesFecha(fechaFactura, 24) > fecha) return '1_2';
  if (sumarMesesFecha(fechaFactura, 36) > fecha) return '2_3';
  return 'mas_3';
}

/**
 * Antigüedad de las retenciones pendientes, lo vencido sin cobrar (fecha
 * prevista ya pasada) y la previsión de cobro por mes para tesorería.
 */
export function antiguedadRetenciones(
  filas: readonly {
    fechaFactura: string;
    pendiente: bigint;
    prevista: string;
  }[],
  fecha: string,
) {
  const tramos = TRAMOS_RETENCION.map((tramo) => ({
    tramo,
    partidas: 0,
    pendienteCentimos: 0n,
  }));
  const porMes = new Map<string, bigint>();
  let vencidas = 0n;
  let total = 0n;
  for (const f of filas) {
    if (f.pendiente <= 0n) continue;
    total += f.pendiente;
    const t =
      tramos[TRAMOS_RETENCION.indexOf(tramoRetencion(f.fechaFactura, fecha))]!;
    t.partidas += 1;
    t.pendienteCentimos += f.pendiente;
    if (f.prevista < fecha) vencidas += f.pendiente;
    // Lo vencido se espera cobrar en el mes en curso.
    const mes = (f.prevista < fecha ? fecha : f.prevista).slice(0, 7);
    porMes.set(mes, (porMes.get(mes) ?? 0n) + f.pendiente);
  }
  return {
    totalCentimos: total,
    vencidasCentimos: vencidas,
    tramos,
    previsionCobro: [...porMes.entries()]
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([mes, centimos]) => ({ mes, centimos })),
  };
}

/** Días desde la última gestión (o desde la aprobación si no hay ninguna). */
export const diasSinGestion = (ultima: string, fecha: string) =>
  Math.max(0, daysBetween(ultima, fecha));

const TRIMESTRE = /^(\d{4})-T([1-4])$/;
/** «2026-T4» → primer y último día del trimestre. */
export function limitesTrimestre(t: string): { desde: string; hasta: string } {
  const m = TRIMESTRE.exec(t);
  if (!m) throw new Error(`Trimestre no válido: ${t}`);
  const inicio = (Number(m[2]) - 1) * 3 + 1;
  const desde = `${m[1]}-${String(inicio).padStart(2, '0')}-01`;
  const hasta = sumarMesesFecha(desde, 3);
  const d = new Date(`${hasta}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() - 1);
  return { desde, hasta: d.toISOString().slice(0, 10) };
}

/* ─────────────────────────── contratos (Zod) ─────────────────────────── */

const centimos = z
  .string()
  .regex(/^(0|[1-9]\d{0,13})$/, 'Céntimos enteros no negativos, en texto');
const fecha = z.string().date();
const motivo = z.string().trim().min(10).max(500);
const referencia = z
  .string()
  .trim()
  .regex(
    /^[A-Za-z0-9][A-Za-z0-9._/-]{0,39}$/,
    'Referencia sin espacios (máx. 40)',
  );
const trimestre = z.string().regex(TRIMESTRE, 'Trimestre AAAA-T1..T4');

export const deterioroSchema = z
  .object({
    referencia,
    tipo: z.enum(TIPOS_DETERIORO),
    cuenta: z.enum(CUENTAS_DETERIORO_EXISTENCIAS).optional(),
    projectId: z.string().uuid().optional(),
    invoiceId: z.string().uuid().optional(),
    fecha,
    motivo: z.string().trim().min(10).max(1000),
    /** Existencias: valor en libros; en un crédito lo da la cartera. */
    valorContableCentimos: centimos.optional(),
    valorRecuperableCentimos: centimos,
    historico: z.boolean().default(false),
    documentos: z.array(z.string().uuid()).max(20).default([]),
    deudorPublico: z.boolean().default(false),
    deudorVinculado: z.boolean().default(false),
  })
  .strict()
  .superRefine((d, ctx) => {
    const mal = (path: string, message: string) =>
      ctx.addIssue({ code: 'custom', path: [path], message });
    if (d.tipo === 'existencias') {
      if (!d.cuenta) mal('cuenta', 'Indica la cuenta: 3930 o 3950');
      if (!d.projectId) mal('projectId', 'Indica la obra');
      if (d.invoiceId)
        mal('invoiceId', 'Un deterioro de existencias no lleva factura');
      if (!d.valorContableCentimos)
        mal('valorContableCentimos', 'Indica el valor contable');
      else if (
        centimos.safeParse(d.valorContableCentimos).success &&
        centimos.safeParse(d.valorRecuperableCentimos).success &&
        BigInt(d.valorRecuperableCentimos) >= BigInt(d.valorContableCentimos)
      )
        mal(
          'valorRecuperableCentimos',
          'El valor recuperable no deja deterioro',
        );
      if (d.deudorPublico || d.deudorVinculado)
        mal('tipo', 'El deudor solo aplica a créditos');
    } else {
      if (!d.invoiceId) mal('invoiceId', 'Indica la factura de cliente');
      if (d.cuenta || d.projectId || d.valorContableCentimos)
        mal(
          'tipo',
          'En un crédito la cuenta, la obra y el valor salen de la factura',
        );
    }
    if (new Set(d.documentos).size !== d.documentos.length)
      mal('documentos', 'Documentos repetidos');
  });
export type DeterioroInput = z.infer<typeof deterioroSchema>;

export const rechazarDeterioroSchema = z.object({ motivo }).strict();
export type RechazarDeterioroInput = z.infer<typeof rechazarDeterioroSchema>;

export const revertirDeterioroSchema = z
  .object({
    fecha,
    /** Deterioro que revierte (793/794); puede ser 0 si solo se reclasifica lo cobrado. */
    importeCentimos: centimos,
    /** Crédito: parte del pendiente cobrada que vuelve de 4360 a 4300. */
    cobradoCentimos: centimos.default('0'),
    motivo,
  })
  .strict()
  .refine((d) => d.importeCentimos !== '0' || d.cobradoCentimos !== '0', {
    path: ['importeCentimos'],
    message: 'Indica el deterioro que revierte o lo cobrado',
  });
export type RevertirDeterioroInput = z.infer<typeof revertirDeterioroSchema>;

export const bajaDeterioroSchema = z.object({ fecha, motivo }).strict();
export type BajaDeterioroInput = z.infer<typeof bajaDeterioroSchema>;

export const gestionCobroSchema = z
  .object({
    fecha,
    tipo: z.enum(TIPOS_GESTION_COBRO),
    resultado: z.string().trim().min(3).max(1000),
    proximaAccion: z.string().trim().min(3).max(300).nullable().optional(),
    proximaFecha: fecha.nullable().optional(),
  })
  .strict()
  .refine((d) => !d.proximaFecha || d.proximaFecha >= d.fecha, {
    path: ['proximaFecha'],
    message: 'La próxima gestión no puede ser anterior a esta',
  });
export type GestionCobroInput = z.infer<typeof gestionCobroSchema>;

export const previsionRetencionSchema = z
  .object({
    fechaPrevista: fecha.nullable(),
    motivo: z.string().trim().min(5).max(240),
  })
  .strict();
export type PrevisionRetencionInput = z.infer<typeof previsionRetencionSchema>;

export const revisionActivosSchema = z
  .object({
    trimestre,
    notas: z.string().trim().min(1).max(2000).nullable().optional(),
  })
  .strict();
export type RevisionActivosInput = z.infer<typeof revisionActivosSchema>;
export const trimestreQuerySchema = z.object({ trimestre }).strict();
export type TrimestreQuery = z.infer<typeof trimestreQuerySchema>;

export const deteriorosQuerySchema = z
  .object({
    estado: z.enum(ESTADOS_DETERIORO).optional(),
    tipo: z.enum(TIPOS_DETERIORO).optional(),
  })
  .strict();
export type DeteriorosQuery = z.infer<typeof deteriorosQuerySchema>;

export const retencionesObraQuerySchema = z
  .object({ fecha: fecha.optional(), projectId: z.string().uuid().optional() })
  .strict();
export type RetencionesObraQuery = z.infer<typeof retencionesObraQuerySchema>;

export const dudosoCobroQuerySchema = z
  .object({ fecha: fecha.optional() })
  .strict();
export type DudosoCobroQuery = z.infer<typeof dudosoCobroQuerySchema>;
