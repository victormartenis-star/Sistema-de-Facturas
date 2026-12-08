---
name: erp-facturas-importes
description: Reglas de facturas, IVA, retenciones, ISP, rectificativas, centros de coste y precisión de importes en erp-dintel (packages/shared y módulo invoices). Usar al tocar cálculo económico, DTOs de facturas, certificaciones o exportaciones fiscales.
---

# Facturas e importes

## Dónde vive la lógica
- Cálculo puro en `@erp/shared` (`packages/shared/src/calculo.ts`, `invoices.ts`), con **BigInt en céntimos** y validación Zod compartida. El API y la web reutilizan las mismas funciones.
- Entidades: `invoices` (`kind` compra|venta, `status`, `base_amount`, `vat_pct`, `vat_amount`, `total_amount`, `isp`, `retention_pct`, `retention_amount`, `retention_release_date`, `invoice_number`, `deleted_at`) e `invoice_lines` (`base_amount`, `vat_pct`, `project_id`, `phase_id`, `category_id`, `cost_center_id`).
- Unicidad: `(company_id, kind, contact_id, invoice_number)` parcial sin borrados.
- Facturas de compra: OCR o manual. Facturas de venta: `POST /certifications/:id/facturar` (solo `@OperacionFinanciera`).
- Exportaciones y fiscal: `verifactu.ts`, `facturae.ts`, `xades.ts` en `packages/shared`.

## Reglas
1. **Céntimos, no floats.** Todo importe se opera como `BigInt` en céntimos. Redondeo explícito por línea (documentar el modo; el IVA se calcula por tipo y se suma).
2. **Coherencia de cabecera.** `total = base + IVA − retención` (con ISP, IVA a cero y repercusión por inversión sujeto pasivo). Un CHECK en BD y el cálculo en `shared` deben coincidir.
3. **Imputación analítica.** Cada línea va a obra **o** centro de coste, nunca ambas (CHECK `invoice_lines_obra_o_centro`). En venta, centro de coste → 422 `COST_CENTER_INVOICE_KIND_INVALID`. Centro inactivo → 422 `COST_CENTER_INACTIVE` (salvo rectificativa).
4. **Rectificativas, no edición.** Una factura emitida no se edita: se anula o se rectifica con factura nueva que referencia la original.
5. **Estados.** Aprobar, pagar y anular son transiciones controladas (ver `erp-rbac-permisos`, `@OperacionFinanciera`) y generan asiento en el ledger (`erp-contabilidad-ledger`).
6. **Retenciones de garantía.** Se liberan en `retention_release_date`; no restar dos veces.
7. **Versiones.** Actualizaciones con `If-Match` solo con `version` entero > 0; 412/428 según corresponda (ver `erp-mcp-cerebro`).

## Pruebas obligatorias
- Tabla de casos con céntimos límite (x,xx5), IVA 0/4/10/21, ISP, retención y rectificativa.
- Propiedad: `total` recalculado desde líneas = total guardado.
- Rechazo de centro de coste + obra a la vez.

Relacionadas: `erp-ocr-documentos`, `erp-contabilidad-ledger`, `erp-verificacion-tandas`.
