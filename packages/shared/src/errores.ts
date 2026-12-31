/**
 * Catálogo de códigos de error de la API (cuerpo RFC 7807, ver
 * `apps/api/src/common/filters/all-exceptions.filter.ts`). Sin dependencias
 * de Node: lo comparten API, web y MCP.
 */

export const MENSAJE_CONFLICTO_VERSION =
  'Los datos han sido modificados por otro usuario. Recarga para ver la última versión.';

export const MENSAJE_ERROR_INTERNO =
  'Error interno. Indica el correlationId a soporte.';

/** Código por defecto según el estado HTTP cuando el cuerpo no trae `code`. */
export const CODIGO_POR_ESTADO: Readonly<Record<number, string>> = {
  400: 'BAD_REQUEST',
  401: 'UNAUTHORIZED',
  403: 'FORBIDDEN',
  404: 'NOT_FOUND',
  409: 'CONFLICT',
  413: 'PAYLOAD_TOO_LARGE',
  422: 'UNPROCESSABLE_ENTITY',
  428: 'PRECONDITION_REQUIRED',
  429: 'TOO_MANY_REQUESTS',
  500: 'INTERNAL_ERROR',
  503: 'SERVICE_UNAVAILABLE',
};

/** Títulos legibles por código (los no listados usan el del estado). */
export const TITULO_POR_CODIGO: Readonly<Record<string, string>> = {
  VALIDATION_ERROR: 'Datos no válidos',
  VERSION_CONFLICT: 'Conflicto de versión',
  PRECONDITION_REQUIRED: 'Precondición requerida',
  IDEMPOTENCY_KEY_REUSED: 'Idempotency-Key reutilizada',
  IDEMPOTENCY_IN_PROGRESS: 'Petición en curso',
  INVALID_TRANSITION: 'Transición de estado no válida',
  AUDIT_CHAIN_BUSY: 'Cadena de auditoría ocupada',
  INTERNAL_ERROR: 'Error interno',
  INSUFFICIENT_STOCK: 'Stock insuficiente',
  BUDGET_EXCEEDED: 'Presupuesto de obra excedido',
  APPROVAL_REQUIRED: 'Aprobación requerida',
  APPROVAL_PENDING: 'Aprobación pendiente',
  APPROVAL_REJECTED: 'Aprobación rechazada',
  SELF_APPROVAL_FORBIDDEN: 'No puedes aprobar tu propia solicitud',
  APPROVAL_ROLE_INSUFFICIENT: 'Nivel de aprobación insuficiente',
  HOLDING_NOT_FOUND: 'Grupo no encontrado',
  HOLDING_COMPANY_ACCESS_DENIED: 'Sin acceso a una sociedad del grupo',
  HOLDING_MEMBER_DUPLICATE: 'Sociedad ya integrada en el grupo',
  INTERCOMPANY_MISMATCH: 'Descuadre intercompañía',
  CONSOLIDATION_PERIOD_CLOSED: 'Periodo de consolidación cerrado',
  CONSOLIDATION_INVESTMENT_REQUIRED:
    'La puesta en equivalencia exige el coste de la inversión',
  CONSOLIDATION_INVESTMENT_INVALID: 'Parámetros de inversión no válidos',
  GROUP_COMPANY_NIF_DUPLICATE: 'Ya existe una sociedad con ese NIF',
  GROUP_COMPANY_NOT_FOUND: 'Sociedad no encontrada',
  GROUP_COMPANY_CURRENCY_LOCKED:
    'La moneda funcional no se cambia con asientos registrados',
  INTERCOMPANY_ELIMINATION_NOT_FOUND: 'Eliminación intragrupo no encontrada',
  INTERCOMPANY_ELIMINATION_CANCELLED:
    'La eliminación intragrupo ya está anulada',
  GOODWILL_NOT_APPLICABLE:
    'La sociedad no tiene fondo de comercio de consolidación',
  GOODWILL_IMPAIRMENT_EXCEEDS:
    'El deterioro supera el valor neto del fondo de comercio',
  GOODWILL_IMPAIRMENT_DATE_INVALID:
    'El deterioro no puede ser anterior a la toma de control',
  GOODWILL_IMPAIRMENT_NOT_FOUND:
    'Deterioro del fondo de comercio no encontrado',
  GOODWILL_IMPAIRMENT_CANCELLED: 'El deterioro ya está anulado',
  NOFCAC_SNAPSHOT_SIN_DETALLE:
    'El cierre de consolidación no guarda saldos por cuenta: no admite formato NOFCAC',
  IC_TRANSIT_CURRENCY_MISMATCH:
    'Las sociedades del par no comparten moneda: no se ajustan partidas en tránsito',
  IC_TRANSIT_ADJUSTMENT_NOT_FOUND:
    'Ajuste de partidas en tránsito no encontrado',
  IC_TRANSIT_ADJUSTMENT_CANCELLED:
    'El ajuste de partidas en tránsito ya está anulado',
  NOFCAC_COMPARATIVA_SIN_DETALLE:
    'El cierre del ejercicio anterior no guarda saldos por cuenta: no hay comparativa',
  FX_RATE_MISSING: 'Falta un tipo de cambio de consolidación',
  FX_RATE_DUPLICATE: 'Tipo de cambio duplicado',
  FX_RATE_NOT_FOUND: 'Tipo de cambio no encontrado',
  FX_SAME_CURRENCY: 'La moneda es la de presentación del grupo',
  COST_CENTER_NOT_FOUND: 'Centro de coste no encontrado',
  COST_CENTER_CODE_DUPLICATE: 'Código de centro de coste duplicado',
  COST_CENTER_INACTIVE: 'Centro de coste inactivo',
  COST_CENTER_HIERARCHY_CYCLE: 'La jerarquía de centros tendría un ciclo',
  COST_CENTER_ACCOUNT_TAKEN: 'Cuenta ya asignada a otro centro',
  COST_CENTER_PROJECT_CONFLICT: 'Un apunte va a una obra o a un centro',
  ALLOCATION_CYCLE_NOT_FOUND: 'Ciclo de reparto no encontrado',
  ALLOCATION_CODE_DUPLICATE: 'Código de ciclo duplicado',
  ALLOCATION_CYCLE_INACTIVE: 'Ciclo de reparto inactivo',
  ALLOCATION_NO_BASE: 'Los receptores no tienen base de reparto',
  ALLOCATION_NOTHING_TO_ALLOCATE: 'Los emisores no tienen saldo que repartir',
  ALLOCATION_ALREADY_POSTED: 'El ciclo ya está ejecutado en ese periodo',
  ALLOCATION_PERIOD_CLOSED: 'Periodo contable cerrado',
  ALLOCATION_NOT_LATEST: 'Solo se revierte la última ejecución vigente',
  ALLOCATION_RUN_NOT_FOUND: 'Ejecución de reparto no encontrada',
  ALLOCATION_RUN_REVERSED: 'La ejecución ya está revertida',
  ALLOCATION_SEGMENT_INVALID: 'Segmentos del ciclo de reparto no válidos',
  COST_CENTER_INVOICE_KIND_INVALID:
    'El centro de coste solo se imputa en compras o gastos',
  INVOICE_LINE_NOT_FOUND: 'Línea de factura no encontrada',
  COST_CENTER_BUDGET_DUPLICATE: 'Ya hay presupuesto para ese centro y mes',
  COST_CENTER_BUDGET_NOT_FOUND: 'Presupuesto del centro no encontrado',
  COST_CENTER_SPLIT_INVALID: 'Reparto multi-centro de la línea no válido',
  COST_CENTER_SPLIT_UNBALANCED:
    'El reparto multi-centro no cuadra con la base de la línea',
  COST_CENTER_CLASS_BUDGET_DUPLICATE:
    'Ya hay presupuesto para ese centro, clase y mes',
  COST_CENTER_CLASS_BUDGET_NOT_FOUND:
    'Presupuesto por clase de coste no encontrado',
  ALLOCATION_RECIPROCAL_NOT_CONVERGED:
    'El ciclo de reparto recíproco no converge',
  FORECAST_SCENARIO_NOT_FOUND: 'Escenario no encontrado',
  FORECAST_CODE_DUPLICATE: 'Código de escenario duplicado',
  FORECAST_SCENARIO_INACTIVE: 'Escenario inactivo',
  FORECAST_SNAPSHOT_NOT_FOUND: 'Foto de previsión no encontrada',
  CLOSE_BLOCKED: 'El cierre tiene tareas obligatorias pendientes',
  CLOSE_TASK_UNKNOWN: 'Tarea de cierre desconocida',
  CLOSE_TASK_NOT_SIGNABLE: 'La tarea no admite excepción firmada',
  CLOSE_TASK_FORBIDDEN: 'Firma reservada a admin y gerente',
  CLOSE_PERIOD_CLOSED: 'El periodo ya está cerrado',
  CLOSE_PERIOD_INVALID: 'Periodo de cierre no válido',
  CLOSE_BLOCKED_CONCURRENT:
    'Un cambio concurrente ha bloqueado el cierre: revisa el checklist',
  CLOSE_TECHNICAL_FORBIDDEN:
    'Cierre técnico deshabilitado: cierra desde el Close Cockpit',
  CLOSE_BYPASS_FORBIDDEN: 'Solo un admin puede forzar el cierre técnico',
  CLOSE_BYPASS_REASON_REQUIRED: 'Forzar el cierre técnico exige un motivo',
  MATERIAL_REQUEST_OVER_SERVED: 'Se sirve más de lo solicitado',
  WIP_ALREADY_POSTED: 'Obra en curso ya contabilizada en el periodo',
  WIP_PERIOD_OUT_OF_ORDER: 'Periodo anterior al último cierre de obra en curso',
  WIP_NOT_LATEST: 'Solo se anula el último cierre de obra en curso',
  LOSS_PROVISION_ALREADY_POSTED:
    'Provisión por pérdidas ya contabilizada en el periodo',
  LOSS_PROVISION_PERIOD_OUT_OF_ORDER:
    'Periodo anterior al último cierre de la provisión por pérdidas',
  LOSS_PROVISION_NOT_LATEST: 'Solo se anula el último cierre de la provisión',
  BANK_GUARANTEE_NOT_FOUND: 'Aval no encontrado',
  BANK_GUARANTEE_REFERENCE_DUPLICATE: 'Referencia de aval duplicada',
  BANK_GUARANTEE_NOT_ACTIVE: 'El aval no está vivo',
  BANK_GUARANTEE_AMOUNT_INVALID: 'Importe del aval no válido',
  BANK_GUARANTEE_AMOUNT_EXCEEDS_BALANCE:
    'Importe superior al saldo vivo del aval',
  BANK_GUARANTEE_DATE_INVALID: 'Fecha no válida para el aval',
  BANK_GUARANTEE_NOT_EXPIRED: 'El aval aún no ha vencido',
  BANK_GUARANTEE_EXTENSION_INVALID: 'Prórroga de aval no válida',
  BANK_GUARANTEE_COMMISSION_NOT_APPLICABLE: 'El aval no devenga comisión',
  BANK_GUARANTEE_HAS_MOVEMENTS:
    'El aval tiene movimientos y no se puede anular',
  BANK_GUARANTEE_LINK_INVALID: 'Vínculo del aval no válido',
  BANK_GUARANTEE_LIMIT_EXCEEDED: 'Límite de la línea de avales superado',
  BANK_GUARANTEE_LINE_DUPLICATE: 'Ya hay una línea de avales para esa entidad',
  BANK_GUARANTEE_LINE_NOT_FOUND: 'Línea de avales no encontrada',
  BANK_GUARANTEE_FINANCING_NOT_APPLICABLE:
    'Solo la ejecución de un aval emitido se financia',
  FISCAL_YEAR_CLOSED: 'Ejercicio contable cerrado',
  FISCAL_YEAR_ALREADY_CLOSED: 'El ejercicio ya está cerrado',
  FISCAL_YEAR_NOT_ENDED: 'El ejercicio aún no ha terminado',
  FISCAL_YEAR_PREVIOUS_OPEN: 'El ejercicio anterior está sin cerrar',
  FISCAL_YEAR_NOT_CLOSED: 'El ejercicio no está cerrado',
  FISCAL_YEAR_NOT_LATEST: 'Solo se revierte el último ejercicio cerrado',
  FISCAL_YEAR_UNBALANCED: 'El libro del ejercicio no cuadra',
  FISCAL_YEAR_RESULT_APPLIED:
    'El resultado del ejercicio está aplicado: anula antes la aplicación',
  RESULT_ALREADY_APPLIED: 'El resultado del ejercicio ya está aplicado',
  RESULT_APPLICATION_NOT_FOUND: 'Aplicación del resultado no encontrada',
  RESULT_APPLICATION_DATE_INVALID:
    'Fecha de aplicación del resultado no válida',
  RESULT_APPLICATION_ZERO: 'El resultado del ejercicio es cero',
  RESULT_APPLICATION_INVALID_ACCOUNT: 'Destino del resultado no válido',
  RESULT_APPLICATION_UNBALANCED: 'El reparto no cuadra con el resultado',
  RESULT_APPLICATION_LEGAL_RESERVE: 'Reserva legal insuficiente',
  RESULT_APPLICATION_COMPENSATION_EXCEEDS:
    'La compensación supera las pérdidas pendientes',
  RESULT_APPLICATION_DIVIDEND_BLOCKED:
    'Dividendos con pérdidas anteriores sin compensar',
  RESULT_APPLICATION_DEADLINE_EXCEEDED:
    'Aplicación del resultado fuera del plazo de seis meses',
  RESULT_APPLICATION_EQUITY_BELOW_CAPITAL:
    'El dividendo dejaría el patrimonio neto por debajo del capital',
  BANK_GUARANTEE_ACCRUAL_PERIOD_OPEN: 'El mes del devengo aún no ha terminado',
  BANK_GUARANTEE_REFERENCE_DATE_INVALID: 'Fecha de referencia futura',
  BANK_GUARANTEE_RATE_DATE_INVALID: 'Fecha de efecto de la tasa no válida',
  CLOSE_RECONCILIATION_DATE_INVALID: 'Fecha de corte de la conciliación futura',
  AR_AP_DATE_INVALID: 'Fecha de corte o de la operación futura',
  AR_AP_ITEM_NOT_OPEN: 'La partida no está abierta',
  AR_AP_ITEM_NOT_FOUND: 'Partida no encontrada',
  AR_AP_CONTACT_MISMATCH: 'La partida es de otro tercero',
  AR_AP_ALLOCATION_INVALID: 'Imputación no válida',
  AR_AP_ALLOCATION_EXCEEDS_ITEM:
    'La imputación supera el pendiente de la partida',
  AR_AP_ALLOCATION_EXCEEDS_AVAILABLE:
    'La imputación supera el importe disponible',
  AR_AP_NETTING_UNBALANCED: 'La compensación no cuadra entre cobros y pagos',
  AR_AP_ADVANCE_NOT_FOUND: 'Anticipo no encontrado',
  AR_AP_ADVANCE_APPLIED: 'El anticipo ya se ha aplicado',
  AR_AP_ALREADY_CANCELLED: 'El documento ya está anulado',
  AR_AP_NETTING_NOT_FOUND: 'Compensación no encontrada',
  AR_AP_CLEARING_SETTLEMENT_LOCKED:
    'La liquidación es de una compensación o un anticipo: se anula desde su documento',
  CHECK_BOOK_NOT_FOUND: 'Talonario no encontrado',
  CHECK_BOOK_INACTIVE: 'El talonario está anulado',
  CHECK_BOOK_EXHAUSTED: 'El talonario está agotado',
  CHECK_BOOK_RANGE_INVALID: 'Rango del talonario no válido',
  CHECK_BOOK_OVERLAP: 'El rango se solapa con otro talonario de la cuenta',
  CHECK_NOT_FOUND: 'Talón no encontrado',
  CHECK_NUMBER_DUPLICATE: 'El número de talón ya existe',
  CHECK_INVALID_TRANSITION: 'Transición de talón no permitida',
  CHECK_DATE_INVALID: 'Fecha del talón no válida',
  CHECK_AMOUNT_INVALID: 'Importe del talón no válido',
  CHECK_DIRECTION_MISMATCH:
    'El vencimiento no corresponde a la dirección del talón',
  CHECK_SETTLEMENT_LOCKED:
    'La liquidación es de un talón: se anula desde el talón',
  CHECK_REASON_REQUIRED: 'Anular, detener o devolver un talón exige motivo',
  CHECK_ALLOCATION_MISMATCH:
    'El reparto del talón entre vencimientos no cuadra con su importe',
  CHECK_DUE_DUPLICATE: 'Un vencimiento se repite en el talón',
  CHECK_DUE_EXCEEDS_OUTSTANDING:
    'El importe aplicado supera el pendiente del vencimiento',
  CHECK_DUE_MIXED_CONTACT:
    'Un talón solo liquida vencimientos de un mismo tercero',
  CHECK_PRINT_INVALID:
    'Talón no imprimible (solo talones emitidos vivos de una misma cuenta)',
  SEPA_REMITTANCE_NOT_FOUND: 'Remesa no encontrada',
  SEPA_INVALID_TRANSITION: 'Transición de remesa no permitida',
  SEPA_DUE_INVALID: 'El vencimiento no se puede remesar',
  SEPA_DUE_IN_REMITTANCE: 'El vencimiento ya está en otra remesa viva',
  SEPA_DATA_INVALID: 'Faltan datos SEPA obligatorios',
  SEPA_CREDITOR_ID_INVALID: 'Identificador de acreedor SEPA no válido',
  SEPA_DATE_INVALID: 'Fecha de la remesa no válida',
  SEPA_ITEM_NOT_FOUND: 'Partida de remesa no encontrada',
  SEPA_ITEM_NOT_RETURNABLE: 'La partida no se puede devolver',
  SEPA_SETTLEMENT_LOCKED:
    'La liquidación es de una remesa: se devuelve desde la remesa',
  BANK_RECON_TARGET_INVALID: 'El documento no puede conciliar el movimiento',
  BANK_RECON_TARGET_TAKEN:
    'El documento ya está conciliado con otro movimiento',
  BANK_DIFFERENCE_MISMATCH: 'El movimiento no cuadra con el documento',
  BANK_FEE_INVALID: 'Comisión bancaria no válida',
  BANK_MOVEMENT_NOT_RECONCILED: 'El movimiento no está conciliado',
  LIQ_HORIZON_INVALID: 'Horizontes de previsión no válidos',
  BANK_XML_INVALID: 'Fichero XML no válido',
  BANK_STATEMENT_INVALID: 'Extracto camt.053 no válido',
  BANK_STATEMENT_CURRENCY_UNSUPPORTED: 'Solo se importan extractos en euros',
  BANK_STATEMENT_BALANCE_MISMATCH:
    'El extracto no cuadra: apertura + movimientos ≠ cierre',
  BANK_STATEMENT_ACCOUNT_MISMATCH:
    'El extracto es de otra cuenta (IBAN distinto)',
  SEPA_STATUS_REPORT_INVALID: 'Informe de estado pain.002 no válido',
  SEPA_STATUS_REPORT_MISMATCH: 'El informe pain.002 es de otra remesa',
  SEPA_STATUS_REPORT_UNKNOWN_ITEM:
    'El informe pain.002 trae partidas que no son de la remesa',
  SEPA_STATUS_REPORT_NOT_APPLICABLE:
    'Solo se procesa el estado de una remesa remitida',
  CREDIT_LINE_NOT_FOUND: 'Póliza de crédito no encontrada',
  CREDIT_LINE_DUPLICATE: 'Ya hay una póliza con esa referencia',
  CREDIT_LINE_INVALID: 'Datos de la póliza de crédito no válidos',
  CREDIT_LINE_DRAWN: 'La póliza tiene saldo dispuesto: no se cancela',
  CREDIT_LINE_CANCELLED: 'La póliza está cancelada',
  EAM_EQUIPMENT_NOT_FOUND: 'Equipo no encontrado',
  EAM_EQUIPMENT_RETIRED: 'El equipo está dado de baja',
  EAM_CODE_DUPLICATE: 'El código de equipo ya existe',
  EAM_HIERARCHY_CYCLE: 'La jerarquía de equipos formaría un ciclo',
  EAM_HIERARCHY_TOO_DEEP: 'La jerarquía de equipos es demasiado profunda',
  EAM_COUNTER_INVALID: 'Lectura de contador no válida',
  EAM_COUNTER_BACKWARDS: 'El contador no puede retroceder',
  EAM_COUNTER_DATE_INVALID: 'Fecha de lectura no válida',
  EAM_COUNTER_IMPLAUSIBLE: 'Avance del contador imposible',
  EAM_COUNTER_REASON_REQUIRED: 'La corrección del contador exige motivo',
  EAM_ASSIGNMENT_DATES: 'Fechas de asignación no válidas',
  EAM_ASSIGNMENT_OVERLAP:
    'El equipo ya está asignado a otra obra en esas fechas',
  EAM_ASSIGNMENT_NOT_FOUND: 'Asignación no encontrada',
  EAM_PLAN_NOT_FOUND: 'Plan de mantenimiento no encontrado',
  EAM_PLAN_INTERVAL_REQUIRED: 'El plan necesita un intervalo positivo',
  EAM_WO_NOT_FOUND: 'Orden de trabajo no encontrada',
  EAM_WO_INVALID_TRANSITION: 'Transición de orden de trabajo no permitida',
  EAM_WO_DATES_INVALID: 'Fechas de la orden de trabajo no válidas',
  EAM_WO_DOWNTIME_INVALID: 'Horas de parada no válidas',
  EAM_WO_COST_INVALID: 'Costes de la orden no válidos',
  EAM_WO_REASON_REQUIRED: 'Cancelar una orden exige motivo',
  EAM_WO_PLAN_OPEN: 'El plan ya tiene una orden abierta',
  EAM_RANGE_INVALID: 'Periodo de explotación no válido',
  EAM_WO_NOT_CONSUMABLE:
    'Solo se consumen repuestos en una orden abierta, planificada o en curso',
  EAM_WO_HAS_PARTS:
    'La orden tiene repuestos consumidos del almacén: no se cancela',
  EAM_RATE_INVALID: 'Tarifa interna o margen no válidos',
  EAM_TELEMETRY_INVALID: 'Lote de telemetría no válido',
  APPROVAL_LEVELS_INVALID: 'Cadena de niveles de aprobación no válida',
  APPROVAL_NOT_ASSIGNEE: 'El paso está asignado a otro aprobador',
  APPROVAL_STEP_NOT_ACTIVE: 'El paso no está activo',
  APPROVAL_DELEGATION_INVALID: 'Delegación no válida',
  APPROVAL_DELEGATION_OVERLAP: 'La delegación se solapa con otra vigente',
  APPROVAL_DELEGATION_NOT_FOUND: 'Delegación no encontrada',
  APPROVAL_USER_INVALID: 'El usuario no puede aprobar',
  SOD_CONFLICT: 'Conflicto de segregación de funciones',
  SOD_JUSTIFICATION_REQUIRED:
    'La excepción de segregación de funciones exige justificación',
  SOD_POLICY_LOCKED: 'Esta regla de segregación no se puede relajar',
  NOTIFICATION_NOT_FOUND: 'Notificación no encontrada',
  PS_RETENTION_NOT_OPEN: 'La retención no está pendiente',
  PS_RETENTION_ALREADY_RELEASABLE: 'La retención ya es liberable',
  PS_RETENTION_NOT_FOUND: 'Retención no encontrada',
  PS_RETENTION_MIXED: 'Las retenciones son de distinto tercero, obra o lado',
  PS_RETENTION_ALREADY_RELEASED: 'La retención ya está liberada',
  PS_GUARANTEE_INVALID: 'El aval no puede sustituir esta retención',
  PS_GUARANTEE_INSUFFICIENT: 'El aval no cubre la retención a sustituir',
  PS_GUARANTEE_SUBSTITUTING:
    'El aval sustituye retenciones y no puede reducirse',
  PS_RELEASE_NOT_FOUND: 'Liberación de retenciones no encontrada',
  PS_RELEASE_SETTLED: 'La retención liberada ya se ha cobrado o pagado',
  PS_RELEASE_ALREADY_CANCELLED: 'La liberación ya está anulada',
  PS_PROPOSAL_NOT_FOUND: 'Propuesta de liberación no encontrada',
  PS_PROPOSAL_NOT_PENDING: 'La propuesta de liberación ya no está pendiente',
  PS_PROPOSAL_STALE:
    'El importe de la liberación ha cambiado desde que se aprobó la propuesta',
  PS_RELEASE_APPROVAL_REQUIRED:
    'La liberación alcanza un umbral de aprobación: crea una propuesta',
  PS_RELEASE_AMOUNT_INVALID: 'Importe de liberación no válido',
  PS_RELEASE_EXCEEDS_PENDING:
    'El importe a liberar supera el pendiente de la retención',
  PS_CHANGE_INVALID: 'Modificado de contrato no válido',
  PS_CHANGE_BELOW_CERTIFIED:
    'El contrato quedaría por debajo de lo certificado',
  P2P_LINES_REQUIRED: 'El documento de compra necesita al menos una línea',
  P2P_LINE_INVALID: 'Línea de compra no válida',
  P2P_LINE_NOT_FOUND: 'Línea de compra no encontrada',
  P2P_REQUISITION_NOT_FOUND: 'Solicitud de compra no encontrada',
  P2P_REQUISITION_NOT_APPROVED: 'La solicitud de compra no está aprobada',
  P2P_SOD_SELF_APPROVAL: 'Quien solicita la compra no puede aprobarla',
  P2P_RFQ_NOT_FOUND: 'Petición de ofertas no encontrada',
  P2P_RFQ_NOT_OPEN: 'La petición de ofertas no está abierta',
  P2P_RFQ_SUPPLIER_NOT_INVITED: 'El proveedor no está invitado a la petición',
  P2P_RFQ_QUOTE_MISSING:
    'Falta la oferta del proveedor para alguna línea adjudicada',
  P2P_RFQ_QUOTE_EXPIRED: 'La oferta del proveedor ha caducado',
  P2P_ORDER_NOT_FOUND: 'Pedido de compra no encontrado',
  P2P_ORDER_NOT_RECEIVABLE: 'El pedido no admite recepciones',
  P2P_ORDER_WITHOUT_LINES: 'El pedido no tiene líneas',
  P2P_RECEIPT_INVALID: 'Recepción no válida',
  P2P_RECEIPT_EXCEEDS_ORDER: 'La recepción supera lo pedido',
  P2P_MATCH_NOT_RECEIVED: 'Línea facturada sin recepción',
  P2P_MATCH_QUANTITY_VARIANCE: 'Cantidad facturada fuera de tolerancia',
  P2P_MATCH_PRICE_VARIANCE: 'Precio facturado fuera de tolerancia',
  P2P_MATCH_BLOCKED:
    'La factura no cuadra con el pedido y la recepción: bloqueada para pago',
  P2P_MATCH_MIXED: 'La factura mezcla albaranes y líneas de pedido',
  P2P_MATCH_OTHER_SUPPLIER: 'La línea de pedido es de otro proveedor',
  P2P_LINE_AMOUNT_MISMATCH: 'La base de la línea no es cantidad × precio',
  P2P_LINE_REQUIRES_SERVICE_ENTRY:
    'La línea exige hoja de entrada de servicios, no recepción',
  P2P_LINE_NOT_SERVICE_ENTRY:
    'La línea no se conforma con hoja de entrada de servicios',
  P2P_SES_NOT_FOUND: 'Hoja de entrada de servicios no encontrada',
  P2P_SES_INVALID: 'Hoja de entrada de servicios no válida',
  P2P_SES_EXCEEDS_ORDER: 'La hoja de servicios supera lo pedido',
  P2P_SES_NOT_PENDING: 'La hoja de servicios no está pendiente',
  P2P_SES_SOD_SELF_ACCEPTANCE:
    'Quien registra la hoja de servicios no puede aceptarla',
  P2P_RECEIPT_NOT_FOUND: 'Recepción no encontrada',
  P2P_RECEIPT_ALREADY_CANCELLED: 'La recepción ya está anulada',
  P2P_RECEIPT_INVOICED:
    'La recepción ya está facturada: exige abono o regularización',
  P2P_RECEIPT_STOCK_CONSUMED:
    'El material recibido ya se ha movido: no se puede revertir la entrada',
  BATCH_SERIAL_REQUIRED: 'El artículo exige lote o número de serie',
  BATCH_SERIAL_NOT_TRACKED: 'El artículo no se gestiona por lote ni serie',
  BATCH_SERIAL_QUANTITY_MISMATCH:
    'Las cantidades por lote no suman la del movimiento',
  BATCH_SERIAL_INVALID: 'Lote o número de serie no válido',
  BATCH_SERIAL_DUPLICATE: 'El número de serie ya está en stock',
  BATCH_SERIAL_INSUFFICIENT: 'No hay cantidad suficiente del lote o serie',
  BATCH_SERIAL_NOT_FOUND: 'Lote o número de serie no encontrado',
  BATCH_SERIAL_RETURN_EXCEEDS:
    'Se devuelve más de lo consumido del lote o serie',
  BATCH_SERIAL_TRACKING_LOCKED:
    'No se cambia el seguimiento de un artículo con existencias',
  RESULT_APPLICATION_RESERVES_INSUFFICIENT:
    'Reservas insuficientes para compensar la pérdida',
  BANK_GUARANTEE_ACCRUAL_ALREADY_POSTED:
    'Devengo del aval ya contabilizado en el periodo',
  BANK_GUARANTEE_ACCRUAL_NOT_FOUND: 'Devengo del aval no encontrado',
  BANK_GUARANTEE_ACCRUAL_SETTLED:
    'El devengo ya está liquidado por el banco y no se puede anular',
  BANK_GUARANTEE_ACCRUAL_NOT_APPLICABLE:
    'El aval no devenga comisión en el periodo',
  EAC_BELOW_ACTUAL_COST: 'Estimación al cierre inferior al coste real',
  EAC_DATE_OUT_OF_ORDER: 'Fecha anterior a la estimación vigente',
  WAREHOUSE_INACTIVE: 'Almacén inactivo',
  STOCK_ARTICLE_INACTIVE: 'Artículo inactivo',
  DELIVERY_NOTE_ALREADY_STOCKED: 'Albarán ya recepcionado en stock',
  FISCAL_PERIOD_CLOSED: 'Período contable cerrado',
  PRL_DOCUMENTACION_NO_CONFORME: 'Documentación PRL del trabajador no conforme',
  CAE_HABILITACION_NO_CONFORME:
    'Habilitación CAE de la subcontrata no conforme',
  TRABAJADOR_NO_ASIGNADO_OBRA: 'Trabajador no asignado a la obra',
  PARTE_TRABAJADOR_REQUERIDO: 'El parte exige ficha de trabajador',
  PARTE_HORAS_DIA_EXCEDIDAS: 'Horas del día excedidas',
  PARTE_PERSONAL_APROBADO: 'Parte de personal ya aprobado',
  PARTE_PERSONAL_YA_APROBADO: 'Parte de personal ya aprobado',
  PARTE_MAQUINARIA_APROBADO: 'Parte de maquinaria ya aprobado',
  PARTE_MAQUINARIA_YA_APROBADO: 'Parte de maquinaria ya aprobado',
  PROJECT_REQUIRED: 'Obra obligatoria',
  CONTRATO_OBRA_CONTACTO_AJENO: 'El contacto no pertenece a la empresa',
  CONTRATO_OBRA_DOCUMENTO_AJENO: 'El documento no pertenece a la empresa',
  ASIGNACION_OBRA_DUPLICADA: 'Trabajador ya asignado a la obra',
  ASIGNACION_OBRA_FINALIZADA: 'Asignación a obra ya finalizada',
  CAE_HABILITACION_DUPLICADA: 'Subcontrata ya habilitada en la obra',
  TRABAJADOR_SUBCONTRATA_REQUERIDA: 'Trabajador subcontratado sin subcontrata',
  PRL_CAE_FECHAS_INVALIDAS: 'Fechas PRL/CAE no válidas',
  PARTE_MAQUINARIA_TARIFA_REQUERIDA: 'Tarifa horaria del parte requerida',
  PARTE_MAQUINARIA_PROPIEDAD_INCOHERENTE:
    'Propiedad del parte distinta de la del equipo',
  PARTE_MAQUINARIA_EQUIPO_BAJA: 'Equipo dado de baja',
  PARTE_MAQUINARIA_EQUIPO_EN_OTRA_OBRA: 'Equipo asignado a otra obra ese día',
  CERT_SUBCONTRATA_PRL_CAE_NO_CONFORME:
    'Subcontrata no conforme PRL/CAE para certificar',
  PRL_CAE_ALERTA_YA_REVISADA: 'Alerta PRL/CAE ya revisada',
  PRL_CAE_ALERTA_NO_ENCONTRADA: 'Alerta PRL/CAE no encontrada',
  PRL_CAE_CONFIG_INVALIDA: 'Configuración PRL/CAE no válida',
  EFACTURA_NO_VALIDA: 'La factura no supera la validación de e-factura',
  EFACTURA_NO_ENCONTRADA: 'E-factura no encontrada',
  EFACTURA_TRANSICION_INVALIDA: 'Cambio de estado de e-factura no permitido',
  REGISTRO_FISCAL_NO_ENCONTRADO: 'Registro fiscal no encontrado',
  REGISTRO_FISCAL_DUPLICADO: 'La factura ya tiene un registro fiscal vivo',
  REGISTRO_FISCAL_TRANSICION_INVALIDA:
    'Cambio de estado del registro fiscal no permitido',
  REGISTRO_FISCAL_FACTURA_NO_EMITIDA:
    'Solo se registran facturas aprobadas, pagadas o rectificadas',
  REGISTRO_FISCAL_SISTEMA_INVALIDO:
    'Sistema fiscal no aplicable a este tipo de factura',
  REGISTRO_FISCAL_NIF_REQUERIDO: 'Falta el NIF obligatorio del registro',
  REGISTRO_FISCAL_RECTIFICATIVA_SIN_MOTIVO:
    'La rectificativa no tiene motivo R1-R4',
  REGISTRO_FISCAL_CADENA_ROTA: 'La cadena de huellas está rota',
  LIQ_AUTO_REGLA_NO_ENCONTRADA: 'Regla de liquidación automática no encontrada',
  LIQ_AUTO_REGLA_INACTIVA: 'Regla de liquidación automática inactiva',
  LIQ_AUTO_REGLA_DUPLICADA: 'Ya existe una regla con ese nombre',
  LIQ_AUTO_YA_EJECUTADA: 'La regla ya se ejecutó en esa fecha',
  LIQ_AUTO_FECHA_FUTURA: 'No se cobra ni se paga con fecha futura',
  LIQ_AUTO_EJECUCION_NO_ENCONTRADA: 'Ejecución de liquidación no encontrada',
  LIQ_AUTO_CUENTA_INVALIDA: 'Cuenta bancaria no válida para la regla',
  EVM_PERIODO_INVALIDO: 'Periodo de corte EVM no válido',
  WHAT_IF_ESCENARIO_NO_ENCONTRADO: 'Escenario what-if no encontrado',
  WHAT_IF_ESCENARIO_DUPLICADO: 'Ya existe un escenario con ese nombre',
  WHAT_IF_OBRA_NO_ACCESIBLE: 'Obra no accesible para el escenario',
  WHAT_IF_SIN_CALCULAR: 'El escenario aún no se ha calculado',
  PS_RELEASE_INVOICE_RECTIFIED:
    'La factura de la retención liberada ya está rectificada',
  BAD_REQUEST: 'Petición incorrecta',
  UNAUTHORIZED: 'No autenticado',
  FORBIDDEN: 'Acceso denegado',
  NOT_FOUND: 'No encontrado',
  CONFLICT: 'Conflicto',
  PAYLOAD_TOO_LARGE: 'Contenido demasiado grande',
  UNPROCESSABLE_ENTITY: 'Entidad no procesable',
  TOO_MANY_REQUESTS: 'Demasiadas peticiones',
  SERVICE_UNAVAILABLE: 'Servicio no disponible',
};

export interface ErrorCampo {
  field: string;
  message: string;
}

/** Cuerpo `application/problem+json` (RFC 7807) + miembros de compatibilidad. */
export interface ProblemDetails {
  type: string;
  title: string;
  status: number;
  detail: string;
  instance: string;
  errorCode: string;
  correlationId: string | null;
  timestamp: string;
  errors: ErrorCampo[];
  /** Compatibilidad (obsoletos): = detail, errorCode, status. */
  message: string;
  code: string;
  statusCode: number;
  [extra: string]: unknown;
}
