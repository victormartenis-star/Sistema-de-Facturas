import {
  isPortalRole,
  isReadOnlyRole,
  ROLES_ADMINISTRACION,
  tieneRol,
  type CertSubcontrataDto,
  type CertSubcontrataStatus,
  type UserRole,
} from '@erp/shared';

/**
 * Reglas de presentación de la vista de subcontratas. SOLO COSMÉTICO: la
 * autoridad es la API (`@Roles` y reglas del servicio). Usa los mismos
 * grupos de `@erp/shared` que `subcontratas.controller.ts`.
 */
export function puedeMedir(rol: UserRole | null | undefined): boolean {
  return !!rol && !isPortalRole(rol) && !isReadOnlyRole(rol);
}

export function puedeGestionarDinero(
  rol: UserRole | null | undefined,
): boolean {
  return tieneRol(rol, ROLES_ADMINISTRACION);
}

export type AccionCert =
  'editar' | 'eliminar' | 'aprobar' | 'pagar' | 'anular' | 'facturar';

/**
 * Acciones visibles para una certificación.
 * - `anular` en una aprobada solo si es la última no anulada del contrato y
 *   no tiene factura de compra viva (la API responde 409 si no).
 * - `facturar` (generar la factura de compra) en aprobadas y pagadas sin
 *   factura viva.
 */
export function accionesCert(
  cert: Pick<CertSubcontrataDto, 'id' | 'numero' | 'status'> & {
    facturaCompra?: CertSubcontrataDto['facturaCompra'];
    medida?: true;
  },
  todas: readonly Pick<CertSubcontrataDto, 'numero' | 'status'>[],
  rol: UserRole | null | undefined,
): AccionCert[] {
  const acciones: AccionCert[] = [];
  const medir = puedeMedir(rol);
  const dinero = puedeGestionarDinero(rol);
  const conFactura = !!cert.facturaCompra;
  if (cert.status === 'borrador') {
    if (medir && !cert.medida) acciones.push('editar');
    if (medir) acciones.push('eliminar');
    if (dinero && cert.medida) acciones.push('anular');
    if (dinero) acciones.push('aprobar');
  }
  if ((cert.status === 'aprobada' || cert.status === 'pagada') && dinero) {
    if (!conFactura) acciones.push('facturar');
  }
  if (cert.status === 'aprobada' && dinero) {
    if (!cert.medida || cert.facturaCompra?.status === 'pagada')
      acciones.push('pagar');
    const esUltima = !todas.some(
      (c) => c.numero > cert.numero && c.status !== 'anulada',
    );
    if (esUltima && (!conFactura || cert.medida)) acciones.push('anular');
  }
  return acciones;
}

export const TONO_ESTADO_CERT: Record<CertSubcontrataStatus, string> = {
  borrador: 'bg-gray-100 text-gray-600',
  aprobada: 'bg-blue-100 text-blue-700',
  pagada: 'bg-emerald-100 text-emerald-700',
  anulada: 'bg-red-100 text-red-700',
};

/** Ancho (0-100) de la barra de ejecución del contrato. */
export function anchoEjecucion(pct: number): number {
  if (!Number.isFinite(pct) || pct < 0) return 0;
  return Math.min(100, pct);
}
