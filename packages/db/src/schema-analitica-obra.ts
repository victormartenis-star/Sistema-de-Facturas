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
import {
  certificacionesSubcontrata,
  companies,
  journalEntries,
  projects,
  proveedores,
  users,
} from './schema';
import { budgetControlSnapshots } from './schema-control-presupuestario-obra';

/* ─── Opción 2 · Tramo 3 (0108): periodificaciones complementarias, desglose por capítulo y CO-PA ─── */

/**
 * Periodificación complementaria de un mes (cierre de la Opción 2): obra
 * ejecutada pendiente de certificar (4309 / 7050) y servicios de subcontrata
 * devengados sin factura (6070 / 4009). `borrador` → `aprobada` (asiento a fin
 * de mes y contra-asiento el día 1 del mes siguiente en la misma transacción)
 * o `anulada` (solo desde borrador). Una viva por empresa y mes.
 */
export const complementaryAccruals = pgTable(
  'complementary_accruals',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id),
    year: smallint('year').notNull(),
    month: smallint('month').notNull(),
    status: varchar('status', { length: 10 }).notNull().default('borrador'),
    cutOffDate: date('cut_off_date').notNull(),
    reversalDate: date('reversal_date').notNull(),
    productionCents: bigint('production_cents', { mode: 'bigint' }).notNull(),
    servicesCents: bigint('services_cents', { mode: 'bigint' }).notNull(),
    totalCents: bigint('total_cents', { mode: 'bigint' }).notNull(),
    linesCount: integer('lines_count').notNull(),
    journalEntryId: uuid('journal_entry_id').references(
      () => journalEntries.id,
    ),
    reversalEntryId: uuid('reversal_entry_id').references(
      () => journalEntries.id,
    ),
    preparedBy: uuid('prepared_by')
      .notNull()
      .references(() => users.id),
    approvedBy: uuid('approved_by').references(() => users.id),
    approvedAt: timestamp('approved_at', { withTimezone: true }),
    cancelledBy: uuid('cancelled_by').references(() => users.id),
    cancelledAt: timestamp('cancelled_at', { withTimezone: true }),
    cancelReason: varchar('cancel_reason', { length: 500 }),
    version: integer('version').notNull().default(1),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    uniqueIndex('complementary_accruals_viva_unique')
      .on(t.companyId, t.year, t.month)
      .where(sql`${t.status} IN ('borrador', 'aprobada')`),
    index('complementary_accruals_company_periodo_idx').on(
      t.companyId,
      t.year,
      t.month,
    ),
    check(
      'complementary_accruals_estado',
      sql`${t.month} BETWEEN 1 AND 12 AND ${t.year} BETWEEN 2000 AND 2100
        AND ${t.status} IN ('borrador', 'aprobada', 'anulada')
        AND ${t.productionCents} >= 0 AND ${t.servicesCents} >= 0
        AND ${t.totalCents} = ${t.productionCents} + ${t.servicesCents}
        AND ${t.totalCents} > 0 AND ${t.linesCount} > 0 AND ${t.version} > 0
        AND ${t.reversalDate} > ${t.cutOffDate}
        AND (${t.status} = 'aprobada') = (${t.approvedAt} IS NOT NULL AND ${t.approvedBy} IS NOT NULL
          AND ${t.journalEntryId} IS NOT NULL AND ${t.reversalEntryId} IS NOT NULL)
        AND (${t.status} = 'anulada') = (${t.cancelledAt} IS NOT NULL AND ${t.cancelReason} IS NOT NULL)`,
    ),
  ],
);

/**
 * Línea de la periodificación complementaria (céntimos, base sin IVA).
 * `produccion`: ejecutado a origen declarado − certificado a origen al corte
 * (= importe), por obra. `servicio`: certificación de subcontrata aprobada sin
 * factura aprobada al corte, una vez por periodificación.
 */
export const complementaryAccrualLines = pgTable(
  'complementary_accrual_lines',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id),
    accrualId: uuid('accrual_id')
      .notNull()
      .references(() => complementaryAccruals.id),
    position: integer('position').notNull(),
    kind: varchar('kind', { length: 10 }).notNull(),
    projectId: uuid('project_id')
      .notNull()
      .references(() => projects.id),
    chapter: varchar('chapter', { length: 20 }),
    subcontractCertId: uuid('subcontract_cert_id').references(
      () => certificacionesSubcontrata.id,
    ),
    supplierId: uuid('supplier_id').references(() => proveedores.id),
    description: varchar('description', { length: 240 }).notNull(),
    executedCents: bigint('executed_cents', { mode: 'bigint' }),
    certifiedCents: bigint('certified_cents', { mode: 'bigint' }),
    amountCents: bigint('amount_cents', { mode: 'bigint' }).notNull(),
    account: varchar('account', { length: 10 }).notNull(),
  },
  (t) => [
    uniqueIndex('complementary_accrual_lines_pos_unique').on(
      t.accrualId,
      t.position,
    ),
    uniqueIndex('complementary_accrual_lines_cert_unique')
      .on(t.accrualId, t.subcontractCertId)
      .where(sql`${t.subcontractCertId} IS NOT NULL`),
    uniqueIndex('complementary_accrual_lines_obra_unique')
      .on(t.accrualId, t.projectId)
      .where(sql`${t.kind} = 'produccion'`),
    index('complementary_accrual_lines_company_obra_idx').on(
      t.companyId,
      t.projectId,
    ),
    check(
      'complementary_accrual_lines_tipo',
      sql`${t.position} > 0 AND ${t.amountCents} > 0
        AND ((${t.kind} = 'produccion' AND ${t.account} = '7050'
              AND ${t.subcontractCertId} IS NULL AND ${t.supplierId} IS NULL
              AND ${t.executedCents} IS NOT NULL AND ${t.certifiedCents} IS NOT NULL
              AND ${t.certifiedCents} >= 0
              AND ${t.executedCents} - ${t.certifiedCents} = ${t.amountCents})
          OR (${t.kind} = 'servicio' AND ${t.account} = '6070'
              AND ${t.subcontractCertId} IS NOT NULL AND ${t.chapter} IS NULL
              AND ${t.executedCents} IS NULL AND ${t.certifiedCents} IS NULL))`,
    ),
  ],
);

/**
 * Desglose por capítulo de cada foto del control presupuestario (0107):
 * inmutable, con la misma aritmética que la foto. `chapter` NULL = costes
 * sin capítulo (sin fase o subcontratas).
 */
export const budgetChapterSnapshots = pgTable(
  'budget_chapter_snapshots',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id),
    snapshotId: uuid('snapshot_id')
      .notNull()
      .references(() => budgetControlSnapshots.id),
    projectId: uuid('project_id')
      .notNull()
      .references(() => projects.id),
    chapter: varchar('chapter', { length: 20 }),
    currentCents: bigint('current_cents', { mode: 'bigint' }).notNull(),
    committedCents: bigint('committed_cents', { mode: 'bigint' }).notNull(),
    actualCents: bigint('actual_cents', { mode: 'bigint' }).notNull(),
    accruedCents: bigint('accrued_cents', { mode: 'bigint' }).notNull(),
    totalCents: bigint('total_cents', { mode: 'bigint' }).notNull(),
    availableCents: bigint('available_cents', { mode: 'bigint' }).notNull(),
    deviationCents: bigint('deviation_cents', { mode: 'bigint' }).notNull(),
    deviationBps: bigint('deviation_bps', { mode: 'bigint' }),
    consumptionBps: bigint('consumption_bps', { mode: 'bigint' }),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    uniqueIndex('budget_chapter_snapshots_unique')
      .on(t.snapshotId, t.chapter)
      .where(sql`${t.chapter} IS NOT NULL`),
    uniqueIndex('budget_chapter_snapshots_sin_capitulo_unique')
      .on(t.snapshotId)
      .where(sql`${t.chapter} IS NULL`),
    index('budget_chapter_snapshots_company_obra_idx').on(
      t.companyId,
      t.projectId,
    ),
    check(
      'budget_chapter_snapshots_aritmetica',
      sql`${t.totalCents} = ${t.committedCents} + ${t.actualCents} + ${t.accruedCents}
        AND ${t.availableCents} = ${t.currentCents} - ${t.totalCents}
        AND ${t.deviationCents} = ${t.totalCents} - ${t.currentCents}
        AND (${t.chapter} IS NOT NULL OR ${t.currentCents} = 0)`,
    ),
  ],
);

/**
 * Cierre ejecutivo CO-PA por obra y mes (inmutable): ingresos devengados
 * (certificado a origen + obra ejecutada no certificada), costes devengados
 * (real + periodificado + servicios devengados), margen devengado y en caja,
 * y desviación frente al presupuesto vigente.
 */
export const copaExecutiveCloses = pgTable(
  'copa_executive_closes',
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
    currentBudgetCents: bigint('current_budget_cents', {
      mode: 'bigint',
    }).notNull(),
    certifiedCents: bigint('certified_cents', { mode: 'bigint' }).notNull(),
    uncertifiedProductionCents: bigint('uncertified_production_cents', {
      mode: 'bigint',
    }).notNull(),
    revenueCents: bigint('revenue_cents', { mode: 'bigint' }).notNull(),
    actualCostCents: bigint('actual_cost_cents', { mode: 'bigint' }).notNull(),
    accruedCostCents: bigint('accrued_cost_cents', {
      mode: 'bigint',
    }).notNull(),
    costCents: bigint('cost_cents', { mode: 'bigint' }).notNull(),
    marginCents: bigint('margin_cents', { mode: 'bigint' }).notNull(),
    marginBps: bigint('margin_bps', { mode: 'bigint' }),
    collectedCents: bigint('collected_cents', { mode: 'bigint' }).notNull(),
    paidCents: bigint('paid_cents', { mode: 'bigint' }).notNull(),
    cashMarginCents: bigint('cash_margin_cents', { mode: 'bigint' }).notNull(),
    deviationCents: bigint('deviation_cents', { mode: 'bigint' }).notNull(),
    deviationBps: bigint('deviation_bps', { mode: 'bigint' }),
    createdBy: uuid('created_by')
      .notNull()
      .references(() => users.id),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    uniqueIndex('copa_executive_closes_unique').on(
      t.companyId,
      t.projectId,
      t.year,
      t.month,
    ),
    index('copa_executive_closes_company_periodo_idx').on(
      t.companyId,
      t.year,
      t.month,
    ),
    check(
      'copa_executive_closes_aritmetica',
      sql`${t.month} BETWEEN 1 AND 12 AND ${t.year} BETWEEN 2000 AND 2100
        AND ${t.uncertifiedProductionCents} >= 0 AND ${t.accruedCostCents} >= 0
        AND ${t.revenueCents} = ${t.certifiedCents} + ${t.uncertifiedProductionCents}
        AND ${t.costCents} = ${t.actualCostCents} + ${t.accruedCostCents}
        AND ${t.marginCents} = ${t.revenueCents} - ${t.costCents}
        AND ${t.cashMarginCents} = ${t.collectedCents} - ${t.paidCents}
        AND ${t.deviationCents} = ${t.costCents} - ${t.currentBudgetCents}`,
    ),
  ],
);

export type ComplementaryAccrual = typeof complementaryAccruals.$inferSelect;
export type ComplementaryAccrualLine =
  typeof complementaryAccrualLines.$inferSelect;
export type BudgetChapterSnapshot = typeof budgetChapterSnapshots.$inferSelect;
export type CopaExecutiveClose = typeof copaExecutiveCloses.$inferSelect;
