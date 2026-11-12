'use client';

import { useMemo, type ReactNode } from 'react';
import {
  nivelDeRol,
  puede as puedeRol,
  type Accion,
  type NivelAcceso,
  type UserRole,
} from '@erp/shared';
import { useAuth } from '@/lib/auth';

/**
 * Permisos del usuario en sesión, según la matriz ADMIN/EDITOR/VIEWER de
 * `@erp/shared` (`rbac.ts`), la misma que aplica el `RolesGuard` de la API.
 *
 * Ocultar un botón aquí es solo UX: la API rechaza igualmente con 403 lo que
 * el perfil no permite. Nunca uses esto como única protección.
 */
export interface Permisos {
  rol: UserRole | null;
  nivel: NivelAcceso | null;
  puede: (accion: Accion) => boolean;
  /** Atajos para lo más habitual en las páginas. */
  puedeCrear: boolean;
  puedeEditar: boolean;
  puedeEliminar: boolean;
  esAdmin: boolean;
  soloLectura: boolean;
}

export function usePermisos(): Permisos {
  const { user } = useAuth();
  const rol = user?.role ?? null;
  return useMemo(() => {
    const puede = (accion: Accion) => puedeRol(rol, accion);
    return {
      rol,
      nivel: rol ? nivelDeRol(rol) : null,
      puede,
      puedeCrear: puede('crear'),
      puedeEditar: puede('editar'),
      puedeEliminar: puede('eliminar'),
      esAdmin: puede('administrar'),
      soloLectura: !puede('crear') && !puede('editar'),
    };
  }, [rol]);
}

/**
 * Renderiza `children` solo si el perfil permite `accion`; si no, `fallback`
 * (nada por defecto). Uso: `<Puede accion="crear"><button>Nuevo</button></Puede>`.
 */
export function Puede({
  accion,
  children,
  fallback = null,
}: {
  accion: Accion;
  children: ReactNode;
  fallback?: ReactNode;
}) {
  const { puede } = usePermisos();
  return <>{puede(accion) ? children : fallback}</>;
}

/** Prefijos de ruta que solo puede abrir un ADMIN (gestión de usuarios, auditoría, configuración global). */
export const RUTAS_ADMIN = ['/configuracion'];

export function esRutaAdmin(pathname: string): boolean {
  return RUTAS_ADMIN.some(
    (p) => pathname === p || pathname.startsWith(`${p}/`),
  );
}
