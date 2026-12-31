CREATE TABLE "financial_plan_drivers" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"plan_id" uuid NOT NULL,
	"key" varchar(40) NOT NULL,
	"month" char(7),
	"value" bigint NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "financial_plan_drivers_valid" CHECK ("financial_plan_drivers"."key" ~ '^[a-z_]+$'
    AND ("financial_plan_drivers"."month" IS NULL OR "financial_plan_drivers"."month" ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'))
);
--> statement-breakpoint
CREATE TABLE "financial_plan_lines" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"run_id" uuid NOT NULL,
	"month" char(7) NOT NULL,
	"statement" varchar(10) NOT NULL,
	"concept" varchar(24) NOT NULL,
	"origin" varchar(8) DEFAULT 'plan' NOT NULL,
	"amount_cents" bigint NOT NULL,
	CONSTRAINT "financial_plan_lines_valid" CHECK ("financial_plan_lines"."statement" IN ('pyg', 'balance', 'tesoreria')
    AND "financial_plan_lines"."origin" IN ('plan', 'real')
    AND "financial_plan_lines"."month" ~ '^[0-9]{4}-(0[1-9]|1[0-2])$')
);
--> statement-breakpoint
CREATE TABLE "financial_plans" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"code" varchar(30) NOT NULL,
	"name" varchar(200) NOT NULL,
	"kind" varchar(12) NOT NULL,
	"scenario" varchar(10) DEFAULT 'base' NOT NULL,
	"base_plan_id" uuid,
	"start_month" char(7) NOT NULL,
	"months" smallint NOT NULL,
	"status" varchar(10) DEFAULT 'borrador' NOT NULL,
	"opening" jsonb NOT NULL,
	"opening_source" varchar(8) NOT NULL,
	"notes" text,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" uuid NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"approved_by" uuid,
	"approved_at" timestamp with time zone,
	"approved_run_id" uuid,
	"superseded_by" uuid,
	"superseded_at" timestamp with time zone,
	"version" integer DEFAULT 1 NOT NULL,
	CONSTRAINT "financial_plans_company_id_unique" UNIQUE("company_id","id"),
	CONSTRAINT "financial_plans_valid" CHECK ("financial_plans"."version" > 0
    AND "financial_plans"."kind" IN ('presupuesto', 'forecast')
    AND "financial_plans"."scenario" IN ('base', 'pesimista', 'optimista')
    AND ("financial_plans"."scenario" = 'base') = ("financial_plans"."base_plan_id" IS NULL)
    AND "financial_plans"."start_month" ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'
    AND "financial_plans"."months" BETWEEN 12 AND 36
    AND "financial_plans"."status" IN ('borrador', 'aprobado', 'sustituido')
    AND "financial_plans"."opening_source" IN ('mayor', 'manual')
    AND jsonb_typeof("financial_plans"."opening") = 'object'
    AND ("financial_plans"."status" = 'borrador') = ("financial_plans"."approved_by" IS NULL)
    AND ("financial_plans"."approved_by" IS NULL) = ("financial_plans"."approved_at" IS NULL)
    AND ("financial_plans"."approved_by" IS NULL) = ("financial_plans"."approved_run_id" IS NULL)
    AND ("financial_plans"."status" = 'aprobado' OR "financial_plans"."status" = 'borrador' OR "financial_plans"."superseded_by" IS NOT NULL)
    AND ("financial_plans"."superseded_by" IS NULL) = ("financial_plans"."superseded_at" IS NULL)
    AND ("financial_plans"."superseded_by" IS NULL OR "financial_plans"."status" = 'sustituido')
    AND ("financial_plans"."status" = 'borrador' OR ("financial_plans"."kind" = 'presupuesto' AND "financial_plans"."scenario" = 'base'))
    AND ("financial_plans"."superseded_by" IS NULL OR "financial_plans"."superseded_by" <> "financial_plans"."id"))
);
--> statement-breakpoint
CREATE TABLE "forecast_runs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"plan_id" uuid NOT NULL,
	"kind" varchar(8) NOT NULL,
	"plan_version" integer NOT NULL,
	"closed_through" char(7),
	"inputs_hash" char(64) NOT NULL,
	"summary" jsonb NOT NULL,
	"max_imbalance_cents" bigint NOT NULL,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "forecast_runs_company_id_unique" UNIQUE("company_id","id"),
	CONSTRAINT "forecast_runs_valid" CHECK ("forecast_runs"."kind" IN ('calculo', 'rolling')
    AND "forecast_runs"."plan_version" > 0
    AND ("forecast_runs"."kind" = 'rolling') = ("forecast_runs"."closed_through" IS NOT NULL)
    AND ("forecast_runs"."closed_through" IS NULL OR "forecast_runs"."closed_through" ~ '^[0-9]{4}-(0[1-9]|1[0-2])$')
    AND "forecast_runs"."inputs_hash" ~ '^[0-9a-f]{64}$'
    AND "forecast_runs"."max_imbalance_cents" >= 0)
);
--> statement-breakpoint
ALTER TABLE "financial_plan_drivers" ADD CONSTRAINT "financial_plan_drivers_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "financial_plan_drivers" ADD CONSTRAINT "financial_plan_drivers_plan_fk" FOREIGN KEY ("company_id","plan_id") REFERENCES "public"."financial_plans"("company_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "financial_plan_lines" ADD CONSTRAINT "financial_plan_lines_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "financial_plan_lines" ADD CONSTRAINT "financial_plan_lines_run_fk" FOREIGN KEY ("company_id","run_id") REFERENCES "public"."forecast_runs"("company_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "financial_plans" ADD CONSTRAINT "financial_plans_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "financial_plans" ADD CONSTRAINT "financial_plans_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "financial_plans" ADD CONSTRAINT "financial_plans_updated_by_users_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "financial_plans" ADD CONSTRAINT "financial_plans_approved_by_users_id_fk" FOREIGN KEY ("approved_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "financial_plans" ADD CONSTRAINT "financial_plans_base_fk" FOREIGN KEY ("company_id","base_plan_id") REFERENCES "public"."financial_plans"("company_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "financial_plans" ADD CONSTRAINT "financial_plans_superseded_fk" FOREIGN KEY ("company_id","superseded_by") REFERENCES "public"."financial_plans"("company_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "forecast_runs" ADD CONSTRAINT "forecast_runs_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "forecast_runs" ADD CONSTRAINT "forecast_runs_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "forecast_runs" ADD CONSTRAINT "forecast_runs_plan_fk" FOREIGN KEY ("company_id","plan_id") REFERENCES "public"."financial_plans"("company_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "financial_plan_drivers_scalar_unique" ON "financial_plan_drivers" USING btree ("plan_id","key") WHERE month IS NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "financial_plan_drivers_month_unique" ON "financial_plan_drivers" USING btree ("plan_id","key","month") WHERE month IS NOT NULL;--> statement-breakpoint
CREATE INDEX "financial_plan_drivers_company_idx" ON "financial_plan_drivers" USING btree ("company_id","plan_id");--> statement-breakpoint
CREATE UNIQUE INDEX "financial_plan_lines_unique" ON "financial_plan_lines" USING btree ("run_id","statement","concept","month");--> statement-breakpoint
CREATE INDEX "financial_plan_lines_company_idx" ON "financial_plan_lines" USING btree ("company_id","run_id");--> statement-breakpoint
CREATE UNIQUE INDEX "financial_plans_code_unique" ON "financial_plans" USING btree ("company_id","code");--> statement-breakpoint
CREATE UNIQUE INDEX "financial_plans_approved_budget_unique" ON "financial_plans" USING btree ("company_id",left(start_month, 4)) WHERE kind = 'presupuesto' AND status = 'aprobado';--> statement-breakpoint
CREATE UNIQUE INDEX "financial_plans_scenario_unique" ON "financial_plans" USING btree ("base_plan_id","scenario") WHERE base_plan_id IS NOT NULL;--> statement-breakpoint
CREATE INDEX "financial_plans_status_idx" ON "financial_plans" USING btree ("company_id","kind","status");--> statement-breakpoint
CREATE INDEX "forecast_runs_plan_idx" ON "forecast_runs" USING btree ("company_id","plan_id","created_at");--> statement-breakpoint
-- Manual (Fase 69): el cálculo congelado al aprobar es de la misma empresa
-- (drizzle-kit no lo genera: la tabla de cálculos se declara después).
ALTER TABLE "financial_plans" ADD CONSTRAINT "financial_plans_approved_run_fk" FOREIGN KEY ("company_id","approved_run_id") REFERENCES "public"."forecast_runs"("company_id","id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
-- Manual (Fase 69): nada se borra; lo calculado no cambia; lo aprobado solo
-- pasa a sustituido. Cada trigger dice qué columnas pueden cambiar.
CREATE FUNCTION erp_fase69_inmutable() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  -- Sin argumentos, TG_ARGV es NULL: se toma como lista vacía.
  IF TG_OP = 'DELETE' OR to_jsonb(NEW) - coalesce(TG_ARGV, '{}') IS DISTINCT FROM to_jsonb(OLD) - coalesce(TG_ARGV, '{}') THEN
    RAISE EXCEPTION 'El registro % de % no admite ese cambio', OLD.id, TG_TABLE_NAME
      USING ERRCODE = 'restrict_violation', CONSTRAINT = 'plan_financiero_inmutable';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE FUNCTION erp_fase69_palancas_borrador() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  estado varchar;
BEGIN
  SELECT status INTO estado FROM financial_plans
   WHERE id = CASE WHEN TG_OP = 'DELETE' THEN OLD.plan_id ELSE NEW.plan_id END;
  IF estado IS DISTINCT FROM 'borrador' THEN
    RAISE EXCEPTION 'Las palancas del plan solo cambian en borrador'
      USING ERRCODE = 'restrict_violation', CONSTRAINT = 'plan_financiero_inmutable';
  END IF;
  RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER financial_plans_sin_borrar
  BEFORE DELETE ON financial_plans
  FOR EACH ROW EXECUTE FUNCTION erp_fase69_inmutable();
--> statement-breakpoint
CREATE TRIGGER financial_plans_aprobado
  BEFORE UPDATE ON financial_plans
  FOR EACH ROW WHEN (OLD.status = 'aprobado') EXECUTE FUNCTION erp_fase69_inmutable('status', 'superseded_by', 'superseded_at', 'version', 'updated_at');
--> statement-breakpoint
CREATE TRIGGER financial_plans_sustituido
  BEFORE UPDATE ON financial_plans
  FOR EACH ROW WHEN (OLD.status = 'sustituido') EXECUTE FUNCTION erp_fase69_inmutable();
--> statement-breakpoint
CREATE TRIGGER financial_plan_drivers_borrador
  BEFORE INSERT OR UPDATE OR DELETE ON financial_plan_drivers
  FOR EACH ROW EXECUTE FUNCTION erp_fase69_palancas_borrador();
--> statement-breakpoint
CREATE TRIGGER forecast_runs_inmutable
  BEFORE UPDATE OR DELETE ON forecast_runs
  FOR EACH ROW EXECUTE FUNCTION erp_fase69_inmutable();
--> statement-breakpoint
CREATE TRIGGER financial_plan_lines_inmutable
  BEFORE UPDATE OR DELETE ON financial_plan_lines
  FOR EACH ROW EXECUTE FUNCTION erp_fase69_inmutable();
