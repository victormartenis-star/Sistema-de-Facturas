CREATE TABLE "credit_insurance" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"contact_id" uuid NOT NULL,
	"insurer" varchar(120) NOT NULL,
	"policy_number" varchar(40) NOT NULL,
	"covered_cents" bigint NOT NULL,
	"coverage_bp" integer NOT NULL,
	"valid_from" date NOT NULL,
	"valid_to" date NOT NULL,
	"notice_days" smallint NOT NULL,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "credit_insurance_valid" CHECK (length(btrim("credit_insurance"."insurer")) > 0 AND length(btrim("credit_insurance"."policy_number")) > 0
    AND "credit_insurance"."covered_cents" > 0 AND "credit_insurance"."coverage_bp" BETWEEN 1 AND 10000
    AND "credit_insurance"."valid_to" >= "credit_insurance"."valid_from" AND "credit_insurance"."notice_days" BETWEEN 1 AND 365)
);
--> statement-breakpoint
CREATE TABLE "customer_credit_limits" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"contact_id" uuid NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"limit_cents" bigint NOT NULL,
	"mode" varchar(8) NOT NULL,
	"review_date" date NOT NULL,
	"reason" varchar(500) NOT NULL,
	"status" varchar(12) DEFAULT 'propuesto' NOT NULL,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"reviewed_by" uuid,
	"reviewed_at" timestamp with time zone,
	"review_reason" varchar(500),
	"superseded_at" timestamp with time zone,
	CONSTRAINT "customer_credit_limits_company_id_unique" UNIQUE("company_id","id"),
	CONSTRAINT "customer_credit_limits_valid" CHECK ("customer_credit_limits"."version" > 0 AND "customer_credit_limits"."limit_cents" >= 0
    AND "customer_credit_limits"."mode" IN ('aviso', 'bloqueo')
    AND length(btrim("customer_credit_limits"."reason")) > 0
    AND "customer_credit_limits"."status" IN ('propuesto', 'aprobado', 'rechazado', 'sustituido')),
	CONSTRAINT "customer_credit_limits_review" CHECK (("customer_credit_limits"."status" = 'propuesto' AND "customer_credit_limits"."reviewed_by" IS NULL AND "customer_credit_limits"."reviewed_at" IS NULL)
    OR ("customer_credit_limits"."status" <> 'propuesto' AND "customer_credit_limits"."reviewed_by" IS NOT NULL AND "customer_credit_limits"."reviewed_at" IS NOT NULL
      AND "customer_credit_limits"."created_by" <> "customer_credit_limits"."reviewed_by"
      AND ("customer_credit_limits"."status" <> 'rechazado' OR "customer_credit_limits"."review_reason" IS NOT NULL))),
	CONSTRAINT "customer_credit_limits_sustituido" CHECK (("customer_credit_limits"."status" = 'sustituido') = ("customer_credit_limits"."superseded_at" IS NOT NULL))
);
--> statement-breakpoint
CREATE TABLE "customer_scores" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"contact_id" uuid NOT NULL,
	"score_date" date NOT NULL,
	"points" smallint NOT NULL,
	"grade" char(1) NOT NULL,
	"factors" jsonb NOT NULL,
	"run_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "customer_scores_valid" CHECK ("customer_scores"."points" BETWEEN 0 AND 100 AND "customer_scores"."grade" IN ('A', 'B', 'C', 'D', 'E'))
);
--> statement-breakpoint
CREATE TABLE "dunning_letters" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"run_id" uuid NOT NULL,
	"contact_id" uuid NOT NULL,
	"invoice_id" uuid NOT NULL,
	"milestone_id" uuid NOT NULL,
	"level" smallint NOT NULL,
	"template" varchar(16) NOT NULL,
	"due_date" date NOT NULL,
	"days_overdue" integer NOT NULL,
	"pending_cents" bigint NOT NULL,
	"interest_cents" bigint NOT NULL,
	"fee_cents" bigint NOT NULL,
	"body" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "dunning_letters_valid" CHECK ("dunning_letters"."level" BETWEEN 1 AND 3
    AND "dunning_letters"."template" IN ('recordatorio', 'reclamacion', 'requerimiento')
    AND "dunning_letters"."days_overdue" > 0 AND "dunning_letters"."pending_cents" > 0
    AND "dunning_letters"."interest_cents" >= 0 AND "dunning_letters"."fee_cents" >= 0
    AND length(btrim("dunning_letters"."body")) > 0)
);
--> statement-breakpoint
CREATE TABLE "dunning_runs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"run_date" date NOT NULL,
	"source" varchar(10) NOT NULL,
	"late_rate_bp" integer NOT NULL,
	"letters" integer NOT NULL,
	"pending_cents" bigint NOT NULL,
	"interest_cents" bigint NOT NULL,
	"doubtful_candidates" integer NOT NULL,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "dunning_runs_company_id_unique" UNIQUE("company_id","id"),
	CONSTRAINT "dunning_runs_valid" CHECK ("dunning_runs"."source" IN ('manual', 'automatico')
    AND ("dunning_runs"."source" = 'automatico') = ("dunning_runs"."created_by" IS NULL)
    AND "dunning_runs"."late_rate_bp" BETWEEN 0 AND 3000 AND "dunning_runs"."letters" >= 0
    AND "dunning_runs"."pending_cents" >= 0 AND "dunning_runs"."interest_cents" >= 0
    AND "dunning_runs"."doubtful_candidates" >= 0)
);
--> statement-breakpoint
ALTER TABLE "credit_insurance" ADD CONSTRAINT "credit_insurance_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "credit_insurance" ADD CONSTRAINT "credit_insurance_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "credit_insurance" ADD CONSTRAINT "credit_insurance_contact_fk" FOREIGN KEY ("company_id","contact_id") REFERENCES "public"."contacts"("company_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "customer_credit_limits" ADD CONSTRAINT "customer_credit_limits_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "customer_credit_limits" ADD CONSTRAINT "customer_credit_limits_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "customer_credit_limits" ADD CONSTRAINT "customer_credit_limits_reviewed_by_users_id_fk" FOREIGN KEY ("reviewed_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "customer_credit_limits" ADD CONSTRAINT "customer_credit_limits_contact_fk" FOREIGN KEY ("company_id","contact_id") REFERENCES "public"."contacts"("company_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "customer_scores" ADD CONSTRAINT "customer_scores_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "customer_scores" ADD CONSTRAINT "customer_scores_contact_fk" FOREIGN KEY ("company_id","contact_id") REFERENCES "public"."contacts"("company_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "customer_scores" ADD CONSTRAINT "customer_scores_run_fk" FOREIGN KEY ("company_id","run_id") REFERENCES "public"."dunning_runs"("company_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "dunning_letters" ADD CONSTRAINT "dunning_letters_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "dunning_letters" ADD CONSTRAINT "dunning_letters_invoice_id_invoices_id_fk" FOREIGN KEY ("invoice_id") REFERENCES "public"."invoices"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "dunning_letters" ADD CONSTRAINT "dunning_letters_milestone_id_payment_milestones_id_fk" FOREIGN KEY ("milestone_id") REFERENCES "public"."payment_milestones"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "dunning_letters" ADD CONSTRAINT "dunning_letters_run_fk" FOREIGN KEY ("company_id","run_id") REFERENCES "public"."dunning_runs"("company_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "dunning_letters" ADD CONSTRAINT "dunning_letters_contact_fk" FOREIGN KEY ("company_id","contact_id") REFERENCES "public"."contacts"("company_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "dunning_runs" ADD CONSTRAINT "dunning_runs_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "dunning_runs" ADD CONSTRAINT "dunning_runs_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "credit_insurance_policy_unique" ON "credit_insurance" USING btree ("company_id","contact_id","policy_number");--> statement-breakpoint
CREATE UNIQUE INDEX "customer_credit_limits_aprobado_unique" ON "customer_credit_limits" USING btree ("company_id","contact_id") WHERE status = 'aprobado';--> statement-breakpoint
CREATE UNIQUE INDEX "customer_credit_limits_propuesto_unique" ON "customer_credit_limits" USING btree ("company_id","contact_id") WHERE status = 'propuesto';--> statement-breakpoint
CREATE UNIQUE INDEX "customer_scores_date_unique" ON "customer_scores" USING btree ("company_id","contact_id","score_date");--> statement-breakpoint
CREATE UNIQUE INDEX "dunning_letters_level_unique" ON "dunning_letters" USING btree ("company_id","milestone_id","level");--> statement-breakpoint
CREATE INDEX "dunning_letters_contact_idx" ON "dunning_letters" USING btree ("company_id","contact_id");--> statement-breakpoint
CREATE UNIQUE INDEX "dunning_runs_date_unique" ON "dunning_runs" USING btree ("company_id","run_date");--> statement-breakpoint
-- Manual (Fase 70): un límite de riesgo no se borra; propuesto solo pasa a
-- aprobado o rechazado (versión +1) sin tocar el importe, el modo ni la
-- revisión; aprobado solo pasa a sustituido; rechazado y sustituido quedan
-- congelados.
CREATE FUNCTION erp_fase70_limite_circuito() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  libres text[] := ARRAY['status', 'reviewed_by', 'reviewed_at', 'review_reason',
    'superseded_at', 'version'];
BEGIN
  IF TG_OP = 'DELETE'
     OR NEW.version <> OLD.version + 1
     OR to_jsonb(NEW) - libres IS DISTINCT FROM to_jsonb(OLD) - libres
     OR NOT ((OLD.status = 'propuesto' AND NEW.status IN ('aprobado', 'rechazado'))
       OR (OLD.status = 'aprobado' AND NEW.status = 'sustituido'
         AND NEW.reviewed_by IS NOT DISTINCT FROM OLD.reviewed_by
         AND NEW.reviewed_at IS NOT DISTINCT FROM OLD.reviewed_at
         AND NEW.review_reason IS NOT DISTINCT FROM OLD.review_reason)) THEN
    RAISE EXCEPTION 'El límite de riesgo % no admite ese cambio', OLD.id
      USING ERRCODE = 'restrict_violation', CONSTRAINT = 'limite_riesgo_circuito';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER customer_credit_limits_circuito
  BEFORE UPDATE OR DELETE ON customer_credit_limits
  FOR EACH ROW EXECUTE FUNCTION erp_fase70_limite_circuito();
--> statement-breakpoint
-- Manual (Fase 70): ejecuciones, cartas y scorings son registros: no se
-- modifican ni se borran.
CREATE FUNCTION erp_fase70_inmutable() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'El registro % de % es inmutable', OLD.id, TG_TABLE_NAME
    USING ERRCODE = 'restrict_violation', CONSTRAINT = 'cobro_inmutable';
END;
$$;
--> statement-breakpoint
CREATE TRIGGER dunning_runs_inmutable
  BEFORE UPDATE OR DELETE ON dunning_runs
  FOR EACH ROW EXECUTE FUNCTION erp_fase70_inmutable();
--> statement-breakpoint
CREATE TRIGGER dunning_letters_inmutable
  BEFORE UPDATE OR DELETE ON dunning_letters
  FOR EACH ROW EXECUTE FUNCTION erp_fase70_inmutable();
--> statement-breakpoint
CREATE TRIGGER customer_scores_inmutable
  BEFORE UPDATE OR DELETE ON customer_scores
  FOR EACH ROW EXECUTE FUNCTION erp_fase70_inmutable();
