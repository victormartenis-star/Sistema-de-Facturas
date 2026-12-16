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
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
  varchar,
} from 'drizzle-orm/pg-core';
import {
  bankAccounts,
  companies,
  contacts,
  documents,
  fiscalYearClosings,
  journalEntries,
  signatureRequests,
  users,
} from './schema';

// Fase 64. Cuentas anuales formuladas y soporte a la auditoría externa.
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
  year: smallint('year').notNull(),
});
const quien = (nombre: string) => uuid(nombre).references(() => users.id);
const cuando = (nombre: string) => timestamp(nombre, { withTimezone: true });
const documento = (nombre: string) =>
  uuid(nombre).references(() => documents.id);
const huella = (nombre: string) => char(nombre, { length: 64 });

/**
 * Ediciones de las cuentas anuales. `content` es lo formulado y
 * `content_hash` su SHA-256; un trigger impide cambiarlos después.
 */
export const annualAccounts = pgTable(
  'annual_accounts',
  {
    ...registro(),
    edition: smallint('edition').notNull(),
    model: varchar('model', { length: 10 }).notNull(),
    modelReason: varchar('model_reason', { length: 500 }),
    status: varchar('status', { length: 10 }).notNull().default('borrador'),
    closingId: uuid('closing_id').references(() => fiscalYearClosings.id),
    content: text('content'),
    contentHash: huella('content_hash'),
    formulatedDate: date('formulated_date'),
    formulatedBy: quien('formulated_by'),
    formulatedAt: cuando('formulated_at'),
    approvedDate: date('approved_date'),
    approvedBy: quien('approved_by'),
    approvedAt: cuando('approved_at'),
    approvalDocumentId: documento('approval_document_id'),
    approvalHash: huella('approval_hash'),
    signatureRequestId: uuid('signature_request_id').references(
      () => signatureRequests.id,
    ),
    filedDate: date('filed_date'),
    filedBy: quien('filed_by'),
    filedAt: cuando('filed_at'),
    filingReference: varchar('filing_reference', { length: 120 }),
    filingDocumentId: documento('filing_document_id'),
    filingHash: huella('filing_hash'),
    /** Por qué se descartó el borrador. */
    statusReason: varchar('status_reason', { length: 500 }),
  },
  (t) => [
    unique('annual_accounts_company_id_unique').on(t.companyId, t.id),
    uniqueIndex('annual_accounts_company_year_edition_unique').on(
      t.companyId,
      t.year,
      t.edition,
    ),
    uniqueIndex('annual_accounts_draft_unique')
      .on(t.companyId, t.year)
      .where(sql`status = 'borrador'`),
    uniqueIndex('annual_accounts_live_unique')
      .on(t.companyId, t.year)
      .where(sql`status IN ('formulada', 'aprobada', 'depositada')`),
    check(
      'annual_accounts_valid',
      sql`${t.version} > 0 AND ${t.edition} > 0 AND ${t.year} BETWEEN 2000 AND 2099
    AND ${t.model} IN ('normal', 'abreviado')
    AND ${t.status} IN ('borrador', 'formulada', 'aprobada', 'depositada', 'sustituida', 'descartada')`,
    ),
    check(
      'annual_accounts_formulated',
      sql`(${t.status} IN ('borrador', 'descartada')) = (${t.content} IS NULL)
    AND (${t.content} IS NULL) = (${t.contentHash} IS NULL)
    AND (${t.content} IS NULL) = (${t.closingId} IS NULL)
    AND (${t.content} IS NULL) = (${t.formulatedDate} IS NULL)
    AND (${t.content} IS NULL) = (${t.formulatedBy} IS NULL)
    AND (${t.content} IS NULL) = (${t.formulatedAt} IS NULL)
    AND (${t.content} IS NULL OR ${t.contentHash} = encode(sha256(convert_to(${t.content}, 'UTF8')), 'hex'))
    AND (${t.status} = 'descartada') = (${t.statusReason} IS NOT NULL)`,
    ),
    check(
      'annual_accounts_approved',
      sql`(${t.status} IN ('aprobada', 'depositada')) = (${t.approvedBy} IS NOT NULL)
    AND (${t.approvedBy} IS NULL) = (${t.approvedAt} IS NULL)
    AND (${t.approvedBy} IS NULL) = (${t.approvedDate} IS NULL)
    AND (${t.approvedBy} IS NULL) = (${t.approvalDocumentId} IS NULL)
    AND (${t.approvedBy} IS NULL) = (${t.approvalHash} IS NULL)
    AND (${t.approvedBy} IS NULL) = (${t.signatureRequestId} IS NULL)
    AND (${t.approvedBy} IS NULL OR (${t.approvedBy} <> ${t.formulatedBy} AND ${t.approvedDate} >= ${t.formulatedDate}))`,
    ),
    check(
      'annual_accounts_filed',
      sql`(${t.status} = 'depositada') = (${t.filedBy} IS NOT NULL)
    AND (${t.filedBy} IS NULL) = (${t.filedAt} IS NULL)
    AND (${t.filedBy} IS NULL) = (${t.filedDate} IS NULL)
    AND (${t.filedBy} IS NULL) = (${t.filingReference} IS NULL)
    AND (${t.filedBy} IS NULL) = (${t.filingDocumentId} IS NULL)
    AND (${t.filedBy} IS NULL) = (${t.filingHash} IS NULL)
    AND (${t.filedBy} IS NULL OR ${t.filedDate} >= ${t.approvedDate})`,
    ),
  ],
);

/** Texto de cada nota. Sus cifras se calculan y se congelan al formular. */
export const annualNotes = pgTable(
  'annual_notes',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id),
    accountId: uuid('account_id').notNull(),
    code: varchar('code', { length: 32 }).notNull(),
    body: text('body').notNull(),
    version: integer('version').notNull().default(1),
    updatedBy: quien('updated_by').notNull(),
    updatedAt: cuando('updated_at').notNull().defaultNow(),
  },
  (t) => [
    foreignKey({
      name: 'annual_notes_account_fk',
      columns: [t.companyId, t.accountId],
      foreignColumns: [annualAccounts.companyId, annualAccounts.id],
    }),
    uniqueIndex('annual_notes_account_code_unique').on(t.accountId, t.code),
    check(
      'annual_notes_valid',
      sql`${t.version} > 0 AND length(${t.body}) <= 20000`,
    ),
  ],
);

/** Lista PBC: lo que pide el auditor y lo que se le entregó, con su huella. */
export const auditRequests = pgTable(
  'audit_requests',
  {
    ...registro(),
    kind: varchar('kind', { length: 32 }).notNull(),
    description: varchar('description', { length: 500 }).notNull(),
    dueDate: date('due_date').notNull(),
    responsibleId: quien('responsible_id'),
    status: varchar('status', { length: 10 }).notNull().default('pendiente'),
    /** Extracto del ERP entregado, o documento aportado. */
    content: text('content'),
    documentId: documento('document_id'),
    contentHash: huella('content_hash'),
    deliveredBy: quien('delivered_by'),
    deliveredAt: cuando('delivered_at'),
    statusReason: varchar('status_reason', { length: 500 }),
  },
  (t) => [
    index('audit_requests_company_year_idx').on(t.companyId, t.year, t.dueDate),
    check(
      'audit_requests_valid',
      sql`${t.version} > 0 AND ${t.year} BETWEEN 2000 AND 2099
    AND ${t.status} IN ('pendiente', 'entregada', 'aceptada', 'devuelta', 'anulada')
    AND (${t.status} NOT IN ('devuelta', 'anulada') OR ${t.statusReason} IS NOT NULL)`,
    ),
    check(
      'audit_requests_delivery',
      sql`(${t.deliveredBy} IS NULL) = (${t.deliveredAt} IS NULL)
    AND (${t.deliveredBy} IS NULL) = (${t.contentHash} IS NULL)
    AND (${t.deliveredBy} IS NULL) = (${t.content} IS NULL AND ${t.documentId} IS NULL)
    AND (${t.content} IS NULL OR ${t.documentId} IS NULL)
    AND (${t.status} NOT IN ('entregada', 'aceptada', 'devuelta') OR ${t.deliveredBy} IS NOT NULL)
    AND (${t.status} <> 'pendiente' OR ${t.deliveredBy} IS NULL)`,
    ),
  ],
);

/** Circularización: saldo de los libros frente al que confirma el tercero. */
export const balanceConfirmations = pgTable(
  'balance_confirmations',
  {
    ...registro(),
    cutOffDate: date('cut_off_date').notNull(),
    kind: varchar('kind', { length: 10 }).notNull(),
    contactId: uuid('contact_id').references(() => contacts.id),
    bankAccountId: uuid('bank_account_id').references(() => bankAccounts.id),
    recipient: varchar('recipient', { length: 240 }).notNull(),
    /** Nulo para un abogado: no confirma un saldo. */
    ledgerCents: bigint('ledger_cents', { mode: 'bigint' }),
    confirmedCents: bigint('confirmed_cents', { mode: 'bigint' }),
    explanations: jsonb('explanations')
      .$type<{ concepto: string; importeCentimos: string }[]>()
      .notNull()
      .default([]),
    status: varchar('status', { length: 16 }).notNull().default('preparada'),
    sentDate: date('sent_date'),
    repliedDate: date('replied_date'),
    documentId: documento('document_id'),
    documentHash: huella('document_hash'),
    statusReason: varchar('status_reason', { length: 500 }),
  },
  (t) => [
    uniqueIndex('balance_confirmations_contact_unique')
      .on(t.companyId, t.year, t.kind, t.contactId)
      .where(sql`contact_id IS NOT NULL AND status <> 'anulada'`),
    uniqueIndex('balance_confirmations_bank_unique')
      .on(t.companyId, t.year, t.bankAccountId)
      .where(sql`bank_account_id IS NOT NULL AND status <> 'anulada'`),
    check(
      'balance_confirmations_valid',
      sql`${t.version} > 0 AND ${t.year} BETWEEN 2000 AND 2099
    AND ${t.kind} IN ('cliente', 'proveedor', 'banco', 'abogado')
    AND (${t.kind} = 'banco') = (${t.bankAccountId} IS NOT NULL)
    AND (${t.kind} <> 'banco') = (${t.contactId} IS NOT NULL)
    AND (${t.kind} = 'abogado') = (${t.ledgerCents} IS NULL)
    AND jsonb_typeof(${t.explanations}) = 'array'`,
    ),
    check(
      'balance_confirmations_status',
      sql`${t.status} IN ('preparada', 'enviada', 'sin_respuesta', 'conforme', 'con_diferencia', 'conciliada', 'anulada')
    AND (${t.status} IN ('preparada', 'anulada')) = (${t.sentDate} IS NULL)
    AND (${t.status} IN ('conforme', 'con_diferencia', 'conciliada')) = (${t.repliedDate} IS NOT NULL)
    AND (${t.repliedDate} IS NULL) = (${t.documentId} IS NULL)
    AND (${t.repliedDate} IS NULL) = (${t.documentHash} IS NULL)
    AND (${t.repliedDate} IS NULL OR ${t.repliedDate} >= ${t.sentDate})
    AND (${t.confirmedCents} IS NOT NULL) = (${t.repliedDate} IS NOT NULL AND ${t.kind} <> 'abogado')
    AND (${t.status} <> 'conforme' OR ${t.confirmedCents} IS NOT DISTINCT FROM ${t.ledgerCents})
    AND (${t.status} NOT IN ('con_diferencia', 'conciliada') OR ${t.confirmedCents} <> ${t.ledgerCents})
    AND (${t.status} NOT IN ('sin_respuesta', 'anulada') OR ${t.statusReason} IS NOT NULL)`,
    ),
  ],
);

/** Ajuste o reclasificación del auditor: lo acepta alguien de dirección. */
export const auditAdjustments = pgTable(
  'audit_adjustments',
  {
    ...registro(),
    kind: varchar('kind', { length: 16 }).notNull(),
    description: varchar('description', { length: 240 }).notNull(),
    reference: varchar('reference', { length: 120 }).notNull(),
    /** Céntimos enteros en texto. */
    lines: jsonb('lines')
      .$type<
        {
          cuenta: string;
          debeCentimos: string;
          haberCentimos: string;
          obraId: string | null;
        }[]
      >()
      .notNull(),
    resultEffectCents: bigint('result_effect_cents', {
      mode: 'bigint',
    }).notNull(),
    status: varchar('status', { length: 13 }).notNull().default('propuesto'),
    reviewedBy: quien('reviewed_by'),
    reviewedAt: cuando('reviewed_at'),
    statusReason: varchar('status_reason', { length: 240 }),
    journalEntryId: uuid('journal_entry_id'),
    postedBy: quien('posted_by'),
    postedAt: cuando('posted_at'),
  },
  (t) => [
    index('audit_adjustments_company_year_idx').on(t.companyId, t.year),
    foreignKey({
      name: 'audit_adjustments_entry_fk',
      columns: [t.companyId, t.journalEntryId],
      foreignColumns: [journalEntries.companyId, journalEntries.id],
    }),
    check(
      'audit_adjustments_valid',
      sql`${t.version} > 0 AND ${t.year} BETWEEN 2000 AND 2099
    AND ${t.kind} IN ('ajuste', 'reclasificacion')
    AND jsonb_typeof(${t.lines}) = 'array' AND jsonb_array_length(${t.lines}) >= 2
    AND (${t.kind} = 'ajuste' OR ${t.resultEffectCents} = 0)`,
    ),
    check(
      'audit_adjustments_status',
      sql`${t.status} IN ('propuesto', 'aceptado', 'rechazado', 'contabilizado', 'anulado')
    AND (${t.status} = 'propuesto') = (${t.reviewedBy} IS NULL)
    AND (${t.reviewedBy} IS NULL) = (${t.reviewedAt} IS NULL)
    AND (${t.status} IN ('propuesto', 'rechazado') OR ${t.reviewedBy} <> ${t.createdBy})
    AND (${t.status} IN ('contabilizado', 'anulado')) = (${t.journalEntryId} IS NOT NULL)
    AND (${t.journalEntryId} IS NULL) = (${t.postedBy} IS NULL)
    AND (${t.journalEntryId} IS NULL) = (${t.postedAt} IS NULL)
    AND (${t.status} NOT IN ('rechazado', 'anulado') OR ${t.statusReason} IS NOT NULL)`,
    ),
  ],
);

/** Ejercicios que puede ver cada auditor externo, hasta una fecha. */
export const auditorYearAccess = pgTable(
  'auditor_year_access',
  {
    ...registro(),
    userId: quien('user_id').notNull(),
    validUntil: date('valid_until').notNull(),
    revokedBy: quien('revoked_by'),
    revokedAt: cuando('revoked_at'),
    revokeReason: varchar('revoke_reason', { length: 500 }),
  },
  (t) => [
    uniqueIndex('auditor_year_access_live_unique')
      .on(t.companyId, t.userId, t.year)
      .where(sql`revoked_at IS NULL`),
    check(
      'auditor_year_access_valid',
      sql`${t.version} > 0 AND ${t.year} BETWEEN 2000 AND 2099
    AND (${t.revokedAt} IS NULL) = (${t.revokedBy} IS NULL)
    AND (${t.revokedAt} IS NULL) = (${t.revokeReason} IS NULL)`,
    ),
  ],
);
