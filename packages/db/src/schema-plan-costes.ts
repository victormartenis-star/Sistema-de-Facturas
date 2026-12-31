import { sql, type SQL } from 'drizzle-orm';
import {
  bigint,
  boolean,
  check,
  index,
  integer,
  numeric,
  pgTable,
  smallint,
  timestamp,
  uniqueIndex,
  uuid,
  varchar,
  type AnyPgColumn,
} from 'drizzle-orm/pg-core';
import { companies, costCenters, projects, users } from './schema';

/* ─── Opción 4 · Fase 41 (0117): plan de costes por centro y clase ─── */

/**
 * Plan anual de costes de la empresa (SAP CO-OM KP06 con versiones / Oracle
 * Budgetary Control). `inicial`, `revisada` (sustituye a la vigente al
 * aprobarse) o `forecast` (solo comparación). `borrador` → `aprobado` →
 * `sustituido`. Un plan vigente (no forecast) y un forecast aprobados por
 * empresa y ejercicio. Importes en céntimos.
 */
export const costPlans = pgTable(
  'cost_plans',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id),
    year: smallint('year').notNull(),
    kind: varchar('kind', { length: 10 }).notNull().default('inicial'),
    status: varchar('status', { length: 12 }).notNull().default('borrador'),
    name: varchar('name', { length: 160 }).notNull(),
    basePlanId: uuid('base_plan_id').references(
      (): AnyPgColumn => costPlans.id,
    ),
    notes: varchar('notes', { length: 500 }),
    totalCents: bigint('total_cents', { mode: 'bigint' })
      .notNull()
      .default(sql`0`),
    createdBy: uuid('created_by')
      .notNull()
      .references(() => users.id),
    approvedBy: uuid('approved_by').references(() => users.id),
    approvedAt: timestamp('approved_at', { withTimezone: true }),
    supersededAt: timestamp('superseded_at', { withTimezone: true }),
    version: integer('version').notNull().default(1),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    uniqueIndex('cost_plans_vigente_unique')
      .on(t.companyId, t.year)
      .where(sql`${t.status} = 'aprobado' AND ${t.kind} <> 'forecast'`),
    uniqueIndex('cost_plans_forecast_unique')
      .on(t.companyId, t.year)
      .where(sql`${t.status} = 'aprobado' AND ${t.kind} = 'forecast'`),
    index('cost_plans_company_year_idx').on(t.companyId, t.year, t.status),
    check(
      'cost_plans_estado',
      sql`${t.year} BETWEEN 2000 AND 2100
        AND ${t.kind} IN ('inicial', 'revisada', 'forecast')
        AND ${t.status} IN ('borrador', 'aprobado', 'sustituido')
        AND ${t.totalCents} >= 0 AND ${t.version} > 0
        AND (${t.basePlanId} IS NULL OR ${t.basePlanId} <> ${t.id})
        AND (${t.kind} = 'inicial' OR ${t.basePlanId} IS NOT NULL)
        AND (${t.status} = 'borrador') = (${t.approvedAt} IS NULL AND ${t.approvedBy} IS NULL)
        AND (${t.status} = 'sustituido') = (${t.supersededAt} IS NOT NULL)`,
    ),
  ],
);

/**
 * Línea mensual del plan: centro × clase de coste (prefijo de cuenta `6…`) ×
 * mes, con el método con que se repartió el anual (`repartirPlanMensual`).
 * Solo se reescriben mientras el plan está en borrador.
 */
export const costPlanLines = pgTable(
  'cost_plan_lines',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id),
    planId: uuid('plan_id')
      .notNull()
      .references(() => costPlans.id, { onDelete: 'restrict' }),
    costCenterId: uuid('cost_center_id')
      .notNull()
      .references(() => costCenters.id, { onDelete: 'restrict' }),
    accountPrefix: varchar('account_prefix', { length: 10 }).notNull(),
    distribution: varchar('distribution', { length: 10 }).notNull(),
    month: smallint('month').notNull(),
    amountCents: bigint('amount_cents', { mode: 'bigint' }).notNull(),
  },
  (t) => [
    uniqueIndex('cost_plan_lines_unique').on(
      t.planId,
      t.costCenterId,
      t.accountPrefix,
      t.month,
    ),
    index('cost_plan_lines_company_centro_idx').on(
      t.companyId,
      t.costCenterId,
      t.accountPrefix,
    ),
    check(
      'cost_plan_lines_valores',
      sql`${t.month} BETWEEN 1 AND 12 AND ${t.amountCents} >= 0
        AND ${t.accountPrefix} ~ '^6[0-9]{0,9}$'
        AND ${t.distribution} IN ('lineal', 'estacional', 'manual')`,
    ),
  ],
);

const reglaValida = (t: {
  kind: AnyPgColumn;
  level: AnyPgColumn;
  costCenterId: AnyPgColumn;
  projectId: AnyPgColumn;
  accountPrefix: AnyPgColumn;
  thresholdPct: AnyPgColumn;
  thresholdCents: AnyPgColumn;
}): SQL => sql`(${t.kind} = 'presupuesto' AND ${t.projectId} IS NULL
    AND ${t.accountPrefix} IS NULL AND ${t.thresholdCents} IS NULL
    AND ${t.thresholdPct} IS NOT NULL AND ${t.thresholdPct} BETWEEN 0 AND 100)
  OR (${t.kind} = 'ratio_compras' AND ${t.costCenterId} IS NULL
    AND ${t.accountPrefix} IS NULL AND ${t.thresholdCents} IS NULL
    AND ${t.thresholdPct} IS NOT NULL AND ${t.thresholdPct} > 0 AND ${t.thresholdPct} <= 100
    AND ${t.level} IN ('informar', 'avisar'))
  OR (${t.kind} = 'cuenta_cajon' AND ${t.projectId} IS NULL
    AND ${t.costCenterId} IS NULL AND ${t.accountPrefix} IS NOT NULL
    AND ${t.accountPrefix} ~ '^6[0-9]{0,9}$' AND ${t.thresholdPct} IS NULL
    AND ${t.thresholdCents} IS NOT NULL AND ${t.thresholdCents} >= 0)`;

/**
 * Reglas del control preventivo: `presupuesto` (tolerancia % sobre el plan,
 * por centro o general), `ratio_compras` (objetivo de compras sobre ventas,
 * por obra o general; solo informa o avisa) y `cuenta_cajon` (umbral en
 * céntimos al imputar en una cuenta «otros», p. ej. 629). Niveles: informar,
 * avisar, bloquear (autoriza `ROLES_APROBADOR`). Una activa por ámbito (lo
 * garantiza el servicio con bloqueo consultivo).
 */
export const costControlRules = pgTable(
  'cost_control_rules',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id),
    kind: varchar('kind', { length: 16 }).notNull(),
    level: varchar('level', { length: 10 }).notNull(),
    costCenterId: uuid('cost_center_id').references(() => costCenters.id, {
      onDelete: 'restrict',
    }),
    projectId: uuid('project_id').references(() => projects.id),
    accountPrefix: varchar('account_prefix', { length: 10 }),
    thresholdPct: numeric('threshold_pct', { precision: 5, scale: 2 }),
    thresholdCents: bigint('threshold_cents', { mode: 'bigint' }),
    isActive: boolean('is_active').notNull().default(true),
    notes: varchar('notes', { length: 240 }),
    createdBy: uuid('created_by')
      .notNull()
      .references(() => users.id),
    version: integer('version').notNull().default(1),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    index('cost_control_rules_company_kind_idx').on(
      t.companyId,
      t.kind,
      t.isActive,
    ),
    check(
      'cost_control_rules_valores',
      sql`${t.kind} IN ('presupuesto', 'ratio_compras', 'cuenta_cajon')
        AND ${t.level} IN ('informar', 'avisar', 'bloquear')
        AND ${t.version} > 0 AND (${reglaValida(t)})`,
    ),
  ],
);

export type CostPlan = typeof costPlans.$inferSelect;
export type CostPlanLine = typeof costPlanLines.$inferSelect;
export type CostControlRule = typeof costControlRules.$inferSelect;
