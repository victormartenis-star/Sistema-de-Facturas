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
  companies,
  contacts,
  invoices,
  paymentMilestones,
  users,
} from './schema';

// Fase 70. Riesgo de crédito de clientes y gestión del cobro (migración 0136):
// límite de riesgo por cliente con propuesta y aprobación (SoD), scoring
// interno fechado, reclamación escalonada (ejecuciones y cartas) y seguro de
// crédito. Triggers en la migración: un límite decidido ya no cambia (salvo
// pasar de aprobado a sustituido) y no se borra; cartas, ejecuciones y
// scorings son inmutables.

const centimos = (nombre: string) => bigint(nombre, { mode: 'bigint' });
const empresa = () =>
  uuid('company_id')
    .notNull()
    .references(() => companies.id);
const creado = () =>
  timestamp('created_at', { withTimezone: true }).notNull().defaultNow();

/**
 * Límite de riesgo de un cliente. Lo propone administración y lo decide otra
 * persona aprobadora; al aprobar uno nuevo, el anterior queda sustituido.
 * `mode` = 'bloqueo' impide certificar por encima; 'aviso' solo avisa.
 */
export const customerCreditLimits = pgTable(
  'customer_credit_limits',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    companyId: empresa(),
    contactId: uuid('contact_id').notNull(),
    version: integer('version').notNull().default(1),
    limitCents: centimos('limit_cents').notNull(),
    mode: varchar('mode', { length: 8 }).notNull(),
    reviewDate: date('review_date').notNull(),
    reason: varchar('reason', { length: 500 }).notNull(),
    status: varchar('status', { length: 12 }).notNull().default('propuesto'),
    createdBy: uuid('created_by')
      .notNull()
      .references(() => users.id),
    createdAt: creado(),
    reviewedBy: uuid('reviewed_by').references(() => users.id),
    reviewedAt: timestamp('reviewed_at', { withTimezone: true }),
    reviewReason: varchar('review_reason', { length: 500 }),
    supersededAt: timestamp('superseded_at', { withTimezone: true }),
  },
  (t) => [
    foreignKey({
      name: 'customer_credit_limits_contact_fk',
      columns: [t.companyId, t.contactId],
      foreignColumns: [contacts.companyId, contacts.id],
    }),
    unique('customer_credit_limits_company_id_unique').on(t.companyId, t.id),
    uniqueIndex('customer_credit_limits_aprobado_unique')
      .on(t.companyId, t.contactId)
      .where(sql`status = 'aprobado'`),
    uniqueIndex('customer_credit_limits_propuesto_unique')
      .on(t.companyId, t.contactId)
      .where(sql`status = 'propuesto'`),
    check(
      'customer_credit_limits_valid',
      sql`${t.version} > 0 AND ${t.limitCents} >= 0
    AND ${t.mode} IN ('aviso', 'bloqueo')
    AND length(btrim(${t.reason})) > 0
    AND ${t.status} IN ('propuesto', 'aprobado', 'rechazado', 'sustituido')`,
    ),
    check(
      'customer_credit_limits_review',
      sql`(${t.status} = 'propuesto' AND ${t.reviewedBy} IS NULL AND ${t.reviewedAt} IS NULL)
    OR (${t.status} <> 'propuesto' AND ${t.reviewedBy} IS NOT NULL AND ${t.reviewedAt} IS NOT NULL
      AND ${t.createdBy} <> ${t.reviewedBy}
      AND (${t.status} <> 'rechazado' OR ${t.reviewReason} IS NOT NULL))`,
    ),
    check(
      'customer_credit_limits_sustituido',
      sql`(${t.status} = 'sustituido') = (${t.supersededAt} IS NOT NULL)`,
    ),
  ],
);

/**
 * Ejecución de la reclamación escalonada a una fecha (una por día). Sin
 * `created_by` la lanzó la tarea programada.
 */
export const dunningRuns = pgTable(
  'dunning_runs',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    companyId: empresa(),
    runDate: date('run_date').notNull(),
    source: varchar('source', { length: 10 }).notNull(),
    lateRateBp: integer('late_rate_bp').notNull(),
    letters: integer('letters').notNull(),
    pendingCents: centimos('pending_cents').notNull(),
    interestCents: centimos('interest_cents').notNull(),
    doubtfulCandidates: integer('doubtful_candidates').notNull(),
    createdBy: uuid('created_by').references(() => users.id),
    createdAt: creado(),
  },
  (t) => [
    unique('dunning_runs_company_id_unique').on(t.companyId, t.id),
    uniqueIndex('dunning_runs_date_unique').on(t.companyId, t.runDate),
    check(
      'dunning_runs_valid',
      sql`${t.source} IN ('manual', 'automatico')
    AND (${t.source} = 'automatico') = (${t.createdBy} IS NULL)
    AND ${t.lateRateBp} BETWEEN 0 AND 3000 AND ${t.letters} >= 0
    AND ${t.pendingCents} >= 0 AND ${t.interestCents} >= 0
    AND ${t.doubtfulCandidates} >= 0`,
    ),
  ],
);

/**
 * Carta de reclamación de un vencimiento: nivel 1 recordatorio, 2
 * reclamación y 3 requerimiento formal. Un nivel no se repite por vencimiento.
 */
export const dunningLetters = pgTable(
  'dunning_letters',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    companyId: empresa(),
    runId: uuid('run_id').notNull(),
    contactId: uuid('contact_id').notNull(),
    invoiceId: uuid('invoice_id')
      .notNull()
      .references(() => invoices.id),
    milestoneId: uuid('milestone_id')
      .notNull()
      .references(() => paymentMilestones.id),
    level: smallint('level').notNull(),
    template: varchar('template', { length: 16 }).notNull(),
    dueDate: date('due_date').notNull(),
    daysOverdue: integer('days_overdue').notNull(),
    pendingCents: centimos('pending_cents').notNull(),
    interestCents: centimos('interest_cents').notNull(),
    feeCents: centimos('fee_cents').notNull(),
    body: text('body').notNull(),
    createdAt: creado(),
  },
  (t) => [
    foreignKey({
      name: 'dunning_letters_run_fk',
      columns: [t.companyId, t.runId],
      foreignColumns: [dunningRuns.companyId, dunningRuns.id],
    }),
    foreignKey({
      name: 'dunning_letters_contact_fk',
      columns: [t.companyId, t.contactId],
      foreignColumns: [contacts.companyId, contacts.id],
    }),
    uniqueIndex('dunning_letters_level_unique').on(
      t.companyId,
      t.milestoneId,
      t.level,
    ),
    index('dunning_letters_contact_idx').on(t.companyId, t.contactId),
    check(
      'dunning_letters_valid',
      sql`${t.level} BETWEEN 1 AND 3
    AND ${t.template} IN ('recordatorio', 'reclamacion', 'requerimiento')
    AND ${t.daysOverdue} > 0 AND ${t.pendingCents} > 0
    AND ${t.interestCents} >= 0 AND ${t.feeCents} >= 0
    AND length(btrim(${t.body})) > 0`,
    ),
  ],
);

/** Scoring interno de un cliente a una fecha, con sus factores congelados. */
export const customerScores = pgTable(
  'customer_scores',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    companyId: empresa(),
    contactId: uuid('contact_id').notNull(),
    scoreDate: date('score_date').notNull(),
    points: smallint('points').notNull(),
    grade: char('grade', { length: 1 }).notNull(),
    factors: jsonb('factors').notNull(),
    runId: uuid('run_id'),
    createdAt: creado(),
  },
  (t) => [
    foreignKey({
      name: 'customer_scores_contact_fk',
      columns: [t.companyId, t.contactId],
      foreignColumns: [contacts.companyId, contacts.id],
    }),
    foreignKey({
      name: 'customer_scores_run_fk',
      columns: [t.companyId, t.runId],
      foreignColumns: [dunningRuns.companyId, dunningRuns.id],
    }),
    uniqueIndex('customer_scores_date_unique').on(
      t.companyId,
      t.contactId,
      t.scoreDate,
    ),
    check(
      'customer_scores_valid',
      sql`${t.points} BETWEEN 0 AND 100 AND ${t.grade} IN ('A', 'B', 'C', 'D', 'E')`,
    ),
  ],
);

/** Seguro de crédito contratado para un cliente. */
export const creditInsurance = pgTable(
  'credit_insurance',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    companyId: empresa(),
    contactId: uuid('contact_id').notNull(),
    insurer: varchar('insurer', { length: 120 }).notNull(),
    policyNumber: varchar('policy_number', { length: 40 }).notNull(),
    coveredCents: centimos('covered_cents').notNull(),
    coverageBp: integer('coverage_bp').notNull(),
    validFrom: date('valid_from').notNull(),
    validTo: date('valid_to').notNull(),
    noticeDays: smallint('notice_days').notNull(),
    createdBy: uuid('created_by')
      .notNull()
      .references(() => users.id),
    createdAt: creado(),
  },
  (t) => [
    foreignKey({
      name: 'credit_insurance_contact_fk',
      columns: [t.companyId, t.contactId],
      foreignColumns: [contacts.companyId, contacts.id],
    }),
    uniqueIndex('credit_insurance_policy_unique').on(
      t.companyId,
      t.contactId,
      t.policyNumber,
    ),
    check(
      'credit_insurance_valid',
      sql`length(btrim(${t.insurer})) > 0 AND length(btrim(${t.policyNumber})) > 0
    AND ${t.coveredCents} > 0 AND ${t.coverageBp} BETWEEN 1 AND 10000
    AND ${t.validTo} >= ${t.validFrom} AND ${t.noticeDays} BETWEEN 1 AND 365`,
    ),
  ],
);
