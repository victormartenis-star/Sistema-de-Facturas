---
name: erp-mcp-cerebro
description: Servidor MCP "cerebro" de erp-dintel (apps/mcp, transporte stdio). Usar al añadir o modificar herramientas MCP, su contrato structuredContent/isError, o mutaciones con If-Match e Idempotency-Key.
---

# Servidor MCP (cerebro)

## Estructura
- Código: `apps/mcp/src/tools/*.ts` (una herramienta o familia por fichero). Tests junto a cada herramienta (`*.test.ts`).
- Transporte: stdio. Reenvía el Bearer del usuario a NestJS; no tiene acceso directo a la BD.
- Herramientas documentadas en el vault en `Módulo MCP & Cerebro` (versión 0.2.0 en memoria del proyecto).

## Contrato
1. Toda herramienta pasa por `ejecutar()`, definido en `apps/mcp/src/comun.ts` (no dentro de cada herramienta).
2. Éxito: `structuredContent` (listas en `{ items }` o clave propia).
3. Error: `isError: true` + `errorCode` (mapeado desde RFC 7807 de la API).
4. Mutaciones con versión: leer primero; enviar `If-Match` **solo** si la versión es entero > 0.
5. Altas y ejecuciones: `Idempotency-Key` ligada al actor.

## Reglas
- **Antes de crear un fichero de herramientas, comprobar que no existe** (`ls apps/mcp/src/tools`). `Write` sobrescribe sin aviso; ya ocurrió con `tools/cierre.ts` en la Fase 10 y hubo que restaurarlo.
- Las herramientas no deben saltarse permisos: heredan el RBAC de la API. No añadir atajos a BD.
- Aislamiento: el MCP opera con el token de la empresa; probar que dos tokens ven solo su cubo (ver `erp-aislamiento-multiempresa`).
- Cambios en `@erp/shared` → `npm run build -w packages/shared` antes de typecheck del MCP.

## Verificación
- `npm run test -w @erp/mcp` (o un fichero: `-- src/tools/<archivo>.test.ts`).
- `npm run typecheck -w @erp/mcp`.
- Errores: un caso que devuelva `isError` con `errorCode` y otro en éxito por herramienta nueva.

Relacionadas: `erp-verificacion-tandas`, `erp-facturas-importes`.
