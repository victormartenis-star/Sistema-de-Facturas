---
name: erp-ocr-documentos
description: Flujo de documentos OCR/IA de erp-dintel (subida, extracción asíncrona, bandeja de validación, cotejo albarán-pedido, deduplicación). Usar al tocar documents, extractions, OcrController/OcrWorker, ValidationService o las páginas documentos/validacion.
---

# OCR y procesamiento asíncrono de documentos

## Pipeline
```
POST /documents (multipart) → extracción asíncrona (OcrController / OcrWorker)
  → GET /validacion (bandeja pendiente)
  → POST /validacion/:id/validar  → crea factura de compra (y albarán si createDeliveryNote)
  → POST /validacion/:id/rechazar
```
- `documents`: fichero, `storage_key`, `mime_type`, `sha256` (dedupe parcial `(company_id, file_sha256)`), `project_id` nullable.
- `extractions`: salida versionable (`document_id` cascade, `model`, `payload`, `confidence`, `warnings` jsonb). Los campos extraídos son sugerencias: **siempre** requieren validación humana.
- Tipos de documento incluyen `albaran`; `ValidationService.pending()` cruza albarán con pedido abierto por NIF de proveedor, obra e importe más cercano (`suggestedOrderId`).
- Páginas: `apps/web/.../documentos/page.tsx` (subida y estado) y `validacion/page.tsx` (bandeja).
- Esquema compartido: `packages/shared/src/extractions.ts`. Verificar que el DTO y `validation.service.ts` coinciden; hubo un hueco real donde el DTO existía sin implementación.

## Reglas
1. **Asíncrono y reintentable.** En `main`, `OcrWorker.claimNext()` (`apps/api/src/ocr/ocr.worker.ts`) hace un `select` sin bloqueo. En `fix/ocr-worker-empresa` el reclamo es `ExtractionService.reclamarSiguiente()` con `FOR UPDATE SKIP LOCKED` (`extraction.service.ts`), `procesarSiguiente()` y `tick()` en el worker, para que varias réplicas no lean el mismo original. Un fallo deja el documento en estado de error reintentable, no en "validado".
2. **Aislamiento.** En `main` el reclamo selecciona de todas las empresas: es el hueco prioritario. En `fix/ocr-worker-empresa` (y `fix/aislamiento-ocr`) el `companyId` sale de la fila reclamada y se pasa explícito a `projectHintList(companyId)`, `findDuplicate` y las escrituras, que exigen `documentoDeEmpresa`. Ver `erp-aislamiento-multiempresa`.
3. **Idempotencia.** Subir el mismo `sha256` en la misma empresa no crea otro documento; la extracción no se duplica al reintentar.
4. **Importes.** Los importes extraídos se convierten a céntimos `BigInt` al validar (ver `erp-facturas-importes`); nunca usar `Number` para dinero.
5. **Sin confianza ciega.** Mostrar `confidence` y `warnings` en la bandeja; no validar automáticamente campos con baja confianza.
6. **Trazabilidad.** Validar/rechazar escribe en `audit_log` con before/after.

## Verificación
- Subida de dos PDF idénticos en la misma empresa → un documento.
- Mismo PDF en empresa B → documento independiente.
- Worker con dos empresas pendientes → cada extracción usa el contexto de su empresa.
- Validación con `createDeliveryNote: true` → devuelve `deliveryNoteId`.

Relacionadas: `erp-facturas-importes`, `erp-obra-proveedores`.
