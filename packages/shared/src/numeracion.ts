/**
 * Numeración de facturas emitidas (Fase 3).
 *
 * El RD 1619/2012 (art. 6.1.a) exige numeración **correlativa** dentro de
 * cada serie, y las rectificativas en serie separada. Por eso el número de
 * una factura de venta lo pone el sistema, **al emitirla** (al aprobarla),
 * no el usuario al crear el borrador: si se numerara al crear, borrar un
 * borrador dejaría un hueco en la serie.
 *
 * Formato: `<serie><ejercicio>-<correlativo de 6 dígitos>`, p. ej.
 * `F2026-000042` o `R2026-000003`. El correlativo vuelve a 1 cada ejercicio.
 */

export const SERIES_FACTURA = {
  ordinaria: 'F',
  rectificativa: 'R',
} as const;

export type SerieFactura = (typeof SERIES_FACTURA)[keyof typeof SERIES_FACTURA];

/** Prefijo de los borradores de venta pendientes de numerar. */
export const PREFIJO_PROVISIONAL = 'BORRADOR-';

export function formatearNumeroFactura(
  serie: SerieFactura,
  ejercicio: number,
  correlativo: number,
): string {
  if (!Number.isInteger(correlativo) || correlativo < 1) {
    throw new Error(`Correlativo no válido: ${correlativo}`);
  }
  return `${serie}${ejercicio}-${String(correlativo).padStart(6, '0')}`;
}

/** Ejercicio fiscal de una fecha ISO (`AAAA-MM-DD`). */
export function ejercicioDe(fechaIso: string): number {
  return Number(fechaIso.slice(0, 4));
}

/** ¿Es un número provisional de borrador (aún sin serie)? */
export function esNumeroProvisional(numero: string): boolean {
  return numero.startsWith(PREFIJO_PROVISIONAL);
}
