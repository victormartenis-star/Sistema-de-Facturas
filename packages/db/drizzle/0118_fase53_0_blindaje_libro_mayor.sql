-- Opción 4 · Tramo 53.0 — Blindaje del libro mayor y libros oficiales (100 % aditiva, sin DROP).
-- Parte generada por drizzle-kit (reordenada: los UNIQUE (company_id, id) van antes que las FK
-- compuestas que los referencian). La parte manual (triggers, función de inmutabilidad y relleno
-- de saldos) va al final: drizzle-kit no genera triggers.
CREATE TYPE "public"."official_book_kind" AS ENUM('diario', 'mayor', 'sumas_saldos', 'inventarios_cuentas_anuales');--> statement-breakpoint
CREATE TYPE "public"."official_book_status" AS ENUM('generado', 'presentado', 'legalizado', 'rechazado', 'sustituido');--> statement-breakpoint
ALTER TABLE "fiscal_periods" ADD CONSTRAINT "fiscal_periods_company_id_unique" UNIQUE("company_id","id");--> statement-breakpoint
ALTER TABLE "journal_entries" ADD CONSTRAINT "journal_entries_company_id_unique" UNIQUE("company_id","id");--> statement-breakpoint
ALTER TABLE "ledger_accounts" ADD CONSTRAINT "ledger_accounts_company_id_unique" UNIQUE("company_id","id");--> statement-breakpoint
CREATE TABLE "ledger_balances_monthly" (
	"company_id" uuid NOT NULL,
	"fiscal_year" smallint NOT NULL,
	"month" smallint NOT NULL,
	"account_id" uuid NOT NULL,
	"debit_cents" bigint DEFAULT 0 NOT NULL,
	"credit_cents" bigint DEFAULT 0 NOT NULL,
	"lines_count" integer DEFAULT 0 NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "ledger_balances_monthly_month_range" CHECK ("ledger_balances_monthly"."month" BETWEEN 0 AND 13),
	CONSTRAINT "ledger_balances_monthly_no_negativos" CHECK ("ledger_balances_monthly"."debit_cents" >= 0 AND "ledger_balances_monthly"."credit_cents" >= 0 AND "ledger_balances_monthly"."lines_count" >= 0)
);--> statement-breakpoint
CREATE TABLE "official_books" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"fiscal_year" smallint NOT NULL,
	"book" "official_book_kind" NOT NULL,
	"edition" integer NOT NULL,
	"status" "official_book_status" DEFAULT 'generado' NOT NULL,
	"official" boolean DEFAULT false NOT NULL,
	"content_hash" char(64) NOT NULL,
	"entries_count" integer NOT NULL,
	"first_number" integer,
	"last_number" integer,
	"total_debit_cents" bigint NOT NULL,
	"total_credit_cents" bigint NOT NULL,
	"generated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"generated_by" uuid,
	"presented_at" timestamp with time zone,
	"legalized_at" timestamp with time zone,
	"registry_reference" varchar(80),
	"status_reason" varchar(240),
	"version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "official_books_version_positiva" CHECK ("official_books"."version" > 0),
	CONSTRAINT "official_books_edition_positiva" CHECK ("official_books"."edition" > 0),
	CONSTRAINT "official_books_hash_hex" CHECK ("official_books"."content_hash" ~ '^[0-9a-f]{64}$'),
	CONSTRAINT "official_books_totales" CHECK ("official_books"."total_debit_cents" >= 0 AND "official_books"."total_credit_cents" >= 0 AND "official_books"."entries_count" >= 0),
	CONSTRAINT "official_books_presentado_oficial" CHECK ("official_books"."status" NOT IN ('presentado', 'legalizado') OR "official_books"."official"),
	CONSTRAINT "official_books_legalizado_referencia" CHECK ("official_books"."status" <> 'legalizado' OR ("official_books"."registry_reference" IS NOT NULL AND "official_books"."legalized_at" IS NOT NULL))
);--> statement-breakpoint
ALTER TABLE "journal_entries" ADD COLUMN "created_tx" bigint DEFAULT (pg_current_xact_id()::text)::bigint NOT NULL;--> statement-breakpoint
ALTER TABLE "ledger_balances_monthly" ADD CONSTRAINT "ledger_balances_monthly_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ledger_balances_monthly" ADD CONSTRAINT "ledger_balances_monthly_account_empresa_fk" FOREIGN KEY ("company_id","account_id") REFERENCES "public"."ledger_accounts"("company_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "official_books" ADD CONSTRAINT "official_books_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "official_books" ADD CONSTRAINT "official_books_generated_by_users_id_fk" FOREIGN KEY ("generated_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "ledger_balances_monthly_unique" ON "ledger_balances_monthly" USING btree ("company_id","fiscal_year","month","account_id");--> statement-breakpoint
CREATE INDEX "ledger_balances_monthly_company_account_idx" ON "ledger_balances_monthly" USING btree ("company_id","account_id","fiscal_year");--> statement-breakpoint
CREATE UNIQUE INDEX "official_books_company_year_book_edition_unique" ON "official_books" USING btree ("company_id","fiscal_year","book","edition");--> statement-breakpoint
CREATE UNIQUE INDEX "official_books_vivo_unique" ON "official_books" USING btree ("company_id","fiscal_year","book") WHERE status IN ('generado', 'presentado', 'legalizado');--> statement-breakpoint
ALTER TABLE "journal_entries" ADD CONSTRAINT "journal_entries_reverses_empresa_fk" FOREIGN KEY ("company_id","reverses_id") REFERENCES "public"."journal_entries"("company_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "journal_entries" ADD CONSTRAINT "journal_entries_reversed_by_empresa_fk" FOREIGN KEY ("company_id","reversed_by_id") REFERENCES "public"."journal_entries"("company_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "journal_entry_lines" ADD CONSTRAINT "journal_entry_lines_entry_empresa_fk" FOREIGN KEY ("company_id","entry_id") REFERENCES "public"."journal_entries"("company_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "journal_entry_lines" ADD CONSTRAINT "journal_entry_lines_account_empresa_fk" FOREIGN KEY ("company_id","account_id") REFERENCES "public"."ledger_accounts"("company_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "journal_entries_reverses_unique" ON "journal_entries" USING btree ("reverses_id") WHERE reverses_id IS NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "journal_entries_reversed_by_unique" ON "journal_entries" USING btree ("reversed_by_id") WHERE reversed_by_id IS NOT NULL;--> statement-breakpoint
-- ───────────── Parte manual (Tramo 53.0) ─────────────
-- 1) Inmutabilidad: la versión de 0049 más `created_tx` entre las columnas fijas.
CREATE OR REPLACE FUNCTION erp_asiento_inmutable() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF TG_TABLE_NAME = 'journal_entry_lines' OR TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'Los asientos contabilizados son inmutables: corrígelos con un contra-asiento'
      USING ERRCODE = 'restrict_violation';
  END IF;
  IF OLD.status = 'anulado'
     OR NEW.status <> 'anulado'
     OR NEW.reversed_by_id IS NULL
     OR (NEW.id, NEW.company_id, NEW.number, NEW.fiscal_year, NEW.entry_date,
         NEW.description, NEW.source, NEW.source_id, NEW.reverses_id,
         NEW.total_amount, NEW.created_by, NEW.created_at, NEW.created_tx)
        IS DISTINCT FROM
        (OLD.id, OLD.company_id, OLD.number, OLD.fiscal_year, OLD.entry_date,
         OLD.description, OLD.source, OLD.source_id, OLD.reverses_id,
         OLD.total_amount, OLD.created_by, OLD.created_at, OLD.created_tx) THEN
    RAISE EXCEPTION 'Los asientos contabilizados son inmutables: solo se anulan con un contra-asiento'
      USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
-- 2) Líneas: solo en la transacción que creó el asiento (un asiento confirmado
--    no recibe líneas) y con obra, centro y tercero de la misma empresa. La
--    empresa de la cabecera y de la cuenta la garantizan las FK compuestas.
CREATE OR REPLACE FUNCTION erp_linea_asiento_abierto() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  v_tx bigint;
BEGIN
  SELECT created_tx INTO v_tx FROM journal_entries WHERE id = NEW.entry_id;
  IF v_tx IS DISTINCT FROM (pg_current_xact_id()::text)::bigint THEN
    RAISE EXCEPTION 'El asiento % ya está contabilizado: no admite líneas nuevas (corrígelo con un contra-asiento)', NEW.entry_id
      USING ERRCODE = 'restrict_violation';
  END IF;
  IF NEW.project_id IS NOT NULL AND NOT EXISTS (
       SELECT 1 FROM projects WHERE id = NEW.project_id AND company_id = NEW.company_id) THEN
    RAISE EXCEPTION 'La obra de la línea no es de la empresa del asiento'
      USING ERRCODE = 'foreign_key_violation';
  END IF;
  IF NEW.cost_center_id IS NOT NULL AND NOT EXISTS (
       SELECT 1 FROM cost_centers WHERE id = NEW.cost_center_id AND company_id = NEW.company_id) THEN
    RAISE EXCEPTION 'El centro de coste de la línea no es de la empresa del asiento'
      USING ERRCODE = 'foreign_key_violation';
  END IF;
  IF NEW.contact_id IS NOT NULL AND NOT EXISTS (
       SELECT 1 FROM contacts WHERE id = NEW.contact_id AND company_id = NEW.company_id) THEN
    RAISE EXCEPTION 'El tercero de la línea no es de la empresa del asiento'
      USING ERRCODE = 'foreign_key_violation';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER journal_entry_lines_asiento_abierto
  BEFORE INSERT ON journal_entry_lines
  FOR EACH ROW EXECUTE FUNCTION erp_linea_asiento_abierto();
--> statement-breakpoint
-- 3) Numeración correlativa sin huecos por empresa y ejercicio, la misma regla
--    que `siguienteNumeroAsiento` (@erp/shared): la apertura toma el 1 si está
--    libre; con continuidad (asientos el ejercicio anterior) el 1 queda
--    reservado y los demás empiezan en el 2; si no, máximo + 1.
CREATE OR REPLACE FUNCTION erp_asiento_numeracion() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  v_max integer;
  v_uno_libre boolean;
  v_reservada boolean;
  v_esperado integer;
BEGIN
  SELECT coalesce(max(number), 0) INTO v_max
    FROM journal_entries
   WHERE company_id = NEW.company_id AND fiscal_year = NEW.fiscal_year;
  v_uno_libre := NOT EXISTS (
    SELECT 1 FROM journal_entries
     WHERE company_id = NEW.company_id AND fiscal_year = NEW.fiscal_year AND number = 1);
  v_reservada := EXISTS (
    SELECT 1 FROM journal_entries
     WHERE company_id = NEW.company_id AND fiscal_year = NEW.fiscal_year - 1);
  IF NEW.source = 'apertura_ejercicio' AND v_uno_libre THEN
    v_esperado := 1;
  ELSIF v_reservada AND v_uno_libre THEN
    v_esperado := greatest(v_max, 1) + 1;
  ELSE
    v_esperado := v_max + 1;
  END IF;
  IF NEW.number IS DISTINCT FROM v_esperado THEN
    RAISE EXCEPTION 'Numeración de asientos no correlativa en %: se esperaba el % y llega el %', NEW.fiscal_year, v_esperado, NEW.number
      USING ERRCODE = 'check_violation', CONSTRAINT = 'journal_entries_numeracion_correlativa';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER journal_entries_numeracion
  BEFORE INSERT ON journal_entries
  FOR EACH ROW EXECUTE FUNCTION erp_asiento_numeracion();
--> statement-breakpoint
-- 4) Saldos mensuales (ADR-F2) de los asientos ya existentes, con la regla de
--    `periodoSaldo`: 0 apertura, 13 regularización/cierre, mes en el resto; el
--    contra-asiento va al período del asiento anulado.
INSERT INTO ledger_balances_monthly
  (company_id, fiscal_year, month, account_id, debit_cents, credit_cents, lines_count)
SELECT l.company_id,
       je.fiscal_year,
       (CASE
          WHEN coalesce(CASE WHEN je.source = 'anulacion' THEN o.source END, je.source)::text = 'apertura_ejercicio' THEN 0
          WHEN coalesce(CASE WHEN je.source = 'anulacion' THEN o.source END, je.source)::text
               IN ('regularizacion_ejercicio', 'cierre_ejercicio') THEN 13
          ELSE extract(month FROM je.entry_date)::int
        END)::smallint,
       l.account_id,
       sum(round(l.debit * 100))::bigint,
       sum(round(l.credit * 100))::bigint,
       count(*)::int
  FROM journal_entry_lines l
  JOIN journal_entries je ON je.id = l.entry_id
  LEFT JOIN journal_entries o ON o.id = je.reverses_id
 GROUP BY 1, 2, 3, 4;
