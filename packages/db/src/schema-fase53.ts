import { sql } from 'drizzle-orm';
import {
  char,
  check,
  date,
  foreignKey,
  index,
  integer,
  jsonb,
  pgEnum,
  pgTable,
  smallint,
  timestamp,
  uniqueIndex,
  uuid,
  varchar,
} from 'drizzle-orm/pg-core';
import { companies, journalEntries, ledgerAccounts, users } from './schema';

/** Plantilla elegida por empresa; las cuentas se copian al mayor, no se comparten. */
export const chartTemplates = pgTable(
  'chart_templates',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id),
    code: varchar('code', { length: 16 }).notNull(),
    version: integer('version').notNull().default(1),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    uniqueIndex('chart_templates_company_code_unique').on(t.companyId, t.code),
    check('chart_templates_version_positive', sql`${t.version} > 0`),
  ],
);

export const accountMappings = pgTable(
  'account_mappings',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id),
    externalCode: varchar('external_code', { length: 12 }).notNull(),
    accountId: uuid('account_id').notNull(),
    version: integer('version').notNull().default(1),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    uniqueIndex('account_mappings_company_external_unique').on(
      t.companyId,
      t.externalCode,
    ),
    foreignKey({
      name: 'account_mappings_account_empresa_fk',
      columns: [t.companyId, t.accountId],
      foreignColumns: [ledgerAccounts.companyId, ledgerAccounts.id],
    }),
    check('account_mappings_version_positive', sql`${t.version} > 0`),
  ],
);

export const ledgerAccountVersions = pgTable(
  'ledger_account_versions',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id),
    accountId: uuid('account_id').notNull(),
    version: integer('version').notNull(),
    effectiveFrom: date('effective_from').notNull(),
    snapshot: jsonb('snapshot').$type<Record<string, unknown>>().notNull(),
    changedBy: uuid('changed_by')
      .notNull()
      .references(() => users.id),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    uniqueIndex('ledger_account_versions_company_account_version_unique').on(
      t.companyId,
      t.accountId,
      t.version,
    ),
    foreignKey({
      name: 'ledger_account_versions_account_empresa_fk',
      columns: [t.companyId, t.accountId],
      foreignColumns: [ledgerAccounts.companyId, ledgerAccounts.id],
    }),
    check('ledger_account_versions_version_positive', sql`${t.version} > 0`),
  ],
);

export const historicalImportStatusEnum = pgEnum('historical_import_status', [
  'borrador',
  'confirmado',
]);

/** Una foto mensual por empresa. El JSON contiene importes decimales como texto. */
export const historicalImports = pgTable(
  'historical_imports',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id),
    fiscalYear: smallint('fiscal_year').notNull(),
    month: smallint('month').notNull(),
    sourceHash: char('source_hash', { length: 64 }).notNull(),
    rows: jsonb('rows')
      .$type<{ cuentaExterna: string; debe: string; haber: string }[]>()
      .notNull(),
    status: historicalImportStatusEnum('status').notNull().default('borrador'),
    preparedBy: uuid('prepared_by')
      .notNull()
      .references(() => users.id),
    confirmedBy: uuid('confirmed_by').references(() => users.id),
    journalEntryId: uuid('journal_entry_id'),
    version: integer('version').notNull().default(1),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
    confirmedAt: timestamp('confirmed_at', { withTimezone: true }),
  },
  (t) => [
    uniqueIndex('historical_imports_company_period_unique').on(
      t.companyId,
      t.fiscalYear,
      t.month,
    ),
    index('historical_imports_company_hash_idx').on(t.companyId, t.sourceHash),
    foreignKey({
      name: 'historical_imports_entry_empresa_fk',
      columns: [t.companyId, t.journalEntryId],
      foreignColumns: [journalEntries.companyId, journalEntries.id],
    }),
    check(
      'historical_imports_year_range',
      sql`${t.fiscalYear} BETWEEN 2024 AND 2026`,
    ),
    check('historical_imports_month_range', sql`${t.month} BETWEEN 1 AND 12`),
    check('historical_imports_version_positive', sql`${t.version} > 0`),
    check(
      'historical_imports_hash_hex',
      sql`${t.sourceHash} ~ '^[0-9a-f]{64}$'`,
    ),
  ],
);

export type HistoricalImport = typeof historicalImports.$inferSelect;
