ALTER TYPE "public"."journal_entry_source" ADD VALUE 'deterioro';--> statement-breakpoint
CREATE TABLE "asset_reviews" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"quarter" char(7) NOT NULL,
	"checklist" jsonb NOT NULL,
	"notes" varchar(2000),
	CONSTRAINT "asset_reviews_valid" CHECK ("asset_reviews"."quarter" ~ '^[0-9]{4}-T[1-4]$' AND jsonb_typeof("asset_reviews"."checklist") = 'object')
);
--> statement-breakpoint
CREATE TABLE "collection_actions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"impairment_file_id" uuid NOT NULL,
	"action_date" date NOT NULL,
	"kind" varchar(24) NOT NULL,
	"result" varchar(1000) NOT NULL,
	"next_action" varchar(300),
	"next_date" date,
	CONSTRAINT "collection_actions_valid" CHECK ("collection_actions"."kind" IN ('llamada', 'correo', 'burofax', 'requerimiento', 'reclamacion_judicial', 'concurso', 'concurso_liquidacion', 'litigio_existencia', 'acuerdo_pago', 'otra')
    AND length(btrim("collection_actions"."result")) > 0
    AND ("collection_actions"."next_date" IS NULL OR "collection_actions"."next_date" >= "collection_actions"."action_date"))
);
--> statement-breakpoint
CREATE TABLE "impairment_files" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"reference" varchar(40) NOT NULL,
	"kind" varchar(12) NOT NULL,
	"account" varchar(4) NOT NULL,
	"historical" boolean DEFAULT false NOT NULL,
	"project_id" uuid,
	"invoice_id" uuid,
	"contact_id" uuid,
	"accrual_date" date NOT NULL,
	"reason" varchar(1000) NOT NULL,
	"book_value_cents" bigint NOT NULL,
	"recoverable_cents" bigint NOT NULL,
	"amount_cents" bigint NOT NULL,
	"reclass_cents" bigint DEFAULT 0 NOT NULL,
	"document_ids" uuid[] DEFAULT '{}' NOT NULL,
	"public_debtor" boolean DEFAULT false NOT NULL,
	"related_debtor" boolean DEFAULT false NOT NULL,
	"status" varchar(12) DEFAULT 'propuesto' NOT NULL,
	"reviewed_by" uuid,
	"reviewed_at" timestamp with time zone,
	"review_reason" varchar(500),
	"tax_deductible" boolean,
	"tax_requirements" jsonb,
	"tax_adjustment_id" uuid,
	"entry_id" uuid,
	"reversed_cents" bigint DEFAULT 0 NOT NULL,
	"recovered_cents" bigint DEFAULT 0 NOT NULL,
	"written_off_on" date,
	"write_off_entry_id" uuid,
	CONSTRAINT "impairment_files_company_id_unique" UNIQUE("company_id","id"),
	CONSTRAINT "impairment_files_valid" CHECK ("impairment_files"."version" > 0 AND length(btrim("impairment_files"."reference")) > 0 AND length(btrim("impairment_files"."reason")) > 0
    AND "impairment_files"."status" IN ('propuesto', 'aprobado', 'rechazado', 'revertido', 'baja')
    AND (("impairment_files"."kind" = 'existencias' AND "impairment_files"."account" IN ('3930', '3950') AND "impairment_files"."project_id" IS NOT NULL
          AND "impairment_files"."invoice_id" IS NULL AND "impairment_files"."reclass_cents" = 0)
      OR ("impairment_files"."kind" = 'credito' AND "impairment_files"."account" = '4900' AND "impairment_files"."invoice_id" IS NOT NULL AND "impairment_files"."contact_id" IS NOT NULL))
    AND "impairment_files"."book_value_cents" > 0 AND "impairment_files"."recoverable_cents" >= 0
    AND "impairment_files"."amount_cents" = "impairment_files"."book_value_cents" - "impairment_files"."recoverable_cents" AND "impairment_files"."amount_cents" > 0
    AND "impairment_files"."reclass_cents" >= 0 AND "impairment_files"."reversed_cents" BETWEEN 0 AND "impairment_files"."amount_cents"
    AND "impairment_files"."recovered_cents" BETWEEN 0 AND "impairment_files"."reclass_cents"),
	CONSTRAINT "impairment_files_review" CHECK (("impairment_files"."status" = 'propuesto' AND "impairment_files"."reviewed_by" IS NULL AND "impairment_files"."reviewed_at" IS NULL)
    OR ("impairment_files"."status" <> 'propuesto' AND "impairment_files"."reviewed_by" IS NOT NULL AND "impairment_files"."reviewed_at" IS NOT NULL
      AND "impairment_files"."created_by" <> "impairment_files"."reviewed_by"
      AND ("impairment_files"."status" <> 'rechazado' OR "impairment_files"."review_reason" IS NOT NULL))),
	CONSTRAINT "impairment_files_posting" CHECK (("impairment_files"."status" IN ('propuesto', 'rechazado') OR "impairment_files"."historical" OR "impairment_files"."entry_id" IS NOT NULL)
    AND (("impairment_files"."status" = 'baja') = ("impairment_files"."written_off_on" IS NOT NULL))
    AND ("impairment_files"."write_off_entry_id" IS NULL OR "impairment_files"."status" = 'baja'))
);
--> statement-breakpoint
ALTER TABLE "payment_milestones" ADD COLUMN "release_forecast_date" date;--> statement-breakpoint
ALTER TABLE "payment_milestones" ADD COLUMN "release_forecast_reason" varchar(240);--> statement-breakpoint
ALTER TABLE "asset_reviews" ADD CONSTRAINT "asset_reviews_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "asset_reviews" ADD CONSTRAINT "asset_reviews_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "collection_actions" ADD CONSTRAINT "collection_actions_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "collection_actions" ADD CONSTRAINT "collection_actions_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "collection_actions" ADD CONSTRAINT "collection_actions_file_fk" FOREIGN KEY ("company_id","impairment_file_id") REFERENCES "public"."impairment_files"("company_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "impairment_files" ADD CONSTRAINT "impairment_files_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "impairment_files" ADD CONSTRAINT "impairment_files_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "impairment_files" ADD CONSTRAINT "impairment_files_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "impairment_files" ADD CONSTRAINT "impairment_files_invoice_id_invoices_id_fk" FOREIGN KEY ("invoice_id") REFERENCES "public"."invoices"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "impairment_files" ADD CONSTRAINT "impairment_files_contact_id_contacts_id_fk" FOREIGN KEY ("contact_id") REFERENCES "public"."contacts"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "impairment_files" ADD CONSTRAINT "impairment_files_reviewed_by_users_id_fk" FOREIGN KEY ("reviewed_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "impairment_files" ADD CONSTRAINT "impairment_files_tax_adjustment_id_tax_adjustments_id_fk" FOREIGN KEY ("tax_adjustment_id") REFERENCES "public"."tax_adjustments"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "impairment_files" ADD CONSTRAINT "impairment_files_entry_id_journal_entries_id_fk" FOREIGN KEY ("entry_id") REFERENCES "public"."journal_entries"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "impairment_files" ADD CONSTRAINT "impairment_files_write_off_entry_id_journal_entries_id_fk" FOREIGN KEY ("write_off_entry_id") REFERENCES "public"."journal_entries"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "asset_reviews_quarter_unique" ON "asset_reviews" USING btree ("company_id","quarter");--> statement-breakpoint
CREATE INDEX "collection_actions_file_idx" ON "collection_actions" USING btree ("company_id","impairment_file_id","action_date");--> statement-breakpoint
CREATE UNIQUE INDEX "impairment_files_reference_unique" ON "impairment_files" USING btree ("company_id","reference");--> statement-breakpoint
CREATE UNIQUE INDEX "impairment_files_invoice_open_unique" ON "impairment_files" USING btree ("company_id","invoice_id") WHERE invoice_id IS NOT NULL AND status IN ('propuesto', 'aprobado');--> statement-breakpoint
CREATE INDEX "impairment_files_company_status_idx" ON "impairment_files" USING btree ("company_id","status");
--> statement-breakpoint
-- Manual (Fase 59): un expediente de deterioro no se borra; solo avanza por
-- su circuito (propuesto → aprobado | rechazado; aprobado → revertido | baja)
-- y cada cambio sube la versión en uno. Decidido, sus datos de revisión,
-- contabilización y fiscalidad quedan congelados: solo cambian el estado y
-- el seguimiento (contadores que solo crecen y la baja). En estado final ya
-- no cambia.
CREATE FUNCTION erp_fase59_expediente_circuito() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  libres text[] := ARRAY['status', 'reviewed_by', 'reviewed_at', 'review_reason',
    'tax_deductible', 'tax_requirements', 'tax_adjustment_id', 'entry_id',
    'reversed_cents', 'recovered_cents', 'written_off_on', 'write_off_entry_id',
    'version', 'reclass_cents'];
  seguimiento text[] := ARRAY['status', 'reversed_cents', 'recovered_cents',
    'written_off_on', 'write_off_entry_id', 'version'];
BEGIN
  IF TG_OP = 'DELETE'
     OR OLD.status IN ('rechazado', 'revertido', 'baja')
     OR NEW.version <> OLD.version + 1
     OR (OLD.status = 'propuesto' AND (NEW.status NOT IN ('aprobado', 'rechazado')
         OR NEW.reversed_cents <> 0 OR NEW.recovered_cents <> 0))
     OR (OLD.status = 'aprobado' AND (NEW.status NOT IN ('aprobado', 'revertido', 'baja')
         OR NEW.reversed_cents < OLD.reversed_cents OR NEW.recovered_cents < OLD.recovered_cents
         OR to_jsonb(NEW) - seguimiento IS DISTINCT FROM to_jsonb(OLD) - seguimiento))
     OR to_jsonb(NEW) - libres IS DISTINCT FROM to_jsonb(OLD) - libres THEN
    RAISE EXCEPTION 'El expediente de deterioro % no admite ese cambio', OLD.id
      USING ERRCODE = 'restrict_violation', CONSTRAINT = 'expediente_deterioro_circuito';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER impairment_files_circuito
  BEFORE UPDATE OR DELETE ON impairment_files
  FOR EACH ROW EXECUTE FUNCTION erp_fase59_expediente_circuito();
--> statement-breakpoint
-- Manual (Fase 59): las gestiones de recobro y las revisiones firmadas son
-- registros: no se cambian ni se borran.
CREATE FUNCTION erp_fase59_registro_inmutable() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'El registro % de % no se cambia ni se borra', OLD.id, TG_TABLE_NAME
    USING ERRCODE = 'restrict_violation', CONSTRAINT = 'registro_fase59_inmutable';
END;
$$;
--> statement-breakpoint
CREATE TRIGGER collection_actions_inmutable
  BEFORE UPDATE OR DELETE ON collection_actions
  FOR EACH ROW EXECUTE FUNCTION erp_fase59_registro_inmutable();
--> statement-breakpoint
CREATE TRIGGER asset_reviews_inmutable
  BEFORE UPDATE OR DELETE ON asset_reviews
  FOR EACH ROW EXECUTE FUNCTION erp_fase59_registro_inmutable();
