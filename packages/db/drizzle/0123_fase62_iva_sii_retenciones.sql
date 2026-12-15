ALTER TYPE "public"."journal_entry_source" ADD VALUE 'liquidacion_iva';--> statement-breakpoint
ALTER TYPE "public"."journal_entry_source" ADD VALUE 'pago_impuesto';--> statement-breakpoint
CREATE TABLE "invoice_tax_data" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"contact_id" uuid NOT NULL,
	"invoice_id" uuid NOT NULL,
	"treatment" varchar(28) NOT NULL,
	"operation_date" date,
	"registration_date" date,
	"investment_good" boolean DEFAULT false NOT NULL,
	"updated_by" uuid NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "invoice_tax_data_valid" CHECK ("invoice_tax_data"."version" > 0 AND "invoice_tax_data"."treatment" IN ('sujeto', 'isp', 'intracomunitaria_bienes', 'intracomunitaria_servicios', 'exento', 'no_sujeto'))
);
--> statement-breakpoint
CREATE TABLE "tax_regimes" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"year" smallint NOT NULL,
	"regime" varchar(12) NOT NULL,
	"sii" boolean NOT NULL,
	"monthly_refund" boolean DEFAULT false NOT NULL,
	"prorata_bps" integer NOT NULL,
	"final_prorata_bps" integer,
	"opening_credit_cents" bigint DEFAULT 0 NOT NULL,
	"large_company_threshold_cents" bigint NOT NULL,
	"prior_volume_cents" bigint,
	"m347_threshold_cents" bigint NOT NULL,
	"sii_business_days" smallint NOT NULL,
	"sii_cap_day" smallint NOT NULL,
	"holidays" jsonb NOT NULL,
	"calendar" jsonb NOT NULL,
	"legal_basis" varchar(240) NOT NULL,
	"updated_by" uuid NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "tax_regimes_valid" CHECK ("tax_regimes"."version" > 0 AND "tax_regimes"."year" BETWEEN 2000 AND 2099
    AND "tax_regimes"."regime" IN ('pyme', 'gran_empresa') AND ("tax_regimes"."sii" OR NOT "tax_regimes"."monthly_refund")
    AND "tax_regimes"."prorata_bps" BETWEEN 0 AND 10000 AND ("tax_regimes"."final_prorata_bps" IS NULL OR "tax_regimes"."final_prorata_bps" BETWEEN 0 AND 10000)
    AND "tax_regimes"."opening_credit_cents" >= 0 AND "tax_regimes"."large_company_threshold_cents" >= 0 AND "tax_regimes"."m347_threshold_cents" >= 0
    AND ("tax_regimes"."prior_volume_cents" IS NULL OR "tax_regimes"."prior_volume_cents" >= 0)
    AND "tax_regimes"."sii_business_days" BETWEEN 1 AND 60 AND "tax_regimes"."sii_cap_day" BETWEEN 1 AND 28
    AND length(btrim("tax_regimes"."legal_basis")) > 0)
);
--> statement-breakpoint
CREATE TABLE "tax_returns" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"model" varchar(3) NOT NULL,
	"period" varchar(8) NOT NULL,
	"start_date" date NOT NULL,
	"end_date" date NOT NULL,
	"sequence" smallint DEFAULT 1 NOT NULL,
	"rectifies_id" uuid,
	"status" varchar(12) NOT NULL,
	"reopen_reason" varchar(500),
	"content" text,
	"sha256" varchar(64),
	"due_cents" bigint,
	"mismatch_reason" varchar(500),
	"closed_by" uuid,
	"closed_at" timestamp with time zone,
	"settlement_entry_id" uuid,
	"filed_by" uuid,
	"filed_date" date,
	"receipt" varchar(60),
	"payment_entry_id" uuid,
	CONSTRAINT "tax_returns_company_id_unique" UNIQUE("company_id","id"),
	CONSTRAINT "tax_returns_valid" CHECK ("tax_returns"."version" > 0 AND "tax_returns"."sequence" > 0 AND "tax_returns"."end_date" > "tax_returns"."start_date"
    AND "tax_returns"."model" IN ('303', '349', '111', '115', '123', '390', '347', '190', '180', '193')
    AND ("tax_returns"."sequence" = 1) = ("tax_returns"."rectifies_id" IS NULL)),
	CONSTRAINT "tax_returns_status" CHECK (("tax_returns"."status" = 'borrador' AND "tax_returns"."content" IS NULL AND "tax_returns"."sha256" IS NULL AND "tax_returns"."due_cents" IS NULL
      AND "tax_returns"."closed_by" IS NULL AND "tax_returns"."settlement_entry_id" IS NULL AND "tax_returns"."filed_by" IS NULL AND "tax_returns"."reopen_reason" IS NOT NULL)
    OR ("tax_returns"."status" IN ('revisado', 'presentado') AND "tax_returns"."content" IS NOT NULL AND "tax_returns"."due_cents" IS NOT NULL
      AND "tax_returns"."sha256" IS NOT NULL AND "tax_returns"."sha256" = encode(sha256(convert_to("tax_returns"."content", 'UTF8')), 'hex')
      AND "tax_returns"."closed_by" IS NOT NULL AND "tax_returns"."closed_at" IS NOT NULL)),
	CONSTRAINT "tax_returns_filed" CHECK (("tax_returns"."status" = 'presentado' AND "tax_returns"."filed_by" IS NOT NULL AND "tax_returns"."filed_date" IS NOT NULL AND "tax_returns"."receipt" IS NOT NULL AND "tax_returns"."filed_by" <> "tax_returns"."closed_by")
    OR ("tax_returns"."status" <> 'presentado' AND "tax_returns"."filed_by" IS NULL AND "tax_returns"."filed_date" IS NULL AND "tax_returns"."receipt" IS NULL AND "tax_returns"."payment_entry_id" IS NULL))
);
--> statement-breakpoint
CREATE TABLE "tax_withholdings" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"model" varchar(3) NOT NULL,
	"perception_key" varchar(12) NOT NULL,
	"accrual_date" date NOT NULL,
	"contact_id" uuid,
	"invoice_id" uuid,
	"recipients" integer DEFAULT 1 NOT NULL,
	"base_cents" bigint NOT NULL,
	"withheld_cents" bigint NOT NULL,
	"reference" varchar(240) NOT NULL,
	"status" varchar(12) DEFAULT 'activa' NOT NULL,
	"cancelled_by" uuid,
	"cancelled_at" timestamp with time zone,
	"cancel_reason" varchar(500),
	CONSTRAINT "tax_withholdings_valid" CHECK ("tax_withholdings"."version" > 0 AND "tax_withholdings"."recipients" > 0 AND "tax_withholdings"."base_cents" <> 0
    AND (("tax_withholdings"."model" = '111' AND "tax_withholdings"."perception_key" IN ('trabajo', 'profesional', 'premio'))
      OR ("tax_withholdings"."model" = '115' AND "tax_withholdings"."perception_key" = 'alquiler') OR ("tax_withholdings"."model" = '123' AND "tax_withholdings"."perception_key" = 'capital'))
    AND abs("tax_withholdings"."withheld_cents") <= abs("tax_withholdings"."base_cents") AND "tax_withholdings"."withheld_cents" * sign("tax_withholdings"."base_cents") >= 0
    AND ("tax_withholdings"."contact_id" IS NOT NULL OR ("tax_withholdings"."invoice_id" IS NULL AND "tax_withholdings"."perception_key" = 'trabajo'))),
	CONSTRAINT "tax_withholdings_cancel" CHECK (("tax_withholdings"."status" = 'activa' AND "tax_withholdings"."cancelled_by" IS NULL)
    OR ("tax_withholdings"."status" = 'anulada' AND "tax_withholdings"."cancelled_by" IS NOT NULL AND "tax_withholdings"."cancelled_at" IS NOT NULL AND "tax_withholdings"."cancel_reason" IS NOT NULL))
);
--> statement-breakpoint
ALTER TABLE "invoice_tax_data" ADD CONSTRAINT "invoice_tax_data_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "invoice_tax_data" ADD CONSTRAINT "invoice_tax_data_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "invoice_tax_data" ADD CONSTRAINT "invoice_tax_data_updated_by_users_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "invoice_tax_data" ADD CONSTRAINT "invoice_tax_data_invoice_fk" FOREIGN KEY ("company_id","contact_id","invoice_id") REFERENCES "public"."invoices"("company_id","contact_id","id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "tax_regimes" ADD CONSTRAINT "tax_regimes_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tax_regimes" ADD CONSTRAINT "tax_regimes_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tax_regimes" ADD CONSTRAINT "tax_regimes_updated_by_users_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tax_returns" ADD CONSTRAINT "tax_returns_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tax_returns" ADD CONSTRAINT "tax_returns_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tax_returns" ADD CONSTRAINT "tax_returns_closed_by_users_id_fk" FOREIGN KEY ("closed_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tax_returns" ADD CONSTRAINT "tax_returns_filed_by_users_id_fk" FOREIGN KEY ("filed_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tax_returns" ADD CONSTRAINT "tax_returns_rectifies_fk" FOREIGN KEY ("company_id","rectifies_id") REFERENCES "public"."tax_returns"("company_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tax_returns" ADD CONSTRAINT "tax_returns_settlement_fk" FOREIGN KEY ("company_id","settlement_entry_id") REFERENCES "public"."journal_entries"("company_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tax_returns" ADD CONSTRAINT "tax_returns_payment_fk" FOREIGN KEY ("company_id","payment_entry_id") REFERENCES "public"."journal_entries"("company_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tax_withholdings" ADD CONSTRAINT "tax_withholdings_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tax_withholdings" ADD CONSTRAINT "tax_withholdings_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tax_withholdings" ADD CONSTRAINT "tax_withholdings_cancelled_by_users_id_fk" FOREIGN KEY ("cancelled_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tax_withholdings" ADD CONSTRAINT "tax_withholdings_contact_fk" FOREIGN KEY ("company_id","contact_id") REFERENCES "public"."contacts"("company_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tax_withholdings" ADD CONSTRAINT "tax_withholdings_invoice_fk" FOREIGN KEY ("company_id","contact_id","invoice_id") REFERENCES "public"."invoices"("company_id","contact_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "invoice_tax_data_invoice_unique" ON "invoice_tax_data" USING btree ("company_id","invoice_id");--> statement-breakpoint
CREATE UNIQUE INDEX "tax_regimes_company_year_unique" ON "tax_regimes" USING btree ("company_id","year");--> statement-breakpoint
CREATE UNIQUE INDEX "tax_returns_sequence_unique" ON "tax_returns" USING btree ("company_id","model","period","sequence");--> statement-breakpoint
CREATE INDEX "tax_returns_company_model_end_idx" ON "tax_returns" USING btree ("company_id","model","end_date");--> statement-breakpoint
CREATE UNIQUE INDEX "tax_withholdings_invoice_unique" ON "tax_withholdings" USING btree ("company_id","invoice_id") WHERE invoice_id IS NOT NULL AND status = 'activa';--> statement-breakpoint
CREATE INDEX "tax_withholdings_company_model_date_idx" ON "tax_withholdings" USING btree ("company_id","model","accrual_date");--> statement-breakpoint
-- A mano (drizzle-kit no genera funciones ni triggers).
-- Fecha que sitúa una factura en un periodo de IVA: devengo en emitidas y
-- autoliquidadas, registro en las demás recibidas. Igual que `fechaIva`.
CREATE FUNCTION erp_fecha_iva(p_venta boolean, p_isp boolean, p_expedicion date, p_operacion date, p_registro date)
RETURNS date LANGUAGE sql IMMUTABLE AS $$
  SELECT coalesce(CASE WHEN p_venta OR p_isp THEN p_operacion ELSE p_registro END, p_expedicion)
$$;
--> statement-breakpoint
-- Un 303 cerrado bloquea su periodo: ninguna factura entra, sale ni cambia de
-- importe en él. Solo se levanta al abrir una rectificativa del modelo.
-- El bloqueo consultivo compartido serializa con el cierre del modelo.
CREATE FUNCTION erp_invoice_periodo_iva() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  v_antes boolean := false;
  v_ahora boolean := NEW.deleted_at IS NULL AND NEW.status::text IN ('aprobada', 'pagada', 'rectificada');
  v_operacion date;
  v_registro date;
  v_fechas date[] := '{}';
  v_periodo text;
BEGIN
  IF TG_OP = 'UPDATE' THEN
    v_antes := OLD.deleted_at IS NULL AND OLD.status::text IN ('aprobada', 'pagada', 'rectificada');
    IF v_antes AND v_ahora AND (OLD.kind, OLD.contact_id, OLD.issue_date, OLD.isp, OLD.base_amount, OLD.vat_amount, OLD.total_amount)
       IS NOT DISTINCT FROM (NEW.kind, NEW.contact_id, NEW.issue_date, NEW.isp, NEW.base_amount, NEW.vat_amount, NEW.total_amount) THEN
      RETURN NEW;
    END IF;
  END IF;
  IF NOT v_antes AND NOT v_ahora THEN
    RETURN NEW;
  END IF;
  PERFORM pg_advisory_xact_lock_shared(hashtext('iva:' || NEW.company_id));
  SELECT operation_date, registration_date INTO v_operacion, v_registro
    FROM invoice_tax_data WHERE company_id = NEW.company_id AND invoice_id = NEW.id;
  IF v_ahora THEN
    v_fechas := v_fechas || erp_fecha_iva(NEW.kind = 'venta', NEW.isp, NEW.issue_date, v_operacion, v_registro);
  END IF;
  IF v_antes THEN
    v_fechas := v_fechas || erp_fecha_iva(OLD.kind = 'venta', OLD.isp, OLD.issue_date, v_operacion, v_registro);
  END IF;
  SELECT r.period INTO v_periodo
    FROM tax_returns r
   WHERE r.company_id = NEW.company_id AND r.model = '303' AND r.status <> 'borrador'
     AND EXISTS (SELECT 1 FROM unnest(v_fechas) f WHERE f BETWEEN r.start_date AND r.end_date)
     AND NOT EXISTS (SELECT 1 FROM tax_returns s
                      WHERE s.company_id = r.company_id AND s.model = r.model AND s.period = r.period
                        AND s.sequence > r.sequence)
   LIMIT 1;
  IF v_periodo IS NOT NULL THEN
    RAISE EXCEPTION 'El 303 de % está cerrado: rectifícalo antes de cambiar facturas de ese periodo', v_periodo
      USING ERRCODE = 'restrict_violation', CONSTRAINT = 'invoices_periodo_iva_cerrado';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER invoices_periodo_iva
  BEFORE INSERT OR UPDATE ON invoices
  FOR EACH ROW EXECUTE FUNCTION erp_invoice_periodo_iva();
--> statement-breakpoint
-- Una declaración presentada es inmutable; solo se anota su pago, una vez.
CREATE FUNCTION erp_tax_return_inmutable() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.status = 'presentado' AND (TG_OP = 'DELETE' OR OLD.payment_entry_id IS NOT NULL
     OR to_jsonb(NEW) - '{payment_entry_id,version}'::text[] IS DISTINCT FROM to_jsonb(OLD) - '{payment_entry_id,version}'::text[]) THEN
    RAISE EXCEPTION 'La declaración % de % ya está presentada: se corrige con una rectificativa', OLD.model, OLD.period
      USING ERRCODE = 'restrict_violation', CONSTRAINT = 'tax_returns_presentada';
  END IF;
  RETURN CASE TG_OP WHEN 'DELETE' THEN OLD ELSE NEW END;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER tax_returns_inmutable
  BEFORE UPDATE OR DELETE ON tax_returns
  FOR EACH ROW EXECUTE FUNCTION erp_tax_return_inmutable();
