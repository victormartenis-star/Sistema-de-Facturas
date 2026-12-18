ALTER TYPE "public"."journal_entry_source" ADD VALUE 'interes_demora';--> statement-breakpoint
CREATE TABLE "contractor_classifications" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"group_code" char(1) NOT NULL,
	"subgroup" smallint NOT NULL,
	"category" smallint NOT NULL,
	"resolution_date" date NOT NULL,
	"expiry_date" date NOT NULL,
	"reference" varchar(60),
	"superseded_by" uuid,
	"superseded_at" timestamp with time zone,
	CONSTRAINT "contractor_classifications_valid" CHECK ("contractor_classifications"."version" > 0
    AND "contractor_classifications"."group_code" ~ '^[A-K]$'
    AND "contractor_classifications"."subgroup" BETWEEN 1 AND 9
    AND "contractor_classifications"."category" BETWEEN 1 AND 6
    AND "contractor_classifications"."resolution_date" <= "contractor_classifications"."expiry_date"
    AND ("contractor_classifications"."superseded_by" IS NULL) = ("contractor_classifications"."superseded_at" IS NULL))
);
--> statement-breakpoint
CREATE TABLE "late_interest_claims" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"contrato_obra_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"invoice_id" uuid NOT NULL,
	"principal_cents" bigint NOT NULL,
	"certification_date" date NOT NULL,
	"due_date" date NOT NULL,
	"payment_date" date NOT NULL,
	"rate_bps" integer NOT NULL,
	"days" integer NOT NULL,
	"amount_cents" bigint NOT NULL,
	"status" varchar(10) DEFAULT 'reclamada' NOT NULL,
	"collected_by" uuid,
	"collected_at" timestamp with time zone,
	"collection_date" date,
	"journal_entry_id" uuid,
	"cancelled_by" uuid,
	"cancelled_at" timestamp with time zone,
	"cancel_reason" varchar(500),
	"notes" text,
	CONSTRAINT "late_interest_claims_valid" CHECK ("late_interest_claims"."version" > 0
    AND "late_interest_claims"."status" IN ('reclamada', 'cobrada', 'anulada')
    AND "late_interest_claims"."principal_cents" > 0
    AND "late_interest_claims"."rate_bps" BETWEEN 1 AND 5000
    AND "late_interest_claims"."days" > 0
    AND "late_interest_claims"."amount_cents" > 0
    AND "late_interest_claims"."certification_date" <= "late_interest_claims"."due_date"
    AND "late_interest_claims"."due_date" < "late_interest_claims"."payment_date"
    AND ("late_interest_claims"."status" = 'cobrada') = ("late_interest_claims"."journal_entry_id" IS NOT NULL)
    AND ("late_interest_claims"."journal_entry_id" IS NULL) = ("late_interest_claims"."collected_by" IS NULL)
    AND ("late_interest_claims"."collected_by" IS NULL) = ("late_interest_claims"."collected_at" IS NULL)
    AND ("late_interest_claims"."collected_by" IS NULL) = ("late_interest_claims"."collection_date" IS NULL)
    AND ("late_interest_claims"."collected_by" IS NULL OR "late_interest_claims"."collected_by" <> "late_interest_claims"."created_by")
    AND ("late_interest_claims"."cancelled_by" IS NULL) = ("late_interest_claims"."cancelled_at" IS NULL)
    AND ("late_interest_claims"."cancelled_by" IS NULL) = ("late_interest_claims"."cancel_reason" IS NULL)
    AND ("late_interest_claims"."status" = 'anulada') = ("late_interest_claims"."cancelled_by" IS NOT NULL))
);
--> statement-breakpoint
CREATE TABLE "price_indices" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"code" varchar(20) NOT NULL,
	"period" char(7) NOT NULL,
	"revision" smallint NOT NULL,
	"value_micro" bigint NOT NULL,
	"definitive" boolean DEFAULT false NOT NULL,
	"source" varchar(200) NOT NULL,
	CONSTRAINT "price_indices_valid" CHECK ("price_indices"."version" > 0
    AND "price_indices"."code" ~ '^[A-Za-z0-9_-]{1,20}$'
    AND "price_indices"."period" ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'
    AND "price_indices"."revision" > 0
    AND "price_indices"."value_micro" > 0)
);
--> statement-breakpoint
CREATE TABLE "price_revision_formulas" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"contrato_obra_id" uuid NOT NULL,
	"contrato_subcontrata_id" uuid,
	"parent_formula_id" uuid,
	"transfer_bps" integer,
	"project_id" uuid NOT NULL,
	"kind" varchar(8) NOT NULL,
	"reference" varchar(120) NOT NULL,
	"terms" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"fixed_bps" integer DEFAULT 0 NOT NULL,
	"base_period" char(7) NOT NULL,
	"start_date" date NOT NULL,
	"min_months" smallint NOT NULL,
	"min_executed_bps" integer NOT NULL,
	"franchise_bps" integer DEFAULT 0 NOT NULL,
	"kt_decimals" smallint NOT NULL,
	"excluded_periods" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"status" varchar(10) DEFAULT 'borrador' NOT NULL,
	"updated_by" uuid NOT NULL,
	"activated_by" uuid,
	"activated_at" timestamp with time zone,
	"cancelled_by" uuid,
	"cancelled_at" timestamp with time zone,
	"cancel_reason" varchar(500),
	"notes" text,
	CONSTRAINT "price_revision_formulas_valid" CHECK ("price_revision_formulas"."version" > 0
    AND "price_revision_formulas"."kind" IN ('oficial', 'pactada')
    AND "price_revision_formulas"."status" IN ('borrador', 'vigente', 'anulada')
    AND jsonb_typeof("price_revision_formulas"."terms") = 'array'
    AND jsonb_typeof("price_revision_formulas"."excluded_periods") = 'array'
    AND "price_revision_formulas"."fixed_bps" BETWEEN 0 AND 10000
    AND "price_revision_formulas"."min_executed_bps" BETWEEN 0 AND 10000
    AND "price_revision_formulas"."franchise_bps" BETWEEN 0 AND 10000
    AND "price_revision_formulas"."min_months" BETWEEN 0 AND 120
    AND "price_revision_formulas"."kt_decimals" BETWEEN 2 AND 6
    AND "price_revision_formulas"."base_period" ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'
    AND ("price_revision_formulas"."contrato_subcontrata_id" IS NULL) = ("price_revision_formulas"."parent_formula_id" IS NULL)
    AND ("price_revision_formulas"."parent_formula_id" IS NULL) = ("price_revision_formulas"."transfer_bps" IS NULL)
    AND ("price_revision_formulas"."transfer_bps" IS NULL OR "price_revision_formulas"."transfer_bps" BETWEEN 1 AND 10000)
    AND ("price_revision_formulas"."activated_by" IS NULL) = ("price_revision_formulas"."activated_at" IS NULL)
    AND ("price_revision_formulas"."status" = 'borrador') = ("price_revision_formulas"."activated_by" IS NULL AND "price_revision_formulas"."cancelled_by" IS NULL)
    AND ("price_revision_formulas"."activated_by" IS NULL OR "price_revision_formulas"."activated_by" <> "price_revision_formulas"."created_by")
    AND ("price_revision_formulas"."cancelled_by" IS NULL) = ("price_revision_formulas"."cancelled_at" IS NULL)
    AND ("price_revision_formulas"."cancelled_by" IS NULL) = ("price_revision_formulas"."cancel_reason" IS NULL)
    AND ("price_revision_formulas"."status" = 'anulada') = ("price_revision_formulas"."cancelled_by" IS NOT NULL))
);
--> statement-breakpoint
CREATE TABLE "price_revisions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"formula_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"certification_id" uuid,
	"cert_subcontrata_id" uuid,
	"period" char(7) NOT NULL,
	"previous_cents" bigint NOT NULL,
	"cumulative_cents" bigint NOT NULL,
	"revisable_cents" bigint NOT NULL,
	"excluded_cents" bigint NOT NULL,
	"kt_micro" bigint NOT NULL,
	"amount_cents" bigint NOT NULL,
	"applies" boolean NOT NULL,
	"reason" varchar(20),
	"indices" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"provisional" boolean NOT NULL,
	"status" varchar(10) DEFAULT 'calculada' NOT NULL,
	"invoice_id" uuid,
	"journal_entry_id" uuid,
	"invoiced_by" uuid,
	"invoiced_at" timestamp with time zone,
	"cancelled_by" uuid,
	"cancelled_at" timestamp with time zone,
	"cancel_reason" varchar(500),
	CONSTRAINT "price_revisions_valid" CHECK ("price_revisions"."version" > 0
    AND "price_revisions"."status" IN ('calculada', 'facturada', 'anulada')
    AND "price_revisions"."period" ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'
    AND ("price_revisions"."certification_id" IS NULL) <> ("price_revisions"."cert_subcontrata_id" IS NULL)
    AND "price_revisions"."revisable_cents" >= 0 AND "price_revisions"."excluded_cents" >= 0
    AND "price_revisions"."kt_micro" > 0
    AND "price_revisions"."applies" = ("price_revisions"."reason" IS NULL)
    AND ("price_revisions"."applies" OR ("price_revisions"."amount_cents" = 0 AND "price_revisions"."revisable_cents" = 0))
    AND jsonb_typeof("price_revisions"."indices") = 'array'
    AND ("price_revisions"."status" = 'facturada') = ("price_revisions"."invoice_id" IS NOT NULL)
    AND ("price_revisions"."invoice_id" IS NULL) = ("price_revisions"."journal_entry_id" IS NULL)
    AND ("price_revisions"."invoice_id" IS NULL) = ("price_revisions"."invoiced_by" IS NULL)
    AND ("price_revisions"."invoiced_by" IS NULL) = ("price_revisions"."invoiced_at" IS NULL)
    AND ("price_revisions"."invoiced_by" IS NULL OR "price_revisions"."invoiced_by" <> "price_revisions"."created_by")
    AND ("price_revisions"."invoice_id" IS NULL OR "price_revisions"."certification_id" IS NOT NULL)
    AND ("price_revisions"."cancelled_by" IS NULL) = ("price_revisions"."cancelled_at" IS NULL)
    AND ("price_revisions"."cancelled_by" IS NULL) = ("price_revisions"."cancel_reason" IS NULL)
    AND ("price_revisions"."status" = 'anulada') = ("price_revisions"."cancelled_by" IS NOT NULL))
);
--> statement-breakpoint
ALTER TABLE "contractor_classifications" ADD CONSTRAINT "contractor_classifications_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contractor_classifications" ADD CONSTRAINT "contractor_classifications_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "late_interest_claims" ADD CONSTRAINT "late_interest_claims_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "late_interest_claims" ADD CONSTRAINT "late_interest_claims_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "late_interest_claims" ADD CONSTRAINT "late_interest_claims_contrato_obra_id_contratos_obra_id_fk" FOREIGN KEY ("contrato_obra_id") REFERENCES "public"."contratos_obra"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "late_interest_claims" ADD CONSTRAINT "late_interest_claims_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "late_interest_claims" ADD CONSTRAINT "late_interest_claims_invoice_id_invoices_id_fk" FOREIGN KEY ("invoice_id") REFERENCES "public"."invoices"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "late_interest_claims" ADD CONSTRAINT "late_interest_claims_collected_by_users_id_fk" FOREIGN KEY ("collected_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "late_interest_claims" ADD CONSTRAINT "late_interest_claims_journal_entry_id_journal_entries_id_fk" FOREIGN KEY ("journal_entry_id") REFERENCES "public"."journal_entries"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "late_interest_claims" ADD CONSTRAINT "late_interest_claims_cancelled_by_users_id_fk" FOREIGN KEY ("cancelled_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "price_indices" ADD CONSTRAINT "price_indices_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "price_indices" ADD CONSTRAINT "price_indices_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "price_revision_formulas" ADD CONSTRAINT "price_revision_formulas_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "price_revision_formulas" ADD CONSTRAINT "price_revision_formulas_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "price_revision_formulas" ADD CONSTRAINT "price_revision_formulas_contrato_obra_id_contratos_obra_id_fk" FOREIGN KEY ("contrato_obra_id") REFERENCES "public"."contratos_obra"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "price_revision_formulas" ADD CONSTRAINT "price_revision_formulas_contrato_subcontrata_id_contratos_subcontrata_id_fk" FOREIGN KEY ("contrato_subcontrata_id") REFERENCES "public"."contratos_subcontrata"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "price_revision_formulas" ADD CONSTRAINT "price_revision_formulas_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "price_revision_formulas" ADD CONSTRAINT "price_revision_formulas_updated_by_users_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "price_revision_formulas" ADD CONSTRAINT "price_revision_formulas_activated_by_users_id_fk" FOREIGN KEY ("activated_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "price_revision_formulas" ADD CONSTRAINT "price_revision_formulas_cancelled_by_users_id_fk" FOREIGN KEY ("cancelled_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "price_revisions" ADD CONSTRAINT "price_revisions_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "price_revisions" ADD CONSTRAINT "price_revisions_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "price_revisions" ADD CONSTRAINT "price_revisions_formula_id_price_revision_formulas_id_fk" FOREIGN KEY ("formula_id") REFERENCES "public"."price_revision_formulas"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "price_revisions" ADD CONSTRAINT "price_revisions_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "price_revisions" ADD CONSTRAINT "price_revisions_certification_id_certifications_id_fk" FOREIGN KEY ("certification_id") REFERENCES "public"."certifications"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "price_revisions" ADD CONSTRAINT "price_revisions_cert_subcontrata_id_certificaciones_subcontrata_id_fk" FOREIGN KEY ("cert_subcontrata_id") REFERENCES "public"."certificaciones_subcontrata"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "price_revisions" ADD CONSTRAINT "price_revisions_invoice_id_invoices_id_fk" FOREIGN KEY ("invoice_id") REFERENCES "public"."invoices"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "price_revisions" ADD CONSTRAINT "price_revisions_journal_entry_id_journal_entries_id_fk" FOREIGN KEY ("journal_entry_id") REFERENCES "public"."journal_entries"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "price_revisions" ADD CONSTRAINT "price_revisions_invoiced_by_users_id_fk" FOREIGN KEY ("invoiced_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "price_revisions" ADD CONSTRAINT "price_revisions_cancelled_by_users_id_fk" FOREIGN KEY ("cancelled_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "contractor_classifications_current_unique" ON "contractor_classifications" USING btree ("company_id","group_code","subgroup") WHERE superseded_at IS NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "late_interest_claims_invoice_unique" ON "late_interest_claims" USING btree ("company_id","invoice_id") WHERE status <> 'anulada';--> statement-breakpoint
CREATE INDEX "late_interest_claims_contrato_idx" ON "late_interest_claims" USING btree ("company_id","contrato_obra_id");--> statement-breakpoint
CREATE UNIQUE INDEX "price_indices_revision_unique" ON "price_indices" USING btree ("company_id","code","period","revision");--> statement-breakpoint
CREATE UNIQUE INDEX "price_revision_formulas_contrato_unique" ON "price_revision_formulas" USING btree ("company_id","contrato_obra_id") WHERE status <> 'anulada' AND contrato_subcontrata_id IS NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "price_revision_formulas_subcontrata_unique" ON "price_revision_formulas" USING btree ("company_id","contrato_subcontrata_id") WHERE status <> 'anulada' AND contrato_subcontrata_id IS NOT NULL;--> statement-breakpoint
CREATE INDEX "price_revision_formulas_project_idx" ON "price_revision_formulas" USING btree ("company_id","project_id");--> statement-breakpoint
CREATE UNIQUE INDEX "price_revisions_certification_unique" ON "price_revisions" USING btree ("company_id","certification_id") WHERE status <> 'anulada' AND certification_id IS NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "price_revisions_cert_subcontrata_unique" ON "price_revisions" USING btree ("company_id","cert_subcontrata_id") WHERE status <> 'anulada' AND cert_subcontrata_id IS NOT NULL;--> statement-breakpoint
CREATE INDEX "price_revisions_formula_idx" ON "price_revisions" USING btree ("company_id","formula_id","period");--> statement-breakpoint
-- A mano (drizzle-kit no genera funciones ni triggers).
-- Nada de la Fase 67 se borra. Un índice no se corrige: se añade otra
-- revisión. Lo activado, facturado, cobrado o sustituido no cambia; en lo
-- demás, cada trigger dice qué columnas pueden cambiar.
ALTER TABLE "price_revision_formulas" ADD CONSTRAINT "price_revision_formulas_parent_fk" FOREIGN KEY ("parent_formula_id") REFERENCES "public"."price_revision_formulas"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contractor_classifications" ADD CONSTRAINT "contractor_classifications_superseded_fk" FOREIGN KEY ("superseded_by") REFERENCES "public"."contractor_classifications"("id") ON DELETE no action ON UPDATE no action DEFERRABLE INITIALLY DEFERRED;--> statement-breakpoint
CREATE FUNCTION erp_fase67_inmutable() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  -- Sin argumentos, TG_ARGV es NULL: se toma como lista vacía.
  IF TG_OP = 'DELETE' OR to_jsonb(NEW) - coalesce(TG_ARGV, '{}') IS DISTINCT FROM to_jsonb(OLD) - coalesce(TG_ARGV, '{}') THEN
    RAISE EXCEPTION 'El registro % de % no admite ese cambio', OLD.id, TG_TABLE_NAME
      USING ERRCODE = 'restrict_violation', CONSTRAINT = 'contratacion_publica_inmutable';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER price_indices_inmutable
  BEFORE UPDATE OR DELETE ON price_indices
  FOR EACH ROW EXECUTE FUNCTION erp_fase67_inmutable();
--> statement-breakpoint
CREATE TRIGGER price_revision_formulas_sin_borrar
  BEFORE DELETE ON price_revision_formulas
  FOR EACH ROW EXECUTE FUNCTION erp_fase67_inmutable();
--> statement-breakpoint
CREATE TRIGGER price_revision_formulas_vigente
  BEFORE UPDATE ON price_revision_formulas
  FOR EACH ROW WHEN (OLD.status = 'vigente') EXECUTE FUNCTION erp_fase67_inmutable('status', 'cancelled_by', 'cancelled_at', 'cancel_reason', 'version', 'updated_at');
--> statement-breakpoint
CREATE TRIGGER price_revision_formulas_anulada
  BEFORE UPDATE ON price_revision_formulas
  FOR EACH ROW WHEN (OLD.status = 'anulada') EXECUTE FUNCTION erp_fase67_inmutable();
--> statement-breakpoint
CREATE TRIGGER price_revisions_sin_borrar
  BEFORE DELETE ON price_revisions
  FOR EACH ROW EXECUTE FUNCTION erp_fase67_inmutable();
--> statement-breakpoint
CREATE TRIGGER price_revisions_calculada
  BEFORE UPDATE ON price_revisions
  FOR EACH ROW WHEN (OLD.status = 'calculada') EXECUTE FUNCTION erp_fase67_inmutable('status', 'invoice_id', 'journal_entry_id', 'invoiced_by', 'invoiced_at', 'cancelled_by', 'cancelled_at', 'cancel_reason', 'version', 'updated_at');
--> statement-breakpoint
CREATE TRIGGER price_revisions_cerrada
  BEFORE UPDATE ON price_revisions
  FOR EACH ROW WHEN (OLD.status <> 'calculada') EXECUTE FUNCTION erp_fase67_inmutable();
--> statement-breakpoint
CREATE TRIGGER contractor_classifications_sin_borrar
  BEFORE DELETE ON contractor_classifications
  FOR EACH ROW EXECUTE FUNCTION erp_fase67_inmutable();
--> statement-breakpoint
CREATE TRIGGER contractor_classifications_vigente
  BEFORE UPDATE ON contractor_classifications
  FOR EACH ROW WHEN (OLD.superseded_at IS NULL) EXECUTE FUNCTION erp_fase67_inmutable('superseded_by', 'superseded_at', 'version', 'updated_at');
--> statement-breakpoint
CREATE TRIGGER contractor_classifications_sustituida
  BEFORE UPDATE ON contractor_classifications
  FOR EACH ROW WHEN (OLD.superseded_at IS NOT NULL) EXECUTE FUNCTION erp_fase67_inmutable();
--> statement-breakpoint
CREATE TRIGGER late_interest_claims_sin_borrar
  BEFORE DELETE ON late_interest_claims
  FOR EACH ROW EXECUTE FUNCTION erp_fase67_inmutable();
--> statement-breakpoint
CREATE TRIGGER late_interest_claims_reclamada
  BEFORE UPDATE ON late_interest_claims
  FOR EACH ROW WHEN (OLD.status = 'reclamada') EXECUTE FUNCTION erp_fase67_inmutable('status', 'collected_by', 'collected_at', 'collection_date', 'journal_entry_id', 'cancelled_by', 'cancelled_at', 'cancel_reason', 'version', 'updated_at');
--> statement-breakpoint
CREATE TRIGGER late_interest_claims_cerrada
  BEFORE UPDATE ON late_interest_claims
  FOR EACH ROW WHEN (OLD.status <> 'reclamada') EXECUTE FUNCTION erp_fase67_inmutable();
