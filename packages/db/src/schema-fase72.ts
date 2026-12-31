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
  smallint,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
  varchar,
} from 'drizzle-orm/pg-core';
import { companies, contacts, documents, projects, users } from './schema';
import { insurancePolicies } from './schema-fase56';

// Fase 72. Riesgos, controles, seguros y continuidad (migración 0138). Las
// pólizas son las de la Fase 56 (con su factura y su periodificación): aquí
// solo se añade qué cubren. Triggers en la migración: nada se borra;
// evaluaciones, materializaciones, pruebas e informes son inmutables y los
// registros terminados quedan congelados.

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
const version = () => integer('version').notNull().default(1);
const obra = () => uuid('project_id').references(() => projects.id);
const responsable = () =>
  uuid('owner_id')
    .notNull()
    .references(() => users.id);
const centimos = (nombre: string) => bigint(nombre, { mode: 'bigint' });
const motivo = () => varchar('close_reason', { length: 500 });

const TIPOS_SEGURO = sql.raw(
  `('responsabilidad_civil', 'todo_riesgo_construccion', 'decenal', 'flota', 'accidentes', 'administradores')`,
);

/** Riesgo de la empresa, de una obra o de un proceso, con su dueño. */
export const risks = pgTable(
  'risks',
  {
    ...registro(),
    version: version(),
    code: varchar('code', { length: 20 }).notNull(),
    title: varchar('title', { length: 160 }).notNull(),
    description: varchar('description', { length: 1000 }).notNull(),
    scope: varchar('scope', { length: 8 }).notNull(),
    projectId: obra(),
    process: varchar('process', { length: 120 }),
    category: varchar('category', { length: 12 }).notNull(),
    ownerId: responsable(),
    /** Números de la central de alertas (Anexo B) que lo delatan. */
    alertNumbers: smallint('alert_numbers')
      .array()
      .notNull()
      .default(sql`'{}'::smallint[]`),
    /** Ramos de seguro que lo cubren; las pólizas en vigor salen solas. */
    insuranceKinds: varchar('insurance_kinds', { length: 30 })
      .array()
      .notNull()
      .default(sql`'{}'::varchar[]`),
    status: varchar('status', { length: 7 }).notNull().default('abierto'),
    closedOn: date('closed_on'),
    closeReason: motivo(),
  },
  (t) => [
    unique('risks_company_id_unique').on(t.companyId, t.id),
    uniqueIndex('risks_code_unique').on(t.companyId, t.code),
    index('risks_project_idx').on(t.companyId, t.projectId),
    check(
      'risks_valid',
      sql`${t.version} > 0 AND length(btrim(${t.code})) > 0 AND length(btrim(${t.title})) > 0
    AND ${t.scope} IN ('empresa', 'obra', 'proceso')
    AND (${t.scope} = 'obra') = (${t.projectId} IS NOT NULL)
    AND (${t.scope} = 'proceso') = (${t.process} IS NOT NULL)
    AND ${t.category} IN ('financiero', 'fiscal', 'legal', 'operativo', 'obra', 'proveedor', 'cliente', 'tecnologico')
    AND ${t.status} IN ('abierto', 'cerrado')
    AND (${t.status} = 'cerrado') = (${t.closedOn} IS NOT NULL)
    AND (${t.status} = 'cerrado') = (${t.closeReason} IS NOT NULL)`,
    ),
  ],
);

/** Foto de una evaluación; el residual lo calculan los controles probados. */
export const riskAssessments = pgTable(
  'risk_assessments',
  {
    ...registro(),
    riskId: uuid('risk_id').notNull(),
    sequence: integer('sequence').notNull(),
    assessedOn: date('assessed_on').notNull(),
    probability: smallint('probability').notNull(),
    impact: smallint('impact').notNull(),
    inherent: smallint('inherent').notNull(),
    residual: smallint('residual').notNull(),
    /** Controles que mitigaban ese día: [{id, codigo, mitigacionPb}]. */
    controls: jsonb('controls').notNull(),
    rationale: varchar('rationale', { length: 1000 }).notNull(),
  },
  (t) => [
    uniqueIndex('risk_assessments_sequence_unique').on(
      t.companyId,
      t.riskId,
      t.sequence,
    ),
    foreignKey({
      name: 'risk_assessments_risk_fk',
      columns: [t.companyId, t.riskId],
      foreignColumns: [risks.companyId, risks.id],
    }),
    check(
      'risk_assessments_valid',
      sql`${t.sequence} > 0 AND ${t.probability} BETWEEN 1 AND 5 AND ${t.impact} BETWEEN 1 AND 5
    AND ${t.inherent} = ${t.probability} * ${t.impact} AND ${t.residual} BETWEEN 1 AND ${t.inherent}`,
    ),
  ],
);

/** Plan de acción. */
export const riskActions = pgTable(
  'risk_actions',
  {
    ...registro(),
    version: version(),
    riskId: uuid('risk_id').notNull(),
    description: varchar('description', { length: 500 }).notNull(),
    ownerId: responsable(),
    dueDate: date('due_date').notNull(),
    status: varchar('status', { length: 9 }).notNull().default('pendiente'),
    closedOn: date('closed_on'),
    /** Resultado, o motivo de la cancelación. */
    closeReason: motivo(),
  },
  (t) => [
    index('risk_actions_risk_idx').on(t.companyId, t.riskId),
    foreignKey({
      name: 'risk_actions_risk_fk',
      columns: [t.companyId, t.riskId],
      foreignColumns: [risks.companyId, risks.id],
    }),
    check(
      'risk_actions_valid',
      sql`${t.version} > 0 AND ${t.status} IN ('pendiente', 'hecha', 'cancelada')
    AND (${t.status} = 'pendiente') = (${t.closedOn} IS NULL)
    AND (${t.status} = 'pendiente') = (${t.closeReason} IS NULL)`,
    ),
  ],
);

/** Materialización: el riesgo ha ocurrido, con o sin alerta que lo avisara. */
export const riskEvents = pgTable(
  'risk_events',
  {
    ...registro(),
    riskId: uuid('risk_id').notNull(),
    occurredOn: date('occurred_on').notNull(),
    alertNumber: smallint('alert_number'),
    impactCents: centimos('impact_cents').notNull(),
    description: varchar('description', { length: 1000 }).notNull(),
  },
  (t) => [
    index('risk_events_risk_idx').on(t.companyId, t.riskId),
    foreignKey({
      name: 'risk_events_risk_fk',
      columns: [t.companyId, t.riskId],
      foreignColumns: [risks.companyId, risks.id],
    }),
    check(
      'risk_events_valid',
      sql`${t.impactCents} >= 0 AND (${t.alertNumber} IS NULL OR ${t.alertNumber} BETWEEN 1 AND 99)`,
    ),
  ],
);

/** Control clave: qué se comprueba, cada cuánto y quién responde. */
export const internalControls = pgTable(
  'internal_controls',
  {
    ...registro(),
    version: version(),
    riskId: uuid('risk_id').notNull(),
    code: varchar('code', { length: 20 }).notNull(),
    name: varchar('name', { length: 160 }).notNull(),
    description: varchar('description', { length: 1000 }).notNull(),
    frequency: varchar('frequency', { length: 10 }).notNull(),
    ownerId: responsable(),
    /** Parte del riesgo que quita cuando está probado y es eficaz. */
    mitigationBp: integer('mitigation_bp').notNull(),
    startDate: date('start_date').notNull(),
    status: varchar('status', { length: 6 }).notNull().default('activo'),
    closedOn: date('closed_on'),
    closeReason: motivo(),
  },
  (t) => [
    unique('internal_controls_company_id_unique').on(t.companyId, t.id),
    uniqueIndex('internal_controls_code_unique').on(t.companyId, t.code),
    index('internal_controls_risk_idx').on(t.companyId, t.riskId),
    foreignKey({
      name: 'internal_controls_risk_fk',
      columns: [t.companyId, t.riskId],
      foreignColumns: [risks.companyId, risks.id],
    }),
    check(
      'internal_controls_valid',
      sql`${t.version} > 0 AND ${t.mitigationBp} BETWEEN 1 AND 9000
    AND ${t.frequency} IN ('mensual', 'trimestral', 'semestral', 'anual')
    AND ${t.status} IN ('activo', 'baja')
    AND (${t.status} = 'baja') = (${t.closedOn} IS NOT NULL)
    AND (${t.status} = 'baja') = (${t.closeReason} IS NOT NULL)`,
    ),
  ],
);

/** Prueba de un control, con su evidencia. La hace quien no es su dueño. */
export const controlTests = pgTable(
  'control_tests',
  {
    ...registro(),
    controlId: uuid('control_id').notNull(),
    sequence: integer('sequence').notNull(),
    testedOn: date('tested_on').notNull(),
    result: varchar('result', { length: 8 }).notNull(),
    evidence: varchar('evidence', { length: 1000 }).notNull(),
    documentId: uuid('document_id').references(() => documents.id),
  },
  (t) => [
    uniqueIndex('control_tests_sequence_unique').on(
      t.companyId,
      t.controlId,
      t.sequence,
    ),
    foreignKey({
      name: 'control_tests_control_fk',
      columns: [t.companyId, t.controlId],
      foreignColumns: [internalControls.companyId, internalControls.id],
    }),
    check(
      'control_tests_valid',
      sql`${t.sequence} > 0 AND ${t.result} IN ('eficaz', 'ineficaz') AND length(btrim(${t.evidence})) > 0`,
    ),
  ],
);

/** Cobertura de una póliza; sin obra, vale para todas. */
export const insuranceCoverages = pgTable(
  'insurance_coverages',
  {
    ...registro(),
    version: version(),
    policyId: uuid('policy_id').notNull(),
    kind: varchar('kind', { length: 30 }).notNull(),
    projectId: obra(),
    insuredCents: centimos('insured_cents').notNull(),
    deductibleCents: centimos('deductible_cents').notNull(),
    status: varchar('status', { length: 6 }).notNull().default('activa'),
    closedOn: date('closed_on'),
    closeReason: motivo(),
  },
  (t) => [
    unique('insurance_coverages_company_id_unique').on(t.companyId, t.id),
    index('insurance_coverages_policy_idx').on(t.companyId, t.policyId),
    index('insurance_coverages_project_idx').on(t.companyId, t.projectId),
    foreignKey({
      name: 'insurance_coverages_policy_fk',
      columns: [t.companyId, t.policyId],
      foreignColumns: [insurancePolicies.companyId, insurancePolicies.id],
    }),
    check(
      'insurance_coverages_valid',
      sql`${t.version} > 0 AND ${t.kind} IN ${TIPOS_SEGURO}
    AND ${t.insuredCents} > 0 AND ${t.deductibleCents} >= 0 AND ${t.deductibleCents} < ${t.insuredCents}
    AND ${t.status} IN ('activa', 'baja')
    AND (${t.status} = 'baja') = (${t.closedOn} IS NOT NULL)
    AND (${t.status} = 'baja') = (${t.closeReason} IS NOT NULL)`,
    ),
  ],
);

/** Siniestro contra una cobertura, con su seguimiento. */
export const insuranceClaims = pgTable(
  'insurance_claims',
  {
    ...registro(),
    version: version(),
    coverageId: uuid('coverage_id').notNull(),
    projectId: obra(),
    reference: varchar('reference', { length: 60 }).notNull(),
    occurredOn: date('occurred_on').notNull(),
    reportedOn: date('reported_on').notNull(),
    description: varchar('description', { length: 1000 }).notNull(),
    claimedCents: centimos('claimed_cents').notNull(),
    indemnityCents: centimos('indemnity_cents'),
    status: varchar('status', { length: 10 }).notNull().default('abierto'),
    /** Último paso; el historial completo está en `audit_log`. */
    lastNote: varchar('last_note', { length: 1000 }),
    closedOn: date('closed_on'),
  },
  (t) => [
    uniqueIndex('insurance_claims_reference_unique').on(
      t.companyId,
      t.coverageId,
      t.reference,
    ),
    foreignKey({
      name: 'insurance_claims_coverage_fk',
      columns: [t.companyId, t.coverageId],
      foreignColumns: [insuranceCoverages.companyId, insuranceCoverages.id],
    }),
    check(
      'insurance_claims_valid',
      sql`${t.version} > 0 AND ${t.claimedCents} > 0 AND ${t.reportedOn} >= ${t.occurredOn}
    AND ${t.status} IN ('abierto', 'en_tramite', 'cerrado', 'rechazado')
    AND (${t.status} IN ('cerrado', 'rechazado')) = (${t.closedOn} IS NOT NULL)
    AND (${t.status} = 'cerrado') = (${t.indemnityCents} IS NOT NULL)
    AND (${t.indemnityCents} IS NULL OR ${t.indemnityCents} BETWEEN 0 AND ${t.claimedCents})`,
    ),
  ],
);

/** Seguro que el contrato exige a una obra para poder empezar. */
export const projectInsuranceRequirements = pgTable(
  'project_insurance_requirements',
  {
    ...registro(),
    version: version(),
    projectId: uuid('project_id')
      .notNull()
      .references(() => projects.id),
    kind: varchar('kind', { length: 30 }).notNull(),
    minimumCents: centimos('minimum_cents').notNull(),
    /** Cláusula o pliego de donde sale. */
    source: varchar('source', { length: 240 }).notNull(),
    status: varchar('status', { length: 7 }).notNull().default('vigente'),
    closedOn: date('closed_on'),
    closeReason: motivo(),
  },
  (t) => [
    uniqueIndex('project_insurance_requirements_kind_unique')
      .on(t.companyId, t.projectId, t.kind)
      .where(sql`status = 'vigente'`),
    check(
      'project_insurance_requirements_valid',
      sql`${t.version} > 0 AND ${t.kind} IN ${TIPOS_SEGURO} AND ${t.minimumCents} > 0
    AND ${t.status} IN ('vigente', 'baja')
    AND (${t.status} = 'baja') = (${t.closedOn} IS NOT NULL)
    AND (${t.status} = 'baja') = (${t.closeReason} IS NOT NULL)`,
    ),
  ],
);

/** Continuidad: de quién o de qué depende el negocio, y qué hacer si falta. */
export const businessDependencies = pgTable(
  'business_dependencies',
  {
    ...registro(),
    version: version(),
    kind: varchar('kind', { length: 9 }).notNull(),
    name: varchar('name', { length: 160 }).notNull(),
    contactId: uuid('contact_id').references(() => contacts.id),
    criticality: smallint('criticality').notNull(),
    plan: varchar('plan', { length: 2000 }).notNull(),
    ownerId: responsable(),
    reviewDate: date('review_date').notNull(),
    status: varchar('status', { length: 6 }).notNull().default('activa'),
    closedOn: date('closed_on'),
    closeReason: motivo(),
  },
  (t) => [
    uniqueIndex('business_dependencies_name_unique')
      .on(t.companyId, t.kind, t.name)
      .where(sql`status = 'activa'`),
    check(
      'business_dependencies_valid',
      sql`${t.version} > 0 AND ${t.kind} IN ('proveedor', 'persona', 'sistema')
    AND (${t.contactId} IS NULL OR ${t.kind} = 'proveedor')
    AND ${t.criticality} BETWEEN 1 AND 5 AND length(btrim(${t.plan})) > 0
    AND ${t.status} IN ('activa', 'baja')
    AND (${t.status} = 'baja') = (${t.closedOn} IS NOT NULL)
    AND (${t.status} = 'baja') = (${t.closeReason} IS NOT NULL)`,
    ),
  ],
);

/** Informe trimestral emitido: foto inmutable con su huella. */
export const riskReports = pgTable(
  'risk_reports',
  {
    ...registro(),
    year: smallint('year').notNull(),
    quarter: smallint('quarter').notNull(),
    sequence: integer('sequence').notNull(),
    issuedOn: date('issued_on').notNull(),
    comments: varchar('comments', { length: 4000 }),
    data: jsonb('data').notNull(),
    dataHash: varchar('data_hash', { length: 64 }).notNull(),
  },
  (t) => [
    uniqueIndex('risk_reports_sequence_unique').on(
      t.companyId,
      t.year,
      t.quarter,
      t.sequence,
    ),
    check(
      'risk_reports_valid',
      sql`${t.year} BETWEEN 2000 AND 2100 AND ${t.quarter} BETWEEN 1 AND 4 AND ${t.sequence} > 0
    AND ${t.dataHash} ~ '^[0-9a-f]{64}$'`,
    ),
  ],
);
