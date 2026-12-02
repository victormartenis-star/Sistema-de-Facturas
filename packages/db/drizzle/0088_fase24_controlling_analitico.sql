CREATE TABLE "cost_center_class_budgets" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"cost_center_id" uuid NOT NULL,
	"year" smallint NOT NULL,
	"month" smallint NOT NULL,
	"account_prefix" varchar(10) NOT NULL,
	"amount" numeric(14, 2) NOT NULL,
	"notes" varchar(240),
	"created_by" uuid,
	"version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "cost_center_class_budgets_valores" CHECK ("cost_center_class_budgets"."month" BETWEEN 0 AND 12 AND "cost_center_class_budgets"."year" BETWEEN 2000 AND 2100
        AND "cost_center_class_budgets"."account_prefix" ~ '^6[0-9]{0,9}$' AND "cost_center_class_budgets"."version" >= 1)
);
--> statement-breakpoint
CREATE TABLE "invoice_line_cost_center_splits" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"invoice_line_id" uuid NOT NULL,
	"cost_center_id" uuid NOT NULL,
	"amount" numeric(14, 2) NOT NULL,
	"weight_pct" numeric(9, 4),
	"sort_order" smallint DEFAULT 0 NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "invoice_line_cost_center_splits_valores" CHECK (("invoice_line_cost_center_splits"."weight_pct" IS NULL OR ("invoice_line_cost_center_splits"."weight_pct" > 0 AND "invoice_line_cost_center_splits"."weight_pct" <= 100))
        AND "invoice_line_cost_center_splits"."sort_order" >= 0 AND "invoice_line_cost_center_splits"."version" >= 1)
);
--> statement-breakpoint
ALTER TABLE "allocation_cycles" ADD COLUMN "reciprocal" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "allocation_cycles" ADD COLUMN "max_iterations" smallint DEFAULT 200 NOT NULL;--> statement-breakpoint
ALTER TABLE "allocation_runs" ADD COLUMN "iterations" smallint;--> statement-breakpoint
ALTER TABLE "purchase_order_lines" ADD COLUMN "cost_center_id" uuid;--> statement-breakpoint
ALTER TABLE "cost_center_class_budgets" ADD CONSTRAINT "cost_center_class_budgets_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cost_center_class_budgets" ADD CONSTRAINT "cost_center_class_budgets_cost_center_id_cost_centers_id_fk" FOREIGN KEY ("cost_center_id") REFERENCES "public"."cost_centers"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cost_center_class_budgets" ADD CONSTRAINT "cost_center_class_budgets_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "invoice_line_cost_center_splits" ADD CONSTRAINT "invoice_line_cost_center_splits_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "invoice_line_cost_center_splits" ADD CONSTRAINT "invoice_line_cost_center_splits_invoice_line_id_invoice_lines_id_fk" FOREIGN KEY ("invoice_line_id") REFERENCES "public"."invoice_lines"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "invoice_line_cost_center_splits" ADD CONSTRAINT "invoice_line_cost_center_splits_cost_center_id_cost_centers_id_fk" FOREIGN KEY ("cost_center_id") REFERENCES "public"."cost_centers"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "cost_center_class_budgets_unique" ON "cost_center_class_budgets" USING btree ("company_id","cost_center_id","year","month","account_prefix");--> statement-breakpoint
CREATE INDEX "cost_center_class_budgets_company_year_idx" ON "cost_center_class_budgets" USING btree ("company_id","year","cost_center_id");--> statement-breakpoint
CREATE UNIQUE INDEX "invoice_line_cost_center_splits_unique" ON "invoice_line_cost_center_splits" USING btree ("invoice_line_id","cost_center_id");--> statement-breakpoint
CREATE INDEX "invoice_line_cost_center_splits_company_center_idx" ON "invoice_line_cost_center_splits" USING btree ("company_id","cost_center_id");--> statement-breakpoint
ALTER TABLE "purchase_order_lines" ADD CONSTRAINT "purchase_order_lines_cost_center_id_cost_centers_id_fk" FOREIGN KEY ("cost_center_id") REFERENCES "public"."cost_centers"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "purchase_order_lines_company_cost_center_idx" ON "purchase_order_lines" USING btree ("company_id","cost_center_id") WHERE cost_center_id IS NOT NULL;--> statement-breakpoint
ALTER TABLE "allocation_cycles" ADD CONSTRAINT "allocation_cycles_iteraciones" CHECK ("allocation_cycles"."max_iterations" BETWEEN 1 AND 1000);--> statement-breakpoint
ALTER TABLE "allocation_runs" ADD CONSTRAINT "allocation_runs_iteraciones" CHECK ("allocation_runs"."iterations" IS NULL OR "allocation_runs"."iterations" >= 1);