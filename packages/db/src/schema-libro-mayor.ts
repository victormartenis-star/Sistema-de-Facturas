import { sql } from 'drizzle-orm';
import {
  bigint,
  boolean,
  char,
  check,
  foreignKey,
  index,
  integer,
  pgEnum,
  pgTable,
  pgView,
  smallint,
  timestamp,
  uniqueIndex,
  uuid,
  varchar,
} from 'drizzle-orm/pg-core';
import { companies, ledgerAccounts, users } from './schema';

/* ─── Opción 4 · Tramo 53.0 (0118): blindaje del libro mayor y libros oficiales ─── */

/**
 * Saldos mensuales precalculados (ADR-F2, aceptada el 11-dic-2026) por
 * empresa, ejercicio, período y cuenta, en céntimos. Período 0 = apertura,
 * 1–12 = meses, 13 = regularización y cierre. Los mantiene el servicio
 * contable en la misma transacción que el asiento (el contra-asiento suma
 * sus importes opuestos) y se verifican por reconstrucción desde el mayor
 * (`POST /contabilidad/saldos/verificar`). No se editan a mano.
 */
export const ledgerBalancesMonthly = pgTable(
  'ledger_balances_monthly',
  {
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id),
    fiscalYear: smallint('fiscal_year').notNull(),
    month: smallint('month').notNull(),
    accountId: uuid('account_id').notNull(),
    debitCents: bigint('debit_cents', { mode: 'bigint' })
      .notNull()
      .default(sql`0`),
    creditCents: bigint('credit_cents', { mode: 'bigint' })
      .notNull()
      .default(sql`0`),
    linesCount: integer('lines_count').notNull().default(0),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    uniqueIndex('ledger_balances_monthly_unique').on(
      t.companyId,
      t.fiscalYear,
      t.month,
      t.accountId,
    ),
    index('ledger_balances_monthly_company_account_idx').on(
      t.companyId,
      t.accountId,
      t.fiscalYear,
    ),
    foreignKey({
      name: 'ledger_balances_monthly_account_empresa_fk',
      columns: [t.companyId, t.accountId],
      foreignColumns: [ledgerAccounts.companyId, ledgerAccounts.id],
    }),
    check(
      'ledger_balances_monthly_month_range',
      sql`${t.month} BETWEEN 0 AND 13`,
    ),
    check(
      'ledger_balances_monthly_no_negativos',
      sql`${t.debitCents} >= 0 AND ${t.creditCents} >= 0 AND ${t.linesCount} >= 0`,
    ),
  ],
);

export type LedgerBalanceMonthly = typeof ledgerBalancesMonthly.$inferSelect;

/**
 * Fase 54. Solo para consultas por obra o centro: el saldo precalculado
 * de empresa no conserva estas dimensiones. Mismos meses que periodoSaldo
 * y mismo prefijo más largo que en el plan de costes. La foto histórica
 * de empresa no acredita imputaciones. Los repartos vigentes trasladan el
 * coste entre destinos sin sumarlo de nuevo al mayor de empresa.
 */
export const ledgerBalancesMonthlyAnalytic = pgView(
  'ledger_balances_monthly_analytic',
  {
    companyId: uuid('company_id').notNull(),
    fiscalYear: smallint('fiscal_year').notNull(),
    month: smallint('month').notNull(),
    accountId: uuid('account_id').notNull(),
    projectId: uuid('project_id'),
    costCenterId: uuid('cost_center_id'),
    netDebitCents: bigint('net_debit_cents', { mode: 'bigint' }).notNull(),
  },
).as(sql`
  with movimientos as (
    select l.company_id, e.fiscal_year, extract(month from e.entry_date)::smallint as month,
           l.account_id, l.project_id,
           coalesce(l.cost_center_id, case when l.project_id is null and a.code like '6%' then (
             select ca.cost_center_id from cost_center_accounts ca
             where ca.company_id = l.company_id and a.code like ca.account_prefix || '%'
             order by length(ca.account_prefix) desc limit 1
           ) end) as cost_center_id,
           l.debit - l.credit as neto
    from journal_entry_lines l
    join journal_entries e on e.company_id = l.company_id and e.id = l.entry_id
    join ledger_accounts a on a.company_id = l.company_id and a.id = l.account_id
    left join journal_entries o on o.company_id = e.company_id and o.id = e.reverses_id
    where coalesce(o.source, e.source) not in
      ('apertura_ejercicio', 'regularizacion_ejercicio', 'cierre_ejercicio', 'importacion_historica')
    union all
    select l.company_id, extract(year from r.period_to)::smallint,
           extract(month from r.period_to)::smallint, a.id, d.obra, d.centro, d.importe
    from allocation_run_lines l
    join allocation_runs r on r.company_id = l.company_id and r.id = l.run_id
    join ledger_accounts a on a.company_id = l.company_id and a.code = l.account_code
    cross join lateral (values
      (null::uuid, l.sender_cost_center_id, -l.amount),
      (l.receiver_project_id, l.receiver_cost_center_id, l.amount)
    ) d(obra, centro, importe)
    where r.status = 'contabilizado' and l.amount <> 0
  )
  select m.company_id, m.fiscal_year, m.month, m.account_id, m.project_id,
         coalesce(c.id, m.cost_center_id) as cost_center_id,
         sum(m.neto * 100)::bigint as net_debit_cents
  from movimientos m
  left join cost_centers c on c.company_id = m.company_id and c.project_id = m.project_id
  where m.project_id is not null or m.cost_center_id is not null
  group by 1, 2, 3, 4, 5, 6
`);

export const officialBookKindEnum = pgEnum('official_book_kind', [
  'diario',
  'mayor',
  'sumas_saldos',
  'inventarios_cuentas_anuales',
]);

export const officialBookStatusEnum = pgEnum('official_book_status', [
  'generado',
  'presentado',
  'legalizado',
  'rechazado',
  'sustituido',
]);

/**
 * Libro oficial generado desde el mayor (Diario, Mayor, Sumas y Saldos;
 * Inventarios y Cuentas Anuales en la Fase 64) para la legalización
 * telemática en el Registro Mercantil. Cada generación es una edición con el
 * hash SHA-256 de su contenido canónico. `oficial = false` = libro en sombra
 * (ADR-F5): no se presenta. Una sola edición viva (generada, presentada o
 * legalizada) por empresa, ejercicio y libro.
 */
export const officialBooks = pgTable(
  'official_books',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id),
    fiscalYear: smallint('fiscal_year').notNull(),
    book: officialBookKindEnum('book').notNull(),
    edition: integer('edition').notNull(),
    status: officialBookStatusEnum('status').notNull().default('generado'),
    official: boolean('official').notNull().default(false),
    contentHash: char('content_hash', { length: 64 }).notNull(),
    entriesCount: integer('entries_count').notNull(),
    firstNumber: integer('first_number'),
    lastNumber: integer('last_number'),
    totalDebitCents: bigint('total_debit_cents', { mode: 'bigint' }).notNull(),
    totalCreditCents: bigint('total_credit_cents', {
      mode: 'bigint',
    }).notNull(),
    generatedAt: timestamp('generated_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
    generatedBy: uuid('generated_by').references(() => users.id),
    presentedAt: timestamp('presented_at', { withTimezone: true }),
    legalizedAt: timestamp('legalized_at', { withTimezone: true }),
    registryReference: varchar('registry_reference', { length: 80 }),
    statusReason: varchar('status_reason', { length: 240 }),
    version: integer('version').notNull().default(1),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    uniqueIndex('official_books_company_year_book_edition_unique').on(
      t.companyId,
      t.fiscalYear,
      t.book,
      t.edition,
    ),
    uniqueIndex('official_books_vivo_unique')
      .on(t.companyId, t.fiscalYear, t.book)
      .where(sql`status IN ('generado', 'presentado', 'legalizado')`),
    check('official_books_version_positiva', sql`${t.version} > 0`),
    check('official_books_edition_positiva', sql`${t.edition} > 0`),
    check('official_books_hash_hex', sql`${t.contentHash} ~ '^[0-9a-f]{64}$'`),
    check(
      'official_books_totales',
      sql`${t.totalDebitCents} >= 0 AND ${t.totalCreditCents} >= 0 AND ${t.entriesCount} >= 0`,
    ),
    check(
      'official_books_presentado_oficial',
      sql`${t.status} NOT IN ('presentado', 'legalizado') OR ${t.official}`,
    ),
    check(
      'official_books_legalizado_referencia',
      sql`${t.status} <> 'legalizado' OR (${t.registryReference} IS NOT NULL AND ${t.legalizedAt} IS NOT NULL)`,
    ),
  ],
);

export type OfficialBook = typeof officialBooks.$inferSelect;
