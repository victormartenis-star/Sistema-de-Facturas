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
import { bankAccounts, companies, journalEntries, users } from './schema';

/* ─── Opción 3 · Tramo 1 (0110): revaloración de saldos en divisa al cierre ─── */

/**
 * Tipo de cambio de cierre de una moneda en un mes (unidades de divisa por
 * 1 EUR, escala 6, convención BCE). Uno por empresa, mes y moneda; se corrige
 * con `If-Match` mientras el mes no tenga una revaloración aprobada.
 */
export const fxClosingRates = pgTable(
  'fx_closing_rates',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id),
    year: smallint('year').notNull(),
    month: smallint('month').notNull(),
    currency: varchar('currency', { length: 3 }).notNull(),
    rate: numeric('rate', { precision: 14, scale: 6 }).notNull(),
    source: varchar('source', { length: 120 }),
    setBy: uuid('set_by')
      .notNull()
      .references(() => users.id),
    version: integer('version').notNull().default(1),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    uniqueIndex('fx_closing_rates_unique').on(
      t.companyId,
      t.year,
      t.month,
      t.currency,
    ),
    check(
      'fx_closing_rates_valores',
      sql`${t.month} BETWEEN 1 AND 12 AND ${t.year} BETWEEN 2000 AND 2100
        AND ${t.currency} ~ '^[A-Z]{3}$' AND ${t.currency} <> 'EUR'
        AND ${t.rate} > 0 AND ${t.version} > 0`,
    ),
  ],
);

/**
 * Revaloración de los saldos de las cuentas bancarias en divisa a fin de mes
 * (Foreign Currency Valuation contabilizada). `borrador` → `aprobada`
 * (asiento a fin de mes 5720 ↔ 7680 / 6680 y contra-asiento el día 1 del mes
 * siguiente, en la misma transacción) o `anulada` (solo desde borrador). Una
 * viva por empresa y mes.
 */
export const fxRevaluations = pgTable(
  'fx_revaluations',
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
    gainCents: bigint('gain_cents', { mode: 'bigint' }).notNull(),
    lossCents: bigint('loss_cents', { mode: 'bigint' }).notNull(),
    netCents: bigint('net_cents', { mode: 'bigint' }).notNull(),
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
    uniqueIndex('fx_revaluations_viva_unique')
      .on(t.companyId, t.year, t.month)
      .where(sql`${t.status} IN ('borrador', 'aprobada')`),
    index('fx_revaluations_company_periodo_idx').on(
      t.companyId,
      t.year,
      t.month,
    ),
    check(
      'fx_revaluations_estado',
      sql`${t.month} BETWEEN 1 AND 12 AND ${t.year} BETWEEN 2000 AND 2100
        AND ${t.status} IN ('borrador', 'aprobada', 'anulada')
        AND ${t.gainCents} >= 0 AND ${t.lossCents} >= 0
        AND ${t.gainCents} + ${t.lossCents} > 0
        AND ${t.netCents} = ${t.gainCents} - ${t.lossCents}
        AND ${t.linesCount} > 0 AND ${t.version} > 0
        AND ${t.reversalDate} > ${t.cutOffDate}
        AND (${t.status} = 'aprobada') = (${t.approvedAt} IS NOT NULL AND ${t.approvedBy} IS NOT NULL
          AND ${t.journalEntryId} IS NOT NULL AND ${t.reversalEntryId} IS NOT NULL)
        AND (${t.status} = 'anulada') = (${t.cancelledAt} IS NOT NULL AND ${t.cancelReason} IS NOT NULL)`,
    ),
  ],
);

/**
 * Cuenta bancaria revalorada (céntimos): saldo en divisa al corte, su
 * contravalor histórico (suma de contravalores al importar), el contravalor al
 * tipo de cierre y la diferencia (+ 7680, − 6680). Solo cuentas con
 * diferencia distinta de cero.
 */
export const fxRevaluationLines = pgTable(
  'fx_revaluation_lines',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id),
    revaluationId: uuid('revaluation_id')
      .notNull()
      .references(() => fxRevaluations.id),
    position: integer('position').notNull(),
    bankAccountId: uuid('bank_account_id')
      .notNull()
      .references(() => bankAccounts.id),
    currency: varchar('currency', { length: 3 }).notNull(),
    foreignBalanceCents: bigint('foreign_balance_cents', {
      mode: 'bigint',
    }).notNull(),
    bookEurCents: bigint('book_eur_cents', { mode: 'bigint' }).notNull(),
    rate: numeric('rate', { precision: 14, scale: 6 }).notNull(),
    valuedEurCents: bigint('valued_eur_cents', { mode: 'bigint' }).notNull(),
    differenceCents: bigint('difference_cents', { mode: 'bigint' }).notNull(),
    account: varchar('account', { length: 10 }).notNull(),
  },
  (t) => [
    uniqueIndex('fx_revaluation_lines_pos_unique').on(
      t.revaluationId,
      t.position,
    ),
    uniqueIndex('fx_revaluation_lines_cuenta_unique').on(
      t.revaluationId,
      t.bankAccountId,
    ),
    index('fx_revaluation_lines_company_cuenta_idx').on(
      t.companyId,
      t.bankAccountId,
    ),
    check(
      'fx_revaluation_lines_valores',
      sql`${t.position} > 0 AND ${t.currency} ~ '^[A-Z]{3}$'
        AND ${t.currency} <> 'EUR' AND ${t.rate} > 0
        AND ${t.differenceCents} = ${t.valuedEurCents} - ${t.bookEurCents}
        AND ${t.differenceCents} <> 0
        AND ${t.account} = CASE WHEN ${t.differenceCents} > 0 THEN '7680' ELSE '6680' END`,
    ),
  ],
);

export type FxClosingRate = typeof fxClosingRates.$inferSelect;
export type FxRevaluation = typeof fxRevaluations.$inferSelect;
export type FxRevaluationLine = typeof fxRevaluationLines.$inferSelect;
