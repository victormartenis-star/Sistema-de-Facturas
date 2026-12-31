---
name: erp-pre-pr-audit
description: Revisión rápida y estática del `git diff` de erp-dintel antes de hacer commit o abrir PR (alcance limpio, importes BigInt, aislamiento por empresa y roles, fronteras de paquetes). Devuelve un veredicto corto. No lanza tests (eso es erp-verificacion-tandas) ni sustituye a /codex:review.
---

# Auditoría previa a commit/PR

Pasada estática y barata sobre lo que cambia en git. **No** ejecuta Jest, Playwright ni `npm run verify` (eso es `erp-verificacion-tandas`), **no** repite el catálogo completo de `erp-invariants-guard` y **no** revisa diseño ni lógica en profundidad (eso es `/codex:review`).

## Alcance

Solo los archivos de `git status --porcelain` y `git diff HEAD` (más `--cached` si hay staged). Lee únicamente los hunks añadidos (`+`); no audites código previo sin tocar. Usa `ctx_execute` si el diff es largo y devuelve solo los hallazgos.

## Comprobaciones

1. **Alcance limpio**
   - El diff no mezcla infraestructura/herramientas (`.claude/`, `.agents/`, `.github/`, `scripts/`, configs de lint/tsconfig, `package.json` sin motivo) con lógica de negocio (`apps/`, `packages/*/src`). Si se mezclan, propone separar commits.
   - Ningún archivo sensible o temporal sin ignorar: `.env*`, claves/credenciales, `*.log`, `.vscode/`, `graphify-out/`, `test-results/`, `playwright-report/`, `coverage/`, volcados `.sql`/`.dump`, archivos de scratch. No abras `.env`: basta con su ruta.
2. **Invariantes financieros y multi-tenant**
   - En líneas añadidas que manejen importes (`importe`, `total`, `base`, `cuota`, `iva`, `retencion`, `saldo`, `debe`, `haber`, `precio`, `*Cents`/`*Centimos`): ni `Number(`, `parseFloat(`, `parseInt(`, `Math.round(`, `toFixed(` ni aritmética sobre `number`. Debe ser `BigInt` en céntimos con las funciones de `@erp/shared`.
   - Endpoints, servicios o consultas nuevas filtran por `company_id` (y `getObrasAccesibles()` si aplica a obra).
   - Permisos con grupos de `@erp/shared` (`ROLES_*`, `tieneRol(rol, GRUPO)`), nunca listas literales de roles ni cadenas `rol === 'a' || rol === 'b'` o `.includes()` con casts (comparar con un solo rol sigue siendo válido).
3. **Fronteras de paquetes**
   - `packages/shared/src/roles.ts` sigue sin ningún `import` interno (`@erp/*` ni rutas relativas).
   - Si cambió `packages/db/src/schema*.ts`, existe la migración correlativa en el diff y se ha ejecutado `npm run db:generate` dejando cero cambios pendientes (pregúntalo si no consta; no lo des por hecho).

## Salida

Solo una de estas dos formas, sin preámbulo:

- `LISTO PARA COMMIT`
- Lista puntual, un hallazgo por línea: `ruta/archivo.ts:línea — problema — corrección`, agrupada por comprobación (1, 2, 3).

Nada de resúmenes del diff ni sugerencias de estilo fuera de estas tres comprobaciones.
