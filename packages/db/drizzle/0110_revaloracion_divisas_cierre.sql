ALTER TYPE "public"."journal_entry_source" ADD VALUE 'revaloracion_divisa';--> statement-breakpoint
CREATE TABLE "fx_closing_rates" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"year" smallint NOT NULL,
	"month" smallint NOT NULL,
	"currency" varchar(3) NOT NULL,
	"rate" numeric(14, 6) NOT NULL,
	"source" varchar(120),
	"set_by" uuid NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "fx_closing_rates_valores" CHECK ("fx_closing_rates"."month" BETWEEN 1 AND 12 AND "fx_closing_rates"."year" BETWEEN 2000 AND 2100
        AND "fx_closing_rates"."currency" ~ '^[A-Z]{3}$' AND "fx_closing_rates"."currency" <> 'EUR'
        AND "fx_closing_rates"."rate" > 0 AND "fx_closing_rates"."version" > 0)
);
--> statement-breakpoint
CREATE TABLE "fx_revaluation_lines" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"revaluation_id" uuid NOT NULL,
	"position" integer NOT NULL,
	"bank_account_id" uuid NOT NULL,
	"currency" varchar(3) NOT NULL,
	"foreign_balance_cents" bigint NOT NULL,
	"book_eur_cents" bigint NOT NULL,
	"rate" numeric(14, 6) NOT NULL,
	"valued_eur_cents" bigint NOT NULL,
	"difference_cents" bigint NOT NULL,
	"account" varchar(10) NOT NULL,
	CONSTRAINT "fx_revaluation_lines_valores" CHECK ("fx_revaluation_lines"."position" > 0 AND "fx_revaluation_lines"."currency" ~ '^[A-Z]{3}$'
        AND "fx_revaluation_lines"."currency" <> 'EUR' AND "fx_revaluation_lines"."rate" > 0
        AND "fx_revaluation_lines"."difference_cents" = "fx_revaluation_lines"."valued_eur_cents" - "fx_revaluation_lines"."book_eur_cents"
        AND "fx_revaluation_lines"."difference_cents" <> 0
        AND "fx_revaluation_lines"."account" = CASE WHEN "fx_revaluation_lines"."difference_cents" > 0 THEN '7680' ELSE '6680' END)
);
--> statement-breakpoint
CREATE TABLE "fx_revaluations" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"year" smallint NOT NULL,
	"month" smallint NOT NULL,
	"status" varchar(10) DEFAULT 'borrador' NOT NULL,
	"cut_off_date" date NOT NULL,
	"reversal_date" date NOT NULL,
	"gain_cents" bigint NOT NULL,
	"loss_cents" bigint NOT NULL,
	"net_cents" bigint NOT NULL,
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
	CONSTRAINT "fx_revaluations_estado" CHECK ("fx_revaluations"."month" BETWEEN 1 AND 12 AND "fx_revaluations"."year" BETWEEN 2000 AND 2100
        AND "fx_revaluations"."status" IN ('borrador', 'aprobada', 'anulada')
        AND "fx_revaluations"."gain_cents" >= 0 AND "fx_revaluations"."loss_cents" >= 0
        AND "fx_revaluations"."gain_cents" + "fx_revaluations"."loss_cents" > 0
        AND "fx_revaluations"."net_cents" = "fx_revaluations"."gain_cents" - "fx_revaluations"."loss_cents"
        AND "fx_revaluations"."lines_count" > 0 AND "fx_revaluations"."version" > 0
        AND "fx_revaluations"."reversal_date" > "fx_revaluations"."cut_off_date"
        AND ("fx_revaluations"."status" = 'aprobada') = ("fx_revaluations"."approved_at" IS NOT NULL AND "fx_revaluations"."approved_by" IS NOT NULL
          AND "fx_revaluations"."journal_entry_id" IS NOT NULL AND "fx_revaluations"."reversal_entry_id" IS NOT NULL)
        AND ("fx_revaluations"."status" = 'anulada') = ("fx_revaluations"."cancelled_at" IS NOT NULL AND "fx_revaluations"."cancel_reason" IS NOT NULL))
);
--> statement-breakpoint
ALTER TABLE "fx_closing_rates" ADD CONSTRAINT "fx_closing_rates_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fx_closing_rates" ADD CONSTRAINT "fx_closing_rates_set_by_users_id_fk" FOREIGN KEY ("set_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fx_revaluation_lines" ADD CONSTRAINT "fx_revaluation_lines_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fx_revaluation_lines" ADD CONSTRAINT "fx_revaluation_lines_revaluation_id_fx_revaluations_id_fk" FOREIGN KEY ("revaluation_id") REFERENCES "public"."fx_revaluations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fx_revaluation_lines" ADD CONSTRAINT "fx_revaluation_lines_bank_account_id_bank_accounts_id_fk" FOREIGN KEY ("bank_account_id") REFERENCES "public"."bank_accounts"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fx_revaluations" ADD CONSTRAINT "fx_revaluations_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fx_revaluations" ADD CONSTRAINT "fx_revaluations_journal_entry_id_journal_entries_id_fk" FOREIGN KEY ("journal_entry_id") REFERENCES "public"."journal_entries"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fx_revaluations" ADD CONSTRAINT "fx_revaluations_reversal_entry_id_journal_entries_id_fk" FOREIGN KEY ("reversal_entry_id") REFERENCES "public"."journal_entries"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fx_revaluations" ADD CONSTRAINT "fx_revaluations_prepared_by_users_id_fk" FOREIGN KEY ("prepared_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fx_revaluations" ADD CONSTRAINT "fx_revaluations_approved_by_users_id_fk" FOREIGN KEY ("approved_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fx_revaluations" ADD CONSTRAINT "fx_revaluations_cancelled_by_users_id_fk" FOREIGN KEY ("cancelled_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "fx_closing_rates_unique" ON "fx_closing_rates" USING btree ("company_id","year","month","currency");--> statement-breakpoint
CREATE UNIQUE INDEX "fx_revaluation_lines_pos_unique" ON "fx_revaluation_lines" USING btree ("revaluation_id","position");--> statement-breakpoint
CREATE UNIQUE INDEX "fx_revaluation_lines_cuenta_unique" ON "fx_revaluation_lines" USING btree ("revaluation_id","bank_account_id");--> statement-breakpoint
CREATE INDEX "fx_revaluation_lines_company_cuenta_idx" ON "fx_revaluation_lines" USING btree ("company_id","bank_account_id");--> statement-breakpoint
CREATE UNIQUE INDEX "fx_revaluations_viva_unique" ON "fx_revaluations" USING btree ("company_id","year","month") WHERE "fx_revaluations"."status" IN ('borrador', 'aprobada');--> statement-breakpoint
CREATE INDEX "fx_revaluations_company_periodo_idx" ON "fx_revaluations" USING btree ("company_id","year","month");