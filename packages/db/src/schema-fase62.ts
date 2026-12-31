import { sql } from 'drizzle-orm';
import {
  bigint,
  boolean,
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
import { companies, contacts, invoices, journalEntries, users } from './schema';

// Fase 62. IVA, SII y retenciones. Los libros registro no se duplican: se
// calculan desde las facturas y quedan congelados en la declaración cerrada.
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
const edicion = () => ({
  updatedBy: uuid('updated_by')
    .notNull()
    .references(() => users.id),
  updatedAt: timestamp('updated_at', { withTimezone: true })
    .notNull()
    .defaultNow(),
});

/** Régimen confirmado a mano y parámetros legales del ejercicio, con su norma. */
export const taxRegimes = pgTable(
  'tax_regimes',
  {
    ...registro(),
    year: smallint('year').notNull(),
    regime: varchar('regime', { length: 12 }).notNull(),
    sii: boolean('sii').notNull(),
    monthlyRefund: boolean('monthly_refund').notNull().default(false),
    prorataBps: integer('prorata_bps').notNull(),
    finalProrataBps: integer('final_prorata_bps'),
    openingCreditCents: bigint('opening_credit_cents', { mode: 'bigint' })
      .notNull()
      .default(sql`0`),
    largeCompanyThresholdCents: bigint('large_company_threshold_cents', {
      mode: 'bigint',
    }).notNull(),
    priorVolumeCents: bigint('prior_volume_cents', { mode: 'bigint' }),
    m347ThresholdCents: bigint('m347_threshold_cents', {
      mode: 'bigint',
    }).notNull(),
    siiBusinessDays: smallint('sii_business_days').notNull(),
    siiCapDay: smallint('sii_cap_day').notNull(),
    holidays: jsonb('holidays').$type<string[]>().notNull(),
    calendar: jsonb('calendar')
      .$type<{ modelo: string; periodo: string; limite: string }[]>()
      .notNull(),
    legalBasis: varchar('legal_basis', { length: 240 }).notNull(),
    ...edicion(),
  },
  (t) => [
    uniqueIndex('tax_regimes_company_year_unique').on(t.companyId, t.year),
    check(
      'tax_regimes_valid',
      sql`${t.version} > 0 AND ${t.year} BETWEEN 2000 AND 2099
    AND ${t.regime} IN ('pyme', 'gran_empresa') AND (${t.sii} OR NOT ${t.monthlyRefund})
    AND ${t.prorataBps} BETWEEN 0 AND 10000 AND (${t.finalProrataBps} IS NULL OR ${t.finalProrataBps} BETWEEN 0 AND 10000)
    AND ${t.openingCreditCents} >= 0 AND ${t.largeCompanyThresholdCents} >= 0 AND ${t.m347ThresholdCents} >= 0
    AND (${t.priorVolumeCents} IS NULL OR ${t.priorVolumeCents} >= 0)
    AND ${t.siiBusinessDays} BETWEEN 1 AND 60 AND ${t.siiCapDay} BETWEEN 1 AND 28
    AND length(btrim(${t.legalBasis})) > 0`,
    ),
  ],
);

/** Tratamiento de IVA de una factura. Sin fila se deduce de la marca de ISP. */
export const invoiceTaxData = pgTable(
  'invoice_tax_data',
  {
    ...registro(),
    contactId: uuid('contact_id').notNull(),
    invoiceId: uuid('invoice_id').notNull(),
    treatment: varchar('treatment', { length: 28 }).notNull(),
    /** Devengo: emitidas y autoliquidadas. */
    operationDate: date('operation_date'),
    /** Registro de la recibida: nace el derecho a deducir. */
    registrationDate: date('registration_date'),
    investmentGood: boolean('investment_good').notNull().default(false),
    ...edicion(),
  },
  (t) => [
    foreignKey({
      name: 'invoice_tax_data_invoice_fk',
      columns: [t.companyId, t.contactId, t.invoiceId],
      foreignColumns: [invoices.companyId, invoices.contactId, invoices.id],
    })
      .onDelete('cascade')
      .onUpdate('cascade'),
    uniqueIndex('invoice_tax_data_invoice_unique').on(t.companyId, t.invoiceId),
    check(
      'invoice_tax_data_valid',
      sql`${t.version} > 0 AND ${t.treatment} IN ('sujeto', 'isp', 'intracomunitaria_bienes', 'intracomunitaria_servicios', 'exento', 'no_sujeto')`,
    ),
  ],
);

/** Retención de IRPF practicada: factura, alquiler, capital o resumen de nómina. */
export const taxWithholdings = pgTable(
  'tax_withholdings',
  {
    ...registro(),
    model: varchar('model', { length: 3 }).notNull(),
    perceptionKey: varchar('perception_key', { length: 12 }).notNull(),
    accrualDate: date('accrual_date').notNull(),
    contactId: uuid('contact_id'),
    invoiceId: uuid('invoice_id'),
    recipients: integer('recipients').notNull().default(1),
    baseCents: bigint('base_cents', { mode: 'bigint' }).notNull(),
    withheldCents: bigint('withheld_cents', { mode: 'bigint' }).notNull(),
    reference: varchar('reference', { length: 240 }).notNull(),
    status: varchar('status', { length: 12 }).notNull().default('activa'),
    cancelledBy: uuid('cancelled_by').references(() => users.id),
    cancelledAt: timestamp('cancelled_at', { withTimezone: true }),
    cancelReason: varchar('cancel_reason', { length: 500 }),
  },
  (t) => [
    foreignKey({
      name: 'tax_withholdings_contact_fk',
      columns: [t.companyId, t.contactId],
      foreignColumns: [contacts.companyId, contacts.id],
    }),
    foreignKey({
      name: 'tax_withholdings_invoice_fk',
      columns: [t.companyId, t.contactId, t.invoiceId],
      foreignColumns: [invoices.companyId, invoices.contactId, invoices.id],
    }),
    uniqueIndex('tax_withholdings_invoice_unique')
      .on(t.companyId, t.invoiceId)
      .where(sql`invoice_id IS NOT NULL AND status = 'activa'`),
    index('tax_withholdings_company_model_date_idx').on(
      t.companyId,
      t.model,
      t.accrualDate,
    ),
    check(
      'tax_withholdings_valid',
      sql`${t.version} > 0 AND ${t.recipients} > 0 AND ${t.baseCents} <> 0
    AND ((${t.model} = '111' AND ${t.perceptionKey} IN ('trabajo', 'profesional', 'premio'))
      OR (${t.model} = '115' AND ${t.perceptionKey} = 'alquiler') OR (${t.model} = '123' AND ${t.perceptionKey} = 'capital'))
    AND abs(${t.withheldCents}) <= abs(${t.baseCents}) AND ${t.withheldCents} * sign(${t.baseCents}) >= 0
    AND (${t.contactId} IS NOT NULL OR (${t.invoiceId} IS NULL AND ${t.perceptionKey} = 'trabajo'))`,
    ),
    check(
      'tax_withholdings_cancel',
      sql`(${t.status} = 'activa' AND ${t.cancelledBy} IS NULL)
    OR (${t.status} = 'anulada' AND ${t.cancelledBy} IS NOT NULL AND ${t.cancelledAt} IS NOT NULL AND ${t.cancelReason} IS NOT NULL)`,
    ),
  ],
);

/**
 * Declaración de un modelo. `content` es el borrador congelado (JSON canónico)
 * y `sha256` su huella. Una presentada no cambia: se rectifica con otra fila
 * del mismo periodo y secuencia siguiente.
 */
export const taxReturns = pgTable(
  'tax_returns',
  {
    ...registro(),
    model: varchar('model', { length: 3 }).notNull(),
    period: varchar('period', { length: 8 }).notNull(),
    startDate: date('start_date').notNull(),
    endDate: date('end_date').notNull(),
    sequence: smallint('sequence').notNull().default(1),
    rectifiesId: uuid('rectifies_id'),
    status: varchar('status', { length: 12 }).notNull(),
    reopenReason: varchar('reopen_reason', { length: 500 }),
    content: text('content'),
    sha256: varchar('sha256', { length: 64 }),
    /** A ingresar (+) o a devolver (−) por esta declaración. */
    dueCents: bigint('due_cents', { mode: 'bigint' }),
    mismatchReason: varchar('mismatch_reason', { length: 500 }),
    closedBy: uuid('closed_by').references(() => users.id),
    closedAt: timestamp('closed_at', { withTimezone: true }),
    settlementEntryId: uuid('settlement_entry_id'),
    filedBy: uuid('filed_by').references(() => users.id),
    filedDate: date('filed_date'),
    receipt: varchar('receipt', { length: 60 }),
    paymentEntryId: uuid('payment_entry_id'),
  },
  (t) => [
    unique('tax_returns_company_id_unique').on(t.companyId, t.id),
    foreignKey({
      name: 'tax_returns_rectifies_fk',
      columns: [t.companyId, t.rectifiesId],
      foreignColumns: [t.companyId, t.id],
    }),
    foreignKey({
      name: 'tax_returns_settlement_fk',
      columns: [t.companyId, t.settlementEntryId],
      foreignColumns: [journalEntries.companyId, journalEntries.id],
    }),
    foreignKey({
      name: 'tax_returns_payment_fk',
      columns: [t.companyId, t.paymentEntryId],
      foreignColumns: [journalEntries.companyId, journalEntries.id],
    }),
    uniqueIndex('tax_returns_sequence_unique').on(
      t.companyId,
      t.model,
      t.period,
      t.sequence,
    ),
    index('tax_returns_company_model_end_idx').on(
      t.companyId,
      t.model,
      t.endDate,
    ),
    check(
      'tax_returns_valid',
      sql`${t.version} > 0 AND ${t.sequence} > 0 AND ${t.endDate} > ${t.startDate}
    AND ${t.model} IN ('303', '349', '111', '115', '123', '390', '347', '190', '180', '193')
    AND (${t.sequence} = 1) = (${t.rectifiesId} IS NULL)`,
    ),
    check(
      'tax_returns_status',
      sql`(${t.status} = 'borrador' AND ${t.content} IS NULL AND ${t.sha256} IS NULL AND ${t.dueCents} IS NULL
      AND ${t.closedBy} IS NULL AND ${t.settlementEntryId} IS NULL AND ${t.filedBy} IS NULL AND ${t.reopenReason} IS NOT NULL)
    OR (${t.status} IN ('revisado', 'presentado') AND ${t.content} IS NOT NULL AND ${t.dueCents} IS NOT NULL
      AND ${t.sha256} IS NOT NULL AND ${t.sha256} = encode(sha256(convert_to(${t.content}, 'UTF8')), 'hex')
      AND ${t.closedBy} IS NOT NULL AND ${t.closedAt} IS NOT NULL)`,
    ),
    check(
      'tax_returns_filed',
      sql`(${t.status} = 'presentado' AND ${t.filedBy} IS NOT NULL AND ${t.filedDate} IS NOT NULL AND ${t.receipt} IS NOT NULL AND ${t.filedBy} <> ${t.closedBy})
    OR (${t.status} <> 'presentado' AND ${t.filedBy} IS NULL AND ${t.filedDate} IS NULL AND ${t.receipt} IS NULL AND ${t.paymentEntryId} IS NULL)`,
    ),
  ],
);
