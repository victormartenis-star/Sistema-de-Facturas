import { sql } from 'drizzle-orm';
import {
  bigint,
  boolean,
  check,
  date,
  foreignKey,
  index,
  integer,
  pgTable,
  timestamp,
  uniqueIndex,
  uuid,
  varchar,
} from 'drizzle-orm/pg-core';
import {
  companies,
  contacts,
  invoices,
  paymentMilestones,
  users,
} from './schema';

// Fase 55. La fecha de efecto conserva el histórico sin sustituir el pacto
// de una factura anterior por el plazo por defecto de la ficha del tercero.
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

export const paymentTermsAgreed = pgTable(
  'payment_terms_agreed',
  {
    ...registro(),
    contactId: uuid('contact_id').notNull(),
    effectiveFrom: date('effective_from').notNull(),
    termDays: integer('term_days').notNull(),
    reference: varchar('reference', { length: 240 }).notNull(),
  },
  (t) => [
    foreignKey({
      name: 'payment_terms_agreed_contact_fk',
      columns: [t.companyId, t.contactId],
      foreignColumns: [contacts.companyId, contacts.id],
    }),
    uniqueIndex('payment_terms_agreed_effective_unique').on(
      t.companyId,
      t.contactId,
      t.effectiveFrom,
    ),
    check(
      'payment_terms_agreed_valid',
      sql`${t.version} > 0 AND ${t.termDays} BETWEEN 0 AND 60 AND length(btrim(${t.reference})) > 0`,
    ),
  ],
);

// La oferta captura el pendiente y el vencimiento usados al simular.
// Aceptarla no liquida la deuda ni sustituye la aprobación de pagos.
export const earlyPaymentOffers = pgTable(
  'early_payment_offers',
  {
    ...registro(),
    contactId: uuid('contact_id').notNull(),
    invoiceId: uuid('invoice_id').notNull(),
    milestoneId: uuid('milestone_id').notNull(),
    nominalCents: bigint('nominal_cents', { mode: 'bigint' }).notNull(),
    dueDate: date('due_date').notNull(),
    paymentDate: date('payment_date').notNull(),
    discountBps: integer('discount_bps').notNull(),
    financingBps: integer('financing_bps').notNull(),
    status: varchar('status', { length: 12 }).notNull().default('propuesta'),
    reviewedBy: uuid('reviewed_by').references(() => users.id),
    reviewedAt: timestamp('reviewed_at', { withTimezone: true }),
  },
  (t) => [
    foreignKey({
      name: 'early_payment_offers_contact_fk',
      columns: [t.companyId, t.contactId],
      foreignColumns: [contacts.companyId, contacts.id],
    }),
    foreignKey({
      name: 'early_payment_offers_invoice_fk',
      columns: [t.companyId, t.contactId, t.invoiceId],
      foreignColumns: [invoices.companyId, invoices.contactId, invoices.id],
    }),
    foreignKey({
      name: 'early_payment_offers_milestone_fk',
      columns: [t.companyId, t.invoiceId, t.milestoneId],
      foreignColumns: [
        paymentMilestones.companyId,
        paymentMilestones.invoiceId,
        paymentMilestones.id,
      ],
    }),
    uniqueIndex('early_payment_offers_active_unique')
      .on(t.companyId, t.milestoneId)
      .where(sql`${t.status} IN ('propuesta', 'aceptada')`),
    index('early_payment_offers_company_contact_idx').on(
      t.companyId,
      t.contactId,
      t.paymentDate,
    ),
    check(
      'early_payment_offers_valid',
      sql`${t.version} > 0 AND ${t.nominalCents} > 0
    AND ${t.paymentDate} < ${t.dueDate} AND ${t.discountBps} BETWEEN 1 AND 9999
    AND ${t.financingBps} BETWEEN 0 AND 10000
    AND round(${t.nominalCents}::numeric * ${t.discountBps} / 10000) BETWEEN 1 AND ${t.nominalCents} - 1`,
    ),
    check(
      'early_payment_offers_review',
      sql`
    (${t.status} = 'propuesta' AND ${t.reviewedBy} IS NULL AND ${t.reviewedAt} IS NULL)
    OR (${t.status} IN ('aceptada','rechazada','anulada') AND ${t.reviewedBy} IS NOT NULL AND ${t.reviewedAt} IS NOT NULL
      AND (${t.status} <> 'aceptada' OR ${t.createdBy} <> ${t.reviewedBy}))`,
    ),
  ],
);

// Solo parámetros. El saldo se reconstruye al corte desde el mayor y la cartera.
export const liquidityScenarios = pgTable(
  'liquidity_scenarios',
  {
    ...registro(),
    contactId: uuid('contact_id'),
    name: varchar('name', { length: 120 }).notNull(),
    cutoffDate: date('cutoff_date').notNull(),
    targetPmpDays: integer('target_pmp_days').notNull(),
    pmcDelayDays: integer('pmc_delay_days').notNull(),
    releaseRetentions: boolean('release_retentions').notNull(),
  },
  (t) => [
    foreignKey({
      name: 'liquidity_scenarios_contact_fk',
      columns: [t.companyId, t.contactId],
      foreignColumns: [contacts.companyId, contacts.id],
    }),
    index('liquidity_scenarios_company_cutoff_idx').on(
      t.companyId,
      t.cutoffDate,
      t.contactId,
    ),
    check(
      'liquidity_scenarios_valid',
      sql`${t.version} > 0 AND length(btrim(${t.name})) > 0
    AND ${t.targetPmpDays} BETWEEN 0 AND 60 AND ${t.pmcDelayDays} BETWEEN 0 AND 365`,
    ),
  ],
);
