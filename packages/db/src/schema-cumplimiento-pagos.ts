import { sql } from 'drizzle-orm';
import {
  bigint,
  check,
  date,
  index,
  integer,
  jsonb,
  pgTable,
  timestamp,
  uniqueIndex,
  uuid,
  varchar,
} from 'drizzle-orm/pg-core';
import { companies, contacts, projects, users } from './schema';
import { supplierPaymentHolds } from './schema-propuestas-pago';

/* ───── Opción 1 (0105): bloqueo automático de pagos por PRL/CAE caducada ───── */

/**
 * Ejecución de la sincronización de bloqueos por cumplimiento: manual (de
 * toda la empresa o de un proveedor), al generar/revisar/remesar una
 * propuesta de pago, o al revisar un bloqueo concreto.
 */
export const complianceHoldRuns = pgTable(
  'compliance_hold_runs',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id),
    origin: varchar('origin', { length: 10 }).notNull(),
    contactId: uuid('contact_id').references(() => contacts.id),
    projectId: uuid('project_id').references(() => projects.id),
    referenceDate: date('reference_date').notNull(),
    activatedCount: integer('activated_count').notNull().default(0),
    resolvedCount: integer('resolved_count').notNull().default(0),
    updatedCount: integer('updated_count').notNull().default(0),
    retainedCents: bigint('retained_cents', { mode: 'bigint' })
      .notNull()
      .default(sql`0`),
    executedBy: uuid('executed_by').references(() => users.id),
    version: integer('version').notNull().default(1),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    index('compliance_hold_runs_company_idx').on(t.companyId, t.createdAt),
    check(
      'compliance_hold_runs_valores',
      sql`${t.origin} IN ('manual', 'propuesta', 'revision') AND ${t.activatedCount} >= 0 AND ${t.resolvedCount} >= 0 AND ${t.updatedCount} >= 0 AND ${t.retainedCents} >= 0 AND ${t.version} > 0`,
    ),
  ],
);

/**
 * Vínculo entre un incumplimiento PRL/CAE detectado y el bloqueo de pago
 * (`supplier_payment_holds`, tipo `cumplimiento`) que genera. Ámbito
 * `documentacion`: documentación bloqueante del proveedor (todas las obras).
 * Ámbito `cae_obra`: habilitación CAE caducada o suspendida en una obra.
 * Se resuelve solo (renovación, exención o fin de la exigencia) y su bloqueo
 * no se levanta a mano.
 */
export const compliancePaymentHolds = pgTable(
  'compliance_payment_holds',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id),
    contactId: uuid('contact_id')
      .notNull()
      .references(() => contacts.id),
    projectId: uuid('project_id').references(() => projects.id),
    scope: varchar('scope', { length: 15 }).notNull(),
    holdId: uuid('hold_id')
      .notNull()
      .references(() => supplierPaymentHolds.id),
    status: varchar('status', { length: 10 }).notNull().default('activo'),
    reasons: jsonb('reasons').notNull(),
    activatedRunId: uuid('activated_run_id')
      .notNull()
      .references(() => complianceHoldRuns.id),
    resolvedRunId: uuid('resolved_run_id').references(
      () => complianceHoldRuns.id,
    ),
    resolvedAt: timestamp('resolved_at', { withTimezone: true }),
    resolution: varchar('resolution', { length: 12 }),
    reviewedAt: timestamp('reviewed_at', { withTimezone: true }),
    reviewedBy: uuid('reviewed_by').references(() => users.id),
    version: integer('version').notNull().default(1),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    uniqueIndex('compliance_payment_holds_hold_unique').on(t.holdId),
    uniqueIndex('compliance_payment_holds_doc_activo')
      .on(t.companyId, t.contactId)
      .where(sql`${t.status} = 'activo' AND ${t.projectId} IS NULL`),
    uniqueIndex('compliance_payment_holds_obra_activo')
      .on(t.companyId, t.contactId, t.projectId)
      .where(sql`${t.status} = 'activo' AND ${t.projectId} IS NOT NULL`),
    check(
      'compliance_payment_holds_estado',
      sql`${t.scope} IN ('documentacion', 'cae_obra') AND (${t.scope} = 'cae_obra') = (${t.projectId} IS NOT NULL) AND ${t.status} IN ('activo', 'resuelto') AND (${t.status} = 'resuelto') = (${t.resolvedAt} IS NOT NULL AND ${t.resolution} IS NOT NULL AND ${t.resolvedRunId} IS NOT NULL) AND (${t.resolution} IS NULL OR ${t.resolution} IN ('regularizada', 'exencion', 'no_aplica')) AND jsonb_typeof(${t.reasons}) = 'array' AND ${t.version} > 0`,
    ),
  ],
);

export type ComplianceHoldRun = typeof complianceHoldRuns.$inferSelect;
export type CompliancePaymentHold = typeof compliancePaymentHolds.$inferSelect;
