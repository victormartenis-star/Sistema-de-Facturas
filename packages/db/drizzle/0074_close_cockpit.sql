CREATE TYPE "public"."close_task_status" AS ENUM('completada', 'no_aplica');--> statement-breakpoint
CREATE TABLE "close_checklist_items" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"year" smallint NOT NULL,
	"month" smallint NOT NULL,
	"task_code" varchar(40) NOT NULL,
	"status" "close_task_status",
	"evidence" varchar(1000),
	"reference" varchar(240),
	"auto_result" jsonb,
	"verified_at" timestamp with time zone,
	"signed_by" uuid,
	"signed_at" timestamp with time zone,
	"version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "close_checklist_items_periodo" CHECK ("close_checklist_items"."month" BETWEEN 1 AND 12 AND "close_checklist_items"."year" BETWEEN 2000 AND 2100),
	CONSTRAINT "close_checklist_items_firma" CHECK (("close_checklist_items"."status" IS NULL) = ("close_checklist_items"."signed_at" IS NULL)
        AND ("close_checklist_items"."status" IS NULL OR "close_checklist_items"."evidence" IS NOT NULL))
);
--> statement-breakpoint
ALTER TABLE "close_checklist_items" ADD CONSTRAINT "close_checklist_items_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "close_checklist_items" ADD CONSTRAINT "close_checklist_items_signed_by_users_id_fk" FOREIGN KEY ("signed_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "close_checklist_items_unique" ON "close_checklist_items" USING btree ("company_id","year","month","task_code");--> statement-breakpoint
CREATE INDEX "bank_transactions_company_pendientes_idx" ON "bank_transactions" USING btree ("company_id","transaction_date") WHERE reconciled_at IS NULL;