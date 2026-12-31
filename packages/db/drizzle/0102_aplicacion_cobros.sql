CREATE TABLE "cash_receipt_allocations" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"receipt_id" uuid NOT NULL,
	"position" integer NOT NULL,
	"milestone_id" uuid NOT NULL,
	"invoice_id" uuid NOT NULL,
	"project_id" uuid,
	"amount_cents" bigint NOT NULL,
	"difference_cents" bigint NOT NULL,
	"settlement_id" uuid,
	"difference_settlement_id" uuid,
	CONSTRAINT "cash_receipt_allocations_importes" CHECK ("cash_receipt_allocations"."amount_cents" >= 0 AND "cash_receipt_allocations"."difference_cents" >= 0 AND "cash_receipt_allocations"."amount_cents" + "cash_receipt_allocations"."difference_cents" > 0 AND "cash_receipt_allocations"."position" > 0)
);
--> statement-breakpoint
CREATE TABLE "cash_receipts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"contact_id" uuid NOT NULL,
	"project_id" uuid,
	"bank_account_id" uuid NOT NULL,
	"bank_transaction_id" uuid,
	"received_on" date NOT NULL,
	"amount_cents" bigint NOT NULL,
	"allocated_cents" bigint NOT NULL,
	"difference_cents" bigint NOT NULL,
	"unapplied_cents" bigint NOT NULL,
	"status" varchar(10) DEFAULT 'borrador' NOT NULL,
	"advance_id" uuid,
	"reference" varchar(80),
	"notes" text,
	"created_by" uuid,
	"applied_by" uuid,
	"applied_at" timestamp with time zone,
	"reversed_by" uuid,
	"reversed_at" timestamp with time zone,
	"reversal_reason" varchar(240),
	"version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "cash_receipts_importes" CHECK ("cash_receipts"."amount_cents" > 0 AND "cash_receipts"."allocated_cents" >= 0 AND "cash_receipts"."difference_cents" >= 0 AND "cash_receipts"."unapplied_cents" >= 0 AND "cash_receipts"."amount_cents" = "cash_receipts"."allocated_cents" + "cash_receipts"."unapplied_cents"),
	CONSTRAINT "cash_receipts_estado" CHECK ("cash_receipts"."status" IN ('borrador', 'aplicado', 'revertido', 'anulado') AND ("cash_receipts"."status" IN ('borrador', 'anulado') OR "cash_receipts"."applied_at" IS NOT NULL) AND ("cash_receipts"."status" = 'revertido') = ("cash_receipts"."reversed_at" IS NOT NULL AND "cash_receipts"."reversal_reason" IS NOT NULL) AND ("cash_receipts"."status" IN ('borrador', 'anulado') OR "cash_receipts"."unapplied_cents" = 0 OR "cash_receipts"."advance_id" IS NOT NULL)),
	CONSTRAINT "cash_receipts_version" CHECK ("cash_receipts"."version" > 0)
);
--> statement-breakpoint
ALTER TABLE "cash_receipt_allocations" ADD CONSTRAINT "cash_receipt_allocations_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cash_receipt_allocations" ADD CONSTRAINT "cash_receipt_allocations_receipt_id_cash_receipts_id_fk" FOREIGN KEY ("receipt_id") REFERENCES "public"."cash_receipts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cash_receipt_allocations" ADD CONSTRAINT "cash_receipt_allocations_milestone_id_payment_milestones_id_fk" FOREIGN KEY ("milestone_id") REFERENCES "public"."payment_milestones"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cash_receipt_allocations" ADD CONSTRAINT "cash_receipt_allocations_invoice_id_invoices_id_fk" FOREIGN KEY ("invoice_id") REFERENCES "public"."invoices"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cash_receipt_allocations" ADD CONSTRAINT "cash_receipt_allocations_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cash_receipt_allocations" ADD CONSTRAINT "cash_receipt_allocations_settlement_id_payment_settlements_id_fk" FOREIGN KEY ("settlement_id") REFERENCES "public"."payment_settlements"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cash_receipt_allocations" ADD CONSTRAINT "cash_receipt_allocations_difference_settlement_id_payment_settlements_id_fk" FOREIGN KEY ("difference_settlement_id") REFERENCES "public"."payment_settlements"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cash_receipts" ADD CONSTRAINT "cash_receipts_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cash_receipts" ADD CONSTRAINT "cash_receipts_contact_id_contacts_id_fk" FOREIGN KEY ("contact_id") REFERENCES "public"."contacts"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cash_receipts" ADD CONSTRAINT "cash_receipts_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cash_receipts" ADD CONSTRAINT "cash_receipts_bank_account_id_bank_accounts_id_fk" FOREIGN KEY ("bank_account_id") REFERENCES "public"."bank_accounts"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cash_receipts" ADD CONSTRAINT "cash_receipts_bank_transaction_id_bank_transactions_id_fk" FOREIGN KEY ("bank_transaction_id") REFERENCES "public"."bank_transactions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cash_receipts" ADD CONSTRAINT "cash_receipts_advance_id_third_party_advances_id_fk" FOREIGN KEY ("advance_id") REFERENCES "public"."third_party_advances"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cash_receipts" ADD CONSTRAINT "cash_receipts_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cash_receipts" ADD CONSTRAINT "cash_receipts_applied_by_users_id_fk" FOREIGN KEY ("applied_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cash_receipts" ADD CONSTRAINT "cash_receipts_reversed_by_users_id_fk" FOREIGN KEY ("reversed_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "cash_receipt_allocations_milestone_unique" ON "cash_receipt_allocations" USING btree ("receipt_id","milestone_id");--> statement-breakpoint
CREATE UNIQUE INDEX "cash_receipt_allocations_position_unique" ON "cash_receipt_allocations" USING btree ("receipt_id","position");--> statement-breakpoint
CREATE INDEX "cash_receipt_allocations_company_milestone_idx" ON "cash_receipt_allocations" USING btree ("company_id","milestone_id");--> statement-breakpoint
CREATE INDEX "cash_receipts_company_status_idx" ON "cash_receipts" USING btree ("company_id","status");--> statement-breakpoint
CREATE INDEX "cash_receipts_company_contact_idx" ON "cash_receipts" USING btree ("company_id","contact_id");--> statement-breakpoint
CREATE INDEX "cash_receipts_company_project_idx" ON "cash_receipts" USING btree ("company_id","project_id") WHERE "cash_receipts"."project_id" IS NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "cash_receipts_bank_transaction_live_unique" ON "cash_receipts" USING btree ("bank_transaction_id") WHERE "cash_receipts"."bank_transaction_id" IS NOT NULL AND "cash_receipts"."status" IN ('borrador', 'aplicado');--> statement-breakpoint
CREATE UNIQUE INDEX "cash_receipts_advance_unique" ON "cash_receipts" USING btree ("advance_id") WHERE "cash_receipts"."advance_id" IS NOT NULL;--> statement-breakpoint
ALTER TABLE "payment_settlements" DROP CONSTRAINT "payment_settlements_origen";--> statement-breakpoint
ALTER TABLE "payment_settlements" ADD CONSTRAINT "payment_settlements_origen" CHECK ("payment_settlements"."source" IN ('tesoreria', 'anticipo', 'compensacion', 'aplicacion_cobro')
        AND ("payment_settlements"."source" = 'tesoreria') = ("payment_settlements"."offset_account" IS NULL)
        AND ("payment_settlements"."source" <> 'anticipo' OR "payment_settlements"."advance_id" IS NOT NULL)
        AND ("payment_settlements"."source" <> 'compensacion' OR "payment_settlements"."netting_id" IS NOT NULL));