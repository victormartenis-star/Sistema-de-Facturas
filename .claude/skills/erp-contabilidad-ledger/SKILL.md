---
name: erp-contabilidad-ledger
description: Libro mayor de partida doble de erp-dintel (journal_entries, journal_entry_lines, triggers de cuadre e inmutabilidad, contra-asientos, cierres y periodos). Usar al generar asientos desde cualquier módulo o al tocar cierres mensuales/anuales.
---

# Contabilidad y libro mayor

## Modelo
- Tablas `ledger_accounts`, `fiscal_periods`, `journal_entries`, `journal_entry_lines` (migración 0049).
- Formato debe/haber **en moneda funcional** de la sociedad. Las líneas no tienen divisa propia.
- Triggers diferidos (SQL manual, no generado por drizzle-kit): mínimo 2 líneas y `SUM(debit) = SUM(credit)` al confirmar; líneas no actualizables ni borrables; cabecera solo modificable en la anulación.
- Contra-asientos: `reverses_id` y `reversed_by_id`. `anularEnTx` bloquea el original, invierte importes y conserva dimensiones.
- `journal_entry_source` enumera el origen (facturas, WIP, provisión, aval, stock, amortización…). Añadir un origen nuevo = migración aditiva del enum.

## Reglas
1. **Un solo punto de escritura.** Los módulos generan asientos mediante el servicio contable (`anularEnTx` y equivalentes) dentro de la **misma transacción** que el hecho económico. Nunca insertar en `journal_entry_lines` directamente desde otro módulo.
2. **Periodos cerrados.** Ningún asiento en `fiscal_periods` cerrado. Un cierre se hace con checklist (`close_checklist_item`, `fiscal_period_close`) y queda en auditoría.
3. **Importes en céntimos BigInt** (ver `erp-facturas-importes`). Diferencias de redondeo se llevan a una cuenta explícita, no se absorben.
4. **Dimensiones.** Cada línea conserva obra/centro cuando aplique (alimenta CO-PA y control de costes).
5. **Integridad abierta** (documentada como pendiente en `Arq - Ledger Contable en Dintel`):
   - Coherencia de empresa entre cabecera, cuenta y dimensiones solo está en el servicio, no en BD.
   - Un asiento confirmado puede recibir líneas nuevas si el conjunto sigue cuadrando.
   - La unicidad de la reversión depende del bloqueo en NestJS.
   No dar estos puntos por cerrados sin migración y prueba.
6. **Cadena de auditoría.** Cada cierre y anulación se registra; si `GET /audit/verify-integrity` falla, no cerrar (ver runbook de verificación).

## Pruebas obligatorias
- Asiento desbalanceado → rechazo en confirmación.
- Modificar o borrar línea confirmada → error del trigger.
- Anulación crea contra-asiento con importes opuestos y enlace bidireccional.
- Cierre de periodo + intento de asiento en ese periodo → rechazo.

Relacionadas: `erp-facturas-importes`, `erp-db-migraciones`, `erp-verificacion-tandas`.
