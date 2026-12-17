/**
 * Roles de usuario: única fuente de verdad del ERP.
 *
 * Todo lo que enumera roles o agrupa roles vive aquí y se importa desde
 * `@erp/shared` en la API (`@Roles(...)`, guards, servicios), la web
 * (visibilidad de acciones) y la base de datos (`pgEnum('user_role')` y
 * `pgEnum('approval_role')` en `packages/db`).
 *
 * Este módulo no importa nada a propósito: es una hoja del grafo de
 * dependencias de `@erp/shared` y no puede crear ciclos.
 *
 * Reglas:
 * - No escribas listas de roles a mano fuera de este archivo; añade aquí un
 *   grupo con nombre (o un alias de dominio que apunte a uno existente).
 * - El orden de `USER_ROLES` y `ROLES_APROBADOR` es el de los enums de
 *   PostgreSQL: cambiarlo exige una migración.
 * - Comparar con un único rol (`rol === 'admin'`) es correcto: el literal
 *   está tipado contra `UserRole`. Para «pertenece a un grupo», `tieneRol`.
 */

export const USER_ROLES = [
  'admin',
  'gerente',
  'administracion',
  'obra',
  'subcontrata',
  'cliente',
  // Fase 2: solo lectura sobre toda la empresa (como `gerente`); la API
  // (`ReadOnlyGuard`) le bloquea cualquier escritura.
  'lector',
  // Fase 64: auditor externo. Solo lectura y solo donde se le nombra.
  'auditor',
] as const;

export type UserRole = (typeof USER_ROLES)[number];

export const USER_ROLE_LABELS: Record<UserRole, string> = {
  admin: 'Administrador',
  gerente: 'Gerente',
  administracion: 'Administración',
  obra: 'Obra',
  subcontrata: 'Subcontrata (portal)',
  cliente: 'Cliente (portal)',
  lector: 'Lector (solo lectura)',
  auditor: 'Auditor externo',
};

/** Roles de solo-portal (Fase 14): no ven la app principal, solo `apps/web/src/app/portals`. */
export const PORTAL_ROLES = [
  'subcontrata',
  'cliente',
] as const satisfies readonly UserRole[];
export type PortalRole = (typeof PORTAL_ROLES)[number];

export function isPortalRole(role: UserRole): role is PortalRole {
  return (PORTAL_ROLES as readonly UserRole[]).includes(role);
}

/**
 * Roles externos: la API solo los deja pasar donde un `@Roles(...)` los
 * nombra; el resto de rutas, también las que no llevan `@Roles`, se les niega.
 */
export const ROLES_EXTERNOS = [
  ...PORTAL_ROLES,
  'auditor',
] as const satisfies readonly UserRole[];

/**
 * Roles de solo lectura: ven lo mismo que `gerente` pero el `ReadOnlyGuard`
 * de la API les bloquea toda escritura (POST/PUT/PATCH/DELETE).
 */
export const READ_ONLY_ROLES = [
  'lector',
  'auditor',
] as const satisfies readonly UserRole[];

export function isReadOnlyRole(role: UserRole): boolean {
  return (READ_ONLY_ROLES as readonly UserRole[]).includes(role);
}

// ---------------------------------------------------------------------------
// Grupos de roles (matriz de segregación, Fase 21)
// ---------------------------------------------------------------------------

/** Solo el administrador del sistema. */
export const ROLES_SOLO_ADMIN = [
  'admin',
] as const satisfies readonly UserRole[];

/** Dirección: borrados, actos contractuales y consultas reservadas. */
export const ROLES_DIRECCION = [
  'admin',
  'gerente',
] as const satisfies readonly UserRole[];

/**
 * Administración: maestros y operaciones con impacto económico
 * (proveedores, homologación, tesorería, contratos, fiscalidad).
 */
export const ROLES_ADMINISTRACION = [
  'admin',
  'gerente',
  'administracion',
] as const satisfies readonly UserRole[];

/** Operativa de campo que el jefe de obra hace en sus obras. */
export const ROLES_OBRA = [
  'admin',
  'gerente',
  'administracion',
  'obra',
] as const satisfies readonly UserRole[];

/** Dirección y jefes de obra, sin el rol `administracion`. */
export const ROLES_DIRECCION_Y_OBRA = [
  'admin',
  'gerente',
  'obra',
] as const satisfies readonly UserRole[];

/** Administración más el rol de solo lectura (consultas económicas). */
export const ROLES_LECTURA_ADMINISTRACION = [
  'admin',
  'gerente',
  'administracion',
  'lector',
] as const satisfies readonly UserRole[];

/** Cuentas anuales y auditoría externa: lo anterior más el auditor. */
export const ROLES_LECTURA_AUDITORIA = [
  ...ROLES_LECTURA_ADMINISTRACION,
  'auditor',
] as const satisfies readonly UserRole[];

/** Todos los roles de la app principal (todos menos los externos). */
export const ROLES_INTERNOS = [
  'admin',
  'gerente',
  'administracion',
  'obra',
  'lector',
] as const satisfies readonly UserRole[];

/** Quienes abren sesión en la app web: los internos y el auditor externo. */
export const ROLES_APP = [
  ...ROLES_INTERNOS,
  'auditor',
] as const satisfies readonly UserRole[];

/**
 * Roles cuya visibilidad se restringe a sus obras asignadas
 * (`user_project_access`) en lugar de ver toda la empresa.
 */
export const ROLES_RESTRINGIDOS_POR_OBRA = [
  'obra',
  'cliente',
] as const satisfies readonly UserRole[];

/**
 * ¿Pertenece `rol` al grupo? Acepta `null`/`undefined` (usuario sin sesión)
 * y devuelve `false`. Admite `string` para claims o parámetros sin tipar.
 */
export function tieneRol(
  rol: string | null | undefined,
  grupo: readonly UserRole[],
): boolean {
  return rol != null && (grupo as readonly string[]).includes(rol);
}

// ---------------------------------------------------------------------------
// Jerarquía de aprobación (Fase 22)
// ---------------------------------------------------------------------------

/**
 * Roles que pueden aprobar, de menor a mayor nivel. El orden importa: es el
 * del enum `approval_role` de PostgreSQL y el de `NIVEL_ROL_APROBADOR`.
 */
export const ROLES_APROBADOR = [
  'administracion',
  'gerente',
  'admin',
] as const satisfies readonly UserRole[];

export type RolAprobador = (typeof ROLES_APROBADOR)[number];

export const NIVEL_ROL_APROBADOR: Readonly<Record<RolAprobador, number>> = {
  administracion: 1,
  gerente: 2,
  admin: 3,
};

export const ROL_APROBADOR_LABELS: Record<RolAprobador, string> = {
  administracion: 'Administración',
  gerente: 'Gerencia',
  admin: 'Dirección (admin)',
};
