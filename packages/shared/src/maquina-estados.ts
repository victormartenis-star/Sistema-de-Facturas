/**
 * Máquinas de estado de los documentos: tablas de transición puras.
 *
 * Cada documento declara su tabla y sus predicados en su fichero
 * (`budgets.ts`, `delivery-notes.ts`, `invoices.ts`, `certifications.ts`).
 * Las reglas son aritmética de estados, sin base de datos ni reloj, para
 * poder comprobarlas con tests exhaustivos (matriz estado × estado).
 */

import type { BudgetStatus } from './budgets';
import {
  ACUERDO_MARCO_TRANSITIONS,
  EXCEPCION_COMPRA_TRANSITIONS,
  type EstadoAcuerdoMarco,
  type EstadoExcepcionCompra,
} from './fase66';
import {
  FORMULA_REVISION_TRANSITIONS,
  RECLAMACION_DEMORA_TRANSITIONS,
  REVISION_PRECIOS_TRANSITIONS,
  type EstadoFormulaRevision,
  type EstadoReclamacionDemora,
  type EstadoRevisionPrecios,
} from './fase67';
import {
  OFERTA_TRANSITIONS,
  OPORTUNIDAD_TRANSITIONS,
  type EstadoOferta,
  type EtapaOportunidad,
  LICITACION_TRANSITIONS,
  type EstadoLicitacion,
} from './fase68';
import { BUDGET_TRANSITIONS } from './budgets';
import type { CertStatus } from './certifications';
import { CERT_TRANSITIONS } from './certifications';
import type { CertSubcontrataStatus } from './certificaciones-subcontrata';
import { CERT_SUBCONTRATA_TRANSITIONS } from './certificaciones-subcontrata';
import type { DeliveryNoteStatus } from './delivery-notes';
import { DELIVERY_NOTE_TRANSITIONS } from './delivery-notes';
import type { InvoiceStatus } from './invoices';
import { INVOICE_TRANSITIONS } from './invoices';
import type { PurchaseOrderStatus } from './purchase-orders';
import { PURCHASE_ORDER_TRANSITIONS } from './purchase-orders';
import type { EstadoSolicitudAprobacion } from './calculo';
import { APPROVAL_REQUEST_TRANSITIONS } from './aprobaciones';
import type { EstadoPropuestaLiberacion } from './grc-operaciones';
import { PROPUESTA_LIBERACION_TRANSITIONS } from './grc-operaciones';
import type { EstadoAjusteConsolidacion } from './consolidacion';
import {
  DETERIORO_FONDO_COMERCIO_TRANSITIONS,
  ELIMINACION_INTRAGRUPO_TRANSITIONS,
  type EstadoDeterioroFondoComercio,
  type EstadoEliminacionIntragrupo,
} from './group-reporting-avanzado';
import type { EstadoSolicitudMaterial } from './calculo';
import { SOLICITUD_MATERIAL_TRANSITIONS } from './solicitudes-material';
import type { EstadoWip } from './calculo';
import { WIP_TRANSITIONS } from './wip';
import type { EstadoAval } from './calculo';
import {
  DOCUMENTO_CARTERA_TRANSITIONS,
  type EstadoDocumentoCartera,
} from './cartera';
import {
  HOJA_SERVICIO_TRANSITIONS,
  PETICION_OFERTA_TRANSITIONS,
  RECEPCION_TRANSITIONS,
  SOLICITUD_COMPRA_TRANSITIONS,
  type EstadoHojaServicio,
  type EstadoPeticionOferta,
  type EstadoRecepcion,
  type EstadoSolicitudCompra,
} from './compras';
import {
  TALONARIO_TRANSITIONS,
  TALON_TRANSITIONS,
  type EstadoTalon,
  type EstadoTalonario,
} from './talones';
import { AVAL_TRANSITIONS } from './avales';
import {
  AJUSTE_FISCAL_TRANSITIONS,
  MODELO_SOCIEDADES_TRANSITIONS,
  SALDO_FISCAL_TRANSITIONS,
  type EstadoAjusteFiscal,
  type EstadoModeloSociedades,
  type EstadoSaldoFiscal,
} from './fase57';
import {
  EVALUACION_UMBRAL_TRANSITIONS,
  OBLIGACION_TRANSITIONS,
  type EstadoEvaluacion,
  type EstadoObligacion,
} from './fase63';
import {
  AJUSTE_AUDITORIA_TRANSITIONS,
  CONFIRMACION_TRANSITIONS,
  CUENTA_ANUAL_TRANSITIONS,
  SOLICITUD_AUDITORIA_TRANSITIONS,
  type EstadoAjusteAuditoria,
  type EstadoConfirmacion,
  type EstadoCuentaAnual,
  type EstadoSolicitudAuditoria,
} from './fase64';
import {
  CONTRATO_SOCIO_TRANSITIONS,
  EXPEDIENTE_VALOR_TRANSITIONS,
  INTERES_VINCULADO_TRANSITIONS,
  OPERACION_VINCULADA_TRANSITIONS,
  type EstadoContratoSocio,
  type EstadoExpedienteValor,
  type EstadoInteresVinculado,
  type EstadoOperacionVinculada,
} from './fase60';
import {
  CIERRE_OBRA_TRANSITIONS,
  OBRA_TRANSITIONS,
  RIESGO_OBRA_TRANSITIONS,
  type EstadoCierreObra,
  type EstadoRiesgoObra,
} from './fase65';
import type { ProjectStatus } from './projects';
import {
  EJECUCION_REPARTO_TRANSITIONS,
  type EstadoEjecucionReparto,
} from './control-analitico';
import { ORDEN_TRABAJO_TRANSITIONS, type EstadoOrdenTrabajo } from './eam';
import { LINEA_BASE_TRANSICIONES, type EstadoLineaBase } from './planificacion';
import { APPROVAL_STEP_TRANSITIONS, type EstadoPasoAprobacion } from './grc';
import {
  PARTIDA_REMESA_TRANSITIONS,
  REMESA_TRANSITIONS,
  type EstadoPartidaRemesa,
  type EstadoRemesa,
} from './banca';
import type { EstadoCierreEjercicio } from './cierre-ejercicio';
import { CIERRE_EJERCICIO_TRANSITIONS } from './cierre-ejercicio';
import type { EstadoAplicacionResultado } from './aplicacion-resultado';
import { APLICACION_RESULTADO_TRANSITIONS } from './aplicacion-resultado';
import { AJUSTE_CONSOLIDACION_TRANSITIONS } from './consolidacion';
import type { EstadoActivo } from './activos';
import { ACTIVO_TRANSITIONS } from './activos';
import type { EstadoAsiento } from './contabilidad';
import { ASIENTO_TRANSITIONS } from './contabilidad';
import {
  COLOCACION_TRANSITIONS,
  COVENANT_TRANSITIONS,
  POSICION_TRANSITIONS,
  type EstadoColocacion,
  type EstadoCovenant,
  type EstadoPosicion,
} from './fase71';
import {
  BAJA_TRANSITIONS,
  RIESGO_TRANSITIONS,
  ACCION_RIESGO_TRANSITIONS,
  SINIESTRO_TRANSITIONS,
  type EstadoAccionRiesgo,
  type EstadoControl,
  type EstadoRequisitoSeguro,
  type EstadoRiesgo,
  type EstadoSiniestro,
  type EstadoVigencia72,
} from './fase72';
import {
  AJUSTE_TRANSITO_TRANSITIONS,
  type EstadoAjusteTransito,
} from './fase23';
import {
  ALERTA_DESVIACION_TRANSITIONS,
  MODIFICACION_PRESUPUESTO_TRANSITIONS,
  type EstadoAlertaDesviacion,
  type EstadoModificacionPresupuesto,
} from './control-presupuestario-obra';
import {
  BLOQUEO_CUMPLIMIENTO_TRANSITIONS,
  type EstadoBloqueoCumplimiento,
} from './cumplimiento-pagos';
import {
  FACTURA_B2B_TRANSITIONS,
  type EstadoFacturaB2b,
} from './facturacion-b2b';
import {
  BLOQUEO_PAGO_TRANSITIONS,
  type EstadoBloqueoPago,
} from './propuestas-pago';
import { PLAN_COSTE_TRANSITIONS, type EstadoPlanCoste } from './plan-costes';
import {
  LIBRO_OFICIAL_TRANSITIONS,
  type EstadoLibroOficial,
} from './libro-mayor';
import {
  ESTUDIO_LEASING_TRANSITIONS,
  LEASING_TRANSITIONS,
  type EstadoEstudioLeasing,
  type EstadoLeasing,
} from './fase42';
import {
  IMPORTACION_HISTORICA_TRANSITIONS,
  type EstadoImportacionHistorica,
} from './fase53';
import {
  OFERTA_PRONTO_PAGO_TRANSITIONS,
  type EstadoOfertaProntoPago,
} from './fase55';
import {
  POLIZA_SEGURO_TRANSITIONS,
  DEVENGO_MENSUAL_TRANSITIONS,
  AJUSTE_EBITDA_TRANSITIONS,
  type EstadoPolizaSeguro,
  type EstadoDevengoMensual,
  type EstadoAjusteEbitda,
} from './fase56';
import { NOMINA_TRANSITIONS, type EstadoNomina } from './fase58';
import { DETERIORO_TRANSITIONS, type EstadoDeterioro } from './fase59';
import {
  DECLARACION_TRANSITIONS,
  RETENCION_FISCAL_TRANSITIONS,
  type EstadoDeclaracion,
  type EstadoRetencionFiscal,
} from './fase62';
import { PLAN_FINANCIERO_TRANSITIONS, type EstadoPlan } from './fase69';
import { LIMITE_CREDITO_TRANSITIONS, type EstadoLimite } from './fase70';
import type { MilestoneStatus, SettlementStatus } from './treasury';
import { MILESTONE_TRANSITIONS, SETTLEMENT_TRANSITIONS } from './treasury';

/** Para cada estado, los estados a los que se puede pasar. */
export type Transiciones<S extends string> = Readonly<Record<S, readonly S[]>>;

export function puedeTransitar<S extends string>(
  t: Transiciones<S>,
  de: S,
  a: S,
): boolean {
  return t[de].includes(a);
}

/** `null` si la transición es válida; si no, mensaje listo para el 409. */
export function motivoTransicionInvalida<S extends string>(
  t: Transiciones<S>,
  de: S,
  a: S,
  etiquetas: Record<S, string>,
  documento: string,
): string | null {
  if (puedeTransitar(t, de, a)) return null;
  if (t[de].length === 0) {
    return `${documento} está en estado terminal «${etiquetas[de]}» y no admite cambios de estado`;
  }
  return `${documento} no puede pasar de «${etiquetas[de]}» a «${etiquetas[a]}»`;
}

/* ───────────── transición única, con error tipado ───────────── */

/** Entidades con máquina de estados y el tipo de su estado. */
export interface EstadoPorEntidad {
  invoice: InvoiceStatus;
  budget: BudgetStatus;
  certification: CertStatus;
  delivery_note: DeliveryNoteStatus;
  purchase_order: PurchaseOrderStatus;
  milestone: MilestoneStatus;
  cert_subcontrata: CertSubcontrataStatus;
  journal_entry: EstadoAsiento;
  /** Fase 71: posición bancaria, covenant y colocación de excedentes. */
  bank_facility: EstadoPosicion;
  covenant: EstadoCovenant;
  cash_investment: EstadoColocacion;
  /** Fase 72: riesgos, controles, seguros y continuidad. */
  risk: EstadoRiesgo;
  risk_action: EstadoAccionRiesgo;
  internal_control: EstadoControl;
  insurance_coverage: EstadoVigencia72;
  insurance_claim: EstadoSiniestro;
  project_insurance_requirement: EstadoRequisitoSeguro;
  business_dependency: EstadoVigencia72;
  settlement: SettlementStatus;
  fixed_asset: EstadoActivo;
  approval_request: EstadoSolicitudAprobacion;
  consolidation_adjustment: EstadoAjusteConsolidacion;
  material_request: EstadoSolicitudMaterial;
  work_in_progress: EstadoWip;
  /** Mismo ciclo que la obra en curso: contabilizado → anulado. */
  loss_provision: EstadoWip;
  bank_guarantee: EstadoAval;
  fiscal_year_closing: EstadoCierreEjercicio;
  result_application: EstadoAplicacionResultado;
  /** Mismo ciclo que la obra en curso: contabilizado → anulado. */
  bank_guarantee_accrual: EstadoWip;
  /** Ejecución de un ciclo de reparto CO: contabilizado → revertido. */
  allocation_run: EstadoEjecucionReparto;
  abc_run: 'simulado' | 'contabilizado' | 'revertido';
  linea_base_planificacion: EstadoLineaBase;
  /** Anticipos y compensaciones de la cartera: vigente → anulado. */
  third_party_advance: EstadoDocumentoCartera;
  third_party_netting: EstadoDocumentoCartera;
  /** Solicitud de compra (PR) y petición de ofertas (RFQ). */
  purchase_requisition: EstadoSolicitudCompra;
  purchase_rfq: EstadoPeticionOferta;
  /** Hoja de entrada de servicios y recepción (anulable) de un pedido. */
  service_entry_sheet: EstadoHojaServicio;
  goods_receipt: EstadoRecepcion;
  /** Talón o cheque bancario y su talonario. */
  check: EstadoTalon;
  checkbook: EstadoTalonario;
  /** Liberación de retenciones (aval o hito): vigente → anulado. */
  retention_release: EstadoDocumentoCartera;
  /** Remesa SEPA: borrador → generada → remitida → devuelta, o anulada. */
  sepa_remittance: EstadoRemesa;
  sepa_remittance_item: EstadoPartidaRemesa;
  /** Orden de trabajo de mantenimiento (EAM). */
  orden_trabajo: EstadoOrdenTrabajo;
  /** Paso (nivel) de una solicitud de aprobación multinivel. */
  approval_step: EstadoPasoAprobacion;
  /** Propuesta de liberación de retenciones (Fase 17): pendiente → ejecutada | anulada. */
  retention_release_proposal: EstadoPropuestaLiberacion;
  /** Eliminación intragrupo aplicada (Fase 18): aplicada → anulada. */
  intercompany_elimination: EstadoEliminacionIntragrupo;
  /** Deterioro del fondo de comercio de consolidación (Fase 18). */
  goodwill_impairment: EstadoDeterioroFondoComercio;
  /** Ajuste de partidas en tránsito intragrupo (Fase 23): aplicado → anulado. */
  intercompany_transit_adjustment: EstadoAjusteTransito;
  /** Movimiento contabilizado de una póliza de crédito (Fase 25): vigente → anulado. */
  credit_line_movement: EstadoDocumentoCartera;
  /** Factura B2B (Fase 37): borrador → emitida | anulada. */
  b2b_invoice: EstadoFacturaB2b;
  /** Bloqueo de pago a proveedor: activo → levantado. */
  supplier_payment_hold: EstadoBloqueoPago;
  /** Bloqueo automático de pagos por PRL/CAE: activo → resuelto. */
  compliance_payment_hold: EstadoBloqueoCumplimiento;
  /** Modificación de presupuesto de obra: borrador → aprobada | rechazada | anulada. */
  budget_modification: EstadoModificacionPresupuesto;
  /** Alerta de desviación presupuestaria de obra. */
  budget_deviation_alert: EstadoAlertaDesviacion;
  /** Plan de costes (Opción 4 · Fase 41): borrador → aprobado → sustituido. */
  cost_plan: EstadoPlanCoste;
  /** Libro oficial (Tramo 53.0): generado → presentado → legalizado | rechazado; sustituido. */
  official_book: EstadoLibroOficial;
  /** Modelos 200 y 202 (Fase 57): revisado → presentado | anulado. */
  corporate_tax_return: EstadoModeloSociedades;
  /** Ajuste extracontable: propuesta → aprobada | rechazada; aprobada → anulada. */
  tax_adjustment: EstadoAjusteFiscal;
  /** Saldo fiscal inicial: activa → anulada. */
  tax_reserve: EstadoSaldoFiscal;
  /** Cifras de umbrales: propuesta → aprobada | rechazada; aprobada → anulada. */
  threshold_evaluation: EstadoEvaluacion;
  /** Obligación societaria: pendiente ⇄ cumplida | no_aplica. */
  corporate_obligation: EstadoObligacion;
  /** Edición de las cuentas anuales (Fase 64): borrador → formulada → aprobada → depositada. */
  annual_account: EstadoCuentaAnual;
  /** Solicitud del auditor: pendiente → entregada → aceptada | devuelta. */
  audit_request: EstadoSolicitudAuditoria;
  /** Circularización: preparada → enviada → conforme | con_diferencia → conciliada. */
  balance_confirmation: EstadoConfirmacion;
  /** Ajuste del auditor: propuesto → aceptado → contabilizado → anulado. */
  audit_adjustment: EstadoAjusteAuditoria;
  /** Operación vinculada a mano (Fase 60): vigente → anulada. */
  related_party_operation: EstadoOperacionVinculada;
  /** Expediente de valor de mercado: borrador → aprobado → sustituido. */
  transfer_pricing_file: EstadoExpedienteValor;
  /** Contrato del socio único: pendiente → inscrito | anulado. */
  sole_shareholder_contract: EstadoContratoSocio;
  /** Intereses vinculados: propuesto → contabilizado → anulado. */
  related_party_interest: EstadoInteresVinculado;
  /** Obra (Fase 65): por ahora solo la usa la ficha de cierre. */
  project: ProjectStatus;
  /** Aviso de obra en riesgo: abierta → reconocida → resuelta. */
  project_risk_flag: EstadoRiesgoObra;
  /** Ficha de cierre de obra: borrador → aprobada. */
  project_closeout: EstadoCierreObra;
  /** Acuerdo marco con proveedor (Fase 66): borrador → vigente → cancelado. */
  framework_agreement: EstadoAcuerdoMarco;
  /** Excepción a la disciplina de ofertas: pendiente → aprobada | rechazada. */
  procurement_exception: EstadoExcepcionCompra;
  /** Fórmula de revisión de precios (Fase 67): borrador → vigente → anulada. */
  price_revision_formula: EstadoFormulaRevision;
  /** Revisión de precios de una certificación: calculada → facturada | anulada. */
  price_revision: EstadoRevisionPrecios;
  /** Reclamación de intereses de demora: reclamada → cobrada | anulada. */
  late_interest_claim: EstadoReclamacionDemora;
  /** Oportunidad comercial (Fase 68): prospecto → estudio → presentada → adjudicada | perdida, o descartada. */
  opportunity: EtapaOportunidad;
  /** Versión de una oferta: borrador → presentada → adjudicada | perdida, o sustituida. */
  bid: EstadoOferta;
  /** Estudio de leasing (Fase 42): propuesto → aprobado | rechazado. */
  lease_study: EstadoEstudioLeasing;
  /** Contrato de leasing: vigente → cancelado. */
  equipment_lease: EstadoLeasing;
  /** Importación histórica (Fase 53): borrador → confirmado. */
  historical_import: EstadoImportacionHistorica;
  /** Oferta de pronto pago (Fase 55): propuesta → aceptada | rechazada; anulable. */
  early_payment_offer: EstadoOfertaProntoPago;
  /** Póliza de seguro (Fase 56): activa → anulada. */
  insurance_policy: EstadoPolizaSeguro;
  /** Devengos del mes: borrador → aprobada | anulada. */
  monthly_accrual: EstadoDevengoMensual;
  /** Ajuste de EBITDA: propuesta → aprobada → revertida, o rechazada. */
  ebitda_adjustment: EstadoAjusteEbitda;
  /** Nómina importada (Fase 58): registrada → anulada. */
  payroll_import: EstadoNomina;
  /** Expediente de deterioro (Fase 59): propuesto → aprobado → revertido | baja, o rechazado. */
  impairment_file: EstadoDeterioro;
  /** Declaración fiscal (Fase 62): borrador ↔ revisado → presentado. */
  tax_return: EstadoDeclaracion;
  /** Retención fiscal: activa → anulada. */
  tax_withholding: EstadoRetencionFiscal;
  /** Licitación captada (Fase 68): abierta → descartada. */
  tender: EstadoLicitacion;
  /** Plan financiero (Fase 69): borrador → aprobado → sustituido. */
  financial_plan: EstadoPlan;
  /** Límite de riesgo de cliente (Fase 70): propuesto → aprobado → sustituido, o rechazado. */
  customer_credit_limit: EstadoLimite;
}

export type EntidadConEstado = keyof EstadoPorEntidad;

/** Transición no permitida por la máquina de estados (la API la mapea a 409). */
export class TransicionInvalidaError extends Error {
  readonly codigo = 'TRANSICION_INVALIDA';

  constructor(
    readonly entidad: EntidadConEstado,
    readonly de: string,
    readonly a: string,
  ) {
    super(
      `Transición no permitida en ${entidad}: «${de}» → «${a}»` +
        (tablaDe(entidad)[de]?.length === 0 ? ' (estado terminal)' : ''),
    );
    this.name = 'TransicionInvalidaError';
  }
}

/**
 * Búsqueda perezosa (no un objeto a nivel de módulo): los ficheros de cada
 * entidad importan este módulo, y un registro evaluado al cargar vería
 * tablas aún sin definir según el orden de importación.
 */
function tablaDe(entidad: EntidadConEstado): Record<string, readonly string[]> {
  switch (entidad) {
    case 'invoice':
      return INVOICE_TRANSITIONS;
    case 'budget':
      return BUDGET_TRANSITIONS;
    case 'certification':
      return CERT_TRANSITIONS;
    case 'delivery_note':
      return DELIVERY_NOTE_TRANSITIONS;
    case 'purchase_order':
      return PURCHASE_ORDER_TRANSITIONS;
    case 'milestone':
      return MILESTONE_TRANSITIONS;
    case 'cert_subcontrata':
      return CERT_SUBCONTRATA_TRANSITIONS;
    case 'journal_entry':
      return ASIENTO_TRANSITIONS;
    case 'bank_facility':
      return POSICION_TRANSITIONS;
    case 'covenant':
      return COVENANT_TRANSITIONS;
    case 'cash_investment':
      return COLOCACION_TRANSITIONS;
    case 'risk':
      return RIESGO_TRANSITIONS;
    case 'risk_action':
      return ACCION_RIESGO_TRANSITIONS;
    case 'internal_control':
    case 'insurance_coverage':
    case 'project_insurance_requirement':
    case 'business_dependency':
      return BAJA_TRANSITIONS;
    case 'insurance_claim':
      return SINIESTRO_TRANSITIONS;
    case 'settlement':
      return SETTLEMENT_TRANSITIONS;
    case 'fixed_asset':
      return ACTIVO_TRANSITIONS;
    case 'approval_request':
      return APPROVAL_REQUEST_TRANSITIONS;
    case 'consolidation_adjustment':
      return AJUSTE_CONSOLIDACION_TRANSITIONS;
    case 'material_request':
      return SOLICITUD_MATERIAL_TRANSITIONS;
    case 'work_in_progress':
      return WIP_TRANSITIONS;
    case 'loss_provision':
      return WIP_TRANSITIONS;
    case 'bank_guarantee':
      return AVAL_TRANSITIONS;
    case 'fiscal_year_closing':
      return CIERRE_EJERCICIO_TRANSITIONS;
    case 'result_application':
      return APLICACION_RESULTADO_TRANSITIONS;
    case 'bank_guarantee_accrual':
      return WIP_TRANSITIONS;
    case 'allocation_run':
      return EJECUCION_REPARTO_TRANSITIONS;
    case 'abc_run':
      return {
        simulado: ['contabilizado'],
        contabilizado: ['revertido'],
        revertido: [],
      };
    case 'linea_base_planificacion':
      return LINEA_BASE_TRANSICIONES;
    case 'third_party_advance':
    case 'third_party_netting':
      return DOCUMENTO_CARTERA_TRANSITIONS;
    case 'purchase_requisition':
      return SOLICITUD_COMPRA_TRANSITIONS;
    case 'purchase_rfq':
      return PETICION_OFERTA_TRANSITIONS;
    case 'service_entry_sheet':
      return HOJA_SERVICIO_TRANSITIONS;
    case 'goods_receipt':
      return RECEPCION_TRANSITIONS;
    case 'check':
      return TALON_TRANSITIONS;
    case 'checkbook':
      return TALONARIO_TRANSITIONS;
    case 'retention_release':
      return DOCUMENTO_CARTERA_TRANSITIONS;
    case 'sepa_remittance':
      return REMESA_TRANSITIONS;
    case 'sepa_remittance_item':
      return PARTIDA_REMESA_TRANSITIONS;
    case 'orden_trabajo':
      return ORDEN_TRABAJO_TRANSITIONS;
    case 'approval_step':
      return APPROVAL_STEP_TRANSITIONS;
    case 'retention_release_proposal':
      return PROPUESTA_LIBERACION_TRANSITIONS;
    case 'intercompany_elimination':
      return ELIMINACION_INTRAGRUPO_TRANSITIONS;
    case 'goodwill_impairment':
      return DETERIORO_FONDO_COMERCIO_TRANSITIONS;
    case 'intercompany_transit_adjustment':
      return AJUSTE_TRANSITO_TRANSITIONS;
    case 'credit_line_movement':
      return DOCUMENTO_CARTERA_TRANSITIONS;
    case 'b2b_invoice':
      return FACTURA_B2B_TRANSITIONS;
    case 'supplier_payment_hold':
      return BLOQUEO_PAGO_TRANSITIONS;
    case 'compliance_payment_hold':
      return BLOQUEO_CUMPLIMIENTO_TRANSITIONS;
    case 'budget_modification':
      return MODIFICACION_PRESUPUESTO_TRANSITIONS;
    case 'budget_deviation_alert':
      return ALERTA_DESVIACION_TRANSITIONS;
    case 'cost_plan':
      return PLAN_COSTE_TRANSITIONS;
    case 'official_book':
      return LIBRO_OFICIAL_TRANSITIONS;
    case 'corporate_tax_return':
      return MODELO_SOCIEDADES_TRANSITIONS;
    case 'tax_adjustment':
      return AJUSTE_FISCAL_TRANSITIONS;
    case 'tax_reserve':
      return SALDO_FISCAL_TRANSITIONS;
    case 'threshold_evaluation':
      return EVALUACION_UMBRAL_TRANSITIONS;
    case 'corporate_obligation':
      return OBLIGACION_TRANSITIONS;
    case 'annual_account':
      return CUENTA_ANUAL_TRANSITIONS;
    case 'audit_request':
      return SOLICITUD_AUDITORIA_TRANSITIONS;
    case 'balance_confirmation':
      return CONFIRMACION_TRANSITIONS;
    case 'audit_adjustment':
      return AJUSTE_AUDITORIA_TRANSITIONS;
    case 'related_party_operation':
      return OPERACION_VINCULADA_TRANSITIONS;
    case 'transfer_pricing_file':
      return EXPEDIENTE_VALOR_TRANSITIONS;
    case 'sole_shareholder_contract':
      return CONTRATO_SOCIO_TRANSITIONS;
    case 'related_party_interest':
      return INTERES_VINCULADO_TRANSITIONS;
    case 'project':
      return OBRA_TRANSITIONS;
    case 'project_risk_flag':
      return RIESGO_OBRA_TRANSITIONS;
    case 'project_closeout':
      return CIERRE_OBRA_TRANSITIONS;
    case 'framework_agreement':
      return ACUERDO_MARCO_TRANSITIONS;
    case 'procurement_exception':
      return EXCEPCION_COMPRA_TRANSITIONS;
    case 'price_revision_formula':
      return FORMULA_REVISION_TRANSITIONS;
    case 'price_revision':
      return REVISION_PRECIOS_TRANSITIONS;
    case 'late_interest_claim':
      return RECLAMACION_DEMORA_TRANSITIONS;
    case 'opportunity':
      return OPORTUNIDAD_TRANSITIONS;
    case 'bid':
      return OFERTA_TRANSITIONS;
    case 'lease_study':
      return ESTUDIO_LEASING_TRANSITIONS;
    case 'equipment_lease':
      return LEASING_TRANSITIONS;
    case 'historical_import':
      return IMPORTACION_HISTORICA_TRANSITIONS;
    case 'early_payment_offer':
      return OFERTA_PRONTO_PAGO_TRANSITIONS;
    case 'insurance_policy':
      return POLIZA_SEGURO_TRANSITIONS;
    case 'monthly_accrual':
      return DEVENGO_MENSUAL_TRANSITIONS;
    case 'ebitda_adjustment':
      return AJUSTE_EBITDA_TRANSITIONS;
    case 'payroll_import':
      return NOMINA_TRANSITIONS;
    case 'impairment_file':
      return DETERIORO_TRANSITIONS;
    case 'tax_return':
      return DECLARACION_TRANSITIONS;
    case 'tax_withholding':
      return RETENCION_FISCAL_TRANSITIONS;
    case 'tender':
      return LICITACION_TRANSITIONS;
    case 'financial_plan':
      return PLAN_FINANCIERO_TRANSITIONS;
    case 'customer_credit_limit':
      return LIMITE_CREDITO_TRANSITIONS;
  }
}

/**
 * Devuelve `a` si pasar de `de` a `a` es legal para la entidad; si no,
 * lanza `TransicionInvalidaError`. Punto único de validación de estados.
 */
export function transicion<E extends EntidadConEstado>(
  entidad: E,
  de: EstadoPorEntidad[E],
  a: EstadoPorEntidad[E],
): EstadoPorEntidad[E] {
  const permitidas = tablaDe(entidad)[de];
  if (!permitidas?.includes(a)) {
    throw new TransicionInvalidaError(entidad, de, a);
  }
  return a;
}
