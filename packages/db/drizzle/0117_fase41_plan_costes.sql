-- Opción 4 · Fase 41 (Bloque A): plan de costes por centro y clase con
-- control preventivo. Tablas cost_plans, cost_plan_lines y cost_control_rules;
-- cost_centers.project_id (centro de obra, único por empresa y obra).
-- Aditiva: 0 DROP, sin backfill ni semillas.
CREATE TABLE "cost_control_rules" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"kind" varchar(16) NOT NULL,
	"level" varchar(10) NOT NULL,
	"cost_center_id" uuid,
	"project_id" uuid,
	"account_prefix" varchar(10),
	"threshold_pct" numeric(5, 2),
	"threshold_cents" bigint,
	"is_active" boolean DEFAULT true NOT NULL,
	"notes" varchar(240),
	"created_by" uuid NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "cost_control_rules_valores" CHECK ("cost_control_rules"."kind" IN ('presupuesto', 'ratio_compras', 'cuenta_cajon')
        AND "cost_control_rules"."level" IN ('informar', 'avisar', 'bloquear')
        AND "cost_control_rules"."version" > 0 AND (("cost_control_rules"."kind" = 'presupuesto' AND "cost_control_rules"."project_id" IS NULL
    AND "cost_control_rules"."account_prefix" IS NULL AND "cost_control_rules"."threshold_cents" IS NULL
    AND "cost_control_rules"."threshold_pct" IS NOT NULL AND "cost_control_rules"."threshold_pct" BETWEEN 0 AND 100)
  OR ("cost_control_rules"."kind" = 'ratio_compras' AND "cost_control_rules"."cost_center_id" IS NULL
    AND "cost_control_rules"."account_prefix" IS NULL AND "cost_control_rules"."threshold_cents" IS NULL
    AND "cost_control_rules"."threshold_pct" IS NOT NULL AND "cost_control_rules"."threshold_pct" > 0 AND "cost_control_rules"."threshold_pct" <= 100
    AND "cost_control_rules"."level" IN ('informar', 'avisar'))
  OR ("cost_control_rules"."kind" = 'cuenta_cajon' AND "cost_control_rules"."project_id" IS NULL
    AND "cost_control_rules"."cost_center_id" IS NULL AND "cost_control_rules"."account_prefix" IS NOT NULL
    AND "cost_control_rules"."account_prefix" ~ '^6[0-9]{0,9}$' AND "cost_control_rules"."threshold_pct" IS NULL
    AND "cost_control_rules"."threshold_cents" IS NOT NULL AND "cost_control_rules"."threshold_cents" >= 0)))
);
--> statement-breakpoint
CREATE TABLE "cost_plan_lines" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"plan_id" uuid NOT NULL,
	"cost_center_id" uuid NOT NULL,
	"account_prefix" varchar(10) NOT NULL,
	"distribution" varchar(10) NOT NULL,
	"month" smallint NOT NULL,
	"amount_cents" bigint NOT NULL,
	CONSTRAINT "cost_plan_lines_valores" CHECK ("cost_plan_lines"."month" BETWEEN 1 AND 12 AND "cost_plan_lines"."amount_cents" >= 0
        AND "cost_plan_lines"."account_prefix" ~ '^6[0-9]{0,9}$'
        AND "cost_plan_lines"."distribution" IN ('lineal', 'estacional', 'manual'))
);
--> statement-breakpoint
CREATE TABLE "cost_plans" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"year" smallint NOT NULL,
	"kind" varchar(10) DEFAULT 'inicial' NOT NULL,
	"status" varchar(12) DEFAULT 'borrador' NOT NULL,
	"name" varchar(160) NOT NULL,
	"base_plan_id" uuid,
	"notes" varchar(500),
	"total_cents" bigint DEFAULT 0 NOT NULL,
	"created_by" uuid NOT NULL,
	"approved_by" uuid,
	"approved_at" timestamp with time zone,
	"superseded_at" timestamp with time zone,
	"version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "cost_plans_estado" CHECK ("cost_plans"."year" BETWEEN 2000 AND 2100
        AND "cost_plans"."kind" IN ('inicial', 'revisada', 'forecast')
        AND "cost_plans"."status" IN ('borrador', 'aprobado', 'sustituido')
        AND "cost_plans"."total_cents" >= 0 AND "cost_plans"."version" > 0
        AND ("cost_plans"."base_plan_id" IS NULL OR "cost_plans"."base_plan_id" <> "cost_plans"."id")
        AND ("cost_plans"."kind" = 'inicial' OR "cost_plans"."base_plan_id" IS NOT NULL)
        AND ("cost_plans"."status" = 'borrador') = ("cost_plans"."approved_at" IS NULL AND "cost_plans"."approved_by" IS NULL)
        AND ("cost_plans"."status" = 'sustituido') = ("cost_plans"."superseded_at" IS NOT NULL))
);
--> statement-breakpoint
ALTER TABLE "cost_centers" ADD COLUMN "project_id" uuid;--> statement-breakpoint
ALTER TABLE "cost_control_rules" ADD CONSTRAINT "cost_control_rules_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cost_control_rules" ADD CONSTRAINT "cost_control_rules_cost_center_id_cost_centers_id_fk" FOREIGN KEY ("cost_center_id") REFERENCES "public"."cost_centers"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cost_control_rules" ADD CONSTRAINT "cost_control_rules_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cost_control_rules" ADD CONSTRAINT "cost_control_rules_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cost_plan_lines" ADD CONSTRAINT "cost_plan_lines_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cost_plan_lines" ADD CONSTRAINT "cost_plan_lines_plan_id_cost_plans_id_fk" FOREIGN KEY ("plan_id") REFERENCES "public"."cost_plans"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cost_plan_lines" ADD CONSTRAINT "cost_plan_lines_cost_center_id_cost_centers_id_fk" FOREIGN KEY ("cost_center_id") REFERENCES "public"."cost_centers"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cost_plans" ADD CONSTRAINT "cost_plans_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cost_plans" ADD CONSTRAINT "cost_plans_base_plan_id_cost_plans_id_fk" FOREIGN KEY ("base_plan_id") REFERENCES "public"."cost_plans"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cost_plans" ADD CONSTRAINT "cost_plans_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cost_plans" ADD CONSTRAINT "cost_plans_approved_by_users_id_fk" FOREIGN KEY ("approved_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "cost_control_rules_company_kind_idx" ON "cost_control_rules" USING btree ("company_id","kind","is_active");--> statement-breakpoint
CREATE UNIQUE INDEX "cost_plan_lines_unique" ON "cost_plan_lines" USING btree ("plan_id","cost_center_id","account_prefix","month");--> statement-breakpoint
CREATE INDEX "cost_plan_lines_company_centro_idx" ON "cost_plan_lines" USING btree ("company_id","cost_center_id","account_prefix");--> statement-breakpoint
CREATE UNIQUE INDEX "cost_plans_vigente_unique" ON "cost_plans" USING btree ("company_id","year") WHERE "cost_plans"."status" = 'aprobado' AND "cost_plans"."kind" <> 'forecast';--> statement-breakpoint
CREATE UNIQUE INDEX "cost_plans_forecast_unique" ON "cost_plans" USING btree ("company_id","year") WHERE "cost_plans"."status" = 'aprobado' AND "cost_plans"."kind" = 'forecast';--> statement-breakpoint
CREATE INDEX "cost_plans_company_year_idx" ON "cost_plans" USING btree ("company_id","year","status");--> statement-breakpoint
ALTER TABLE "cost_centers" ADD CONSTRAINT "cost_centers_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "cost_centers_company_project_unique" ON "cost_centers" USING btree ("company_id","project_id") WHERE "cost_centers"."project_id" IS NOT NULL;