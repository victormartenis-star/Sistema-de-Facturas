CREATE TABLE "corporate_obligations" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"year" smallint NOT NULL,
	"kind" varchar(32) NOT NULL,
	"description" varchar(240),
	"due_date" date NOT NULL,
	"term_months" smallint,
	"term_from" varchar(12),
	"legal_basis" varchar(240) NOT NULL,
	"responsible_id" uuid,
	"status" varchar(10) DEFAULT 'pendiente' NOT NULL,
	"status_reason" varchar(500),
	"fulfilled_date" date,
	"evidence_document_id" uuid,
	"evidence_hash" char(64),
	"evidence_reference" varchar(240),
	"updated_by" uuid NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "corporate_obligations_valid" CHECK ("corporate_obligations"."version" > 0 AND "corporate_obligations"."year" BETWEEN 2000 AND 2099
    AND ("corporate_obligations"."term_months" IS NULL) = ("corporate_obligations"."term_from" IS NULL)
    AND ("corporate_obligations"."term_months" IS NULL OR "corporate_obligations"."term_months" BETWEEN 0 AND 24)
    AND ("corporate_obligations"."term_from" IS NULL OR "corporate_obligations"."term_from" IN ('cierre', 'aprobacion'))
    AND length(btrim("corporate_obligations"."legal_basis")) > 0
    AND "corporate_obligations"."status" IN ('pendiente', 'cumplida', 'no_aplica')
    AND ("corporate_obligations"."status" <> 'no_aplica' OR "corporate_obligations"."status_reason" IS NOT NULL)),
	CONSTRAINT "corporate_obligations_evidence" CHECK (CASE WHEN "corporate_obligations"."status" = 'cumplida'
      THEN "corporate_obligations"."fulfilled_date" IS NOT NULL AND "corporate_obligations"."evidence_document_id" IS NOT NULL
        AND "corporate_obligations"."evidence_hash" ~ '^[0-9a-f]{64}$' AND length(btrim("corporate_obligations"."evidence_reference")) > 0
      ELSE "corporate_obligations"."fulfilled_date" IS NULL AND "corporate_obligations"."evidence_document_id" IS NULL
        AND "corporate_obligations"."evidence_hash" IS NULL AND "corporate_obligations"."evidence_reference" IS NULL END)
);
--> statement-breakpoint
CREATE TABLE "legal_thresholds" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"year" smallint NOT NULL,
	"code" varchar(32) NOT NULL,
	"limits" jsonb NOT NULL,
	"minimum_limits" smallint NOT NULL,
	"consecutive_years" smallint NOT NULL,
	"year_lag" smallint NOT NULL,
	"comparison" varchar(12) NOT NULL,
	"applies_when" varchar(12) NOT NULL,
	"effective_date" date,
	"consequence" varchar(500) NOT NULL,
	"legal_basis" varchar(240) NOT NULL,
	"updated_by" uuid NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "legal_thresholds_valid" CHECK ("legal_thresholds"."version" > 0 AND "legal_thresholds"."year" BETWEEN 2000 AND 2099
    AND jsonb_typeof("legal_thresholds"."limits") = 'array' AND jsonb_array_length("legal_thresholds"."limits") <= 3
    AND "legal_thresholds"."minimum_limits" BETWEEN 0 AND jsonb_array_length("legal_thresholds"."limits")
    AND (jsonb_array_length("legal_thresholds"."limits") = 0) = ("legal_thresholds"."effective_date" IS NOT NULL)
    AND ("legal_thresholds"."minimum_limits" = 0) = ("legal_thresholds"."effective_date" IS NOT NULL)
    AND "legal_thresholds"."consecutive_years" BETWEEN 1 AND 5 AND "legal_thresholds"."year_lag" IN (0, 1)
    AND "legal_thresholds"."comparison" IN ('mayor', 'mayor_igual')
    AND "legal_thresholds"."applies_when" IN ('superado', 'no_superado')
    AND length(btrim("legal_thresholds"."consequence")) > 0 AND length(btrim("legal_thresholds"."legal_basis")) > 0)
);
--> statement-breakpoint
CREATE TABLE "threshold_evaluations" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"year" smallint NOT NULL,
	"figures" jsonb NOT NULL,
	"results" jsonb NOT NULL,
	"content_hash" char(64) NOT NULL,
	"reference" varchar(240) NOT NULL,
	"status" varchar(10) DEFAULT 'propuesta' NOT NULL,
	"reviewed_by" uuid,
	"reviewed_at" timestamp with time zone,
	"review_reason" varchar(500),
	CONSTRAINT "threshold_evaluations_valid" CHECK ("threshold_evaluations"."version" > 0 AND "threshold_evaluations"."year" BETWEEN 2000 AND 2099
    AND jsonb_typeof("threshold_evaluations"."figures") = 'array' AND jsonb_typeof("threshold_evaluations"."results") = 'array'
    AND "threshold_evaluations"."content_hash" ~ '^[0-9a-f]{64}$' AND length(btrim("threshold_evaluations"."reference")) > 0),
	CONSTRAINT "threshold_evaluations_review" CHECK (("threshold_evaluations"."status" = 'propuesta' AND "threshold_evaluations"."reviewed_by" IS NULL AND "threshold_evaluations"."reviewed_at" IS NULL)
    OR ("threshold_evaluations"."status" IN ('aprobada', 'rechazada', 'anulada') AND "threshold_evaluations"."reviewed_by" IS NOT NULL AND "threshold_evaluations"."reviewed_at" IS NOT NULL
      AND ("threshold_evaluations"."status" <> 'aprobada' OR "threshold_evaluations"."created_by" <> "threshold_evaluations"."reviewed_by")
      AND ("threshold_evaluations"."status" = 'aprobada' OR "threshold_evaluations"."review_reason" IS NOT NULL)))
);
--> statement-breakpoint
ALTER TABLE "corporate_obligations" ADD CONSTRAINT "corporate_obligations_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "corporate_obligations" ADD CONSTRAINT "corporate_obligations_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "corporate_obligations" ADD CONSTRAINT "corporate_obligations_responsible_id_users_id_fk" FOREIGN KEY ("responsible_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "corporate_obligations" ADD CONSTRAINT "corporate_obligations_evidence_document_id_documents_id_fk" FOREIGN KEY ("evidence_document_id") REFERENCES "public"."documents"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "corporate_obligations" ADD CONSTRAINT "corporate_obligations_updated_by_users_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "legal_thresholds" ADD CONSTRAINT "legal_thresholds_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "legal_thresholds" ADD CONSTRAINT "legal_thresholds_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "legal_thresholds" ADD CONSTRAINT "legal_thresholds_updated_by_users_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "threshold_evaluations" ADD CONSTRAINT "threshold_evaluations_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "threshold_evaluations" ADD CONSTRAINT "threshold_evaluations_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "threshold_evaluations" ADD CONSTRAINT "threshold_evaluations_reviewed_by_users_id_fk" FOREIGN KEY ("reviewed_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "corporate_obligations_company_year_kind_unique" ON "corporate_obligations" USING btree ("company_id","year","kind") WHERE kind <> 'decision_socio_unico';--> statement-breakpoint
CREATE INDEX "corporate_obligations_company_due_idx" ON "corporate_obligations" USING btree ("company_id","due_date");--> statement-breakpoint
CREATE UNIQUE INDEX "legal_thresholds_company_year_code_unique" ON "legal_thresholds" USING btree ("company_id","year","code");--> statement-breakpoint
CREATE UNIQUE INDEX "threshold_evaluations_company_year_live_unique" ON "threshold_evaluations" USING btree ("company_id","year") WHERE status IN ('propuesta', 'aprobada');