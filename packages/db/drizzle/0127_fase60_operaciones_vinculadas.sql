ALTER TYPE "public"."journal_entry_source" ADD VALUE 'interes_vinculado';--> statement-breakpoint
CREATE TABLE "related_parties" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"contact_id" uuid NOT NULL,
	"kind" varchar(16) NOT NULL,
	"reason" varchar(500) NOT NULL,
	"valid_from" date NOT NULL,
	"valid_to" date,
	"end_reason" varchar(500),
	CONSTRAINT "related_parties_company_id_unique" UNIQUE("company_id","id"),
	CONSTRAINT "related_parties_valid" CHECK ("related_parties"."version" > 0
    AND "related_parties"."kind" IN ('socio_unico', 'administrador', 'sociedad_grupo', 'asociada', 'otra')
    AND ("related_parties"."valid_to" IS NULL) = ("related_parties"."end_reason" IS NULL)
    AND ("related_parties"."valid_to" IS NULL OR "related_parties"."valid_to" >= "related_parties"."valid_from"))
);
--> statement-breakpoint
CREATE TABLE "related_party_accounts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"party_id" uuid NOT NULL,
	"account_id" uuid NOT NULL,
	"removed_by" uuid,
	"removed_at" timestamp with time zone,
	"remove_reason" varchar(500),
	CONSTRAINT "related_party_accounts_company_id_unique" UNIQUE("company_id","id"),
	CONSTRAINT "related_party_accounts_valid" CHECK ("related_party_accounts"."version" > 0
    AND ("related_party_accounts"."removed_at" IS NULL) = ("related_party_accounts"."removed_by" IS NULL)
    AND ("related_party_accounts"."removed_at" IS NULL) = ("related_party_accounts"."remove_reason" IS NULL))
);
--> statement-breakpoint
CREATE TABLE "related_party_interests" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"party_account_id" uuid NOT NULL,
	"period_from" date NOT NULL,
	"period_to" date NOT NULL,
	"rate_bps" integer NOT NULL,
	"day_basis" smallint NOT NULL,
	"rate_basis" varchar(500) NOT NULL,
	"withholding_bps" integer NOT NULL,
	"expense_account" varchar(12),
	"income_account" varchar(12),
	"opening_cents" bigint NOT NULL,
	"closing_cents" bigint NOT NULL,
	"receivable_cents" bigint NOT NULL,
	"payable_cents" bigint NOT NULL,
	"withholding_cents" bigint NOT NULL,
	"status" varchar(13) DEFAULT 'propuesto' NOT NULL,
	"status_reason" varchar(240),
	"reviewed_by" uuid,
	"reviewed_at" timestamp with time zone,
	"journal_entry_id" uuid,
	CONSTRAINT "related_party_interests_valid" CHECK ("related_party_interests"."version" > 0 AND "related_party_interests"."period_to" >= "related_party_interests"."period_from"
    AND extract(year from "related_party_interests"."period_from") = extract(year from "related_party_interests"."period_to")
    AND "related_party_interests"."rate_bps" BETWEEN 1 AND 10000 AND "related_party_interests"."withholding_bps" BETWEEN 0 AND 10000
    AND "related_party_interests"."day_basis" IN (360, 365)
    AND "related_party_interests"."receivable_cents" >= 0 AND "related_party_interests"."payable_cents" >= 0
    AND "related_party_interests"."receivable_cents" + "related_party_interests"."payable_cents" > 0
    AND "related_party_interests"."withholding_cents" BETWEEN 0 AND "related_party_interests"."payable_cents"
    AND ("related_party_interests"."payable_cents" = 0 OR "related_party_interests"."expense_account" IS NOT NULL)
    AND ("related_party_interests"."receivable_cents" = 0 OR "related_party_interests"."income_account" IS NOT NULL)),
	CONSTRAINT "related_party_interests_status" CHECK ("related_party_interests"."status" IN ('propuesto', 'contabilizado', 'rechazado', 'anulado')
    AND ("related_party_interests"."status" = 'propuesto') = ("related_party_interests"."reviewed_by" IS NULL)
    AND ("related_party_interests"."reviewed_by" IS NULL) = ("related_party_interests"."reviewed_at" IS NULL)
    AND ("related_party_interests"."status" IN ('contabilizado', 'anulado')) = ("related_party_interests"."journal_entry_id" IS NOT NULL)
    AND ("related_party_interests"."journal_entry_id" IS NULL OR "related_party_interests"."reviewed_by" <> "related_party_interests"."created_by")
    AND ("related_party_interests"."status" NOT IN ('rechazado', 'anulado') OR "related_party_interests"."status_reason" IS NOT NULL))
);
--> statement-breakpoint
CREATE TABLE "related_party_limits" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"year" smallint NOT NULL,
	"purpose" varchar(13) NOT NULL,
	"scope" varchar(12) NOT NULL,
	"limit_cents" bigint NOT NULL,
	"legal_basis" varchar(240) NOT NULL,
	CONSTRAINT "related_party_limits_valid" CHECK ("related_party_limits"."version" > 0 AND "related_party_limits"."year" BETWEEN 2000 AND 2099 AND "related_party_limits"."limit_cents" > 0
    AND "related_party_limits"."purpose" IN ('informacion', 'documentacion')
    AND "related_party_limits"."scope" IN ('persona', 'persona_tipo'))
);
--> statement-breakpoint
CREATE TABLE "related_party_operations" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"source" varchar(8) NOT NULL,
	"source_id" uuid,
	"kind" varchar(16) NOT NULL,
	"description" varchar(240) NOT NULL,
	"party_id" uuid,
	"operation_date" date,
	"direction" varchar(8),
	"amount_cents" bigint,
	"status" varchar(8) DEFAULT 'vigente' NOT NULL,
	"status_reason" varchar(500),
	CONSTRAINT "related_party_operations_valid" CHECK ("related_party_operations"."version" > 0 AND "related_party_operations"."source" IN ('manual', 'factura', 'apunte')
    AND "related_party_operations"."kind" IN ('servicios', 'bienes', 'cesion_personal', 'prestamo', 'intereses', 'dividendos', 'otras', 'excluida')
    AND "related_party_operations"."status" IN ('vigente', 'anulada')
    AND ("related_party_operations"."status" = 'vigente') = ("related_party_operations"."status_reason" IS NULL)
    AND CASE WHEN "related_party_operations"."source" = 'manual'
      THEN "related_party_operations"."source_id" IS NULL AND "related_party_operations"."kind" <> 'excluida' AND "related_party_operations"."party_id" IS NOT NULL
        AND "related_party_operations"."operation_date" IS NOT NULL AND "related_party_operations"."direction" IN ('ingreso', 'pago')
        AND "related_party_operations"."direction" IS NOT NULL AND "related_party_operations"."amount_cents" IS NOT NULL AND "related_party_operations"."amount_cents" > 0
      ELSE "related_party_operations"."source_id" IS NOT NULL AND "related_party_operations"."status" = 'vigente' AND "related_party_operations"."party_id" IS NULL
        AND "related_party_operations"."operation_date" IS NULL AND "related_party_operations"."direction" IS NULL AND "related_party_operations"."amount_cents" IS NULL END)
);
--> statement-breakpoint
CREATE TABLE "sole_shareholder_contracts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"party_id" uuid NOT NULL,
	"contract_date" date NOT NULL,
	"subject" varchar(240) NOT NULL,
	"terms" varchar(4000) NOT NULL,
	"amount_cents" bigint,
	"document_id" uuid NOT NULL,
	"document_hash" char(64) NOT NULL,
	"status" varchar(10) DEFAULT 'pendiente' NOT NULL,
	"book_number" integer,
	"registered_date" date,
	"registered_by" uuid,
	"status_reason" varchar(500),
	CONSTRAINT "sole_shareholder_contracts_valid" CHECK ("sole_shareholder_contracts"."version" > 0 AND "sole_shareholder_contracts"."status" IN ('pendiente', 'inscrito', 'anulado')
    AND ("sole_shareholder_contracts"."amount_cents" IS NULL OR "sole_shareholder_contracts"."amount_cents" > 0)
    AND "sole_shareholder_contracts"."document_hash" ~ '^[0-9a-f]{64}$'
    AND ("sole_shareholder_contracts"."status" = 'anulado') = ("sole_shareholder_contracts"."status_reason" IS NOT NULL)
    AND ("sole_shareholder_contracts"."status" <> 'inscrito' OR "sole_shareholder_contracts"."book_number" IS NOT NULL)
    AND ("sole_shareholder_contracts"."status" <> 'pendiente' OR "sole_shareholder_contracts"."book_number" IS NULL)
    AND ("sole_shareholder_contracts"."book_number" IS NULL OR "sole_shareholder_contracts"."book_number" > 0)
    AND ("sole_shareholder_contracts"."book_number" IS NULL) = ("sole_shareholder_contracts"."registered_date" IS NULL)
    AND ("sole_shareholder_contracts"."book_number" IS NULL) = ("sole_shareholder_contracts"."registered_by" IS NULL)
    AND ("sole_shareholder_contracts"."registered_date" IS NULL OR "sole_shareholder_contracts"."registered_date" >= "sole_shareholder_contracts"."contract_date"))
);
--> statement-breakpoint
CREATE TABLE "transfer_pricing_files" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"year" smallint NOT NULL,
	"party_id" uuid NOT NULL,
	"kind" varchar(16) NOT NULL,
	"method" varchar(24) NOT NULL,
	"comparables" jsonb NOT NULL,
	"conclusion" varchar(4000) NOT NULL,
	"document_id" uuid NOT NULL,
	"document_hash" char(64) NOT NULL,
	"status" varchar(10) DEFAULT 'borrador' NOT NULL,
	"status_reason" varchar(500),
	"reviewed_by" uuid,
	"reviewed_at" timestamp with time zone,
	CONSTRAINT "transfer_pricing_files_valid" CHECK ("transfer_pricing_files"."version" > 0 AND "transfer_pricing_files"."year" BETWEEN 2000 AND 2099
    AND "transfer_pricing_files"."kind" IN ('servicios', 'bienes', 'cesion_personal', 'prestamo', 'intereses', 'dividendos', 'otras')
    AND "transfer_pricing_files"."method" IN ('precio_libre_comparable', 'coste_incrementado', 'precio_reventa', 'distribucion_resultado', 'margen_neto', 'otro')
    AND jsonb_typeof("transfer_pricing_files"."comparables") = 'array' AND jsonb_array_length("transfer_pricing_files"."comparables") > 0
    AND "transfer_pricing_files"."document_hash" ~ '^[0-9a-f]{64}$'),
	CONSTRAINT "transfer_pricing_files_status" CHECK ("transfer_pricing_files"."status" IN ('borrador', 'aprobado', 'descartado', 'sustituido')
    AND ("transfer_pricing_files"."status" = 'borrador') = ("transfer_pricing_files"."reviewed_by" IS NULL)
    AND ("transfer_pricing_files"."reviewed_by" IS NULL) = ("transfer_pricing_files"."reviewed_at" IS NULL)
    AND ("transfer_pricing_files"."status" NOT IN ('aprobado', 'sustituido') OR "transfer_pricing_files"."reviewed_by" <> "transfer_pricing_files"."created_by")
    AND ("transfer_pricing_files"."status" <> 'descartado' OR "transfer_pricing_files"."status_reason" IS NOT NULL))
);
--> statement-breakpoint
ALTER TABLE "related_parties" ADD CONSTRAINT "related_parties_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "related_parties" ADD CONSTRAINT "related_parties_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "related_parties" ADD CONSTRAINT "related_parties_contact_fk" FOREIGN KEY ("company_id","contact_id") REFERENCES "public"."contacts"("company_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "related_party_accounts" ADD CONSTRAINT "related_party_accounts_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "related_party_accounts" ADD CONSTRAINT "related_party_accounts_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "related_party_accounts" ADD CONSTRAINT "related_party_accounts_removed_by_users_id_fk" FOREIGN KEY ("removed_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "related_party_accounts" ADD CONSTRAINT "related_party_accounts_party_fk" FOREIGN KEY ("company_id","party_id") REFERENCES "public"."related_parties"("company_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "related_party_accounts" ADD CONSTRAINT "related_party_accounts_account_fk" FOREIGN KEY ("company_id","account_id") REFERENCES "public"."ledger_accounts"("company_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "related_party_interests" ADD CONSTRAINT "related_party_interests_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "related_party_interests" ADD CONSTRAINT "related_party_interests_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "related_party_interests" ADD CONSTRAINT "related_party_interests_reviewed_by_users_id_fk" FOREIGN KEY ("reviewed_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "related_party_interests" ADD CONSTRAINT "related_party_interests_account_fk" FOREIGN KEY ("company_id","party_account_id") REFERENCES "public"."related_party_accounts"("company_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "related_party_interests" ADD CONSTRAINT "related_party_interests_entry_fk" FOREIGN KEY ("company_id","journal_entry_id") REFERENCES "public"."journal_entries"("company_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "related_party_limits" ADD CONSTRAINT "related_party_limits_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "related_party_limits" ADD CONSTRAINT "related_party_limits_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "related_party_operations" ADD CONSTRAINT "related_party_operations_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "related_party_operations" ADD CONSTRAINT "related_party_operations_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "related_party_operations" ADD CONSTRAINT "related_party_operations_party_fk" FOREIGN KEY ("company_id","party_id") REFERENCES "public"."related_parties"("company_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sole_shareholder_contracts" ADD CONSTRAINT "sole_shareholder_contracts_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sole_shareholder_contracts" ADD CONSTRAINT "sole_shareholder_contracts_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sole_shareholder_contracts" ADD CONSTRAINT "sole_shareholder_contracts_document_id_documents_id_fk" FOREIGN KEY ("document_id") REFERENCES "public"."documents"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sole_shareholder_contracts" ADD CONSTRAINT "sole_shareholder_contracts_registered_by_users_id_fk" FOREIGN KEY ("registered_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sole_shareholder_contracts" ADD CONSTRAINT "sole_shareholder_contracts_party_fk" FOREIGN KEY ("company_id","party_id") REFERENCES "public"."related_parties"("company_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "transfer_pricing_files" ADD CONSTRAINT "transfer_pricing_files_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "transfer_pricing_files" ADD CONSTRAINT "transfer_pricing_files_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "transfer_pricing_files" ADD CONSTRAINT "transfer_pricing_files_document_id_documents_id_fk" FOREIGN KEY ("document_id") REFERENCES "public"."documents"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "transfer_pricing_files" ADD CONSTRAINT "transfer_pricing_files_reviewed_by_users_id_fk" FOREIGN KEY ("reviewed_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "transfer_pricing_files" ADD CONSTRAINT "transfer_pricing_files_party_fk" FOREIGN KEY ("company_id","party_id") REFERENCES "public"."related_parties"("company_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "related_parties_contact_live_unique" ON "related_parties" USING btree ("company_id","contact_id") WHERE valid_to IS NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "related_parties_sole_shareholder_unique" ON "related_parties" USING btree ("company_id") WHERE kind = 'socio_unico' AND valid_to IS NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "related_party_accounts_live_unique" ON "related_party_accounts" USING btree ("company_id","account_id") WHERE removed_at IS NULL;--> statement-breakpoint
CREATE INDEX "related_party_interests_account_idx" ON "related_party_interests" USING btree ("company_id","party_account_id","period_from");--> statement-breakpoint
CREATE UNIQUE INDEX "related_party_limits_unique" ON "related_party_limits" USING btree ("company_id","year","purpose","scope");--> statement-breakpoint
CREATE UNIQUE INDEX "related_party_operations_source_unique" ON "related_party_operations" USING btree ("company_id","source","source_id") WHERE source_id IS NOT NULL;--> statement-breakpoint
CREATE INDEX "related_party_operations_company_date_idx" ON "related_party_operations" USING btree ("company_id","operation_date");--> statement-breakpoint
CREATE UNIQUE INDEX "sole_shareholder_contracts_number_unique" ON "sole_shareholder_contracts" USING btree ("company_id","book_number");--> statement-breakpoint
CREATE INDEX "sole_shareholder_contracts_company_date_idx" ON "sole_shareholder_contracts" USING btree ("company_id","contract_date");--> statement-breakpoint
CREATE UNIQUE INDEX "transfer_pricing_files_approved_unique" ON "transfer_pricing_files" USING btree ("company_id","year","party_id","kind") WHERE status = 'aprobado';--> statement-breakpoint
-- A mano (drizzle-kit no genera funciones ni triggers).
-- Los registros de vinculadas no se borran y solo cambian las columnas que
-- recibe cada trigger: lo demás se anula y se vuelve a registrar.
CREATE FUNCTION erp_vinculadas_inmutable() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' OR to_jsonb(NEW) - TG_ARGV IS DISTINCT FROM to_jsonb(OLD) - TG_ARGV THEN
    RAISE EXCEPTION 'El registro % de % no admite ese cambio', OLD.id, TG_TABLE_NAME
      USING ERRCODE = 'restrict_violation', CONSTRAINT = 'vinculadas_inmutable';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER related_parties_sin_borrar
  BEFORE DELETE ON related_parties
  FOR EACH ROW EXECUTE FUNCTION erp_vinculadas_inmutable();
--> statement-breakpoint
CREATE TRIGGER related_party_accounts_sin_borrar
  BEFORE DELETE ON related_party_accounts
  FOR EACH ROW EXECUTE FUNCTION erp_vinculadas_inmutable();
--> statement-breakpoint
CREATE TRIGGER related_party_operations_sin_borrar
  BEFORE DELETE ON related_party_operations
  FOR EACH ROW EXECUTE FUNCTION erp_vinculadas_inmutable();
--> statement-breakpoint
CREATE TRIGGER transfer_pricing_files_sin_borrar
  BEFORE DELETE ON transfer_pricing_files
  FOR EACH ROW EXECUTE FUNCTION erp_vinculadas_inmutable();
--> statement-breakpoint
CREATE TRIGGER sole_shareholder_contracts_sin_borrar
  BEFORE DELETE ON sole_shareholder_contracts
  FOR EACH ROW EXECUTE FUNCTION erp_vinculadas_inmutable();
--> statement-breakpoint
CREATE TRIGGER related_party_interests_sin_borrar
  BEFORE DELETE ON related_party_interests
  FOR EACH ROW EXECUTE FUNCTION erp_vinculadas_inmutable();
--> statement-breakpoint
CREATE TRIGGER related_parties_inmutable
  BEFORE UPDATE ON related_parties
  FOR EACH ROW EXECUTE FUNCTION erp_vinculadas_inmutable('valid_to', 'end_reason', 'version');
--> statement-breakpoint
CREATE TRIGGER related_party_accounts_inmutable
  BEFORE UPDATE ON related_party_accounts
  FOR EACH ROW EXECUTE FUNCTION erp_vinculadas_inmutable('removed_by', 'removed_at', 'remove_reason', 'version');
--> statement-breakpoint
CREATE TRIGGER related_party_operations_manual_inmutable
  BEFORE UPDATE ON related_party_operations
  FOR EACH ROW WHEN (OLD.source = 'manual') EXECUTE FUNCTION erp_vinculadas_inmutable('status', 'status_reason', 'version');
--> statement-breakpoint
CREATE TRIGGER related_party_operations_clasificada_inmutable
  BEFORE UPDATE ON related_party_operations
  FOR EACH ROW WHEN (OLD.source <> 'manual') EXECUTE FUNCTION erp_vinculadas_inmutable('kind', 'description', 'version');
--> statement-breakpoint
CREATE TRIGGER transfer_pricing_files_borrador_inmutable
  BEFORE UPDATE ON transfer_pricing_files
  FOR EACH ROW WHEN (OLD.status = 'borrador') EXECUTE FUNCTION erp_vinculadas_inmutable('status', 'status_reason', 'version', 'reviewed_by', 'reviewed_at');
--> statement-breakpoint
CREATE TRIGGER transfer_pricing_files_inmutable
  BEFORE UPDATE ON transfer_pricing_files
  FOR EACH ROW WHEN (OLD.status <> 'borrador') EXECUTE FUNCTION erp_vinculadas_inmutable('status', 'status_reason', 'version');
--> statement-breakpoint
CREATE TRIGGER sole_shareholder_contracts_pendiente_inmutable
  BEFORE UPDATE ON sole_shareholder_contracts
  FOR EACH ROW WHEN (OLD.status = 'pendiente') EXECUTE FUNCTION erp_vinculadas_inmutable('status', 'status_reason', 'version', 'book_number', 'registered_date', 'registered_by');
--> statement-breakpoint
CREATE TRIGGER sole_shareholder_contracts_inmutable
  BEFORE UPDATE ON sole_shareholder_contracts
  FOR EACH ROW WHEN (OLD.status <> 'pendiente') EXECUTE FUNCTION erp_vinculadas_inmutable('status', 'status_reason', 'version');
--> statement-breakpoint
CREATE TRIGGER related_party_interests_propuesto_inmutable
  BEFORE UPDATE ON related_party_interests
  FOR EACH ROW WHEN (OLD.status = 'propuesto') EXECUTE FUNCTION erp_vinculadas_inmutable('status', 'status_reason', 'version', 'reviewed_by', 'reviewed_at', 'journal_entry_id');
--> statement-breakpoint
CREATE TRIGGER related_party_interests_inmutable
  BEFORE UPDATE ON related_party_interests
  FOR EACH ROW WHEN (OLD.status <> 'propuesto') EXECUTE FUNCTION erp_vinculadas_inmutable('status', 'status_reason', 'version');
