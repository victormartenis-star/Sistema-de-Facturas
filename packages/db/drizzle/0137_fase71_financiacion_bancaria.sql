ALTER TYPE "public"."journal_entry_source" ADD VALUE 'financiacion';--> statement-breakpoint
-- Manual (Fase 71): claves compuestas antes de las FK que las referencian.
ALTER TABLE "bank_guarantee_lines" ADD CONSTRAINT "bank_guarantee_lines_company_id_unique" UNIQUE("company_id","id");--> statement-breakpoint
ALTER TABLE "credit_lines" ADD CONSTRAINT "credit_lines_company_id_unique" UNIQUE("company_id","id");--> statement-breakpoint
CREATE TABLE "bank_facilities" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"kind" varchar(10) NOT NULL,
	"reference" varchar(60) NOT NULL,
	"entity" varchar(120) NOT NULL,
	"entity_code" varchar(4),
	"credit_line_id" uuid,
	"lease_id" uuid,
	"guarantee_line_id" uuid,
	"limit_cents" bigint,
	"drawn_cents" bigint,
	"drawn_on" date,
	"rate_bp" integer,
	"start_date" date,
	"maturity_date" date,
	"term_months" integer,
	"installment_cents" bigint,
	"opening_fee_bp" integer DEFAULT 0 NOT NULL,
	"study_fee_cents" bigint DEFAULT 0 NOT NULL,
	"unused_fee_bp" integer DEFAULT 0 NOT NULL,
	"status" varchar(10) DEFAULT 'activa' NOT NULL,
	"cancelled_on" date,
	"cancel_reason" varchar(500),
	"created_by" uuid NOT NULL,
	CONSTRAINT "bank_facilities_company_id_unique" UNIQUE("company_id","id"),
	CONSTRAINT "bank_facilities_valid" CHECK ("bank_facilities"."version" > 0 AND length(btrim("bank_facilities"."reference")) > 0 AND length(btrim("bank_facilities"."entity")) > 0
    AND ("bank_facilities"."entity_code" IS NULL OR "bank_facilities"."entity_code" ~ '^[0-9]{4}$')
    AND "bank_facilities"."opening_fee_bp" BETWEEN 0 AND 2000 AND "bank_facilities"."unused_fee_bp" BETWEEN 0 AND 2000
    AND "bank_facilities"."study_fee_cents" >= 0
    AND ("bank_facilities"."rate_bp" IS NULL OR "bank_facilities"."rate_bp" BETWEEN 0 AND 10000)),
	CONSTRAINT "bank_facilities_kind" CHECK (("bank_facilities"."kind" IN ('poliza', 'leasing', 'avales')
      AND ("bank_facilities"."kind" = 'poliza') = ("bank_facilities"."credit_line_id" IS NOT NULL)
      AND ("bank_facilities"."kind" = 'leasing') = ("bank_facilities"."lease_id" IS NOT NULL)
      AND ("bank_facilities"."kind" = 'avales') = ("bank_facilities"."guarantee_line_id" IS NOT NULL)
      AND num_nonnulls("bank_facilities"."limit_cents", "bank_facilities"."drawn_cents", "bank_facilities"."drawn_on", "bank_facilities"."rate_bp", "bank_facilities"."start_date",
        "bank_facilities"."maturity_date", "bank_facilities"."term_months", "bank_facilities"."installment_cents") = 0)
    OR (num_nonnulls("bank_facilities"."credit_line_id", "bank_facilities"."lease_id", "bank_facilities"."guarantee_line_id") = 0
      AND num_nulls("bank_facilities"."limit_cents", "bank_facilities"."rate_bp", "bank_facilities"."start_date", "bank_facilities"."maturity_date") = 0
      AND "bank_facilities"."limit_cents" > 0 AND "bank_facilities"."maturity_date" > "bank_facilities"."start_date"
      AND (("bank_facilities"."kind" = 'prestamo' AND num_nonnulls("bank_facilities"."drawn_cents", "bank_facilities"."drawn_on") = 0
          AND num_nulls("bank_facilities"."term_months", "bank_facilities"."installment_cents") = 0
          AND "bank_facilities"."term_months" BETWEEN 1 AND 360 AND "bank_facilities"."installment_cents" > 0)
        OR ("bank_facilities"."kind" IN ('confirming', 'factoring', 'descuento')
          AND num_nonnulls("bank_facilities"."term_months", "bank_facilities"."installment_cents") = 0
          AND num_nulls("bank_facilities"."drawn_cents", "bank_facilities"."drawn_on") = 0
          AND "bank_facilities"."drawn_cents" BETWEEN 0 AND "bank_facilities"."limit_cents")))),
	CONSTRAINT "bank_facilities_status" CHECK (("bank_facilities"."status" = 'activa' AND "bank_facilities"."cancelled_on" IS NULL AND "bank_facilities"."cancel_reason" IS NULL)
    OR ("bank_facilities"."status" = 'cancelada' AND "bank_facilities"."cancelled_on" IS NOT NULL AND length(btrim("bank_facilities"."cancel_reason")) > 0))
);--> statement-breakpoint
CREATE TABLE "bank_facility_balances" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"facility_id" uuid NOT NULL,
	"sequence" integer GENERATED ALWAYS AS IDENTITY (sequence name "bank_facility_balances_sequence_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"balance_date" date NOT NULL,
	"limit_cents" bigint NOT NULL,
	"drawn_cents" bigint NOT NULL,
	CONSTRAINT "bank_facility_balances_valid" CHECK ("bank_facility_balances"."limit_cents" > 0 AND "bank_facility_balances"."drawn_cents" BETWEEN 0 AND "bank_facility_balances"."limit_cents")
);--> statement-breakpoint
CREATE TABLE "cash_investments" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"reference" varchar(60) NOT NULL,
	"kind" varchar(20) NOT NULL,
	"entity" varchar(120) NOT NULL,
	"principal_cents" bigint NOT NULL,
	"rate_bp" integer NOT NULL,
	"start_date" date NOT NULL,
	"maturity_date" date NOT NULL,
	"notes" varchar(500),
	"status" varchar(10) DEFAULT 'propuesta' NOT NULL,
	"created_by" uuid NOT NULL,
	"reviewed_by" uuid,
	"reviewed_at" timestamp with time zone,
	"review_reason" varchar(500),
	"entry_id" uuid,
	"settled_on" date,
	"interest_cents" bigint,
	"withholding_cents" bigint,
	"settlement_entry_id" uuid,
	"cancel_reason" varchar(500),
	CONSTRAINT "cash_investments_valid" CHECK ("cash_investments"."version" > 0 AND length(btrim("cash_investments"."reference")) > 0 AND length(btrim("cash_investments"."entity")) > 0
    AND "cash_investments"."kind" IN ('deposito', 'cuenta_remunerada', 'letras')
    AND "cash_investments"."principal_cents" > 0 AND "cash_investments"."rate_bp" BETWEEN 0 AND 10000
    AND "cash_investments"."maturity_date" > "cash_investments"."start_date" AND "cash_investments"."maturity_date" <= "cash_investments"."start_date" + interval '1 year'),
	CONSTRAINT "cash_investments_review" CHECK (("cash_investments"."status" = 'propuesta') = ("cash_investments"."reviewed_by" IS NULL)
    AND ("cash_investments"."reviewed_by" IS NULL) = ("cash_investments"."reviewed_at" IS NULL)
    AND ("cash_investments"."reviewed_by" IS NULL OR "cash_investments"."reviewed_by" <> "cash_investments"."created_by")),
	CONSTRAINT "cash_investments_status" CHECK ("cash_investments"."status" IN ('propuesta', 'vigente', 'rechazada', 'liquidada', 'anulada')
    AND ("cash_investments"."status" IN ('propuesta', 'rechazada')) = ("cash_investments"."entry_id" IS NULL)
    AND ("cash_investments"."status" <> 'rechazada' OR "cash_investments"."review_reason" IS NOT NULL)
    AND ("cash_investments"."status" = 'anulada') = ("cash_investments"."cancel_reason" IS NOT NULL)
    AND (("cash_investments"."status" = 'liquidada' AND num_nulls("cash_investments"."settled_on", "cash_investments"."interest_cents", "cash_investments"."withholding_cents", "cash_investments"."settlement_entry_id") = 0
        AND "cash_investments"."settled_on" >= "cash_investments"."start_date" AND "cash_investments"."interest_cents" >= 0
        AND "cash_investments"."withholding_cents" BETWEEN 0 AND "cash_investments"."interest_cents")
      OR ("cash_investments"."status" <> 'liquidada' AND num_nonnulls("cash_investments"."settled_on", "cash_investments"."interest_cents", "cash_investments"."withholding_cents", "cash_investments"."settlement_entry_id") = 0)))
);--> statement-breakpoint
CREATE TABLE "cirbe_imports" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"sequence" integer NOT NULL,
	"report_date" date NOT NULL,
	"file_name" varchar(200),
	"tolerance_cents" bigint NOT NULL,
	"lines" jsonb NOT NULL,
	"created_by" uuid NOT NULL,
	CONSTRAINT "cirbe_imports_company_id_unique" UNIQUE("company_id","id"),
	CONSTRAINT "cirbe_imports_valid" CHECK ("cirbe_imports"."sequence" > 0 AND "cirbe_imports"."tolerance_cents" >= 0 AND jsonb_typeof("cirbe_imports"."lines") = 'array')
);--> statement-breakpoint
CREATE TABLE "covenant_tests" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"covenant_id" uuid NOT NULL,
	"sequence" integer GENERATED ALWAYS AS IDENTITY (sequence name "covenant_tests_sequence_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"test_date" date NOT NULL,
	"source" varchar(8) NOT NULL,
	"threshold" bigint NOT NULL,
	"numerator_cents" bigint,
	"denominator_cents" bigint,
	"value" bigint,
	"headroom_bp" bigint,
	"result" varchar(10) NOT NULL,
	"reason" varchar(240),
	"created_by" uuid,
	CONSTRAINT "covenant_tests_valid" CHECK ("covenant_tests"."sequence" > 0 AND "covenant_tests"."source" IN ('cierre', 'manual')
    AND "covenant_tests"."result" IN ('cumple', 'en_riesgo', 'incumplido', 'sin_datos')
    AND ("covenant_tests"."result" = 'sin_datos') = ("covenant_tests"."numerator_cents" IS NULL)
    AND ("covenant_tests"."numerator_cents" IS NULL) = ("covenant_tests"."denominator_cents" IS NULL)
    AND ("covenant_tests"."result" <> 'sin_datos' OR "covenant_tests"."reason" IS NOT NULL))
);--> statement-breakpoint
CREATE TABLE "covenants" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"name" varchar(120) NOT NULL,
	"entity" varchar(120) NOT NULL,
	"facility_id" uuid,
	"metric" varchar(20) NOT NULL,
	"threshold" bigint NOT NULL,
	"recurring_ebitda" boolean DEFAULT false NOT NULL,
	"start_date" date NOT NULL,
	"end_date" date,
	"status" varchar(10) DEFAULT 'vigente' NOT NULL,
	"close_reason" varchar(500),
	"created_by" uuid NOT NULL,
	CONSTRAINT "covenants_company_id_unique" UNIQUE("company_id","id"),
	CONSTRAINT "covenants_valid" CHECK ("covenants"."version" > 0 AND length(btrim("covenants"."name")) > 0 AND length(btrim("covenants"."entity")) > 0
    AND "covenants"."metric" IN ('dfn_ebitda', 'endeudamiento', 'autonomia', 'cobertura_intereses',
      'liquidez_general', 'fondos_propios')
    AND "covenants"."threshold" > 0
    AND ("covenants"."end_date" IS NULL OR "covenants"."end_date" >= "covenants"."start_date")
    AND (("covenants"."status" = 'vigente' AND "covenants"."close_reason" IS NULL)
      OR ("covenants"."status" = 'baja' AND length(btrim("covenants"."close_reason")) > 0)))
);--> statement-breakpoint
CREATE TABLE "loan_schedules" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"facility_id" uuid NOT NULL,
	"number" smallint NOT NULL,
	"due_date" date NOT NULL,
	"amount_cents" bigint NOT NULL,
	"interest_cents" bigint NOT NULL,
	"principal_cents" bigint NOT NULL,
	"outstanding_cents" bigint NOT NULL,
	CONSTRAINT "loan_schedules_valid" CHECK ("loan_schedules"."number" > 0 AND "loan_schedules"."interest_cents" >= 0 AND "loan_schedules"."principal_cents" >= 0
    AND "loan_schedules"."outstanding_cents" >= 0 AND "loan_schedules"."amount_cents" = "loan_schedules"."interest_cents" + "loan_schedules"."principal_cents")
);--> statement-breakpoint
ALTER TABLE "bank_facilities" ADD CONSTRAINT "bank_facilities_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bank_facilities" ADD CONSTRAINT "bank_facilities_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bank_facilities" ADD CONSTRAINT "bank_facilities_credit_line_fk" FOREIGN KEY ("company_id","credit_line_id") REFERENCES "public"."credit_lines"("company_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bank_facilities" ADD CONSTRAINT "bank_facilities_lease_fk" FOREIGN KEY ("company_id","lease_id") REFERENCES "public"."equipment_leases"("company_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bank_facilities" ADD CONSTRAINT "bank_facilities_guarantee_line_fk" FOREIGN KEY ("company_id","guarantee_line_id") REFERENCES "public"."bank_guarantee_lines"("company_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bank_facility_balances" ADD CONSTRAINT "bank_facility_balances_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bank_facility_balances" ADD CONSTRAINT "bank_facility_balances_facility_fk" FOREIGN KEY ("company_id","facility_id") REFERENCES "public"."bank_facilities"("company_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cash_investments" ADD CONSTRAINT "cash_investments_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cash_investments" ADD CONSTRAINT "cash_investments_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cash_investments" ADD CONSTRAINT "cash_investments_reviewed_by_users_id_fk" FOREIGN KEY ("reviewed_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cash_investments" ADD CONSTRAINT "cash_investments_entry_fk" FOREIGN KEY ("company_id","entry_id") REFERENCES "public"."journal_entries"("company_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cash_investments" ADD CONSTRAINT "cash_investments_settlement_fk" FOREIGN KEY ("company_id","settlement_entry_id") REFERENCES "public"."journal_entries"("company_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cirbe_imports" ADD CONSTRAINT "cirbe_imports_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cirbe_imports" ADD CONSTRAINT "cirbe_imports_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "covenant_tests" ADD CONSTRAINT "covenant_tests_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "covenant_tests" ADD CONSTRAINT "covenant_tests_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "covenant_tests" ADD CONSTRAINT "covenant_tests_covenant_fk" FOREIGN KEY ("company_id","covenant_id") REFERENCES "public"."covenants"("company_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "covenants" ADD CONSTRAINT "covenants_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "covenants" ADD CONSTRAINT "covenants_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "covenants" ADD CONSTRAINT "covenants_facility_fk" FOREIGN KEY ("company_id","facility_id") REFERENCES "public"."bank_facilities"("company_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "loan_schedules" ADD CONSTRAINT "loan_schedules_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "loan_schedules" ADD CONSTRAINT "loan_schedules_facility_fk" FOREIGN KEY ("company_id","facility_id") REFERENCES "public"."bank_facilities"("company_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "bank_facilities_reference_unique" ON "bank_facilities" USING btree ("company_id","reference");--> statement-breakpoint
CREATE UNIQUE INDEX "bank_facilities_credit_line_unique" ON "bank_facilities" USING btree ("company_id","credit_line_id") WHERE credit_line_id IS NOT NULL AND status = 'activa';--> statement-breakpoint
CREATE UNIQUE INDEX "bank_facilities_lease_unique" ON "bank_facilities" USING btree ("company_id","lease_id") WHERE lease_id IS NOT NULL AND status = 'activa';--> statement-breakpoint
CREATE UNIQUE INDEX "bank_facilities_guarantee_line_unique" ON "bank_facilities" USING btree ("company_id","guarantee_line_id") WHERE guarantee_line_id IS NOT NULL AND status = 'activa';--> statement-breakpoint
CREATE INDEX "bank_facility_balances_date_idx" ON "bank_facility_balances" USING btree ("company_id","facility_id","balance_date");--> statement-breakpoint
CREATE UNIQUE INDEX "cash_investments_reference_unique" ON "cash_investments" USING btree ("company_id","reference");--> statement-breakpoint
CREATE INDEX "cash_investments_status_idx" ON "cash_investments" USING btree ("company_id","status","maturity_date");--> statement-breakpoint
CREATE UNIQUE INDEX "cirbe_imports_sequence_unique" ON "cirbe_imports" USING btree ("company_id","sequence");--> statement-breakpoint
CREATE INDEX "cirbe_imports_date_idx" ON "cirbe_imports" USING btree ("company_id","report_date");--> statement-breakpoint
CREATE UNIQUE INDEX "covenant_tests_sequence_unique" ON "covenant_tests" USING btree ("company_id","covenant_id","sequence");--> statement-breakpoint
CREATE UNIQUE INDEX "covenants_name_unique" ON "covenants" USING btree ("company_id","entity","name") WHERE status = 'vigente';--> statement-breakpoint
CREATE UNIQUE INDEX "loan_schedules_number_unique" ON "loan_schedules" USING btree ("company_id","facility_id","number");--> statement-breakpoint
-- Manual (Fase 71): una posición no se borra; activa admite cambios de sus
-- comisiones, código de entidad y, si el dispuesto se informa a mano, de sus
-- condiciones (versión +1); cancelada queda congelada.
CREATE FUNCTION erp_fase71_posicion() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  libres text[] := ARRAY['version', 'entity_code', 'opening_fee_bp', 'study_fee_cents',
    'unused_fee_bp', 'status', 'cancelled_on', 'cancel_reason'];
BEGIN
  IF TG_OP = 'UPDATE' AND OLD.kind IN ('confirming', 'factoring', 'descuento') THEN
    libres := libres || ARRAY['limit_cents', 'drawn_cents', 'drawn_on', 'rate_bp', 'maturity_date'];
  END IF;
  IF TG_OP = 'DELETE' OR OLD.status <> 'activa' OR NEW.version <> OLD.version + 1
     OR to_jsonb(NEW) - libres IS DISTINCT FROM to_jsonb(OLD) - libres THEN
    RAISE EXCEPTION 'La posición bancaria % no admite ese cambio', OLD.id
      USING ERRCODE = 'restrict_violation', CONSTRAINT = 'posicion_bancaria_circuito';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER bank_facilities_circuito
  BEFORE UPDATE OR DELETE ON bank_facilities
  FOR EACH ROW EXECUTE FUNCTION erp_fase71_posicion();
--> statement-breakpoint
-- Manual (Fase 71): un covenant no se borra ni cambia sus términos; solo se da
-- de baja (versión +1).
CREATE FUNCTION erp_fase71_covenant() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  libres text[] := ARRAY['version', 'status', 'end_date', 'close_reason'];
BEGIN
  IF TG_OP = 'DELETE' OR OLD.status <> 'vigente' OR NEW.status <> 'baja'
     OR NEW.version <> OLD.version + 1
     OR to_jsonb(NEW) - libres IS DISTINCT FROM to_jsonb(OLD) - libres THEN
    RAISE EXCEPTION 'El covenant % no admite ese cambio', OLD.id
      USING ERRCODE = 'restrict_violation', CONSTRAINT = 'covenant_circuito';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER covenants_circuito
  BEFORE UPDATE OR DELETE ON covenants
  FOR EACH ROW EXECUTE FUNCTION erp_fase71_covenant();
--> statement-breakpoint
-- Manual (Fase 71): una colocación no se borra ni cambia sus condiciones;
-- nace propuesta, pasa a vigente o rechazada, y vigente a liquidada o anulada.
-- Sus asientos son los que contabiliza la fase, no otros del diario.
CREATE FUNCTION erp_fase71_colocacion() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  libres text[];
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.status <> 'propuesta' OR NEW.version <> 1 THEN
      RAISE EXCEPTION 'Una colocación nace propuesta'
        USING ERRCODE = 'restrict_violation', CONSTRAINT = 'colocacion_circuito';
    END IF;
    RETURN NEW;
  END IF;
  IF TG_OP = 'UPDATE' AND OLD.status = 'propuesta' AND NEW.status IN ('vigente', 'rechazada') THEN
    libres := ARRAY['version', 'status', 'reviewed_by', 'reviewed_at', 'review_reason', 'entry_id'];
  ELSIF TG_OP = 'UPDATE' AND OLD.status = 'vigente' AND NEW.status = 'liquidada' THEN
    libres := ARRAY['version', 'status', 'settled_on', 'interest_cents', 'withholding_cents',
      'settlement_entry_id'];
  ELSIF TG_OP = 'UPDATE' AND OLD.status = 'vigente' AND NEW.status = 'anulada' THEN
    libres := ARRAY['version', 'status', 'cancel_reason'];
  END IF;
  IF libres IS NULL OR NEW.version <> OLD.version + 1
     OR to_jsonb(NEW) - libres IS DISTINCT FROM to_jsonb(OLD) - libres
     OR (NEW.status = 'vigente' AND NOT EXISTS (SELECT 1 FROM journal_entries e
       WHERE e.company_id = NEW.company_id AND e.id = NEW.entry_id
         AND e.source::text = 'financiacion' AND e.source_id = NEW.id))
     OR (NEW.status = 'liquidada' AND NOT EXISTS (SELECT 1 FROM journal_entries e
       WHERE e.company_id = NEW.company_id AND e.id = NEW.settlement_entry_id
         AND e.source::text = 'financiacion' AND e.id <> NEW.entry_id
         AND NOT EXISTS (SELECT 1 FROM cash_investments o
           WHERE o.company_id = NEW.company_id AND o.settlement_entry_id = e.id))) THEN
    RAISE EXCEPTION 'La colocación % no admite ese cambio', OLD.id
      USING ERRCODE = 'restrict_violation', CONSTRAINT = 'colocacion_circuito';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER cash_investments_circuito
  BEFORE INSERT OR UPDATE OR DELETE ON cash_investments
  FOR EACH ROW EXECUTE FUNCTION erp_fase71_colocacion();
--> statement-breakpoint
-- Manual (Fase 71): cuadros, dispuestos, pruebas de covenants e informes CIRBE
-- son registros: no se modifican ni se borran.
CREATE FUNCTION erp_fase71_inmutable() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'El registro % de % es inmutable', OLD.id, TG_TABLE_NAME
    USING ERRCODE = 'restrict_violation', CONSTRAINT = 'financiacion_inmutable';
END;
$$;
--> statement-breakpoint
CREATE TRIGGER loan_schedules_inmutable
  BEFORE UPDATE OR DELETE ON loan_schedules
  FOR EACH ROW EXECUTE FUNCTION erp_fase71_inmutable();
--> statement-breakpoint
CREATE TRIGGER bank_facility_balances_inmutable
  BEFORE UPDATE OR DELETE ON bank_facility_balances
  FOR EACH ROW EXECUTE FUNCTION erp_fase71_inmutable();
--> statement-breakpoint
CREATE TRIGGER covenant_tests_inmutable
  BEFORE UPDATE OR DELETE ON covenant_tests
  FOR EACH ROW EXECUTE FUNCTION erp_fase71_inmutable();
--> statement-breakpoint
CREATE TRIGGER cirbe_imports_inmutable
  BEFORE UPDATE OR DELETE ON cirbe_imports
  FOR EACH ROW EXECUTE FUNCTION erp_fase71_inmutable();
