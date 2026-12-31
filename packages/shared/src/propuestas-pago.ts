/**
 * Opción 1 — Propuestas y remesas de pagos automatizadas a proveedores por
 * obra.
 *
 * Reglas (importes en céntimos `BigInt`, sin flotantes):
 *  1. Entran los vencimientos de pago pendientes de facturas de compra
 *     aprobadas de la obra con fecha de vencimiento hasta la fecha de corte.
 *     Cada uno se paga por su pendiente vivo (importe − liquidado): la
 *     remesa SEPA no admite partidas parciales.
 *  2. Exclusiones estructurales, en este orden: factura repartida entre
 *     obras (`obra_compartida`), ya en una remesa viva (`remesado`), en otra
 *     propuesta viva (`en_propuesta`), con un bloqueo de pago activo
 *     (`bloqueado`) o proveedor sin IBAN válido (`sin_iban`). No se pueden
 *     incluir a mano.
 *  3. Orden por criterio (`vencimiento`: antigüedad; `menor_importe`;
 *     `mayor_importe`), después fecha de vencimiento e id. Con límite de
 *     tesorería, se recorre en ese orden y entra cada vencimiento que cabe en
 *     lo que queda (primer ajuste); los que no caben quedan `sin_saldo`.
 *  4. La revisión solo cambia líneas `sin_saldo` o `manual` y nunca supera el
 *     límite. Al materializar se revalida todo: si algún incluido ya no es
 *     pagable, la propuesta está obsoleta (409) y hay que regenerarla.
 */
import { z } from 'zod';
import type { Transiciones } from './maquina-estados';

export class ErrorPropuestaPago extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly detalle?: Record<string, unknown>,
  ) {
    super(message);
    this.name = 'ErrorPropuestaPago';
  }
}

/** Códigos de conflicto de estado (409); el resto son 422. */
export const CODIGOS_CONFLICTO_PROPUESTA_PAGO = [
  'PAY_PROP_NOT_DRAFT',
  'PAY_PROP_NOT_APPROVED',
  'PAY_PROP_LINE_LOCKED',
  'PAY_PROP_STALE',
  'PAY_PROP_EMPTY',
  'PAY_HOLD_NOT_ACTIVE',
  'PAY_HOLD_AUTOMATIC',
] as const;

export const CRITERIOS_PROPUESTA_PAGO = [
  'vencimiento',
  'menor_importe',
  'mayor_importe',
] as const;
export type CriterioPropuestaPago = (typeof CRITERIOS_PROPUESTA_PAGO)[number];

export const ESTADOS_PROPUESTA_PAGO = [
  'borrador',
  'aprobada',
  'remesada',
  'anulada',
] as const;
export type EstadoPropuestaPago = (typeof ESTADOS_PROPUESTA_PAGO)[number];

export const MOTIVOS_EXCLUSION_PAGO = [
  'obra_compartida',
  'remesado',
  'en_propuesta',
  'bloqueado',
  'sin_iban',
  'sin_saldo',
  'manual',
] as const;
export type MotivoExclusionPago = (typeof MOTIVOS_EXCLUSION_PAGO)[number];
/** Motivos que la revisión manual puede cambiar. */
export const MOTIVOS_REVISABLES: readonly MotivoExclusionPago[] = [
  'sin_saldo',
  'manual',
];

export const TIPOS_BLOQUEO_PAGO = [
  'cumplimiento',
  'discrepancia',
  'embargo',
  'manual',
] as const;
export type TipoBloqueoPago = (typeof TIPOS_BLOQUEO_PAGO)[number];

export const ESTADOS_BLOQUEO_PAGO = ['activo', 'levantado'] as const;
export type EstadoBloqueoPago = (typeof ESTADOS_BLOQUEO_PAGO)[number];

/** Bloqueo de pago: activo → levantado (terminal; si vuelve a hacer falta, se crea otro). */
export const BLOQUEO_PAGO_TRANSITIONS: Transiciones<EstadoBloqueoPago> = {
  activo: ['levantado'],
  levantado: [],
};

/* ─────────────────────────────── contratos ─────────────────────────────── */

const fecha = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'Formato esperado: AAAA-MM-DD')
  .refine(
    (v) => new Date(`${v}T00:00:00.000Z`).toISOString().slice(0, 10) === v,
    'Fecha no válida',
  );
const centimos = z.string().regex(/^(0|-?[1-9]\d*)$/);
const centimosPositivos = z
  .string()
  .regex(/^[1-9]\d{0,14}$/, 'Céntimos enteros positivos en texto');
const version = z.number().int().positive().max(2_147_483_647);
const motivo = z.string().trim().min(5).max(240);

export const propuestaPagoCreateSchema = z.object({
  obraId: z.string().uuid(),
  bankAccountId: z.string().uuid(),
  /** Entran los vencimientos con fecha hasta este día (incluido). */
  fechaCorte: fecha,
  /** Fecha de ejecución de la remesa (no pasada; se valida en el servicio). */
  fechaEjecucion: fecha,
  criterio: z.enum(CRITERIOS_PROPUESTA_PAGO).default('vencimiento'),
  limiteCentimos: centimosPositivos.nullish(),
  concepto: z.string().trim().min(1).max(100).nullish(),
});
export type PropuestaPagoCreateInput = z.input<
  typeof propuestaPagoCreateSchema
>;
export type PropuestaPagoCreate = z.output<typeof propuestaPagoCreateSchema>;

export const propuestaPagoRevisarSchema = z
  .object({
    cambios: z
      .array(
        z.object({ vencimientoId: z.string().uuid(), incluir: z.boolean() }),
      )
      .min(1)
      .max(500),
  })
  .refine(
    (v) =>
      new Set(v.cambios.map((c) => c.vencimientoId)).size === v.cambios.length,
    { message: 'Vencimientos repetidos', path: ['cambios'] },
  );
export type PropuestaPagoRevisarInput = z.input<
  typeof propuestaPagoRevisarSchema
>;

export const propuestaPagoAnularSchema = z.object({ motivo });

export const propuestasPagoQuerySchema = z.object({
  obraId: z.string().uuid().optional(),
  estado: z.enum(ESTADOS_PROPUESTA_PAGO).optional(),
});

export const propuestaPagoDtoSchema = z.object({
  id: z.string().uuid(),
  numero: z.string(),
  obraId: z.string().uuid(),
  bankAccountId: z.string().uuid(),
  fechaCorte: z.string(),
  fechaEjecucion: z.string(),
  criterio: z.enum(CRITERIOS_PROPUESTA_PAGO),
  limiteCentimos: centimos.nullable(),
  seleccionadoCentimos: centimos,
  seleccionados: z.number().int(),
  estado: z.enum(ESTADOS_PROPUESTA_PAGO),
  remesaId: z.string().uuid().nullable(),
  concepto: z.string().nullable(),
  creadaPor: z.string().uuid().nullable(),
  aprobadaPor: z.string().uuid().nullable(),
  aprobadaEn: z.string().nullable(),
  remesadaEn: z.string().nullable(),
  motivoAnulacion: z.string().nullable(),
  lineas: z.array(
    z.object({
      posicion: z.number().int(),
      vencimientoId: z.string().uuid(),
      facturaId: z.string().uuid(),
      numeroFactura: z.string(),
      proveedorId: z.string().uuid(),
      proveedor: z.string(),
      fechaVencimiento: z.string(),
      pendienteCentimos: centimos,
      incluido: z.boolean(),
      motivoExclusion: z.enum(MOTIVOS_EXCLUSION_PAGO).nullable(),
      bloqueoId: z.string().uuid().nullable(),
    }),
  ),
  version,
});
export type PropuestaPagoDto = z.infer<typeof propuestaPagoDtoSchema>;

export const bloqueoPagoCreateSchema = z.object({
  contactId: z.string().uuid(),
  projectId: z.string().uuid().nullish(),
  invoiceId: z.string().uuid().nullish(),
  tipo: z.enum(TIPOS_BLOQUEO_PAGO),
  motivo,
});
export type BloqueoPagoCreateInput = z.input<typeof bloqueoPagoCreateSchema>;

export const bloqueoPagoLevantarSchema = z.object({ motivo });

export const bloqueoPagoDtoSchema = z.object({
  id: z.string().uuid(),
  contactId: z.string().uuid(),
  projectId: z.string().uuid().nullable(),
  invoiceId: z.string().uuid().nullable(),
  tipo: z.enum(TIPOS_BLOQUEO_PAGO),
  motivo: z.string(),
  estado: z.enum(ESTADOS_BLOQUEO_PAGO),
  levantadoEn: z.string().nullable(),
  motivoLevantamiento: z.string().nullable(),
  version,
});
export type BloqueoPagoDto = z.infer<typeof bloqueoPagoDtoSchema>;

/* ─────────────────────────── funciones puras ─────────────────────────── */

export interface VencimientoPagable {
  id: string;
  /** Obras de las líneas de la factura (null = línea sin obra). */
  obras: readonly (string | null)[];
  fechaVencimiento: string;
  /** Pendiente vivo en céntimos (positivo). */
  pendiente: bigint;
  enRemesaViva: boolean;
  enPropuestaViva: boolean;
  /** Bloqueo activo que lo afecta (proveedor, obra o factura). */
  bloqueoId: string | null;
  ibanValido: boolean;
}

export interface LineaPropuestaPago {
  vencimientoId: string;
  pendiente: bigint;
  incluido: boolean;
  motivo: MotivoExclusionPago | null;
  bloqueoId: string | null;
}

/** Motivo estructural (regla 2) o null si el vencimiento es pagable. */
export function motivoEstructuralPago(
  obraId: string,
  v: VencimientoPagable,
): MotivoExclusionPago | null {
  if (v.obras.length !== 1 || v.obras[0] !== obraId) return 'obra_compartida';
  if (v.enRemesaViva) return 'remesado';
  if (v.enPropuestaViva) return 'en_propuesta';
  if (v.bloqueoId) return 'bloqueado';
  if (!v.ibanValido) return 'sin_iban';
  return null;
}

const comparador =
  (criterio: CriterioPropuestaPago) =>
  (a: VencimientoPagable, b: VencimientoPagable): number => {
    const porImporte =
      criterio === 'vencimiento'
        ? 0
        : a.pendiente === b.pendiente
          ? 0
          : (a.pendiente < b.pendiente ? -1 : 1) *
            (criterio === 'menor_importe' ? 1 : -1);
    return (
      porImporte ||
      a.fechaVencimiento.localeCompare(b.fechaVencimiento) ||
      a.id.localeCompare(b.id)
    );
  };

/** Genera la propuesta determinista (reglas 1 a 3). */
export function generarPropuestaPago(p: {
  obraId: string;
  criterio: CriterioPropuestaPago;
  limite: bigint | null;
  vencimientos: readonly VencimientoPagable[];
}): {
  lineas: LineaPropuestaPago[];
  seleccionado: bigint;
  seleccionados: number;
} {
  if (p.limite !== null && p.limite <= 0n)
    throw new ErrorPropuestaPago(
      'PAY_PROP_LIMIT_INVALID',
      'El límite de tesorería debe ser positivo',
    );
  const lineas: LineaPropuestaPago[] = [];
  let seleccionado = 0n;
  let seleccionados = 0;
  for (const v of [...p.vencimientos]
    .filter((v) => v.pendiente > 0n)
    .sort(comparador(p.criterio))) {
    const estructural = motivoEstructuralPago(p.obraId, v);
    const cabe =
      estructural === null &&
      (p.limite === null || seleccionado + v.pendiente <= p.limite);
    if (cabe) {
      seleccionado += v.pendiente;
      seleccionados++;
    }
    lineas.push({
      vencimientoId: v.id,
      pendiente: v.pendiente,
      incluido: cabe,
      motivo: cabe ? null : (estructural ?? 'sin_saldo'),
      bloqueoId: estructural === 'bloqueado' ? v.bloqueoId : null,
    });
  }
  return { lineas, seleccionado, seleccionados };
}

/** Aplica cambios manuales (regla 4) y devuelve las líneas y el total. */
export function revisarPropuestaPago(p: {
  limite: bigint | null;
  lineas: readonly LineaPropuestaPago[];
  cambios: readonly { vencimientoId: string; incluir: boolean }[];
}): {
  lineas: LineaPropuestaPago[];
  seleccionado: bigint;
  seleccionados: number;
} {
  const cambios = new Map(p.cambios.map((c) => [c.vencimientoId, c.incluir]));
  const conocidas = new Set(p.lineas.map((l) => l.vencimientoId));
  const ajenos = [...cambios.keys()].filter((id) => !conocidas.has(id));
  if (ajenos.length)
    throw new ErrorPropuestaPago(
      'PAY_PROP_LINE_NOT_FOUND',
      'El vencimiento no forma parte de la propuesta',
      { vencimientoIds: ajenos },
    );
  const lineas = p.lineas.map((l) => {
    const incluir = cambios.get(l.vencimientoId);
    if (incluir === undefined || incluir === l.incluido) return { ...l };
    if (!l.incluido && !MOTIVOS_REVISABLES.includes(l.motivo!))
      throw new ErrorPropuestaPago(
        'PAY_PROP_LINE_LOCKED',
        'El vencimiento está excluido por una causa que no se revisa a mano',
        { vencimientoId: l.vencimientoId, motivo: l.motivo },
      );
    return {
      ...l,
      incluido: incluir,
      motivo: incluir ? null : ('manual' as const),
      bloqueoId: null,
    };
  });
  const incluidas = lineas.filter((l) => l.incluido);
  const seleccionado = incluidas.reduce((s, l) => s + l.pendiente, 0n);
  if (p.limite !== null && seleccionado > p.limite)
    throw new ErrorPropuestaPago(
      'PAY_PROP_EXCEEDS_LIMIT',
      'La selección supera el límite de tesorería de la propuesta',
      {
        seleccionadoCentimos: seleccionado.toString(),
        limiteCentimos: p.limite.toString(),
      },
    );
  return { lineas, seleccionado, seleccionados: incluidas.length };
}

/**
 * Revalida al materializar (regla 4): cada incluido debe seguir pagable y con
 * el mismo pendiente. Devuelve el total; lanza `PAY_PROP_STALE` si no.
 */
export function validarMaterializacionPago(p: {
  obraId: string;
  incluidos: readonly { vencimientoId: string; pendiente: bigint }[];
  actuales: ReadonlyMap<string, VencimientoPagable>;
}): bigint {
  if (p.incluidos.length === 0)
    throw new ErrorPropuestaPago(
      'PAY_PROP_EMPTY',
      'La propuesta no tiene vencimientos incluidos',
    );
  const obsoletos: { vencimientoId: string; motivo: string }[] = [];
  let total = 0n;
  for (const l of p.incluidos) {
    const v = p.actuales.get(l.vencimientoId);
    const motivo = !v
      ? 'no_pagable'
      : v.pendiente !== l.pendiente
        ? 'pendiente_cambiado'
        : motivoEstructuralPago(p.obraId, { ...v, enPropuestaViva: false });
    if (motivo) obsoletos.push({ vencimientoId: l.vencimientoId, motivo });
    total += l.pendiente;
  }
  if (obsoletos.length)
    throw new ErrorPropuestaPago(
      'PAY_PROP_STALE',
      'Algún vencimiento incluido ha cambiado desde la propuesta: regenérala',
      { obsoletos },
    );
  return total;
}
