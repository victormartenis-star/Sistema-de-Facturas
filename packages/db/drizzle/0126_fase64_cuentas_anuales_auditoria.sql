ALTER TYPE "public"."journal_entry_source" ADD VALUE 'ajuste_auditoria';--> statement-breakpoint
ALTER TYPE "public"."signature_entity_tipo" ADD VALUE 'cuentas_anuales';--> statement-breakpoint
ALTER TYPE "public"."user_role" ADD VALUE 'auditor';--> statement-breakpoint
CREATE TABLE "annual_accounts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"year" smallint NOT NULL,
	"edition" smallint NOT NULL,
	"model" varchar(10) NOT NULL,
	"model_reason" varchar(500),
	"status" varchar(10) DEFAULT 'borrador' NOT NULL,
	"closing_id" uuid,
	"content" text,
	"content_hash" char(64),
	"formulated_date" date,
	"formulated_by" uuid,
	"formulated_at" timestamp with time zone,
	"approved_date" date,
	"approved_by" uuid,
	"approved_at" timestamp with time zone,
	"approval_document_id" uuid,
	"approval_hash" char(64),
	"signature_request_id" uuid,
	"filed_date" date,
	"filed_by" uuid,
	"filed_at" timestamp with time zone,
	"filing_reference" varchar(120),
	"filing_document_id" uuid,
	"filing_hash" char(64),
	"status_reason" varchar(500),
	CONSTRAINT "annual_accounts_company_id_unique" UNIQUE("company_id","id"),
	CONSTRAINT "annual_accounts_valid" CHECK ("annual_accounts"."version" > 0 AND "annual_accounts"."edition" > 0 AND "annual_accounts"."year" BETWEEN 2000 AND 2099
    AND "annual_accounts"."model" IN ('normal', 'abreviado')
    AND "annual_accounts"."status" IN ('borrador', 'formulada', 'aprobada', 'depositada', 'sustituida', 'descartada')),
	CONSTRAINT "annual_accounts_formulated" CHECK (("annual_accounts"."status" IN ('borrador', 'descartada')) = ("annual_accounts"."content" IS NULL)
    AND ("annual_accounts"."content" IS NULL) = ("annual_accounts"."content_hash" IS NULL)
    AND ("annual_accounts"."content" IS NULL) = ("annual_accounts"."closing_id" IS NULL)
    AND ("annual_accounts"."content" IS NULL) = ("annual_accounts"."formulated_date" IS NULL)
    AND ("annual_accounts"."content" IS NULL) = ("annual_accounts"."formulated_by" IS NULL)
    AND ("annual_accounts"."content" IS NULL) = ("annual_accounts"."formulated_at" IS NULL)
    AND ("annual_accounts"."content" IS NULL OR "annual_accounts"."content_hash" = encode(sha256(convert_to("annual_accounts"."content", 'UTF8')), 'hex'))
    AND ("annual_accounts"."status" = 'descartada') = ("annual_accounts"."status_reason" IS NOT NULL)),
	CONSTRAINT "annual_accounts_approved" CHECK (("annual_accounts"."status" IN ('aprobada', 'depositada')) = ("annual_accounts"."approved_by" IS NOT NULL)
    AND ("annual_accounts"."approved_by" IS NULL) = ("annual_accounts"."approved_at" IS NULL)
    AND ("annual_accounts"."approved_by" IS NULL) = ("annual_accounts"."approved_date" IS NULL)
    AND ("annual_accounts"."approved_by" IS NULL) = ("annual_accounts"."approval_document_id" IS NULL)
    AND ("annual_accounts"."approved_by" IS NULL) = ("annual_accounts"."approval_hash" IS NULL)
    AND ("annual_accounts"."approved_by" IS NULL) = ("annual_accounts"."signature_request_id" IS NULL)
    AND ("annual_accounts"."approved_by" IS NULL OR ("annual_accounts"."approved_by" <> "annual_accounts"."formulated_by" AND "annual_accounts"."approved_date" >= "annual_accounts"."formulated_date"))),
	CONSTRAINT "annual_accounts_filed" CHECK (("annual_accounts"."status" = 'depositada') = ("annual_accounts"."filed_by" IS NOT NULL)
    AND ("annual_accounts"."filed_by" IS NULL) = ("annual_accounts"."filed_at" IS NULL)
    AND ("annual_accounts"."filed_by" IS NULL) = ("annual_accounts"."filed_date" IS NULL)
    AND ("annual_accounts"."filed_by" IS NULL) = ("annual_accounts"."filing_reference" IS NULL)
    AND ("annual_accounts"."filed_by" IS NULL) = ("annual_accounts"."filing_document_id" IS NULL)
    AND ("annual_accounts"."filed_by" IS NULL) = ("annual_accounts"."filing_hash" IS NULL)
    AND ("annual_accounts"."filed_by" IS NULL OR "annual_accounts"."filed_date" >= "annual_accounts"."approved_date"))
);
--> statement-breakpoint
CREATE TABLE "annual_notes" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"account_id" uuid NOT NULL,
	"code" varchar(32) NOT NULL,
	"body" text NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"updated_by" uuid NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "annual_notes_valid" CHECK ("annual_notes"."version" > 0 AND length("annual_notes"."body") <= 20000)
);
--> statement-breakpoint
CREATE TABLE "audit_adjustments" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"year" smallint NOT NULL,
	"kind" varchar(16) NOT NULL,
	"description" varchar(240) NOT NULL,
	"reference" varchar(120) NOT NULL,
	"lines" jsonb NOT NULL,
	"result_effect_cents" bigint NOT NULL,
	"status" varchar(13) DEFAULT 'propuesto' NOT NULL,
	"reviewed_by" uuid,
	"reviewed_at" timestamp with time zone,
	"status_reason" varchar(240),
	"journal_entry_id" uuid,
	"posted_by" uuid,
	"posted_at" timestamp with time zone,
	CONSTRAINT "audit_adjustments_valid" CHECK ("audit_adjustments"."version" > 0 AND "audit_adjustments"."year" BETWEEN 2000 AND 2099
    AND "audit_adjustments"."kind" IN ('ajuste', 'reclasificacion')
    AND jsonb_typeof("audit_adjustments"."lines") = 'array' AND jsonb_array_length("audit_adjustments"."lines") >= 2
    AND ("audit_adjustments"."kind" = 'ajuste' OR "audit_adjustments"."result_effect_cents" = 0)),
	CONSTRAINT "audit_adjustments_status" CHECK ("audit_adjustments"."status" IN ('propuesto', 'aceptado', 'rechazado', 'contabilizado', 'anulado')
    AND ("audit_adjustments"."status" = 'propuesto') = ("audit_adjustments"."reviewed_by" IS NULL)
    AND ("audit_adjustments"."reviewed_by" IS NULL) = ("audit_adjustments"."reviewed_at" IS NULL)
    AND ("audit_adjustments"."status" IN ('propuesto', 'rechazado') OR "audit_adjustments"."reviewed_by" <> "audit_adjustments"."created_by")
    AND ("audit_adjustments"."status" IN ('contabilizado', 'anulado')) = ("audit_adjustments"."journal_entry_id" IS NOT NULL)
    AND ("audit_adjustments"."journal_entry_id" IS NULL) = ("audit_adjustments"."posted_by" IS NULL)
    AND ("audit_adjustments"."journal_entry_id" IS NULL) = ("audit_adjustments"."posted_at" IS NULL)
    AND ("audit_adjustments"."status" NOT IN ('rechazado', 'anulado') OR "audit_adjustments"."status_reason" IS NOT NULL))
);
--> statement-breakpoint
CREATE TABLE "audit_requests" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"year" smallint NOT NULL,
	"kind" varchar(32) NOT NULL,
	"description" varchar(500) NOT NULL,
	"due_date" date NOT NULL,
	"responsible_id" uuid,
	"status" varchar(10) DEFAULT 'pendiente' NOT NULL,
	"content" text,
	"document_id" uuid,
	"content_hash" char(64),
	"delivered_by" uuid,
	"delivered_at" timestamp with time zone,
	"status_reason" varchar(500),
	CONSTRAINT "audit_requests_valid" CHECK ("audit_requests"."version" > 0 AND "audit_requests"."year" BETWEEN 2000 AND 2099
    AND "audit_requests"."status" IN ('pendiente', 'entregada', 'aceptada', 'devuelta', 'anulada')
    AND ("audit_requests"."status" NOT IN ('devuelta', 'anulada') OR "audit_requests"."status_reason" IS NOT NULL)),
	CONSTRAINT "audit_requests_delivery" CHECK (("audit_requests"."delivered_by" IS NULL) = ("audit_requests"."delivered_at" IS NULL)
    AND ("audit_requests"."delivered_by" IS NULL) = ("audit_requests"."content_hash" IS NULL)
    AND ("audit_requests"."delivered_by" IS NULL) = ("audit_requests"."content" IS NULL AND "audit_requests"."document_id" IS NULL)
    AND ("audit_requests"."content" IS NULL OR "audit_requests"."document_id" IS NULL)
    AND ("audit_requests"."status" NOT IN ('entregada', 'aceptada', 'devuelta') OR "audit_requests"."delivered_by" IS NOT NULL)
    AND ("audit_requests"."status" <> 'pendiente' OR "audit_requests"."delivered_by" IS NULL))
);
--> statement-breakpoint
CREATE TABLE "auditor_year_access" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"year" smallint NOT NULL,
	"user_id" uuid NOT NULL,
	"valid_until" date NOT NULL,
	"revoked_by" uuid,
	"revoked_at" timestamp with time zone,
	"revoke_reason" varchar(500),
	CONSTRAINT "auditor_year_access_valid" CHECK ("auditor_year_access"."version" > 0 AND "auditor_year_access"."year" BETWEEN 2000 AND 2099
    AND ("auditor_year_access"."revoked_at" IS NULL) = ("auditor_year_access"."revoked_by" IS NULL)
    AND ("auditor_year_access"."revoked_at" IS NULL) = ("auditor_year_access"."revoke_reason" IS NULL))
);
--> statement-breakpoint
CREATE TABLE "balance_confirmations" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"year" smallint NOT NULL,
	"cut_off_date" date NOT NULL,
	"kind" varchar(10) NOT NULL,
	"contact_id" uuid,
	"bank_account_id" uuid,
	"recipient" varchar(240) NOT NULL,
	"ledger_cents" bigint,
	"confirmed_cents" bigint,
	"explanations" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"status" varchar(16) DEFAULT 'preparada' NOT NULL,
	"sent_date" date,
	"replied_date" date,
	"document_id" uuid,
	"document_hash" char(64),
	"status_reason" varchar(500),
	CONSTRAINT "balance_confirmations_valid" CHECK ("balance_confirmations"."version" > 0 AND "balance_confirmations"."year" BETWEEN 2000 AND 2099
    AND "balance_confirmations"."kind" IN ('cliente', 'proveedor', 'banco', 'abogado')
    AND ("balance_confirmations"."kind" = 'banco') = ("balance_confirmations"."bank_account_id" IS NOT NULL)
    AND ("balance_confirmations"."kind" <> 'banco') = ("balance_confirmations"."contact_id" IS NOT NULL)
    AND ("balance_confirmations"."kind" = 'abogado') = ("balance_confirmations"."ledger_cents" IS NULL)
    AND jsonb_typeof("balance_confirmations"."explanations") = 'array'),
	CONSTRAINT "balance_confirmations_status" CHECK ("balance_confirmations"."status" IN ('preparada', 'enviada', 'sin_respuesta', 'conforme', 'con_diferencia', 'conciliada', 'anulada')
    AND ("balance_confirmations"."status" IN ('preparada', 'anulada')) = ("balance_confirmations"."sent_date" IS NULL)
    AND ("balance_confirmations"."status" IN ('conforme', 'con_diferencia', 'conciliada')) = ("balance_confirmations"."replied_date" IS NOT NULL)
    AND ("balance_confirmations"."replied_date" IS NULL) = ("balance_confirmations"."document_id" IS NULL)
    AND ("balance_confirmations"."replied_date" IS NULL) = ("balance_confirmations"."document_hash" IS NULL)
    AND ("balance_confirmations"."replied_date" IS NULL OR "balance_confirmations"."replied_date" >= "balance_confirmations"."sent_date")
    AND ("balance_confirmations"."confirmed_cents" IS NOT NULL) = ("balance_confirmations"."replied_date" IS NOT NULL AND "balance_confirmations"."kind" <> 'abogado')
    AND ("balance_confirmations"."status" <> 'conforme' OR "balance_confirmations"."confirmed_cents" IS NOT DISTINCT FROM "balance_confirmations"."ledger_cents")
    AND ("balance_confirmations"."status" NOT IN ('con_diferencia', 'conciliada') OR "balance_confirmations"."confirmed_cents" <> "balance_confirmations"."ledger_cents")
    AND ("balance_confirmations"."status" NOT IN ('sin_respuesta', 'anulada') OR "balance_confirmations"."status_reason" IS NOT NULL))
);
--> statement-breakpoint
ALTER TABLE "trabajadores" ADD COLUMN "sexo" varchar(1);--> statement-breakpoint
ALTER TABLE "annual_accounts" ADD CONSTRAINT "annual_accounts_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "annual_accounts" ADD CONSTRAINT "annual_accounts_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "annual_accounts" ADD CONSTRAINT "annual_accounts_closing_id_fiscal_year_closings_id_fk" FOREIGN KEY ("closing_id") REFERENCES "public"."fiscal_year_closings"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "annual_accounts" ADD CONSTRAINT "annual_accounts_formulated_by_users_id_fk" FOREIGN KEY ("formulated_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "annual_accounts" ADD CONSTRAINT "annual_accounts_approved_by_users_id_fk" FOREIGN KEY ("approved_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "annual_accounts" ADD CONSTRAINT "annual_accounts_approval_document_id_documents_id_fk" FOREIGN KEY ("approval_document_id") REFERENCES "public"."documents"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "annual_accounts" ADD CONSTRAINT "annual_accounts_signature_request_id_signature_requests_id_fk" FOREIGN KEY ("signature_request_id") REFERENCES "public"."signature_requests"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "annual_accounts" ADD CONSTRAINT "annual_accounts_filed_by_users_id_fk" FOREIGN KEY ("filed_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "annual_accounts" ADD CONSTRAINT "annual_accounts_filing_document_id_documents_id_fk" FOREIGN KEY ("filing_document_id") REFERENCES "public"."documents"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "annual_notes" ADD CONSTRAINT "annual_notes_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "annual_notes" ADD CONSTRAINT "annual_notes_updated_by_users_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "annual_notes" ADD CONSTRAINT "annual_notes_account_fk" FOREIGN KEY ("company_id","account_id") REFERENCES "public"."annual_accounts"("company_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "audit_adjustments" ADD CONSTRAINT "audit_adjustments_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "audit_adjustments" ADD CONSTRAINT "audit_adjustments_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "audit_adjustments" ADD CONSTRAINT "audit_adjustments_reviewed_by_users_id_fk" FOREIGN KEY ("reviewed_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "audit_adjustments" ADD CONSTRAINT "audit_adjustments_posted_by_users_id_fk" FOREIGN KEY ("posted_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "audit_adjustments" ADD CONSTRAINT "audit_adjustments_entry_fk" FOREIGN KEY ("company_id","journal_entry_id") REFERENCES "public"."journal_entries"("company_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "audit_requests" ADD CONSTRAINT "audit_requests_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "audit_requests" ADD CONSTRAINT "audit_requests_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "audit_requests" ADD CONSTRAINT "audit_requests_responsible_id_users_id_fk" FOREIGN KEY ("responsible_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "audit_requests" ADD CONSTRAINT "audit_requests_document_id_documents_id_fk" FOREIGN KEY ("document_id") REFERENCES "public"."documents"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "audit_requests" ADD CONSTRAINT "audit_requests_delivered_by_users_id_fk" FOREIGN KEY ("delivered_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "auditor_year_access" ADD CONSTRAINT "auditor_year_access_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "auditor_year_access" ADD CONSTRAINT "auditor_year_access_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "auditor_year_access" ADD CONSTRAINT "auditor_year_access_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "auditor_year_access" ADD CONSTRAINT "auditor_year_access_revoked_by_users_id_fk" FOREIGN KEY ("revoked_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "balance_confirmations" ADD CONSTRAINT "balance_confirmations_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "balance_confirmations" ADD CONSTRAINT "balance_confirmations_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "balance_confirmations" ADD CONSTRAINT "balance_confirmations_contact_id_contacts_id_fk" FOREIGN KEY ("contact_id") REFERENCES "public"."contacts"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "balance_confirmations" ADD CONSTRAINT "balance_confirmations_bank_account_id_bank_accounts_id_fk" FOREIGN KEY ("bank_account_id") REFERENCES "public"."bank_accounts"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "balance_confirmations" ADD CONSTRAINT "balance_confirmations_document_id_documents_id_fk" FOREIGN KEY ("document_id") REFERENCES "public"."documents"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "annual_accounts_company_year_edition_unique" ON "annual_accounts" USING btree ("company_id","year","edition");--> statement-breakpoint
CREATE UNIQUE INDEX "annual_accounts_draft_unique" ON "annual_accounts" USING btree ("company_id","year") WHERE status = 'borrador';--> statement-breakpoint
CREATE UNIQUE INDEX "annual_accounts_live_unique" ON "annual_accounts" USING btree ("company_id","year") WHERE status IN ('formulada', 'aprobada', 'depositada');--> statement-breakpoint
CREATE UNIQUE INDEX "annual_notes_account_code_unique" ON "annual_notes" USING btree ("account_id","code");--> statement-breakpoint
CREATE INDEX "audit_adjustments_company_year_idx" ON "audit_adjustments" USING btree ("company_id","year");--> statement-breakpoint
CREATE INDEX "audit_requests_company_year_idx" ON "audit_requests" USING btree ("company_id","year","due_date");--> statement-breakpoint
CREATE UNIQUE INDEX "auditor_year_access_live_unique" ON "auditor_year_access" USING btree ("company_id","user_id","year") WHERE revoked_at IS NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "balance_confirmations_contact_unique" ON "balance_confirmations" USING btree ("company_id","year","kind","contact_id") WHERE contact_id IS NOT NULL AND status <> 'anulada';--> statement-breakpoint
CREATE UNIQUE INDEX "balance_confirmations_bank_unique" ON "balance_confirmations" USING btree ("company_id","year","bank_account_id") WHERE bank_account_id IS NOT NULL AND status <> 'anulada';--> statement-breakpoint
-- A mano (drizzle-kit no genera funciones ni triggers).
-- Una edición formulada no cambia de contenido: solo se anota su aprobación,
-- su depósito o su sustitución. Sin borrados. Sustituida o descartada, nada.
CREATE FUNCTION erp_annual_account_inmutable() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  v_libres text[] := CASE OLD.status
    WHEN 'borrador' THEN '{status,version,closing_id,content,content_hash,formulated_date,formulated_by,formulated_at,status_reason}'::text[]
    WHEN 'formulada' THEN '{status,version,approved_date,approved_by,approved_at,approval_document_id,approval_hash,signature_request_id}'::text[]
    WHEN 'aprobada' THEN '{status,version,filed_date,filed_by,filed_at,filing_reference,filing_document_id,filing_hash}'::text[]
    ELSE '{}'::text[] END;
BEGIN
  IF TG_OP = 'DELETE' OR to_jsonb(NEW) - v_libres IS DISTINCT FROM to_jsonb(OLD) - v_libres THEN
    RAISE EXCEPTION 'Las cuentas anuales de % (edición %) no admiten ese cambio', OLD.year, OLD.edition
      USING ERRCODE = 'restrict_violation', CONSTRAINT = 'annual_accounts_inmutable';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER annual_accounts_inmutable
  BEFORE UPDATE OR DELETE ON annual_accounts
  FOR EACH ROW EXECUTE FUNCTION erp_annual_account_inmutable();
--> statement-breakpoint
-- Las notas solo cambian mientras su edición es un borrador.
CREATE FUNCTION erp_annual_note_borrador() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE'
     OR (TG_OP = 'UPDATE' AND (NEW.account_id, NEW.code, NEW.company_id) IS DISTINCT FROM (OLD.account_id, OLD.code, OLD.company_id))
     OR NOT EXISTS (
       SELECT 1 FROM annual_accounts a
        WHERE a.company_id = NEW.company_id AND a.id = NEW.account_id AND a.status = 'borrador'
          FOR KEY SHARE) THEN
    RAISE EXCEPTION 'Las notas de unas cuentas formuladas no cambian'
      USING ERRCODE = 'restrict_violation', CONSTRAINT = 'annual_notes_borrador';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER annual_notes_borrador
  BEFORE INSERT OR UPDATE OR DELETE ON annual_notes
  FOR EACH ROW EXECUTE FUNCTION erp_annual_note_borrador();
