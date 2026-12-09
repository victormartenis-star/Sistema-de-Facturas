/**
 * Opción 2 · Tramo 2 (0107) — Control presupuestario por obra, desviaciones
 * y alertas de umbral. Extiende el control de disponibilidad existente
 * (`project_budget_controls`, Fase 0057) sin tocarlo:
 *  - modificaciones presupuestarias por capítulo con aprobación segregada
 *    (vigente = presupuesto activo + modificaciones aprobadas);
 *  - umbrales de consumo por obra en puntos básicos (aviso y crítico);
 *  - fotos mensuales del control (inmutables) y alertas de desviación con
 *    su ciclo abierta → reconocida → resuelta.
 * Reglas puras en `@erp/shared/control-presupuestario-obra`.
 */
import { sql } from 'drizzle-orm';
import {
  bigint,
  check,
  date,
  index,
  integer,
  pgTable,
  smallint,
  timestamp,
  uniqueIndex,
  uuid,
  varchar,
} from 'drizzle-orm/pg-core';
import { budgets, companies, projects, users } from './schema';

export const budgetModifications = pgTable(
  'budget_modifications',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id),
    projectId: uuid('project_id')
      .notNull()
      .references(() => projects.id),
    /** Presupuesto activo de la obra al preparar la modificación. */
    budgetId: uuid('budget_id')
      .notNull()
      .references(() => budgets.id),
    reason: varchar('reason', { length: 500 }).notNull(),
    /** borrador → aprobada | rechazada | anulada. */
    status: varchar('status', { length: 10 }).notNull().default('borrador'),
    /** Suma con signo de las líneas (aumento > 0, reducción < 0). */
    totalDeltaCents: bigint('total_delta_cents', { mode: 'bigint' })
      .notNull()
      .default(sql`0`),
    linesCount: integer('lines_count').notNull().default(0),
    preparedBy: uuid('prepared_by')
      .notNull()
      .references(() => users.id),
    decidedBy: uuid('decided_by').references(() => users.id),
    decidedAt: timestamp('decided_at', { withTimezone: true }),
    decisionReason: varchar('decision_reason', { length: 500 }),
    version: integer('version').notNull().default(1),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    index('budget_modifications_company_project_idx').on(
      t.companyId,
      t.projectId,
      t.status,
    ),
    check(
      'budget_modifications_estado',
      sql`${t.status} IN ('borrador', 'aprobada', 'rechazada', 'anulada')
        AND ${t.version} > 0
        AND ${t.linesCount} >= 0
        AND char_length(btrim(${t.reason})) >= 5
        AND ((${t.status} = 'borrador') = (${t.decidedBy} IS NULL AND ${t.decidedAt} IS NULL))
        AND (${t.status} NOT IN ('rechazada', 'anulada') OR ${t.decisionReason} IS NOT NULL)`,
    ),
  ],
);

export const budgetModificationLines = pgTable(
  'budget_modification_lines',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id),
    modificationId: uuid('modification_id')
      .notNull()
      .references(() => budgetModifications.id),
    position: integer('position').notNull(),
    /** Capítulo del presupuesto (código antes del primer punto). */
    chapter: varchar('chapter', { length: 20 }).notNull(),
    description: varchar('description', { length: 240 }),
    deltaCents: bigint('delta_cents', { mode: 'bigint' }).notNull(),
  },
  (t) => [
    uniqueIndex('budget_modification_lines_posicion_unique').on(
      t.modificationId,
      t.position,
    ),
    index('budget_modification_lines_company_idx').on(
      t.companyId,
      t.modificationId,
    ),
    check(
      'budget_modification_lines_importe',
      sql`${t.deltaCents} <> 0 AND ${t.position} > 0 AND char_length(btrim(${t.chapter})) > 0`,
    ),
  ],
);

export const budgetThresholds = pgTable(
  'budget_thresholds',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id),
    projectId: uuid('project_id')
      .notNull()
      .references(() => projects.id),
    /** Consumo (comprometido + real + periodificado) / vigente, en pb. */
    warningBps: integer('warning_bps').notNull(),
    criticalBps: integer('critical_bps').notNull(),
    updatedBy: uuid('updated_by').references(() => users.id),
    version: integer('version').notNull().default(1),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    uniqueIndex('budget_thresholds_obra_unique').on(t.companyId, t.projectId),
    check(
      'budget_thresholds_rango',
      sql`${t.warningBps} > 0 AND ${t.warningBps} < ${t.criticalBps} AND ${t.criticalBps} <= 100000 AND ${t.version} > 0`,
    ),
  ],
);

export const budgetControlSnapshots = pgTable(
  'budget_control_snapshots',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id),
    projectId: uuid('project_id')
      .notNull()
      .references(() => projects.id),
    year: smallint('year').notNull(),
    month: smallint('month').notNull(),
    cutOffDate: date('cut_off_date').notNull(),
    originalCents: bigint('original_cents', { mode: 'bigint' }).notNull(),
    modificationsCents: bigint('modifications_cents', {
      mode: 'bigint',
    }).notNull(),
    currentCents: bigint('current_cents', { mode: 'bigint' }).notNull(),
    committedCents: bigint('committed_cents', { mode: 'bigint' }).notNull(),
    actualCents: bigint('actual_cents', { mode: 'bigint' }).notNull(),
    accruedCents: bigint('accrued_cents', { mode: 'bigint' }).notNull(),
    certifiedCents: bigint('certified_cents', { mode: 'bigint' }).notNull(),
    invoicedCents: bigint('invoiced_cents', { mode: 'bigint' }).notNull(),
    totalCents: bigint('total_cents', { mode: 'bigint' }).notNull(),
    availableCents: bigint('available_cents', { mode: 'bigint' }).notNull(),
    deviationCents: bigint('deviation_cents', { mode: 'bigint' }).notNull(),
    deviationBps: bigint('deviation_bps', { mode: 'bigint' }),
    consumptionBps: bigint('consumption_bps', { mode: 'bigint' }),
    /** sin_presupuesto | ok | aviso | critico. */
    level: varchar('level', { length: 16 }).notNull(),
    warningBps: integer('warning_bps').notNull(),
    criticalBps: integer('critical_bps').notNull(),
    createdBy: uuid('created_by')
      .notNull()
      .references(() => users.id),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    uniqueIndex('budget_control_snapshots_periodo_unique').on(
      t.companyId,
      t.projectId,
      t.year,
      t.month,
    ),
    check(
      'budget_control_snapshots_coherencia',
      sql`${t.month} BETWEEN 1 AND 12 AND ${t.year} BETWEEN 2000 AND 2100
        AND ${t.level} IN ('sin_presupuesto', 'ok', 'aviso', 'critico')
        AND ${t.currentCents} = ${t.originalCents} + ${t.modificationsCents}
        AND ${t.totalCents} = ${t.committedCents} + ${t.actualCents} + ${t.accruedCents}
        AND ${t.availableCents} = ${t.currentCents} - ${t.totalCents}
        AND ${t.deviationCents} = ${t.totalCents} - ${t.currentCents}`,
    ),
  ],
);

export const budgetDeviationAlerts = pgTable(
  'budget_deviation_alerts',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id),
    projectId: uuid('project_id')
      .notNull()
      .references(() => projects.id),
    /** Foto que la abrió o escaló por última vez. */
    snapshotId: uuid('snapshot_id')
      .notNull()
      .references(() => budgetControlSnapshots.id),
    level: varchar('level', { length: 10 }).notNull(),
    /** abierta → reconocida → resuelta (un escalado la reabre). */
    status: varchar('status', { length: 12 }).notNull().default('abierta'),
    observedBps: bigint('observed_bps', { mode: 'bigint' }).notNull(),
    thresholdBps: integer('threshold_bps').notNull(),
    deviationCents: bigint('deviation_cents', { mode: 'bigint' }).notNull(),
    openedAt: timestamp('opened_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
    acknowledgedBy: uuid('acknowledged_by').references(() => users.id),
    acknowledgedAt: timestamp('acknowledged_at', { withTimezone: true }),
    acknowledgeNote: varchar('acknowledge_note', { length: 500 }),
    resolvedAt: timestamp('resolved_at', { withTimezone: true }),
    resolvedBySnapshotId: uuid('resolved_by_snapshot_id').references(
      () => budgetControlSnapshots.id,
    ),
    version: integer('version').notNull().default(1),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    uniqueIndex('budget_deviation_alerts_viva_unique')
      .on(t.companyId, t.projectId)
      .where(sql`${t.status} IN ('abierta', 'reconocida')`),
    index('budget_deviation_alerts_company_status_idx').on(
      t.companyId,
      t.status,
    ),
    check(
      'budget_deviation_alerts_estado',
      sql`${t.level} IN ('aviso', 'critico')
        AND ${t.status} IN ('abierta', 'reconocida', 'resuelta')
        AND ${t.version} > 0
        AND (${t.status} <> 'reconocida' OR (${t.acknowledgedBy} IS NOT NULL AND ${t.acknowledgedAt} IS NOT NULL AND ${t.acknowledgeNote} IS NOT NULL))
        AND ((${t.status} = 'resuelta') = (${t.resolvedAt} IS NOT NULL AND ${t.resolvedBySnapshotId} IS NOT NULL))`,
    ),
  ],
);

export type BudgetModification = typeof budgetModifications.$inferSelect;
export type BudgetModificationLine =
  typeof budgetModificationLines.$inferSelect;
export type BudgetThreshold = typeof budgetThresholds.$inferSelect;
export type BudgetControlSnapshot = typeof budgetControlSnapshots.$inferSelect;
export type BudgetDeviationAlert = typeof budgetDeviationAlerts.$inferSelect;
