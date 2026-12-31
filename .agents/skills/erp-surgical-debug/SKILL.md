---
name: erp-surgical-debug
description: Resuelve fallos de tests, typecheck o SQL sin releer ficheros completos ni entrar en bucles de ensayo-error.
---

# Depuración Quirúrgica

1. **Aísla primero:** Ejecuta únicamente el archivo o test concreto que falla (`--testNamePattern="..."` o `tsc --noEmit` filtrado), nunca la tanda completa.
2. **Lectura mínima:** Lee solo 30 líneas alrededor de la línea exacta del stack trace y su contrato en `@erp/shared` o `packages/db`.
3. **Hipótesis única:** Antes de editar, identifica la causa raíz exacta (tipo, SQL, estado o test) en 1–2 líneas internas y aplica un único parche mínimo.
4. **Regla de 2 intentos:** Si un arreglo falla 2 veces seguidas, detente, revisa el contrato/esquema real en BD o `@erp/shared` y evita reescribir lógica existente.
