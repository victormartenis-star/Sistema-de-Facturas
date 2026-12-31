import { sql } from 'drizzle-orm';
import {
  bigint,
  check,
  index,
  integer,
  jsonb,
  pgTable,
  timestamp,
  uniqueIndex,
  uuid,
  varchar,
} from 'drizzle-orm/pg-core';
import { companies, journalEntries, journalEntryLines, users } from './schema';

export const abcRuns = pgTable(
  'abc_runs',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id),
    sourceLineId: uuid('source_line_id')
      .notNull()
      .references(() => journalEntryLines.id),
    period: varchar('period', { length: 7 }).notNull(),
    status: varchar('status', { length: 16 })
      .$type<'simulado' | 'contabilizado' | 'revertido'>()
      .notNull()
      .default('simulado'),
    version: integer('version').notNull().default(1),
    sourceCents: bigint('source_cents', { mode: 'bigint' }).notNull(),
    input: jsonb('input').notNull(),
    result: jsonb('result').notNull(),
    journalEntryId: uuid('journal_entry_id').references(
      () => journalEntries.id,
    ),
    reversalEntryId: uuid('reversal_entry_id').references(
      () => journalEntries.id,
    ),
    createdBy: uuid('created_by')
      .notNull()
      .references(() => users.id),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    index('abc_runs_company_period_idx').on(t.companyId, t.period, t.id),
    uniqueIndex('abc_runs_source_posted_uq')
      .on(t.companyId, t.sourceLineId)
      .where(sql`${t.status} = 'contabilizado'`),
    uniqueIndex('abc_runs_entry_uq').on(t.journalEntryId),
    check('abc_runs_version_positive', sql`${t.version} > 0`),
    check('abc_runs_source_positive', sql`${t.sourceCents} > 0`),
    check(
      'abc_runs_period_valid',
      sql`${t.period} ~ '^[1-9][0-9]{3}-(0[1-9]|1[0-2])$'`,
    ),
    check(
      'abc_runs_state_links',
      sql`
      (${t.status} = 'simulado' and ${t.journalEntryId} is null and ${t.reversalEntryId} is null)
      or (${t.status} = 'contabilizado' and ${t.journalEntryId} is not null and ${t.reversalEntryId} is null)
      or (${t.status} = 'revertido' and ${t.journalEntryId} is not null and ${t.reversalEntryId} is not null)
    `,
    ),
  ],
);

export const copaReconciliations = pgTable(
  'copa_reconciliations',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id),
    period: varchar('period', { length: 7 }).notNull(),
    result: jsonb('result').notNull(),
    createdBy: uuid('created_by')
      .notNull()
      .references(() => users.id),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    index('copa_reconciliation_company_period_idx').on(
      t.companyId,
      t.period,
      t.createdAt,
    ),
    check(
      'copa_reconciliation_period_valid',
      sql`${t.period} ~ '^[1-9][0-9]{3}-(0[1-9]|1[0-2])$'`,
    ),
  ],
);
