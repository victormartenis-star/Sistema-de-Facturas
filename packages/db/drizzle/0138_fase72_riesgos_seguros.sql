CREATE TABLE "business_dependencies" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"kind" varchar(9) NOT NULL,
	"name" varchar(160) NOT NULL,
	"contact_id" uuid,
	"criticality" smallint NOT NULL,
	"plan" varchar(2000) NOT NULL,
	"owner_id" uuid NOT NULL,
	"review_date" date NOT NULL,
	"status" varchar(6) DEFAULT 'activa' NOT NULL,
	"closed_on" date,
	"close_reason" varchar(500),
	CONSTRAINT "business_dependencies_valid" CHECK ("business_dependencies"."version" > 0 AND "business_dependencies"."kind" IN ('proveedor', 'persona', 'sistema')
    AND ("business_dependencies"."contact_id" IS NULL OR "business_dependencies"."kind" = 'proveedor')
    AND "business_dependencies"."criticality" BETWEEN 1 AND 5 AND length(btrim("business_dependencies"."plan")) > 0
    AND "business_dependencies"."status" IN ('activa', 'baja')
    AND ("business_dependencies"."status" = 'baja') = ("business_dependencies"."closed_on" IS NOT NULL)
    AND ("business_dependencies"."status" = 'baja') = ("business_dependencies"."close_reason" IS NOT NULL))
);
--> statement-breakpoint
CREATE TABLE "control_tests" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"control_id" uuid NOT NULL,
	"sequence" integer NOT NULL,
	"tested_on" date NOT NULL,
	"result" varchar(8) NOT NULL,
	"evidence" varchar(1000) NOT NULL,
	"document_id" uuid,
	CONSTRAINT "control_tests_valid" CHECK ("control_tests"."sequence" > 0 AND "control_tests"."result" IN ('eficaz', 'ineficaz') AND length(btrim("control_tests"."evidence")) > 0)
);
--> statement-breakpoint
CREATE TABLE "insurance_claims" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"coverage_id" uuid NOT NULL,
	"project_id" uuid,
	"reference" varchar(60) NOT NULL,
	"occurred_on" date NOT NULL,
	"reported_on" date NOT NULL,
	"description" varchar(1000) NOT NULL,
	"claimed_cents" bigint NOT NULL,
	"indemnity_cents" bigint,
	"status" varchar(10) DEFAULT 'abierto' NOT NULL,
	"last_note" varchar(1000),
	"closed_on" date,
	CONSTRAINT "insurance_claims_valid" CHECK ("insurance_claims"."version" > 0 AND "insurance_claims"."claimed_cents" > 0 AND "insurance_claims"."reported_on" >= "insurance_claims"."occurred_on"
    AND "insurance_claims"."status" IN ('abierto', 'en_tramite', 'cerrado', 'rechazado')
    AND ("insurance_claims"."status" IN ('cerrado', 'rechazado')) = ("insurance_claims"."closed_on" IS NOT NULL)
    AND ("insurance_claims"."status" = 'cerrado') = ("insurance_claims"."indemnity_cents" IS NOT NULL)
    AND ("insurance_claims"."indemnity_cents" IS NULL OR "insurance_claims"."indemnity_cents" BETWEEN 0 AND "insurance_claims"."claimed_cents"))
);
--> statement-breakpoint
CREATE TABLE "insurance_coverages" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"policy_id" uuid NOT NULL,
	"kind" varchar(30) NOT NULL,
	"project_id" uuid,
	"insured_cents" bigint NOT NULL,
	"deductible_cents" bigint NOT NULL,
	"status" varchar(6) DEFAULT 'activa' NOT NULL,
	"closed_on" date,
	"close_reason" varchar(500),
	CONSTRAINT "insurance_coverages_company_id_unique" UNIQUE("company_id","id"),
	CONSTRAINT "insurance_coverages_valid" CHECK ("insurance_coverages"."version" > 0 AND "insurance_coverages"."kind" IN ('responsabilidad_civil', 'todo_riesgo_construccion', 'decenal', 'flota', 'accidentes', 'administradores')
    AND "insurance_coverages"."insured_cents" > 0 AND "insurance_coverages"."deductible_cents" >= 0 AND "insurance_coverages"."deductible_cents" < "insurance_coverages"."insured_cents"
    AND "insurance_coverages"."status" IN ('activa', 'baja')
    AND ("insurance_coverages"."status" = 'baja') = ("insurance_coverages"."closed_on" IS NOT NULL)
    AND ("insurance_coverages"."status" = 'baja') = ("insurance_coverages"."close_reason" IS NOT NULL))
);
--> statement-breakpoint
CREATE TABLE "internal_controls" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"risk_id" uuid NOT NULL,
	"code" varchar(20) NOT NULL,
	"name" varchar(160) NOT NULL,
	"description" varchar(1000) NOT NULL,
	"frequency" varchar(10) NOT NULL,
	"owner_id" uuid NOT NULL,
	"mitigation_bp" integer NOT NULL,
	"start_date" date NOT NULL,
	"status" varchar(6) DEFAULT 'activo' NOT NULL,
	"closed_on" date,
	"close_reason" varchar(500),
	CONSTRAINT "internal_controls_company_id_unique" UNIQUE("company_id","id"),
	CONSTRAINT "internal_controls_valid" CHECK ("internal_controls"."version" > 0 AND "internal_controls"."mitigation_bp" BETWEEN 1 AND 9000
    AND "internal_controls"."frequency" IN ('mensual', 'trimestral', 'semestral', 'anual')
    AND "internal_controls"."status" IN ('activo', 'baja')
    AND ("internal_controls"."status" = 'baja') = ("internal_controls"."closed_on" IS NOT NULL)
    AND ("internal_controls"."status" = 'baja') = ("internal_controls"."close_reason" IS NOT NULL))
);
--> statement-breakpoint
CREATE TABLE "project_insurance_requirements" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"project_id" uuid NOT NULL,
	"kind" varchar(30) NOT NULL,
	"minimum_cents" bigint NOT NULL,
	"source" varchar(240) NOT NULL,
	"status" varchar(7) DEFAULT 'vigente' NOT NULL,
	"closed_on" date,
	"close_reason" varchar(500),
	CONSTRAINT "project_insurance_requirements_valid" CHECK ("project_insurance_requirements"."version" > 0 AND "project_insurance_requirements"."kind" IN ('responsabilidad_civil', 'todo_riesgo_construccion', 'decenal', 'flota', 'accidentes', 'administradores') AND "project_insurance_requirements"."minimum_cents" > 0
    AND "project_insurance_requirements"."status" IN ('vigente', 'baja')
    AND ("project_insurance_requirements"."status" = 'baja') = ("project_insurance_requirements"."closed_on" IS NOT NULL)
    AND ("project_insurance_requirements"."status" = 'baja') = ("project_insurance_requirements"."close_reason" IS NOT NULL))
);
--> statement-breakpoint
CREATE TABLE "risk_actions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"risk_id" uuid NOT NULL,
	"description" varchar(500) NOT NULL,
	"owner_id" uuid NOT NULL,
	"due_date" date NOT NULL,
	"status" varchar(9) DEFAULT 'pendiente' NOT NULL,
	"closed_on" date,
	"close_reason" varchar(500),
	CONSTRAINT "risk_actions_valid" CHECK ("risk_actions"."version" > 0 AND "risk_actions"."status" IN ('pendiente', 'hecha', 'cancelada')
    AND ("risk_actions"."status" = 'pendiente') = ("risk_actions"."closed_on" IS NULL)
    AND ("risk_actions"."status" = 'pendiente') = ("risk_actions"."close_reason" IS NULL))
);
--> statement-breakpoint
CREATE TABLE "risk_assessments" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"risk_id" uuid NOT NULL,
	"sequence" integer NOT NULL,
	"assessed_on" date NOT NULL,
	"probability" smallint NOT NULL,
	"impact" smallint NOT NULL,
	"inherent" smallint NOT NULL,
	"residual" smallint NOT NULL,
	"controls" jsonb NOT NULL,
	"rationale" varchar(1000) NOT NULL,
	CONSTRAINT "risk_assessments_valid" CHECK ("risk_assessments"."sequence" > 0 AND "risk_assessments"."probability" BETWEEN 1 AND 5 AND "risk_assessments"."impact" BETWEEN 1 AND 5
    AND "risk_assessments"."inherent" = "risk_assessments"."probability" * "risk_assessments"."impact" AND "risk_assessments"."residual" BETWEEN 1 AND "risk_assessments"."inherent")
);
--> statement-breakpoint
CREATE TABLE "risk_events" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"risk_id" uuid NOT NULL,
	"occurred_on" date NOT NULL,
	"alert_number" smallint,
	"impact_cents" bigint NOT NULL,
	"description" varchar(1000) NOT NULL,
	CONSTRAINT "risk_events_valid" CHECK ("risk_events"."impact_cents" >= 0 AND ("risk_events"."alert_number" IS NULL OR "risk_events"."alert_number" BETWEEN 1 AND 99))
);
--> statement-breakpoint
CREATE TABLE "risk_reports" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"year" smallint NOT NULL,
	"quarter" smallint NOT NULL,
	"sequence" integer NOT NULL,
	"issued_on" date NOT NULL,
	"comments" varchar(4000),
	"data" jsonb NOT NULL,
	"data_hash" varchar(64) NOT NULL,
	CONSTRAINT "risk_reports_valid" CHECK ("risk_reports"."year" BETWEEN 2000 AND 2100 AND "risk_reports"."quarter" BETWEEN 1 AND 4 AND "risk_reports"."sequence" > 0
    AND "risk_reports"."data_hash" ~ '^[0-9a-f]{64}$')
);
--> statement-breakpoint
CREATE TABLE "risks" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"code" varchar(20) NOT NULL,
	"title" varchar(160) NOT NULL,
	"description" varchar(1000) NOT NULL,
	"scope" varchar(8) NOT NULL,
	"project_id" uuid,
	"process" varchar(120),
	"category" varchar(12) NOT NULL,
	"owner_id" uuid NOT NULL,
	"alert_numbers" smallint[] DEFAULT '{}'::smallint[] NOT NULL,
	"insurance_kinds" varchar(30)[] DEFAULT '{}'::varchar[] NOT NULL,
	"status" varchar(7) DEFAULT 'abierto' NOT NULL,
	"closed_on" date,
	"close_reason" varchar(500),
	CONSTRAINT "risks_company_id_unique" UNIQUE("company_id","id"),
	CONSTRAINT "risks_valid" CHECK ("risks"."version" > 0 AND length(btrim("risks"."code")) > 0 AND length(btrim("risks"."title")) > 0
    AND "risks"."scope" IN ('empresa', 'obra', 'proceso')
    AND ("risks"."scope" = 'obra') = ("risks"."project_id" IS NOT NULL)
    AND ("risks"."scope" = 'proceso') = ("risks"."process" IS NOT NULL)
    AND "risks"."category" IN ('financiero', 'fiscal', 'legal', 'operativo', 'obra', 'proveedor', 'cliente', 'tecnologico')
    AND "risks"."status" IN ('abierto', 'cerrado')
    AND ("risks"."status" = 'cerrado') = ("risks"."closed_on" IS NOT NULL)
    AND ("risks"."status" = 'cerrado') = ("risks"."close_reason" IS NOT NULL))
);
--> statement-breakpoint
ALTER TABLE "business_dependencies" ADD CONSTRAINT "business_dependencies_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "business_dependencies" ADD CONSTRAINT "business_dependencies_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "business_dependencies" ADD CONSTRAINT "business_dependencies_contact_id_contacts_id_fk" FOREIGN KEY ("contact_id") REFERENCES "public"."contacts"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "business_dependencies" ADD CONSTRAINT "business_dependencies_owner_id_users_id_fk" FOREIGN KEY ("owner_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "control_tests" ADD CONSTRAINT "control_tests_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "control_tests" ADD CONSTRAINT "control_tests_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "control_tests" ADD CONSTRAINT "control_tests_document_id_documents_id_fk" FOREIGN KEY ("document_id") REFERENCES "public"."documents"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "control_tests" ADD CONSTRAINT "control_tests_control_fk" FOREIGN KEY ("company_id","control_id") REFERENCES "public"."internal_controls"("company_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "insurance_claims" ADD CONSTRAINT "insurance_claims_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "insurance_claims" ADD CONSTRAINT "insurance_claims_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "insurance_claims" ADD CONSTRAINT "insurance_claims_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "insurance_claims" ADD CONSTRAINT "insurance_claims_coverage_fk" FOREIGN KEY ("company_id","coverage_id") REFERENCES "public"."insurance_coverages"("company_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "insurance_coverages" ADD CONSTRAINT "insurance_coverages_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "insurance_coverages" ADD CONSTRAINT "insurance_coverages_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "insurance_coverages" ADD CONSTRAINT "insurance_coverages_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "insurance_coverages" ADD CONSTRAINT "insurance_coverages_policy_fk" FOREIGN KEY ("company_id","policy_id") REFERENCES "public"."insurance_policies"("company_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "internal_controls" ADD CONSTRAINT "internal_controls_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "internal_controls" ADD CONSTRAINT "internal_controls_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "internal_controls" ADD CONSTRAINT "internal_controls_owner_id_users_id_fk" FOREIGN KEY ("owner_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "internal_controls" ADD CONSTRAINT "internal_controls_risk_fk" FOREIGN KEY ("company_id","risk_id") REFERENCES "public"."risks"("company_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_insurance_requirements" ADD CONSTRAINT "project_insurance_requirements_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_insurance_requirements" ADD CONSTRAINT "project_insurance_requirements_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_insurance_requirements" ADD CONSTRAINT "project_insurance_requirements_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "risk_actions" ADD CONSTRAINT "risk_actions_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "risk_actions" ADD CONSTRAINT "risk_actions_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "risk_actions" ADD CONSTRAINT "risk_actions_owner_id_users_id_fk" FOREIGN KEY ("owner_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "risk_actions" ADD CONSTRAINT "risk_actions_risk_fk" FOREIGN KEY ("company_id","risk_id") REFERENCES "public"."risks"("company_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "risk_assessments" ADD CONSTRAINT "risk_assessments_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "risk_assessments" ADD CONSTRAINT "risk_assessments_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "risk_assessments" ADD CONSTRAINT "risk_assessments_risk_fk" FOREIGN KEY ("company_id","risk_id") REFERENCES "public"."risks"("company_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "risk_events" ADD CONSTRAINT "risk_events_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "risk_events" ADD CONSTRAINT "risk_events_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "risk_events" ADD CONSTRAINT "risk_events_risk_fk" FOREIGN KEY ("company_id","risk_id") REFERENCES "public"."risks"("company_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "risk_reports" ADD CONSTRAINT "risk_reports_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "risk_reports" ADD CONSTRAINT "risk_reports_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "risks" ADD CONSTRAINT "risks_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "risks" ADD CONSTRAINT "risks_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "risks" ADD CONSTRAINT "risks_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "risks" ADD CONSTRAINT "risks_owner_id_users_id_fk" FOREIGN KEY ("owner_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "business_dependencies_name_unique" ON "business_dependencies" USING btree ("company_id","kind","name") WHERE status = 'activa';--> statement-breakpoint
CREATE UNIQUE INDEX "control_tests_sequence_unique" ON "control_tests" USING btree ("company_id","control_id","sequence");--> statement-breakpoint
CREATE UNIQUE INDEX "insurance_claims_reference_unique" ON "insurance_claims" USING btree ("company_id","coverage_id","reference");--> statement-breakpoint
CREATE INDEX "insurance_coverages_policy_idx" ON "insurance_coverages" USING btree ("company_id","policy_id");--> statement-breakpoint
CREATE INDEX "insurance_coverages_project_idx" ON "insurance_coverages" USING btree ("company_id","project_id");--> statement-breakpoint
CREATE UNIQUE INDEX "internal_controls_code_unique" ON "internal_controls" USING btree ("company_id","code");--> statement-breakpoint
CREATE INDEX "internal_controls_risk_idx" ON "internal_controls" USING btree ("company_id","risk_id");--> statement-breakpoint
CREATE UNIQUE INDEX "project_insurance_requirements_kind_unique" ON "project_insurance_requirements" USING btree ("company_id","project_id","kind") WHERE status = 'vigente';--> statement-breakpoint
CREATE INDEX "risk_actions_risk_idx" ON "risk_actions" USING btree ("company_id","risk_id");--> statement-breakpoint
CREATE UNIQUE INDEX "risk_assessments_sequence_unique" ON "risk_assessments" USING btree ("company_id","risk_id","sequence");--> statement-breakpoint
CREATE INDEX "risk_events_risk_idx" ON "risk_events" USING btree ("company_id","risk_id");--> statement-breakpoint
CREATE UNIQUE INDEX "risk_reports_sequence_unique" ON "risk_reports" USING btree ("company_id","year","quarter","sequence");--> statement-breakpoint
CREATE UNIQUE INDEX "risks_code_unique" ON "risks" USING btree ("company_id","code");--> statement-breakpoint
CREATE INDEX "risks_project_idx" ON "risks" USING btree ("company_id","project_id");--> statement-breakpoint
-- Manual (Fase 72): evaluaciones, materializaciones, pruebas e informes son
-- inmutables.
CREATE FUNCTION erp_fase72_inmutable() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'El registro % de % es inmutable', OLD.id, TG_TABLE_NAME
    USING ERRCODE = 'restrict_violation', CONSTRAINT = 'riesgos_inmutable';
END;
$$;
--> statement-breakpoint
CREATE TRIGGER risk_assessments_inmutable
  BEFORE UPDATE OR DELETE ON risk_assessments
  FOR EACH ROW EXECUTE FUNCTION erp_fase72_inmutable();
--> statement-breakpoint
CREATE TRIGGER risk_events_inmutable
  BEFORE UPDATE OR DELETE ON risk_events
  FOR EACH ROW EXECUTE FUNCTION erp_fase72_inmutable();
--> statement-breakpoint
CREATE TRIGGER control_tests_inmutable
  BEFORE UPDATE OR DELETE ON control_tests
  FOR EACH ROW EXECUTE FUNCTION erp_fase72_inmutable();
--> statement-breakpoint
CREATE TRIGGER risk_reports_inmutable
  BEFORE UPDATE OR DELETE ON risk_reports
  FOR EACH ROW EXECUTE FUNCTION erp_fase72_inmutable();
--> statement-breakpoint
-- Manual (Fase 72): los demás registros no se borran, solo cambian las columnas
-- del primer argumento (versión +1) y se congelan en los estados del segundo.
CREATE FUNCTION erp_fase72_circuito() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  libres text[] := string_to_array(TG_ARGV[0], ',') || ARRAY['version', 'status', 'closed_on'];
BEGIN
  IF TG_OP = 'DELETE' OR OLD.status = ANY (string_to_array(TG_ARGV[1], ','))
     OR NEW.version <> OLD.version + 1
     -- Al estado inicial no se vuelve.
     OR (NEW.status <> OLD.status AND NEW.status IN ('abierto', 'pendiente', 'activo', 'activa', 'vigente'))
     OR to_jsonb(NEW) - libres IS DISTINCT FROM to_jsonb(OLD) - libres THEN
    RAISE EXCEPTION 'El registro % de % no admite ese cambio', OLD.id, TG_TABLE_NAME
      USING ERRCODE = 'restrict_violation', CONSTRAINT = 'riesgos_circuito';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER risks_circuito
  BEFORE UPDATE OR DELETE ON risks
  FOR EACH ROW EXECUTE FUNCTION erp_fase72_circuito('title,description,owner_id,alert_numbers,insurance_kinds,close_reason', 'cerrado');
--> statement-breakpoint
CREATE TRIGGER risk_actions_circuito
  BEFORE UPDATE OR DELETE ON risk_actions
  FOR EACH ROW EXECUTE FUNCTION erp_fase72_circuito('close_reason', 'hecha,cancelada');
--> statement-breakpoint
CREATE TRIGGER internal_controls_circuito
  BEFORE UPDATE OR DELETE ON internal_controls
  FOR EACH ROW EXECUTE FUNCTION erp_fase72_circuito('name,description,owner_id,close_reason', 'baja');
--> statement-breakpoint
CREATE TRIGGER insurance_coverages_circuito
  BEFORE UPDATE OR DELETE ON insurance_coverages
  FOR EACH ROW EXECUTE FUNCTION erp_fase72_circuito('close_reason', 'baja');
--> statement-breakpoint
CREATE TRIGGER insurance_claims_circuito
  BEFORE UPDATE OR DELETE ON insurance_claims
  FOR EACH ROW EXECUTE FUNCTION erp_fase72_circuito('last_note,indemnity_cents', 'cerrado,rechazado');
--> statement-breakpoint
CREATE TRIGGER project_insurance_requirements_circuito
  BEFORE UPDATE OR DELETE ON project_insurance_requirements
  FOR EACH ROW EXECUTE FUNCTION erp_fase72_circuito('close_reason', 'baja');
--> statement-breakpoint
CREATE TRIGGER business_dependencies_circuito
  BEFORE UPDATE OR DELETE ON business_dependencies
  FOR EACH ROW EXECUTE FUNCTION erp_fase72_circuito('plan,criticality,owner_id,review_date,close_reason', 'baja');
