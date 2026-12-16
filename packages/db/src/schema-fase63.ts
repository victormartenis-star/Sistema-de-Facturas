import { sql } from 'drizzle-orm';
import {
  char,
  check,
  date,
  index,
  integer,
  jsonb,
  pgTable,
  smallint,
  timestamp,
  uniqueIndex,
  uuid,
  varchar,
} from 'drizzle-orm/pg-core';
import { companies, documents, users } from './schema';

// Fase 63. Umbrales legales y calendario societario.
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
const edicion = () => ({
  updatedBy: uuid('updated_by')
    .notNull()
    .references(() => users.id),
  updatedAt: timestamp('updated_at', { withTimezone: true })
    .notNull()
    .defaultNow(),
});

/** Regla de un umbral para un ejercicio, con la norma que la soporta. */
export const legalThresholds = pgTable(
  'legal_thresholds',
  {
    ...registro(),
    year: smallint('year').notNull(),
    code: varchar('code', { length: 32 }).notNull(),
    /** Céntimos, o centésimas de persona en la plantilla. Enteros en texto. */
    limits: jsonb('limits')
      .$type<{ magnitud: string; valor: string }[]>()
      .notNull(),
    minimumLimits: smallint('minimum_limits').notNull(),
    consecutiveYears: smallint('consecutive_years').notNull(),
    /** 1 si se mide el ejercicio anterior; 0 si se mide el propio. */
    yearLag: smallint('year_lag').notNull(),
    comparison: varchar('comparison', { length: 12 }).notNull(),
    /** La consecuencia rige al superar el umbral o mientras no se supere. */
    appliesWhen: varchar('applies_when', { length: 12 }).notNull(),
    /** Obligación con fecha en lugar de límites. */
    effectiveDate: date('effective_date'),
    consequence: varchar('consequence', { length: 500 }).notNull(),
    legalBasis: varchar('legal_basis', { length: 240 }).notNull(),
    ...edicion(),
  },
  (t) => [
    uniqueIndex('legal_thresholds_company_year_code_unique').on(
      t.companyId,
      t.year,
      t.code,
    ),
    check(
      'legal_thresholds_valid',
      sql`${t.version} > 0 AND ${t.year} BETWEEN 2000 AND 2099
    AND jsonb_typeof(${t.limits}) = 'array' AND jsonb_array_length(${t.limits}) <= 3
    AND ${t.minimumLimits} BETWEEN 0 AND jsonb_array_length(${t.limits})
    AND (jsonb_array_length(${t.limits}) = 0) = (${t.effectiveDate} IS NOT NULL)
    AND (${t.minimumLimits} = 0) = (${t.effectiveDate} IS NOT NULL)
    AND ${t.consecutiveYears} BETWEEN 1 AND 5 AND ${t.yearLag} IN (0, 1)
    AND ${t.comparison} IN ('mayor', 'mayor_igual')
    AND ${t.appliesWhen} IN ('superado', 'no_superado')
    AND length(btrim(${t.consequence})) > 0 AND length(btrim(${t.legalBasis})) > 0`,
    ),
  ],
);

/** Cifras de un ejercicio terminado: las propone una persona y las aprueba otra. */
export const thresholdEvaluations = pgTable(
  'threshold_evaluations',
  {
    ...registro(),
    year: smallint('year').notNull(),
    /** Lo que calculaba el ERP y, si hace falta, lo declarado con documento. */
    figures: jsonb('figures')
      .$type<
        {
          magnitud: string;
          calculado: string | null;
          declarado: string | null;
        }[]
      >()
      .notNull(),
    /** Qué umbrales del catálogo superaba el ejercicio con esas cifras. */
    results: jsonb('results')
      .$type<{ codigo: string; supera: boolean | null }[]>()
      .notNull(),
    contentHash: char('content_hash', { length: 64 }).notNull(),
    reference: varchar('reference', { length: 240 }).notNull(),
    status: varchar('status', { length: 10 }).notNull().default('propuesta'),
    reviewedBy: uuid('reviewed_by').references(() => users.id),
    reviewedAt: timestamp('reviewed_at', { withTimezone: true }),
    reviewReason: varchar('review_reason', { length: 500 }),
  },
  (t) => [
    uniqueIndex('threshold_evaluations_company_year_live_unique')
      .on(t.companyId, t.year)
      .where(sql`status IN ('propuesta', 'aprobada')`),
    check(
      'threshold_evaluations_valid',
      sql`${t.version} > 0 AND ${t.year} BETWEEN 2000 AND 2099
    AND jsonb_typeof(${t.figures}) = 'array' AND jsonb_typeof(${t.results}) = 'array'
    AND ${t.contentHash} ~ '^[0-9a-f]{64}$' AND length(btrim(${t.reference})) > 0`,
    ),
    check(
      'threshold_evaluations_review',
      sql`(${t.status} = 'propuesta' AND ${t.reviewedBy} IS NULL AND ${t.reviewedAt} IS NULL)
    OR (${t.status} IN ('aprobada', 'rechazada', 'anulada') AND ${t.reviewedBy} IS NOT NULL AND ${t.reviewedAt} IS NOT NULL
      AND (${t.status} <> 'aprobada' OR ${t.createdBy} <> ${t.reviewedBy})
      AND (${t.status} = 'aprobada' OR ${t.reviewReason} IS NOT NULL))`,
    ),
  ],
);

/** Obligación societaria de un ejercicio, con su plazo y su evidencia. */
export const corporateObligations = pgTable(
  'corporate_obligations',
  {
    ...registro(),
    year: smallint('year').notNull(),
    kind: varchar('kind', { length: 32 }).notNull(),
    description: varchar('description', { length: 240 }),
    dueDate: date('due_date').notNull(),
    /** Plazo en meses y desde cuándo; nulos si la fecha se puso a mano. */
    termMonths: smallint('term_months'),
    termFrom: varchar('term_from', { length: 12 }),
    legalBasis: varchar('legal_basis', { length: 240 }).notNull(),
    responsibleId: uuid('responsible_id').references(() => users.id),
    status: varchar('status', { length: 10 }).notNull().default('pendiente'),
    /** Motivo de no aplicar, de reabrir o de cambiar la fecha. */
    statusReason: varchar('status_reason', { length: 500 }),
    fulfilledDate: date('fulfilled_date'),
    evidenceDocumentId: uuid('evidence_document_id').references(
      () => documents.id,
    ),
    /** SHA-256 del documento al aportarlo. */
    evidenceHash: char('evidence_hash', { length: 64 }),
    evidenceReference: varchar('evidence_reference', { length: 240 }),
    ...edicion(),
  },
  (t) => [
    // De socio único puede haber varias decisiones al año.
    uniqueIndex('corporate_obligations_company_year_kind_unique')
      .on(t.companyId, t.year, t.kind)
      .where(sql`kind <> 'decision_socio_unico'`),
    index('corporate_obligations_company_due_idx').on(t.companyId, t.dueDate),
    check(
      'corporate_obligations_valid',
      sql`${t.version} > 0 AND ${t.year} BETWEEN 2000 AND 2099
    AND (${t.termMonths} IS NULL) = (${t.termFrom} IS NULL)
    AND (${t.termMonths} IS NULL OR ${t.termMonths} BETWEEN 0 AND 24)
    AND (${t.termFrom} IS NULL OR ${t.termFrom} IN ('cierre', 'aprobacion'))
    AND length(btrim(${t.legalBasis})) > 0
    AND ${t.status} IN ('pendiente', 'cumplida', 'no_aplica')
    AND (${t.status} <> 'no_aplica' OR ${t.statusReason} IS NOT NULL)`,
    ),
    check(
      'corporate_obligations_evidence',
      sql`CASE WHEN ${t.status} = 'cumplida'
      THEN ${t.fulfilledDate} IS NOT NULL AND ${t.evidenceDocumentId} IS NOT NULL
        AND ${t.evidenceHash} ~ '^[0-9a-f]{64}$' AND length(btrim(${t.evidenceReference})) > 0
      ELSE ${t.fulfilledDate} IS NULL AND ${t.evidenceDocumentId} IS NULL
        AND ${t.evidenceHash} IS NULL AND ${t.evidenceReference} IS NULL END`,
    ),
  ],
);
