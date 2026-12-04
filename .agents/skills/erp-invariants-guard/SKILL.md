---
name: erp-invariants-guard
description: Aplica los estándares técnicos, contables y de seguridad obligatorios al trabajar en erp-dintel.
---

# Invariantes de erp-dintel

- **Entorno y BD.** Usa PostgreSQL 16.15 nativo en `localhost:5432`, sin Docker. Prohibido resetear `erp_dev`, ejecutar `DROP`, `TRUNCATE` o `DELETE` sin filtro de test, y leer, volcar o imprimir `.env` o secretos.
- **Memoria (16 GB).** Ejecuta en primer plano y de forma secuencial. Evita `npm run verify` completo y suites pesadas en paralelo. Máximo 3–4 suites por tanda con `--runInBand` en integración y `--workers=1` en E2E.
- **Codificación.** Evita BOM literales. Si una exportación requiere BOM, usa `\uFEFF` o `String.fromCharCode(0xfeff)`.
- **Dominio y tipos.** Implementa la lógica económica en funciones puras de `@erp/shared` con `BigInt` en céntimos y validación Zod compartida. Usa migraciones Drizzle correlativas y puramente aditivas. Comprueba que `db:generate` deje cero cambios pendientes.
- **Aislamiento.** Filtra por `company_id` y respeta `getObrasAccesibles()`.
- **Concurrencia e idempotencia.** Envía `If-Match` solo con una `version` entera positiva y conserva los estados `409`, `412` y `428` aplicables. Vincula `Idempotency-Key` al actor y al contexto con `request_context_hash` cuando aplique.
- **Errores y auditoría.** Usa RFC 7807 (`application/problem+json`, `errorCode` y `X-Request-Id`). Registra `before/after` en `audit_log` y preserva la integridad de la cadena.
- **Web.** Comprueba permisos antes de cada acción. Ejecuta todos los hooks antes de cualquier `return` temprano.
