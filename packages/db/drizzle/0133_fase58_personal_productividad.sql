ALTER TYPE "public"."journal_entry_source" ADD VALUE 'nomina';--> statement-breakpoint
CREATE TABLE "payroll_imports" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"month" char(7) NOT NULL,
	"accrual_date" date NOT NULL,
	"reference" varchar(60) NOT NULL,
	"status" varchar(10) DEFAULT 'registrada' NOT NULL,
	"workers" integer NOT NULL,
	"gross_cents" bigint NOT NULL,
	"employer_ss_cents" bigint NOT NULL,
	"other_social_cents" bigint NOT NULL,
	"employee_ss_cents" bigint NOT NULL,
	"withholding_cents" bigint NOT NULL,
	"net_cents" bigint NOT NULL,
	"paid_hours" bigint NOT NULL,
	"absence_hours" bigint NOT NULL,
	"lines" jsonb NOT NULL,
	"journal_entry_id" uuid NOT NULL,
	"withholding_id" uuid,
	"notes" text,
	"cancelled_by" uuid,
	"cancelled_at" timestamp with time zone,
	"cancel_reason" varchar(500),
	"cancel_entry_id" uuid,
	"version" integer DEFAULT 1 NOT NULL,
	CONSTRAINT "payroll_imports_valid" CHECK ("payroll_imports"."version" > 0 AND "payroll_imports"."month" ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'
    AND to_char("payroll_imports"."accrual_date", 'YYYY-MM') = "payroll_imports"."month"
    AND "payroll_imports"."status" IN ('registrada', 'anulada') AND "payroll_imports"."workers" > 0
    AND "payroll_imports"."gross_cents" >= 0 AND "payroll_imports"."employer_ss_cents" >= 0 AND "payroll_imports"."other_social_cents" >= 0
    AND "payroll_imports"."employee_ss_cents" >= 0 AND "payroll_imports"."withholding_cents" >= 0
    AND "payroll_imports"."paid_hours" >= 0 AND "payroll_imports"."absence_hours" BETWEEN 0 AND "payroll_imports"."paid_hours"
    AND "payroll_imports"."net_cents" = "payroll_imports"."gross_cents" + "payroll_imports"."other_social_cents" - "payroll_imports"."employee_ss_cents" - "payroll_imports"."withholding_cents"
    AND jsonb_typeof("payroll_imports"."lines") = 'array'),
	CONSTRAINT "payroll_imports_cancel" CHECK (("payroll_imports"."status" = 'registrada' AND "payroll_imports"."cancelled_by" IS NULL AND "payroll_imports"."cancelled_at" IS NULL AND "payroll_imports"."cancel_reason" IS NULL AND "payroll_imports"."cancel_entry_id" IS NULL)
    OR ("payroll_imports"."status" = 'anulada' AND "payroll_imports"."cancelled_by" IS NOT NULL AND "payroll_imports"."cancelled_at" IS NOT NULL AND "payroll_imports"."cancel_reason" IS NOT NULL))
);
--> statement-breakpoint
CREATE TABLE "workforce_monthly" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"month" char(7) NOT NULL,
	"trabajador_id" uuid NOT NULL,
	"category" varchar(120),
	"sex" varchar(1),
	"contract_type" varchar(16) NOT NULL,
	"work_center" varchar(60),
	"days" smallint NOT NULL,
	"workday_bps" integer NOT NULL,
	"fte_bps" integer NOT NULL,
	"hired" boolean NOT NULL,
	"left" boolean NOT NULL,
	CONSTRAINT "workforce_monthly_valid" CHECK ("workforce_monthly"."month" ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'
    AND "workforce_monthly"."days" BETWEEN 1 AND 31
    AND "workforce_monthly"."workday_bps" BETWEEN 1 AND 10000
    AND "workforce_monthly"."fte_bps" BETWEEN 0 AND 10000
    AND "workforce_monthly"."contract_type" IN ('indefinido', 'temporal', 'fijo_discontinuo', 'formacion'))
);
--> statement-breakpoint
ALTER TABLE "trabajadores" ADD COLUMN "jornada_pb" integer DEFAULT 10000 NOT NULL;--> statement-breakpoint
ALTER TABLE "trabajadores" ADD COLUMN "tipo_contrato" varchar(16) DEFAULT 'indefinido' NOT NULL;--> statement-breakpoint
ALTER TABLE "trabajadores" ADD COLUMN "centro_trabajo" varchar(60);--> statement-breakpoint
ALTER TABLE "payroll_imports" ADD CONSTRAINT "payroll_imports_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payroll_imports" ADD CONSTRAINT "payroll_imports_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payroll_imports" ADD CONSTRAINT "payroll_imports_journal_entry_id_journal_entries_id_fk" FOREIGN KEY ("journal_entry_id") REFERENCES "public"."journal_entries"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payroll_imports" ADD CONSTRAINT "payroll_imports_withholding_id_tax_withholdings_id_fk" FOREIGN KEY ("withholding_id") REFERENCES "public"."tax_withholdings"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payroll_imports" ADD CONSTRAINT "payroll_imports_cancelled_by_users_id_fk" FOREIGN KEY ("cancelled_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payroll_imports" ADD CONSTRAINT "payroll_imports_cancel_entry_id_journal_entries_id_fk" FOREIGN KEY ("cancel_entry_id") REFERENCES "public"."journal_entries"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workforce_monthly" ADD CONSTRAINT "workforce_monthly_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workforce_monthly" ADD CONSTRAINT "workforce_monthly_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workforce_monthly" ADD CONSTRAINT "workforce_monthly_trabajador_id_trabajadores_id_fk" FOREIGN KEY ("trabajador_id") REFERENCES "public"."trabajadores"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "payroll_imports_reference_unique" ON "payroll_imports" USING btree ("company_id","reference") WHERE status = 'registrada';--> statement-breakpoint
CREATE INDEX "payroll_imports_company_month_idx" ON "payroll_imports" USING btree ("company_id","month");--> statement-breakpoint
CREATE UNIQUE INDEX "workforce_monthly_unique" ON "workforce_monthly" USING btree ("company_id","month","trabajador_id");--> statement-breakpoint
CREATE INDEX "workforce_monthly_company_month_idx" ON "workforce_monthly" USING btree ("company_id","month");--> statement-breakpoint
ALTER TABLE "trabajadores" ADD CONSTRAINT "trabajadores_plantilla_check" CHECK ("trabajadores"."jornada_pb" BETWEEN 1 AND 10000 AND "trabajadores"."tipo_contrato" IN ('indefinido', 'temporal', 'fijo_discontinuo', 'formacion'));--> statement-breakpoint
CREATE TABLE "workforce_months" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"month" char(7) NOT NULL,
	"people" integer NOT NULL,
	"fte_bps" integer NOT NULL,
	"without_start_date" integer NOT NULL,
	CONSTRAINT "workforce_months_valid" CHECK ("workforce_months"."month" ~ '^[0-9]{4}-(0[1-9]|1[0-2])$' AND "workforce_months"."people" >= 0 AND "workforce_months"."fte_bps" >= 0 AND "workforce_months"."without_start_date" >= 0)
);
--> statement-breakpoint
ALTER TABLE "workforce_months" ADD CONSTRAINT "workforce_months_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workforce_months" ADD CONSTRAINT "workforce_months_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "workforce_months_unique" ON "workforce_months" USING btree ("company_id","month");
--> statement-breakpoint
-- Manual (Fase 58): una nómina no se borra; registrada solo puede pasar a
-- anulada (con sus campos de anulación) y anulada ya no cambia.
CREATE FUNCTION erp_fase58_nomina_inmutable() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  libres text[] := ARRAY['status', 'cancelled_by', 'cancelled_at', 'cancel_reason', 'cancel_entry_id', 'version'];
BEGIN
  IF TG_OP = 'DELETE' OR OLD.status = 'anulada'
     OR to_jsonb(NEW) - libres IS DISTINCT FROM to_jsonb(OLD) - libres THEN
    RAISE EXCEPTION 'La nómina % no admite ese cambio', OLD.id
      USING ERRCODE = 'restrict_violation', CONSTRAINT = 'nomina_inmutable';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER payroll_imports_inmutable
  BEFORE UPDATE OR DELETE ON payroll_imports
  FOR EACH ROW EXECUTE FUNCTION erp_fase58_nomina_inmutable();
--> statement-breakpoint
-- Manual (Fase 58): la plantilla de un mes cerrado no cambia. Toma el mismo
-- cerrojo del período que el cierre mensual y mira el mes de antes y el de
-- después del cambio.
CREATE FUNCTION erp_fase58_exigir_mes_abierto(empresa uuid, mes char) RETURNS void
LANGUAGE plpgsql AS $$
BEGIN
  PERFORM pg_advisory_xact_lock(hashtext(format('periodo:%s:%s:%s', empresa, substr(mes, 1, 4)::int, substr(mes, 6, 2)::int)));
  IF EXISTS (
    SELECT 1 FROM fiscal_periods p
     WHERE p.company_id = empresa AND p.status = 'cerrado'
       AND p.year = substr(mes, 1, 4)::int AND p.month = substr(mes, 6, 2)::int
  ) THEN
    RAISE EXCEPTION 'La plantilla de % está cerrada', mes
      USING ERRCODE = 'restrict_violation', CONSTRAINT = 'plantilla_periodo_cerrado';
  END IF;
END;
$$;
--> statement-breakpoint
CREATE FUNCTION erp_fase58_plantilla_mes_abierto() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP <> 'INSERT' THEN
    PERFORM erp_fase58_exigir_mes_abierto(OLD.company_id, OLD.month);
  END IF;
  IF TG_OP <> 'DELETE' THEN
    PERFORM erp_fase58_exigir_mes_abierto(NEW.company_id, NEW.month);
  END IF;
  RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER workforce_monthly_mes_abierto
  BEFORE INSERT OR UPDATE OR DELETE ON workforce_monthly
  FOR EACH ROW EXECUTE FUNCTION erp_fase58_plantilla_mes_abierto();
--> statement-breakpoint
CREATE TRIGGER workforce_months_mes_abierto
  BEFORE INSERT OR UPDATE OR DELETE ON workforce_months
  FOR EACH ROW EXECUTE FUNCTION erp_fase58_plantilla_mes_abierto();
