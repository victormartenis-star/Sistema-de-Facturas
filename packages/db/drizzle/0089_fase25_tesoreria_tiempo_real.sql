ALTER TYPE "public"."journal_entry_source" ADD VALUE 'poliza_credito';--> statement-breakpoint
ALTER TYPE "public"."journal_entry_source" ADD VALUE 'diferencia_cambio';--> statement-breakpoint
CREATE TABLE "bank_reconciliation_rules" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"bank_account_id" uuid,
	"name" varchar(80) NOT NULL,
	"priority" integer DEFAULT 100 NOT NULL,
	"amount_tolerance" numeric(14, 2) DEFAULT '0' NOT NULL,
	"date_window_days" integer DEFAULT 7 NOT NULL,
	"min_score" integer DEFAULT 75 NOT NULL,
	"require_reference" boolean DEFAULT false NOT NULL,
	"require_counterparty" boolean DEFAULT false NOT NULL,
	"kinds" text[] NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL,
	"created_by" uuid,
	"version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "bank_reconciliation_rules_valores" CHECK ("bank_reconciliation_rules"."priority" BETWEEN 1 AND 999
        AND "bank_reconciliation_rules"."amount_tolerance" BETWEEN 0 AND 1000
        AND "bank_reconciliation_rules"."date_window_days" BETWEEN 0 AND 90
        AND "bank_reconciliation_rules"."min_score" BETWEEN 40 AND 100
        AND cardinality("bank_reconciliation_rules"."kinds") >= 1
        AND "bank_reconciliation_rules"."kinds" <@ ARRAY['vencimiento', 'liquidacion', 'remesa', 'devolucion', 'talon']::text[])
);
--> statement-breakpoint
CREATE TABLE "credit_line_movements" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"credit_line_id" uuid NOT NULL,
	"kind" varchar(12) NOT NULL,
	"movement_date" date NOT NULL,
	"amount" numeric(14, 2) NOT NULL,
	"period_from" date,
	"period_to" date,
	"concept" varchar(240) NOT NULL,
	"entry_id" uuid,
	"drawn_after" numeric(14, 2) NOT NULL,
	"status" varchar(10) DEFAULT 'vigente' NOT NULL,
	"cancelled_on" date,
	"cancel_reason" varchar(240),
	"created_by" uuid,
	"version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "credit_line_movements_valores" CHECK ("credit_line_movements"."amount" > 0 AND "credit_line_movements"."drawn_after" >= 0
        AND "credit_line_movements"."kind" IN ('disposicion', 'amortizacion', 'intereses', 'comision')
        AND "credit_line_movements"."status" IN ('vigente', 'anulado')
        AND (("credit_line_movements"."kind" = 'intereses') = ("credit_line_movements"."period_from" IS NOT NULL AND "credit_line_movements"."period_to" IS NOT NULL))
        AND ("credit_line_movements"."period_to" IS NULL OR "credit_line_movements"."period_to" > "credit_line_movements"."period_from")
        AND ("credit_line_movements"."status" = 'vigente' OR ("credit_line_movements"."cancelled_on" IS NOT NULL AND "credit_line_movements"."cancel_reason" IS NOT NULL)))
);
--> statement-breakpoint
ALTER TABLE "bank_accounts" ADD COLUMN "currency" varchar(3) DEFAULT 'EUR' NOT NULL;--> statement-breakpoint
ALTER TABLE "bank_transactions" ADD COLUMN "value_date" date;--> statement-breakpoint
ALTER TABLE "bank_transactions" ADD COLUMN "counterparty_tax_id" varchar(40);--> statement-breakpoint
ALTER TABLE "bank_transactions" ADD COLUMN "currency" varchar(3);--> statement-breakpoint
ALTER TABLE "bank_transactions" ADD COLUMN "original_amount" numeric(14, 2);--> statement-breakpoint
ALTER TABLE "bank_transactions" ADD COLUMN "exchange_rate" numeric(14, 6);--> statement-breakpoint
ALTER TABLE "bank_transactions" ADD COLUMN "fx_difference_amount" numeric(14, 2) DEFAULT '0' NOT NULL;--> statement-breakpoint
ALTER TABLE "bank_transactions" ADD COLUMN "fx_entry_id" uuid;--> statement-breakpoint
ALTER TABLE "checks" ADD COLUMN "printed_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "checks" ADD COLUMN "printed_by" uuid;--> statement-breakpoint
ALTER TABLE "checks" ADD COLUMN "print_count" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "checks" ADD COLUMN "print_support" varchar(10);--> statement-breakpoint
ALTER TABLE "checks" ADD COLUMN "print_reference" varchar(60);--> statement-breakpoint
ALTER TABLE "checks" ADD COLUMN "print_hash" varchar(64);--> statement-breakpoint
ALTER TABLE "bank_reconciliation_rules" ADD CONSTRAINT "bank_reconciliation_rules_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bank_reconciliation_rules" ADD CONSTRAINT "bank_reconciliation_rules_bank_account_id_bank_accounts_id_fk" FOREIGN KEY ("bank_account_id") REFERENCES "public"."bank_accounts"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bank_reconciliation_rules" ADD CONSTRAINT "bank_reconciliation_rules_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "credit_line_movements" ADD CONSTRAINT "credit_line_movements_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "credit_line_movements" ADD CONSTRAINT "credit_line_movements_credit_line_id_credit_lines_id_fk" FOREIGN KEY ("credit_line_id") REFERENCES "public"."credit_lines"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "credit_line_movements" ADD CONSTRAINT "credit_line_movements_entry_id_journal_entries_id_fk" FOREIGN KEY ("entry_id") REFERENCES "public"."journal_entries"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "credit_line_movements" ADD CONSTRAINT "credit_line_movements_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "bank_reconciliation_rules_company_name_unique" ON "bank_reconciliation_rules" USING btree ("company_id","name");--> statement-breakpoint
CREATE INDEX "bank_reconciliation_rules_company_active_idx" ON "bank_reconciliation_rules" USING btree ("company_id","is_active","priority");--> statement-breakpoint
CREATE INDEX "credit_line_movements_company_line_date_idx" ON "credit_line_movements" USING btree ("company_id","credit_line_id","movement_date");--> statement-breakpoint
CREATE UNIQUE INDEX "credit_line_movements_interest_period_unique" ON "credit_line_movements" USING btree ("company_id","credit_line_id","period_from","period_to") WHERE "credit_line_movements"."kind" = 'intereses' AND "credit_line_movements"."status" = 'vigente';--> statement-breakpoint
ALTER TABLE "bank_transactions" ADD CONSTRAINT "bank_transactions_fx_entry_id_journal_entries_id_fk" FOREIGN KEY ("fx_entry_id") REFERENCES "public"."journal_entries"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "checks" ADD CONSTRAINT "checks_printed_by_users_id_fk" FOREIGN KEY ("printed_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "bank_transactions_company_account_reference_idx" ON "bank_transactions" USING btree ("company_id","bank_account_id","bank_reference") WHERE "bank_transactions"."bank_reference" IS NOT NULL;--> statement-breakpoint
ALTER TABLE "bank_accounts" ADD CONSTRAINT "bank_accounts_currency" CHECK ("bank_accounts"."currency" ~ '^[A-Z]{3}$');--> statement-breakpoint
ALTER TABLE "bank_transactions" ADD CONSTRAINT "bank_transactions_divisa" CHECK (("bank_transactions"."currency" IS NULL OR "bank_transactions"."currency" ~ '^[A-Z]{3}$')
        AND ("bank_transactions"."original_amount" IS NULL) = ("bank_transactions"."currency" IS NULL)
        AND ("bank_transactions"."exchange_rate" IS NULL) = ("bank_transactions"."currency" IS NULL)
        AND ("bank_transactions"."exchange_rate" IS NULL OR "bank_transactions"."exchange_rate" > 0));--> statement-breakpoint
ALTER TABLE "checks" ADD CONSTRAINT "checks_impresion" CHECK ("checks"."print_count" >= 0
        AND ("checks"."print_count" = 0) = ("checks"."printed_at" IS NULL)
        AND ("checks"."print_support" IS NULL OR "checks"."print_support" IN ('impresion', 'banco'))
        AND ("checks"."printed_at" IS NULL OR "checks"."print_support" IS NOT NULL));