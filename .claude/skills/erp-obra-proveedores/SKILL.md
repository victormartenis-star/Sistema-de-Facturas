---
name: erp-obra-proveedores
description: Flujos de obra, proveedores, subcontratas, pedidos, albaranes, certificaciones y cumplimiento documental (compliance) en erp-dintel. Usar al tocar módulos de obra, compras P2P, certificaciones de subcontrata, bloqueos por documentación o la bandeja de pendientes.
---

# Obra, proveedores y subcontratas

## Cadena operativa
```
Obra (projects, estados: oferta → adjudicada → en_curso → pausada → finalizada → garantia → cerrada)
  → Presupuesto (budgets, borrador/activo/cerrado) → Fases y partidas
  → Pedido (purchase_orders) → Albarán (delivery_notes) → Factura compra (invoices)
  → Certificación (certificaciones, venta) / Certificación de subcontrata
  → Tesorería (payment_milestones, cobros/pagos parciales)
```

## Reglas de negocio
1. **Estado de obra.** Una obra `cerrada` no admite pedidos, albaranes ni líneas nuevas. Validar en el servicio, no solo en la UI.
2. **Obra única por código.** Único parcial `(company_id, code)` sin borrados.
3. **Retención de obra** por defecto 5 % (`retention_pct`); la subcontrata usa sus propias retenciones y garantía (`devoluciones_garantia_subcontrata`).
4. **Certificación de subcontrata:** un borrador por contrato (índice único parcial). CHECKs de aritmética de la certificación: no recalcular en UI sin pasar por `@erp/shared`.
5. **Compliance del proveedor.** `assertCanTransact()` bloquea aprobar facturas o pagos a un contacto sin documentación al día, sin importar desde qué obra se dispare. No relajar por obra.
6. **Homologación.** Exenciones solo con `ROLES_DIRECCION`. Ver `erp-rbac-permisos`.
7. **Mediciones y acopios** de subcontrata: los importes de medición son la base de la certificación; cambios posteriores generan nueva versión, no sobrescriben.
8. **PRL.** Incidencias y actas accesibles por obra (`ROLES_OBRA`); firmar y borrar actas solo `ROLES_DIRECCION`.

## Bandeja de pendientes
- Facturas a validar (OCR), albaranes sin factura, pedidos sin recepción, vencimientos próximos, documentos de proveedor caducados. Filtrar siempre por obra accesible para rol `obra` y por `company_id`.

## Verificación
- Pedido en obra cerrada → rechazo.
- Subcontratista sin documentación → aprobación y pago bloqueados; alta de documento lo desbloquea.
- Dos certificaciones borrador para el mismo contrato → segunda rechazada.
- Usuario `obra` no ve pedidos ni proveedores de otra obra (ver `erp-aislamiento-multiempresa`).

Relacionadas: `erp-ocr-documentos`, `erp-facturas-importes`, `erp-rbac-permisos`.
