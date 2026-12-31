import { sql } from 'drizzle-orm';
import {
  bigint,
  boolean,
  char,
  check,
  date,
  index,
  integer,
  jsonb,
  pgTable,
  smallint,
  text,
  timestamp,
  uniqueIndex,
  uuid,
  varchar,
} from 'drizzle-orm/pg-core';
import { companies, journalEntries, trabajadores, users } from './schema';
import { taxWithholdings } from './schema-fase62';

// Fase 58. Personal y productividad (migración 0133): la plantilla de cada
// mes en FTE, congelada al calcularla, y los resúmenes de nómina importados
// con su asiento y su retención del 111. Son datos personales: el detalle
// por trabajador solo lo ve administración. Triggers en la migración: la
// plantilla de un mes cerrado no cambia; una nómina no se borra y, una vez
// anulada, tampoco cambia.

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
});
const centimos = (nombre: string) => bigint(nombre, { mode: 'bigint' });
const MES = `'^[0-9]{4}-(0[1-9]|1[0-2])$'`;

/**
 * Cabecera de la plantilla calculada de un mes (también con cero personas):
 * dice qué meses entran en los indicadores.
 */
export const workforceMonths = pgTable(
  'workforce_months',
  {
    ...registro(),
    month: char('month', { length: 7 }).notNull(),
    people: integer('people').notNull(),
    fteBps: integer('fte_bps').notNull(),
    withoutStartDate: integer('without_start_date').notNull(),
  },
  (t) => [
    uniqueIndex('workforce_months_unique').on(t.companyId, t.month),
    check(
      'workforce_months_valid',
      sql`${t.month} ~ ${sql.raw(MES)} AND ${t.people} >= 0 AND ${t.fteBps} >= 0 AND ${t.withoutStartDate} >= 0`,
    ),
  ],
);

/** Plantilla del mes: una fila por trabajador propio con días de alta. */
export const workforceMonthly = pgTable(
  'workforce_monthly',
  {
    ...registro(),
    month: char('month', { length: 7 }).notNull(),
    trabajadorId: uuid('trabajador_id')
      .notNull()
      .references(() => trabajadores.id),
    /** Lo que decía la ficha al calcular: la historia no cambia con ella. */
    category: varchar('category', { length: 120 }),
    sex: varchar('sex', { length: 1 }),
    contractType: varchar('contract_type', { length: 16 }).notNull(),
    workCenter: varchar('work_center', { length: 60 }),
    days: smallint('days').notNull(),
    workdayBps: integer('workday_bps').notNull(),
    fteBps: integer('fte_bps').notNull(),
    hired: boolean('hired').notNull(),
    left: boolean('left').notNull(),
  },
  (t) => [
    uniqueIndex('workforce_monthly_unique').on(
      t.companyId,
      t.month,
      t.trabajadorId,
    ),
    index('workforce_monthly_company_month_idx').on(t.companyId, t.month),
    check(
      'workforce_monthly_valid',
      sql`${t.month} ~ ${sql.raw(MES)}
    AND ${t.days} BETWEEN 1 AND 31
    AND ${t.workdayBps} BETWEEN 1 AND 10000
    AND ${t.fteBps} BETWEEN 0 AND 10000
    AND ${t.contractType} IN ('indefinido', 'temporal', 'fijo_discontinuo', 'formacion')`,
    ),
  ],
);

/** Resumen de nómina importado: totales, desglose, asiento y retención. */
export const payrollImports = pgTable(
  'payroll_imports',
  {
    ...registro(),
    month: char('month', { length: 7 }).notNull(),
    accrualDate: date('accrual_date').notNull(),
    reference: varchar('reference', { length: 60 }).notNull(),
    status: varchar('status', { length: 10 }).notNull().default('registrada'),
    workers: integer('workers').notNull(),
    grossCents: centimos('gross_cents').notNull(),
    employerSsCents: centimos('employer_ss_cents').notNull(),
    otherSocialCents: centimos('other_social_cents').notNull(),
    employeeSsCents: centimos('employee_ss_cents').notNull(),
    withholdingCents: centimos('withholding_cents').notNull(),
    netCents: centimos('net_cents').notNull(),
    /** Horas en centésimas. */
    paidHours: bigint('paid_hours', { mode: 'bigint' }).notNull(),
    absenceHours: bigint('absence_hours', { mode: 'bigint' }).notNull(),
    /** Desglose por trabajador (importes en céntimos y horas, en texto). */
    lines: jsonb('lines').notNull(),
    journalEntryId: uuid('journal_entry_id')
      .notNull()
      .references(() => journalEntries.id),
    withholdingId: uuid('withholding_id').references(() => taxWithholdings.id),
    notes: text('notes'),
    cancelledBy: uuid('cancelled_by').references(() => users.id),
    cancelledAt: timestamp('cancelled_at', { withTimezone: true }),
    cancelReason: varchar('cancel_reason', { length: 500 }),
    cancelEntryId: uuid('cancel_entry_id').references(() => journalEntries.id),
    version: integer('version').notNull().default(1),
  },
  (t) => [
    uniqueIndex('payroll_imports_reference_unique')
      .on(t.companyId, t.reference)
      .where(sql`status = 'registrada'`),
    index('payroll_imports_company_month_idx').on(t.companyId, t.month),
    check(
      'payroll_imports_valid',
      sql`${t.version} > 0 AND ${t.month} ~ ${sql.raw(MES)}
    AND to_char(${t.accrualDate}, 'YYYY-MM') = ${t.month}
    AND ${t.status} IN ('registrada', 'anulada') AND ${t.workers} > 0
    AND ${t.grossCents} >= 0 AND ${t.employerSsCents} >= 0 AND ${t.otherSocialCents} >= 0
    AND ${t.employeeSsCents} >= 0 AND ${t.withholdingCents} >= 0
    AND ${t.paidHours} >= 0 AND ${t.absenceHours} BETWEEN 0 AND ${t.paidHours}
    AND ${t.netCents} = ${t.grossCents} + ${t.otherSocialCents} - ${t.employeeSsCents} - ${t.withholdingCents}
    AND jsonb_typeof(${t.lines}) = 'array'`,
    ),
    check(
      'payroll_imports_cancel',
      sql`(${t.status} = 'registrada' AND ${t.cancelledBy} IS NULL AND ${t.cancelledAt} IS NULL AND ${t.cancelReason} IS NULL AND ${t.cancelEntryId} IS NULL)
    OR (${t.status} = 'anulada' AND ${t.cancelledBy} IS NOT NULL AND ${t.cancelledAt} IS NOT NULL AND ${t.cancelReason} IS NOT NULL)`,
    ),
  ],
);
