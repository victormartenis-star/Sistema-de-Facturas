CREATE TABLE "allocation_cycle_segments" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"cycle_id" uuid NOT NULL,
	"seq" smallint NOT NULL,
	"name" varchar(160) NOT NULL,
	"basis" "allocation_basis" NOT NULL,
	"senders" jsonb NOT NULL,
	"receivers" jsonb NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "allocation_cycle_segments_valores" CHECK ("allocation_cycle_segments"."seq" BETWEEN 2 AND 21
        AND jsonb_typeof("allocation_cycle_segments"."senders") = 'array' AND jsonb_typeof("allocation_cycle_segments"."receivers") = 'array'
        AND "allocation_cycle_segments"."version" >= 1)
);
--> statement-breakpoint
CREATE TABLE "cost_center_budgets" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"cost_center_id" uuid NOT NULL,
	"year" smallint NOT NULL,
	"month" smallint NOT NULL,
	"amount" numeric(14, 2) NOT NULL,
	"notes" varchar(240),
	"created_by" uuid,
	"version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "cost_center_budgets_valores" CHECK ("cost_center_budgets"."month" BETWEEN 0 AND 12 AND "cost_center_budgets"."year" BETWEEN 2000 AND 2100 AND "cost_center_budgets"."version" >= 1)
);
--> statement-breakpoint
ALTER TABLE "allocation_run_lines" ADD COLUMN "segment_seq" smallint DEFAULT 1 NOT NULL;--> statement-breakpoint
ALTER TABLE "invoice_lines" ADD COLUMN "cost_center_id" uuid;--> statement-breakpoint
ALTER TABLE "allocation_cycle_segments" ADD CONSTRAINT "allocation_cycle_segments_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "allocation_cycle_segments" ADD CONSTRAINT "allocation_cycle_segments_cycle_id_allocation_cycles_id_fk" FOREIGN KEY ("cycle_id") REFERENCES "public"."allocation_cycles"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cost_center_budgets" ADD CONSTRAINT "cost_center_budgets_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cost_center_budgets" ADD CONSTRAINT "cost_center_budgets_cost_center_id_cost_centers_id_fk" FOREIGN KEY ("cost_center_id") REFERENCES "public"."cost_centers"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cost_center_budgets" ADD CONSTRAINT "cost_center_budgets_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "allocation_cycle_segments_cycle_seq_unique" ON "allocation_cycle_segments" USING btree ("cycle_id","seq");--> statement-breakpoint
CREATE INDEX "allocation_cycle_segments_company_cycle_idx" ON "allocation_cycle_segments" USING btree ("company_id","cycle_id");--> statement-breakpoint
CREATE UNIQUE INDEX "cost_center_budgets_unique" ON "cost_center_budgets" USING btree ("company_id","cost_center_id","year","month");--> statement-breakpoint
CREATE INDEX "cost_center_budgets_company_year_idx" ON "cost_center_budgets" USING btree ("company_id","year");--> statement-breakpoint
ALTER TABLE "invoice_lines" ADD CONSTRAINT "invoice_lines_cost_center_id_cost_centers_id_fk" FOREIGN KEY ("cost_center_id") REFERENCES "public"."cost_centers"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "invoice_lines_cost_center_idx" ON "invoice_lines" USING btree ("cost_center_id") WHERE cost_center_id IS NOT NULL;--> statement-breakpoint
ALTER TABLE "allocation_run_lines" ADD CONSTRAINT "allocation_run_lines_segmento" CHECK ("allocation_run_lines"."segment_seq" >= 1);--> statement-breakpoint
ALTER TABLE "invoice_lines" ADD CONSTRAINT "invoice_lines_obra_o_centro" CHECK ("invoice_lines"."project_id" IS NULL OR "invoice_lines"."cost_center_id" IS NULL);