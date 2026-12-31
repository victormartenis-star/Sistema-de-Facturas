---
name: erp-batch-verify
description: Ejecuta validación estática y suites de prueba por tandas cortas en primer plano respetando el límite de 16 GB de RAM.
---

# Verificación Secuencial por Tandas

1. **Estática y esquema (en orden, parando al primer error):**
   - `typecheck`
   - `lint`
   - `format:check`
   - `db:generate` (confirmar 0 cambios pendientes)
   - Unitarios: `shared`, `web`, `mcp`

2. **Integración y E2E (tandas de 3–4 suites máximo, siempre en primer plano):**
   - Usa `--runInBand` en integración y `--workers=1` en E2E.
   - Tanda 1: suite nueva de la fase actual.
   - Tanda 2: `fase30-resiliencia-rendimiento`, `auditoria-20-fases`, `auditoria`.
   - Tanda 3: `idempotencia`, `rfc-7807`, `contabilidad`, `cost-control` (más suites de fases directamente afectadas).
   - Limpia solo los procesos levantados por tus pruebas al terminar.

3. **Reporte compacto:**
   - Resume resultados en una tabla corta (`Tanda | Suites | Pruebas`). No pegues logs completos de Jest/Playwright.
