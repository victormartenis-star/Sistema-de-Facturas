import { sql } from 'drizzle-orm';
import {
  bigint,
  check,
  date,
  foreignKey,
  index,
  integer,
  jsonb,
  pgTable,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
  varchar,
  type AnyPgColumn,
} from 'drizzle-orm/pg-core';
import { companies, contacts, equipos, users } from './schema';

// Fase 42. Equipos: leasing frente a compra (migración 0135). Contratos de
// leasing por equipo (cuadro francés con opción de compra, 174/524 e
// intereses 6623) y estudios de compra frente a leasing y de cancelación
// anticipada, con propuesta y decisión por otra persona (SoD). Triggers en la
// migración: un contrato no se borra, sus condiciones no cambian y cancelado
// ya no cambia; un estudio no se borra y decidido queda congelado.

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
  version: integer('version').notNull().default(1),
});
const centimos = (nombre: string) => bigint(nombre, { mode: 'bigint' });

/** Contrato de leasing de un equipo. La cuota se calcula y se guarda. */
export const equipmentLeases = pgTable(
  'equipment_leases',
  {
    ...registro(),
    reference: varchar('reference', { length: 40 }).notNull(),
    equipoId: uuid('equipo_id').notNull(),
    contactId: uuid('contact_id').references(() => contacts.id),
    firstDueDate: date('first_due_date').notNull(),
    termMonths: integer('term_months').notNull(),
    principalCents: centimos('principal_cents').notNull(),
    rateBp: integer('rate_bp').notNull(),
    purchaseOptionCents: centimos('purchase_option_cents')
      .notNull()
      .default(sql`0`),
    cancellationFeeBp: integer('cancellation_fee_bp').notNull().default(0),
    installmentCents: centimos('installment_cents').notNull(),
    status: varchar('status', { length: 10 }).notNull().default('vigente'),
    cancelledOn: date('cancelled_on'),
    cancellationCostCents: centimos('cancellation_cost_cents'),
    cancellationStudyId: uuid('cancellation_study_id').references(
      (): AnyPgColumn => leaseStudies.id,
    ),
    notes: varchar('notes', { length: 1000 }),
  },
  (t) => [
    unique('equipment_leases_company_id_unique').on(t.companyId, t.id),
    uniqueIndex('equipment_leases_reference_unique').on(
      t.companyId,
      t.reference,
    ),
    foreignKey({
      name: 'equipment_leases_equipo_fk',
      columns: [t.companyId, t.equipoId],
      foreignColumns: [equipos.companyId, equipos.id],
    }),
    index('equipment_leases_company_equipo_idx').on(t.companyId, t.equipoId),
    check(
      'equipment_leases_valid',
      sql`${t.version} > 0 AND length(btrim(${t.reference})) > 0
    AND ${t.principalCents} > 0 AND ${t.purchaseOptionCents} >= 0 AND ${t.purchaseOptionCents} < ${t.principalCents}
    AND ${t.termMonths} BETWEEN 1 AND 360 AND ${t.rateBp} BETWEEN 0 AND 10000
    AND ${t.cancellationFeeBp} BETWEEN 0 AND 1000 AND ${t.installmentCents} > 0
    AND extract(day from ${t.firstDueDate}) <= 28`,
    ),
    check(
      'equipment_leases_status',
      sql`(${t.status} = 'vigente' AND ${t.cancelledOn} IS NULL AND ${t.cancellationCostCents} IS NULL AND ${t.cancellationStudyId} IS NULL)
    OR (${t.status} = 'cancelado' AND ${t.cancelledOn} IS NOT NULL AND ${t.cancellationCostCents} > 0 AND ${t.cancellationStudyId} IS NOT NULL)`,
    ),
  ],
);

/**
 * Estudio de compra frente a leasing (sin contrato) o de cancelación
 * anticipada de un contrato. `params` y `result` guardan la foto del cálculo
 * con los céntimos en texto.
 */
export const leaseStudies = pgTable(
  'lease_studies',
  {
    ...registro(),
    kind: varchar('kind', { length: 16 }).notNull(),
    equipoId: uuid('equipo_id'),
    leaseId: uuid('lease_id'),
    leaseVersion: integer('lease_version'),
    studyDate: date('study_date').notNull(),
    description: varchar('description', { length: 240 }).notNull(),
    discountRateBp: integer('discount_rate_bp').notNull(),
    cashAvailableCents: centimos('cash_available_cents').notNull(),
    cashBufferCents: centimos('cash_buffer_cents').notNull(),
    params: jsonb('params').notNull(),
    result: jsonb('result').notNull(),
    recommendation: varchar('recommendation', { length: 10 }).notNull(),
    status: varchar('status', { length: 10 }).notNull().default('propuesto'),
    reviewedBy: uuid('reviewed_by').references(() => users.id),
    reviewedAt: timestamp('reviewed_at', { withTimezone: true }),
    reviewReason: varchar('review_reason', { length: 500 }),
  },
  (t) => [
    foreignKey({
      name: 'lease_studies_equipo_fk',
      columns: [t.companyId, t.equipoId],
      foreignColumns: [equipos.companyId, equipos.id],
    }),
    foreignKey({
      name: 'lease_studies_lease_fk',
      columns: [t.companyId, t.leaseId],
      foreignColumns: [equipmentLeases.companyId, equipmentLeases.id],
    }),
    uniqueIndex('lease_studies_lease_open_unique')
      .on(t.companyId, t.leaseId)
      .where(sql`lease_id IS NOT NULL AND status = 'propuesto'`),
    index('lease_studies_company_status_idx').on(t.companyId, t.status),
    check(
      'lease_studies_valid',
      sql`${t.version} > 0 AND length(btrim(${t.description})) > 0
    AND ${t.discountRateBp} BETWEEN 0 AND 10000 AND ${t.cashAvailableCents} >= 0 AND ${t.cashBufferCents} >= 0
    AND jsonb_typeof(${t.params}) = 'object' AND jsonb_typeof(${t.result}) = 'object'
    AND ${t.status} IN ('propuesto', 'aprobado', 'rechazado')
    AND ((${t.kind} = 'compra_leasing' AND ${t.recommendation} IN ('comprar', 'leasing')
          AND ${t.leaseId} IS NULL AND ${t.leaseVersion} IS NULL)
      OR (${t.kind} = 'cancelacion' AND ${t.recommendation} IN ('cancelar', 'mantener')
          AND ${t.leaseId} IS NOT NULL AND ${t.leaseVersion} > 0 AND ${t.equipoId} IS NOT NULL))`,
    ),
    check(
      'lease_studies_review',
      sql`(${t.status} = 'propuesto' AND ${t.reviewedBy} IS NULL AND ${t.reviewedAt} IS NULL)
    OR (${t.status} <> 'propuesto' AND ${t.reviewedBy} IS NOT NULL AND ${t.reviewedAt} IS NOT NULL
      AND ${t.createdBy} <> ${t.reviewedBy}
      AND (${t.status} <> 'rechazado' OR ${t.reviewReason} IS NOT NULL))`,
    ),
  ],
);
