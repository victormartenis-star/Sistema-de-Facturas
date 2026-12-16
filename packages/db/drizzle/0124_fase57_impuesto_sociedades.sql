ALTER TYPE "public"."journal_entry_source" ADD VALUE 'liquidacion_sociedades';--> statement-breakpoint
CREATE TABLE "corporate_tax_returns" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"model" varchar(3) NOT NULL,
	"year" smallint NOT NULL,
	"period" varchar(4) NOT NULL,
	"status" varchar(12) DEFAULT 'revisado' NOT NULL,
	"content" text NOT NULL,
	"sha256" varchar(64) NOT NULL,
	"due_cents" bigint NOT NULL,
	"entry_id" uuid,
	"filed_by" uuid,
	"filed_date" date,
	"receipt" varchar(60),
	"payment_entry_id" uuid,
	"voided_by" uuid,
	"voided_at" timestamp with time zone,
	"void_reason" varchar(500),
	CONSTRAINT "corporate_tax_returns_company_id_unique" UNIQUE("company_id","id"),
	CONSTRAINT "corporate_tax_returns_valid" CHECK ("corporate_tax_returns"."version" > 0 AND "corporate_tax_returns"."year" BETWEEN 2000 AND 2099
    AND (("corporate_tax_returns"."model" = '200' AND "corporate_tax_returns"."period" = "corporate_tax_returns"."year"::text)
      OR ("corporate_tax_returns"."model" = '202' AND "corporate_tax_returns"."period" IN ('1P', '2P', '3P') AND "corporate_tax_returns"."due_cents" >= 0 AND "corporate_tax_returns"."entry_id" IS NULL))
    AND "corporate_tax_returns"."sha256" = encode(sha256(convert_to("corporate_tax_returns"."content", 'UTF8')), 'hex')),
	CONSTRAINT "corporate_tax_returns_status" CHECK (("corporate_tax_returns"."status" = 'revisado' AND "corporate_tax_returns"."filed_by" IS NULL AND "corporate_tax_returns"."payment_entry_id" IS NULL AND "corporate_tax_returns"."voided_by" IS NULL)
    OR ("corporate_tax_returns"."status" = 'presentado' AND "corporate_tax_returns"."filed_by" IS NOT NULL AND "corporate_tax_returns"."filed_by" <> "corporate_tax_returns"."created_by"
      AND "corporate_tax_returns"."filed_date" IS NOT NULL AND "corporate_tax_returns"."receipt" IS NOT NULL AND "corporate_tax_returns"."voided_by" IS NULL)
    OR ("corporate_tax_returns"."status" = 'anulado' AND "corporate_tax_returns"."filed_by" IS NULL AND "corporate_tax_returns"."payment_entry_id" IS NULL
      AND "corporate_tax_returns"."voided_by" IS NOT NULL AND "corporate_tax_returns"."voided_at" IS NOT NULL AND "corporate_tax_returns"."void_reason" IS NOT NULL))
);
--> statement-breakpoint
CREATE TABLE "tax_adjustments" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"accrual_date" date NOT NULL,
	"kind" varchar(12) NOT NULL,
	"amount_cents" bigint NOT NULL,
	"reserve_id" uuid,
	"reason" varchar(500) NOT NULL,
	"reference" varchar(240) NOT NULL,
	"status" varchar(12) DEFAULT 'propuesta' NOT NULL,
	"reviewed_by" uuid,
	"reviewed_at" timestamp with time zone,
	"review_reason" varchar(500),
	CONSTRAINT "tax_adjustments_valid" CHECK ("tax_adjustments"."version" > 0 AND "tax_adjustments"."amount_cents" <> 0 AND "tax_adjustments"."kind" IN ('permanente', 'temporaria')
    AND ("tax_adjustments"."reserve_id" IS NULL OR "tax_adjustments"."kind" = 'temporaria')
    AND length(btrim("tax_adjustments"."reason")) > 0 AND length(btrim("tax_adjustments"."reference")) > 0),
	CONSTRAINT "tax_adjustments_review" CHECK (("tax_adjustments"."status" = 'propuesta' AND "tax_adjustments"."reviewed_by" IS NULL AND "tax_adjustments"."reviewed_at" IS NULL)
    OR ("tax_adjustments"."status" IN ('aprobada', 'rechazada', 'anulada') AND "tax_adjustments"."reviewed_by" IS NOT NULL AND "tax_adjustments"."reviewed_at" IS NOT NULL
      AND ("tax_adjustments"."status" <> 'aprobada' OR "tax_adjustments"."created_by" <> "tax_adjustments"."reviewed_by")
      AND ("tax_adjustments"."status" = 'aprobada' OR "tax_adjustments"."review_reason" IS NOT NULL)))
);
--> statement-breakpoint
CREATE TABLE "tax_parameters" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"year" smallint NOT NULL,
	"brackets" jsonb NOT NULL,
	"deferred_rate_bps" integer NOT NULL,
	"loss_limit_bps" integer NOT NULL,
	"loss_minimum_cents" bigint NOT NULL,
	"deduction_limit_bps" integer NOT NULL,
	"capitalization_bps" integer NOT NULL,
	"capitalization_limit_bps" integer NOT NULL,
	"capitalization_hold_years" smallint NOT NULL,
	"capitalization_carry_years" smallint NOT NULL,
	"leveling_bps" integer NOT NULL,
	"leveling_cap_cents" bigint NOT NULL,
	"leveling_years" smallint NOT NULL,
	"small_company_threshold_cents" bigint NOT NULL,
	"prior_turnover_cents" bigint,
	"installment_threshold_cents" bigint NOT NULL,
	"installment_base_elected" boolean DEFAULT false NOT NULL,
	"installment_quota_bps" integer NOT NULL,
	"installment_base_bps" integer NOT NULL,
	"installment_minimum_threshold_cents" bigint NOT NULL,
	"installment_minimum_bps" integer NOT NULL,
	"quota_base_first_cents" bigint,
	"quota_base_rest_cents" bigint,
	"calendar" jsonb NOT NULL,
	"legal_basis" varchar(240) NOT NULL,
	"updated_by" uuid NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "tax_parameters_valid" CHECK ("tax_parameters"."version" > 0 AND "tax_parameters"."year" BETWEEN 2000 AND 2099
    AND jsonb_typeof("tax_parameters"."brackets") = 'array' AND jsonb_array_length("tax_parameters"."brackets") > 0
    AND "tax_parameters"."deferred_rate_bps" BETWEEN 0 AND 10000 AND "tax_parameters"."loss_limit_bps" BETWEEN 0 AND 10000
    AND "tax_parameters"."deduction_limit_bps" BETWEEN 0 AND 10000 AND "tax_parameters"."capitalization_bps" BETWEEN 0 AND 10000
    AND "tax_parameters"."capitalization_limit_bps" BETWEEN 0 AND 10000 AND "tax_parameters"."leveling_bps" BETWEEN 0 AND 10000
    AND "tax_parameters"."installment_quota_bps" BETWEEN 0 AND 10000 AND "tax_parameters"."installment_base_bps" BETWEEN 0 AND 10000
    AND "tax_parameters"."installment_minimum_bps" BETWEEN 0 AND 10000
    AND "tax_parameters"."capitalization_hold_years" BETWEEN 0 AND 20 AND "tax_parameters"."capitalization_carry_years" BETWEEN 0 AND 20
    AND "tax_parameters"."leveling_years" BETWEEN 1 AND 20
    AND "tax_parameters"."loss_minimum_cents" >= 0 AND "tax_parameters"."leveling_cap_cents" >= 0 AND "tax_parameters"."small_company_threshold_cents" >= 0
    AND "tax_parameters"."installment_threshold_cents" >= 0 AND "tax_parameters"."installment_minimum_threshold_cents" >= 0
    AND coalesce("tax_parameters"."prior_turnover_cents", 0) >= 0 AND coalesce("tax_parameters"."quota_base_first_cents", 0) >= 0
    AND coalesce("tax_parameters"."quota_base_rest_cents", 0) >= 0
    AND length(btrim("tax_parameters"."legal_basis")) > 0)
);
--> statement-breakpoint
CREATE TABLE "tax_reserve_movements" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"reserve_id" uuid NOT NULL,
	"return_id" uuid NOT NULL,
	"amount_cents" bigint NOT NULL,
	"deferred_cents" bigint NOT NULL,
	CONSTRAINT "tax_reserve_movements_valid" CHECK ("tax_reserve_movements"."amount_cents" > 0 AND "tax_reserve_movements"."deferred_cents" >= 0)
);
--> statement-breakpoint
CREATE TABLE "tax_reserves" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"kind" varchar(24) NOT NULL,
	"origin_year" smallint NOT NULL,
	"limit_year" smallint,
	"amount_cents" bigint NOT NULL,
	"deferred_cents" bigint NOT NULL,
	"description" varchar(240) NOT NULL,
	"return_id" uuid,
	"status" varchar(12) DEFAULT 'activa' NOT NULL,
	"reviewed_by" uuid,
	"reviewed_at" timestamp with time zone,
	"review_reason" varchar(500),
	CONSTRAINT "tax_reserves_company_id_unique" UNIQUE("company_id","id"),
	CONSTRAINT "tax_reserves_valid" CHECK ("tax_reserves"."version" > 0 AND "tax_reserves"."origin_year" BETWEEN 1990 AND 2099
    AND "tax_reserves"."kind" IN ('base_negativa', 'deduccion', 'nivelacion', 'capitalizacion', 'capitalizacion_pendiente', 'temporaria_deducible', 'temporaria_imponible')
    AND ("tax_reserves"."limit_year" IS NULL OR "tax_reserves"."limit_year" >= "tax_reserves"."origin_year")
    AND ("tax_reserves"."kind" <> 'nivelacion' OR "tax_reserves"."limit_year" IS NOT NULL)
    AND "tax_reserves"."amount_cents" > 0 AND "tax_reserves"."deferred_cents" BETWEEN 0 AND "tax_reserves"."amount_cents"
    AND length(btrim("tax_reserves"."description")) > 0),
	CONSTRAINT "tax_reserves_review" CHECK (("tax_reserves"."status" = 'activa' AND "tax_reserves"."reviewed_by" IS NULL)
    OR ("tax_reserves"."status" = 'anulada' AND "tax_reserves"."return_id" IS NULL AND "tax_reserves"."reviewed_by" IS NOT NULL AND "tax_reserves"."reviewed_at" IS NOT NULL AND "tax_reserves"."review_reason" IS NOT NULL))
);
--> statement-breakpoint
ALTER TABLE "corporate_tax_returns" ADD CONSTRAINT "corporate_tax_returns_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "corporate_tax_returns" ADD CONSTRAINT "corporate_tax_returns_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "corporate_tax_returns" ADD CONSTRAINT "corporate_tax_returns_filed_by_users_id_fk" FOREIGN KEY ("filed_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "corporate_tax_returns" ADD CONSTRAINT "corporate_tax_returns_voided_by_users_id_fk" FOREIGN KEY ("voided_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "corporate_tax_returns" ADD CONSTRAINT "corporate_tax_returns_entry_fk" FOREIGN KEY ("company_id","entry_id") REFERENCES "public"."journal_entries"("company_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "corporate_tax_returns" ADD CONSTRAINT "corporate_tax_returns_payment_fk" FOREIGN KEY ("company_id","payment_entry_id") REFERENCES "public"."journal_entries"("company_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tax_adjustments" ADD CONSTRAINT "tax_adjustments_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tax_adjustments" ADD CONSTRAINT "tax_adjustments_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tax_adjustments" ADD CONSTRAINT "tax_adjustments_reviewed_by_users_id_fk" FOREIGN KEY ("reviewed_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tax_adjustments" ADD CONSTRAINT "tax_adjustments_reserve_fk" FOREIGN KEY ("company_id","reserve_id") REFERENCES "public"."tax_reserves"("company_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tax_parameters" ADD CONSTRAINT "tax_parameters_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tax_parameters" ADD CONSTRAINT "tax_parameters_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tax_parameters" ADD CONSTRAINT "tax_parameters_updated_by_users_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tax_reserve_movements" ADD CONSTRAINT "tax_reserve_movements_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tax_reserve_movements" ADD CONSTRAINT "tax_reserve_movements_reserve_fk" FOREIGN KEY ("company_id","reserve_id") REFERENCES "public"."tax_reserves"("company_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tax_reserve_movements" ADD CONSTRAINT "tax_reserve_movements_return_fk" FOREIGN KEY ("company_id","return_id") REFERENCES "public"."corporate_tax_returns"("company_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tax_reserves" ADD CONSTRAINT "tax_reserves_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tax_reserves" ADD CONSTRAINT "tax_reserves_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tax_reserves" ADD CONSTRAINT "tax_reserves_reviewed_by_users_id_fk" FOREIGN KEY ("reviewed_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tax_reserves" ADD CONSTRAINT "tax_reserves_return_fk" FOREIGN KEY ("company_id","return_id") REFERENCES "public"."corporate_tax_returns"("company_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "corporate_tax_returns_live_unique" ON "corporate_tax_returns" USING btree ("company_id","model","year","period") WHERE status <> 'anulado';--> statement-breakpoint
CREATE INDEX "tax_adjustments_company_date_idx" ON "tax_adjustments" USING btree ("company_id","accrual_date");--> statement-breakpoint
CREATE UNIQUE INDEX "tax_parameters_company_year_unique" ON "tax_parameters" USING btree ("company_id","year");--> statement-breakpoint
CREATE INDEX "tax_reserve_movements_reserve_idx" ON "tax_reserve_movements" USING btree ("company_id","reserve_id");--> statement-breakpoint
CREATE INDEX "tax_reserve_movements_return_idx" ON "tax_reserve_movements" USING btree ("company_id","return_id");--> statement-breakpoint
CREATE INDEX "tax_reserves_company_kind_idx" ON "tax_reserves" USING btree ("company_id","kind","origin_year");--> statement-breakpoint
-- A mano (drizzle-kit no genera funciones ni triggers).
-- Un 200 o un 202 cerrado no cambia de contenido: solo se presenta o se anula.
-- Presentado, solo se anota su pago, una vez. Anulado, nada.
CREATE FUNCTION erp_corporate_tax_return_inmutable() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  v_libres text[] := CASE OLD.status
    WHEN 'revisado' THEN '{status,version,filed_by,filed_date,receipt,voided_by,voided_at,void_reason}'::text[]
    ELSE '{version,payment_entry_id}'::text[] END;
BEGIN
  IF OLD.status = 'anulado'
     OR (OLD.status = 'presentado' AND (TG_OP = 'DELETE' OR OLD.payment_entry_id IS NOT NULL))
     OR (TG_OP = 'UPDATE' AND to_jsonb(NEW) - v_libres IS DISTINCT FROM to_jsonb(OLD) - v_libres) THEN
    RAISE EXCEPTION 'El modelo % de % % no admite ese cambio', OLD.model, OLD.year, OLD.period
      USING ERRCODE = 'restrict_violation', CONSTRAINT = 'corporate_tax_returns_inmutable';
  END IF;
  RETURN CASE TG_OP WHEN 'DELETE' THEN OLD ELSE NEW END;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER corporate_tax_returns_inmutable
  BEFORE UPDATE OR DELETE ON corporate_tax_returns
  FOR EACH ROW EXECUTE FUNCTION erp_corporate_tax_return_inmutable();
