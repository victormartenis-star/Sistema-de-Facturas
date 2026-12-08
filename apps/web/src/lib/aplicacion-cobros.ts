import {
  cobroRecibidoDtoSchema,
  type CobroRecibidoDto,
  type PropuestaAplicacionDto,
} from '@erp/shared';

const versionPositiva = (v: number) =>
  cobroRecibidoDtoSchema.shape.version.safeParse(v).success;

export type AccionCobro = 'aplicar' | 'anular' | 'revertir';

/** Acción disponible según estado, versión válida y permiso de la interfaz. */
export function puedeCobro(
  c: Pick<CobroRecibidoDto, 'estado' | 'version'>,
  accion: AccionCobro,
  permitido: boolean,
): boolean {
  if (!permitido || !versionPositiva(c.version)) return false;
  return accion === 'revertir'
    ? c.estado === 'aplicado'
    : c.estado === 'borrador';
}

export interface AsignacionForm {
  vencimientoId: string;
  numeroFactura: string;
  pendienteCentimos: string;
  importeCentimos: string;
  diferenciaCentimos: string;
}

/** Propuesta → asignaciones editables (céntimos en texto). */
export function asignacionesDePropuesta(
  p: PropuestaAplicacionDto,
): AsignacionForm[] {
  return p.lineas.map((l) => ({
    vencimientoId: l.vencimientoId,
    numeroFactura: l.numeroFactura,
    pendienteCentimos: l.pendienteCentimos,
    importeCentimos: l.importeCentimos,
    diferenciaCentimos: '0',
  }));
}

/** Totales en BigInt: aplicado, diferencias y remanente; null si hay datos inválidos. */
export function totalesAsignacion(
  importeCentimos: string | null,
  asignaciones: readonly AsignacionForm[],
): { aplicado: bigint; diferencias: bigint; remanente: bigint } | null {
  if (!importeCentimos || !/^\d+$/.test(importeCentimos)) return null;
  let aplicado = 0n;
  let diferencias = 0n;
  for (const a of asignaciones) {
    if (!/^\d+$/.test(a.importeCentimos) || !/^\d+$/.test(a.diferenciaCentimos))
      return null;
    aplicado += BigInt(a.importeCentimos);
    diferencias += BigInt(a.diferenciaCentimos);
  }
  return {
    aplicado,
    diferencias,
    remanente: BigInt(importeCentimos) - aplicado,
  };
}

/** Céntimos en texto → «1234,56» exacto en BigInt (para editar sin flotantes). */
export function centimosATexto(centimos: string): string {
  const n = BigInt(centimos);
  const a = n < 0n ? -n : n;
  return `${n < 0n ? '-' : ''}${a / 100n},${(a % 100n).toString().padStart(2, '0')}`;
}
