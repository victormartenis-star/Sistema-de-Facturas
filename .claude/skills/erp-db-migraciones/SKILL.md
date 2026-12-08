---
name: erp-db-migraciones
description: Esquema Drizzle y migraciones de erp-dintel (packages/db, drizzle/, correlación y snapshots, SQL manual de triggers, seed). Usar al añadir tablas, columnas, índices, enums o migraciones, o al fusionar ramas con migraciones.
---

# Base de datos, migraciones y seed

## Dónde está
- Esquema: `packages/db/src/schema.ts` (y ficheros por dominio referenciados desde él). `schema-co-pa.ts` existe solo en la copia de trabajo según `drizzle.config.ts`: confirmar antes de generar.
- Migraciones: `packages/db/drizzle/NNNN_*.sql`, journal `drizzle/meta/_journal.json`, snapshots `drizzle/meta/*_snapshot.json`.
- Scripts: `npm run db:generate -w packages/db`, `npm run db:migrate`, `npm run db:seed`. Scripts de BD locales en `infra/bd.ps1`.
- Entorno documentado: PostgreSQL 16 nativo en `localhost:5432` (sin Docker). BD de desarrollo `erp_dev`; pruebas en `erp_test`.

## Reglas
1. **Migraciones aditivas y correlativas.** Solo añadir tablas, columnas nullable o con default, índices y enums. Renombrar o borrar columnas exige plan en dos fases.
2. **Cero cambios pendientes.** Tras añadir un esquema, `db:generate` debe responder "No schema changes, nothing to migrate" tras aplicar. No imprimir el SQL completo generado.
3. **Acotar la lectura.** No abrir `drizzle/meta/*_snapshot.json` ni todo `schema/`; usar `rg` para 2–4 tablas relacionadas.
4. **Triggers y CHECK a mano.** drizzle-kit no genera triggers de cuadre/inmutabilidad ni particionado: añadirlos en un SQL aparte y documentarlo en la migración (como en `0049`).
5. **Multi-empresa en cada tabla de negocio:** `company_id NOT NULL`, índices que empiecen por `company_id`, únicos parciales `WHERE deleted_at IS NULL` (ver `erp-aislamiento-multiempresa`).
6. **Mutables con versión.** Columna `version` entero positivo para control optimista (`If-Match`).
7. **Fusión de ramas.** Colisión comprobada el 08-dic-2026: `0027` existe con nombres distintos en `main` (`0027_audit_log_partition.sql`, con `0028_fase2_indices.sql`), en `feat/rbac-permisos` (`0027_rbac_rol_lector.sql`, `0028_blindaje_integridad.sql`) y en `feat/mantenimiento-integral` (`0027_mantenimiento_integral.sql`). Al fusionar, renumerar y regenerar snapshots; no asumir que el journal está limpio.
8. **Seed.** `packages/db/src/seed.ts` elige empresa con `LIMIT 1` sin orden; no usarlo para datos que dependan de una empresa concreta. Catálogos de sistema con `onConflictDoNothing()`.
9. **Nunca** `DROP`, `TRUNCATE` o `DELETE` sin filtro sobre `erp_dev`. Pruebas solo en `erp_test`.

## Verificación
- `npm run build -w packages/db` antes de typecheck de apps.
- `db:migrate` sobre BD vacía y sobre BD con datos (migración aditiva no debe fallar).
- Índices nuevos presentes en `pg_indexes` (comprobar con la identidad de la BD esperada).

Relacionadas: `erp-verificacion-tandas`, `erp-contabilidad-ledger`.
