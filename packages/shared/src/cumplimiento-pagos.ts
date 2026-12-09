/**
 * Opción 1 — Bloqueo automático de pagos por documentación PRL/CAE caducada.
 *
 * Reglas puras y deterministas (fechas ISO `AAAA-MM-DD`, importes en céntimos
 * `BigInt`, sin flotantes):
 *  1. Ámbito `documentacion` (todas las obras del proveedor): si el contacto
 *     exige homologación, cada tipo bloqueante necesita un documento no
 *     rechazado; gana el permanente o el que caduca más tarde. Motivos:
 *     `doc_falta`, `doc_rechazado` (solo hay copias rechazadas) y
 *     `doc_vencido` (caducó antes de hoy; el día de caducidad aún vale).
 *     Una exención vigente (hasta hoy incluido) lo deja sin efecto.
 *  2. Ámbito `cae_obra` (una obra): habilitación CAE `suspendida` o con
 *     `fechaHasta` anterior a hoy. Sin habilitación registrada no se bloquea
 *     (la obra no la exige). La exención no levanta la CAE de una obra.
 *  3. Sincronización: activa los ámbitos que incumplen y no tienen bloqueo
 *     vivo, resuelve los vivos que ya cumplen y actualiza los que siguen
 *     incumpliendo con otros motivos.
 *  4. Impacto: vencimientos pendientes del proveedor que el bloqueo retiene
 *     (todas sus obras, o las que imputan a la obra del ámbito).
 */
import { z } from 'zod';
import type { Transiciones } from './maquina-estados';
import {
  BLOCKING_COMPLIANCE_DOC_TYPES,
  COMPLIANCE_DOC_TYPES,
  COMPLIANCE_DOC_TYPE_LABELS,
  complianceDocStatus,
  type ComplianceDocType,
} from './compliance';

export const AMBITOS_CUMPLIMIENTO_PAGO = ['documentacion', 'cae_obra'] as const;
export type AmbitoCumplimientoPago = (typeof AMBITOS_CUMPLIMIENTO_PAGO)[number];
export const ESTADOS_BLOQUEO_CUMPLIMIENTO = ['activo', 'resuelto'] as const;
export type EstadoBloqueoCumplimiento =
  (typeof ESTADOS_BLOQUEO_CUMPLIMIENTO)[number];
/** Bloqueo automático PRL/CAE: activo → resuelto (terminal; si reaparece, se crea otro). */
export const BLOQUEO_CUMPLIMIENTO_TRANSITIONS: Transiciones<EstadoBloqueoCumplimiento> =
  { activo: ['resuelto'], resuelto: [] };
export const RESOLUCIONES_CUMPLIMIENTO = [
  'regularizada',
  'exencion',
  'no_aplica',
] as const;
export type ResolucionCumplimiento = (typeof RESOLUCIONES_CUMPLIMIENTO)[number];
export const ORIGENES_SINCRONIZACION_CUMPLIMIENTO = [
  'manual',
  'propuesta',
  'revision',
] as const;
export const CODIGOS_MOTIVO_CUMPLIMIENTO = [
  'doc_falta',
  'doc_rechazado',
  'doc_vencido',
  'cae_caducada',
  'cae_suspendida',
] as const;

export const CODIGOS_CONFLICTO_CUMPLIMIENTO_PAGO = [
  'PAY_COMPLIANCE_HOLD_RESOLVED',
] as const;

export const motivoCumplimientoPagoSchema = z.object({
  codigo: z.enum(CODIGOS_MOTIVO_CUMPLIMIENTO),
  documento: z.enum(COMPLIANCE_DOC_TYPES).nullable(),
  fecha: z.string().date().nullable(),
});
export type MotivoCumplimientoPago = z.infer<
  typeof motivoCumplimientoPagoSchema
>;

export interface DocumentoCumplimiento {
  tipo: ComplianceDocType;
  rechazado: boolean;
  caduca: string | null;
}
export interface HabilitacionCae {
  obraId: string;
  estado: 'habilitada' | 'suspendida';
  hasta: string;
}
export interface EntradaCumplimientoPago {
  hoy: string;
  requiere: boolean;
  documentos: readonly DocumentoCumplimiento[];
  exencionHasta: string | null;
  cae: readonly HabilitacionCae[];
}
export interface AmbitoIncumplido {
  obraId: string | null;
  ambito: AmbitoCumplimientoPago;
  motivos: MotivoCumplimientoPago[];
}
export interface EvaluacionCumplimientoPago {
  exento: boolean;
  ambitos: AmbitoIncumplido[];
  /** Resolución que corresponde a un bloqueo de documentación que ya no procede. */
  resolucionDocumentacion: ResolucionCumplimiento;
}

const motivo = (
  codigo: MotivoCumplimientoPago['codigo'],
  documento: ComplianceDocType | null = null,
  fecha: string | null = null,
): MotivoCumplimientoPago => ({ codigo, documento, fecha });

/** Evalúa la vigencia PRL/CAE de un proveedor en una fecha. */
export function evaluarCumplimientoPago(
  e: EntradaCumplimientoPago,
): EvaluacionCumplimientoPago {
  const exento = e.exencionHasta !== null && e.exencionHasta >= e.hoy;
  const ambitos: AmbitoIncumplido[] = [];
  if (e.requiere && !exento) {
    const motivos: MotivoCumplimientoPago[] = [];
    for (const tipo of BLOCKING_COMPLIANCE_DOC_TYPES) {
      const copias = e.documentos.filter((d) => d.tipo === tipo);
      const validas = copias.filter((d) => !d.rechazado);
      if (validas.length === 0) {
        motivos.push(
          motivo(copias.length ? 'doc_rechazado' : 'doc_falta', tipo),
        );
        continue;
      }
      const mejor = validas.reduce((a, b) =>
        a.caduca === null || (b.caduca !== null && a.caduca >= b.caduca)
          ? a
          : b,
      );
      if (
        complianceDocStatus(
          { rejected: false, expiresAt: mejor.caduca },
          e.hoy,
        ) === 'vencido'
      )
        motivos.push(motivo('doc_vencido', tipo, mejor.caduca));
    }
    if (motivos.length)
      ambitos.push({ obraId: null, ambito: 'documentacion', motivos });
  }
  const obras = [...new Set(e.cae.map((c) => c.obraId))].sort();
  for (const obraId of obras) {
    const motivos: MotivoCumplimientoPago[] = [];
    for (const c of e.cae
      .filter((x) => x.obraId === obraId)
      .sort((a, b) => a.hasta.localeCompare(b.hasta))) {
      if (c.estado === 'suspendida')
        motivos.push(motivo('cae_suspendida', null, c.hasta));
      else if (c.hasta < e.hoy)
        motivos.push(motivo('cae_caducada', null, c.hasta));
    }
    if (motivos.length) ambitos.push({ obraId, ambito: 'cae_obra', motivos });
  }
  return {
    exento,
    ambitos,
    resolucionDocumentacion: !e.requiere
      ? 'no_aplica'
      : exento
        ? 'exencion'
        : 'regularizada',
  };
}

const claveAmbito = (obraId: string | null) => obraId ?? '*';
/** Igualdad por contenido (el orden de claves de JSONB no cuenta). */
const mismosMotivos = (
  a: readonly MotivoCumplimientoPago[],
  b: readonly MotivoCumplimientoPago[],
) => {
  const canon = (l: readonly MotivoCumplimientoPago[]) =>
    JSON.stringify(l.map((m) => [m.codigo, m.documento, m.fecha]));
  return canon(a) === canon(b);
};

export interface BloqueoCumplimientoVivo {
  id: string;
  obraId: string | null;
  motivos: readonly MotivoCumplimientoPago[];
}
export interface PlanSincronizacionCumplimiento {
  activar: AmbitoIncumplido[];
  resolver: { id: string; resolucion: ResolucionCumplimiento }[];
  actualizar: { id: string; motivos: MotivoCumplimientoPago[] }[];
}

/** Plan determinista (ordenado por ámbito e id) frente a los bloqueos vivos. */
export function planificarSincronizacionCumplimiento(
  evaluacion: EvaluacionCumplimientoPago,
  vivos: readonly BloqueoCumplimientoVivo[],
): PlanSincronizacionCumplimiento {
  const deseados = new Map(
    evaluacion.ambitos.map((a) => [claveAmbito(a.obraId), a]),
  );
  const porClave = new Map<string, BloqueoCumplimientoVivo>();
  for (const v of [...vivos].sort((a, b) => a.id.localeCompare(b.id)))
    if (!porClave.has(claveAmbito(v.obraId)))
      porClave.set(claveAmbito(v.obraId), v);
  const plan: PlanSincronizacionCumplimiento = {
    activar: [],
    resolver: [],
    actualizar: [],
  };
  for (const [k, a] of [...deseados].sort(([x], [y]) => x.localeCompare(y))) {
    const v = porClave.get(k);
    if (!v) plan.activar.push(a);
    else if (!mismosMotivos(v.motivos, a.motivos))
      plan.actualizar.push({ id: v.id, motivos: a.motivos });
  }
  for (const v of [...vivos].sort((a, b) => a.id.localeCompare(b.id))) {
    const k = claveAmbito(v.obraId);
    if (!deseados.has(k) || porClave.get(k)!.id !== v.id)
      plan.resolver.push({
        id: v.id,
        resolucion:
          v.obraId === null
            ? evaluacion.resolucionDocumentacion
            : 'regularizada',
      });
  }
  return plan;
}

export interface VencimientoRetenible {
  id: string;
  contactId: string;
  obras: readonly string[];
  pendiente: bigint;
}

/** Vencimientos retenidos por bloqueos de cumplimiento y su importe (BigInt). */
export function impactoBloqueoCumplimiento(
  vencimientos: readonly VencimientoRetenible[],
  ambitos: readonly { contactId: string; obraId: string | null }[],
): { afectados: string[]; retenido: bigint } {
  const afectados = vencimientos
    .filter(
      (v) =>
        v.pendiente > 0n &&
        ambitos.some(
          (a) =>
            a.contactId === v.contactId &&
            (a.obraId === null || v.obras.includes(a.obraId)),
        ),
    )
    .sort((a, b) => a.id.localeCompare(b.id));
  return {
    afectados: afectados.map((v) => v.id),
    retenido: afectados.reduce((s, v) => s + v.pendiente, 0n),
  };
}

/** Texto del bloqueo de pago (≤ 240 caracteres) a partir de los motivos. */
export function textoMotivosCumplimiento(
  motivos: readonly MotivoCumplimientoPago[],
): string {
  const partes = motivos.map((m) => {
    const doc = m.documento ? COMPLIANCE_DOC_TYPE_LABELS[m.documento] : '';
    switch (m.codigo) {
      case 'doc_falta':
        return `Falta ${doc}`;
      case 'doc_rechazado':
        return `${doc} rechazado`;
      case 'doc_vencido':
        return `${doc} caducado el ${m.fecha}`;
      case 'cae_caducada':
        return `CAE de obra caducada el ${m.fecha}`;
      case 'cae_suspendida':
        return 'CAE de obra suspendida';
    }
  });
  const texto = `PRL/CAE: ${partes.join('; ')}`;
  return texto.length <= 240 ? texto : `${texto.slice(0, 239)}…`;
}

/* ─────────────────────────── contratos ─────────────────────────── */

const centimos = z.string().regex(/^(0|[1-9]\d*)$/);

export const bloqueoCumplimientoDtoSchema = z.object({
  id: z.string().uuid(),
  contactId: z.string().uuid(),
  proveedor: z.string(),
  obraId: z.string().uuid().nullable(),
  ambito: z.enum(AMBITOS_CUMPLIMIENTO_PAGO),
  bloqueoPagoId: z.string().uuid(),
  estado: z.enum(ESTADOS_BLOQUEO_CUMPLIMIENTO),
  motivos: z.array(motivoCumplimientoPagoSchema).min(1),
  texto: z.string(),
  detectadoEn: z.string().datetime({ offset: true }),
  resueltoEn: z.string().datetime({ offset: true }).nullable(),
  resolucion: z.enum(RESOLUCIONES_CUMPLIMIENTO).nullable(),
  revisadoEn: z.string().datetime({ offset: true }).nullable(),
  version: z.number().int().positive(),
});
export type BloqueoCumplimientoDto = z.infer<
  typeof bloqueoCumplimientoDtoSchema
>;

export const bloqueosCumplimientoQuerySchema = z.object({
  contactId: z.string().uuid().optional(),
  estado: z.enum(ESTADOS_BLOQUEO_CUMPLIMIENTO).optional(),
});

export const sincronizarCumplimientoSchema = z
  .object({ contactId: z.string().uuid().optional() })
  .strict();
export type SincronizarCumplimientoInput = z.infer<
  typeof sincronizarCumplimientoSchema
>;

export const sincronizacionCumplimientoDtoSchema = z.object({
  id: z.string().uuid(),
  origen: z.enum(ORIGENES_SINCRONIZACION_CUMPLIMIENTO),
  contactId: z.string().uuid().nullable(),
  fechaReferencia: z.string().date(),
  activados: z.number().int().nonnegative(),
  resueltos: z.number().int().nonnegative(),
  actualizados: z.number().int().nonnegative(),
  retenidoCentimos: centimos,
  cambios: z.array(
    z.object({
      bloqueoId: z.string().uuid(),
      contactId: z.string().uuid(),
      obraId: z.string().uuid().nullable(),
      accion: z.enum(['activado', 'resuelto', 'actualizado']),
    }),
  ),
  version: z.number().int().positive(),
});
export type SincronizacionCumplimientoDto = z.infer<
  typeof sincronizacionCumplimientoDtoSchema
>;

export const evaluacionCumplimientoQuerySchema = z.object({
  contactId: z.string().uuid().optional(),
});

export const evaluacionCumplimientoPagoDtoSchema = z.object({
  contactId: z.string().uuid(),
  proveedor: z.string(),
  requiere: z.boolean(),
  exento: z.boolean(),
  ambitos: z.array(
    z.object({
      obraId: z.string().uuid().nullable(),
      ambito: z.enum(AMBITOS_CUMPLIMIENTO_PAGO),
      motivos: z.array(motivoCumplimientoPagoSchema).min(1),
    }),
  ),
  bloqueosActivos: z.number().int().nonnegative(),
  vencimientosAfectados: z.number().int().nonnegative(),
  retenidoCentimos: centimos,
});
export type EvaluacionCumplimientoPagoDto = z.infer<
  typeof evaluacionCumplimientoPagoDtoSchema
>;
