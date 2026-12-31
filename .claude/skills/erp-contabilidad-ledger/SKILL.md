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
5. **Integridad en BD (Tramo 53.0, migración `0118`)**, probada en `fase53-0-libro-mayor.e2e-spec.ts`:
   - Empresa: FK compuestas `(company_id, id)` (línea → asiento y cuenta; contra-asiento ↔ original); obra, centro y tercero en el trigger `erp_linea_asiento_abierto`.
   - Líneas solo en la transacción que creó el asiento (`journal_entries.created_tx`).
   - Reversión única: índices únicos parciales en `reverses_id` y `reversed_by_id`.
   - Numeración: `siguienteNumeroAsiento` (`@erp/shared`, `libro-mayor.ts`) y el trigger `erp_asiento_numeracion` aplican la misma regla (sin huecos; el 1 reservado a la apertura si hubo asientos el ejercicio anterior). Un INSERT directo con otro número falla.
   - Saldos: `ledger_balances_monthly` (céntimos, período 0 = apertura, 13 = regularización/cierre; el contra-asiento va al mes de su fecha, salvo el de apertura o cierre, que sigue al original) se acumula en `contabilizar` con `acumularSaldosEnTx`; todo asiento nuevo debe pasar por ahí. Verificación: `POST /contabilidad/saldos/verificar`.
6. **Cadena de auditoría.** Cada cierre y anulación se registra; si `GET /audit/verify-integrity` falla, no cerrar (ver runbook de verificación).

## Pruebas obligatorias
- Asiento desbalanceado → rechazo en confirmación.
- Modificar o borrar línea confirmada → error del trigger.
- Anulación crea contra-asiento con importes opuestos y enlace bidireccional.
- Cierre de periodo + intento de asiento en ese periodo → rechazo.

Relacionadas: `erp-facturas-importes`, `erp-db-migraciones`, `erp-verificacion-tandas`.
