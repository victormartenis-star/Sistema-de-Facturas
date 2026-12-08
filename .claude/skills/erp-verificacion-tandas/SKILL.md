---
name: erp-verificacion-tandas
description: Verificación de erp-dintel por tandas cortas en una máquina de 16 GB (estáticos, unitarios, integración e2e de NestJS, Playwright, MCP, auditoría). Usar antes de dar por cerrado un cambio, al elegir qué suites ejecutar o al depurar un fallo de tests.
---

# Verificación por tandas

## Regla de memoria
- Nunca `npm run verify` completo de golpe ni dos procesos pesados en paralelo.
- Comprobar RAM libre antes de integración (PowerShell: `Get-CimInstance Win32_OperatingSystem`).
- Matar solo procesos que lanzaste tú. Nunca Chrome, OneDrive ni servidores ajenos.

## Orden
1. `npm run build:packages` (si tocaste `packages/shared` o `packages/db`).
2. Uno por uno: `typecheck` → `lint` → `format:check` → `db:generate` (debe decir sin cambios).
3. Unitarios en serie: `npm run test` (shared → web → mcp). Referencia Fase 30: 1.329 / 42 / 208 pruebas.
4. Integración por tandas de **máximo 4 suites**, desde `apps/api`:
   ```
   npx jest -c jest-e2e.config.js --runInBand test/e2e/<a>.e2e-spec.ts test/e2e/<b>.e2e-spec.ts
   ```
   `--runInBand` es obligatorio. Usa `erp_test` (se trunca antes de cada test), nunca `erp_dev`.
5. Playwright (`apps/e2e`, `apps/web/e2e`): `--workers=1`.

## Tandas por dominio (del runbook)
| Tanda | Suites |
|---|---|
| Cierre | `cierre-atomico`, `cierre-cockpit`, `contabilidad`, `cierre-ejercicio`, `aplicacion-resultado` |
| Transversal | `audit-cadena`, `audit-verify-integrity`, `idempotencia`, `dominio-errores-rfc7807`, `auth` |
| Negocio | `invoices`, `delivery-notes`, `compras-p2p`, `budgets`, `certifications`, `treasury`, `bank-reconciliation`, `users` |
| Seguridad | `blindaje` (RBAC; solo existe en `feat/rbac-permisos`) y suites de aislamiento multi-empresa |

Scripts confirmados en `package.json`: `build:packages`, `typecheck`, `lint`, `format:check`, `test`, `test:integration`, `verify`, `db:generate`, `db:migrate`, `db:seed`, `db:verificar-restauracion`.

Para saber qué suites tocan una ruta: `rg -l "<ruta>" apps/api/test/e2e`.

## Depuración
- Ejecutar solo el test que falla (`--testNamePattern`), leer 30 líneas alrededor del stack.
- Regla de 2 intentos: si un arreglo falla dos veces, revisar el contrato real (`@erp/shared` o esquema) antes de reescribir.
- Errores de resiliencia: `503 DB_TRANSACTION_BUSY` / `DB_STATEMENT_TIMEOUT` → conservar `X-Request-Id`; `409 IDEMPOTENCY_IN_PROGRESS` → esperar `Retry-After` y reenviar la misma petición.

## Reporte
Tabla corta `Tanda | Suites | Pruebas | Resultado`. Sin pegar logs completos. Si algo no se pudo ejecutar, decirlo con el motivo.

## Antes de commit
- `git status` sin residuos (`coverage/`, `.dump`, BD temporales).
- Commits semánticos `feat(...)` / `fix(...)` con la línea `Co-Authored-By`. Push solo si el usuario lo pide.

Relacionadas: `erp-db-migraciones`, `erp-rbac-permisos`, `erp-mcp-cerebro`.
