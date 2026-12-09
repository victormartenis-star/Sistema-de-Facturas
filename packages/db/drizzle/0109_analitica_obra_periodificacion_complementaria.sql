CREATE TABLE "budget_chapter_snapshots" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"snapshot_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"chapter" varchar(20),
	"current_cents" bigint NOT NULL,
	"committed_cents" bigint NOT NULL,
	"actual_cents" bigint NOT NULL,
	"accrued_cents" bigint NOT NULL,
	"total_cents" bigint NOT NULL,
	"available_cents" bigint NOT NULL,
	"deviation_cents" bigint NOT NULL,
	"deviation_bps" bigint,
	"consumption_bps" bigint,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "budget_chapter_snapshots_aritmetica" CHECK ("budget_chapter_snapshots"."total_cents" = "budget_chapter_snapshots"."committed_cents" + "budget_chapter_snapshots"."actual_cents" + "budget_chapter_snapshots"."accrued_cents"
        AND "budget_chapter_snapshots"."available_cents" = "budget_chapter_snapshots"."current_cents" - "budget_chapter_snapshots"."total_cents"
        AND "budget_chapter_snapshots"."deviation_cents" = "budget_chapter_snapshots"."total_cents" - "budget_chapter_snapshots"."current_cents"
        AND ("budget_chapter_snapshots"."chapter" IS NOT NULL OR "budget_chapter_snapshots"."current_cents" = 0))
);
--> statement-breakpoint
CREATE TABLE "complementary_accrual_lines" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"accrual_id" uuid NOT NULL,
	"position" integer NOT NULL,
	"kind" varchar(10) NOT NULL,
	"project_id" uuid NOT NULL,
	"chapter" varchar(20),
	"subcontract_cert_id" uuid,
	"supplier_id" uuid,
	"description" varchar(240) NOT NULL,
	"executed_cents" bigint,
	"certified_cents" bigint,
	"amount_cents" bigint NOT NULL,
	"account" varchar(10) NOT NULL,
	CONSTRAINT "complementary_accrual_lines_tipo" CHECK ("complementary_accrual_lines"."position" > 0 AND "complementary_accrual_lines"."amount_cents" > 0
        AND (("complementary_accrual_lines"."kind" = 'produccion' AND "complementary_accrual_lines"."account" = '7050'
              AND "complementary_accrual_lines"."subcontract_cert_id" IS NULL AND "complementary_accrual_lines"."supplier_id" IS NULL
              AND "complementary_accrual_lines"."executed_cents" IS NOT NULL AND "complementary_accrual_lines"."certified_cents" IS NOT NULL
              AND "complementary_accrual_lines"."certified_cents" >= 0
              AND "complementary_accrual_lines"."executed_cents" - "complementary_accrual_lines"."certified_cents" = "complementary_accrual_lines"."amount_cents")
          OR ("complementary_accrual_lines"."kind" = 'servicio' AND "complementary_accrual_lines"."account" = '6070'
              AND "complementary_accrual_lines"."subcontract_cert_id" IS NOT NULL AND "complementary_accrual_lines"."chapter" IS NULL
              AND "complementary_accrual_lines"."executed_cents" IS NULL AND "complementary_accrual_lines"."certified_cents" IS NULL)))
);
--> statement-breakpoint
CREATE TABLE "complementary_accruals" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"year" smallint NOT NULL,
	"month" smallint NOT NULL,
	"status" varchar(10) DEFAULT 'borrador' NOT NULL,
	"cut_off_date" date NOT NULL,
	"reversal_date" date NOT NULL,
	"production_cents" bigint NOT NULL,
	"services_cents" bigint NOT NULL,
	"total_cents" bigint NOT NULL,
	"lines_count" integer NOT NULL,
	"journal_entry_id" uuid,
	"reversal_entry_id" uuid,
	"prepared_by" uuid NOT NULL,
	"approved_by" uuid,
	"approved_at" timestamp with time zone,
	"cancelled_by" uuid,
	"cancelled_at" timestamp with time zone,
	"cancel_reason" varchar(500),
	"version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "complementary_accruals_estado" CHECK ("complementary_accruals"."month" BETWEEN 1 AND 12 AND "complementary_accruals"."year" BETWEEN 2000 AND 2100
        AND "complementary_accruals"."status" IN ('borrador', 'aprobada', 'anulada')
        AND "complementary_accruals"."production_cents" >= 0 AND "complementary_accruals"."services_cents" >= 0
        AND "complementary_accruals"."total_cents" = "complementary_accruals"."production_cents" + "complementary_accruals"."services_cents"
        AND "complementary_accruals"."total_cents" > 0 AND "complementary_accruals"."lines_count" > 0 AND "complementary_accruals"."version" > 0
        AND "complementary_accruals"."reversal_date" > "complementary_accruals"."cut_off_date"
        AND ("complementary_accruals"."status" = 'aprobada') = ("complementary_accruals"."approved_at" IS NOT NULL AND "complementary_accruals"."approved_by" IS NOT NULL
          AND "complementary_accruals"."journal_entry_id" IS NOT NULL AND "complementary_accruals"."reversal_entry_id" IS NOT NULL)
        AND ("complementary_accruals"."status" = 'anulada') = ("complementary_accruals"."cancelled_at" IS NOT NULL AND "complementary_accruals"."cancel_reason" IS NOT NULL))
);
--> statement-breakpoint
CREATE TABLE "copa_executive_closes" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"year" smallint NOT NULL,
	"month" smallint NOT NULL,
	"cut_off_date" date NOT NULL,
	"current_budget_cents" bigint NOT NULL,
	"certified_cents" bigint NOT NULL,
	"uncertified_production_cents" bigint NOT NULL,
	"revenue_cents" bigint NOT NULL,
	"actual_cost_cents" bigint NOT NULL,
	"accrued_cost_cents" bigint NOT NULL,
	"cost_cents" bigint NOT NULL,
	"margin_cents" bigint NOT NULL,
	"margin_bps" bigint,
	"collected_cents" bigint NOT NULL,
	"paid_cents" bigint NOT NULL,
	"cash_margin_cents" bigint NOT NULL,
	"deviation_cents" bigint NOT NULL,
	"deviation_bps" bigint,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "copa_executive_closes_aritmetica" CHECK ("copa_executive_closes"."month" BETWEEN 1 AND 12 AND "copa_executive_closes"."year" BETWEEN 2000 AND 2100
        AND "copa_executive_closes"."uncertified_production_cents" >= 0 AND "copa_executive_closes"."accrued_cost_cents" >= 0
        AND "copa_executive_closes"."revenue_cents" = "copa_executive_closes"."certified_cents" + "copa_executive_closes"."uncertified_production_cents"
        AND "copa_executive_closes"."cost_cents" = "copa_executive_closes"."actual_cost_cents" + "copa_executive_closes"."accrued_cost_cents"
        AND "copa_executive_closes"."margin_cents" = "copa_executive_closes"."revenue_cents" - "copa_executive_closes"."cost_cents"
        AND "copa_executive_closes"."cash_margin_cents" = "copa_executive_closes"."collected_cents" - "copa_executive_closes"."paid_cents"
        AND "copa_executive_closes"."deviation_cents" = "copa_executive_closes"."cost_cents" - "copa_executive_closes"."current_budget_cents")
);
--> statement-breakpoint
ALTER TABLE "budget_chapter_snapshots" ADD CONSTRAINT "budget_chapter_snapshots_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "budget_chapter_snapshots" ADD CONSTRAINT "budget_chapter_snapshots_snapshot_id_budget_control_snapshots_id_fk" FOREIGN KEY ("snapshot_id") REFERENCES "public"."budget_control_snapshots"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "budget_chapter_snapshots" ADD CONSTRAINT "budget_chapter_snapshots_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "complementary_accrual_lines" ADD CONSTRAINT "complementary_accrual_lines_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "complementary_accrual_lines" ADD CONSTRAINT "complementary_accrual_lines_accrual_id_complementary_accruals_id_fk" FOREIGN KEY ("accrual_id") REFERENCES "public"."complementary_accruals"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "complementary_accrual_lines" ADD CONSTRAINT "complementary_accrual_lines_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "complementary_accrual_lines" ADD CONSTRAINT "complementary_accrual_lines_subcontract_cert_id_certificaciones_subcontrata_id_fk" FOREIGN KEY ("subcontract_cert_id") REFERENCES "public"."certificaciones_subcontrata"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "complementary_accrual_lines" ADD CONSTRAINT "complementary_accrual_lines_supplier_id_proveedores_id_fk" FOREIGN KEY ("supplier_id") REFERENCES "public"."proveedores"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "complementary_accruals" ADD CONSTRAINT "complementary_accruals_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "complementary_accruals" ADD CONSTRAINT "complementary_accruals_journal_entry_id_journal_entries_id_fk" FOREIGN KEY ("journal_entry_id") REFERENCES "public"."journal_entries"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "complementary_accruals" ADD CONSTRAINT "complementary_accruals_reversal_entry_id_journal_entries_id_fk" FOREIGN KEY ("reversal_entry_id") REFERENCES "public"."journal_entries"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "complementary_accruals" ADD CONSTRAINT "complementary_accruals_prepared_by_users_id_fk" FOREIGN KEY ("prepared_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "complementary_accruals" ADD CONSTRAINT "complementary_accruals_approved_by_users_id_fk" FOREIGN KEY ("approved_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "complementary_accruals" ADD CONSTRAINT "complementary_accruals_cancelled_by_users_id_fk" FOREIGN KEY ("cancelled_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "copa_executive_closes" ADD CONSTRAINT "copa_executive_closes_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "copa_executive_closes" ADD CONSTRAINT "copa_executive_closes_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "copa_executive_closes" ADD CONSTRAINT "copa_executive_closes_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "budget_chapter_snapshots_unique" ON "budget_chapter_snapshots" USING btree ("snapshot_id","chapter") WHERE "budget_chapter_snapshots"."chapter" IS NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "budget_chapter_snapshots_sin_capitulo_unique" ON "budget_chapter_snapshots" USING btree ("snapshot_id") WHERE "budget_chapter_snapshots"."chapter" IS NULL;--> statement-breakpoint
CREATE INDEX "budget_chapter_snapshots_company_obra_idx" ON "budget_chapter_snapshots" USING btree ("company_id","project_id");--> statement-breakpoint
CREATE UNIQUE INDEX "complementary_accrual_lines_pos_unique" ON "complementary_accrual_lines" USING btree ("accrual_id","position");--> statement-breakpoint
CREATE UNIQUE INDEX "complementary_accrual_lines_cert_unique" ON "complementary_accrual_lines" USING btree ("accrual_id","subcontract_cert_id") WHERE "complementary_accrual_lines"."subcontract_cert_id" IS NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "complementary_accrual_lines_obra_unique" ON "complementary_accrual_lines" USING btree ("accrual_id","project_id") WHERE "complementary_accrual_lines"."kind" = 'produccion';--> statement-breakpoint
CREATE INDEX "complementary_accrual_lines_company_obra_idx" ON "complementary_accrual_lines" USING btree ("company_id","project_id");--> statement-breakpoint
CREATE UNIQUE INDEX "complementary_accruals_viva_unique" ON "complementary_accruals" USING btree ("company_id","year","month") WHERE "complementary_accruals"."status" IN ('borrador', 'aprobada');--> statement-breakpoint
CREATE INDEX "complementary_accruals_company_periodo_idx" ON "complementary_accruals" USING btree ("company_id","year","month");--> statement-breakpoint
CREATE UNIQUE INDEX "copa_executive_closes_unique" ON "copa_executive_closes" USING btree ("company_id","project_id","year","month");--> statement-breakpoint
CREATE INDEX "copa_executive_closes_company_periodo_idx" ON "copa_executive_closes" USING btree ("company_id","year","month");