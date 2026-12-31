-- Fase 53, Bloque A: catálogo PGC, atributos, mapeos e importación histórica (aditiva).
CREATE TYPE "public"."historical_import_status" AS ENUM('borrador', 'confirmado');--> statement-breakpoint
ALTER TYPE "public"."journal_entry_source" ADD VALUE 'importacion_historica';--> statement-breakpoint
CREATE TABLE "account_mappings" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"external_code" varchar(12) NOT NULL,
	"account_id" uuid NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "account_mappings_version_positive" CHECK ("account_mappings"."version" > 0)
);
--> statement-breakpoint
CREATE TABLE "chart_templates" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"code" varchar(16) NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "chart_templates_version_positive" CHECK ("chart_templates"."version" > 0)
);
--> statement-breakpoint
CREATE TABLE "historical_imports" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"fiscal_year" smallint NOT NULL,
	"month" smallint NOT NULL,
	"source_hash" char(64) NOT NULL,
	"rows" jsonb NOT NULL,
	"status" "historical_import_status" DEFAULT 'borrador' NOT NULL,
	"prepared_by" uuid NOT NULL,
	"confirmed_by" uuid,
	"journal_entry_id" uuid,
	"version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"confirmed_at" timestamp with time zone,
	CONSTRAINT "historical_imports_year_range" CHECK ("historical_imports"."fiscal_year" BETWEEN 2024 AND 2026),
	CONSTRAINT "historical_imports_month_range" CHECK ("historical_imports"."month" BETWEEN 1 AND 12),
	CONSTRAINT "historical_imports_version_positive" CHECK ("historical_imports"."version" > 0),
	CONSTRAINT "historical_imports_hash_hex" CHECK ("historical_imports"."source_hash" ~ '^[0-9a-f]{64}$')
);
--> statement-breakpoint
CREATE TABLE "ledger_account_versions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"account_id" uuid NOT NULL,
	"version" integer NOT NULL,
	"effective_from" date NOT NULL,
	"snapshot" jsonb NOT NULL,
	"changed_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "ledger_account_versions_version_positive" CHECK ("ledger_account_versions"."version" > 0)
);
--> statement-breakpoint
ALTER TABLE "ledger_accounts" ADD COLUMN "masa_balance" varchar(40);--> statement-breakpoint
ALTER TABLE "ledger_accounts" ADD COLUMN "partida_pyg_detalle" varchar(80);--> statement-breakpoint
ALTER TABLE "ledger_accounts" ADD COLUMN "naturaleza_coste" varchar(16);--> statement-breakpoint
ALTER TABLE "ledger_accounts" ADD COLUMN "porcentaje_variable" smallint;--> statement-breakpoint
ALTER TABLE "ledger_accounts" ADD COLUMN "recurrente" boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE "ledger_accounts" ADD COLUMN "tratamiento_fiscal" varchar(32);--> statement-breakpoint
ALTER TABLE "ledger_accounts" ADD COLUMN "tratamiento_iva" varchar(16);--> statement-breakpoint
ALTER TABLE "ledger_accounts" ADD COLUMN "ciclo" varchar(24);--> statement-breakpoint
ALTER TABLE "ledger_accounts" ADD COLUMN "deuda_financiera" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "ledger_accounts" ADD COLUMN "requiere_desglose" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "ledger_accounts" ADD COLUMN "umbral_desglose_centimos" bigint;--> statement-breakpoint
ALTER TABLE "ledger_accounts" ADD COLUMN "vinculada" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "ledger_accounts" ADD COLUMN "bloqueada" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "ledger_accounts" ADD COLUMN "motivo_bloqueo" varchar(240);--> statement-breakpoint
ALTER TABLE "account_mappings" ADD CONSTRAINT "account_mappings_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "account_mappings" ADD CONSTRAINT "account_mappings_account_empresa_fk" FOREIGN KEY ("company_id","account_id") REFERENCES "public"."ledger_accounts"("company_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "chart_templates" ADD CONSTRAINT "chart_templates_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "historical_imports" ADD CONSTRAINT "historical_imports_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "historical_imports" ADD CONSTRAINT "historical_imports_prepared_by_users_id_fk" FOREIGN KEY ("prepared_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "historical_imports" ADD CONSTRAINT "historical_imports_confirmed_by_users_id_fk" FOREIGN KEY ("confirmed_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "historical_imports" ADD CONSTRAINT "historical_imports_entry_empresa_fk" FOREIGN KEY ("company_id","journal_entry_id") REFERENCES "public"."journal_entries"("company_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ledger_account_versions" ADD CONSTRAINT "ledger_account_versions_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ledger_account_versions" ADD CONSTRAINT "ledger_account_versions_changed_by_users_id_fk" FOREIGN KEY ("changed_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ledger_account_versions" ADD CONSTRAINT "ledger_account_versions_account_empresa_fk" FOREIGN KEY ("company_id","account_id") REFERENCES "public"."ledger_accounts"("company_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "account_mappings_company_external_unique" ON "account_mappings" USING btree ("company_id","external_code");--> statement-breakpoint
CREATE UNIQUE INDEX "chart_templates_company_code_unique" ON "chart_templates" USING btree ("company_id","code");--> statement-breakpoint
CREATE UNIQUE INDEX "historical_imports_company_period_unique" ON "historical_imports" USING btree ("company_id","fiscal_year","month");--> statement-breakpoint
CREATE INDEX "historical_imports_company_hash_idx" ON "historical_imports" USING btree ("company_id","source_hash");--> statement-breakpoint
CREATE UNIQUE INDEX "ledger_account_versions_company_account_version_unique" ON "ledger_account_versions" USING btree ("company_id","account_id","version");--> statement-breakpoint
ALTER TABLE "ledger_accounts" ADD CONSTRAINT "ledger_accounts_porcentaje_variable" CHECK ("ledger_accounts"."porcentaje_variable" IS NULL OR "ledger_accounts"."porcentaje_variable" BETWEEN 0 AND 100);--> statement-breakpoint
ALTER TABLE "ledger_accounts" ADD CONSTRAINT "ledger_accounts_umbral_desglose" CHECK ("ledger_accounts"."umbral_desglose_centimos" IS NULL OR "ledger_accounts"."umbral_desglose_centimos" >= 0);
