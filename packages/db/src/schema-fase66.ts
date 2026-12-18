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
import { companies, contacts, projects, users } from './schema';

// Fase 66. Compra estratégica de obra y subcontratación (migración 0129).
// Nada se borra; lo decidido, evaluado o cerrado no cambia (triggers en la
// migración).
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
  updatedAt: timestamp('updated_at', { withTimezone: true })
    .notNull()
    .defaultNow(),
  version: integer('version').notNull().default(1),
});
const quien = (nombre: string) => uuid(nombre).references(() => users.id);
const cuando = (nombre: string) => timestamp(nombre, { withTimezone: true });
const centimos = (nombre: string) => bigint(nombre, { mode: 'bigint' });
const nota = (nombre: string) => smallint(nombre);

/**
 * Banco de precios: un precio unitario por línea adjudicada (comparativo o
 * petición de ofertas) o alta manual. Solo se puede anular, con motivo.
 */
export const priceBankItems = pgTable(
  'price_bank_items',
  {
    ...registro(),
    source: varchar('source', { length: 12 }).notNull(),
    /** Línea de origen: oferta de comparativo o precio de la petición. */
    sourceRef: uuid('source_ref'),
    projectId: uuid('project_id').references(() => projects.id),
    contactId: uuid('contact_id'),
    family: varchar('family', { length: 60 }),
    zone: varchar('zone', { length: 60 }),
    unit: varchar('unit', { length: 10 }).notNull(),
    concept: varchar('concept', { length: 500 }).notNull(),
    /** `normalizarConcepto(concept)`: minúsculas, sin tildes, un espacio. */
    conceptKey: varchar('concept_key', { length: 500 }).notNull(),
    priceDate: date('price_date').notNull(),
    unitPriceCents: centimos('unit_price_cents').notNull(),
    /** Medición adjudicada en milésimas; sin ella en altas manuales. */
    quantityMilli: bigint('quantity_milli', { mode: 'bigint' }),
    voidedBy: quien('voided_by'),
    voidedAt: cuando('voided_at'),
    voidReason: varchar('void_reason', { length: 500 }),
  },
  (t) => [
    uniqueIndex('price_bank_items_source_unique')
      .on(t.companyId, t.source, t.sourceRef)
      .where(sql`source_ref IS NOT NULL`),
    index('price_bank_items_concept_idx').on(t.companyId, t.unit, t.conceptKey),
    index('price_bank_items_contact_idx').on(t.companyId, t.contactId),
    foreignKey({
      name: 'price_bank_items_contact_fk',
      columns: [t.companyId, t.contactId],
      foreignColumns: [contacts.companyId, contacts.id],
    }),
    check(
      'price_bank_items_valid',
      sql`${t.version} > 0
    AND ${t.source} IN ('comparativo', 'peticion', 'manual')
    AND (${t.source} = 'manual') = (${t.sourceRef} IS NULL)
    AND ${t.unitPriceCents} >= 0
    AND (${t.quantityMilli} IS NULL OR ${t.quantityMilli} > 0)
    AND (${t.voidedAt} IS NULL) = (${t.voidedBy} IS NULL)
    AND (${t.voidedAt} IS NULL) = (${t.voidReason} IS NULL)`,
    ),
  ],
);

/** Serie de índices de precios por mes, en milésimas, para actualizar precios. */
export const priceBankIndices = pgTable(
  'price_bank_indices',
  {
    ...registro(),
    series: varchar('series', { length: 40 }).notNull(),
    period: char('period', { length: 7 }).notNull(),
    valueMilli: bigint('value_milli', { mode: 'bigint' }).notNull(),
    source: varchar('source', { length: 200 }),
    updatedBy: quien('updated_by').notNull(),
  },
  (t) => [
    uniqueIndex('price_bank_indices_period_unique').on(
      t.companyId,
      t.series,
      t.period,
    ),
    check(
      'price_bank_indices_valid',
      sql`${t.version} > 0
    AND ${t.series} ~ '^[a-z0-9_-]{2,40}$'
    AND ${t.period} ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'
    AND ${t.valueMilli} > 0`,
    ),
  ],
);

/**
 * Evaluación de un proveedor o subcontrata. Cada una es una foto: la vigente
 * es la última; ninguna se corrige ni se borra.
 */
export const supplierEvaluations = pgTable(
  'supplier_evaluations',
  {
    ...registro(),
    contactId: uuid('contact_id').notNull(),
    projectId: uuid('project_id').references(() => projects.id),
    family: varchar('family', { length: 60 }),
    evaluatedOn: date('evaluated_on').notNull(),
    quality: nota('quality'),
    deadline: nota('deadline'),
    prl: nota('prl'),
    incidents: nota('incidents'),
    aftersales: nota('aftersales'),
    /** Facturación anual del proveedor (aportada o externa). */
    supplierTurnoverCents: centimos('supplier_turnover_cents'),
    /** Nuestras compras de los doce meses anteriores a la evaluación. */
    purchasesCents: centimos('purchases_cents').notNull(),
    dependencyBp: integer('dependency_bp'),
    scoreBp: integer('score_bp').notNull(),
    result: varchar('result', { length: 12 }).notNull(),
    vetoReason: varchar('veto_reason', { length: 10 }),
    notes: text('notes'),
  },
  (t) => [
    index('supplier_evaluations_contact_idx').on(
      t.companyId,
      t.contactId,
      t.evaluatedOn,
    ),
    foreignKey({
      name: 'supplier_evaluations_contact_fk',
      columns: [t.companyId, t.contactId],
      foreignColumns: [contacts.companyId, contacts.id],
    }),
    check(
      'supplier_evaluations_valid',
      sql`${t.version} > 0
    AND ${t.result} IN ('homologado', 'condicionado', 'vetado')
    AND (${t.vetoReason} IS NULL OR (${t.vetoReason} = 'prl' AND ${t.result} = 'vetado'))
    AND ${t.scoreBp} BETWEEN 0 AND 10000
    AND COALESCE(${t.quality}, ${t.deadline}, ${t.prl}, ${t.incidents}, ${t.aftersales}) IS NOT NULL
    AND (${t.quality} IS NULL OR ${t.quality} BETWEEN 0 AND 100)
    AND (${t.deadline} IS NULL OR ${t.deadline} BETWEEN 0 AND 100)
    AND (${t.prl} IS NULL OR ${t.prl} BETWEEN 0 AND 100)
    AND (${t.incidents} IS NULL OR ${t.incidents} BETWEEN 0 AND 100)
    AND (${t.aftersales} IS NULL OR ${t.aftersales} BETWEEN 0 AND 100)
    AND ${t.purchasesCents} >= 0
    AND (${t.supplierTurnoverCents} IS NULL OR ${t.supplierTurnoverCents} > 0)
    AND (${t.dependencyBp} IS NULL OR ${t.dependencyBp} >= 0)`,
    ),
  ],
);

/** Acuerdo marco con un proveedor: familia, vigencia, plazo de pago y rappel. */
export const frameworkAgreements = pgTable(
  'framework_agreements',
  {
    ...registro(),
    code: varchar('code', { length: 30 }).notNull(),
    contactId: uuid('contact_id').notNull(),
    family: varchar('family', { length: 60 }).notNull(),
    startDate: date('start_date').notNull(),
    endDate: date('end_date').notNull(),
    paymentDays: integer('payment_days').notNull(),
    /** Tramos `[{ desdeCentimos, pb }]` de menor a mayor (rappel a origen). */
    rappelTiers: jsonb('rappel_tiers')
      .notNull()
      .default(sql`'[]'::jsonb`),
    status: varchar('status', { length: 10 }).notNull().default('borrador'),
    updatedBy: quien('updated_by').notNull(),
    approvedBy: quien('approved_by'),
    approvedAt: cuando('approved_at'),
    cancelledBy: quien('cancelled_by'),
    cancelledAt: cuando('cancelled_at'),
    notes: text('notes'),
  },
  (t) => [
    unique('framework_agreements_company_id_unique').on(t.companyId, t.id),
    uniqueIndex('framework_agreements_code_unique').on(t.companyId, t.code),
    index('framework_agreements_contact_idx').on(t.companyId, t.contactId),
    foreignKey({
      name: 'framework_agreements_contact_fk',
      columns: [t.companyId, t.contactId],
      foreignColumns: [contacts.companyId, contacts.id],
    }),
    check(
      'framework_agreements_valid',
      sql`${t.version} > 0
    AND ${t.status} IN ('borrador', 'vigente', 'cancelado')
    AND ${t.startDate} <= ${t.endDate}
    AND ${t.paymentDays} BETWEEN 0 AND 60
    AND jsonb_typeof(${t.rappelTiers}) = 'array'
    AND (${t.approvedBy} IS NULL) = (${t.approvedAt} IS NULL)
    AND (${t.status} <> 'vigente' OR ${t.approvedBy} IS NOT NULL)
    AND (${t.status} <> 'borrador' OR ${t.approvedBy} IS NULL)
    AND (${t.approvedBy} IS NULL OR ${t.approvedBy} <> ${t.createdBy})
    AND (${t.cancelledBy} IS NULL) = (${t.cancelledAt} IS NULL)
    AND (${t.status} = 'cancelado') = (${t.cancelledBy} IS NOT NULL)`,
    ),
  ],
);

/**
 * Excepción a la disciplina de ofertas de un lote adjudicado (menos de tres
 * ofertas o no a la más barata): la pide uno y la decide otro de dirección.
 */
export const procurementExceptions = pgTable(
  'procurement_exceptions',
  {
    ...registro(),
    lotKind: varchar('lot_kind', { length: 12 }).notNull(),
    lotId: uuid('lot_id').notNull(),
    kind: varchar('kind', { length: 16 }).notNull(),
    reason: text('reason').notNull(),
    status: varchar('status', { length: 10 }).notNull().default('pendiente'),
    decidedBy: quien('decided_by'),
    decidedAt: cuando('decided_at'),
    decisionNote: varchar('decision_note', { length: 1000 }),
  },
  (t) => [
    uniqueIndex('procurement_exceptions_lot_unique')
      .on(t.companyId, t.lotKind, t.lotId, t.kind)
      .where(sql`status <> 'rechazada'`),
    index('procurement_exceptions_status_idx').on(t.companyId, t.status),
    check(
      'procurement_exceptions_valid',
      sql`${t.version} > 0
    AND ${t.lotKind} IN ('comparativo', 'peticion')
    AND ${t.kind} IN ('pocas_ofertas', 'no_mas_barato')
    AND ${t.status} IN ('pendiente', 'aprobada', 'rechazada')
    AND (${t.status} = 'pendiente') = (${t.decidedBy} IS NULL)
    AND (${t.decidedBy} IS NULL) = (${t.decidedAt} IS NULL)
    AND (${t.decidedBy} IS NULL) = (${t.decisionNote} IS NULL)
    AND (${t.decidedBy} IS NULL OR ${t.decidedBy} <> ${t.createdBy})`,
    ),
  ],
);

/** Cuadro de compras de un mes cerrado, con su huella. */
export const procurementKpisMonthly = pgTable(
  'procurement_kpis_monthly',
  {
    ...registro(),
    period: char('period', { length: 7 }).notNull(),
    summary: jsonb('summary').notNull(),
    fingerprint: char('fingerprint', { length: 64 }).notNull(),
  },
  (t) => [
    uniqueIndex('procurement_kpis_monthly_period_unique').on(
      t.companyId,
      t.period,
    ),
    check(
      'procurement_kpis_monthly_valid',
      sql`${t.version} > 0
    AND ${t.period} ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'
    AND ${t.fingerprint} ~ '^[0-9a-f]{64}$'`,
    ),
  ],
);
