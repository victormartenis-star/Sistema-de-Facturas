import { sql } from 'drizzle-orm';
import {
  bigint,
  boolean,
  char,
  check,
  date,
  index,
  integer,
  jsonb,
  pgTable,
  smallint,
  text,
  timestamp,
  uniqueIndex,
  uuid,
  varchar,
} from 'drizzle-orm/pg-core';
import {
  certificacionesSubcontrata,
  certifications,
  companies,
  contratosObra,
  contratosSubcontrata,
  invoices,
  journalEntries,
  projects,
  users,
} from './schema';

// Fase 67. Revisión de precios y contratación pública (migración 0130).
// Nada se borra; lo activado, facturado o cobrado no cambia (triggers en la
// migración).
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
const quien = (nombre: string) => uuid(nombre).references(() => users.id);
const cuando = (nombre: string) => timestamp(nombre, { withTimezone: true });
const centimos = (nombre: string) => bigint(nombre, { mode: 'bigint' });

/**
 * Índice oficial de precios por mes, en millonésimas. Cada corrección es una
 * revisión nueva; la vigente es la de número mayor. Un valor definitivo ya
 * no admite otra revisión.
 */
export const priceIndices = pgTable(
  'price_indices',
  {
    ...registro(),
    code: varchar('code', { length: 20 }).notNull(),
    period: char('period', { length: 7 }).notNull(),
    revision: smallint('revision').notNull(),
    valueMicro: bigint('value_micro', { mode: 'bigint' }).notNull(),
    definitive: boolean('definitive').notNull().default(false),
    source: varchar('source', { length: 200 }).notNull(),
  },
  (t) => [
    uniqueIndex('price_indices_revision_unique').on(
      t.companyId,
      t.code,
      t.period,
      t.revision,
    ),
    check(
      'price_indices_valid',
      sql`${t.version} > 0
    AND ${t.code} ~ '^[A-Za-z0-9_-]{1,20}$'
    AND ${t.period} ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'
    AND ${t.revision} > 0
    AND ${t.valueMicro} > 0`,
    ),
  ],
);

/**
 * Fórmula de revisión de un contrato con el cliente o, como traslado, de un
 * contrato de subcontrata (toma los términos de la fórmula madre). Los
 * índices base se fijan al activarla.
 */
export const priceRevisionFormulas = pgTable(
  'price_revision_formulas',
  {
    ...registro(),
    /** Contrato con el cliente; en un traslado, el de la fórmula madre. */
    contratoObraId: uuid('contrato_obra_id')
      .notNull()
      .references(() => contratosObra.id),
    contratoSubcontrataId: uuid('contrato_subcontrata_id').references(
      () => contratosSubcontrata.id,
    ),
    parentFormulaId: uuid('parent_formula_id'),
    transferBps: integer('transfer_bps'),
    projectId: uuid('project_id')
      .notNull()
      .references(() => projects.id),
    kind: varchar('kind', { length: 8 }).notNull(),
    reference: varchar('reference', { length: 120 }).notNull(),
    /** [{ indice, coeficientePb, baseMicro }]; `baseMicro` al activar. */
    terms: jsonb('terms')
      .notNull()
      .default(sql`'[]'::jsonb`),
    fixedBps: integer('fixed_bps').notNull().default(0),
    basePeriod: char('base_period', { length: 7 }).notNull(),
    startDate: date('start_date').notNull(),
    minMonths: smallint('min_months').notNull(),
    minExecutedBps: integer('min_executed_bps').notNull(),
    franchiseBps: integer('franchise_bps').notNull().default(0),
    ktDecimals: smallint('kt_decimals').notNull(),
    excludedPeriods: jsonb('excluded_periods')
      .notNull()
      .default(sql`'[]'::jsonb`),
    status: varchar('status', { length: 10 }).notNull().default('borrador'),
    updatedBy: quien('updated_by').notNull(),
    activatedBy: quien('activated_by'),
    activatedAt: cuando('activated_at'),
    cancelledBy: quien('cancelled_by'),
    cancelledAt: cuando('cancelled_at'),
    cancelReason: varchar('cancel_reason', { length: 500 }),
    notes: text('notes'),
  },
  (t) => [
    uniqueIndex('price_revision_formulas_contrato_unique')
      .on(t.companyId, t.contratoObraId)
      .where(sql`status <> 'anulada' AND contrato_subcontrata_id IS NULL`),
    uniqueIndex('price_revision_formulas_subcontrata_unique')
      .on(t.companyId, t.contratoSubcontrataId)
      .where(sql`status <> 'anulada' AND contrato_subcontrata_id IS NOT NULL`),
    index('price_revision_formulas_project_idx').on(t.companyId, t.projectId),
    check(
      'price_revision_formulas_valid',
      sql`${t.version} > 0
    AND ${t.kind} IN ('oficial', 'pactada')
    AND ${t.status} IN ('borrador', 'vigente', 'anulada')
    AND jsonb_typeof(${t.terms}) = 'array'
    AND jsonb_typeof(${t.excludedPeriods}) = 'array'
    AND ${t.fixedBps} BETWEEN 0 AND 10000
    AND ${t.minExecutedBps} BETWEEN 0 AND 10000
    AND ${t.franchiseBps} BETWEEN 0 AND 10000
    AND ${t.minMonths} BETWEEN 0 AND 120
    AND ${t.ktDecimals} BETWEEN 2 AND 6
    AND ${t.basePeriod} ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'
    AND (${t.contratoSubcontrataId} IS NULL) = (${t.parentFormulaId} IS NULL)
    AND (${t.parentFormulaId} IS NULL) = (${t.transferBps} IS NULL)
    AND (${t.transferBps} IS NULL OR ${t.transferBps} BETWEEN 1 AND 10000)
    AND (${t.activatedBy} IS NULL) = (${t.activatedAt} IS NULL)
    AND (${t.status} = 'borrador') = (${t.activatedBy} IS NULL AND ${t.cancelledBy} IS NULL)
    AND (${t.activatedBy} IS NULL OR ${t.activatedBy} <> ${t.createdBy})
    AND (${t.cancelledBy} IS NULL) = (${t.cancelledAt} IS NULL)
    AND (${t.cancelledBy} IS NULL) = (${t.cancelReason} IS NULL)
    AND (${t.status} = 'anulada') = (${t.cancelledBy} IS NOT NULL)`,
    ),
  ],
);

/**
 * Revisión de precios de una certificación (del cliente o de subcontrata):
 * foto del cálculo con sus índices. Se factura una vez o se anula.
 */
export const priceRevisions = pgTable(
  'price_revisions',
  {
    ...registro(),
    formulaId: uuid('formula_id')
      .notNull()
      .references(() => priceRevisionFormulas.id),
    projectId: uuid('project_id')
      .notNull()
      .references(() => projects.id),
    certificationId: uuid('certification_id').references(
      () => certifications.id,
    ),
    certSubcontrataId: uuid('cert_subcontrata_id').references(
      () => certificacionesSubcontrata.id,
    ),
    period: char('period', { length: 7 }).notNull(),
    previousCents: centimos('previous_cents').notNull(),
    cumulativeCents: centimos('cumulative_cents').notNull(),
    revisableCents: centimos('revisable_cents').notNull(),
    excludedCents: centimos('excluded_cents').notNull(),
    ktMicro: bigint('kt_micro', { mode: 'bigint' }).notNull(),
    /** Revisión del cliente; en un traslado, ya multiplicada por el traslado. */
    amountCents: centimos('amount_cents').notNull(),
    applies: boolean('applies').notNull(),
    reason: varchar('reason', { length: 20 }),
    /** [{ indice, coeficientePb, baseMicro, actualMicro, revision, definitivo }]. */
    indices: jsonb('indices')
      .notNull()
      .default(sql`'[]'::jsonb`),
    provisional: boolean('provisional').notNull(),
    status: varchar('status', { length: 10 }).notNull().default('calculada'),
    invoiceId: uuid('invoice_id').references(() => invoices.id),
    journalEntryId: uuid('journal_entry_id').references(
      () => journalEntries.id,
    ),
    invoicedBy: quien('invoiced_by'),
    invoicedAt: cuando('invoiced_at'),
    cancelledBy: quien('cancelled_by'),
    cancelledAt: cuando('cancelled_at'),
    cancelReason: varchar('cancel_reason', { length: 500 }),
  },
  (t) => [
    uniqueIndex('price_revisions_certification_unique')
      .on(t.companyId, t.certificationId)
      .where(sql`status <> 'anulada' AND certification_id IS NOT NULL`),
    uniqueIndex('price_revisions_cert_subcontrata_unique')
      .on(t.companyId, t.certSubcontrataId)
      .where(sql`status <> 'anulada' AND cert_subcontrata_id IS NOT NULL`),
    index('price_revisions_formula_idx').on(t.companyId, t.formulaId, t.period),
    check(
      'price_revisions_valid',
      sql`${t.version} > 0
    AND ${t.status} IN ('calculada', 'facturada', 'anulada')
    AND ${t.period} ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'
    AND (${t.certificationId} IS NULL) <> (${t.certSubcontrataId} IS NULL)
    AND ${t.revisableCents} >= 0 AND ${t.excludedCents} >= 0
    AND ${t.ktMicro} > 0
    AND ${t.applies} = (${t.reason} IS NULL)
    AND (${t.applies} OR (${t.amountCents} = 0 AND ${t.revisableCents} = 0))
    AND jsonb_typeof(${t.indices}) = 'array'
    AND (${t.status} = 'facturada') = (${t.invoiceId} IS NOT NULL)
    AND (${t.invoiceId} IS NULL) = (${t.journalEntryId} IS NULL)
    AND (${t.invoiceId} IS NULL) = (${t.invoicedBy} IS NULL)
    AND (${t.invoicedBy} IS NULL) = (${t.invoicedAt} IS NULL)
    AND (${t.invoicedBy} IS NULL OR ${t.invoicedBy} <> ${t.createdBy})
    AND (${t.invoiceId} IS NULL OR ${t.certificationId} IS NOT NULL)
    AND (${t.cancelledBy} IS NULL) = (${t.cancelledAt} IS NULL)
    AND (${t.cancelledBy} IS NULL) = (${t.cancelReason} IS NULL)
    AND (${t.status} = 'anulada') = (${t.cancelledBy} IS NOT NULL)`,
    ),
  ],
);

/**
 * Clasificación de contratista por grupo y subgrupo. Una nueva del mismo
 * grupo y subgrupo sustituye a la anterior, que queda como historia.
 */
export const contractorClassifications = pgTable(
  'contractor_classifications',
  {
    ...registro(),
    groupCode: char('group_code', { length: 1 }).notNull(),
    subgroup: smallint('subgroup').notNull(),
    category: smallint('category').notNull(),
    resolutionDate: date('resolution_date').notNull(),
    expiryDate: date('expiry_date').notNull(),
    reference: varchar('reference', { length: 60 }),
    supersededBy: uuid('superseded_by'),
    supersededAt: cuando('superseded_at'),
  },
  (t) => [
    uniqueIndex('contractor_classifications_current_unique')
      .on(t.companyId, t.groupCode, t.subgroup)
      .where(sql`superseded_at IS NULL`),
    check(
      'contractor_classifications_valid',
      sql`${t.version} > 0
    AND ${t.groupCode} ~ '^[A-K]$'
    AND ${t.subgroup} BETWEEN 1 AND 9
    AND ${t.category} BETWEEN 1 AND 6
    AND ${t.resolutionDate} <= ${t.expiryDate}
    AND (${t.supersededBy} IS NULL) = (${t.supersededAt} IS NULL)`,
    ),
  ],
);

/**
 * Intereses de demora reclamados a la Administración por una factura pagada
 * tarde. Se contabilizan (5720 a 7690) cuando se cobran.
 */
export const lateInterestClaims = pgTable(
  'late_interest_claims',
  {
    ...registro(),
    contratoObraId: uuid('contrato_obra_id')
      .notNull()
      .references(() => contratosObra.id),
    projectId: uuid('project_id')
      .notNull()
      .references(() => projects.id),
    invoiceId: uuid('invoice_id')
      .notNull()
      .references(() => invoices.id),
    principalCents: centimos('principal_cents').notNull(),
    certificationDate: date('certification_date').notNull(),
    dueDate: date('due_date').notNull(),
    paymentDate: date('payment_date').notNull(),
    rateBps: integer('rate_bps').notNull(),
    days: integer('days').notNull(),
    amountCents: centimos('amount_cents').notNull(),
    status: varchar('status', { length: 10 }).notNull().default('reclamada'),
    collectedBy: quien('collected_by'),
    collectedAt: cuando('collected_at'),
    collectionDate: date('collection_date'),
    journalEntryId: uuid('journal_entry_id').references(
      () => journalEntries.id,
    ),
    cancelledBy: quien('cancelled_by'),
    cancelledAt: cuando('cancelled_at'),
    cancelReason: varchar('cancel_reason', { length: 500 }),
    notes: text('notes'),
  },
  (t) => [
    uniqueIndex('late_interest_claims_invoice_unique')
      .on(t.companyId, t.invoiceId)
      .where(sql`status <> 'anulada'`),
    index('late_interest_claims_contrato_idx').on(
      t.companyId,
      t.contratoObraId,
    ),
    check(
      'late_interest_claims_valid',
      sql`${t.version} > 0
    AND ${t.status} IN ('reclamada', 'cobrada', 'anulada')
    AND ${t.principalCents} > 0
    AND ${t.rateBps} BETWEEN 1 AND 5000
    AND ${t.days} > 0
    AND ${t.amountCents} > 0
    AND ${t.certificationDate} <= ${t.dueDate}
    AND ${t.dueDate} < ${t.paymentDate}
    AND (${t.status} = 'cobrada') = (${t.journalEntryId} IS NOT NULL)
    AND (${t.journalEntryId} IS NULL) = (${t.collectedBy} IS NULL)
    AND (${t.collectedBy} IS NULL) = (${t.collectedAt} IS NULL)
    AND (${t.collectedBy} IS NULL) = (${t.collectionDate} IS NULL)
    AND (${t.collectedBy} IS NULL OR ${t.collectedBy} <> ${t.createdBy})
    AND (${t.cancelledBy} IS NULL) = (${t.cancelledAt} IS NULL)
    AND (${t.cancelledBy} IS NULL) = (${t.cancelReason} IS NULL)
    AND (${t.status} = 'anulada') = (${t.cancelledBy} IS NOT NULL)`,
    ),
  ],
);
