/**
 * Opción 2 · Tramo 1 — Cierre mensual asistido y periodificaciones de obra.
 *
 * Reglas puras y deterministas (fechas ISO `AAAA-MM-DD`, importes en céntimos
 * `BigInt`, sin flotantes):
 *  1. Periodificación de costes devengados no facturados: cada albarán
 *     validado hasta fin de mes sin factura entra por su base (sin IVA) en el
 *     gasto de su obra contra `4009` (proveedores, facturas pendientes de
 *     recibir). El asiento se fecha a fin de mes y se revierte el día 1 del
 *     mes siguiente; el cuadre debe = haber se comprueba al céntimo.
 *  2. Desviación por obra: coste incurrido (facturas de compra aprobadas)
 *     más devengado frente al presupuesto de coste vigente.
 *  3. Checklist: la periodificación bloquea el cierre si hay albaranes sin
 *     factura no cubiertos por la periodificación aprobada del mes; facturas
 *     en borrador, cobros sin aplicar y alertas PRL/CAE abiertas son avisos.
 *  4. Segregación: quien prepara la periodificación no la aprueba y quien
 *     cerró el mes no lo reabre; la reapertura exige motivo.
 */
import { z } from 'zod';
import { addDays, limitesPeriodo } from './calculo';
import { centsToNumeric, mulDivRound } from './dinero';
import type { LineaPropuesta } from './contabilidad';

/* ─────────────────────────── constantes ─────────────────────────── */

export const CUENTAS_PERIODIFICACION = {
  /** Compras de materiales (albarán de suministro). */
  gasto: '6000',
  /** Proveedores, facturas pendientes de recibir o formalizar. */
  pendientesRecibir: '4009',
} as const;

export const ESTADOS_PERIODIFICACION = [
  'borrador',
  'aprobada',
  'anulada',
] as const;
export type EstadoPeriodificacion = (typeof ESTADOS_PERIODIFICACION)[number];

export const CODIGOS_ERROR_CIERRE_MENSUAL = [
  'ACCRUAL_NOT_FOUND',
  'ACCRUAL_EXISTS',
  'ACCRUAL_NOT_DRAFT',
  'ACCRUAL_EMPTY',
  'ACCRUAL_UNBALANCED',
  'ACCRUAL_STALE',
  'CLOSE_PERIOD_NOT_CLOSED',
  'CLOSE_PERIOD_CLOSED',
  'CLOSE_PERIOD_INVALID',
  'CLOSE_REOPEN_REASON',
  'SOD_CONFLICT',
] as const;
export type CodigoErrorCierreMensual =
  (typeof CODIGOS_ERROR_CIERRE_MENSUAL)[number];

/** Códigos que la API traduce a 409 (el resto 403, 404 o 422). */
export const CODIGOS_CONFLICTO_CIERRE_MENSUAL: readonly CodigoErrorCierreMensual[] =
  [
    'ACCRUAL_EXISTS',
    'ACCRUAL_NOT_DRAFT',
    'ACCRUAL_STALE',
    'CLOSE_PERIOD_NOT_CLOSED',
    'CLOSE_PERIOD_CLOSED',
  ];

export class ErrorCierreMensual extends Error {
  constructor(
    readonly code: CodigoErrorCierreMensual,
    message: string,
    readonly detalle?: Record<string, unknown>,
  ) {
    super(message);
    this.name = 'ErrorCierreMensual';
  }
}

/* ───────────────────────────── periodo ───────────────────────────── */

export interface FechasCierreMes {
  desde: string;
  /** Fin de mes: fecha de corte y del asiento de periodificación. */
  hasta: string;
  /** Día 1 del mes siguiente: fecha de la reversión. */
  reversion: string;
}

export function fechasCierreMes(
  ejercicio: number,
  mes: number,
): FechasCierreMes {
  if (ejercicio < 2000 || ejercicio > 2100)
    throw new ErrorCierreMensual(
      'CLOSE_PERIOD_INVALID',
      'Periodo no válido: ejercicio 2000-2100 y mes 1-12',
    );
  let l: { desde: string; hasta: string };
  try {
    l = limitesPeriodo(ejercicio, mes);
  } catch {
    throw new ErrorCierreMensual(
      'CLOSE_PERIOD_INVALID',
      'Periodo no válido: ejercicio 2000-2100 y mes 1-12',
    );
  }
  return { desde: l.desde, hasta: l.hasta, reversion: addDays(l.hasta, 1) };
}

/* ───────────────────── periodificación de costes ───────────────────── */

export interface AlbaranDevengado {
  albaranId: string;
  obraId: string;
  proveedorId: string;
  fecha: string;
  /** Base del albarán (sin IVA) en céntimos. */
  importe: bigint;
}

export interface LineaPeriodificacion extends AlbaranDevengado {
  posicion: number;
  cuenta: string;
}

export interface CalculoPeriodificacion {
  lineas: LineaPeriodificacion[];
  total: bigint;
  porObra: { obraId: string; devengado: bigint }[];
}

const porTexto = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

/**
 * Albaranes devengados hasta el corte, sin duplicados ni importes no
 * positivos, en orden estable (obra, fecha, albarán) para que dos cálculos
 * iguales produzcan las mismas líneas y el mismo asiento.
 */
export function calcularPeriodificacion(p: {
  hasta: string;
  albaranes: readonly AlbaranDevengado[];
}): CalculoPeriodificacion {
  const vistos = new Set<string>();
  const validos = p.albaranes
    .filter((a) => a.fecha <= p.hasta && a.importe > 0n)
    .filter((a) => {
      if (vistos.has(a.albaranId)) return false;
      vistos.add(a.albaranId);
      return true;
    })
    .sort(
      (a, b) =>
        porTexto(a.obraId, b.obraId) ||
        porTexto(a.fecha, b.fecha) ||
        porTexto(a.albaranId, b.albaranId),
    );
  const lineas = validos.map((a, i) => ({
    ...a,
    posicion: i + 1,
    cuenta: CUENTAS_PERIODIFICACION.gasto,
  }));
  const obras = new Map<string, bigint>();
  for (const l of lineas)
    obras.set(l.obraId, (obras.get(l.obraId) ?? 0n) + l.importe);
  return {
    lineas,
    total: lineas.reduce((s, l) => s + l.importe, 0n),
    porObra: [...obras].map(([obraId, devengado]) => ({ obraId, devengado })),
  };
}

export interface LineaAsientoPeriodificacion extends LineaPropuesta {
  contactId: string;
}

/**
 * Asiento de periodificación: por obra, proveedor y cuenta de gasto, debe
 * en el gasto y haber en `4009` (con el tercero y la obra). Cuadra por
 * construcción; `cuadreAsiento` lo comprueba al céntimo.
 */
export function asientoPeriodificacion(
  lineas: readonly LineaPeriodificacion[],
  concepto: string,
): LineaAsientoPeriodificacion[] {
  const grupos = new Map<
    string,
    { obraId: string; proveedorId: string; cuenta: string; importe: bigint }
  >();
  for (const l of lineas) {
    const k = `${l.obraId}|${l.proveedorId}|${l.cuenta}`;
    const g = grupos.get(k);
    if (g) g.importe += l.importe;
    else
      grupos.set(k, {
        obraId: l.obraId,
        proveedorId: l.proveedorId,
        cuenta: l.cuenta,
        importe: l.importe,
      });
  }
  const salida: LineaAsientoPeriodificacion[] = [];
  for (const g of [...grupos.values()].sort(
    (a, b) =>
      porTexto(a.obraId, b.obraId) ||
      porTexto(a.proveedorId, b.proveedorId) ||
      porTexto(a.cuenta, b.cuenta),
  )) {
    const importe = centsToNumeric(g.importe);
    salida.push(
      {
        cuenta: g.cuenta,
        debe: importe,
        haber: '0.00',
        projectId: g.obraId,
        concepto,
        contactId: g.proveedorId,
      },
      {
        cuenta: CUENTAS_PERIODIFICACION.pendientesRecibir,
        debe: '0.00',
        haber: importe,
        projectId: g.obraId,
        concepto,
        contactId: g.proveedorId,
      },
    );
  }
  return salida;
}

/** Céntimos exactos de un importe decimal `"123.45"` (sin flotantes). */
export function centimosDeTexto(importe: string): bigint {
  const m = /^(-?)(\d+)(?:\.(\d{1,2}))?$/.exec(importe.trim());
  if (!m) throw new Error(`Importe no válido: ${importe}`);
  const cents = BigInt(m[2]) * 100n + BigInt((m[3] ?? '').padEnd(2, '0'));
  return m[1] === '-' ? -cents : cents;
}

export function cuadreAsiento(
  lineas: readonly Pick<LineaPropuesta, 'debe' | 'haber'>[],
): { debe: bigint; haber: bigint; cuadra: boolean } {
  const debe = lineas.reduce((s, l) => s + centimosDeTexto(l.debe), 0n);
  const haber = lineas.reduce((s, l) => s + centimosDeTexto(l.haber), 0n);
  return { debe, haber, cuadra: debe === haber && debe > 0n };
}

/* ──────────────────── desviación frente a presupuesto ──────────────────── */

export interface DesviacionObra {
  obraId: string;
  /** Coste presupuestado vigente; null si la obra no tiene presupuesto activo. */
  presupuesto: bigint | null;
  incurrido: bigint;
  devengado: bigint;
  total: bigint;
  /** total − presupuesto (positivo = sobrecoste); null sin presupuesto. */
  desviacion: bigint | null;
  /** Desviación en puntos básicos del presupuesto (half-up simétrico). */
  desviacionBp: bigint | null;
}

export function desviacionesObra(p: {
  obras: readonly string[];
  presupuesto: ReadonlyMap<string, bigint>;
  incurrido: ReadonlyMap<string, bigint>;
  devengado: ReadonlyMap<string, bigint>;
}): DesviacionObra[] {
  return [...new Set(p.obras)].sort(porTexto).map((obraId) => {
    const presupuesto = p.presupuesto.get(obraId) ?? null;
    const incurrido = p.incurrido.get(obraId) ?? 0n;
    const devengado = p.devengado.get(obraId) ?? 0n;
    const total = incurrido + devengado;
    const desviacion = presupuesto === null ? null : total - presupuesto;
    return {
      obraId,
      presupuesto,
      incurrido,
      devengado,
      total,
      desviacion,
      desviacionBp:
        desviacion === null || presupuesto === null || presupuesto === 0n
          ? null
          : mulDivRound(desviacion, 10_000n, presupuesto),
    };
  });
}

/* ─────────────────────────── checklist ─────────────────────────── */

export type EstadoControlPrevio = 'ok' | 'aviso' | 'pendiente';

export interface ControlPrevio {
  estado: EstadoControlPrevio;
  detalle: string;
  incidencias: number;
  importe: bigint | null;
}

/**
 * Control bloqueante de la periodificación: hay albaranes sin factura al
 * corte que la periodificación aprobada del mes no cubre (o no la hay).
 */
export function controlPeriodificacion(p: {
  pendientes: readonly Pick<AlbaranDevengado, 'albaranId' | 'importe'>[];
  aprobada: { albaranes: readonly string[] } | null;
}): ControlPrevio & { sinCubrir: string[] } {
  const cubiertos = new Set(p.aprobada?.albaranes ?? []);
  const sin = p.pendientes.filter((a) => !cubiertos.has(a.albaranId));
  if (sin.length === 0)
    return {
      estado: 'ok',
      detalle:
        p.pendientes.length === 0
          ? 'Sin albaranes pendientes de facturar a fin de mes'
          : `${p.pendientes.length} albarán(es) sin factura periodificado(s)`,
      incidencias: 0,
      importe: null,
      sinCubrir: [],
    };
  return {
    estado: 'pendiente',
    detalle: p.aprobada
      ? `${sin.length} albarán(es) sin factura fuera de la periodificación aprobada`
      : `${sin.length} albarán(es) sin factura sin periodificar`,
    incidencias: sin.length,
    importe: sin.reduce((s, a) => s + a.importe, 0n),
    sinCubrir: sin.map((a) => a.albaranId).sort(porTexto),
  };
}

/** Aviso por recuento (facturas en borrador, cobros sin aplicar, alertas). */
export function controlAviso(
  n: number,
  importe: bigint | null,
  textos: { ok: string; aviso: (n: number) => string },
): ControlPrevio {
  return n === 0
    ? { estado: 'ok', detalle: textos.ok, incidencias: 0, importe: null }
    : { estado: 'aviso', detalle: textos.aviso(n), incidencias: n, importe };
}

/* ───────────────────────── segregación ───────────────────────── */

export function validarAprobacionPeriodificacion(p: {
  estado: EstadoPeriodificacion;
  preparadaPor: string | null;
  usuario: string;
  lineas: number;
  cuadra: boolean;
}): void {
  if (p.estado !== 'borrador')
    throw new ErrorCierreMensual(
      'ACCRUAL_NOT_DRAFT',
      'Solo se aprueba una periodificación en borrador',
    );
  if (p.preparadaPor === p.usuario)
    throw new ErrorCierreMensual(
      'SOD_CONFLICT',
      'Quien prepara la periodificación no puede aprobarla',
    );
  if (p.lineas === 0)
    throw new ErrorCierreMensual(
      'ACCRUAL_EMPTY',
      'La periodificación no tiene albaranes que periodificar',
    );
  if (!p.cuadra)
    throw new ErrorCierreMensual(
      'ACCRUAL_UNBALANCED',
      'El asiento de periodificación no cuadra',
    );
}

export function validarReapertura(p: {
  estado: 'abierto' | 'cerrado';
  cerradoPor: string | null;
  usuario: string;
  motivo: string;
}): void {
  if (p.estado !== 'cerrado')
    throw new ErrorCierreMensual(
      'CLOSE_PERIOD_NOT_CLOSED',
      'Solo se reabre un periodo cerrado',
    );
  if (p.motivo.trim().length < 10)
    throw new ErrorCierreMensual(
      'CLOSE_REOPEN_REASON',
      'La reapertura exige un motivo de al menos 10 caracteres',
    );
  if (p.cerradoPor !== null && p.cerradoPor === p.usuario)
    throw new ErrorCierreMensual(
      'SOD_CONFLICT',
      'Quien cerró el periodo no puede reabrirlo',
    );
}

/* ─────────────────────────── contratos ─────────────────────────── */

const centimos = z.string().regex(/^(0|[1-9]\d*)$/);
const centimosConSigno = z.string().regex(/^(0|-?[1-9]\d*)$/);
const fecha = z.string().date();
const instante = z.string().datetime({ offset: true });

export const periodoCierreSchema = z.object({
  ejercicio: z.coerce.number().int().min(2000).max(2100),
  mes: z.coerce.number().int().min(1).max(12),
});
export type PeriodoCierreInput = z.infer<typeof periodoCierreSchema>;

export const periodificacionAnularSchema = z.object({
  motivo: z.string().trim().min(5).max(240),
});
export type PeriodificacionAnularInput = z.infer<
  typeof periodificacionAnularSchema
>;

export const reaperturaPeriodoSchema = z.object({
  motivo: z.string().trim().min(10).max(500),
});
export type ReaperturaPeriodoInput = z.infer<typeof reaperturaPeriodoSchema>;

export const lineaPeriodificacionDtoSchema = z.object({
  posicion: z.number().int().positive(),
  albaranId: z.string().uuid(),
  numeroAlbaran: z.string(),
  obraId: z.string().uuid(),
  proveedorId: z.string().uuid(),
  fecha,
  importeCentimos: centimos,
  cuenta: z.string(),
});

export const desviacionObraDtoSchema = z.object({
  obraId: z.string().uuid(),
  presupuestoCentimos: centimos.nullable(),
  incurridoCentimos: centimos,
  devengadoCentimos: centimos,
  totalCentimos: centimos,
  desviacionCentimos: centimosConSigno.nullable(),
  desviacionBp: centimosConSigno.nullable(),
});

export const propuestaPeriodificacionDtoSchema = z.object({
  ejercicio: z.number().int(),
  mes: z.number().int().min(1).max(12),
  fechaCorte: fecha,
  fechaReversion: fecha,
  totalCentimos: centimos,
  lineas: z.array(lineaPeriodificacionDtoSchema),
  obras: z.array(desviacionObraDtoSchema),
  cuadre: z.object({ debeCentimos: centimos, haberCentimos: centimos }),
});
export type PropuestaPeriodificacionDto = z.infer<
  typeof propuestaPeriodificacionDtoSchema
>;

export const periodificacionDtoSchema =
  propuestaPeriodificacionDtoSchema.extend({
    id: z.string().uuid(),
    estado: z.enum(ESTADOS_PERIODIFICACION),
    asientoId: z.string().uuid().nullable(),
    asientoReversionId: z.string().uuid().nullable(),
    preparadaPor: z.string().uuid().nullable(),
    aprobadaPor: z.string().uuid().nullable(),
    aprobadaEn: instante.nullable(),
    anuladaEn: instante.nullable(),
    motivoAnulacion: z.string().nullable(),
    version: z.number().int().positive(),
  });
export type PeriodificacionDto = z.infer<typeof periodificacionDtoSchema>;

export const reaperturaPeriodoDtoSchema = z.object({
  id: z.string().uuid(),
  ejercicio: z.number().int(),
  mes: z.number().int().min(1).max(12),
  motivo: z.string(),
  reabiertoPor: z.string().uuid(),
  cerradoPorAnterior: z.string().uuid().nullable(),
  cerradoEnAnterior: instante.nullable(),
  creadoEn: instante,
  versionPeriodo: z.number().int().positive(),
});
export type ReaperturaPeriodoDto = z.infer<typeof reaperturaPeriodoDtoSchema>;
