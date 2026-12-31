import { sql } from 'drizzle-orm';
import {
  bigint,
  boolean,
  check,
  date,
  index,
  integer,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
  varchar,
} from 'drizzle-orm/pg-core';
import {
  bankAccounts,
  companies,
  contacts,
  invoices,
  paymentMilestones,
  projects,
  sepaRemittances,
  users,
} from './schema';

/* ───── Opción 1 (0104): propuestas y remesas de pagos automatizadas por obra ───── */

/**
 * Bloqueo de pago a un proveedor: global, de una obra o de una factura
 * (cumplimiento CAE/PRL, discrepancia, embargo o decisión manual). Mientras
 * esté activo, sus vencimientos no entran en propuestas ni se materializan.
 */
export const supplierPaymentHolds = pgTable(
  'supplier_payment_holds',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id),
    contactId: uuid('contact_id')
      .notNull()
      .references(() => contacts.id),
    projectId: uuid('project_id').references(() => projects.id),
    invoiceId: uuid('invoice_id').references(() => invoices.id),
    reasonKind: varchar('reason_kind', { length: 20 }).notNull(),
    reason: varchar('reason', { length: 240 }).notNull(),
    status: varchar('status', { length: 10 }).notNull().default('activo'),
    createdBy: uuid('created_by').references(() => users.id),
    releasedBy: uuid('released_by').references(() => users.id),
    releasedAt: timestamp('released_at', { withTimezone: true }),
    releaseReason: varchar('release_reason', { length: 240 }),
    version: integer('version').notNull().default(1),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    index('supplier_payment_holds_company_contact_idx')
      .on(t.companyId, t.contactId)
      .where(sql`${t.status} = 'activo'`),
    check(
      'supplier_payment_holds_estado',
      sql`${t.reasonKind} IN ('cumplimiento', 'discrepancia', 'embargo', 'manual') AND ${t.status} IN ('activo', 'levantado') AND (${t.status} = 'levantado') = (${t.releasedAt} IS NOT NULL AND ${t.releaseReason} IS NOT NULL) AND ${t.version} > 0`,
    ),
  ],
);

/**
 * Propuesta de pagos a proveedores de una obra: vencimientos hasta una fecha
 * de corte, priorizados por criterio y acotados por un límite de tesorería
 * (céntimos). Flujo: borrador → aprobada (otra persona) → remesada (remesa
 * de pagos de la obra) | anulada.
 */
export const paymentProposals = pgTable(
  'payment_proposals',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id),
    projectId: uuid('project_id')
      .notNull()
      .references(() => projects.id),
    number: varchar('number', { length: 20 }).notNull(),
    bankAccountId: uuid('bank_account_id')
      .notNull()
      .references(() => bankAccounts.id),
    cutoffDate: date('cutoff_date').notNull(),
    executionDate: date('execution_date').notNull(),
    criterion: varchar('criterion', { length: 20 }).notNull(),
    /** Límite de tesorería de la propuesta; null = sin límite. */
    limitCents: bigint('limit_cents', { mode: 'bigint' }),
    selectedCents: bigint('selected_cents', { mode: 'bigint' }).notNull(),
    selectedCount: integer('selected_count').notNull(),
    status: varchar('status', { length: 12 }).notNull().default('borrador'),
    remittanceId: uuid('remittance_id').references(() => sepaRemittances.id),
    memo: varchar('memo', { length: 100 }),
    createdBy: uuid('created_by').references(() => users.id),
    approvedBy: uuid('approved_by').references(() => users.id),
    approvedAt: timestamp('approved_at', { withTimezone: true }),
    remittedAt: timestamp('remitted_at', { withTimezone: true }),
    cancelReason: varchar('cancel_reason', { length: 240 }),
    version: integer('version').notNull().default(1),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    uniqueIndex('payment_proposals_company_number_unique').on(
      t.companyId,
      t.number,
    ),
    index('payment_proposals_company_project_idx').on(
      t.companyId,
      t.projectId,
      t.status,
    ),
    uniqueIndex('payment_proposals_remittance_unique')
      .on(t.remittanceId)
      .where(sql`${t.remittanceId} IS NOT NULL`),
    check(
      'payment_proposals_importes',
      sql`${t.selectedCents} >= 0 AND ${t.selectedCount} >= 0 AND (${t.limitCents} IS NULL OR (${t.limitCents} > 0 AND ${t.selectedCents} <= ${t.limitCents}))`,
    ),
    check(
      'payment_proposals_estado',
      sql`${t.criterion} IN ('vencimiento', 'menor_importe', 'mayor_importe') AND ${t.status} IN ('borrador', 'aprobada', 'remesada', 'anulada') AND (${t.status} IN ('aprobada', 'remesada')) = (${t.approvedAt} IS NOT NULL) AND (${t.status} = 'remesada') = (${t.remittanceId} IS NOT NULL) AND (${t.status} = 'anulada') = (${t.cancelReason} IS NOT NULL) AND ${t.version} > 0`,
    ),
  ],
);

/**
 * Vencimiento evaluado por la propuesta: incluido o excluido con su motivo
 * (`remesado`, `en_propuesta`, `bloqueado`, `sin_iban`, `obra_compartida`,
 * `sin_saldo` o `manual`). Importes en céntimos.
 */
export const paymentProposalLines = pgTable(
  'payment_proposal_lines',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id),
    proposalId: uuid('proposal_id')
      .notNull()
      .references(() => paymentProposals.id, { onDelete: 'cascade' }),
    position: integer('position').notNull(),
    milestoneId: uuid('milestone_id')
      .notNull()
      .references(() => paymentMilestones.id),
    invoiceId: uuid('invoice_id')
      .notNull()
      .references(() => invoices.id),
    contactId: uuid('contact_id')
      .notNull()
      .references(() => contacts.id),
    dueDate: date('due_date').notNull(),
    pendingCents: bigint('pending_cents', { mode: 'bigint' }).notNull(),
    included: boolean('included').notNull(),
    exclusionReason: varchar('exclusion_reason', { length: 20 }),
    holdId: uuid('hold_id').references(() => supplierPaymentHolds.id),
    note: text('note'),
  },
  (t) => [
    uniqueIndex('payment_proposal_lines_milestone_unique').on(
      t.proposalId,
      t.milestoneId,
    ),
    uniqueIndex('payment_proposal_lines_position_unique').on(
      t.proposalId,
      t.position,
    ),
    index('payment_proposal_lines_company_milestone_idx').on(
      t.companyId,
      t.milestoneId,
    ),
    check(
      'payment_proposal_lines_motivo',
      sql`${t.pendingCents} > 0 AND ${t.position} > 0 AND (${t.included}) = (${t.exclusionReason} IS NULL) AND (${t.exclusionReason} IS NULL OR ${t.exclusionReason} IN ('remesado', 'en_propuesta', 'bloqueado', 'sin_iban', 'obra_compartida', 'sin_saldo', 'manual'))`,
    ),
  ],
);

export type SupplierPaymentHold = typeof supplierPaymentHolds.$inferSelect;
export type PaymentProposal = typeof paymentProposals.$inferSelect;
export type PaymentProposalLine = typeof paymentProposalLines.$inferSelect;
