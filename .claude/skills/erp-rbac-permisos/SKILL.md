---
name: erp-rbac-permisos
description: Aplica el RBAC de erp-dintel (roles de negocio, niveles ADMIN/EDITOR/VIEWER, operaciones financieras y restricción por obra). Usar al crear o modificar controladores, guards, endpoints de mutación o la UI de acciones.
---

# RBAC y permisos (erp-dintel)

> **Estado de ramas (08-dic-2026):** los niveles ADMIN/EDITOR/VIEWER (`packages/shared/src/rbac.ts`, `NIVEL_POR_ROL`, `puede()`), el rol `lector`, `@OperacionFinanciera()` y el `PERMISO_DENEGADO` están en `feat/rbac-permisos` (worktree `C:\dev\erp-dintel-rbac`, con `rbac.test.ts` y `blindaje.e2e-spec.ts`). **En `main` no existen**. Los grupos `ROLES_*` viven en `packages/shared/src/roles.ts` desde `refactor/roles-centralizados`; antes estaban en `apps/api/src/auth/roles.ts`. Verifica la rama antes de usar estos nombres.

## Capas (en orden de evaluación)
1. `JwtAuthGuard` (`@Public()` para excepciones como `auth/login`).
2. `RolesGuard` aplica el **nivel** a todas las rutas, tenga o no `@Roles` (solo en `feat/rbac-permisos`):
   - `ADMIN` = `admin` → todo.
   - `EDITOR` = `gerente`, `administracion`, `obra` → leer/crear/editar; **no** eliminar ni administrar.
   - `VIEWER` = `lector` (por defecto), portales → solo leer.
   - La acción se deduce del verbo HTTP; `@Accion('…')` la corrige cuando no encaja.
3. `@Roles(...GRUPO)` por controlador, siempre con un grupo de `@erp/shared` (`packages/shared/src/roles.ts`, fuente única; nunca listas literales):
   - `ROLES_ADMINISTRACION` (admin, gerente, administracion): maestros, contratos, liquidar/pagar tesorería.
   - `ROLES_OBRA` (+ obra): operativa de campo en obras accesibles (PRL, actas, permisos, trabajadores).
   - `ROLES_DIRECCION` (admin, gerente): firmar/borrar actas y borrar incidencias.
   - También `ROLES_SOLO_ADMIN`, `ROLES_DIRECCION_Y_OBRA`, `ROLES_LECTURA_ADMINISTRACION` (+ lector), `ROLES_INTERNOS` (todos menos portal), `ROLES_RESTRINGIDOS_POR_OBRA` y `ROLES_APROBADOR`.
   - Fuera de decoradores, «¿pertenece al grupo?» se pregunta con `tieneRol(rol, GRUPO)` (API y web).
4. `@OperacionFinanciera()` (admin, gerente, administracion): aprobar, pagar, anular facturas; facturar certificaciones; pagar/reabrir hitos de tesorería. El rol `obra` **no** puede aprobar gasto ni registrar cobros/pagos.
5. Restricción por obra (`user_project_access`, solo rol `obra`), vía `packages/shared/src/access.ts` (`isProjectAllowed`, `hasAllowedProject`):
   - `invoices`: visible si **alguna** línea está en obra accesible. Lectura centralizada en `findWithContact()`.
   - `documents`: sin obra asignada → no visible para `obra`.
   - `treasury`: filtro por subconsulta sobre facturas/líneas.
   - `compliance`: visible si tiene pedido o albarán en obra accesible. `assertCanTransact()` NO se restringe por obra (es regla de negocio).

## Errores
- Rol fuera de matriz → 403 RFC 7807 `PERMISSION_DENIED`.
- Nivel insuficiente → 403 estructurado `PERMISO_DENEGADO` con `motivo: "nivel" | "rol"`, `accion`, `nivel`, `rol`, `requestId` (filtro `GlobalExceptionFilter` en `feat/rbac-permisos`).

## Huecos conocidos
- `POST /invoices` (crear) no valida que las líneas referencien obras accesibles.
- Mutaciones del núcleo (presupuestos, certificaciones, albaranes, facturas, pedidos) dependen solo de guards globales, sin `@Roles` explícito.

## Checklist para un endpoint nuevo
- [ ] ¿Es financiero? → `@OperacionFinanciera()`.
- [ ] ¿Toca datos de obra? → comprobar obra accesible también en el servicio, no solo en el controlador.
- [ ] ¿Es borrado o acto contractual? → `ROLES_DIRECCION`.
- [ ] Test en `apps/api/test/e2e/blindaje.e2e-spec.ts` (o suite del módulo) con un usuario por rol.
- [ ] En `apps/web`: ocultar la acción **antes** de llamar a la API (recursos UI como `acta_firma`, `contrato_obra`) y mantener los hooks antes de cualquier `return` temprano.

Relacionadas: `erp-aislamiento-multiempresa`, `erp-verificacion-tandas`.
