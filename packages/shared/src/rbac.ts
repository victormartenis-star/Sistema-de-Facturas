import { USER_ROLES, type UserRole } from './auth';

/**
 * Capa de permisos por acción, encima de los roles de negocio.
 *
 * Cada rol pertenece a uno de tres niveles de acceso jerárquicos:
 *
 * - `ADMIN`  — todo, incluida la administración (usuarios, roles, configuración
 *   global, auditoría) y el borrado de registros.
 * - `EDITOR` — leer, crear y editar registros operativos. No borra registros
 *   críticos ni administra el sistema.
 * - `VIEWER` — solo lectura (listados, detalles, dashboards, exportaciones).
 *
 * El nivel decide **qué acción** se puede hacer; el rol sigue decidiendo
 * **sobre qué datos** (p. ej. `obra` solo ve sus obras asignadas, ver
 * `access.ts`). Las dos comprobaciones se suman, ninguna sustituye a la otra.
 *
 * Funciones puras, sin dependencias de Nest ni React: las usan por igual el
 * `RolesGuard` de la API y el hook `usePermisos()` de la web.
 */

export const NIVELES_ACCESO = ['ADMIN', 'EDITOR', 'VIEWER'] as const;
export type NivelAcceso = (typeof NIVELES_ACCESO)[number];

export const ACCIONES = [
  'leer',
  'crear',
  'editar',
  'eliminar',
  'administrar',
] as const;
export type Accion = (typeof ACCIONES)[number];

export const NIVEL_POR_ROL: Record<UserRole, NivelAcceso> = {
  admin: 'ADMIN',
  gerente: 'EDITOR',
  administracion: 'EDITOR',
  obra: 'EDITOR',
  lector: 'VIEWER',
  // Roles de portal: el `RolesGuard` los gobierna por `@Roles(...)` explícito
  // (opt-in), no por esta matriz. Se les asigna VIEWER solo para que la web
  // principal nunca les muestre acciones de escritura.
  subcontrata: 'VIEWER',
  cliente: 'VIEWER',
};

const ACCIONES_POR_NIVEL: Record<NivelAcceso, readonly Accion[]> = {
  ADMIN: ACCIONES,
  EDITOR: ['leer', 'crear', 'editar'],
  VIEWER: ['leer'],
};

export function nivelDeRol(role: UserRole): NivelAcceso {
  return NIVEL_POR_ROL[role];
}

/** ¿Puede un usuario con este rol realizar esta acción? Rol desconocido → no. */
export function puede(
  role: UserRole | null | undefined,
  accion: Accion,
): boolean {
  if (!role || !(USER_ROLES as readonly string[]).includes(role)) return false;
  return ACCIONES_POR_NIVEL[NIVEL_POR_ROL[role]].includes(accion);
}

/**
 * Acción implícita de un método HTTP. Un método desconocido se trata como
 * `administrar`: ante la duda, el permiso más alto (mínimo privilegio).
 */
export function accionPorMetodo(method: string): Accion {
  switch (method.toUpperCase()) {
    case 'GET':
    case 'HEAD':
    case 'OPTIONS':
      return 'leer';
    case 'POST':
      return 'crear';
    case 'PUT':
    case 'PATCH':
      return 'editar';
    case 'DELETE':
      return 'eliminar';
    default:
      return 'administrar';
  }
}

export const ACCION_LABELS: Record<Accion, string> = {
  leer: 'consultar',
  crear: 'crear registros',
  editar: 'modificar registros',
  eliminar: 'eliminar registros',
  administrar: 'administrar el sistema',
};

export const NIVEL_LABELS: Record<NivelAcceso, string> = {
  ADMIN: 'Administrador',
  EDITOR: 'Editor',
  VIEWER: 'Lector',
};
