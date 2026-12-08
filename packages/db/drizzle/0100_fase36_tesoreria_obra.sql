ALTER TABLE "bank_statements" ADD COLUMN "opening_balance" numeric(14, 2);--> statement-breakpoint
ALTER TABLE "bank_statements" ADD COLUMN "debit_total" numeric(14, 2);--> statement-breakpoint
ALTER TABLE "bank_statements" ADD COLUMN "credit_total" numeric(14, 2);--> statement-breakpoint
ALTER TABLE "bank_statements" ADD COLUMN "debit_count" integer;--> statement-breakpoint
ALTER TABLE "bank_statements" ADD COLUMN "credit_count" integer;--> statement-breakpoint
ALTER TABLE "bank_statements" ADD COLUMN "version" integer DEFAULT 1 NOT NULL;--> statement-breakpoint
ALTER TABLE "bank_transactions" ADD COLUMN "common_concept" varchar(2);--> statement-breakpoint
ALTER TABLE "bank_transactions" ADD COLUMN "own_concept" varchar(3);--> statement-breakpoint
ALTER TABLE "bank_transactions" ADD COLUMN "document_number" varchar(10);--> statement-breakpoint
ALTER TABLE "bank_transactions" ADD COLUMN "reference1" varchar(12);--> statement-breakpoint
ALTER TABLE "bank_transactions" ADD COLUMN "reference2" varchar(16);--> statement-breakpoint
ALTER TABLE "bank_transactions" ADD COLUMN "project_id" uuid;--> statement-breakpoint
ALTER TABLE "sepa_remittance_items" ADD COLUMN "project_id" uuid;--> statement-breakpoint
ALTER TABLE "sepa_remittances" ADD COLUMN "project_id" uuid;--> statement-breakpoint
ALTER TABLE "sepa_remittances" ADD COLUMN "approved_by" uuid;--> statement-breakpoint
ALTER TABLE "sepa_remittances" ADD COLUMN "approved_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "sepa_remittances" ADD COLUMN "debtor_iban" varchar(34);--> statement-breakpoint
ALTER TABLE "bank_transactions" ADD CONSTRAINT "bank_transactions_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sepa_remittance_items" ADD CONSTRAINT "sepa_remittance_items_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sepa_remittances" ADD CONSTRAINT "sepa_remittances_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sepa_remittances" ADD CONSTRAINT "sepa_remittances_approved_by_users_id_fk" FOREIGN KEY ("approved_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "bank_transactions_company_project_idx" ON "bank_transactions" USING btree ("company_id","project_id") WHERE "bank_transactions"."project_id" IS NOT NULL;--> statement-breakpoint
CREATE INDEX "sepa_remittance_items_company_project_idx" ON "sepa_remittance_items" USING btree ("company_id","project_id") WHERE "sepa_remittance_items"."project_id" IS NOT NULL;--> statement-breakpoint
CREATE INDEX "sepa_remittances_company_project_idx" ON "sepa_remittances" USING btree ("company_id","project_id") WHERE "sepa_remittances"."project_id" IS NOT NULL;--> statement-breakpoint
ALTER TABLE "bank_statements" ADD CONSTRAINT "bank_statements_controles_n43" CHECK (("bank_statements"."debit_count" IS NULL OR "bank_statements"."debit_count" >= 0) AND ("bank_statements"."credit_count" IS NULL OR "bank_statements"."credit_count" >= 0) AND ("bank_statements"."debit_total" IS NULL OR "bank_statements"."debit_total" >= 0) AND ("bank_statements"."credit_total" IS NULL OR "bank_statements"."credit_total" >= 0));--> statement-breakpoint
ALTER TABLE "sepa_remittances" ADD CONSTRAINT "sepa_remittances_aprobacion" CHECK (("sepa_remittances"."approved_by" IS NULL) = ("sepa_remittances"."approved_at" IS NULL) AND ("sepa_remittances"."approved_by" IS NULL OR "sepa_remittances"."created_by" IS NULL OR "sepa_remittances"."approved_by" <> "sepa_remittances"."created_by"));