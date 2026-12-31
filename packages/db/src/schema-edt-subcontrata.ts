import { sql } from 'drizzle-orm';
import {
  bigint,
  check,
  foreignKey,
  index,
  integer,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uuid,
} from 'drizzle-orm/pg-core';
import {
  budgetItems,
  certificacionesSubcontrata,
  companies,
  medicionesSubcontrataLineas,
  projectPhases,
  projects,
} from './schema';
import { lineasBasePlanificacion } from './schema-planificacion';

export const revisionesEdtSubcontrata = pgTable(
  'subcontrata_edt_revisiones',
  {
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id),
    obraId: uuid('project_id')
      .notNull()
      .references(() => projects.id),
    certId: uuid('cert_id')
      .notNull()
      .references(() => certificacionesSubcontrata.id),
    version: integer('version').notNull().default(1),
    lineaBaseId: uuid('linea_base_id'),
    creadaEn: timestamp('created_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.companyId, t.certId, t.version] }),
    index('subcontrata_edt_revisiones_obra_idx').on(
      t.companyId,
      t.obraId,
      t.certId,
      t.version.desc(),
    ),
    foreignKey({
      name: 'subcontrata_edt_revision_linea_base_fk',
      columns: [t.companyId, t.lineaBaseId],
      foreignColumns: [
        lineasBasePlanificacion.companyId,
        lineasBasePlanificacion.id,
      ],
    }),
    check('subcontrata_edt_revision_version_positiva', sql`${t.version} > 0`),
  ],
);

export const imputacionesEdtSubcontrata = pgTable(
  'subcontrata_edt_imputaciones',
  {
    companyId: uuid('company_id').notNull(),
    certId: uuid('cert_id').notNull(),
    version: integer('version').notNull().default(1),
    orden: integer('orden').notNull(),
    actividadId: uuid('actividad_id')
      .notNull()
      .references(() => projectPhases.id),
    lineaMedicionId: uuid('linea_medicion_id').references(
      () => medicionesSubcontrataLineas.id,
    ),
    partidaId: uuid('partida_historica_id').references(() => budgetItems.id),
    unidad: text('unidad'),
    cantidad: bigint('cantidad', { mode: 'bigint' }),
    importeCentimos: bigint('importe_centimos', { mode: 'bigint' }).notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.companyId, t.certId, t.version, t.orden] }),
    foreignKey({
      name: 'subcontrata_edt_imputacion_revision_fk',
      columns: [t.companyId, t.certId, t.version],
      foreignColumns: [
        revisionesEdtSubcontrata.companyId,
        revisionesEdtSubcontrata.certId,
        revisionesEdtSubcontrata.version,
      ],
    }),
    index('subcontrata_edt_imputaciones_partida_idx')
      .on(t.companyId, t.partidaId)
      .where(sql`${t.partidaId} is not null`),
    check(
      'subcontrata_edt_imputacion_importes',
      sql`${t.importeCentimos} >= 0 AND ${t.orden} >= 0`,
    ),
    check(
      'subcontrata_edt_imputacion_origen',
      sql`
    NOT (${t.lineaMedicionId} IS NOT NULL AND ${t.partidaId} IS NOT NULL)
    AND ((${t.lineaMedicionId} IS NOT NULL OR ${t.partidaId} IS NOT NULL) = (${t.cantidad} IS NOT NULL))
    AND ((${t.unidad} IS NOT NULL) = (${t.cantidad} IS NOT NULL))
    AND (${t.cantidad} IS NULL OR ${t.cantidad} > 0)
  `,
    ),
  ],
);
