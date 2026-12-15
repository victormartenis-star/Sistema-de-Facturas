ALTER TYPE "public"."journal_entry_source" ADD VALUE 'impuesto_devengado';--> statement-breakpoint
CREATE TABLE "accrual_parameters" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"year" smallint NOT NULL,
	"corporate_tax_bps" integer NOT NULL,
	"extra_pay_annual_cents" bigint NOT NULL,
	"legal_basis" varchar(240) NOT NULL,
	"updated_by" uuid NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "accrual_parameters_valid" CHECK ("accrual_parameters"."version" > 0 AND "accrual_parameters"."year" BETWEEN 2000 AND 2100
    AND "accrual_parameters"."corporate_tax_bps" BETWEEN 0 AND 10000 AND "accrual_parameters"."extra_pay_annual_cents" >= 0
    AND length(btrim("accrual_parameters"."legal_basis")) > 0)
);
--> statement-breakpoint
CREATE TABLE "ebitda_adjustments" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"entry_id" uuid NOT NULL,
	"entry_line_id" uuid NOT NULL,
	"amount_cents" bigint NOT NULL,
	"reason" varchar(500) NOT NULL,
	"reference" varchar(240) NOT NULL,
	"status" varchar(12) DEFAULT 'propuesta' NOT NULL,
	"reviewed_by" uuid,
	"reviewed_at" timestamp with time zone,
	"review_reason" varchar(500),
	CONSTRAINT "ebitda_adjustments_valid" CHECK ("ebitda_adjustments"."version" > 0 AND "ebitda_adjustments"."amount_cents" > 0
    AND length(btrim("ebitda_adjustments"."reason")) > 0 AND length(btrim("ebitda_adjustments"."reference")) > 0),
	CONSTRAINT "ebitda_adjustments_review" CHECK (("ebitda_adjustments"."status" = 'propuesta' AND "ebitda_adjustments"."reviewed_by" IS NULL AND "ebitda_adjustments"."reviewed_at" IS NULL)
    OR ("ebitda_adjustments"."status" IN ('aprobada', 'rechazada', 'revertida') AND "ebitda_adjustments"."reviewed_by" IS NOT NULL AND "ebitda_adjustments"."reviewed_at" IS NOT NULL
      AND ("ebitda_adjustments"."status" <> 'aprobada' OR "ebitda_adjustments"."created_by" <> "ebitda_adjustments"."reviewed_by")
      AND ("ebitda_adjustments"."status" = 'aprobada' OR "ebitda_adjustments"."review_reason" IS NOT NULL)))
);
--> statement-breakpoint
CREATE TABLE "insurance_policies" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"contact_id" uuid NOT NULL,
	"invoice_id" uuid NOT NULL,
	"policy_number" varchar(60) NOT NULL,
	"description" varchar(240) NOT NULL,
	"expense_account" varchar(12) NOT NULL,
	"project_id" uuid,
	"cost_center_id" uuid,
	"premium_cents" bigint NOT NULL,
	"start_date" date NOT NULL,
	"end_date" date NOT NULL,
	"status" varchar(12) DEFAULT 'activa' NOT NULL,
	"reviewed_by" uuid,
	"reviewed_at" timestamp with time zone,
	"review_reason" varchar(500),
	CONSTRAINT "insurance_policies_company_id_unique" UNIQUE("company_id","id"),
	CONSTRAINT "insurance_policies_valid" CHECK ("insurance_policies"."version" > 0 AND "insurance_policies"."premium_cents" > 0 AND "insurance_policies"."end_date" >= "insurance_policies"."start_date"
    AND "insurance_policies"."expense_account" ~ '^6[0-9]{3,11}$'
    AND ("insurance_policies"."project_id" IS NULL OR "insurance_policies"."cost_center_id" IS NULL)),
	CONSTRAINT "insurance_policies_review" CHECK (("insurance_policies"."status" = 'activa' AND "insurance_policies"."reviewed_by" IS NULL)
    OR ("insurance_policies"."status" = 'anulada' AND "insurance_policies"."reviewed_by" IS NOT NULL AND "insurance_policies"."reviewed_at" IS NOT NULL AND "insurance_policies"."review_reason" IS NOT NULL))
);
--> statement-breakpoint
CREATE TABLE "monthly_accrual_lines" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"accrual_id" uuid NOT NULL,
	"position" smallint NOT NULL,
	"concept" varchar(12) NOT NULL,
	"policy_id" uuid,
	"description" varchar(240) NOT NULL,
	"debit_account" varchar(12) NOT NULL,
	"credit_account" varchar(12) NOT NULL,
	"project_id" uuid,
	"cost_center_id" uuid,
	"amount_cents" bigint NOT NULL,
	"journal_entry_id" uuid,
	"reversal_entry_id" uuid,
	CONSTRAINT "monthly_accrual_lines_valid" CHECK ("monthly_accrual_lines"."amount_cents" <> 0 AND "monthly_accrual_lines"."position" > 0
    AND "monthly_accrual_lines"."concept" IN ('seguros', 'pagas_extra', 'impuesto')
    AND ("monthly_accrual_lines"."concept" = 'seguros') = ("monthly_accrual_lines"."policy_id" IS NOT NULL)
    AND ("monthly_accrual_lines"."reversal_entry_id" IS NULL OR ("monthly_accrual_lines"."concept" = 'seguros' AND "monthly_accrual_lines"."journal_entry_id" IS NOT NULL)))
);
--> statement-breakpoint
CREATE TABLE "monthly_accruals" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"year" smallint NOT NULL,
	"month" smallint NOT NULL,
	"status" varchar(12) DEFAULT 'borrador' NOT NULL,
	"reviewed_by" uuid,
	"reviewed_at" timestamp with time zone,
	"review_reason" varchar(500),
	CONSTRAINT "monthly_accruals_company_id_unique" UNIQUE("company_id","id"),
	CONSTRAINT "monthly_accruals_valid" CHECK ("monthly_accruals"."version" > 0 AND "monthly_accruals"."year" BETWEEN 2000 AND 2100 AND "monthly_accruals"."month" BETWEEN 1 AND 12),
	CONSTRAINT "monthly_accruals_review" CHECK (("monthly_accruals"."status" = 'borrador' AND "monthly_accruals"."reviewed_by" IS NULL AND "monthly_accruals"."reviewed_at" IS NULL)
    OR ("monthly_accruals"."status" IN ('aprobada', 'anulada') AND "monthly_accruals"."reviewed_by" IS NOT NULL AND "monthly_accruals"."reviewed_at" IS NOT NULL
      AND ("monthly_accruals"."status" <> 'aprobada' OR "monthly_accruals"."created_by" <> "monthly_accruals"."reviewed_by")
      AND ("monthly_accruals"."status" = 'aprobada' OR "monthly_accruals"."review_reason" IS NOT NULL)))
);
--> statement-breakpoint
ALTER TABLE "accrual_parameters" ADD CONSTRAINT "accrual_parameters_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "accrual_parameters" ADD CONSTRAINT "accrual_parameters_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "accrual_parameters" ADD CONSTRAINT "accrual_parameters_updated_by_users_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ebitda_adjustments" ADD CONSTRAINT "ebitda_adjustments_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ebitda_adjustments" ADD CONSTRAINT "ebitda_adjustments_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ebitda_adjustments" ADD CONSTRAINT "ebitda_adjustments_entry_line_id_journal_entry_lines_id_fk" FOREIGN KEY ("entry_line_id") REFERENCES "public"."journal_entry_lines"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ebitda_adjustments" ADD CONSTRAINT "ebitda_adjustments_reviewed_by_users_id_fk" FOREIGN KEY ("reviewed_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ebitda_adjustments" ADD CONSTRAINT "ebitda_adjustments_entry_fk" FOREIGN KEY ("company_id","entry_id") REFERENCES "public"."journal_entries"("company_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "insurance_policies" ADD CONSTRAINT "insurance_policies_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "insurance_policies" ADD CONSTRAINT "insurance_policies_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "insurance_policies" ADD CONSTRAINT "insurance_policies_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "insurance_policies" ADD CONSTRAINT "insurance_policies_cost_center_id_cost_centers_id_fk" FOREIGN KEY ("cost_center_id") REFERENCES "public"."cost_centers"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "insurance_policies" ADD CONSTRAINT "insurance_policies_reviewed_by_users_id_fk" FOREIGN KEY ("reviewed_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "insurance_policies" ADD CONSTRAINT "insurance_policies_invoice_fk" FOREIGN KEY ("company_id","contact_id","invoice_id") REFERENCES "public"."invoices"("company_id","contact_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "monthly_accrual_lines" ADD CONSTRAINT "monthly_accrual_lines_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "monthly_accrual_lines" ADD CONSTRAINT "monthly_accrual_lines_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "monthly_accrual_lines" ADD CONSTRAINT "monthly_accrual_lines_cost_center_id_cost_centers_id_fk" FOREIGN KEY ("cost_center_id") REFERENCES "public"."cost_centers"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "monthly_accrual_lines" ADD CONSTRAINT "monthly_accrual_lines_accrual_fk" FOREIGN KEY ("company_id","accrual_id") REFERENCES "public"."monthly_accruals"("company_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "monthly_accrual_lines" ADD CONSTRAINT "monthly_accrual_lines_policy_fk" FOREIGN KEY ("company_id","policy_id") REFERENCES "public"."insurance_policies"("company_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "monthly_accrual_lines" ADD CONSTRAINT "monthly_accrual_lines_entry_fk" FOREIGN KEY ("company_id","journal_entry_id") REFERENCES "public"."journal_entries"("company_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "monthly_accrual_lines" ADD CONSTRAINT "monthly_accrual_lines_reversal_fk" FOREIGN KEY ("company_id","reversal_entry_id") REFERENCES "public"."journal_entries"("company_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "monthly_accruals" ADD CONSTRAINT "monthly_accruals_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "monthly_accruals" ADD CONSTRAINT "monthly_accruals_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "monthly_accruals" ADD CONSTRAINT "monthly_accruals_reviewed_by_users_id_fk" FOREIGN KEY ("reviewed_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "accrual_parameters_company_year_unique" ON "accrual_parameters" USING btree ("company_id","year");--> statement-breakpoint
CREATE UNIQUE INDEX "ebitda_adjustments_line_unique" ON "ebitda_adjustments" USING btree ("company_id","entry_line_id") WHERE "ebitda_adjustments"."status" IN ('propuesta', 'aprobada');--> statement-breakpoint
CREATE INDEX "ebitda_adjustments_company_entry_idx" ON "ebitda_adjustments" USING btree ("company_id","entry_id");--> statement-breakpoint
CREATE UNIQUE INDEX "insurance_policies_number_unique" ON "insurance_policies" USING btree ("company_id","policy_number","start_date") WHERE "insurance_policies"."status" = 'activa';--> statement-breakpoint
CREATE INDEX "insurance_policies_company_invoice_idx" ON "insurance_policies" USING btree ("company_id","invoice_id");--> statement-breakpoint
CREATE UNIQUE INDEX "monthly_accrual_lines_position_unique" ON "monthly_accrual_lines" USING btree ("accrual_id","position");--> statement-breakpoint
CREATE INDEX "monthly_accrual_lines_company_policy_idx" ON "monthly_accrual_lines" USING btree ("company_id","policy_id");--> statement-breakpoint
CREATE UNIQUE INDEX "monthly_accruals_draft_unique" ON "monthly_accruals" USING btree ("company_id","year","month") WHERE "monthly_accruals"."status" = 'borrador';--> statement-breakpoint
CREATE INDEX "monthly_accruals_company_period_idx" ON "monthly_accruals" USING btree ("company_id","year","month");--> statement-breakpoint
-- Marca inicial de no recurrentes. Una cuenta ya editada conserva su criterio.
UPDATE "ledger_accounts" SET "recurrente" = false, "updated_at" = now()
WHERE "version" = 1 AND "recurrente" AND "code" ~ '^(671|678|740|746|771|778)';
