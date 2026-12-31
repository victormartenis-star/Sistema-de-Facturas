---
name: erp-two-tier-execution
description: Divide la implementación de una fase en Bloque A (núcleo arquitectónico crítico) y Bloque B (wiring mecánico y cierre) para ahorrar tokens de razonamiento alto.
---

# Protocolo de Ejecución en Dos Niveles

## Cuando ejecutes el BLOQUE A (Modelo/Esfuerzo Alto)
Limítate estrictamente a:
1. Migración SQL aditiva + esquema Drizzle (`packages/db`).
2. Funciones puras en `BigInt` + contratos Zod (`packages/shared`).
3. Máquina de estados, transacciones, contabilidad/WIP, concurrencia (`If-Match`), idempotencia, multitenancy y `audit_log` (`apps/api`).
4. Suite de integración crítica de la fase (casos nucleares y bordes financieros/seguridad).
- **No** dediques tokens a UI extensa, DTOs secundarios ni redacción larga de documentación salvo un resumen técnico de 10 líneas para el Bloque B.

## Cuando ejecutes el BLOQUE B (Modelo Ligero / Económico)
Partiendo de los contratos cerrados en Bloque A, ejecuta mecánicamente:
1. DTOs/mappers y rutas/controladores pendientes (`apps/api`).
2. Vistas/acciones en `apps/web` y herramientas en `apps/mcp` (`structuredContent`).
3. Tests complementarios y ejecución de tandas de regresión (3–4 suites máximo).
4. Actualización de la bóveda de Obsidian y subida a GitHub.
