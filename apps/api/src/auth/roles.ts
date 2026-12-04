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
 * Roles que pueden comprometer o mover dinero. El jefe de obra (`obra`) es
 * EDITOR —crea pedidos, valida la recepción de albaranes, mide— pero no
 * aprueba el gasto que él mismo ha generado ni registra cobros y pagos:
 * segregación de funciones, el control interno básico de cualquier compra.
 */
export const ROLES_FINANCIEROS: readonly UserRole[] = [
  'admin',
  'gerente',
  'administracion',
];

/**
 * Marca un handler como operación financiera: aprobar o anular una factura,
 * registrar un pago o cobro, facturar una certificación. Solo
 * `ROLES_FINANCIEROS`; el resto recibe un 403.
 */
export const OperacionFinanciera = () => Roles(...ROLES_FINANCIEROS);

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

    const nivel = nivelDeRol(user.role);
    if (!puede(user.role, accion)) {
      throw denegado(
        `Tu perfil (${NIVEL_LABELS[nivel]}) no permite ${ACCION_LABELS[accion]}`,
        { motivo: 'nivel', accion, nivel, rol: user.role },
      );
    }

    if (!required || required.length === 0) return true;
    if (!required.includes(rolParaRoles(user.role, accion))) {
      throw denegado('No tienes permiso para esta operación', {
        motivo: 'rol',
        accion,
        nivel,
        rol: user.role,
        rolesPermitidos: required,
      });
    }
    return true;
  }
}

/**
 * 403 con detalle legible por máquina: el filtro global
 * (`GlobalExceptionFilter`) lo devuelve tal cual con `code: PERMISO_DENEGADO`,
 * así la web puede distinguir "tu nivel no permite escribir" de "esta
 * operación es solo de administración" sin interpretar el texto.
 */
function denegado(
  message: string,
  detalle: {
    motivo: 'nivel' | 'rol';
    accion: AccionRbac;
    nivel: string;
    rol: UserRole;
    rolesPermitidos?: readonly UserRole[];
  },
): ForbiddenException {
  return new ForbiddenException({
    message,
    error: 'Forbidden',
    code: 'PERMISO_DENEGADO',
    ...detalle,
  });
}

/**
 * `lector` es un `gerente` de solo lectura: lee lo mismo que él (toda la
 * empresa, sin restricción de obra) sin tener que añadirlo a cada `@Roles`.
 * La matriz de acciones ya le ha cortado cualquier escritura antes de llegar aquí.
 */
function rolParaRoles(role: UserRole, accion: AccionRbac): UserRole {
  return role === 'lector' && accion === 'leer' ? 'gerente' : role;
}
