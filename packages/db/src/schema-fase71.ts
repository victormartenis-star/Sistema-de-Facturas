import { sql } from 'drizzle-orm';
import {
  bigint,
  boolean,
  check,
  date,
  foreignKey,
  index,
  integer,
  jsonb,
  pgTable,
  smallint,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
  varchar,
} from 'drizzle-orm/pg-core';
import {
  bankGuaranteeLines,
  companies,
  creditLines,
  journalEntries,
  users,
} from './schema';
import { equipmentLeases } from './schema-fase42';

// Fase 71. Financiación bancaria, pool bancario y covenants (migración 0137):
// posiciones bancarias (las pólizas, el leasing y las líneas de avales que ya
// existen se enlazan por referencia y no duplican sus cifras), cuadros de
// préstamo, covenants con sus pruebas, informes CIRBE y colocación de
// excedentes con propuesta y aprobación (SoD). Triggers en la migración: nada
// se borra; cuadros, pruebas e informes son inmutables; una posición cancelada
// y una colocación terminada quedan congeladas.

const registro = () => ({
  id: uuid('id').primaryKey().defaultRandom(),
  companyId: uuid('company_id')
    .notNull()
    .references(() => companies.id),
  createdAt: timestamp('created_at', { withTimezone: true })
    .notNull()
    .defaultNow(),
});
const autor = () =>
  uuid('created_by')
    .notNull()
    .references(() => users.id);
const centimos = (nombre: string) => bigint(nombre, { mode: 'bigint' });

/**
 * Posición del pool. `poliza`, `leasing` y `avales` toman límite, dispuesto,
 * tipo y vencimiento de su registro de origen; `prestamo` los toma de su
 * cuadro; en `confirming`, `factoring` y `descuento` el dispuesto se informa.
 */
export const bankFacilities = pgTable(
  'bank_facilities',
  {
    ...registro(),
    version: integer('version').notNull().default(1),
    kind: varchar('kind', { length: 10 }).notNull(),
    reference: varchar('reference', { length: 60 }).notNull(),
    entity: varchar('entity', { length: 120 }).notNull(),
    /** Código de la entidad en el Registro del Banco de España. */
    entityCode: varchar('entity_code', { length: 4 }),
    creditLineId: uuid('credit_line_id'),
    leaseId: uuid('lease_id'),
    guaranteeLineId: uuid('guarantee_line_id'),
    limitCents: centimos('limit_cents'),
    drawnCents: centimos('drawn_cents'),
    drawnOn: date('drawn_on'),
    rateBp: integer('rate_bp'),
    startDate: date('start_date'),
    maturityDate: date('maturity_date'),
    termMonths: integer('term_months'),
    installmentCents: centimos('installment_cents'),
    openingFeeBp: integer('opening_fee_bp').notNull().default(0),
    studyFeeCents: centimos('study_fee_cents')
      .notNull()
      .default(sql`0`),
    unusedFeeBp: integer('unused_fee_bp').notNull().default(0),
    status: varchar('status', { length: 10 }).notNull().default('activa'),
    cancelledOn: date('cancelled_on'),
    cancelReason: varchar('cancel_reason', { length: 500 }),
    createdBy: autor(),
  },
  (t) => [
    unique('bank_facilities_company_id_unique').on(t.companyId, t.id),
    uniqueIndex('bank_facilities_reference_unique').on(
      t.companyId,
      t.reference,
    ),
    uniqueIndex('bank_facilities_credit_line_unique')
      .on(t.companyId, t.creditLineId)
      .where(sql`credit_line_id IS NOT NULL AND status = 'activa'`),
    uniqueIndex('bank_facilities_lease_unique')
      .on(t.companyId, t.leaseId)
      .where(sql`lease_id IS NOT NULL AND status = 'activa'`),
    uniqueIndex('bank_facilities_guarantee_line_unique')
      .on(t.companyId, t.guaranteeLineId)
      .where(sql`guarantee_line_id IS NOT NULL AND status = 'activa'`),
    foreignKey({
      name: 'bank_facilities_credit_line_fk',
      columns: [t.companyId, t.creditLineId],
      foreignColumns: [creditLines.companyId, creditLines.id],
    }),
    foreignKey({
      name: 'bank_facilities_lease_fk',
      columns: [t.companyId, t.leaseId],
      foreignColumns: [equipmentLeases.companyId, equipmentLeases.id],
    }),
    foreignKey({
      name: 'bank_facilities_guarantee_line_fk',
      columns: [t.companyId, t.guaranteeLineId],
      foreignColumns: [bankGuaranteeLines.companyId, bankGuaranteeLines.id],
    }),
    check(
      'bank_facilities_valid',
      sql`${t.version} > 0 AND length(btrim(${t.reference})) > 0 AND length(btrim(${t.entity})) > 0
    AND (${t.entityCode} IS NULL OR ${t.entityCode} ~ '^[0-9]{4}$')
    AND ${t.openingFeeBp} BETWEEN 0 AND 2000 AND ${t.unusedFeeBp} BETWEEN 0 AND 2000
    AND ${t.studyFeeCents} >= 0
    AND (${t.rateBp} IS NULL OR ${t.rateBp} BETWEEN 0 AND 10000)`,
    ),
    check(
      'bank_facilities_kind',
      sql`(${t.kind} IN ('poliza', 'leasing', 'avales')
      AND (${t.kind} = 'poliza') = (${t.creditLineId} IS NOT NULL)
      AND (${t.kind} = 'leasing') = (${t.leaseId} IS NOT NULL)
      AND (${t.kind} = 'avales') = (${t.guaranteeLineId} IS NOT NULL)
      AND num_nonnulls(${t.limitCents}, ${t.drawnCents}, ${t.drawnOn}, ${t.rateBp}, ${t.startDate},
        ${t.maturityDate}, ${t.termMonths}, ${t.installmentCents}) = 0)
    OR (num_nonnulls(${t.creditLineId}, ${t.leaseId}, ${t.guaranteeLineId}) = 0
      AND num_nulls(${t.limitCents}, ${t.rateBp}, ${t.startDate}, ${t.maturityDate}) = 0
      AND ${t.limitCents} > 0 AND ${t.maturityDate} > ${t.startDate}
      AND ((${t.kind} = 'prestamo' AND num_nonnulls(${t.drawnCents}, ${t.drawnOn}) = 0
          AND num_nulls(${t.termMonths}, ${t.installmentCents}) = 0
          AND ${t.termMonths} BETWEEN 1 AND 360 AND ${t.installmentCents} > 0)
        OR (${t.kind} IN ('confirming', 'factoring', 'descuento')
          AND num_nonnulls(${t.termMonths}, ${t.installmentCents}) = 0
          AND num_nulls(${t.drawnCents}, ${t.drawnOn}) = 0
          AND ${t.drawnCents} BETWEEN 0 AND ${t.limitCents})))`,
    ),
    check(
      'bank_facilities_status',
      sql`(${t.status} = 'activa' AND ${t.cancelledOn} IS NULL AND ${t.cancelReason} IS NULL)
    OR (${t.status} = 'cancelada' AND ${t.cancelledOn} IS NOT NULL AND length(btrim(${t.cancelReason})) > 0)`,
    ),
  ],
);

/**
 * Límite y dispuesto informados a mano, por fecha: el pool y la CIRBE de una
 * fecha pasada usan los de entonces. Ante dos de un día manda el último.
 */
export const bankFacilityBalances = pgTable(
  'bank_facility_balances',
  {
    ...registro(),
    facilityId: uuid('facility_id').notNull(),
    sequence: integer('sequence').notNull().generatedAlwaysAsIdentity(),
    balanceDate: date('balance_date').notNull(),
    limitCents: centimos('limit_cents').notNull(),
    drawnCents: centimos('drawn_cents').notNull(),
  },
  (t) => [
    foreignKey({
      name: 'bank_facility_balances_facility_fk',
      columns: [t.companyId, t.facilityId],
      foreignColumns: [bankFacilities.companyId, bankFacilities.id],
    }),
    index('bank_facility_balances_date_idx').on(
      t.companyId,
      t.facilityId,
      t.balanceDate,
    ),
    check(
      'bank_facility_balances_valid',
      sql`${t.limitCents} > 0 AND ${t.drawnCents} BETWEEN 0 AND ${t.limitCents}`,
    ),
  ],
);

/** Cuota del cuadro de un préstamo (sistema francés). */
export const loanSchedules = pgTable(
  'loan_schedules',
  {
    ...registro(),
    facilityId: uuid('facility_id').notNull(),
    number: smallint('number').notNull(),
    dueDate: date('due_date').notNull(),
    amountCents: centimos('amount_cents').notNull(),
    interestCents: centimos('interest_cents').notNull(),
    principalCents: centimos('principal_cents').notNull(),
    outstandingCents: centimos('outstanding_cents').notNull(),
  },
  (t) => [
    foreignKey({
      name: 'loan_schedules_facility_fk',
      columns: [t.companyId, t.facilityId],
      foreignColumns: [bankFacilities.companyId, bankFacilities.id],
    }),
    uniqueIndex('loan_schedules_number_unique').on(
      t.companyId,
      t.facilityId,
      t.number,
    ),
    check(
      'loan_schedules_valid',
      sql`${t.number} > 0 AND ${t.interestCents} >= 0 AND ${t.principalCents} >= 0
    AND ${t.outstandingCents} >= 0 AND ${t.amountCents} = ${t.interestCents} + ${t.principalCents}`,
    ),
  ],
);

/**
 * Ratio comprometido con una entidad. `threshold`: puntos básicos del cociente
 * (30 000 = 3,00 veces) o céntimos en `fondos_propios`.
 */
export const covenants = pgTable(
  'covenants',
  {
    ...registro(),
    version: integer('version').notNull().default(1),
    name: varchar('name', { length: 120 }).notNull(),
    entity: varchar('entity', { length: 120 }).notNull(),
    facilityId: uuid('facility_id'),
    metric: varchar('metric', { length: 20 }).notNull(),
    threshold: centimos('threshold').notNull(),
    /** EBITDA recurrente (Fase 56) en lugar del contable (Fase 55). */
    recurringEbitda: boolean('recurring_ebitda').notNull().default(false),
    startDate: date('start_date').notNull(),
    endDate: date('end_date'),
    status: varchar('status', { length: 10 }).notNull().default('vigente'),
    closeReason: varchar('close_reason', { length: 500 }),
    createdBy: autor(),
  },
  (t) => [
    unique('covenants_company_id_unique').on(t.companyId, t.id),
    uniqueIndex('covenants_name_unique')
      .on(t.companyId, t.entity, t.name)
      .where(sql`status = 'vigente'`),
    foreignKey({
      name: 'covenants_facility_fk',
      columns: [t.companyId, t.facilityId],
      foreignColumns: [bankFacilities.companyId, bankFacilities.id],
    }),
    check(
      'covenants_valid',
      sql`${t.version} > 0 AND length(btrim(${t.name})) > 0 AND length(btrim(${t.entity})) > 0
    AND ${t.metric} IN ('dfn_ebitda', 'endeudamiento', 'autonomia', 'cobertura_intereses',
      'liquidez_general', 'fondos_propios')
    AND ${t.threshold} > 0
    AND (${t.endDate} IS NULL OR ${t.endDate} >= ${t.startDate})
    AND ((${t.status} = 'vigente' AND ${t.closeReason} IS NULL)
      OR (${t.status} = 'baja' AND length(btrim(${t.closeReason})) > 0))`,
    ),
  ],
);

/** Prueba de un covenant al cierre de un mes. Repetir una crea otra. */
export const covenantTests = pgTable(
  'covenant_tests',
  {
    ...registro(),
    covenantId: uuid('covenant_id').notNull(),
    /**
     * Orden de las pruebas: manda la última de cada mes. Identidad y no
     * máximo + 1: el cierre de un mes no puede esperar a otra evaluación.
     */
    sequence: integer('sequence').notNull().generatedAlwaysAsIdentity(),
    testDate: date('test_date').notNull(),
    source: varchar('source', { length: 8 }).notNull(),
    threshold: centimos('threshold').notNull(),
    numeratorCents: centimos('numerator_cents'),
    denominatorCents: centimos('denominator_cents'),
    value: centimos('value'),
    headroomBp: centimos('headroom_bp'),
    result: varchar('result', { length: 10 }).notNull(),
    reason: varchar('reason', { length: 240 }),
    /** Sin usuario: el cierre lo lanzó el sistema. */
    createdBy: uuid('created_by').references(() => users.id),
  },
  (t) => [
    foreignKey({
      name: 'covenant_tests_covenant_fk',
      columns: [t.companyId, t.covenantId],
      foreignColumns: [covenants.companyId, covenants.id],
    }),
    uniqueIndex('covenant_tests_sequence_unique').on(
      t.companyId,
      t.covenantId,
      t.sequence,
    ),
    check(
      'covenant_tests_valid',
      sql`${t.sequence} > 0 AND ${t.source} IN ('cierre', 'manual')
    AND ${t.result} IN ('cumple', 'en_riesgo', 'incumplido', 'sin_datos')
    AND (${t.result} = 'sin_datos') = (${t.numeratorCents} IS NULL)
    AND (${t.numeratorCents} IS NULL) = (${t.denominatorCents} IS NULL)
    AND (${t.result} <> 'sin_datos' OR ${t.reason} IS NOT NULL)`,
    ),
  ],
);

/** Informe de riesgos (CIRBE) importado; la conciliación se calcula al leer. */
export const cirbeImports = pgTable(
  'cirbe_imports',
  {
    ...registro(),
    /** Orden de importación: ante dos informes de una fecha manda el último. */
    sequence: integer('sequence').notNull(),
    reportDate: date('report_date').notNull(),
    fileName: varchar('file_name', { length: 200 }),
    toleranceCents: centimos('tolerance_cents').notNull(),
    /** Riesgos declarados, con los céntimos en texto. */
    lines: jsonb('lines').notNull(),
    createdBy: autor(),
  },
  (t) => [
    unique('cirbe_imports_company_id_unique').on(t.companyId, t.id),
    uniqueIndex('cirbe_imports_sequence_unique').on(t.companyId, t.sequence),
    index('cirbe_imports_date_idx').on(t.companyId, t.reportDate),
    check(
      'cirbe_imports_valid',
      sql`${t.sequence} > 0 AND ${t.toleranceCents} >= 0 AND jsonb_typeof(${t.lines}) = 'array'`,
    ),
  ],
);

/** Colocación de caja ociosa: la propone administración y la aprueba otra persona. */
export const cashInvestments = pgTable(
  'cash_investments',
  {
    ...registro(),
    version: integer('version').notNull().default(1),
    reference: varchar('reference', { length: 60 }).notNull(),
    kind: varchar('kind', { length: 20 }).notNull(),
    entity: varchar('entity', { length: 120 }).notNull(),
    principalCents: centimos('principal_cents').notNull(),
    rateBp: integer('rate_bp').notNull(),
    startDate: date('start_date').notNull(),
    maturityDate: date('maturity_date').notNull(),
    notes: varchar('notes', { length: 500 }),
    status: varchar('status', { length: 10 }).notNull().default('propuesta'),
    createdBy: autor(),
    reviewedBy: uuid('reviewed_by').references(() => users.id),
    reviewedAt: timestamp('reviewed_at', { withTimezone: true }),
    reviewReason: varchar('review_reason', { length: 500 }),
    entryId: uuid('entry_id'),
    settledOn: date('settled_on'),
    interestCents: centimos('interest_cents'),
    withholdingCents: centimos('withholding_cents'),
    settlementEntryId: uuid('settlement_entry_id'),
    cancelReason: varchar('cancel_reason', { length: 500 }),
  },
  (t) => [
    uniqueIndex('cash_investments_reference_unique').on(
      t.companyId,
      t.reference,
    ),
    index('cash_investments_status_idx').on(
      t.companyId,
      t.status,
      t.maturityDate,
    ),
    foreignKey({
      name: 'cash_investments_entry_fk',
      columns: [t.companyId, t.entryId],
      foreignColumns: [journalEntries.companyId, journalEntries.id],
    }),
    foreignKey({
      name: 'cash_investments_settlement_fk',
      columns: [t.companyId, t.settlementEntryId],
      foreignColumns: [journalEntries.companyId, journalEntries.id],
    }),
    check(
      'cash_investments_valid',
      sql`${t.version} > 0 AND length(btrim(${t.reference})) > 0 AND length(btrim(${t.entity})) > 0
    AND ${t.kind} IN ('deposito', 'cuenta_remunerada', 'letras')
    AND ${t.principalCents} > 0 AND ${t.rateBp} BETWEEN 0 AND 10000
    AND ${t.maturityDate} > ${t.startDate} AND ${t.maturityDate} <= ${t.startDate} + interval '1 year'`,
    ),
    check(
      'cash_investments_review',
      sql`(${t.status} = 'propuesta') = (${t.reviewedBy} IS NULL)
    AND (${t.reviewedBy} IS NULL) = (${t.reviewedAt} IS NULL)
    AND (${t.reviewedBy} IS NULL OR ${t.reviewedBy} <> ${t.createdBy})`,
    ),
    check(
      'cash_investments_status',
      sql`${t.status} IN ('propuesta', 'vigente', 'rechazada', 'liquidada', 'anulada')
    AND (${t.status} IN ('propuesta', 'rechazada')) = (${t.entryId} IS NULL)
    AND (${t.status} <> 'rechazada' OR ${t.reviewReason} IS NOT NULL)
    AND (${t.status} = 'anulada') = (${t.cancelReason} IS NOT NULL)
    AND ((${t.status} = 'liquidada' AND num_nulls(${t.settledOn}, ${t.interestCents}, ${t.withholdingCents}, ${t.settlementEntryId}) = 0
        AND ${t.settledOn} >= ${t.startDate} AND ${t.interestCents} >= 0
        AND ${t.withholdingCents} BETWEEN 0 AND ${t.interestCents})
      OR (${t.status} <> 'liquidada' AND num_nonnulls(${t.settledOn}, ${t.interestCents}, ${t.withholdingCents}, ${t.settlementEntryId}) = 0))`,
    ),
  ],
);
