import { sql } from 'drizzle-orm';
import {
  bigint,
  check,
  date,
  foreignKey,
  index,
  integer,
  pgTable,
  smallint,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
  varchar,
} from 'drizzle-orm/pg-core';
import {
  companies,
  costCenters,
  equipos,
  invoices,
  journalEntries,
  journalEntryLines,
  projects,
  users,
} from './schema';

// Fase 56. Calidad del resultado y devengos del cierre mensual.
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
  version: integer('version').notNull().default(1),
});
const revision = () => ({
  reviewedBy: uuid('reviewed_by').references(() => users.id),
  reviewedAt: timestamp('reviewed_at', { withTimezone: true }),
  reviewReason: varchar('review_reason', { length: 500 }),
});

/**
 * Parte no recurrente de un apunte contabilizado. No modifica el mayor: solo
 * el EBITDA recurrente. Revertirlo conserva el registro original.
 */
export const ebitdaAdjustments = pgTable(
  'ebitda_adjustments',
  {
    ...registro(),
    entryId: uuid('entry_id').notNull(),
    entryLineId: uuid('entry_line_id')
      .notNull()
      .references(() => journalEntryLines.id, { onDelete: 'restrict' }),
    amountCents: bigint('amount_cents', { mode: 'bigint' }).notNull(),
    reason: varchar('reason', { length: 500 }).notNull(),
    reference: varchar('reference', { length: 240 }).notNull(),
    status: varchar('status', { length: 12 }).notNull().default('propuesta'),
    ...revision(),
  },
  (t) => [
    foreignKey({
      name: 'ebitda_adjustments_entry_fk',
      columns: [t.companyId, t.entryId],
      foreignColumns: [journalEntries.companyId, journalEntries.id],
    }),
    uniqueIndex('ebitda_adjustments_line_unique')
      .on(t.companyId, t.entryLineId)
      .where(sql`${t.status} IN ('propuesta', 'aprobada')`),
    index('ebitda_adjustments_company_entry_idx').on(t.companyId, t.entryId),
    check(
      'ebitda_adjustments_valid',
      sql`${t.version} > 0 AND ${t.amountCents} > 0
    AND length(btrim(${t.reason})) > 0 AND length(btrim(${t.reference})) > 0`,
    ),
    check(
      'ebitda_adjustments_review',
      sql`(${t.status} = 'propuesta' AND ${t.reviewedBy} IS NULL AND ${t.reviewedAt} IS NULL)
    OR (${t.status} IN ('aprobada', 'rechazada', 'revertida') AND ${t.reviewedBy} IS NOT NULL AND ${t.reviewedAt} IS NOT NULL
      AND (${t.status} <> 'aprobada' OR ${t.createdBy} <> ${t.reviewedBy})
      AND (${t.status} = 'aprobada' OR ${t.reviewReason} IS NOT NULL))`,
    ),
  ],
);

/** Tipo del impuesto y pagas por ejercicio, con la norma que los soporta. */
export const accrualParameters = pgTable(
  'accrual_parameters',
  {
    ...registro(),
    year: smallint('year').notNull(),
    corporateTaxBps: integer('corporate_tax_bps').notNull(),
    extraPayAnnualCents: bigint('extra_pay_annual_cents', {
      mode: 'bigint',
    }).notNull(),
    legalBasis: varchar('legal_basis', { length: 240 }).notNull(),
    updatedBy: uuid('updated_by')
      .notNull()
      .references(() => users.id),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    uniqueIndex('accrual_parameters_company_year_unique').on(
      t.companyId,
      t.year,
    ),
    check(
      'accrual_parameters_valid',
      sql`${t.version} > 0 AND ${t.year} BETWEEN 2000 AND 2100
    AND ${t.corporateTaxBps} BETWEEN 0 AND 10000 AND ${t.extraPayAnnualCents} >= 0
    AND length(btrim(${t.legalBasis})) > 0`,
    ),
  ],
);

/** Póliza de seguro. La prima se contabiliza con su factura de compra. */
export const insurancePolicies = pgTable(
  'insurance_policies',
  {
    ...registro(),
    contactId: uuid('contact_id').notNull(),
    invoiceId: uuid('invoice_id').notNull(),
    policyNumber: varchar('policy_number', { length: 60 }).notNull(),
    description: varchar('description', { length: 240 }).notNull(),
    expenseAccount: varchar('expense_account', { length: 12 }).notNull(),
    projectId: uuid('project_id').references(() => projects.id),
    costCenterId: uuid('cost_center_id').references(() => costCenters.id),
    premiumCents: bigint('premium_cents', { mode: 'bigint' }).notNull(),
    startDate: date('start_date').notNull(),
    endDate: date('end_date').notNull(),
    status: varchar('status', { length: 12 }).notNull().default('activa'),
    ...revision(),
    /** Equipo asegurado: seguro de flota (Fase 42, 0135). */
    equipoId: uuid('equipo_id'),
  },
  (t) => [
    unique('insurance_policies_company_id_unique').on(t.companyId, t.id),
    foreignKey({
      name: 'insurance_policies_equipo_fk',
      columns: [t.companyId, t.equipoId],
      foreignColumns: [equipos.companyId, equipos.id],
    }),
    index('insurance_policies_company_equipo_idx')
      .on(t.companyId, t.equipoId)
      .where(sql`equipo_id IS NOT NULL`),
    foreignKey({
      name: 'insurance_policies_invoice_fk',
      columns: [t.companyId, t.contactId, t.invoiceId],
      foreignColumns: [invoices.companyId, invoices.contactId, invoices.id],
    }),
    uniqueIndex('insurance_policies_number_unique')
      .on(t.companyId, t.policyNumber, t.startDate)
      .where(sql`${t.status} = 'activa'`),
    index('insurance_policies_company_invoice_idx').on(
      t.companyId,
      t.invoiceId,
    ),
    check(
      'insurance_policies_valid',
      sql`${t.version} > 0 AND ${t.premiumCents} > 0 AND ${t.endDate} >= ${t.startDate}
    AND ${t.expenseAccount} ~ '^6[0-9]{3,11}$'
    AND (${t.projectId} IS NULL OR ${t.costCenterId} IS NULL)`,
    ),
    check(
      'insurance_policies_review',
      sql`(${t.status} = 'activa' AND ${t.reviewedBy} IS NULL)
    OR (${t.status} = 'anulada' AND ${t.reviewedBy} IS NOT NULL AND ${t.reviewedAt} IS NOT NULL AND ${t.reviewReason} IS NOT NULL)`,
    ),
  ],
);

/**
 * Devengos de un mes: un borrador vivo como máximo y tantos documentos
 * aprobados como regularizaciones hagan falta.
 */
export const monthlyAccruals = pgTable(
  'monthly_accruals',
  {
    ...registro(),
    year: smallint('year').notNull(),
    month: smallint('month').notNull(),
    status: varchar('status', { length: 12 }).notNull().default('borrador'),
    ...revision(),
  },
  (t) => [
    unique('monthly_accruals_company_id_unique').on(t.companyId, t.id),
    uniqueIndex('monthly_accruals_draft_unique')
      .on(t.companyId, t.year, t.month)
      .where(sql`${t.status} = 'borrador'`),
    index('monthly_accruals_company_period_idx').on(
      t.companyId,
      t.year,
      t.month,
    ),
    check(
      'monthly_accruals_valid',
      sql`${t.version} > 0 AND ${t.year} BETWEEN 2000 AND 2100 AND ${t.month} BETWEEN 1 AND 12`,
    ),
    check(
      'monthly_accruals_review',
      sql`(${t.status} = 'borrador' AND ${t.reviewedBy} IS NULL AND ${t.reviewedAt} IS NULL)
    OR (${t.status} IN ('aprobada', 'anulada') AND ${t.reviewedBy} IS NOT NULL AND ${t.reviewedAt} IS NOT NULL
      AND (${t.status} <> 'aprobada' OR ${t.createdBy} <> ${t.reviewedBy})
      AND (${t.status} = 'aprobada' OR ${t.reviewReason} IS NOT NULL))`,
    ),
  ],
);

export const monthlyAccrualLines = pgTable(
  'monthly_accrual_lines',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id),
    accrualId: uuid('accrual_id').notNull(),
    position: smallint('position').notNull(),
    concept: varchar('concept', { length: 12 }).notNull(),
    policyId: uuid('policy_id'),
    description: varchar('description', { length: 240 }).notNull(),
    debitAccount: varchar('debit_account', { length: 12 }).notNull(),
    creditAccount: varchar('credit_account', { length: 12 }).notNull(),
    projectId: uuid('project_id').references(() => projects.id),
    costCenterId: uuid('cost_center_id').references(() => costCenters.id),
    /** Negativo: regulariza a la baja e invierte el asiento. */
    amountCents: bigint('amount_cents', { mode: 'bigint' }).notNull(),
    journalEntryId: uuid('journal_entry_id'),
    reversalEntryId: uuid('reversal_entry_id'),
  },
  (t) => [
    foreignKey({
      name: 'monthly_accrual_lines_accrual_fk',
      columns: [t.companyId, t.accrualId],
      foreignColumns: [monthlyAccruals.companyId, monthlyAccruals.id],
    }),
    foreignKey({
      name: 'monthly_accrual_lines_policy_fk',
      columns: [t.companyId, t.policyId],
      foreignColumns: [insurancePolicies.companyId, insurancePolicies.id],
    }),
    foreignKey({
      name: 'monthly_accrual_lines_entry_fk',
      columns: [t.companyId, t.journalEntryId],
      foreignColumns: [journalEntries.companyId, journalEntries.id],
    }),
    foreignKey({
      name: 'monthly_accrual_lines_reversal_fk',
      columns: [t.companyId, t.reversalEntryId],
      foreignColumns: [journalEntries.companyId, journalEntries.id],
    }),
    uniqueIndex('monthly_accrual_lines_position_unique').on(
      t.accrualId,
      t.position,
    ),
    index('monthly_accrual_lines_company_policy_idx').on(
      t.companyId,
      t.policyId,
    ),
    check(
      'monthly_accrual_lines_valid',
      sql`${t.amountCents} <> 0 AND ${t.position} > 0
    AND ${t.concept} IN ('seguros', 'pagas_extra', 'impuesto')
    AND (${t.concept} = 'seguros') = (${t.policyId} IS NOT NULL)
    AND (${t.reversalEntryId} IS NULL OR (${t.concept} = 'seguros' AND ${t.journalEntryId} IS NOT NULL))`,
    ),
  ],
);
