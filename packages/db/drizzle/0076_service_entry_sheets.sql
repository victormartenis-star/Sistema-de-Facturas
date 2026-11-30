CREATE TABLE "service_entry_sheet_lines" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"sheet_id" uuid NOT NULL,
	"order_line_id" uuid NOT NULL,
	"quantity" numeric(14, 3) NOT NULL,
	"amount" numeric(14, 2) NOT NULL,
	CONSTRAINT "service_entry_sheet_lines_valores" CHECK ("service_entry_sheet_lines"."quantity" > 0 AND "service_entry_sheet_lines"."amount" >= 0)
);
--> statement-breakpoint
CREATE TABLE "service_entry_sheets" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"order_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"seq" integer NOT NULL,
	"number" varchar(60) NOT NULL,
	"entry_date" date NOT NULL,
	"period_from" date,
	"period_to" date,
	"description" varchar(500),
	"status" varchar(12) DEFAULT 'pendiente' NOT NULL,
	"amount" numeric(14, 2) NOT NULL,
	"created_by" uuid,
	"accepted_by" uuid,
	"accepted_at" timestamp with time zone,
	"rejection_reason" varchar(240),
	"version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "service_entry_sheets_valores" CHECK ("service_entry_sheets"."status" IN ('pendiente', 'aceptada', 'rechazada') AND "service_entry_sheets"."amount" >= 0
        AND ("service_entry_sheets"."period_from" IS NULL OR "service_entry_sheets"."period_to" IS NULL OR "service_entry_sheets"."period_from" <= "service_entry_sheets"."period_to")
        AND ("service_entry_sheets"."status" <> 'aceptada' OR "service_entry_sheets"."accepted_at" IS NOT NULL)
        AND ("service_entry_sheets"."status" <> 'rechazada' OR "service_entry_sheets"."rejection_reason" IS NOT NULL))
);
--> statement-breakpoint
ALTER TABLE "goods_receipts" ADD COLUMN "status" varchar(12) DEFAULT 'registrada' NOT NULL;--> statement-breakpoint
ALTER TABLE "goods_receipts" ADD COLUMN "cancelled_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "goods_receipts" ADD COLUMN "cancelled_by" uuid;--> statement-breakpoint
ALTER TABLE "goods_receipts" ADD COLUMN "cancellation_date" date;--> statement-breakpoint
ALTER TABLE "goods_receipts" ADD COLUMN "cancellation_reason" varchar(240);--> statement-breakpoint
ALTER TABLE "goods_receipts" ADD COLUMN "updated_at" timestamp with time zone DEFAULT now() NOT NULL;--> statement-breakpoint
ALTER TABLE "purchase_order_lines" ADD COLUMN "requires_service_entry" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "service_entry_sheet_lines" ADD CONSTRAINT "service_entry_sheet_lines_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "service_entry_sheet_lines" ADD CONSTRAINT "service_entry_sheet_lines_sheet_id_service_entry_sheets_id_fk" FOREIGN KEY ("sheet_id") REFERENCES "public"."service_entry_sheets"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "service_entry_sheet_lines" ADD CONSTRAINT "service_entry_sheet_lines_order_line_id_purchase_order_lines_id_fk" FOREIGN KEY ("order_line_id") REFERENCES "public"."purchase_order_lines"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "service_entry_sheets" ADD CONSTRAINT "service_entry_sheets_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "service_entry_sheets" ADD CONSTRAINT "service_entry_sheets_order_id_purchase_orders_id_fk" FOREIGN KEY ("order_id") REFERENCES "public"."purchase_orders"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "service_entry_sheets" ADD CONSTRAINT "service_entry_sheets_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "service_entry_sheets" ADD CONSTRAINT "service_entry_sheets_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "service_entry_sheets" ADD CONSTRAINT "service_entry_sheets_accepted_by_users_id_fk" FOREIGN KEY ("accepted_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "service_entry_sheet_lines_sheet_line_unique" ON "service_entry_sheet_lines" USING btree ("sheet_id","order_line_id");--> statement-breakpoint
CREATE INDEX "service_entry_sheet_lines_company_order_line_idx" ON "service_entry_sheet_lines" USING btree ("company_id","order_line_id");--> statement-breakpoint
CREATE UNIQUE INDEX "service_entry_sheets_order_seq_unique" ON "service_entry_sheets" USING btree ("order_id","seq");--> statement-breakpoint
CREATE INDEX "service_entry_sheets_company_order_idx" ON "service_entry_sheets" USING btree ("company_id","order_id");--> statement-breakpoint
CREATE INDEX "service_entry_sheets_company_project_status_idx" ON "service_entry_sheets" USING btree ("company_id","project_id","status");--> statement-breakpoint
ALTER TABLE "goods_receipts" ADD CONSTRAINT "goods_receipts_cancelled_by_users_id_fk" FOREIGN KEY ("cancelled_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "goods_receipts" ADD CONSTRAINT "goods_receipts_anulacion" CHECK ("goods_receipts"."status" IN ('registrada', 'anulada') AND ("goods_receipts"."status" = 'anulada') = ("goods_receipts"."cancelled_at" IS NOT NULL) AND ("goods_receipts"."status" <> 'anulada' OR ("goods_receipts"."cancellation_reason" IS NOT NULL AND "goods_receipts"."cancellation_date" IS NOT NULL)));--> statement-breakpoint
ALTER TABLE "purchase_order_lines" ADD CONSTRAINT "purchase_order_lines_conformidad" CHECK (NOT "purchase_order_lines"."requires_service_entry" OR ("purchase_order_lines"."kind" IN ('servicio', 'subcontrata') AND "purchase_order_lines"."requires_receipt"));