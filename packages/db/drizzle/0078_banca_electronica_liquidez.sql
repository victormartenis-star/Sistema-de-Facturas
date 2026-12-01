CREATE TABLE "credit_lines" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"bank_account_id" uuid,
	"entity" varchar(120) NOT NULL,
	"reference" varchar(40) NOT NULL,
	"limit_amount" numeric(14, 2) NOT NULL,
	"drawn_amount" numeric(14, 2) DEFAULT '0' NOT NULL,
	"start_date" date NOT NULL,
	"maturity_date" date NOT NULL,
	"interest_rate_pct" numeric(6, 3),
	"is_active" boolean DEFAULT true NOT NULL,
	"cancelled_on" date,
	"cancel_reason" varchar(240),
	"created_by" uuid,
	"version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "credit_lines_valores" CHECK ("credit_lines"."limit_amount" > 0 AND "credit_lines"."drawn_amount" >= 0 AND "credit_lines"."drawn_amount" <= "credit_lines"."limit_amount"
        AND "credit_lines"."maturity_date" > "credit_lines"."start_date"
        AND ("credit_lines"."interest_rate_pct" IS NULL OR "credit_lines"."interest_rate_pct" BETWEEN 0 AND 100)
        AND ("credit_lines"."is_active" OR ("credit_lines"."cancelled_on" IS NOT NULL AND "credit_lines"."cancel_reason" IS NOT NULL AND "credit_lines"."drawn_amount" = 0)))
);
--> statement-breakpoint
CREATE TABLE "liquidity_settings" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"horizons" varchar(60) NOT NULL,
	"collection_days" integer NOT NULL,
	"payment_days" integer NOT NULL,
	"pessimistic_collection_pct" numeric(5, 2) NOT NULL,
	"pessimistic_delay_days" integer NOT NULL,
	"optimistic_purchases_pct" numeric(5, 2) NOT NULL,
	"updated_by" uuid,
	"version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "liquidity_settings_valores" CHECK ("liquidity_settings"."collection_days" BETWEEN 0 AND 365 AND "liquidity_settings"."payment_days" BETWEEN 0 AND 365
        AND "liquidity_settings"."pessimistic_delay_days" BETWEEN 0 AND 365
        AND "liquidity_settings"."pessimistic_collection_pct" BETWEEN 0 AND 100
        AND "liquidity_settings"."optimistic_purchases_pct" BETWEEN 0 AND 100)
);
--> statement-breakpoint
CREATE TABLE "sepa_status_reports" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"remittance_id" uuid NOT NULL,
	"message_id" varchar(35) NOT NULL,
	"original_message_id" varchar(35) NOT NULL,
	"group_status" varchar(4),
	"file_hash" varchar(64) NOT NULL,
	"report_date" date NOT NULL,
	"accepted_count" integer DEFAULT 0 NOT NULL,
	"rejected_count" integer DEFAULT 0 NOT NULL,
	"pending_count" integer DEFAULT 0 NOT NULL,
	"returned_count" integer DEFAULT 0 NOT NULL,
	"created_by" uuid,
	"version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "sepa_status_reports_valores" CHECK ("sepa_status_reports"."accepted_count" >= 0 AND "sepa_status_reports"."rejected_count" >= 0 AND "sepa_status_reports"."pending_count" >= 0 AND "sepa_status_reports"."returned_count" >= 0 AND "sepa_status_reports"."returned_count" <= "sepa_status_reports"."rejected_count"
        AND ("sepa_status_reports"."group_status" IS NULL OR "sepa_status_reports"."group_status" IN ('ACCP', 'ACSC', 'ACSP', 'ACTC', 'ACWC', 'PDNG', 'RJCT', 'PART', 'RCVD')))
);
--> statement-breakpoint
ALTER TABLE "sepa_remittance_items" ADD COLUMN "bank_status" varchar(4);--> statement-breakpoint
ALTER TABLE "sepa_remittance_items" ADD COLUMN "bank_status_reason" varchar(240);--> statement-breakpoint
ALTER TABLE "sepa_remittance_items" ADD COLUMN "bank_status_on" date;--> statement-breakpoint
ALTER TABLE "sepa_remittance_items" ADD COLUMN "bank_status_report_id" uuid;--> statement-breakpoint
ALTER TABLE "credit_lines" ADD CONSTRAINT "credit_lines_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "credit_lines" ADD CONSTRAINT "credit_lines_bank_account_id_bank_accounts_id_fk" FOREIGN KEY ("bank_account_id") REFERENCES "public"."bank_accounts"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "credit_lines" ADD CONSTRAINT "credit_lines_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "liquidity_settings" ADD CONSTRAINT "liquidity_settings_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "liquidity_settings" ADD CONSTRAINT "liquidity_settings_updated_by_users_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sepa_status_reports" ADD CONSTRAINT "sepa_status_reports_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sepa_status_reports" ADD CONSTRAINT "sepa_status_reports_remittance_id_sepa_remittances_id_fk" FOREIGN KEY ("remittance_id") REFERENCES "public"."sepa_remittances"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sepa_status_reports" ADD CONSTRAINT "sepa_status_reports_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "credit_lines_company_reference_unique" ON "credit_lines" USING btree ("company_id","reference");--> statement-breakpoint
CREATE INDEX "credit_lines_company_active_idx" ON "credit_lines" USING btree ("company_id","is_active","maturity_date");--> statement-breakpoint
CREATE UNIQUE INDEX "liquidity_settings_company_unique" ON "liquidity_settings" USING btree ("company_id");--> statement-breakpoint
CREATE UNIQUE INDEX "sepa_status_reports_company_hash_unique" ON "sepa_status_reports" USING btree ("company_id","file_hash");--> statement-breakpoint
CREATE INDEX "sepa_status_reports_company_remittance_idx" ON "sepa_status_reports" USING btree ("company_id","remittance_id","created_at");--> statement-breakpoint
ALTER TABLE "sepa_remittance_items" ADD CONSTRAINT "sepa_remittance_items_bank_status_report_id_sepa_status_reports_id_fk" FOREIGN KEY ("bank_status_report_id") REFERENCES "public"."sepa_status_reports"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sepa_remittance_items" ADD CONSTRAINT "sepa_remittance_items_bank_status" CHECK ("sepa_remittance_items"."bank_status" IS NULL OR "sepa_remittance_items"."bank_status" IN ('ACCP', 'ACSC', 'ACSP', 'ACTC', 'ACWC', 'PDNG', 'RJCT'));