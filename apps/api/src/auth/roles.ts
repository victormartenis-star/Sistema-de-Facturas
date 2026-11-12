import {
  CanActivate,
  createParamDecorator,
  ExecutionContext,
  ForbiddenException,
  Injectable,
  SetMetadata,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import {
  type Accion as AccionRbac,
  ACCION_LABELS,
  accionPorMetodo,
  AccessTokenPayload,
  isPortalRole,
  NIVEL_LABELS,
  nivelDeRol,
  puede,
  UserRole,
} from '@erp/shared';
import type { AuthenticatedRequest } from './jwt-auth.guard';

export const ROLES_KEY = 'roles';
export const ACCION_KEY = 'accion';

/** Restringe un handler/controlador a los roles indicados (requiere JwtAuthGuard antes). */
export const Roles = (...roles: UserRole[]) => SetMetadata(ROLES_KEY, roles);

/**
 * Declara qué acción RBAC realiza un handler cuando su método HTTP no la
 * refleja. Por defecto `RolesGuard` la deduce del método (GET → leer,
 * POST → crear, PUT/PATCH → editar, DELETE → eliminar). Ejemplos:
 *
 * - `@Accion('leer')` en un `POST` que solo consulta (búsqueda, informe, NLQ).
 * - `@Accion('editar')` en un `DELETE` de una línea dentro de un documento en
 *   edición (no es un registro crítico; borrarla es editar el documento).
 * - `@Accion('administrar')` en una ruta de configuración global.
 */
export const Accion = (accion: AccionRbac) => SetMetadata(ACCION_KEY, accion);

/** Inyecta los claims del usuario autenticado (`req.user`). */
export const CurrentUser = createParamDecorator(
  (_data: unknown, ctx: ExecutionContext): AccessTokenPayload =>
    ctx.switchToHttp().getRequest<AuthenticatedRequest>().user,
);

/**
 * Guard global, después de `JwtAuthGuard`. Aplica dos filtros que se suman:
 *
 * 1. **Rol** (`@Roles(...)`): qué roles de negocio pueden entrar a la ruta.
 * 2. **Acción** (nivel ADMIN/EDITOR/VIEWER de `@erp/shared` → `rbac.ts`): si
 *    el nivel del rol permite la acción del handler. Así ninguna mutación
 *    queda abierta a un `lector` aunque al endpoint le falte `@Roles`.
 */
@Injectable()
export class RolesGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
    const targets = [context.getHandler(), context.getClass()];
    const required = this.reflector.getAllAndOverride<UserRole[] | undefined>(
      ROLES_KEY,
      targets,
    );
    const req = context.switchToHttp().getRequest<AuthenticatedRequest>();
    const { user } = req;

    // Ruta `@Public()` sin sesión: no hay rol que comprobar.
    if (!user) {
      if (required && required.length > 0) {
        throw new ForbiddenException('No tienes permiso para esta operación');
      }
      return true;
    }

    // Los roles de portal (Fase 14: `subcontrata`, `cliente`) son opt-in:
    // a diferencia del resto de roles, sin un `@Roles(...)` que los
    // mencione explícitamente quedan fuera. Así un endpoint interno nuevo
    // que se olvide de anotar `@Roles` no queda abierto sin querer a un
    // usuario de portal — lo contrario del resto de roles, donde no poner
    // `@Roles` significa "cualquier usuario autenticado". Su `@Roles` ya
    // decide qué pueden hacer, así que no pasan por la matriz de acciones.
    if (isPortalRole(user.role)) {
      if (!required || !required.includes(user.role)) {
        throw new ForbiddenException('No tienes permiso para esta operación');
      }
      return true;
    }

    const accion =
      this.reflector.getAllAndOverride<AccionRbac | undefined>(
        ACCION_KEY,
        targets,
      ) ?? accionPorMetodo(req.method);

    if (!puede(user.role, accion)) {
      const nivel = NIVEL_LABELS[nivelDeRol(user.role)];
      throw new ForbiddenException(
        `Tu perfil (${nivel}) no permite ${ACCION_LABELS[accion]}`,
      );
    }

    if (!required || required.length === 0) return true;
    if (!required.includes(rolParaRoles(user.role, accion))) {
      throw new ForbiddenException('No tienes permiso para esta operación');
    }
    return true;
  }
}

/**
 * `lector` es un `gerente` de solo lectura: lee lo mismo que él (toda la
 * empresa, sin restricción de obra) sin tener que añadirlo a cada `@Roles`.
 * La matriz de acciones ya le ha cortado cualquier escritura antes de llegar aquí.
 */
function rolParaRoles(role: UserRole, accion: AccionRbac): UserRole {
  return role === 'lector' && accion === 'leer' ? 'gerente' : role;
}
