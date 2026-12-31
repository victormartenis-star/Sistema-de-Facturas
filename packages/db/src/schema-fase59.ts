import { sql } from 'drizzle-orm';
import {
  bigint,
  boolean,
  char,
  check,
  date,
  foreignKey,
  index,
  integer,
  jsonb,
  pgTable,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
  varchar,
} from 'drizzle-orm/pg-core';
import {
  companies,
  contacts,
  invoices,
  journalEntries,
  projects,
  users,
} from './schema';
import { taxAdjustments } from './schema-fase57';

// Fase 59. Calidad de activos (migración 0134): expedientes de deterioro de
// existencias y obra en curso (693 a 393/395) y de créditos de dudoso cobro
// (4300 → 4360, 694 a 490, reversión 793/794 y baja definitiva), con su
// circuito de propuesta y aprobación con SoD, las gestiones de recobro y la
// revisión trimestral de activos. Triggers en la migración: un expediente no
// se borra y en estado final ya no cambia; gestiones y revisiones, tampoco.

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
});
const centimos = (nombre: string) => bigint(nombre, { mode: 'bigint' });

/**
 * Expediente de deterioro. `historical` documenta un saldo que ya está en el
 * mayor (p. ej. la 3950 de la importación): se aprueba sin asiento nuevo.
 */
export const impairmentFiles = pgTable(
  'impairment_files',
  {
    ...registro(),
    version: integer('version').notNull().default(1),
    reference: varchar('reference', { length: 40 }).notNull(),
    kind: varchar('kind', { length: 12 }).notNull(),
    account: varchar('account', { length: 4 }).notNull(),
    historical: boolean('historical').notNull().default(false),
    projectId: uuid('project_id').references(() => projects.id),
    invoiceId: uuid('invoice_id').references(() => invoices.id),
    contactId: uuid('contact_id').references(() => contacts.id),
    accrualDate: date('accrual_date').notNull(),
    reason: varchar('reason', { length: 1000 }).notNull(),
    bookValueCents: centimos('book_value_cents').notNull(),
    recoverableCents: centimos('recoverable_cents').notNull(),
    amountCents: centimos('amount_cents').notNull(),
    /** Crédito: pendiente de la factura reclasificado de 4300 a 4360. */
    reclassCents: centimos('reclass_cents')
      .notNull()
      .default(sql`0`),
    documentIds: uuid('document_ids')
      .array()
      .notNull()
      .default(sql`'{}'`),
    publicDebtor: boolean('public_debtor').notNull().default(false),
    relatedDebtor: boolean('related_debtor').notNull().default(false),
    status: varchar('status', { length: 12 }).notNull().default('propuesto'),
    reviewedBy: uuid('reviewed_by').references(() => users.id),
    reviewedAt: timestamp('reviewed_at', { withTimezone: true }),
    reviewReason: varchar('review_reason', { length: 500 }),
    /** Requisitos fiscales evaluados al aprobar (art. 13.1 LIS). */
    taxDeductible: boolean('tax_deductible'),
    taxRequirements: jsonb('tax_requirements').$type<{
      cumplidos: string[];
      faltan: string[];
    }>(),
    taxAdjustmentId: uuid('tax_adjustment_id').references(
      () => taxAdjustments.id,
    ),
    entryId: uuid('entry_id').references(() => journalEntries.id),
    reversedCents: centimos('reversed_cents')
      .notNull()
      .default(sql`0`),
    /** Crédito: reclasificación devuelta de 4360 a 4300 al cobrar. */
    recoveredCents: centimos('recovered_cents')
      .notNull()
      .default(sql`0`),
    writtenOffOn: date('written_off_on'),
    writeOffEntryId: uuid('write_off_entry_id').references(
      () => journalEntries.id,
    ),
  },
  (t) => [
    unique('impairment_files_company_id_unique').on(t.companyId, t.id),
    uniqueIndex('impairment_files_reference_unique').on(
      t.companyId,
      t.reference,
    ),
    uniqueIndex('impairment_files_invoice_open_unique')
      .on(t.companyId, t.invoiceId)
      .where(
        sql`invoice_id IS NOT NULL AND status IN ('propuesto', 'aprobado')`,
      ),
    index('impairment_files_company_status_idx').on(t.companyId, t.status),
    check(
      'impairment_files_valid',
      sql`${t.version} > 0 AND length(btrim(${t.reference})) > 0 AND length(btrim(${t.reason})) > 0
    AND ${t.status} IN ('propuesto', 'aprobado', 'rechazado', 'revertido', 'baja')
    AND ((${t.kind} = 'existencias' AND ${t.account} IN ('3930', '3950') AND ${t.projectId} IS NOT NULL
          AND ${t.invoiceId} IS NULL AND ${t.reclassCents} = 0)
      OR (${t.kind} = 'credito' AND ${t.account} = '4900' AND ${t.invoiceId} IS NOT NULL AND ${t.contactId} IS NOT NULL))
    AND ${t.bookValueCents} > 0 AND ${t.recoverableCents} >= 0
    AND ${t.amountCents} = ${t.bookValueCents} - ${t.recoverableCents} AND ${t.amountCents} > 0
    AND ${t.reclassCents} >= 0 AND ${t.reversedCents} BETWEEN 0 AND ${t.amountCents}
    AND ${t.recoveredCents} BETWEEN 0 AND ${t.reclassCents}`,
    ),
    check(
      'impairment_files_review',
      sql`(${t.status} = 'propuesto' AND ${t.reviewedBy} IS NULL AND ${t.reviewedAt} IS NULL)
    OR (${t.status} <> 'propuesto' AND ${t.reviewedBy} IS NOT NULL AND ${t.reviewedAt} IS NOT NULL
      AND ${t.createdBy} <> ${t.reviewedBy}
      AND (${t.status} <> 'rechazado' OR ${t.reviewReason} IS NOT NULL))`,
    ),
    check(
      'impairment_files_posting',
      sql`(${t.status} IN ('propuesto', 'rechazado') OR ${t.historical} OR ${t.entryId} IS NOT NULL)
    AND ((${t.status} = 'baja') = (${t.writtenOffOn} IS NOT NULL))
    AND (${t.writeOffEntryId} IS NULL OR ${t.status} = 'baja')`,
    ),
  ],
);

/** Gestión de recobro de un crédito de dudoso cobro. */
export const collectionActions = pgTable(
  'collection_actions',
  {
    ...registro(),
    impairmentFileId: uuid('impairment_file_id').notNull(),
    actionDate: date('action_date').notNull(),
    kind: varchar('kind', { length: 24 }).notNull(),
    result: varchar('result', { length: 1000 }).notNull(),
    nextAction: varchar('next_action', { length: 300 }),
    nextDate: date('next_date'),
  },
  (t) => [
    foreignKey({
      name: 'collection_actions_file_fk',
      columns: [t.companyId, t.impairmentFileId],
      foreignColumns: [impairmentFiles.companyId, impairmentFiles.id],
    }),
    index('collection_actions_file_idx').on(
      t.companyId,
      t.impairmentFileId,
      t.actionDate,
    ),
    check(
      'collection_actions_valid',
      sql`${t.kind} IN ('llamada', 'correo', 'burofax', 'requerimiento', 'reclamacion_judicial', 'concurso', 'concurso_liquidacion', 'litigio_existencia', 'acuerdo_pago', 'otra')
    AND length(btrim(${t.result})) > 0
    AND (${t.nextDate} IS NULL OR ${t.nextDate} >= ${t.actionDate})`,
    ),
  ],
);

/** Revisión trimestral de activos firmada, con su checklist congelada. */
export const assetReviews = pgTable(
  'asset_reviews',
  {
    ...registro(),
    quarter: char('quarter', { length: 7 }).notNull(),
    checklist: jsonb('checklist').notNull(),
    notes: varchar('notes', { length: 2000 }),
  },
  (t) => [
    uniqueIndex('asset_reviews_quarter_unique').on(t.companyId, t.quarter),
    check(
      'asset_reviews_valid',
      sql`${t.quarter} ~ '^[0-9]{4}-T[1-4]$' AND jsonb_typeof(${t.checklist}) = 'object'`,
    ),
  ],
);
