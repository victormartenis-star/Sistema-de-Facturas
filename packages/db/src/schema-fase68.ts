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
  smallint,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
  varchar,
} from 'drizzle-orm/pg-core';
import { budgets, companies, contacts, projects, users } from './schema';

// Fase 68. Comercial: oportunidades, ofertas, competidores y licitaciones
// (migración 0131). Nada se borra; lo decidido no cambia (triggers en la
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
const TIPOLOGIAS = sql.raw(
  `('residencial', 'rehabilitacion', 'mantenimiento', 'obra_civil', 'industrial', 'otra')`,
);

/** Parámetros comerciales de la empresa: margen mínimo de oferta. */
export const commercialSettings = pgTable(
  'commercial_settings',
  {
    ...registro(),
    minMarginBps: integer('min_margin_bps').notNull(),
    updatedBy: quien('updated_by').notNull(),
  },
  (t) => [
    uniqueIndex('commercial_settings_company_unique').on(t.companyId),
    check(
      'commercial_settings_valid',
      sql`${t.version} > 0 AND ${t.minMarginBps} BETWEEN -9999 AND 9999`,
    ),
  ],
);

/** Licitación pública: requisitos, calendario y garantía provisional. */
export const tenders = pgTable(
  'tenders',
  {
    ...registro(),
    reference: varchar('reference', { length: 60 }).notNull(),
    organism: varchar('organism', { length: 200 }).notNull(),
    title: varchar('title', { length: 300 }).notNull(),
    typology: varchar('typology', { length: 16 }).notNull(),
    estimatedValueCents: centimos('estimated_value_cents').notNull(),
    durationMonths: smallint('duration_months').notNull(),
    deadline: date('deadline').notNull(),
    openingDate: date('opening_date'),
    requiredGroup: char('required_group', { length: 1 }),
    requiredSubgroup: smallint('required_subgroup'),
    provisionalGuaranteeCents: centimos('provisional_guarantee_cents'),
    solvency: text('solvency'),
    notes: text('notes'),
    status: varchar('status', { length: 10 }).notNull().default('abierta'),
    updatedBy: quien('updated_by').notNull(),
    discardedBy: quien('discarded_by'),
    discardedAt: cuando('discarded_at'),
    discardReason: varchar('discard_reason', { length: 500 }),
  },
  (t) => [
    unique('tenders_company_id_unique').on(t.companyId, t.id),
    uniqueIndex('tenders_reference_unique').on(t.companyId, t.reference),
    check(
      'tenders_valid',
      sql`${t.version} > 0
    AND ${t.typology} IN ${TIPOLOGIAS}
    AND ${t.status} IN ('abierta', 'descartada')
    AND ${t.estimatedValueCents} > 0
    AND ${t.durationMonths} BETWEEN 1 AND 600
    AND (${t.openingDate} IS NULL OR ${t.openingDate} >= ${t.deadline})
    AND (${t.requiredGroup} IS NULL) = (${t.requiredSubgroup} IS NULL)
    AND (${t.requiredGroup} IS NULL OR ${t.requiredGroup} ~ '^[A-K]$')
    AND (${t.requiredSubgroup} IS NULL OR ${t.requiredSubgroup} BETWEEN 1 AND 9)
    AND (${t.provisionalGuaranteeCents} IS NULL OR ${t.provisionalGuaranteeCents} >= 0)
    AND (${t.status} = 'descartada') = (${t.discardedBy} IS NOT NULL)
    AND (${t.discardedBy} IS NULL) = (${t.discardedAt} IS NULL)
    AND (${t.discardedBy} IS NULL) = (${t.discardReason} IS NULL)`,
    ),
  ],
);

/** Oportunidad del embudo comercial; al adjudicarse, apunta a su obra. */
export const opportunities = pgTable(
  'opportunities',
  {
    ...registro(),
    code: varchar('code', { length: 30 }).notNull(),
    title: varchar('title', { length: 200 }).notNull(),
    clientId: uuid('client_id'),
    typology: varchar('typology', { length: 16 }).notNull(),
    procurement: varchar('procurement', { length: 8 }).notNull(),
    tenderId: uuid('tender_id'),
    estimatedAmountCents: centimos('estimated_amount_cents'),
    probabilityBps: integer('probability_bps').notNull(),
    decisionDate: date('decision_date'),
    stage: varchar('stage', { length: 12 }).notNull().default('prospecto'),
    projectId: uuid('project_id').references(() => projects.id),
    notes: text('notes'),
    updatedBy: quien('updated_by').notNull(),
    closedBy: quien('closed_by'),
    closedAt: cuando('closed_at'),
    closeReason: varchar('close_reason', { length: 500 }),
    winnerName: varchar('winner_name', { length: 200 }),
    winnerAmountCents: centimos('winner_amount_cents'),
  },
  (t) => [
    unique('opportunities_company_id_unique').on(t.companyId, t.id),
    uniqueIndex('opportunities_code_unique').on(t.companyId, t.code),
    uniqueIndex('opportunities_tender_unique')
      .on(t.companyId, t.tenderId)
      .where(sql`tender_id IS NOT NULL`),
    uniqueIndex('opportunities_project_unique')
      .on(t.projectId)
      .where(sql`project_id IS NOT NULL`),
    index('opportunities_stage_idx').on(t.companyId, t.stage),
    foreignKey({
      name: 'opportunities_client_fk',
      columns: [t.companyId, t.clientId],
      foreignColumns: [contacts.companyId, contacts.id],
    }),
    foreignKey({
      name: 'opportunities_tender_fk',
      columns: [t.companyId, t.tenderId],
      foreignColumns: [tenders.companyId, tenders.id],
    }),
    check(
      'opportunities_valid',
      sql`${t.version} > 0
    AND ${t.typology} IN ${TIPOLOGIAS}
    AND ${t.procurement} IN ('privada', 'publica')
    AND (${t.tenderId} IS NULL OR ${t.procurement} = 'publica')
    AND ${t.stage} IN ('prospecto', 'estudio', 'presentada', 'adjudicada', 'perdida', 'descartada')
    AND ${t.probabilityBps} BETWEEN 0 AND 10000
    AND (${t.estimatedAmountCents} IS NULL OR ${t.estimatedAmountCents} >= 0)
    AND (${t.stage} = 'adjudicada') = (${t.projectId} IS NOT NULL)
    AND (${t.stage} IN ('adjudicada', 'perdida', 'descartada')) = (${t.closedBy} IS NOT NULL)
    AND (${t.closedBy} IS NULL) = (${t.closedAt} IS NULL)
    AND (${t.closeReason} IS NULL OR ${t.stage} IN ('perdida', 'descartada'))
    AND (${t.stage} IN ('perdida', 'descartada')) = (${t.closeReason} IS NOT NULL)
    AND (${t.winnerName} IS NULL OR ${t.stage} = 'perdida')
    AND (${t.winnerAmountCents} IS NULL OR (${t.winnerName} IS NOT NULL AND ${t.winnerAmountCents} >= 0))`,
    ),
  ],
);

/**
 * Versión de la oferta de una oportunidad, con su estudio de costes. Solo
 * una viva (borrador o presentada) por oportunidad; las anteriores quedan
 * sustituidas.
 */
export const bids = pgTable(
  'bids',
  {
    ...registro(),
    opportunityId: uuid('opportunity_id').notNull(),
    number: smallint('number').notNull(),
    status: varchar('status', { length: 10 }).notNull().default('borrador'),
    /** [{ codigo, concepto, unidad, cantidadMilesimas, costeUnitarioCentimos, origen }]. */
    lines: jsonb('lines')
      .notNull()
      .default(sql`'[]'::jsonb`),
    costCents: centimos('cost_cents').notNull(),
    unpricedLines: integer('unpriced_lines').notNull().default(0),
    targetMarginBps: integer('target_margin_bps'),
    saleCents: centimos('sale_cents').notNull(),
    marginBps: integer('margin_bps'),
    validUntil: date('valid_until'),
    notes: text('notes'),
    updatedBy: quien('updated_by').notNull(),
    marginApprovedBy: quien('margin_approved_by'),
    marginApprovedAt: cuando('margin_approved_at'),
    submittedBy: quien('submitted_by'),
    submittedAt: cuando('submitted_at'),
    decidedBy: quien('decided_by'),
    decidedAt: cuando('decided_at'),
    decisionDate: date('decision_date'),
    projectId: uuid('project_id').references(() => projects.id),
    budgetId: uuid('budget_id').references(() => budgets.id),
  },
  (t) => [
    unique('bids_company_id_unique').on(t.companyId, t.id),
    uniqueIndex('bids_number_unique').on(t.opportunityId, t.number),
    uniqueIndex('bids_live_unique')
      .on(t.opportunityId)
      .where(sql`status IN ('borrador', 'presentada')`),
    index('bids_company_status_idx').on(t.companyId, t.status),
    foreignKey({
      name: 'bids_opportunity_fk',
      columns: [t.companyId, t.opportunityId],
      foreignColumns: [opportunities.companyId, opportunities.id],
    }),
    check(
      'bids_valid',
      sql`${t.version} > 0
    AND ${t.number} > 0
    AND ${t.status} IN ('borrador', 'presentada', 'adjudicada', 'perdida', 'sustituida')
    AND jsonb_typeof(${t.lines}) = 'array'
    AND ${t.costCents} >= 0
    AND ${t.saleCents} >= 0
    AND ${t.unpricedLines} >= 0
    AND (${t.targetMarginBps} IS NULL OR ${t.targetMarginBps} BETWEEN -9999 AND 9999)
    AND (${t.marginBps} IS NULL OR ${t.marginBps} >= -1000000)
    AND (${t.marginApprovedBy} IS NULL) = (${t.marginApprovedAt} IS NULL)
    AND (${t.marginApprovedBy} IS NULL OR ${t.marginApprovedBy} <> ${t.createdBy})
    AND (${t.submittedBy} IS NULL) = (${t.submittedAt} IS NULL)
    AND (${t.status} IN ('presentada', 'adjudicada', 'perdida') AND ${t.submittedBy} IS NOT NULL OR ${t.status} IN ('borrador', 'sustituida'))
    AND (${t.status} IN ('adjudicada', 'perdida')) = (${t.decidedBy} IS NOT NULL)
    AND (${t.decidedBy} IS NULL) = (${t.decidedAt} IS NULL)
    AND (${t.decidedBy} IS NULL) = (${t.decisionDate} IS NULL)
    AND (${t.status} = 'adjudicada') = (${t.projectId} IS NOT NULL)
    AND (${t.budgetId} IS NULL OR ${t.projectId} IS NOT NULL)`,
    ),
  ],
);

/** Competidor en una oferta presentada; solo se añaden, a lo sumo un ganador. */
export const bidCompetitors = pgTable(
  'bid_competitors',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id),
    bidId: uuid('bid_id').notNull(),
    name: varchar('name', { length: 200 }).notNull(),
    amountCents: centimos('amount_cents'),
    winner: boolean('winner').notNull().default(false),
    notes: text('notes'),
    createdBy: uuid('created_by')
      .notNull()
      .references(() => users.id),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    index('bid_competitors_bid_idx').on(t.bidId),
    uniqueIndex('bid_competitors_winner_unique')
      .on(t.bidId)
      .where(sql`winner`),
    foreignKey({
      name: 'bid_competitors_bid_fk',
      columns: [t.companyId, t.bidId],
      foreignColumns: [bids.companyId, bids.id],
    }),
    check(
      'bid_competitors_valid',
      sql`${t.amountCents} IS NULL OR ${t.amountCents} >= 0`,
    ),
  ],
);
