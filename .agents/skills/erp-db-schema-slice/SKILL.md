---
name: erp-db-schema-slice
description: Restringe la inspección y generación de migraciones Drizzle en packages/db para no cargar las 180 tablas en contexto.
---

# Manejo Acotado de Esquema y Migraciones (`packages/db`)

1. **Prohibido volcar el esquema entero:** No leas `drizzle/meta/*_snapshot.json` ni todos los ficheros de `packages/db/src/schema/`. Usa `rg` para localizar solo las 2–4 tablas relacionadas con la fase.
2. **Migración aditiva limpia:** Añade únicamente las tablas/columnas/índices nuevos (siempre con `company_id` y `version` entero positivo si es mutable) en su fichero de dominio e impórtalo en el índice correspondiente.
3. **Verificación rápida:** Ejecuta `db:generate` comprobando que crea solo el fichero correlativo (`0096_*.sql`) y vuelve a ejecutarlo tras aplicarla para confirmar 0 cambios pendientes sin imprimir el SQL generado completo.
