/**
 * GRC extendido (Fase 17): segregación creador–aprobador en pedidos y
 * aprobaciones multinivel en remesas SEPA y liberaciones de retenciones.
 *
 * - El creador de un documento sale de su primera alta en `audit_log`; si la
 *   política de `creador_aprueba` es «bloquear», no se le avisa de pasos que
 *   no podrá decidir (las notificaciones siguen siendo dirigidas).
 * - Las remesas de transferencias (pagos) pasan por la puerta al remitirse;
 *   las de adeudos (cobros) no comprometen salida de fondos.
 * - Una liberación de retenciones sujeta a umbral se propone, se aprueba y se
 *   ejecuta; la ejecución exige que el importe replanificado sea exactamente
 *   el aprobado (céntimos BigInt).
 * Funciones puras, sin base de datos ni reloj.
 */

import { z } from 'zod';
import { toCents } from './dinero';
import {
  CONFLICTOS_SOD_FIJOS,
  POLITICA_SOD_DEFECTO,
  type ConflictoSod,
  type ModoSod,
} from './grc';
import type { Transiciones } from './maquina-estados';
import {
  liberacionRetencionSchema,
  type LadoRetencion,
  type TipoLiberacionRetencion,
} from './project-system';

/* ─────────────────────── SoD creador–aprobador ─────────────────────── */

/** Modo efectivo de un conflicto (los fijos siempre bloquean). */
export function modoSodEfectivo(
  conflicto: ConflictoSod,
  politica: Partial<Record<ConflictoSod, ModoSod>>,
): ModoSod {
  if (CONFLICTOS_SOD_FIJOS.includes(conflicto)) return 'bloquear';
  return politica[conflicto] ?? POLITICA_SOD_DEFECTO[conflicto];
}

/** Primera alta registrada de un documento en la auditoría (su creador). */
export function creadorSegunAuditoria(
  entradas: readonly {
    action: string;
    userId: string | null;
    sequenceNumber: number;
  }[],
): string | null {
  let primera: { userId: string | null; sequenceNumber: number } | null = null;
  for (const e of entradas) {
    if (e.action !== 'create') continue;
    if (!primera || e.sequenceNumber < primera.sequenceNumber) primera = e;
  }
  return primera?.userId ?? null;
}

export interface SodCreadorAprobador {
  /** El usuario (o aquel en cuyo nombre actúa) creó el documento. */
  conflicto: boolean;
  modo: ModoSod;
  /** Qué ocurrirá si intenta decidir. */
  efecto: 'ninguno' | 'bloqueo' | 'justificacion' | 'auditoria';
}

/** Conflicto creador–aprobador de un usuario sobre un documento. */
export function sodCreadorAprobador(p: {
  creadorId: string | null;
  usuarioId: string;
  enNombreDe?: string | null;
  politica: Partial<Record<ConflictoSod, ModoSod>>;
}): SodCreadorAprobador {
  const modo = modoSodEfectivo('creador_aprueba', p.politica);
  const actores = [p.usuarioId, ...(p.enNombreDe ? [p.enNombreDe] : [])];
  const conflicto = p.creadorId !== null && actores.includes(p.creadorId);
  return {
    conflicto,
    modo,
    efecto: !conflicto
      ? 'ninguno'
      : modo === 'bloquear'
        ? 'bloqueo'
        : modo === 'justificar'
          ? 'justificacion'
          : 'auditoria',
  };
}

/**
 * A quién no se avisa de un paso: quien solicitó y quien ya firmó (siempre
 * bloquean) y el creador si su conflicto se bloquea. Orden estable.
 */
export function excluidosAvisoAprobacion(p: {
  solicitanteId: string | null;
  creadorId: string | null;
  aprobadoresPrevios: readonly string[];
  politica: Partial<Record<ConflictoSod, ModoSod>>;
}): string[] {
  const fuera = new Set<string>(p.aprobadoresPrevios);
  if (p.solicitanteId) fuera.add(p.solicitanteId);
  if (
    p.creadorId &&
    modoSodEfectivo('creador_aprueba', p.politica) === 'bloquear'
  ) {
    fuera.add(p.creadorId);
  }
  return [...fuera].sort();
}

/* ───────────────────────────── remesas ───────────────────────────── */

/** Solo las transferencias (salida de fondos) pasan por aprobación. */
export function remesaSujetaAprobacion(
  tipo: 'transferencia' | 'adeudo',
): boolean {
  return tipo === 'transferencia';
}

/* ───────────────── propuestas de liberación de retenciones ───────────────── */

export const ESTADOS_PROPUESTA_LIBERACION = [
  'pendiente',
  'ejecutada',
  'anulada',
] as const;
export type EstadoPropuestaLiberacion =
  (typeof ESTADOS_PROPUESTA_LIBERACION)[number];

export const ESTADO_PROPUESTA_LIBERACION_LABELS: Record<
  EstadoPropuestaLiberacion,
  string
> = {
  pendiente: 'Pendiente de aprobación',
  ejecutada: 'Ejecutada',
  anulada: 'Anulada',
};

export const PROPUESTA_LIBERACION_TRANSITIONS: Transiciones<EstadoPropuestaLiberacion> =
  {
    pendiente: ['ejecutada', 'anulada'],
    ejecutada: [],
    anulada: [],
  };

export interface VigenciaImporteAprobado {
  vigente: boolean;
  /** actual − aprobado, en céntimos. */
  diferencia: bigint;
}

/**
 * La ejecución debe mover exactamente lo aprobado: si el plan recalculado
 * difiere (p. ej. se cobró parte de la retención o se anuló un cobro), la
 * propuesta caduca y hay que proponer de nuevo.
 */
export function importeAprobadoVigente(
  aprobado: string | number,
  actual: string | number,
): VigenciaImporteAprobado {
  const diferencia = toCents(actual) - toCents(aprobado);
  return { vigente: diferencia === 0n, diferencia };
}

/** Misma forma que la liberación directa: tipo, fecha, vencimientos, parciales, aval y motivo. */
export const propuestaLiberacionSchema = liberacionRetencionSchema;
export type PropuestaLiberacionInput = z.input<
  typeof propuestaLiberacionSchema
>;

export const anularPropuestaLiberacionSchema = z.object({
  motivo: z.string().trim().min(3).max(240),
});
export type AnularPropuestaLiberacionInput = z.input<
  typeof anularPropuestaLiberacionSchema
>;

export interface PropuestaLiberacionDto {
  id: string;
  tipo: TipoLiberacionRetencion;
  lado: LadoRetencion;
  projectId: string;
  contactId: string;
  contactName: string;
  avalId: string | null;
  fecha: string;
  importe: number;
  motivo: string;
  estado: EstadoPropuestaLiberacion;
  vencimientoIds: string[];
  importes: { vencimientoId: string; importe: number }[];
  /** Liberación creada al ejecutarla. */
  liberacionId: string | null;
  motivoAnulacion: string | null;
  creadaPor: string | null;
  creadaEn: string;
  version: number;
}

/** Códigos RFC 7807 propios de la fase. */
export const ERRORES_GRC_OPERACIONES = [
  'PS_PROPOSAL_NOT_FOUND',
  'PS_PROPOSAL_NOT_PENDING',
  'PS_PROPOSAL_STALE',
  'PS_RELEASE_APPROVAL_REQUIRED',
] as const;
