import { sql } from 'drizzle-orm';
import {
  bigint,
  check,
  date,
  foreignKey,
  integer,
  pgEnum,
  pgTable,
  primaryKey,
  timestamp,
  unique,
  uuid,
  varchar,
} from 'drizzle-orm/pg-core';
import { budgets, companies, projects } from './schema';

export const estadoLineaBaseEnum = pgEnum('planificacion_linea_base_estado', [
  'borrador',
  'aprobada',
]);

export const lineasBasePlanificacion = pgTable(
  'planificacion_lineas_base',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id),
    obraId: uuid('project_id')
      .notNull()
      .references(() => projects.id),
    presupuestoId: uuid('budget_id')
      .notNull()
      .references(() => budgets.id),
    numero: integer('numero').notNull(),
    status: estadoLineaBaseEnum('status').notNull().default('borrador'),
    version: integer('version').notNull().default(1),
    fechaInicio: date('fecha_inicio'),
    fechaFin: date('fecha_fin'),
    presupuestoProgramadoCentimos: bigint('presupuesto_programado_centimos', {
      mode: 'bigint',
    }).notNull(),
    presupuestoSinProgramarCentimos: bigint(
      'presupuesto_sin_programar_centimos',
      { mode: 'bigint' },
    ).notNull(),
    creadaEn: timestamp('created_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
    aprobadaEn: timestamp('approved_at', { withTimezone: true }),
  },
  (t) => [
    unique('planificacion_lineas_base_obra_numero_uq').on(
      t.companyId,
      t.obraId,
      t.numero,
    ),
    unique('planificacion_lineas_base_empresa_id_uq').on(t.companyId, t.id),
    check(
      'planificacion_lineas_base_version_positiva',
      sql`${t.version} > 0 and ${t.numero} > 0`,
    ),
    check(
      'planificacion_lineas_base_aprobacion',
      sql`(${t.status} = 'aprobada') = (${t.aprobadaEn} is not null)`,
    ),
    check(
      'planificacion_lineas_base_fechas',
      sql`
      (${t.fechaInicio} is null and ${t.fechaFin} is null and ${t.presupuestoProgramadoCentimos} = 0)
      or (${t.fechaInicio} is not null and ${t.fechaFin} is not null and ${t.fechaInicio} <= ${t.fechaFin})
    `,
    ),
  ],
);

export const mesesLineaBasePlanificacion = pgTable(
  'planificacion_linea_base_meses',
  {
    companyId: uuid('company_id').notNull(),
    lineaBaseId: uuid('linea_base_id').notNull(),
    mes: varchar('mes', { length: 7 }).notNull(),
    pvCentimos: bigint('pv_centimos', { mode: 'bigint' }).notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.companyId, t.lineaBaseId, t.mes] }),
    foreignKey({
      name: 'planificacion_linea_base_meses_cabecera_fk',
      columns: [t.companyId, t.lineaBaseId],
      foreignColumns: [
        lineasBasePlanificacion.companyId,
        lineasBasePlanificacion.id,
      ],
    }),
    check(
      'planificacion_linea_base_meses_mes_valido',
      sql`${t.mes} ~ '^[1-9][0-9]{3}-(0[1-9]|1[0-2])$'`,
    ),
  ],
);
