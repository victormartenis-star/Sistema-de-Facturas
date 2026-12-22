import { paginacionAcotada } from './resiliencia';
import { z } from 'zod';

export const AUDIT_ACTIONS = ['create', 'update', 'delete', 'export'] as const;
export type AuditAction = (typeof AUDIT_ACTIONS)[number];

/**
 * Todo `entityType` que algún `AuditService.registrar()` escribe realmente — ver
 * `entityType: AuditEntityType | string` en `audit.service.ts`: el lado que
 * escribe no está atado a esta lista (nunca bloquea un `registrar()` por un tipo
 * nuevo), pero `auditQuerySchema.entityType` sí, así que un tipo que falte
 * aquí queda escrito en `audit_log` y es imposible de filtrar desde
 * `GET /audit`. Mantener sincronizado con `grep -rhn "entityType: '"
 * apps/api/src` al añadir un `registrar()` nuevo.
 */
export const AUDIT_ENTITY_TYPES = [
  'export',
  'project',
  'linea_base_planificacion',
  'budget',
  'certification',
  'certification_line',
  'cert_subcontrata',
  'medicion_subcontrata',
  'imputacion_edt_subcontrata',
  'acopio_subcontrata',
  'devolucion_garantia',
  'invoice',
  'purchase_order',
  'delivery_note',
  'contact',
  'document',
  'payment_milestone',
  'payment_settlement',
  'user',
  'alert_rule',
  'bank_account',
  'bim_element_link',
  'bim_model',
  'change_order',
  'comparativo',
  'comparativo_oferta',
  'contract_audit',
  'equipo',
  'esg_factor_emision',
  'esg_registro_emision',
  'fichaje',
  'investment_account',
  'investment_cashflow',
  'investment_participation',
  'investor',
  'iot_alerta',
  'journal_entry',
  'ledger_account',
  'fiscal_period',
  'fixed_asset',
  'fixed_asset_depreciation',
  'warehouse',
  'stock_article',
  'stock_item',
  'stock_movement',
  'project_budget_control',
  'approval_rule',
  'approval_request',
  'approval_gate',
  'approval_step',
  'approval_delegation',
  'sod_policy',
  'sod_event',
  'user_company_grant',
  'corporate_group',
  'corporate_group_member',
  'consolidation_adjustment',
  'consolidation_closing',
  'consolidation_fx_rate',
  'intercompany_elimination',
  'intercompany_transit_adjustment',
  'goodwill_impairment',
  'consolidated_statements',
  'cost_center_budget',
  'cost_center_class_budget',
  'company',
  'cost_center',
  'allocation_cycle',
  'allocation_run',
  'abc_run',
  'copa_reconciliation',
  'forecast_scenario',
  'forecast_snapshot',
  'close_checklist_item',
  'fiscal_period_close',
  'close_policy',
  'material_request',
  'work_in_progress',
  'loss_provision',
  'bank_guarantee',
  'bank_guarantee_line',
  'fiscal_year_closing',
  'result_application',
  'bank_guarantee_accrual',
  'bank_guarantee_accrual_run',
  'close_reconciliation',
  'annual_accounts',
  'bank_guarantee_accrual_batch',
  'third_party_advance',
  'third_party_netting',
  'stock_lot',
  'purchase_requisition',
  'purchase_rfq',
  'goods_receipt',
  'service_entry_sheet',
  'checkbook',
  'check',
  'retention_release',
  'retention_release_proposal',
  'sepa_remittance',
  'sepa_remittance_item',
  'bank_statement',
  'bank_transaction',
  'sepa_status_report',
  'credit_line',
  'credit_line_movement',
  'bank_reconciliation_rule',
  'bank_reconciliation_run',
  'liquidity_settings',
  'subcontract_change',
  'contrato_subcontrata',
  'project_cost_estimate',
  'iot_lectura_telemetria',
  'mantenimiento_equipo',
  'equipo_lectura',
  'equipo_ingesta_contador',
  'equipo_tarifa',
  'equipo_asignacion',
  'plan_mantenimiento',
  'orden_trabajo',
  'parte_maquinaria',
  'parte_personal',
  'postventa_incident',
  'prl_checklist',
  'rcd_vale',
  'real_estate_key_handover',
  'real_estate_reservation',
  'real_estate_unit',
  'signature_request',
  'signature_signer',
  'trabajador',
  'requisito_prl',
  'asignacion_obra',
  'cae_habilitacion',
  'prl_cae_configuracion',
  'prl_cae_alerta',
  'efactura',
  'registro_fiscal',
  'regla_liquidacion_auto',
  'ejecucion_liquidacion_auto',
  'escenario_what_if',
  'incidencia_prl',
  'acta_recepcion',
  'acta_repaso',
  'contrato_obra',
  'contrato_obra_anexo',
  'permiso_publico',
  // Fase 26: reservas de repuestos, costes operativos y evaluación preventiva.
  'orden_trabajo_reserva',
  'equipo_coste_operativo',
  'evaluacion_preventivo',
  'stock_item',
  'cost_accrual',
  'fiscal_period_reopening',
  'budget_modification',
  'budget_threshold',
  'budget_control_snapshot',
  'budget_deviation_alert',
  'complementary_accrual',
  'budget_chapter_snapshot',
  'copa_executive_close',
  'fx_closing_rate',
  'fx_revaluation',
  'credit_interest_accrual',
  'cost_plan',
  'cost_control_rule',
  'official_book',
  'ledger_balance_check',
  'tax_parameters',
  'tax_adjustment',
  'tax_reserve',
  'corporate_tax_return',
  'legal_threshold',
  'threshold_evaluation',
  'corporate_obligation',
  'annual_account',
  'annual_note',
  'audit_request',
  'balance_confirmation',
  'audit_adjustment',
  'auditor_year_access',
  'related_party',
  'related_party_account',
  'related_party_operation',
  'related_party_limit',
  'transfer_pricing_file',
  'sole_shareholder_contract',
  'related_party_interest',
  'project_economic_profile',
  'project_committee_package',
  'project_economics_snapshot',
  'project_risk_flag',
  'project_closeout',
  'price_bank_item',
  'price_bank_index',
  'supplier_evaluation',
  'framework_agreement',
  'procurement_exception',
  'procurement_kpis_monthly',
  'price_index',
  'price_revision_formula',
  'price_revision',
  'contractor_classification',
  'late_interest_claim',
  // Fase 68: comercial.
  'opportunity',
  'bid',
  'bid_competitor',
  'tender',
  'commercial_settings',
  // Fase 71: financiación bancaria, covenants y excedentes.
  'bank_facility',
  'covenant',
  'covenant_test',
  'cirbe_import',
  'cash_investment',
  'financing_close',
  // Fase 72: riesgos, controles, seguros y continuidad.
  'risk',
  'risk_assessment',
  'risk_action',
  'risk_event',
  'internal_control',
  'control_test',
  'insurance_coverage',
  'insurance_claim',
  'project_insurance_requirement',
  'business_dependency',
  'risk_report',
  // Fase 69: plan financiero.
  'financial_plan',
  'forecast_run',
  // Fase 58: personal y productividad.
  'workforce_monthly',
  'payroll_import',
  // Fase 59: calidad de activos.
  'impairment_file',
  'collection_action',
  'asset_review',
  // Fase 42: leasing de equipos y seguros de flota.
  'equipment_lease',
  'lease_study',
  'insurance_policy_fleet',
  // Fase 70: riesgo de crédito de clientes y gestión del cobro.
  'customer_credit_limit',
  'dunning_run',
  'credit_insurance',
] as const;
export type AuditEntityType = (typeof AUDIT_ENTITY_TYPES)[number];

export const auditQuerySchema = z.object({
  entityType: z.enum(AUDIT_ENTITY_TYPES).optional(),
  entityId: z.string().uuid().optional(),
  userId: z.string().uuid().optional(),
  action: z.enum(AUDIT_ACTIONS).optional(),
  correlationId: z.string().min(1).max(64).optional(),
  ...paginacionAcotada(),
});
export type AuditQuery = z.input<typeof auditQuerySchema>;

export interface AuditLogDto {
  id: string;
  occurredAt: string;
  userId: string | null;
  companyId: string;
  entityType: string;
  entityId: string;
  action: AuditAction;
  oldData: unknown;
  newData: unknown;
  meta: unknown;
  sequenceNumber: number;
  previousHash: string | null;
  entryHash: string | null;
  correlationId: string | null;
}

export const AUDIT_INTEGRITY_MOTIVOS = [
  'SEQUENCE_GAP',
  'SEQUENCE_DUPLICATE',
  'UNSEALED',
  'HASH_VERSION_UNSUPPORTED',
  'PREVIOUS_HASH_MISMATCH',
  'ENTRY_HASH_MISMATCH',
  'HEAD_MISMATCH',
  'HEAD_MISSING',
  'ANCLA_NO_COINCIDE',
] as const;
export type AuditIntegrityMotivo = (typeof AUDIT_INTEGRITY_MOTIVOS)[number];

export interface AuditIntegrityBreakDto {
  id: string | null;
  sequenceNumber: number;
  occurredAt: string | null;
  motivo: AuditIntegrityMotivo;
  detalle: string;
  esperado: string | null;
  encontrado: string | null;
}

export const AUDIT_FIRMA_ESTADOS = ['valida', 'invalida', 'sin_clave'] as const;
/** `sin_clave`: no hay `AUDIT_ANCHOR_KEY` para verificar, o el ancla no tiene firma. */
export type AuditFirmaEstado = (typeof AUDIT_FIRMA_ESTADOS)[number];

export const AUDIT_SINCRONIZACIONES = [
  'sincronizada',
  'atrasada',
  'sin_anclas',
] as const;
export type AuditSincronizacion = (typeof AUDIT_SINCRONIZACIONES)[number];

export interface AuditAnclaDto {
  /** Día UTC (YYYY-MM-DD). */
  fecha: string;
  sequenceNumber: number;
  entryHash: string;
  firma: AuditFirmaEstado;
}

/** Ancla tal como se firma y se exporta: lo mínimo para verificarla sin BD. */
export interface AuditAnclaFirmable {
  companyId: string;
  anchorDate: string;
  sequenceNumber: number;
  entryHash: string;
  hashVersion: number;
}

/** Respuesta de `GET /audit/verify-integrity` (siempre HTTP 200). */
export interface AuditIntegrityReportDto {
  companyId: string;
  integra: boolean;
  entradasVerificadas: number;
  ultimaSecuencia: number;
  ultimoHash: string;
  verificadoEn: string;
  duracionMs: number;
  primerPuntoRoto: AuditIntegrityBreakDto | null;
  /** Anclas diarias comprobadas contra la cadena, de la más reciente a la más antigua. */
  anclas: AuditAnclaDto[];
  /** Última ancla cuya firma HMAC es válida (null si ninguna). */
  ultimaAnclaValidada: { fecha: string; entryHash: string } | null;
  estadoSincronizacion: AuditSincronizacion;
}

/** Un campo que cambió en una operación crítica (rastro antes/después). */
export interface CambioAuditoria {
  campo: string;
  antes: unknown;
  despues: unknown;
}

/**
 * Rastro estructurado antes/después: los campos de `campos` (o la unión de
 * claves de ambos objetos) cuyo valor cambió, comparando por JSON. Puro; se
 * guarda en `newData.cambios` del `audit_log`.
 */
export function diferenciasAuditoria(
  antes: Record<string, unknown> | null | undefined,
  despues: Record<string, unknown> | null | undefined,
  campos?: readonly string[],
): CambioAuditoria[] {
  const a = antes ?? {};
  const d = despues ?? {};
  const claves = campos ?? [...new Set([...Object.keys(a), ...Object.keys(d)])];
  const norm = (v: unknown) =>
    JSON.stringify(v instanceof Date ? v.toISOString() : (v ?? null));
  return claves
    .filter((k) => norm(a[k]) !== norm(d[k]))
    .map((k) => ({ campo: k, antes: a[k] ?? null, despues: d[k] ?? null }));
}
