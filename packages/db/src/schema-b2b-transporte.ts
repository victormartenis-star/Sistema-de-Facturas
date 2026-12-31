import { sql } from 'drizzle-orm';
import {
  bigint,
  boolean,
  check,
  date,
  index,
  integer,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
  uuid,
  varchar,
  type AnyPgColumn,
} from 'drizzle-orm/pg-core';
import {
  companies,
  contacts,
  costCenters,
  invoices,
  projects,
  stockArticles,
  users,
} from './schema';

/* ───────────── Fase 37 (0101): facturación B2B y transporte fiscal ───────────── */

/** Serie de facturación emitida (ordinaria o rectificativa) de la empresa. */
export const invoiceSeries = pgTable(
  'invoice_series',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id),
    code: varchar('code', { length: 10 }).notNull(),
    name: varchar('name', { length: 100 }).notNull(),
    /** Prefijo del número: `<prefijo>-<año>-<000001>`. `R` queda reservado. */
    prefix: varchar('prefix', { length: 6 }).notNull(),
    rectificativa: boolean('rectificativa').notNull().default(false),
    active: boolean('active').notNull().default(true),
    version: integer('version').notNull().default(1),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    uniqueIndex('invoice_series_company_code_unique').on(t.companyId, t.code),
    uniqueIndex('invoice_series_company_prefix_unique').on(
      t.companyId,
      t.prefix,
    ),
    check(
      'invoice_series_valores',
      sql`${t.prefix} ~ '^[A-Z0-9]{1,6}$' AND ${t.prefix} <> 'R' AND ${t.version} > 0`,
    ),
  ],
);

/** Contador sin huecos por serie y año (se bloquea al emitir). */
export const invoiceSeriesCounters = pgTable(
  'invoice_series_counters',
  {
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id),
    seriesId: uuid('series_id')
      .notNull()
      .references(() => invoiceSeries.id),
    year: integer('year').notNull(),
    lastNumber: integer('last_number').notNull().default(0),
  },
  (t) => [
    primaryKey({ columns: [t.seriesId, t.year] }),
    index('invoice_series_counters_company_idx').on(t.companyId, t.seriesId),
    check(
      'invoice_series_counters_valores',
      sql`${t.lastNumber} >= 0 AND ${t.year} BETWEEN 2000 AND 2999`,
    ),
  ],
);

/**
 * Factura B2B emitida: importes exactos en céntimos. Al emitirse se
 * materializa en `invoices` (venta aprobada, asiento y vencimientos).
 */
export const b2bInvoices = pgTable(
  'b2b_invoices',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id),
    seriesId: uuid('series_id')
      .notNull()
      .references(() => invoiceSeries.id),
    number: varchar('number', { length: 30 }),
    year: integer('year'),
    sequence: integer('sequence'),
    contactId: uuid('contact_id')
      .notNull()
      .references(() => contacts.id),
    issueDate: date('issue_date').notNull(),
    dueDate: date('due_date'),
    isp: boolean('isp').notNull().default(false),
    /** Retención de garantía en puntos básicos (500 = 5 %). */
    retentionBp: integer('retention_bp').notNull().default(0),
    retentionReleaseDate: date('retention_release_date'),
    rectifiesId: uuid('rectifies_id').references(
      (): AnyPgColumn => b2bInvoices.id,
    ),
    rectificationKind: varchar('rectification_kind', { length: 12 }),
    rectificationMotive: varchar('rectification_motive', { length: 2 }),
    rectificationReason: varchar('rectification_reason', { length: 240 }),
    facturaeReasonCode: varchar('facturae_reason_code', { length: 2 }),
    baseCents: bigint('base_cents', { mode: 'bigint' }).notNull(),
    vatCents: bigint('vat_cents', { mode: 'bigint' }).notNull(),
    selfAssessedVatCents: bigint('self_assessed_vat_cents', { mode: 'bigint' })
      .notNull()
      .default(sql`0`),
    retentionCents: bigint('retention_cents', { mode: 'bigint' }).notNull(),
    totalCents: bigint('total_cents', { mode: 'bigint' }).notNull(),
    payableCents: bigint('payable_cents', { mode: 'bigint' }).notNull(),
    status: varchar('status', { length: 12 }).notNull().default('borrador'),
    invoiceId: uuid('invoice_id').references(() => invoices.id),
    notes: text('notes'),
    createdBy: uuid('created_by').references(() => users.id),
    issuedBy: uuid('issued_by').references(() => users.id),
    issuedAt: timestamp('issued_at', { withTimezone: true }),
    version: integer('version').notNull().default(1),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    uniqueIndex('b2b_invoices_company_number_unique')
      .on(t.companyId, t.number)
      .where(sql`${t.number} IS NOT NULL`),
    uniqueIndex('b2b_invoices_series_sequence_unique')
      .on(t.companyId, t.seriesId, t.year, t.sequence)
      .where(sql`${t.sequence} IS NOT NULL`),
    uniqueIndex('b2b_invoices_invoice_unique')
      .on(t.invoiceId)
      .where(sql`${t.invoiceId} IS NOT NULL`),
    index('b2b_invoices_company_status_idx').on(t.companyId, t.status),
    index('b2b_invoices_company_contact_idx').on(t.companyId, t.contactId),
    check(
      'b2b_invoices_importes',
      sql`${t.totalCents} = ${t.baseCents} + ${t.vatCents} AND ${t.payableCents} = ${t.totalCents} - ${t.retentionCents} AND (NOT ${t.isp} OR ${t.vatCents} = 0)`,
    ),
    check(
      'b2b_invoices_estado',
      sql`${t.status} IN ('borrador', 'emitida', 'anulada') AND (${t.status} <> 'emitida' OR (${t.number} IS NOT NULL AND ${t.invoiceId} IS NOT NULL AND ${t.issuedAt} IS NOT NULL))`,
    ),
    check(
      'b2b_invoices_rectificacion',
      sql`(${t.rectifiesId} IS NULL) = (${t.rectificationKind} IS NULL) AND (${t.rectifiesId} IS NULL) = (${t.rectificationMotive} IS NULL) AND (${t.rectifiesId} IS NULL) = (${t.facturaeReasonCode} IS NULL) AND (${t.rectificationMotive} IS NULL OR ${t.rectificationMotive} IN ('R1', 'R2', 'R3', 'R4')) AND (${t.rectificationKind} IS NULL OR ${t.rectificationKind} IN ('total', 'diferencias'))`,
    ),
    check(
      'b2b_invoices_valores',
      sql`${t.retentionBp} BETWEEN 0 AND 2000 AND ${t.version} > 0 AND (${t.dueDate} IS NULL OR ${t.dueDate} >= ${t.issueDate})`,
    ),
  ],
);

/** Línea B2B: cantidad en milésimas, precio en diezmilésimas, base en céntimos. */
export const b2bInvoiceLines = pgTable(
  'b2b_invoice_lines',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id),
    b2bInvoiceId: uuid('b2b_invoice_id')
      .notNull()
      .references(() => b2bInvoices.id, { onDelete: 'cascade' }),
    position: integer('position').notNull(),
    description: varchar('description', { length: 500 }).notNull(),
    quantityMilli: bigint('quantity_milli', { mode: 'bigint' }).notNull(),
    unitPriceTenThousandths: bigint('unit_price_ten_thousandths', {
      mode: 'bigint',
    }).notNull(),
    baseCents: bigint('base_cents', { mode: 'bigint' }).notNull(),
    /** Tipo de IVA en puntos básicos (2100 = 21 %). */
    vatRateBp: integer('vat_rate_bp').notNull(),
    projectId: uuid('project_id').references(() => projects.id),
    costCenterId: uuid('cost_center_id').references(() => costCenters.id),
  },
  (t) => [
    uniqueIndex('b2b_invoice_lines_position_unique').on(
      t.b2bInvoiceId,
      t.position,
    ),
    index('b2b_invoice_lines_company_project_idx')
      .on(t.companyId, t.projectId)
      .where(sql`${t.projectId} IS NOT NULL`),
    check(
      'b2b_invoice_lines_obra_o_centro',
      sql`(${t.projectId} IS NULL) <> (${t.costCenterId} IS NULL)`,
    ),
    check(
      'b2b_invoice_lines_valores',
      sql`${t.quantityMilli} <> 0 AND ${t.vatRateBp} IN (0, 400, 500, 1000, 2100) AND ${t.position} > 0`,
    ),
  ],
);

/**
 * Transporte fiscal (carta de porte / documento de control): expedición de
 * mercancía con origen, destino, transportista y obra; estado operativo y
 * estado fiscal (vinculado a la factura B2B que la documenta).
 */
export const fiscalTransports = pgTable(
  'fiscal_transports',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id),
    number: varchar('number', { length: 30 }),
    projectId: uuid('project_id')
      .notNull()
      .references(() => projects.id),
    b2bInvoiceId: uuid('b2b_invoice_id').references(() => b2bInvoices.id),
    shipperName: varchar('shipper_name', { length: 200 }).notNull(),
    shipperTaxId: varchar('shipper_tax_id', { length: 20 }).notNull(),
    carrierContactId: uuid('carrier_contact_id')
      .notNull()
      .references(() => contacts.id),
    carrierTaxId: varchar('carrier_tax_id', { length: 20 }).notNull(),
    consigneeContactId: uuid('consignee_contact_id')
      .notNull()
      .references(() => contacts.id),
    vehiclePlate: varchar('vehicle_plate', { length: 15 }).notNull(),
    trailerPlate: varchar('trailer_plate', { length: 15 }),
    originAddress: varchar('origin_address', { length: 200 }).notNull(),
    originPostalCode: varchar('origin_postal_code', { length: 5 }).notNull(),
    destinationAddress: varchar('destination_address', {
      length: 200,
    }).notNull(),
    destinationPostalCode: varchar('destination_postal_code', {
      length: 5,
    }).notNull(),
    loadDate: date('load_date').notNull(),
    deliveryDate: date('delivery_date'),
    status: varchar('status', { length: 12 }).notNull().default('borrador'),
    fiscalStatus: varchar('fiscal_status', { length: 12 })
      .notNull()
      .default('sin_factura'),
    totalWeightGrams: bigint('total_weight_grams', {
      mode: 'bigint',
    }).notNull(),
    goodsValueCents: bigint('goods_value_cents', { mode: 'bigint' }).notNull(),
    cancelReason: varchar('cancel_reason', { length: 240 }),
    createdBy: uuid('created_by').references(() => users.id),
    version: integer('version').notNull().default(1),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    uniqueIndex('fiscal_transports_company_number_unique')
      .on(t.companyId, t.number)
      .where(sql`${t.number} IS NOT NULL`),
    index('fiscal_transports_company_project_idx').on(t.companyId, t.projectId),
    index('fiscal_transports_company_invoice_idx')
      .on(t.companyId, t.b2bInvoiceId)
      .where(sql`${t.b2bInvoiceId} IS NOT NULL`),
    check(
      'fiscal_transports_estado',
      sql`${t.status} IN ('borrador', 'expedido', 'entregado', 'anulado') AND ${t.fiscalStatus} IN ('sin_factura', 'facturado') AND (${t.status} = 'borrador' OR ${t.status} = 'anulado' OR ${t.number} IS NOT NULL) AND (${t.status} <> 'entregado' OR ${t.deliveryDate} IS NOT NULL) AND (${t.fiscalStatus} = 'sin_factura') = (${t.b2bInvoiceId} IS NULL) AND (${t.status} <> 'anulado' OR ${t.cancelReason} IS NOT NULL)`,
    ),
    check(
      'fiscal_transports_valores',
      sql`${t.totalWeightGrams} > 0 AND ${t.goodsValueCents} >= 0 AND ${t.version} > 0 AND (${t.deliveryDate} IS NULL OR ${t.deliveryDate} >= ${t.loadDate}) AND (${t.originAddress}, ${t.originPostalCode}) IS DISTINCT FROM (${t.destinationAddress}, ${t.destinationPostalCode})`,
    ),
  ],
);

/** Mercancía transportada: cantidad en milésimas, peso en gramos, valor en céntimos. */
export const fiscalTransportLines = pgTable(
  'fiscal_transport_lines',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id),
    transportId: uuid('transport_id')
      .notNull()
      .references(() => fiscalTransports.id, { onDelete: 'cascade' }),
    position: integer('position').notNull(),
    description: varchar('description', { length: 300 }).notNull(),
    articleId: uuid('article_id').references(() => stockArticles.id),
    quantityMilli: bigint('quantity_milli', { mode: 'bigint' }).notNull(),
    unit: varchar('unit', { length: 10 }).notNull(),
    weightGrams: bigint('weight_grams', { mode: 'bigint' }).notNull(),
    valueCents: bigint('value_cents', { mode: 'bigint' }).notNull(),
  },
  (t) => [
    uniqueIndex('fiscal_transport_lines_position_unique').on(
      t.transportId,
      t.position,
    ),
    check(
      'fiscal_transport_lines_valores',
      sql`${t.quantityMilli} > 0 AND ${t.weightGrams} > 0 AND ${t.valueCents} >= 0 AND ${t.position} > 0`,
    ),
  ],
);

export type InvoiceSeries = typeof invoiceSeries.$inferSelect;
export type B2bInvoice = typeof b2bInvoices.$inferSelect;
export type B2bInvoiceLine = typeof b2bInvoiceLines.$inferSelect;
export type FiscalTransport = typeof fiscalTransports.$inferSelect;
export type FiscalTransportLine = typeof fiscalTransportLines.$inferSelect;
