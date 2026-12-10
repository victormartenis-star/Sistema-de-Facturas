ALTER TYPE "public"."journal_entry_source" ADD VALUE 'devengo_intereses_poliza';--> statement-breakpoint
CREATE TABLE "credit_interest_accrual_lines" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"accrual_id" uuid NOT NULL,
	"position" integer NOT NULL,
	"credit_line_id" uuid NOT NULL,
	"period_from" date NOT NULL,
	"period_to" date NOT NULL,
	"days" integer NOT NULL,
	"numbers_cents_days" bigint NOT NULL,
	"rate_pct" numeric(6, 3) NOT NULL,
	"amount_cents" bigint NOT NULL,
	CONSTRAINT "credit_interest_accrual_lines_valores" CHECK ("credit_interest_accrual_lines"."position" > 0 AND "credit_interest_accrual_lines"."period_to" > "credit_interest_accrual_lines"."period_from"
        AND "credit_interest_accrual_lines"."days" = ("credit_interest_accrual_lines"."period_to" - "credit_interest_accrual_lines"."period_from")
        AND "credit_interest_accrual_lines"."numbers_cents_days" >= 0
        AND "credit_interest_accrual_lines"."rate_pct" BETWEEN 0 AND 100 AND "credit_interest_accrual_lines"."amount_cents" > 0)
);
--> statement-breakpoint
CREATE TABLE "credit_interest_accruals" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"year" smallint NOT NULL,
	"month" smallint NOT NULL,
	"status" varchar(10) DEFAULT 'borrador' NOT NULL,
	"cut_off_date" date NOT NULL,
	"reversal_date" date NOT NULL,
	"day_basis" smallint DEFAULT 360 NOT NULL,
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
	CONSTRAINT "credit_interest_accruals_estado" CHECK ("credit_interest_accruals"."month" BETWEEN 1 AND 12 AND "credit_interest_accruals"."year" BETWEEN 2000 AND 2100
        AND "credit_interest_accruals"."status" IN ('borrador', 'aprobado', 'anulado')
        AND "credit_interest_accruals"."day_basis" IN (360, 365)
        AND "credit_interest_accruals"."total_cents" > 0 AND "credit_interest_accruals"."lines_count" > 0 AND "credit_interest_accruals"."version" > 0
        AND "credit_interest_accruals"."reversal_date" > "credit_interest_accruals"."cut_off_date"
        AND ("credit_interest_accruals"."status" = 'aprobado') = ("credit_interest_accruals"."approved_at" IS NOT NULL AND "credit_interest_accruals"."approved_by" IS NOT NULL
          AND "credit_interest_accruals"."journal_entry_id" IS NOT NULL AND "credit_interest_accruals"."reversal_entry_id" IS NOT NULL)
        AND ("credit_interest_accruals"."status" = 'anulado') = ("credit_interest_accruals"."cancelled_at" IS NOT NULL AND "credit_interest_accruals"."cancel_reason" IS NOT NULL))
);
--> statement-breakpoint
ALTER TABLE "credit_interest_accrual_lines" ADD CONSTRAINT "credit_interest_accrual_lines_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "credit_interest_accrual_lines" ADD CONSTRAINT "credit_interest_accrual_lines_accrual_id_credit_interest_accruals_id_fk" FOREIGN KEY ("accrual_id") REFERENCES "public"."credit_interest_accruals"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "credit_interest_accrual_lines" ADD CONSTRAINT "credit_interest_accrual_lines_credit_line_id_credit_lines_id_fk" FOREIGN KEY ("credit_line_id") REFERENCES "public"."credit_lines"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "credit_interest_accruals" ADD CONSTRAINT "credit_interest_accruals_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "credit_interest_accruals" ADD CONSTRAINT "credit_interest_accruals_journal_entry_id_journal_entries_id_fk" FOREIGN KEY ("journal_entry_id") REFERENCES "public"."journal_entries"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "credit_interest_accruals" ADD CONSTRAINT "credit_interest_accruals_reversal_entry_id_journal_entries_id_fk" FOREIGN KEY ("reversal_entry_id") REFERENCES "public"."journal_entries"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "credit_interest_accruals" ADD CONSTRAINT "credit_interest_accruals_prepared_by_users_id_fk" FOREIGN KEY ("prepared_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "credit_interest_accruals" ADD CONSTRAINT "credit_interest_accruals_approved_by_users_id_fk" FOREIGN KEY ("approved_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "credit_interest_accruals" ADD CONSTRAINT "credit_interest_accruals_cancelled_by_users_id_fk" FOREIGN KEY ("cancelled_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "credit_interest_accrual_lines_pos_unique" ON "credit_interest_accrual_lines" USING btree ("accrual_id","position");--> statement-breakpoint
CREATE UNIQUE INDEX "credit_interest_accrual_lines_poliza_unique" ON "credit_interest_accrual_lines" USING btree ("accrual_id","credit_line_id");--> statement-breakpoint
CREATE INDEX "credit_interest_accrual_lines_company_poliza_idx" ON "credit_interest_accrual_lines" USING btree ("company_id","credit_line_id");--> statement-breakpoint
CREATE UNIQUE INDEX "credit_interest_accruals_vivo_unique" ON "credit_interest_accruals" USING btree ("company_id","year","month") WHERE "credit_interest_accruals"."status" IN ('borrador', 'aprobado');--> statement-breakpoint
CREATE INDEX "credit_interest_accruals_company_periodo_idx" ON "credit_interest_accruals" USING btree ("company_id","year","month");