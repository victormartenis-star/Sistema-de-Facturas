---
name: erp-aislamiento-multiempresa
description: Garantiza que cada consulta, mutación, job y worker de erp-dintel quede acotado a company_id. Usar al tocar servicios de apps/api, workers OCR, jobs de alertas o referencias entre entidades.
---

# Aislamiento multi-empresa (erp-dintel)

## Modelo actual (documentado en el vault)
- Todas las tablas de negocio llevan `company_id`. El `companyId` viene del JWT validado por `JwtAuthGuard`.
- `RequestContextInterceptor` guarda el contexto en `AsyncLocalStorage`; `DbService.getCompanyId()` lo exige. Los servicios NO reciben `companyId` como parámetro: lo leen del contexto.
- **No hay RLS.** La auditoría (`Aud - Verificación de Migraciones y Aislamiento Multi-Empresa`) encontró cero políticas RLS en `public`. La igualdad de empresa depende solo de la aplicación.
- Las FK simples comprueban existencia del destino, **no** que sea de la misma empresa.

## Estado real en el código (comprobado el 08-dic-2026)
Las ramas de trabajo **no están fusionadas en `main`** (la rama `main` va por detrás; `feat/servidor-mcp` es la rama activa del repo principal). Por eso hay que mirar cada rama:

| Hueco | En `main` (checkout principal y `main`) | Corregido en |
|---|---|---|
| Worker OCR toma documentos de cualquier empresa (`OcrWorker.claimNext`) | **Abierto**: `claimNext()` hace `select` sin filtro de empresa ni `SKIP LOCKED` | `fix/ocr-worker-empresa` (worktree `C:\dev\erp-dintel-ocr-empresa`): `ExtractionService.reclamarSiguiente()` con `FOR UPDATE SKIP LOCKED`; `companyId` viaja explícito desde la fila; `projectHintList(companyId)`; `documentoDeEmpresa` y `assertStorageKeyDeEmpresa` (la clave debe ser `documents/<companyId>/...`); prueba e2e |
| Ruta OCR de `findDuplicate` sin contexto | Abierto | `fix/ocr-worker-empresa` (recibe `companyId` como parámetro) y `fix/aislamiento-ocr` (`428b40d`) |
| `proveedores.service.ts` sin filtro de empresa en contacto/obra | Abierto | `fix/aislamiento-proveedores` (`9c2ef6d`): consultas con `eq(proveedores.companyId, companyId)` y prueba e2e |
| FK compuestas `(company_id, id)` | Abierto (no hay en las tablas inspeccionadas) | Sin corrección conocida |
| RLS en `public` | Cero políticas en `main` (revisado en migraciones de `main`) | Sin corrección conocida |

Antes de tocar estos módulos: `git -C <worktree> log --oneline main..HEAD` y `rg "companyId" <archivo>` en la rama correcta.

## Reglas al implementar
- Toda lectura: `WHERE company_id = <contexto>` (o el helper del `DbService`). Nunca `db.select().from(x)` sin filtro.
- Toda FK entre entidades de negocio: validar que el destino pertenece a la misma empresa en el servicio antes de insertar, y devolver 404 (no 403) si no existe para esa empresa.
- Trabajos en segundo plano (alertas, OCR, cierres): establecer contexto explícito por empresa y procesar empresa a empresa.
- Índices: los planes de consulta deben empezar por `company_id` (la auditoría comprobó que los listados sí lo hacen; revisar cualquier agregado nuevo con `EXPLAIN`).
- Nuevas tablas: `company_id NOT NULL`, y `UNIQUE (company_id, ...)` en claves de negocio.

## Verificación esperada
- Prueba de dos empresas: crear dato en A, leer/mutar desde B → 404 y el dato de A no cambia.
- Prueba de referencia cruzada: FK a contacto/obra/factura de otra empresa → rechazo.
- Cadena de auditoría íntegra tras la operación (`GET /audit/verify-integrity`).

Relacionadas: `erp-rbac-permisos`, `erp-ocr-documentos`, `erp-db-migraciones`.
