CREATE TABLE "framework_agreements" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"code" varchar(30) NOT NULL,
	"contact_id" uuid NOT NULL,
	"family" varchar(60) NOT NULL,
	"start_date" date NOT NULL,
	"end_date" date NOT NULL,
	"payment_days" integer NOT NULL,
	"rappel_tiers" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"status" varchar(10) DEFAULT 'borrador' NOT NULL,
	"updated_by" uuid NOT NULL,
	"approved_by" uuid,
	"approved_at" timestamp with time zone,
	"cancelled_by" uuid,
	"cancelled_at" timestamp with time zone,
	"notes" text,
	CONSTRAINT "framework_agreements_company_id_unique" UNIQUE("company_id","id"),
	CONSTRAINT "framework_agreements_valid" CHECK ("framework_agreements"."version" > 0
    AND "framework_agreements"."status" IN ('borrador', 'vigente', 'cancelado')
    AND "framework_agreements"."start_date" <= "framework_agreements"."end_date"
    AND "framework_agreements"."payment_days" BETWEEN 0 AND 60
    AND jsonb_typeof("framework_agreements"."rappel_tiers") = 'array'
    AND ("framework_agreements"."approved_by" IS NULL) = ("framework_agreements"."approved_at" IS NULL)
    AND ("framework_agreements"."status" <> 'vigente' OR "framework_agreements"."approved_by" IS NOT NULL)
    AND ("framework_agreements"."status" <> 'borrador' OR "framework_agreements"."approved_by" IS NULL)
    AND ("framework_agreements"."approved_by" IS NULL OR "framework_agreements"."approved_by" <> "framework_agreements"."created_by")
    AND ("framework_agreements"."cancelled_by" IS NULL) = ("framework_agreements"."cancelled_at" IS NULL)
    AND ("framework_agreements"."status" = 'cancelado') = ("framework_agreements"."cancelled_by" IS NOT NULL))
);
--> statement-breakpoint
CREATE TABLE "price_bank_indices" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"series" varchar(40) NOT NULL,
	"period" char(7) NOT NULL,
	"value_milli" bigint NOT NULL,
	"source" varchar(200),
	"updated_by" uuid NOT NULL,
	CONSTRAINT "price_bank_indices_valid" CHECK ("price_bank_indices"."version" > 0
    AND "price_bank_indices"."series" ~ '^[a-z0-9_-]{2,40}$'
    AND "price_bank_indices"."period" ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'
    AND "price_bank_indices"."value_milli" > 0)
);
--> statement-breakpoint
CREATE TABLE "price_bank_items" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"source" varchar(12) NOT NULL,
	"source_ref" uuid,
	"project_id" uuid,
	"contact_id" uuid,
	"family" varchar(60),
	"zone" varchar(60),
	"unit" varchar(10) NOT NULL,
	"concept" varchar(500) NOT NULL,
	"concept_key" varchar(500) NOT NULL,
	"price_date" date NOT NULL,
	"unit_price_cents" bigint NOT NULL,
	"quantity_milli" bigint,
	"voided_by" uuid,
	"voided_at" timestamp with time zone,
	"void_reason" varchar(500),
	CONSTRAINT "price_bank_items_valid" CHECK ("price_bank_items"."version" > 0
    AND "price_bank_items"."source" IN ('comparativo', 'peticion', 'manual')
    AND ("price_bank_items"."source" = 'manual') = ("price_bank_items"."source_ref" IS NULL)
    AND "price_bank_items"."unit_price_cents" >= 0
    AND ("price_bank_items"."quantity_milli" IS NULL OR "price_bank_items"."quantity_milli" > 0)
    AND ("price_bank_items"."voided_at" IS NULL) = ("price_bank_items"."voided_by" IS NULL)
    AND ("price_bank_items"."voided_at" IS NULL) = ("price_bank_items"."void_reason" IS NULL))
);
--> statement-breakpoint
CREATE TABLE "procurement_exceptions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"lot_kind" varchar(12) NOT NULL,
	"lot_id" uuid NOT NULL,
	"kind" varchar(16) NOT NULL,
	"reason" text NOT NULL,
	"status" varchar(10) DEFAULT 'pendiente' NOT NULL,
	"decided_by" uuid,
	"decided_at" timestamp with time zone,
	"decision_note" varchar(1000),
	CONSTRAINT "procurement_exceptions_valid" CHECK ("procurement_exceptions"."version" > 0
    AND "procurement_exceptions"."lot_kind" IN ('comparativo', 'peticion')
    AND "procurement_exceptions"."kind" IN ('pocas_ofertas', 'no_mas_barato')
    AND "procurement_exceptions"."status" IN ('pendiente', 'aprobada', 'rechazada')
    AND ("procurement_exceptions"."status" = 'pendiente') = ("procurement_exceptions"."decided_by" IS NULL)
    AND ("procurement_exceptions"."decided_by" IS NULL) = ("procurement_exceptions"."decided_at" IS NULL)
    AND ("procurement_exceptions"."decided_by" IS NULL) = ("procurement_exceptions"."decision_note" IS NULL)
    AND ("procurement_exceptions"."decided_by" IS NULL OR "procurement_exceptions"."decided_by" <> "procurement_exceptions"."created_by"))
);
--> statement-breakpoint
CREATE TABLE "procurement_kpis_monthly" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"period" char(7) NOT NULL,
	"summary" jsonb NOT NULL,
	"fingerprint" char(64) NOT NULL,
	CONSTRAINT "procurement_kpis_monthly_valid" CHECK ("procurement_kpis_monthly"."version" > 0
    AND "procurement_kpis_monthly"."period" ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'
    AND "procurement_kpis_monthly"."fingerprint" ~ '^[0-9a-f]{64}$')
);
--> statement-breakpoint
CREATE TABLE "supplier_evaluations" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"contact_id" uuid NOT NULL,
	"project_id" uuid,
	"family" varchar(60),
	"evaluated_on" date NOT NULL,
	"quality" smallint,
	"deadline" smallint,
	"prl" smallint,
	"incidents" smallint,
	"aftersales" smallint,
	"supplier_turnover_cents" bigint,
	"purchases_cents" bigint NOT NULL,
	"dependency_bp" integer,
	"score_bp" integer NOT NULL,
	"result" varchar(12) NOT NULL,
	"veto_reason" varchar(10),
	"notes" text,
	CONSTRAINT "supplier_evaluations_valid" CHECK ("supplier_evaluations"."version" > 0
    AND "supplier_evaluations"."result" IN ('homologado', 'condicionado', 'vetado')
    AND ("supplier_evaluations"."veto_reason" IS NULL OR ("supplier_evaluations"."veto_reason" = 'prl' AND "supplier_evaluations"."result" = 'vetado'))
    AND "supplier_evaluations"."score_bp" BETWEEN 0 AND 10000
    AND COALESCE("supplier_evaluations"."quality", "supplier_evaluations"."deadline", "supplier_evaluations"."prl", "supplier_evaluations"."incidents", "supplier_evaluations"."aftersales") IS NOT NULL
    AND ("supplier_evaluations"."quality" IS NULL OR "supplier_evaluations"."quality" BETWEEN 0 AND 100)
    AND ("supplier_evaluations"."deadline" IS NULL OR "supplier_evaluations"."deadline" BETWEEN 0 AND 100)
    AND ("supplier_evaluations"."prl" IS NULL OR "supplier_evaluations"."prl" BETWEEN 0 AND 100)
    AND ("supplier_evaluations"."incidents" IS NULL OR "supplier_evaluations"."incidents" BETWEEN 0 AND 100)
    AND ("supplier_evaluations"."aftersales" IS NULL OR "supplier_evaluations"."aftersales" BETWEEN 0 AND 100)
    AND "supplier_evaluations"."purchases_cents" >= 0
    AND ("supplier_evaluations"."supplier_turnover_cents" IS NULL OR "supplier_evaluations"."supplier_turnover_cents" > 0)
    AND ("supplier_evaluations"."dependency_bp" IS NULL OR "supplier_evaluations"."dependency_bp" >= 0))
);
--> statement-breakpoint
ALTER TABLE "framework_agreements" ADD CONSTRAINT "framework_agreements_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "framework_agreements" ADD CONSTRAINT "framework_agreements_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "framework_agreements" ADD CONSTRAINT "framework_agreements_updated_by_users_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "framework_agreements" ADD CONSTRAINT "framework_agreements_approved_by_users_id_fk" FOREIGN KEY ("approved_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "framework_agreements" ADD CONSTRAINT "framework_agreements_cancelled_by_users_id_fk" FOREIGN KEY ("cancelled_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "framework_agreements" ADD CONSTRAINT "framework_agreements_contact_fk" FOREIGN KEY ("company_id","contact_id") REFERENCES "public"."contacts"("company_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "price_bank_indices" ADD CONSTRAINT "price_bank_indices_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "price_bank_indices" ADD CONSTRAINT "price_bank_indices_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "price_bank_indices" ADD CONSTRAINT "price_bank_indices_updated_by_users_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "price_bank_items" ADD CONSTRAINT "price_bank_items_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "price_bank_items" ADD CONSTRAINT "price_bank_items_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "price_bank_items" ADD CONSTRAINT "price_bank_items_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "price_bank_items" ADD CONSTRAINT "price_bank_items_voided_by_users_id_fk" FOREIGN KEY ("voided_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "price_bank_items" ADD CONSTRAINT "price_bank_items_contact_fk" FOREIGN KEY ("company_id","contact_id") REFERENCES "public"."contacts"("company_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "procurement_exceptions" ADD CONSTRAINT "procurement_exceptions_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "procurement_exceptions" ADD CONSTRAINT "procurement_exceptions_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "procurement_exceptions" ADD CONSTRAINT "procurement_exceptions_decided_by_users_id_fk" FOREIGN KEY ("decided_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "procurement_kpis_monthly" ADD CONSTRAINT "procurement_kpis_monthly_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "procurement_kpis_monthly" ADD CONSTRAINT "procurement_kpis_monthly_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "supplier_evaluations" ADD CONSTRAINT "supplier_evaluations_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "supplier_evaluations" ADD CONSTRAINT "supplier_evaluations_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "supplier_evaluations" ADD CONSTRAINT "supplier_evaluations_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "supplier_evaluations" ADD CONSTRAINT "supplier_evaluations_contact_fk" FOREIGN KEY ("company_id","contact_id") REFERENCES "public"."contacts"("company_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "framework_agreements_code_unique" ON "framework_agreements" USING btree ("company_id","code");--> statement-breakpoint
CREATE INDEX "framework_agreements_contact_idx" ON "framework_agreements" USING btree ("company_id","contact_id");--> statement-breakpoint
CREATE UNIQUE INDEX "price_bank_indices_period_unique" ON "price_bank_indices" USING btree ("company_id","series","period");--> statement-breakpoint
CREATE UNIQUE INDEX "price_bank_items_source_unique" ON "price_bank_items" USING btree ("company_id","source","source_ref") WHERE source_ref IS NOT NULL;--> statement-breakpoint
CREATE INDEX "price_bank_items_concept_idx" ON "price_bank_items" USING btree ("company_id","unit","concept_key");--> statement-breakpoint
CREATE INDEX "price_bank_items_contact_idx" ON "price_bank_items" USING btree ("company_id","contact_id");--> statement-breakpoint
CREATE UNIQUE INDEX "procurement_exceptions_lot_unique" ON "procurement_exceptions" USING btree ("company_id","lot_kind","lot_id","kind") WHERE status <> 'rechazada';--> statement-breakpoint
CREATE INDEX "procurement_exceptions_status_idx" ON "procurement_exceptions" USING btree ("company_id","status");--> statement-breakpoint
CREATE UNIQUE INDEX "procurement_kpis_monthly_period_unique" ON "procurement_kpis_monthly" USING btree ("company_id","period");--> statement-breakpoint
CREATE INDEX "supplier_evaluations_contact_idx" ON "supplier_evaluations" USING btree ("company_id","contact_id","evaluated_on");--> statement-breakpoint
-- A mano (drizzle-kit no genera funciones ni triggers).
-- Nada de la Fase 66 se borra. Lo evaluado, decidido o cerrado no cambia; en
-- lo demás, cada trigger dice qué columnas pueden cambiar.
CREATE FUNCTION erp_compras_inmutable() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  -- Sin argumentos, TG_ARGV es NULL: se toma como lista vacía.
  IF TG_OP = 'DELETE' OR to_jsonb(NEW) - coalesce(TG_ARGV, '{}') IS DISTINCT FROM to_jsonb(OLD) - coalesce(TG_ARGV, '{}') THEN
    RAISE EXCEPTION 'El registro % de % no admite ese cambio', OLD.id, TG_TABLE_NAME
      USING ERRCODE = 'restrict_violation', CONSTRAINT = 'compras_inmutable';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER price_bank_items_sin_borrar
  BEFORE DELETE ON price_bank_items
  FOR EACH ROW EXECUTE FUNCTION erp_compras_inmutable();
--> statement-breakpoint
CREATE TRIGGER price_bank_items_solo_anular
  BEFORE UPDATE ON price_bank_items
  FOR EACH ROW WHEN (OLD.voided_at IS NULL) EXECUTE FUNCTION erp_compras_inmutable('voided_by', 'voided_at', 'void_reason', 'version', 'updated_at');
--> statement-breakpoint
CREATE TRIGGER price_bank_items_anulado
  BEFORE UPDATE ON price_bank_items
  FOR EACH ROW WHEN (OLD.voided_at IS NOT NULL) EXECUTE FUNCTION erp_compras_inmutable();
--> statement-breakpoint
CREATE TRIGGER price_bank_indices_sin_borrar
  BEFORE DELETE ON price_bank_indices
  FOR EACH ROW EXECUTE FUNCTION erp_compras_inmutable();
--> statement-breakpoint
CREATE TRIGGER supplier_evaluations_inmutable
  BEFORE UPDATE OR DELETE ON supplier_evaluations
  FOR EACH ROW EXECUTE FUNCTION erp_compras_inmutable();
--> statement-breakpoint
CREATE TRIGGER framework_agreements_sin_borrar
  BEFORE DELETE ON framework_agreements
  FOR EACH ROW EXECUTE FUNCTION erp_compras_inmutable();
--> statement-breakpoint
CREATE TRIGGER framework_agreements_firmado
  BEFORE UPDATE ON framework_agreements
  FOR EACH ROW WHEN (OLD.status <> 'borrador') EXECUTE FUNCTION erp_compras_inmutable('status', 'cancelled_by', 'cancelled_at', 'version', 'updated_at');
--> statement-breakpoint
CREATE TRIGGER procurement_exceptions_sin_borrar
  BEFORE DELETE ON procurement_exceptions
  FOR EACH ROW EXECUTE FUNCTION erp_compras_inmutable();
--> statement-breakpoint
CREATE TRIGGER procurement_exceptions_decidida
  BEFORE UPDATE ON procurement_exceptions
  FOR EACH ROW WHEN (OLD.status <> 'pendiente') EXECUTE FUNCTION erp_compras_inmutable();
--> statement-breakpoint
CREATE TRIGGER procurement_kpis_monthly_inmutable
  BEFORE UPDATE OR DELETE ON procurement_kpis_monthly
  FOR EACH ROW EXECUTE FUNCTION erp_compras_inmutable();
--> statement-breakpoint
CREATE TRIGGER framework_agreements_cancelado
  BEFORE UPDATE ON framework_agreements
  FOR EACH ROW WHEN (OLD.status = 'cancelado') EXECUTE FUNCTION erp_compras_inmutable();
