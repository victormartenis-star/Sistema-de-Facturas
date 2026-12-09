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
  companies,
  contacts,
  deliveryNotes,
  journalEntries,
  projects,
  users,
} from './schema';

/* ───── Opción 2 · Tramo 1 (0106): cierre mensual asistido y periodificaciones ───── */

/**
 * Periodificación de costes devengados no facturados de un mes: albaranes
 * validados hasta fin de mes sin factura. `borrador` → `aprobada` (asiento
 * 6000/4009 a fin de mes y su contra-asiento el día 1 del mes siguiente, en la
 * misma transacción) o `anulada` (solo desde borrador). Una viva por mes.
 */
export const costAccruals = pgTable(
  'cost_accruals',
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
    totalCents: bigint('total_cents', { mode: 'bigint' })
      .notNull()
      .default(sql`0`),
    linesCount: integer('lines_count').notNull().default(0),
    journalEntryId: uuid('journal_entry_id').references(
      () => journalEntries.id,
    ),
    reversalEntryId: uuid('reversal_entry_id').references(
      () => journalEntries.id,
    ),
    preparedBy: uuid('prepared_by').references(() => users.id),
    approvedBy: uuid('approved_by').references(() => users.id),
    approvedAt: timestamp('approved_at', { withTimezone: true }),
    cancelledBy: uuid('cancelled_by').references(() => users.id),
    cancelledAt: timestamp('cancelled_at', { withTimezone: true }),
    cancelReason: varchar('cancel_reason', { length: 240 }),
    version: integer('version').notNull().default(1),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    uniqueIndex('cost_accruals_viva_unique')
      .on(t.companyId, t.year, t.month)
      .where(sql`${t.status} IN ('borrador', 'aprobada')`),
    index('cost_accruals_company_periodo_idx').on(t.companyId, t.year, t.month),
    check(
      'cost_accruals_estado',
      sql`${t.month} BETWEEN 1 AND 12 AND ${t.year} BETWEEN 2000 AND 2100
        AND ${t.status} IN ('borrador', 'aprobada', 'anulada')
        AND ${t.totalCents} >= 0 AND ${t.linesCount} >= 0 AND ${t.version} > 0
        AND ${t.reversalDate} > ${t.cutOffDate}
        AND (${t.status} = 'aprobada') = (${t.approvedAt} IS NOT NULL AND ${t.approvedBy} IS NOT NULL
          AND ${t.journalEntryId} IS NOT NULL AND ${t.reversalEntryId} IS NOT NULL)
        AND (${t.status} = 'anulada') = (${t.cancelledAt} IS NOT NULL AND ${t.cancelReason} IS NOT NULL)`,
    ),
  ],
);

/**
 * Albarán periodificado: coste devengado (base sin IVA, céntimos) imputado a
 * su obra y proveedor. Un albarán, una vez por periodificación.
 */
export const costAccrualLines = pgTable(
  'cost_accrual_lines',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id),
    accrualId: uuid('accrual_id')
      .notNull()
      .references(() => costAccruals.id),
    position: integer('position').notNull(),
    projectId: uuid('project_id')
      .notNull()
      .references(() => projects.id),
    contactId: uuid('contact_id')
      .notNull()
      .references(() => contacts.id),
    deliveryNoteId: uuid('delivery_note_id')
      .notNull()
      .references(() => deliveryNotes.id),
    noteDate: date('note_date').notNull(),
    amountCents: bigint('amount_cents', { mode: 'bigint' }).notNull(),
    expenseAccount: varchar('expense_account', { length: 12 }).notNull(),
  },
  (t) => [
    uniqueIndex('cost_accrual_lines_albaran_unique').on(
      t.accrualId,
      t.deliveryNoteId,
    ),
    index('cost_accrual_lines_company_obra_idx').on(t.companyId, t.projectId),
    check(
      'cost_accrual_lines_valores',
      sql`${t.amountCents} > 0 AND ${t.position} > 0`,
    ),
  ],
);

/**
 * Reapertura justificada de un mes cerrado desde el cierre asistido: quién,
 * por qué y quién lo había cerrado. Solo inserción (traza).
 */
export const fiscalPeriodReopenings = pgTable(
  'fiscal_period_reopenings',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id),
    year: smallint('year').notNull(),
    month: smallint('month').notNull(),
    reason: varchar('reason', { length: 500 }).notNull(),
    reopenedBy: uuid('reopened_by')
      .notNull()
      .references(() => users.id),
    previouslyClosedBy: uuid('previously_closed_by').references(() => users.id),
    previouslyClosedAt: timestamp('previously_closed_at', {
      withTimezone: true,
    }),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    index('fiscal_period_reopenings_company_periodo_idx').on(
      t.companyId,
      t.year,
      t.month,
    ),
    check(
      'fiscal_period_reopenings_valores',
      sql`${t.month} BETWEEN 1 AND 12 AND ${t.year} BETWEEN 2000 AND 2100
        AND char_length(btrim(${t.reason})) >= 10`,
    ),
  ],
);

export type CostAccrual = typeof costAccruals.$inferSelect;
export type CostAccrualLine = typeof costAccrualLines.$inferSelect;
export type FiscalPeriodReopening = typeof fiscalPeriodReopenings.$inferSelect;
