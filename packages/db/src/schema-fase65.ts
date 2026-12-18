import { sql } from 'drizzle-orm';
import {
  bigint,
  char,
  check,
  date,
  foreignKey,
  index,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
  varchar,
} from 'drizzle-orm/pg-core';
import { companies, contacts, projects, users } from './schema';

// Fase 65. Rentabilidad integral por obra y comité mensual (migración 0128).
// Lo congelado no se toca: un trigger lo impide (ver la migración).
const registro = () => ({
  id: uuid('id').primaryKey().defaultRandom(),
  companyId: uuid('company_id')
    .notNull()
    .references(() => companies.id),
  createdBy: uuid('created_by')
    .notNull()
    .references(() => users.id),
  createdAt: timestamp('created_at', { withTimezone: true })
    .notNull()
    .defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true })
    .notNull()
    .defaultNow(),
  version: integer('version').notNull().default(1),
});
const obra = () =>
  uuid('project_id')
    .notNull()
    .references(() => projects.id);
const quien = (nombre: string) => uuid(nombre).references(() => users.id);
const cuando = (nombre: string) => timestamp(nombre, { withTimezone: true });
const centimos = (nombre: string) => bigint(nombre, { mode: 'bigint' });

/** Estudio de oferta, objetivo de margen, tipología y cliente de una obra. */
export const projectEconomicProfiles = pgTable(
  'project_economic_profiles',
  {
    ...registro(),
    projectId: obra(),
    typology: varchar('typology', { length: 16 }).notNull(),
    clientId: uuid('client_id'),
    bidSaleCents: centimos('bid_sale_cents'),
    bidCostCents: centimos('bid_cost_cents'),
    targetMarginBp: integer('target_margin_bp'),
    source: varchar('source', { length: 500 }),
    updatedBy: quien('updated_by').notNull(),
  },
  (t) => [
    unique('project_economic_profiles_company_id_unique').on(t.companyId, t.id),
    uniqueIndex('project_economic_profiles_project_unique').on(
      t.companyId,
      t.projectId,
    ),
    foreignKey({
      name: 'project_economic_profiles_client_fk',
      columns: [t.companyId, t.clientId],
      foreignColumns: [contacts.companyId, contacts.id],
    }),
    check(
      'project_economic_profiles_valid',
      sql`${t.version} > 0
    AND ${t.typology} IN ('residencial', 'rehabilitacion', 'mantenimiento', 'obra_civil', 'industrial', 'otra')
    AND (${t.bidSaleCents} IS NULL) = (${t.bidCostCents} IS NULL)
    AND (${t.bidSaleCents} IS NULL OR (${t.bidSaleCents} > 0 AND ${t.bidCostCents} >= 0))
    AND (${t.targetMarginBp} IS NULL OR ${t.targetMarginBp} BETWEEN -10000 AND 10000)`,
    ),
  ],
);

/** Paquete del comité de un mes: se congela una vez, con su huella. */
export const projectCommitteePackages = pgTable(
  'project_committee_packages',
  {
    ...registro(),
    period: char('period', { length: 7 }).notNull(),
    cutoff: date('cutoff').notNull(),
    summary: jsonb('summary').notNull(),
    fingerprint: char('fingerprint', { length: 64 }).notNull(),
  },
  (t) => [
    unique('project_committee_packages_company_id_unique').on(
      t.companyId,
      t.id,
    ),
    uniqueIndex('project_committee_packages_period_unique').on(
      t.companyId,
      t.period,
    ),
    check(
      'project_committee_packages_valid',
      sql`${t.version} > 0
    AND ${t.period} ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'
    AND ${t.fingerprint} ~ '^[0-9a-f]{64}$'`,
    ),
  ],
);

/**
 * Ficha económica de una obra en un mes. Antes del comité solo lleva el
 * comentario del jefe de obra; al congelar se rellenan las cifras.
 */
export const projectEconomicsSnapshots = pgTable(
  'project_economics_snapshots',
  {
    ...registro(),
    projectId: obra(),
    period: char('period', { length: 7 }).notNull(),
    packageId: uuid('package_id'),
    executedCents: centimos('executed_cents'),
    certifiedCents: centimos('certified_cents'),
    invoicedCents: centimos('invoiced_cents'),
    collectedCents: centimos('collected_cents'),
    actualCostCents: centimos('actual_cost_cents'),
    contractCents: centimos('contract_cents'),
    eacCostCents: centimos('eac_cost_cents'),
    forecastMarginCents: centimos('forecast_margin_cents'),
    backlogCents: centimos('backlog_cents'),
    sheet: jsonb('sheet'),
    comment: text('comment'),
    commentBy: quien('comment_by'),
    commentAt: cuando('comment_at'),
  },
  (t) => [
    unique('project_economics_snapshots_company_id_unique').on(
      t.companyId,
      t.id,
    ),
    uniqueIndex('project_economics_snapshots_period_unique').on(
      t.companyId,
      t.projectId,
      t.period,
    ),
    index('project_economics_snapshots_package_idx').on(
      t.companyId,
      t.packageId,
    ),
    foreignKey({
      name: 'project_economics_snapshots_package_fk',
      columns: [t.companyId, t.packageId],
      foreignColumns: [
        projectCommitteePackages.companyId,
        projectCommitteePackages.id,
      ],
    }),
    check(
      'project_economics_snapshots_valid',
      sql`${t.version} > 0
    AND ${t.period} ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'
    AND (${t.comment} IS NULL) = (${t.commentBy} IS NULL)
    AND (${t.comment} IS NULL) = (${t.commentAt} IS NULL)
    AND (${t.comment} IS NULL OR char_length(${t.comment}) BETWEEN 1 AND 4000)
    AND (${t.packageId} IS NULL) = (${t.sheet} IS NULL)
    AND (${t.packageId} IS NULL) = (${t.executedCents} IS NULL)
    AND (${t.packageId} IS NULL OR (${t.certifiedCents} IS NOT NULL
      AND ${t.invoicedCents} IS NOT NULL AND ${t.collectedCents} IS NOT NULL
      AND ${t.actualCostCents} IS NOT NULL AND ${t.eacCostCents} IS NOT NULL
      AND ${t.backlogCents} IS NOT NULL))`,
    ),
  ],
);

/** Aviso de obra en riesgo. Uno abierto por obra y tipo. */
export const projectRiskFlags = pgTable(
  'project_risk_flags',
  {
    ...registro(),
    projectId: obra(),
    kind: varchar('kind', { length: 32 }).notNull(),
    severity: varchar('severity', { length: 8 }).notNull(),
    status: varchar('status', { length: 12 }).notNull().default('abierta'),
    value: varchar('value', { length: 40 }).notNull(),
    threshold: varchar('threshold', { length: 40 }).notNull(),
    detail: jsonb('detail').notNull(),
    lastSeenAt: cuando('last_seen_at').notNull().defaultNow(),
    acknowledgedBy: quien('acknowledged_by'),
    acknowledgedAt: cuando('acknowledged_at'),
    acknowledgeReason: varchar('acknowledge_reason', { length: 500 }),
    resolvedAt: cuando('resolved_at'),
  },
  (t) => [
    unique('project_risk_flags_company_id_unique').on(t.companyId, t.id),
    uniqueIndex('project_risk_flags_open_unique')
      .on(t.companyId, t.projectId, t.kind)
      .where(sql`status <> 'resuelta'`),
    index('project_risk_flags_company_status_idx').on(t.companyId, t.status),
    check(
      'project_risk_flags_valid',
      sql`${t.version} > 0
    AND ${t.kind} IN ('margen_bajo_objetivo', 'perdida_prevista', 'desviacion_coste', 'cpi_bajo', 'spi_bajo', 'produccion_sin_certificar', 'cobro_atascado', 'retenciones_atascadas', 'modificados_pendientes')
    AND ${t.severity} IN ('alta', 'media')
    AND ${t.status} IN ('abierta', 'reconocida', 'resuelta')
    AND (${t.acknowledgedAt} IS NULL) = (${t.acknowledgedBy} IS NULL)
    AND (${t.acknowledgedAt} IS NULL) = (${t.acknowledgeReason} IS NULL)
    AND (${t.status} = 'resuelta' OR (${t.status} = 'abierta') = (${t.acknowledgedAt} IS NULL))
    AND (${t.status} = 'resuelta') = (${t.resolvedAt} IS NOT NULL)`,
    ),
  ],
);

/** Ficha de cierre de una obra: la prepara una persona y la aprueba otra. */
export const projectCloseouts = pgTable(
  'project_closeouts',
  {
    ...registro(),
    projectId: obra(),
    status: varchar('status', { length: 12 }).notNull().default('borrador'),
    lessons: text('lessons').notNull(),
    figures: jsonb('figures').notNull(),
    finalSaleCents: centimos('final_sale_cents').notNull(),
    finalCostCents: centimos('final_cost_cents').notNull(),
    pendingRetentionsCents: centimos('pending_retentions_cents').notNull(),
    pendingGuaranteesCents: centimos('pending_guarantees_cents').notNull(),
    updatedBy: quien('updated_by').notNull(),
    approvedBy: quien('approved_by'),
    approvedAt: cuando('approved_at'),
  },
  (t) => [
    unique('project_closeouts_company_id_unique').on(t.companyId, t.id),
    uniqueIndex('project_closeouts_project_unique').on(
      t.companyId,
      t.projectId,
    ),
    check(
      'project_closeouts_valid',
      sql`${t.version} > 0
    AND ${t.status} IN ('borrador', 'aprobada')
    AND char_length(${t.lessons}) BETWEEN 1 AND 8000
    AND ${t.pendingRetentionsCents} >= 0 AND ${t.pendingGuaranteesCents} >= 0
    AND (${t.status} = 'aprobada') = (${t.approvedBy} IS NOT NULL)
    AND (${t.approvedBy} IS NULL) = (${t.approvedAt} IS NULL)
    AND (${t.approvedBy} IS NULL OR ${t.approvedBy} <> ${t.updatedBy})`,
    ),
  ],
);
