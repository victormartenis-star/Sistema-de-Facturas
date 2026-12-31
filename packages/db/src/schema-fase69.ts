import { sql } from 'drizzle-orm';
import {
  bigint,
  char,
  check,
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
import { companies, users } from './schema';

// Fase 69. Plan financiero integrado a 12–36 meses (migración 0132): planes
// por escenario, sus palancas, cada cálculo (o reestimación tras un cierre)
// con sus líneas por mes y estado. Nada se borra; lo aprobado y lo calculado
// no cambia (triggers en la migración).
const quien = (nombre: string) => uuid(nombre).references(() => users.id);
const cuando = (nombre: string) => timestamp(nombre, { withTimezone: true });
const centimos = (nombre: string) => bigint(nombre, { mode: 'bigint' });
const MES = `'^[0-9]{4}-(0[1-9]|1[0-2])$'`;

/** Plan financiero: presupuesto o forecast, en un escenario. */
export const financialPlans = pgTable(
  'financial_plans',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id),
    code: varchar('code', { length: 30 }).notNull(),
    name: varchar('name', { length: 200 }).notNull(),
    kind: varchar('kind', { length: 12 }).notNull(),
    scenario: varchar('scenario', { length: 10 }).notNull().default('base'),
    /** Escenario derivado: su plan base. */
    basePlanId: uuid('base_plan_id'),
    startMonth: char('start_month', { length: 7 }).notNull(),
    months: smallint('months').notNull(),
    status: varchar('status', { length: 10 }).notNull().default('borrador'),
    /** Balance de partida en céntimos (texto), por masas. */
    opening: jsonb('opening').notNull(),
    openingSource: varchar('opening_source', { length: 8 }).notNull(),
    notes: text('notes'),
    createdBy: quien('created_by').notNull(),
    createdAt: cuando('created_at').notNull().defaultNow(),
    updatedBy: quien('updated_by').notNull(),
    updatedAt: cuando('updated_at').notNull().defaultNow(),
    approvedBy: quien('approved_by'),
    approvedAt: cuando('approved_at'),
    /** Cálculo congelado al aprobar. */
    approvedRunId: uuid('approved_run_id'),
    supersededBy: uuid('superseded_by'),
    supersededAt: cuando('superseded_at'),
    version: integer('version').notNull().default(1),
  },
  (t) => [
    unique('financial_plans_company_id_unique').on(t.companyId, t.id),
    uniqueIndex('financial_plans_code_unique').on(t.companyId, t.code),
    // Un solo presupuesto aprobado por ejercicio (año del mes de inicio).
    uniqueIndex('financial_plans_approved_budget_unique')
      .on(t.companyId, sql`left(start_month, 4)`)
      .where(sql`kind = 'presupuesto' AND status = 'aprobado'`),
    uniqueIndex('financial_plans_scenario_unique')
      .on(t.basePlanId, t.scenario)
      .where(sql`base_plan_id IS NOT NULL`),
    index('financial_plans_status_idx').on(t.companyId, t.kind, t.status),
    foreignKey({
      name: 'financial_plans_base_fk',
      columns: [t.companyId, t.basePlanId],
      foreignColumns: [t.companyId, t.id],
    }),
    foreignKey({
      name: 'financial_plans_superseded_fk',
      columns: [t.companyId, t.supersededBy],
      foreignColumns: [t.companyId, t.id],
    }),
    check(
      'financial_plans_valid',
      sql`${t.version} > 0
    AND ${t.kind} IN ('presupuesto', 'forecast')
    AND ${t.scenario} IN ('base', 'pesimista', 'optimista')
    AND (${t.scenario} = 'base') = (${t.basePlanId} IS NULL)
    AND ${t.startMonth} ~ ${sql.raw(MES)}
    AND ${t.months} BETWEEN 12 AND 36
    AND ${t.status} IN ('borrador', 'aprobado', 'sustituido')
    AND ${t.openingSource} IN ('mayor', 'manual')
    AND jsonb_typeof(${t.opening}) = 'object'
    AND (${t.status} = 'borrador') = (${t.approvedBy} IS NULL)
    AND (${t.approvedBy} IS NULL) = (${t.approvedAt} IS NULL)
    AND (${t.approvedBy} IS NULL) = (${t.approvedRunId} IS NULL)
    AND (${t.status} = 'aprobado' OR ${t.status} = 'borrador' OR ${t.supersededBy} IS NOT NULL)
    AND (${t.supersededBy} IS NULL) = (${t.supersededAt} IS NULL)
    AND (${t.supersededBy} IS NULL OR ${t.status} = 'sustituido')
    AND (${t.status} = 'borrador' OR (${t.kind} = 'presupuesto' AND ${t.scenario} = 'base'))
    AND (${t.supersededBy} IS NULL OR ${t.supersededBy} <> ${t.id})`,
    ),
  ],
);

/** Palanca del plan; con mes, un importe de ese mes de un vector. */
export const financialPlanDrivers = pgTable(
  'financial_plan_drivers',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id),
    planId: uuid('plan_id').notNull(),
    key: varchar('key', { length: 40 }).notNull(),
    month: char('month', { length: 7 }),
    value: bigint('value', { mode: 'bigint' }).notNull(),
    createdAt: cuando('created_at').notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('financial_plan_drivers_scalar_unique')
      .on(t.planId, t.key)
      .where(sql`month IS NULL`),
    uniqueIndex('financial_plan_drivers_month_unique')
      .on(t.planId, t.key, t.month)
      .where(sql`month IS NOT NULL`),
    index('financial_plan_drivers_company_idx').on(t.companyId, t.planId),
    foreignKey({
      name: 'financial_plan_drivers_plan_fk',
      columns: [t.companyId, t.planId],
      foreignColumns: [financialPlans.companyId, financialPlans.id],
    }),
    check(
      'financial_plan_drivers_valid',
      sql`${t.key} ~ '^[a-z_]+$'
    AND (${t.month} IS NULL OR ${t.month} ~ ${sql.raw(MES)})`,
    ),
  ],
);

/** Cálculo del plan: la versión que proyectó o la reestimación tras un cierre. */
export const forecastRuns = pgTable(
  'forecast_runs',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id),
    planId: uuid('plan_id').notNull(),
    kind: varchar('kind', { length: 8 }).notNull(),
    /** Versión del plan calculada. */
    planVersion: integer('plan_version').notNull(),
    /** Último mes con datos reales (solo en reestimaciones). */
    closedThrough: char('closed_through', { length: 7 }),
    inputsHash: char('inputs_hash', { length: 64 }).notNull(),
    summary: jsonb('summary').notNull(),
    maxImbalanceCents: centimos('max_imbalance_cents').notNull(),
    createdBy: quien('created_by').notNull(),
    createdAt: cuando('created_at').notNull().defaultNow(),
  },
  (t) => [
    unique('forecast_runs_company_id_unique').on(t.companyId, t.id),
    index('forecast_runs_plan_idx').on(t.companyId, t.planId, t.createdAt),
    foreignKey({
      name: 'forecast_runs_plan_fk',
      columns: [t.companyId, t.planId],
      foreignColumns: [financialPlans.companyId, financialPlans.id],
    }),
    check(
      'forecast_runs_valid',
      sql`${t.kind} IN ('calculo', 'rolling')
    AND ${t.planVersion} > 0
    AND (${t.kind} = 'rolling') = (${t.closedThrough} IS NOT NULL)
    AND (${t.closedThrough} IS NULL OR ${t.closedThrough} ~ ${sql.raw(MES)})
    AND ${t.inputsHash} ~ '^[0-9a-f]{64}$'
    AND ${t.maxImbalanceCents} >= 0`,
    ),
  ],
);

/** Importe de un concepto de un estado (PyG, balance o tesorería) en un mes. */
export const financialPlanLines = pgTable(
  'financial_plan_lines',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id),
    runId: uuid('run_id').notNull(),
    month: char('month', { length: 7 }).notNull(),
    statement: varchar('statement', { length: 10 }).notNull(),
    concept: varchar('concept', { length: 24 }).notNull(),
    /** «real» en los meses cerrados de una reestimación. */
    origin: varchar('origin', { length: 8 }).notNull().default('plan'),
    amountCents: centimos('amount_cents').notNull(),
  },
  (t) => [
    uniqueIndex('financial_plan_lines_unique').on(
      t.runId,
      t.statement,
      t.concept,
      t.month,
    ),
    index('financial_plan_lines_company_idx').on(t.companyId, t.runId),
    foreignKey({
      name: 'financial_plan_lines_run_fk',
      columns: [t.companyId, t.runId],
      foreignColumns: [forecastRuns.companyId, forecastRuns.id],
    }),
    check(
      'financial_plan_lines_valid',
      sql`${t.statement} IN ('pyg', 'balance', 'tesoreria')
    AND ${t.origin} IN ('plan', 'real')
    AND ${t.month} ~ ${sql.raw(MES)}`,
    ),
  ],
);
