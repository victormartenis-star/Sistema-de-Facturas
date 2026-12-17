import { sql } from 'drizzle-orm';
import {
  bigint,
  char,
  check,
  date,
  foreignKey,
  index,
  integer,
  jsonb,
  pgTable,
  smallint,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
  varchar,
} from 'drizzle-orm/pg-core';
import {
  companies,
  contacts,
  documents,
  journalEntries,
  ledgerAccounts,
  users,
} from './schema';

// Fase 60. Operaciones vinculadas y socio único. Un trigger por tabla impide
// borrar y solo deja cambiar el estado y su rastro (migración 0127).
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
const quien = (nombre: string) => uuid(nombre).references(() => users.id);
const cuando = (nombre: string) => timestamp(nombre, { withTimezone: true });
const centimos = (nombre: string) => bigint(nombre, { mode: 'bigint' });

/** Contacto que es parte vinculada, y desde cuándo y hasta cuándo lo es. */
export const relatedParties = pgTable(
  'related_parties',
  {
    ...registro(),
    contactId: uuid('contact_id').notNull(),
    kind: varchar('kind', { length: 16 }).notNull(),
    reason: varchar('reason', { length: 500 }).notNull(),
    validFrom: date('valid_from').notNull(),
    validTo: date('valid_to'),
    endReason: varchar('end_reason', { length: 500 }),
  },
  (t) => [
    unique('related_parties_company_id_unique').on(t.companyId, t.id),
    uniqueIndex('related_parties_contact_live_unique')
      .on(t.companyId, t.contactId)
      .where(sql`valid_to IS NULL`),
    // Una sociedad unipersonal tiene un solo socio a la vez.
    uniqueIndex('related_parties_sole_shareholder_unique')
      .on(t.companyId)
      .where(sql`kind = 'socio_unico' AND valid_to IS NULL`),
    foreignKey({
      name: 'related_parties_contact_fk',
      columns: [t.companyId, t.contactId],
      foreignColumns: [contacts.companyId, contacts.id],
    }),
    check(
      'related_parties_valid',
      sql`${t.version} > 0
    AND ${t.kind} IN ('socio_unico', 'administrador', 'sociedad_grupo', 'asociada', 'otra')
    AND (${t.validTo} IS NULL) = (${t.endReason} IS NULL)
    AND (${t.validTo} IS NULL OR ${t.validTo} >= ${t.validFrom})`,
    ),
  ],
);

/** Cuenta del mayor (551, 552, deudas o créditos) que es de una parte. */
export const relatedPartyAccounts = pgTable(
  'related_party_accounts',
  {
    ...registro(),
    partyId: uuid('party_id').notNull(),
    accountId: uuid('account_id').notNull(),
    removedBy: quien('removed_by'),
    removedAt: cuando('removed_at'),
    removeReason: varchar('remove_reason', { length: 500 }),
  },
  (t) => [
    unique('related_party_accounts_company_id_unique').on(t.companyId, t.id),
    uniqueIndex('related_party_accounts_live_unique')
      .on(t.companyId, t.accountId)
      .where(sql`removed_at IS NULL`),
    foreignKey({
      name: 'related_party_accounts_party_fk',
      columns: [t.companyId, t.partyId],
      foreignColumns: [relatedParties.companyId, relatedParties.id],
    }),
    foreignKey({
      name: 'related_party_accounts_account_fk',
      columns: [t.companyId, t.accountId],
      foreignColumns: [ledgerAccounts.companyId, ledgerAccounts.id],
    }),
    check(
      'related_party_accounts_valid',
      sql`${t.version} > 0
    AND (${t.removedAt} IS NULL) = (${t.removedBy} IS NULL)
    AND (${t.removedAt} IS NULL) = (${t.removeReason} IS NULL)`,
    ),
  ],
);

/**
 * Lo que las facturas y el mayor no dicen: operaciones a mano (`manual`) y el
 * tipo corregido de una factura o de un asiento. Las demás operaciones se leen
 * de su documento y no se copian.
 */
export const relatedPartyOperations = pgTable(
  'related_party_operations',
  {
    ...registro(),
    source: varchar('source', { length: 8 }).notNull(),
    /** Factura o asiento clasificado; nulo en las manuales. */
    sourceId: uuid('source_id'),
    kind: varchar('kind', { length: 16 }).notNull(),
    description: varchar('description', { length: 240 }).notNull(),
    partyId: uuid('party_id'),
    operationDate: date('operation_date'),
    direction: varchar('direction', { length: 8 }),
    amountCents: centimos('amount_cents'),
    status: varchar('status', { length: 8 }).notNull().default('vigente'),
    statusReason: varchar('status_reason', { length: 500 }),
  },
  (t) => [
    uniqueIndex('related_party_operations_source_unique')
      .on(t.companyId, t.source, t.sourceId)
      .where(sql`source_id IS NOT NULL`),
    index('related_party_operations_company_date_idx').on(
      t.companyId,
      t.operationDate,
    ),
    foreignKey({
      name: 'related_party_operations_party_fk',
      columns: [t.companyId, t.partyId],
      foreignColumns: [relatedParties.companyId, relatedParties.id],
    }),
    check(
      'related_party_operations_valid',
      sql`${t.version} > 0 AND ${t.source} IN ('manual', 'factura', 'apunte')
    AND ${t.kind} IN ('servicios', 'bienes', 'cesion_personal', 'prestamo', 'intereses', 'dividendos', 'otras', 'excluida')
    AND ${t.status} IN ('vigente', 'anulada')
    AND (${t.status} = 'vigente') = (${t.statusReason} IS NULL)
    AND CASE WHEN ${t.source} = 'manual'
      THEN ${t.sourceId} IS NULL AND ${t.kind} <> 'excluida' AND ${t.partyId} IS NOT NULL
        AND ${t.operationDate} IS NOT NULL AND ${t.direction} IN ('ingreso', 'pago')
        AND ${t.direction} IS NOT NULL AND ${t.amountCents} IS NOT NULL AND ${t.amountCents} > 0
      ELSE ${t.sourceId} IS NOT NULL AND ${t.status} = 'vigente' AND ${t.partyId} IS NULL
        AND ${t.operationDate} IS NULL AND ${t.direction} IS NULL AND ${t.amountCents} IS NULL END`,
    ),
  ],
);

/** Límites de información (Modelo 232) y de documentación de cada ejercicio. */
export const relatedPartyLimits = pgTable(
  'related_party_limits',
  {
    ...registro(),
    year: smallint('year').notNull(),
    purpose: varchar('purpose', { length: 13 }).notNull(),
    scope: varchar('scope', { length: 12 }).notNull(),
    limitCents: centimos('limit_cents').notNull(),
    legalBasis: varchar('legal_basis', { length: 240 }).notNull(),
  },
  (t) => [
    uniqueIndex('related_party_limits_unique').on(
      t.companyId,
      t.year,
      t.purpose,
      t.scope,
    ),
    check(
      'related_party_limits_valid',
      sql`${t.version} > 0 AND ${t.year} BETWEEN 2000 AND 2099 AND ${t.limitCents} > 0
    AND ${t.purpose} IN ('informacion', 'documentacion')
    AND ${t.scope} IN ('persona', 'persona_tipo')`,
    ),
  ],
);

/** Expediente del valor de mercado de un tipo de operación con una parte. */
export const transferPricingFiles = pgTable(
  'transfer_pricing_files',
  {
    ...registro(),
    year: smallint('year').notNull(),
    partyId: uuid('party_id').notNull(),
    kind: varchar('kind', { length: 16 }).notNull(),
    method: varchar('method', { length: 24 }).notNull(),
    comparables: jsonb('comparables')
      .$type<{ descripcion: string; fuente: string; valor: string }[]>()
      .notNull(),
    conclusion: varchar('conclusion', { length: 4000 }).notNull(),
    documentId: uuid('document_id')
      .notNull()
      .references(() => documents.id),
    documentHash: char('document_hash', { length: 64 }).notNull(),
    status: varchar('status', { length: 10 }).notNull().default('borrador'),
    statusReason: varchar('status_reason', { length: 500 }),
    reviewedBy: quien('reviewed_by'),
    reviewedAt: cuando('reviewed_at'),
  },
  (t) => [
    uniqueIndex('transfer_pricing_files_approved_unique')
      .on(t.companyId, t.year, t.partyId, t.kind)
      .where(sql`status = 'aprobado'`),
    foreignKey({
      name: 'transfer_pricing_files_party_fk',
      columns: [t.companyId, t.partyId],
      foreignColumns: [relatedParties.companyId, relatedParties.id],
    }),
    check(
      'transfer_pricing_files_valid',
      sql`${t.version} > 0 AND ${t.year} BETWEEN 2000 AND 2099
    AND ${t.kind} IN ('servicios', 'bienes', 'cesion_personal', 'prestamo', 'intereses', 'dividendos', 'otras')
    AND ${t.method} IN ('precio_libre_comparable', 'coste_incrementado', 'precio_reventa', 'distribucion_resultado', 'margen_neto', 'otro')
    AND jsonb_typeof(${t.comparables}) = 'array' AND jsonb_array_length(${t.comparables}) > 0
    AND ${t.documentHash} ~ '^[0-9a-f]{64}$'`,
    ),
    check(
      'transfer_pricing_files_status',
      sql`${t.status} IN ('borrador', 'aprobado', 'descartado', 'sustituido')
    AND (${t.status} = 'borrador') = (${t.reviewedBy} IS NULL)
    AND (${t.reviewedBy} IS NULL) = (${t.reviewedAt} IS NULL)
    AND (${t.status} NOT IN ('aprobado', 'sustituido') OR ${t.reviewedBy} <> ${t.createdBy})
    AND (${t.status} <> 'descartado' OR ${t.statusReason} IS NOT NULL)`,
    ),
  ],
);

/** Libro registro de contratos del socio único con la sociedad. */
export const soleShareholderContracts = pgTable(
  'sole_shareholder_contracts',
  {
    ...registro(),
    partyId: uuid('party_id').notNull(),
    contractDate: date('contract_date').notNull(),
    subject: varchar('subject', { length: 240 }).notNull(),
    terms: varchar('terms', { length: 4000 }).notNull(),
    amountCents: centimos('amount_cents'),
    documentId: uuid('document_id')
      .notNull()
      .references(() => documents.id),
    documentHash: char('document_hash', { length: 64 }).notNull(),
    status: varchar('status', { length: 10 }).notNull().default('pendiente'),
    /** Orden en el libro, correlativo por empresa desde la inscripción. */
    bookNumber: integer('book_number'),
    registeredDate: date('registered_date'),
    registeredBy: quien('registered_by'),
    statusReason: varchar('status_reason', { length: 500 }),
  },
  (t) => [
    uniqueIndex('sole_shareholder_contracts_number_unique').on(
      t.companyId,
      t.bookNumber,
    ),
    index('sole_shareholder_contracts_company_date_idx').on(
      t.companyId,
      t.contractDate,
    ),
    foreignKey({
      name: 'sole_shareholder_contracts_party_fk',
      columns: [t.companyId, t.partyId],
      foreignColumns: [relatedParties.companyId, relatedParties.id],
    }),
    check(
      'sole_shareholder_contracts_valid',
      sql`${t.version} > 0 AND ${t.status} IN ('pendiente', 'inscrito', 'anulado')
    AND (${t.amountCents} IS NULL OR ${t.amountCents} > 0)
    AND ${t.documentHash} ~ '^[0-9a-f]{64}$'
    AND (${t.status} = 'anulado') = (${t.statusReason} IS NOT NULL)
    AND (${t.status} <> 'inscrito' OR ${t.bookNumber} IS NOT NULL)
    AND (${t.status} <> 'pendiente' OR ${t.bookNumber} IS NULL)
    AND (${t.bookNumber} IS NULL OR ${t.bookNumber} > 0)
    AND (${t.bookNumber} IS NULL) = (${t.registeredDate} IS NULL)
    AND (${t.bookNumber} IS NULL) = (${t.registeredBy} IS NULL)
    AND (${t.registeredDate} IS NULL OR ${t.registeredDate} >= ${t.contractDate})`,
    ),
  ],
);

/** Intereses de mercado de una cuenta corriente: propuesta y asiento. */
export const relatedPartyInterests = pgTable(
  'related_party_interests',
  {
    ...registro(),
    partyAccountId: uuid('party_account_id').notNull(),
    periodFrom: date('period_from').notNull(),
    periodTo: date('period_to').notNull(),
    rateBps: integer('rate_bps').notNull(),
    dayBasis: smallint('day_basis').notNull(),
    rateBasis: varchar('rate_basis', { length: 500 }).notNull(),
    withholdingBps: integer('withholding_bps').notNull(),
    expenseAccount: varchar('expense_account', { length: 12 }),
    incomeAccount: varchar('income_account', { length: 12 }),
    openingCents: centimos('opening_cents').notNull(),
    closingCents: centimos('closing_cents').notNull(),
    /** Intereses que cobra la empresa y que paga, sin compensar. */
    receivableCents: centimos('receivable_cents').notNull(),
    payableCents: centimos('payable_cents').notNull(),
    withholdingCents: centimos('withholding_cents').notNull(),
    status: varchar('status', { length: 13 }).notNull().default('propuesto'),
    statusReason: varchar('status_reason', { length: 240 }),
    reviewedBy: quien('reviewed_by'),
    reviewedAt: cuando('reviewed_at'),
    journalEntryId: uuid('journal_entry_id'),
  },
  (t) => [
    index('related_party_interests_account_idx').on(
      t.companyId,
      t.partyAccountId,
      t.periodFrom,
    ),
    foreignKey({
      name: 'related_party_interests_account_fk',
      columns: [t.companyId, t.partyAccountId],
      foreignColumns: [relatedPartyAccounts.companyId, relatedPartyAccounts.id],
    }),
    foreignKey({
      name: 'related_party_interests_entry_fk',
      columns: [t.companyId, t.journalEntryId],
      foreignColumns: [journalEntries.companyId, journalEntries.id],
    }),
    check(
      'related_party_interests_valid',
      sql`${t.version} > 0 AND ${t.periodTo} >= ${t.periodFrom}
    AND extract(year from ${t.periodFrom}) = extract(year from ${t.periodTo})
    AND ${t.rateBps} BETWEEN 1 AND 10000 AND ${t.withholdingBps} BETWEEN 0 AND 10000
    AND ${t.dayBasis} IN (360, 365)
    AND ${t.receivableCents} >= 0 AND ${t.payableCents} >= 0
    AND ${t.receivableCents} + ${t.payableCents} > 0
    AND ${t.withholdingCents} BETWEEN 0 AND ${t.payableCents}
    AND (${t.payableCents} = 0 OR ${t.expenseAccount} IS NOT NULL)
    AND (${t.receivableCents} = 0 OR ${t.incomeAccount} IS NOT NULL)`,
    ),
    check(
      'related_party_interests_status',
      sql`${t.status} IN ('propuesto', 'contabilizado', 'rechazado', 'anulado')
    AND (${t.status} = 'propuesto') = (${t.reviewedBy} IS NULL)
    AND (${t.reviewedBy} IS NULL) = (${t.reviewedAt} IS NULL)
    AND (${t.status} IN ('contabilizado', 'anulado')) = (${t.journalEntryId} IS NOT NULL)
    AND (${t.journalEntryId} IS NULL OR ${t.reviewedBy} <> ${t.createdBy})
    AND (${t.status} NOT IN ('rechazado', 'anulado') OR ${t.statusReason} IS NOT NULL)`,
    ),
  ],
);
