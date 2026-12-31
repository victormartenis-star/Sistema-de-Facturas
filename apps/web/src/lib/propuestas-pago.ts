import {
  MOTIVOS_REVISABLES,
  propuestaPagoDtoSchema,
  type BloqueoPagoDto,
  type MotivoExclusionPago,
  type PropuestaPagoDto,
} from '@erp/shared';

const versionPositiva = (v: number) =>
  propuestaPagoDtoSchema.shape.version.safeParse(v).success;

export type AccionPropuesta = 'revisar' | 'aprobar' | 'remesar' | 'anular';

/**
 * Acción disponible según estado, versión, permiso y segregación (no aprueba
 * quien generó la propuesta; la API lo vuelve a comprobar).
 */
export function puedePropuesta(
  p: Pick<
    PropuestaPagoDto,
    'estado' | 'version' | 'creadaPor' | 'seleccionados'
  >,
  accion: AccionPropuesta,
  permitido: boolean,
  usuarioId?: string | null,
): boolean {
  if (!permitido || !versionPositiva(p.version)) return false;
  switch (accion) {
    case 'revisar':
      return p.estado === 'borrador';
    case 'aprobar':
      return (
        p.estado === 'borrador' &&
        p.seleccionados > 0 &&
        !!usuarioId &&
        p.creadaPor !== usuarioId
      );
    case 'remesar':
      return p.estado === 'aprobada';
    case 'anular':
      return p.estado === 'borrador' || p.estado === 'aprobada';
  }
}

/** Una línea excluida solo se incluye a mano si su motivo es revisable. */
export const lineaRevisable = (
  incluido: boolean,
  motivo: MotivoExclusionPago | null,
) => incluido || (motivo !== null && MOTIVOS_REVISABLES.includes(motivo));

export const puedeLevantar = (b: BloqueoPagoDto, permitido: boolean) =>
  permitido && b.estado === 'activo' && versionPositiva(b.version);

export const MOTIVO_EXCLUSION_LABELS: Record<MotivoExclusionPago, string> = {
  obra_compartida: 'Factura repartida entre obras',
  remesado: 'Ya en una remesa viva',
  en_propuesta: 'En otra propuesta viva',
  bloqueado: 'Pago bloqueado',
  sin_iban: 'Proveedor sin IBAN válido',
  sin_saldo: 'Fuera del límite de tesorería',
  manual: 'Excluido a mano',
};

/** Total incluido en BigInt tras alternar líneas (previsualización sin flotantes). */
export function totalIncluido(
  lineas: readonly { pendienteCentimos: string; incluido: boolean }[],
): bigint {
  return lineas.reduce(
    (s, l) => (l.incluido ? s + BigInt(l.pendienteCentimos) : s),
    0n,
  );
}
