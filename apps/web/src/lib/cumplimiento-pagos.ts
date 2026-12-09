import {
  bloqueoCumplimientoDtoSchema,
  type BloqueoCumplimientoDto,
  type EvaluacionCumplimientoPagoDto,
} from '@erp/shared';

const versionPositiva = (v: number) =>
  bloqueoCumplimientoDtoSchema.shape.version.safeParse(v).success;

/**
 * Semáforo PRL/CAE de un proveedor: `rojo` si tiene pagos retenidos por un
 * bloqueo automático activo, `ambar` si incumple pero aún no se ha
 * sincronizado (sin bloqueo vivo) y `verde` si cumple o no le aplica.
 */
export type ColorSemaforo = 'verde' | 'ambar' | 'rojo';

export function semaforoCumplimiento(
  e: Pick<EvaluacionCumplimientoPagoDto, 'ambitos' | 'bloqueosActivos'>,
): ColorSemaforo {
  if (e.bloqueosActivos > 0) return 'rojo';
  return e.ambitos.length > 0 ? 'ambar' : 'verde';
}

export const SEMAFORO_LABELS: Record<ColorSemaforo, string> = {
  verde: 'Al día',
  ambar: 'Incumple · sin sincronizar',
  rojo: 'Pagos bloqueados',
};

export const SEMAFORO_CLS: Record<ColorSemaforo, string> = {
  verde: 'bg-green-100 text-green-800',
  ambar: 'bg-amber-100 text-amber-900',
  rojo: 'bg-red-100 text-red-800',
};

/** Bloqueo activo de un ámbito concreto (documentación = sin obra). */
export function bloqueoDeAmbito(
  bloqueos: readonly BloqueoCumplimientoDto[],
  contactId: string,
  ambito: BloqueoCumplimientoDto['ambito'],
  obraId: string | null,
): BloqueoCumplimientoDto | undefined {
  return bloqueos.find(
    (b) =>
      b.estado === 'activo' &&
      b.contactId === contactId &&
      b.ambito === ambito &&
      b.obraId === obraId,
  );
}

export interface FilaCumplimiento {
  ambito: BloqueoCumplimientoDto['ambito'] | null;
  obraId: string | null;
  motivos: EvaluacionCumplimientoPagoDto['ambitos'][number]['motivos'];
  bloqueo: BloqueoCumplimientoDto | undefined;
  /** Bloqueo vivo cuyo ámbito ya cumple: se resuelve al revisar o sincronizar. */
  cumpleYa: boolean;
}

/**
 * Filas del semáforo de un proveedor: cada ámbito incumplido (con su bloqueo
 * activo, si lo hay) y cada bloqueo activo cuyo ámbito ya cumple. Sin
 * ninguna de las dos, una fila «al día».
 */
export function filasCumplimiento(
  e: Pick<EvaluacionCumplimientoPagoDto, 'contactId' | 'ambitos'>,
  bloqueos: readonly BloqueoCumplimientoDto[],
): FilaCumplimiento[] {
  const filas: FilaCumplimiento[] = e.ambitos.map((a) => ({
    ...a,
    bloqueo: bloqueoDeAmbito(bloqueos, e.contactId, a.ambito, a.obraId),
    cumpleYa: false,
  }));
  for (const b of bloqueos)
    if (
      b.estado === 'activo' &&
      b.contactId === e.contactId &&
      !filas.some((f) => f.bloqueo?.id === b.id)
    )
      filas.push({
        ambito: b.ambito,
        obraId: b.obraId,
        motivos: [],
        bloqueo: b,
        cumpleYa: true,
      });
  return filas.length
    ? filas
    : [
        {
          ambito: null,
          obraId: null,
          motivos: [],
          bloqueo: undefined,
          cumpleYa: false,
        },
      ];
}

/**
 * Ids de `supplier_payment_holds` gestionados por el cumplimiento PRL/CAE:
 * no se levantan a mano (la API responde 409 `PAY_HOLD_AUTOMATIC`).
 */
export const bloqueosAutomaticos = (
  bloqueos: readonly BloqueoCumplimientoDto[],
) =>
  new Set(
    bloqueos.filter((b) => b.estado === 'activo').map((b) => b.bloqueoPagoId),
  );

/** Revisar solo un bloqueo activo con versión entera positiva y permiso. */
export const puedeRevisarCumplimiento = (
  b: Pick<BloqueoCumplimientoDto, 'estado' | 'version'>,
  permitido: boolean,
) => permitido && b.estado === 'activo' && versionPositiva(b.version);

export const AMBITO_LABELS: Record<BloqueoCumplimientoDto['ambito'], string> = {
  documentacion: 'Documentación (todas las obras)',
  cae_obra: 'CAE de obra',
};

export const RESOLUCION_LABELS: Record<
  NonNullable<BloqueoCumplimientoDto['resolucion']>,
  string
> = {
  regularizada: 'Regularizada',
  exencion: 'Exención',
  no_aplica: 'Ya no aplica',
};
