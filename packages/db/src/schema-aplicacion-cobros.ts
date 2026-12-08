import { sql } from 'drizzle-orm';
import {
  bigint,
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
  bankTransactions,
  companies,
  contacts,
  invoices,
  paymentMilestones,
  paymentSettlements,
  projects,
  thirdPartyAdvances,
  users,
} from './schema';

/* ──────────── Opción 1 (0102): aplicación de cobros (cash application) ──────────── */

/**
 * Cobro recibido de un cliente y su aplicación a vencimientos. Importes en
 * céntimos: `amount` = aplicado + remanente; las diferencias admitidas
 * (comisiones descontadas por el cliente) se liquidan aparte y no salen del
 * importe recibido. El remanente queda como anticipo de cliente al aplicar.
 */
export const cashReceipts = pgTable(
  'cash_receipts',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id),
    contactId: uuid('contact_id')
      .notNull()
      .references(() => contacts.id),
    /** Obra del cobro (opcional): todas las asignaciones deben imputar a ella. */
    projectId: uuid('project_id').references(() => projects.id),
    bankAccountId: uuid('bank_account_id')
      .notNull()
      .references(() => bankAccounts.id),
    /** Movimiento bancario (Norma 43) que origina el cobro, si existe. */
    bankTransactionId: uuid('bank_transaction_id').references(
      () => bankTransactions.id,
    ),
    receivedOn: date('received_on').notNull(),
    amountCents: bigint('amount_cents', { mode: 'bigint' }).notNull(),
    allocatedCents: bigint('allocated_cents', { mode: 'bigint' }).notNull(),
    differenceCents: bigint('difference_cents', { mode: 'bigint' }).notNull(),
    unappliedCents: bigint('unapplied_cents', { mode: 'bigint' }).notNull(),
    status: varchar('status', { length: 10 }).notNull().default('borrador'),
    advanceId: uuid('advance_id').references(() => thirdPartyAdvances.id),
    reference: varchar('reference', { length: 80 }),
    notes: text('notes'),
    createdBy: uuid('created_by').references(() => users.id),
    appliedBy: uuid('applied_by').references(() => users.id),
    appliedAt: timestamp('applied_at', { withTimezone: true }),
    reversedBy: uuid('reversed_by').references(() => users.id),
    reversedAt: timestamp('reversed_at', { withTimezone: true }),
    reversalReason: varchar('reversal_reason', { length: 240 }),
    version: integer('version').notNull().default(1),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    index('cash_receipts_company_status_idx').on(t.companyId, t.status),
    index('cash_receipts_company_contact_idx').on(t.companyId, t.contactId),
    index('cash_receipts_company_project_idx')
      .on(t.companyId, t.projectId)
      .where(sql`${t.projectId} IS NOT NULL`),
    uniqueIndex('cash_receipts_bank_transaction_live_unique')
      .on(t.bankTransactionId)
      .where(
        sql`${t.bankTransactionId} IS NOT NULL AND ${t.status} IN ('borrador', 'aplicado')`,
      ),
    uniqueIndex('cash_receipts_advance_unique')
      .on(t.advanceId)
      .where(sql`${t.advanceId} IS NOT NULL`),
    check(
      'cash_receipts_importes',
      sql`${t.amountCents} > 0 AND ${t.allocatedCents} >= 0 AND ${t.differenceCents} >= 0 AND ${t.unappliedCents} >= 0 AND ${t.amountCents} = ${t.allocatedCents} + ${t.unappliedCents}`,
    ),
    check(
      'cash_receipts_estado',
      sql`${t.status} IN ('borrador', 'aplicado', 'revertido', 'anulado') AND (${t.status} IN ('borrador', 'anulado') OR ${t.appliedAt} IS NOT NULL) AND (${t.status} = 'revertido') = (${t.reversedAt} IS NOT NULL AND ${t.reversalReason} IS NOT NULL) AND (${t.status} IN ('borrador', 'anulado') OR ${t.unappliedCents} = 0 OR ${t.advanceId} IS NOT NULL)`,
    ),
    check('cash_receipts_version', sql`${t.version} > 0`),
  ],
);

/** Asignación de un cobro a un vencimiento: importe cobrado + diferencia admitida. */
export const cashReceiptAllocations = pgTable(
  'cash_receipt_allocations',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id),
    receiptId: uuid('receipt_id')
      .notNull()
      .references(() => cashReceipts.id, { onDelete: 'cascade' }),
    position: integer('position').notNull(),
    milestoneId: uuid('milestone_id')
      .notNull()
      .references(() => paymentMilestones.id),
    invoiceId: uuid('invoice_id')
      .notNull()
      .references(() => invoices.id),
    /** Obra a la que imputa la factura (trazabilidad); null si son varias. */
    projectId: uuid('project_id').references(() => projects.id),
    amountCents: bigint('amount_cents', { mode: 'bigint' }).notNull(),
    differenceCents: bigint('difference_cents', { mode: 'bigint' }).notNull(),
    settlementId: uuid('settlement_id').references(() => paymentSettlements.id),
    differenceSettlementId: uuid('difference_settlement_id').references(
      () => paymentSettlements.id,
    ),
  },
  (t) => [
    uniqueIndex('cash_receipt_allocations_milestone_unique').on(
      t.receiptId,
      t.milestoneId,
    ),
    uniqueIndex('cash_receipt_allocations_position_unique').on(
      t.receiptId,
      t.position,
    ),
    index('cash_receipt_allocations_company_milestone_idx').on(
      t.companyId,
      t.milestoneId,
    ),
    check(
      'cash_receipt_allocations_importes',
      sql`${t.amountCents} >= 0 AND ${t.differenceCents} >= 0 AND ${t.amountCents} + ${t.differenceCents} > 0 AND ${t.position} > 0`,
    ),
  ],
);

export type CashReceipt = typeof cashReceipts.$inferSelect;
export type CashReceiptAllocation = typeof cashReceiptAllocations.$inferSelect;
