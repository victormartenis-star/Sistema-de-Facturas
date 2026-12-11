---
name: erp-fiscal-pgc-es
description: Reglas contables (PGC español) y fiscales de las Fases 53–64 de erp-dintel (plan de cuentas y subcuentas 629, estados comparativos, PMC/PMP y morosidad, EBITDA recurrente, cierre mensual con devengo, libros oficiales, IVA/SII, IS, Modelos 200/202/303/390/347/111/190/115, umbrales legales, cuentas anuales y auditoría externa). Usar al tocar análisis financiero, fiscal, parámetros por ejercicio, cierres o libros oficiales.
---

# Contabilidad PGC y fiscalidad española (Fases 53–64)

Complementa, no sustituye, a `erp-contabilidad-ledger` (escritura en el mayor) y `erp-facturas-importes` (precisión de importes). Lo fiscal y societario se valida con la asesoría y queda documentado con su norma.

## Aritmética y trazabilidad
1. **BigInt en céntimos para todo:** importes, bases imponibles, cuotas, reservas, saldos y numeradores/denominadores de ratios. Los ratios y días se calculan con aritmética entera y redondeo explícito y documentado; nunca `number` ni flotantes intermedios.
2. **Cálculo puro** en `packages/shared/src/`, sin BD y con la fecha y los parámetros como argumentos; test que falla antes y pasa después.
3. **Ningún indicador se teclea.** Toda cifra se abre hasta su asiento y el asiento hasta su documento (factura, cobro, nómina, expediente). Si el dato no está en el mayor, se crea el circuito, no un campo manual.
4. **Escritura contable** solo mediante el servicio contable en la misma transacción que el hecho económico, con el origen correcto en `journal_entry_source` (`importacion_historica`, `impuesto_devengado`, `periodificacion`, `deterioro`, `ajuste_auditoria`, `liquidacion_iva`…); un origen nuevo = migración aditiva del enum (`erp-db-migraciones`).

## Plan General Contable y subcuentas
- Atributos por cuenta en `ledger_accounts`: `naturaleza_coste` (fijo / variable / semivariable con % variable), `recurrente`, `tratamiento_fiscal` (deducible / no deducible permanente / diferencia temporaria), `requiere_desglose` con umbral.
- **Subcuentas 629 desglosadas** (6291–6299 según el plan cerrado con la asesoría): la 629 no puede actuar como cuenta-cajón; vigilar su peso sobre el grupo 62.
- **EBITDA recurrente** = EBITDA excluyendo las cuentas marcadas como no recurrentes (p. ej. 671/771, 678/778, subvenciones 740/746 según criterio). La marca vive en la cuenta, no en el cálculo.
- **Deterioros** en la cuenta que corresponde a la naturaleza del activo (existencias/obra en curso, créditos 694/490, reversión 794, dudoso cobro 4300→4360). Un deterioro en una cuenta impropia para la actividad (p. ej. productos terminados en una constructora) se trata con expediente, decisión de criterio (ADR) y reclasificación, nunca con un ajuste silencioso. Deducibilidad fiscal del deterioro evaluada con su regla pura.
- Versionado del plan con fecha de efecto y auditoría; una cuenta con movimientos se bloquea, no se borra. Mapeo de subcuentas externas guardado y reutilizable.

## Métricas sin distorsiones
- **PMC y PMP transaccionales, factura a factura**, ponderados por importe, desde fecha de factura/recepción hasta cobro/pago real. Nunca saldos con IVA frente a compras/ventas sin IVA; separar ISP y retenciones de obra (PMC con y sin retenciones).
- **Periodo medio de pago legal** con la metodología del ICAC (operaciones pagadas y pendientes).
- **Morosidad:** días reales frente al plazo pactado y frente al **máximo legal de 60 días**, no ampliable por pacto; alerta por factura y por proveedor.
- **Comparativas interanuales contra el mismo periodo real del año anterior** y 12 meses móviles. Prohibido extrapolar linealmente (p. ej. «× 12/n meses») como comparativa.

## Fiscalidad parametrizada por ejercicio
- Tipos impositivos, límites y porcentajes de reservas de **capitalización** y **nivelación**, umbral de empresa de reducida dimensión, umbral de **gran empresa IVA/SII**, umbral de volumen (> 6 M € del año anterior) que obliga a la modalidad de base corriente del **Modelo 202**, límites de **auditoría obligatoria** (dos de tres durante dos ejercicios consecutivos) y plazos: **siempre en BD por empresa y ejercicio, con la norma que los soporta**. Ningún valor legal fijo en el código; un cambio de ley no exige desplegar.
- Modelos cubiertos: **200** (conciliación resultado → base → cuota), **202** (modalidad, tres periodos, aviso de insuficiencia), **303** y **390** (390 = suma de los 303; no se presenta si hay SII), **347** (umbral, por trimestres, excluyendo lo ya informado en SII), **111/190**, **115** (y 180) y **SII** (plazos en días hábiles, estado por factura, cuadre SII ↔ libros ↔ 303).
- Régimen IVA por empresa y ejercicio (`tax_regimes`): pyme o gran empresa, periodicidad trimestral o mensual, SII, prorrata. Lo propone el monitor de umbrales (Fase 63) y se confirma a mano.
- Estados del modelo: borrador → revisado → presentado; un modelo presentado no se modifica (`TAX_RETURN_ALREADY_FILED`), se rectifica.

## Cierre mensual y libros oficiales
- Tareas obligatorias del checklist de cierre: **amortización automática** (681x/281x, sin cuotas duplicadas), **impuesto devengado del mes** (6300/4752, regularizado en el cierre anual), **periodificación de seguros** (480/625) y **pagas extra** (640/465), confirmación de no recurrentes.
- **Bloqueo:** aplicación del resultado, dividendos a cuenta e informe oficial exigen los meses cerrados con devengo; si no, se muestra «resultado no devengado».
- **Numeración correlativa de asientos** por empresa y ejercicio, sin huecos, asignada al confirmar (apertura = 1).
- **Saldos mensuales precalculados** (`ledger_balances_monthly`) en la misma transacción, verificables por reconstrucción.
- **Libros legalizables** (Diario, Mayor, Sumas y Saldos, Inventarios y Cuentas Anuales) con hash; la versión formulada de cuentas anuales es inmutable.

## Seguridad y confidencialidad
- **Tests solo con fixture anonimizado** (proporciones conservadas, importes escalados). Las cifras reales se validan solo en local (`storage/`, ignorado por git) y nunca entran en código, tests, skills, commits ni `CLAUDE.md`.
- Operaciones con permiso `analisis_financiero` y `fiscal` (`erp-rbac-permisos`); auditor y asesoría externos solo lectura, acotados a empresa y ejercicio.
- **Verificación en dos pasos** para cerrar/presentar modelos, cambiar parámetros fiscales, formular cuentas y contabilizar ajustes.
- Parámetros fiscales, importaciones, modelos presentados, deterioros y **ajustes de auditoría** (con aprobación de dirección) quedan en `audit_log` con `before/after`; si la cadena no verifica, no se cierra nada.
- Multiempresa estricta (`erp-aislamiento-multiempresa`), `If-Match`/`Idempotency-Key` y errores RFC 7807.

## Lista de verificación antes de cerrar una tarea contable o fiscal
- [ ] Todos los importes y ratios en BigInt de céntimos, con redondeo explícito y test de céntimos límite.
- [ ] La cifra se traza hasta asiento y documento; escrito vía servicio contable con el origen correcto.
- [ ] Ningún tipo, umbral, límite o plazo legal fijo en el código: leído de parámetros por ejercicio con su norma.
- [ ] PMC/PMP por factura sin mezclar IVA; comparativas contra el mismo periodo real.
- [ ] Cuentas con atributos PGC correctos (629 desglosada, recurrencia, fijo/variable, tratamiento fiscal).
- [ ] Permisos `analisis_financiero`/`fiscal`, dos pasos en lo fiscal y auditoría `before/after`.
- [ ] Pruebas con fixture anonimizado y dos empresas; ninguna cifra real en el diff.
- [ ] Tandas según `erp-verificacion-tandas`; migraciones según `erp-db-migraciones`.

Relacionadas: `erp-contabilidad-ledger`, `erp-facturas-importes`, `erp-db-migraciones`, `erp-rbac-permisos`, `erp-invariants-guard`.
