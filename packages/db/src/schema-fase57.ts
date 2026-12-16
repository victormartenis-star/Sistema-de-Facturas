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
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
  varchar,
} from 'drizzle-orm/pg-core';
import { companies, journalEntries, users } from './schema';

// Fase 57. Impuesto sobre Sociedades. `tax_returns` (Fase 62) limita sus
// modelos con un CHECK: el 200 y el 202 viven en su propia tabla para que la
// migración sea solo aditiva.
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
const revision = () => ({
  reviewedBy: uuid('reviewed_by').references(() => users.id),
  reviewedAt: timestamp('reviewed_at', { withTimezone: true }),
  reviewReason: varchar('review_reason', { length: 500 }),
});
const centimos = (nombre: string) => bigint(nombre, { mode: 'bigint' });

/** Parámetros legales del impuesto por ejercicio, con la norma que los soporta. */
export const taxParameters = pgTable(
  'tax_parameters',
  {
    ...registro(),
    year: smallint('year').notNull(),
    /** Tramos de la base; el último no tiene tope. Céntimos en texto. */
    brackets: jsonb('brackets')
      .$type<{ hastaCentimos: string | null; tipoBps: number }[]>()
      .notNull(),
    deferredRateBps: integer('deferred_rate_bps').notNull(),
    lossLimitBps: integer('loss_limit_bps').notNull(),
    lossMinimumCents: centimos('loss_minimum_cents').notNull(),
    deductionLimitBps: integer('deduction_limit_bps').notNull(),
    capitalizationBps: integer('capitalization_bps').notNull(),
    capitalizationLimitBps: integer('capitalization_limit_bps').notNull(),
    capitalizationHoldYears: smallint('capitalization_hold_years').notNull(),
    capitalizationCarryYears: smallint('capitalization_carry_years').notNull(),
    levelingBps: integer('leveling_bps').notNull(),
    levelingCapCents: centimos('leveling_cap_cents').notNull(),
    levelingYears: smallint('leveling_years').notNull(),
    smallCompanyThresholdCents: centimos(
      'small_company_threshold_cents',
    ).notNull(),
    priorTurnoverCents: centimos('prior_turnover_cents'),
    installmentThresholdCents: centimos(
      'installment_threshold_cents',
    ).notNull(),
    installmentBaseElected: boolean('installment_base_elected')
      .notNull()
      .default(false),
    installmentQuotaBps: integer('installment_quota_bps').notNull(),
    installmentBaseBps: integer('installment_base_bps').notNull(),
    installmentMinimumThresholdCents: centimos(
      'installment_minimum_threshold_cents',
    ).notNull(),
    installmentMinimumBps: integer('installment_minimum_bps').notNull(),
    /** Cuota de referencia del 202 cuando el 200 anterior no está en el ERP. */
    quotaBaseFirstCents: centimos('quota_base_first_cents'),
    quotaBaseRestCents: centimos('quota_base_rest_cents'),
    calendar: jsonb('calendar')
      .$type<{ modelo: string; periodo: string; limite: string }[]>()
      .notNull(),
    legalBasis: varchar('legal_basis', { length: 240 }).notNull(),
    updatedBy: uuid('updated_by')
      .notNull()
      .references(() => users.id),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    uniqueIndex('tax_parameters_company_year_unique').on(t.companyId, t.year),
    check(
      'tax_parameters_valid',
      sql`${t.version} > 0 AND ${t.year} BETWEEN 2000 AND 2099
    AND jsonb_typeof(${t.brackets}) = 'array' AND jsonb_array_length(${t.brackets}) > 0
    AND ${t.deferredRateBps} BETWEEN 0 AND 10000 AND ${t.lossLimitBps} BETWEEN 0 AND 10000
    AND ${t.deductionLimitBps} BETWEEN 0 AND 10000 AND ${t.capitalizationBps} BETWEEN 0 AND 10000
    AND ${t.capitalizationLimitBps} BETWEEN 0 AND 10000 AND ${t.levelingBps} BETWEEN 0 AND 10000
    AND ${t.installmentQuotaBps} BETWEEN 0 AND 10000 AND ${t.installmentBaseBps} BETWEEN 0 AND 10000
    AND ${t.installmentMinimumBps} BETWEEN 0 AND 10000
    AND ${t.capitalizationHoldYears} BETWEEN 0 AND 20 AND ${t.capitalizationCarryYears} BETWEEN 0 AND 20
    AND ${t.levelingYears} BETWEEN 1 AND 20
    AND ${t.lossMinimumCents} >= 0 AND ${t.levelingCapCents} >= 0 AND ${t.smallCompanyThresholdCents} >= 0
    AND ${t.installmentThresholdCents} >= 0 AND ${t.installmentMinimumThresholdCents} >= 0
    AND coalesce(${t.priorTurnoverCents}, 0) >= 0 AND coalesce(${t.quotaBaseFirstCents}, 0) >= 0
    AND coalesce(${t.quotaBaseRestCents}, 0) >= 0
    AND length(btrim(${t.legalBasis})) > 0`,
    ),
  ],
);

/**
 * Modelos 200 (periodo `AAAA`) y 202 (`1P`, `2P`, `3P`). `content` es el
 * borrador congelado y `sha256` su huella. Quien lo cierra es `created_by`.
 * Reabrir anula la fila; volver a cerrar crea otra.
 */
export const corporateTaxReturns = pgTable(
  'corporate_tax_returns',
  {
    ...registro(),
    model: varchar('model', { length: 3 }).notNull(),
    year: smallint('year').notNull(),
    period: varchar('period', { length: 4 }).notNull(),
    status: varchar('status', { length: 12 }).notNull().default('revisado'),
    content: text('content').notNull(),
    sha256: varchar('sha256', { length: 64 }).notNull(),
    /** A ingresar (+) o a devolver (−). */
    dueCents: centimos('due_cents').notNull(),
    entryId: uuid('entry_id'),
    filedBy: uuid('filed_by').references(() => users.id),
    filedDate: date('filed_date'),
    receipt: varchar('receipt', { length: 60 }),
    paymentEntryId: uuid('payment_entry_id'),
    voidedBy: uuid('voided_by').references(() => users.id),
    voidedAt: timestamp('voided_at', { withTimezone: true }),
    voidReason: varchar('void_reason', { length: 500 }),
  },
  (t) => [
    unique('corporate_tax_returns_company_id_unique').on(t.companyId, t.id),
    foreignKey({
      name: 'corporate_tax_returns_entry_fk',
      columns: [t.companyId, t.entryId],
      foreignColumns: [journalEntries.companyId, journalEntries.id],
    }),
    foreignKey({
      name: 'corporate_tax_returns_payment_fk',
      columns: [t.companyId, t.paymentEntryId],
      foreignColumns: [journalEntries.companyId, journalEntries.id],
    }),
    uniqueIndex('corporate_tax_returns_live_unique')
      .on(t.companyId, t.model, t.year, t.period)
      .where(sql`status <> 'anulado'`),
    check(
      'corporate_tax_returns_valid',
      sql`${t.version} > 0 AND ${t.year} BETWEEN 2000 AND 2099
    AND ((${t.model} = '200' AND ${t.period} = ${t.year}::text)
      OR (${t.model} = '202' AND ${t.period} IN ('1P', '2P', '3P') AND ${t.dueCents} >= 0 AND ${t.entryId} IS NULL))
    AND ${t.sha256} = encode(sha256(convert_to(${t.content}, 'UTF8')), 'hex')`,
    ),
    check(
      'corporate_tax_returns_status',
      sql`(${t.status} = 'revisado' AND ${t.filedBy} IS NULL AND ${t.paymentEntryId} IS NULL AND ${t.voidedBy} IS NULL)
    OR (${t.status} = 'presentado' AND ${t.filedBy} IS NOT NULL AND ${t.filedBy} <> ${t.createdBy}
      AND ${t.filedDate} IS NOT NULL AND ${t.receipt} IS NOT NULL AND ${t.voidedBy} IS NULL)
    OR (${t.status} = 'anulado' AND ${t.filedBy} IS NULL AND ${t.paymentEntryId} IS NULL
      AND ${t.voidedBy} IS NOT NULL AND ${t.voidedAt} IS NOT NULL AND ${t.voidReason} IS NOT NULL)`,
    ),
  ],
);

/**
 * Saldos fiscales que pasan de un ejercicio a otro: bases negativas,
 * deducciones, reservas de capitalización y nivelación y diferencias
 * temporarias. Sin `return_id` es un saldo inicial o una deducción anotada.
 * Lo pendiente se calcula con los movimientos de liquidaciones no anuladas.
 */
export const taxReserves = pgTable(
  'tax_reserves',
  {
    ...registro(),
    kind: varchar('kind', { length: 24 }).notNull(),
    originYear: smallint('origin_year').notNull(),
    /** Último ejercicio en que se aplica, se revierte o se mantiene. */
    limitYear: smallint('limit_year'),
    amountCents: centimos('amount_cents').notNull(),
    /** Impuesto diferido que el mayor ya reconoce por este saldo. */
    deferredCents: centimos('deferred_cents').notNull(),
    description: varchar('description', { length: 240 }).notNull(),
    returnId: uuid('return_id'),
    status: varchar('status', { length: 12 }).notNull().default('activa'),
    ...revision(),
  },
  (t) => [
    unique('tax_reserves_company_id_unique').on(t.companyId, t.id),
    foreignKey({
      name: 'tax_reserves_return_fk',
      columns: [t.companyId, t.returnId],
      foreignColumns: [corporateTaxReturns.companyId, corporateTaxReturns.id],
    }),
    index('tax_reserves_company_kind_idx').on(
      t.companyId,
      t.kind,
      t.originYear,
    ),
    check(
      'tax_reserves_valid',
      sql`${t.version} > 0 AND ${t.originYear} BETWEEN 1990 AND 2099
    AND ${t.kind} IN ('base_negativa', 'deduccion', 'nivelacion', 'capitalizacion', 'capitalizacion_pendiente', 'temporaria_deducible', 'temporaria_imponible')
    AND (${t.limitYear} IS NULL OR ${t.limitYear} >= ${t.originYear})
    AND (${t.kind} <> 'nivelacion' OR ${t.limitYear} IS NOT NULL)
    AND ${t.amountCents} > 0 AND ${t.deferredCents} BETWEEN 0 AND ${t.amountCents}
    AND length(btrim(${t.description})) > 0`,
    ),
    check(
      'tax_reserves_review',
      sql`(${t.status} = 'activa' AND ${t.reviewedBy} IS NULL)
    OR (${t.status} = 'anulada' AND ${t.returnId} IS NULL AND ${t.reviewedBy} IS NOT NULL AND ${t.reviewedAt} IS NOT NULL AND ${t.reviewReason} IS NOT NULL)`,
    ),
  ],
);

/** Parte de un saldo fiscal consumida por una liquidación. */
export const taxReserveMovements = pgTable(
  'tax_reserve_movements',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id),
    reserveId: uuid('reserve_id').notNull(),
    returnId: uuid('return_id').notNull(),
    amountCents: centimos('amount_cents').notNull(),
    deferredCents: centimos('deferred_cents').notNull(),
  },
  (t) => [
    foreignKey({
      name: 'tax_reserve_movements_reserve_fk',
      columns: [t.companyId, t.reserveId],
      foreignColumns: [taxReserves.companyId, taxReserves.id],
    }),
    foreignKey({
      name: 'tax_reserve_movements_return_fk',
      columns: [t.companyId, t.returnId],
      foreignColumns: [corporateTaxReturns.companyId, corporateTaxReturns.id],
    }),
    index('tax_reserve_movements_reserve_idx').on(t.companyId, t.reserveId),
    index('tax_reserve_movements_return_idx').on(t.companyId, t.returnId),
    check(
      'tax_reserve_movements_valid',
      sql`${t.amountCents} > 0 AND ${t.deferredCents} >= 0`,
    ),
  ],
);

/**
 * Ajuste extracontable manual: aumenta (+) o disminuye (−) la base. Los de
 * las cuentas con `tratamiento_fiscal` se calculan, no se guardan aquí.
 */
export const taxAdjustments = pgTable(
  'tax_adjustments',
  {
    ...registro(),
    accrualDate: date('accrual_date').notNull(),
    kind: varchar('kind', { length: 12 }).notNull(),
    amountCents: centimos('amount_cents').notNull(),
    /** Diferencia temporaria que revierte. */
    reserveId: uuid('reserve_id'),
    reason: varchar('reason', { length: 500 }).notNull(),
    reference: varchar('reference', { length: 240 }).notNull(),
    status: varchar('status', { length: 12 }).notNull().default('propuesta'),
    ...revision(),
  },
  (t) => [
    foreignKey({
      name: 'tax_adjustments_reserve_fk',
      columns: [t.companyId, t.reserveId],
      foreignColumns: [taxReserves.companyId, taxReserves.id],
    }),
    index('tax_adjustments_company_date_idx').on(t.companyId, t.accrualDate),
    check(
      'tax_adjustments_valid',
      sql`${t.version} > 0 AND ${t.amountCents} <> 0 AND ${t.kind} IN ('permanente', 'temporaria')
    AND (${t.reserveId} IS NULL OR ${t.kind} = 'temporaria')
    AND length(btrim(${t.reason})) > 0 AND length(btrim(${t.reference})) > 0`,
    ),
    check(
      'tax_adjustments_review',
      sql`(${t.status} = 'propuesta' AND ${t.reviewedBy} IS NULL AND ${t.reviewedAt} IS NULL)
    OR (${t.status} IN ('aprobada', 'rechazada', 'anulada') AND ${t.reviewedBy} IS NOT NULL AND ${t.reviewedAt} IS NOT NULL
      AND (${t.status} <> 'aprobada' OR ${t.createdBy} <> ${t.reviewedBy})
      AND (${t.status} = 'aprobada' OR ${t.reviewReason} IS NOT NULL))`,
    ),
  ],
);
