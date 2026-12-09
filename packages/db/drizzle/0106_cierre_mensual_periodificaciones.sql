ALTER TYPE "public"."journal_entry_source" ADD VALUE 'periodificacion';--> statement-breakpoint
CREATE TABLE "cost_accrual_lines" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"accrual_id" uuid NOT NULL,
	"position" integer NOT NULL,
	"project_id" uuid NOT NULL,
	"contact_id" uuid NOT NULL,
	"delivery_note_id" uuid NOT NULL,
	"note_date" date NOT NULL,
	"amount_cents" bigint NOT NULL,
	"expense_account" varchar(12) NOT NULL,
	CONSTRAINT "cost_accrual_lines_valores" CHECK ("cost_accrual_lines"."amount_cents" > 0 AND "cost_accrual_lines"."position" > 0)
);
--> statement-breakpoint
CREATE TABLE "cost_accruals" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"year" smallint NOT NULL,
	"month" smallint NOT NULL,
	"status" varchar(10) DEFAULT 'borrador' NOT NULL,
	"cut_off_date" date NOT NULL,
	"reversal_date" date NOT NULL,
	"total_cents" bigint DEFAULT 0 NOT NULL,
	"lines_count" integer DEFAULT 0 NOT NULL,
	"journal_entry_id" uuid,
	"reversal_entry_id" uuid,
	"prepared_by" uuid,
	"approved_by" uuid,
	"approved_at" timestamp with time zone,
	"cancelled_by" uuid,
	"cancelled_at" timestamp with time zone,
	"cancel_reason" varchar(240),
	"version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "cost_accruals_estado" CHECK ("cost_accruals"."month" BETWEEN 1 AND 12 AND "cost_accruals"."year" BETWEEN 2000 AND 2100
        AND "cost_accruals"."status" IN ('borrador', 'aprobada', 'anulada')
        AND "cost_accruals"."total_cents" >= 0 AND "cost_accruals"."lines_count" >= 0 AND "cost_accruals"."version" > 0
        AND "cost_accruals"."reversal_date" > "cost_accruals"."cut_off_date"
        AND ("cost_accruals"."status" = 'aprobada') = ("cost_accruals"."approved_at" IS NOT NULL AND "cost_accruals"."approved_by" IS NOT NULL
          AND "cost_accruals"."journal_entry_id" IS NOT NULL AND "cost_accruals"."reversal_entry_id" IS NOT NULL)
        AND ("cost_accruals"."status" = 'anulada') = ("cost_accruals"."cancelled_at" IS NOT NULL AND "cost_accruals"."cancel_reason" IS NOT NULL))
);
--> statement-breakpoint
CREATE TABLE "fiscal_period_reopenings" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"year" smallint NOT NULL,
	"month" smallint NOT NULL,
	"reason" varchar(500) NOT NULL,
	"reopened_by" uuid NOT NULL,
	"previously_closed_by" uuid,
	"previously_closed_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "fiscal_period_reopenings_valores" CHECK ("fiscal_period_reopenings"."month" BETWEEN 1 AND 12 AND "fiscal_period_reopenings"."year" BETWEEN 2000 AND 2100
        AND char_length(btrim("fiscal_period_reopenings"."reason")) >= 10)
);
--> statement-breakpoint
ALTER TABLE "fiscal_periods" ADD COLUMN "version" integer DEFAULT 1 NOT NULL;--> statement-breakpoint
ALTER TABLE "cost_accrual_lines" ADD CONSTRAINT "cost_accrual_lines_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cost_accrual_lines" ADD CONSTRAINT "cost_accrual_lines_accrual_id_cost_accruals_id_fk" FOREIGN KEY ("accrual_id") REFERENCES "public"."cost_accruals"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cost_accrual_lines" ADD CONSTRAINT "cost_accrual_lines_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cost_accrual_lines" ADD CONSTRAINT "cost_accrual_lines_contact_id_contacts_id_fk" FOREIGN KEY ("contact_id") REFERENCES "public"."contacts"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cost_accrual_lines" ADD CONSTRAINT "cost_accrual_lines_delivery_note_id_delivery_notes_id_fk" FOREIGN KEY ("delivery_note_id") REFERENCES "public"."delivery_notes"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cost_accruals" ADD CONSTRAINT "cost_accruals_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cost_accruals" ADD CONSTRAINT "cost_accruals_journal_entry_id_journal_entries_id_fk" FOREIGN KEY ("journal_entry_id") REFERENCES "public"."journal_entries"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cost_accruals" ADD CONSTRAINT "cost_accruals_reversal_entry_id_journal_entries_id_fk" FOREIGN KEY ("reversal_entry_id") REFERENCES "public"."journal_entries"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cost_accruals" ADD CONSTRAINT "cost_accruals_prepared_by_users_id_fk" FOREIGN KEY ("prepared_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cost_accruals" ADD CONSTRAINT "cost_accruals_approved_by_users_id_fk" FOREIGN KEY ("approved_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cost_accruals" ADD CONSTRAINT "cost_accruals_cancelled_by_users_id_fk" FOREIGN KEY ("cancelled_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fiscal_period_reopenings" ADD CONSTRAINT "fiscal_period_reopenings_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fiscal_period_reopenings" ADD CONSTRAINT "fiscal_period_reopenings_reopened_by_users_id_fk" FOREIGN KEY ("reopened_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fiscal_period_reopenings" ADD CONSTRAINT "fiscal_period_reopenings_previously_closed_by_users_id_fk" FOREIGN KEY ("previously_closed_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "cost_accrual_lines_albaran_unique" ON "cost_accrual_lines" USING btree ("accrual_id","delivery_note_id");--> statement-breakpoint
CREATE INDEX "cost_accrual_lines_company_obra_idx" ON "cost_accrual_lines" USING btree ("company_id","project_id");--> statement-breakpoint
CREATE UNIQUE INDEX "cost_accruals_viva_unique" ON "cost_accruals" USING btree ("company_id","year","month") WHERE "cost_accruals"."status" IN ('borrador', 'aprobada');--> statement-breakpoint
CREATE INDEX "cost_accruals_company_periodo_idx" ON "cost_accruals" USING btree ("company_id","year","month");--> statement-breakpoint
CREATE INDEX "fiscal_period_reopenings_company_periodo_idx" ON "fiscal_period_reopenings" USING btree ("company_id","year","month");--> statement-breakpoint
ALTER TABLE "fiscal_periods" ADD CONSTRAINT "fiscal_periods_version_positiva" CHECK ("fiscal_periods"."version" > 0);