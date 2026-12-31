import { sql } from 'drizzle-orm';
import {
  bigint,
  check,
  date,
  index,
  integer,
  numeric,
  pgTable,
  smallint,
  timestamp,
  uniqueIndex,
  uuid,
  varchar,
} from 'drizzle-orm/pg-core';
import { companies, creditLines, journalEntries, users } from './schema';

/* ─── Opción 3 · Fase 38.1 (0111): devengo de intereses de pólizas al cierre ─── */

/**
 * Devengo a fin de mes de los intereses de pólizas de crédito aún no
 * liquidados por el banco. `borrador` → `aprobado` (asiento 6623 a 5270 a fin
 * de mes y contra-asiento el día 1 del mes siguiente, en la misma
 * transacción) o `anulado` (solo desde borrador). Uno vivo por empresa y mes.
 */
export const creditInterestAccruals = pgTable(
  'credit_interest_accruals',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id),
    year: smallint('year').notNull(),
    month: smallint('month').notNull(),
    status: varchar('status', { length: 10 }).notNull().default('borrador'),
    cutOffDate: date('cut_off_date').notNull(),
    reversalDate: date('reversal_date').notNull(),
    dayBasis: smallint('day_basis').notNull().default(360),
    totalCents: bigint('total_cents', { mode: 'bigint' }).notNull(),
    linesCount: integer('lines_count').notNull(),
    journalEntryId: uuid('journal_entry_id').references(
      () => journalEntries.id,
    ),
    reversalEntryId: uuid('reversal_entry_id').references(
      () => journalEntries.id,
    ),
    preparedBy: uuid('prepared_by')
      .notNull()
      .references(() => users.id),
    approvedBy: uuid('approved_by').references(() => users.id),
    approvedAt: timestamp('approved_at', { withTimezone: true }),
    cancelledBy: uuid('cancelled_by').references(() => users.id),
    cancelledAt: timestamp('cancelled_at', { withTimezone: true }),
    cancelReason: varchar('cancel_reason', { length: 500 }),
    version: integer('version').notNull().default(1),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    uniqueIndex('credit_interest_accruals_vivo_unique')
      .on(t.companyId, t.year, t.month)
      .where(sql`${t.status} IN ('borrador', 'aprobado')`),
    index('credit_interest_accruals_company_periodo_idx').on(
      t.companyId,
      t.year,
      t.month,
    ),
    check(
      'credit_interest_accruals_estado',
      sql`${t.month} BETWEEN 1 AND 12 AND ${t.year} BETWEEN 2000 AND 2100
        AND ${t.status} IN ('borrador', 'aprobado', 'anulado')
        AND ${t.dayBasis} IN (360, 365)
        AND ${t.totalCents} > 0 AND ${t.linesCount} > 0 AND ${t.version} > 0
        AND ${t.reversalDate} > ${t.cutOffDate}
        AND (${t.status} = 'aprobado') = (${t.approvedAt} IS NOT NULL AND ${t.approvedBy} IS NOT NULL
          AND ${t.journalEntryId} IS NOT NULL AND ${t.reversalEntryId} IS NOT NULL)
        AND (${t.status} = 'anulado') = (${t.cancelledAt} IS NOT NULL AND ${t.cancelReason} IS NOT NULL)`,
    ),
  ],
);

/**
 * Póliza devengada (céntimos): periodo [desde, hasta) desde el último
 * periodo liquidado, números (Σ dispuesto × días), tipo pactado e importe.
 * Solo pólizas con cuota positiva.
 */
export const creditInterestAccrualLines = pgTable(
  'credit_interest_accrual_lines',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id),
    accrualId: uuid('accrual_id')
      .notNull()
      .references(() => creditInterestAccruals.id),
    position: integer('position').notNull(),
    creditLineId: uuid('credit_line_id')
      .notNull()
      .references(() => creditLines.id),
    periodFrom: date('period_from').notNull(),
    periodTo: date('period_to').notNull(),
    days: integer('days').notNull(),
    numbersCentsDays: bigint('numbers_cents_days', {
      mode: 'bigint',
    }).notNull(),
    ratePct: numeric('rate_pct', { precision: 6, scale: 3 }).notNull(),
    amountCents: bigint('amount_cents', { mode: 'bigint' }).notNull(),
  },
  (t) => [
    uniqueIndex('credit_interest_accrual_lines_pos_unique').on(
      t.accrualId,
      t.position,
    ),
    uniqueIndex('credit_interest_accrual_lines_poliza_unique').on(
      t.accrualId,
      t.creditLineId,
    ),
    index('credit_interest_accrual_lines_company_poliza_idx').on(
      t.companyId,
      t.creditLineId,
    ),
    check(
      'credit_interest_accrual_lines_valores',
      sql`${t.position} > 0 AND ${t.periodTo} > ${t.periodFrom}
        AND ${t.days} = (${t.periodTo} - ${t.periodFrom})
        AND ${t.numbersCentsDays} >= 0
        AND ${t.ratePct} BETWEEN 0 AND 100 AND ${t.amountCents} > 0`,
    ),
  ],
);

export type CreditInterestAccrual = typeof creditInterestAccruals.$inferSelect;
export type CreditInterestAccrualLine =
  typeof creditInterestAccrualLines.$inferSelect;
