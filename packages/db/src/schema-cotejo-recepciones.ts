import { sql } from 'drizzle-orm';
import {
  bigint,
  check,
  index,
  pgTable,
  primaryKey,
  uuid,
} from 'drizzle-orm/pg-core';
import { companies, goodsReceiptLines, invoiceLines } from './schema';

export const purchaseReceiptMatches = pgTable(
  'purchase_receipt_matches',
  {
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id),
    invoiceLineId: uuid('invoice_line_id')
      .notNull()
      .references(() => invoiceLines.id),
    receiptLineId: uuid('receipt_line_id')
      .notNull()
      .references(() => goodsReceiptLines.id),
    quantityMilli: bigint('quantity_milli', { mode: 'bigint' }).notNull(),
    receivedCents: bigint('received_cents', { mode: 'bigint' }).notNull(),
    invoiceCents: bigint('invoice_cents', { mode: 'bigint' }).notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.invoiceLineId, t.receiptLineId] }),
    index('purchase_receipt_matches_receipt_idx').on(
      t.companyId,
      t.receiptLineId,
    ),
    check(
      'purchase_receipt_matches_positive',
      sql`${t.quantityMilli} > 0 AND ${t.receivedCents} >= 0 AND ${t.invoiceCents} >= 0`,
    ),
  ],
);
