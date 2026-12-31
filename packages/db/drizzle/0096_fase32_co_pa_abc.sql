CREATE TABLE "abc_runs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"source_line_id" uuid NOT NULL,
	"period" varchar(7) NOT NULL,
	"status" varchar(16) DEFAULT 'simulado' NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"source_cents" bigint NOT NULL,
	"input" jsonb NOT NULL,
	"result" jsonb NOT NULL,
	"journal_entry_id" uuid,
	"reversal_entry_id" uuid,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "abc_runs_version_positive" CHECK ("abc_runs"."version" > 0),
	CONSTRAINT "abc_runs_source_positive" CHECK ("abc_runs"."source_cents" > 0),
	CONSTRAINT "abc_runs_period_valid" CHECK ("abc_runs"."period" ~ '^[1-9][0-9]{3}-(0[1-9]|1[0-2])$'),
	CONSTRAINT "abc_runs_state_links" CHECK (
      ("abc_runs"."status" = 'simulado' and "abc_runs"."journal_entry_id" is null and "abc_runs"."reversal_entry_id" is null)
      or ("abc_runs"."status" = 'contabilizado' and "abc_runs"."journal_entry_id" is not null and "abc_runs"."reversal_entry_id" is null)
      or ("abc_runs"."status" = 'revertido' and "abc_runs"."journal_entry_id" is not null and "abc_runs"."reversal_entry_id" is not null)
    )
);
--> statement-breakpoint
CREATE TABLE "copa_reconciliations" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"period" varchar(7) NOT NULL,
	"result" jsonb NOT NULL,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "copa_reconciliation_period_valid" CHECK ("copa_reconciliations"."period" ~ '^[1-9][0-9]{3}-(0[1-9]|1[0-2])$')
);
--> statement-breakpoint
ALTER TABLE "abc_runs" ADD CONSTRAINT "abc_runs_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "abc_runs" ADD CONSTRAINT "abc_runs_source_line_id_journal_entry_lines_id_fk" FOREIGN KEY ("source_line_id") REFERENCES "public"."journal_entry_lines"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "abc_runs" ADD CONSTRAINT "abc_runs_journal_entry_id_journal_entries_id_fk" FOREIGN KEY ("journal_entry_id") REFERENCES "public"."journal_entries"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "abc_runs" ADD CONSTRAINT "abc_runs_reversal_entry_id_journal_entries_id_fk" FOREIGN KEY ("reversal_entry_id") REFERENCES "public"."journal_entries"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "abc_runs" ADD CONSTRAINT "abc_runs_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "copa_reconciliations" ADD CONSTRAINT "copa_reconciliations_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "copa_reconciliations" ADD CONSTRAINT "copa_reconciliations_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "abc_runs_company_period_idx" ON "abc_runs" USING btree ("company_id","period","id");--> statement-breakpoint
CREATE UNIQUE INDEX "abc_runs_source_posted_uq" ON "abc_runs" USING btree ("company_id","source_line_id") WHERE "abc_runs"."status" = 'contabilizado';--> statement-breakpoint
CREATE UNIQUE INDEX "abc_runs_entry_uq" ON "abc_runs" USING btree ("journal_entry_id");--> statement-breakpoint
CREATE INDEX "copa_reconciliation_company_period_idx" ON "copa_reconciliations" USING btree ("company_id","period","created_at");