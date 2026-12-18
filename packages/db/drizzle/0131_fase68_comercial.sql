ALTER TYPE "public"."approval_operation" ADD VALUE 'oferta';--> statement-breakpoint
CREATE TABLE "bid_competitors" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"bid_id" uuid NOT NULL,
	"name" varchar(200) NOT NULL,
	"amount_cents" bigint,
	"winner" boolean DEFAULT false NOT NULL,
	"notes" text,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "bid_competitors_valid" CHECK ("bid_competitors"."amount_cents" IS NULL OR "bid_competitors"."amount_cents" >= 0)
);
--> statement-breakpoint
CREATE TABLE "bids" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"opportunity_id" uuid NOT NULL,
	"number" smallint NOT NULL,
	"status" varchar(10) DEFAULT 'borrador' NOT NULL,
	"lines" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"cost_cents" bigint NOT NULL,
	"unpriced_lines" integer DEFAULT 0 NOT NULL,
	"target_margin_bps" integer,
	"sale_cents" bigint NOT NULL,
	"margin_bps" integer,
	"valid_until" date,
	"notes" text,
	"updated_by" uuid NOT NULL,
	"margin_approved_by" uuid,
	"margin_approved_at" timestamp with time zone,
	"submitted_by" uuid,
	"submitted_at" timestamp with time zone,
	"decided_by" uuid,
	"decided_at" timestamp with time zone,
	"decision_date" date,
	"project_id" uuid,
	"budget_id" uuid,
	CONSTRAINT "bids_company_id_unique" UNIQUE("company_id","id"),
	CONSTRAINT "bids_valid" CHECK ("bids"."version" > 0
    AND "bids"."number" > 0
    AND "bids"."status" IN ('borrador', 'presentada', 'adjudicada', 'perdida', 'sustituida')
    AND jsonb_typeof("bids"."lines") = 'array'
    AND "bids"."cost_cents" >= 0
    AND "bids"."sale_cents" >= 0
    AND "bids"."unpriced_lines" >= 0
    AND ("bids"."target_margin_bps" IS NULL OR "bids"."target_margin_bps" BETWEEN -9999 AND 9999)
    AND ("bids"."margin_bps" IS NULL OR "bids"."margin_bps" >= -1000000)
    AND ("bids"."margin_approved_by" IS NULL) = ("bids"."margin_approved_at" IS NULL)
    AND ("bids"."margin_approved_by" IS NULL OR "bids"."margin_approved_by" <> "bids"."created_by")
    AND ("bids"."submitted_by" IS NULL) = ("bids"."submitted_at" IS NULL)
    AND ("bids"."status" IN ('presentada', 'adjudicada', 'perdida') AND "bids"."submitted_by" IS NOT NULL OR "bids"."status" IN ('borrador', 'sustituida'))
    AND ("bids"."status" IN ('adjudicada', 'perdida')) = ("bids"."decided_by" IS NOT NULL)
    AND ("bids"."decided_by" IS NULL) = ("bids"."decided_at" IS NULL)
    AND ("bids"."decided_by" IS NULL) = ("bids"."decision_date" IS NULL)
    AND ("bids"."status" = 'adjudicada') = ("bids"."project_id" IS NOT NULL)
    AND ("bids"."budget_id" IS NULL OR "bids"."project_id" IS NOT NULL))
);
--> statement-breakpoint
CREATE TABLE "commercial_settings" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"min_margin_bps" integer NOT NULL,
	"updated_by" uuid NOT NULL,
	CONSTRAINT "commercial_settings_valid" CHECK ("commercial_settings"."version" > 0 AND "commercial_settings"."min_margin_bps" BETWEEN -9999 AND 9999)
);
--> statement-breakpoint
CREATE TABLE "opportunities" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"code" varchar(30) NOT NULL,
	"title" varchar(200) NOT NULL,
	"client_id" uuid,
	"typology" varchar(16) NOT NULL,
	"procurement" varchar(8) NOT NULL,
	"tender_id" uuid,
	"estimated_amount_cents" bigint,
	"probability_bps" integer NOT NULL,
	"decision_date" date,
	"stage" varchar(12) DEFAULT 'prospecto' NOT NULL,
	"project_id" uuid,
	"notes" text,
	"updated_by" uuid NOT NULL,
	"closed_by" uuid,
	"closed_at" timestamp with time zone,
	"close_reason" varchar(500),
	"winner_name" varchar(200),
	"winner_amount_cents" bigint,
	CONSTRAINT "opportunities_company_id_unique" UNIQUE("company_id","id"),
	CONSTRAINT "opportunities_valid" CHECK ("opportunities"."version" > 0
    AND "opportunities"."typology" IN ('residencial', 'rehabilitacion', 'mantenimiento', 'obra_civil', 'industrial', 'otra')
    AND "opportunities"."procurement" IN ('privada', 'publica')
    AND ("opportunities"."tender_id" IS NULL OR "opportunities"."procurement" = 'publica')
    AND "opportunities"."stage" IN ('prospecto', 'estudio', 'presentada', 'adjudicada', 'perdida', 'descartada')
    AND "opportunities"."probability_bps" BETWEEN 0 AND 10000
    AND ("opportunities"."estimated_amount_cents" IS NULL OR "opportunities"."estimated_amount_cents" >= 0)
    AND ("opportunities"."stage" = 'adjudicada') = ("opportunities"."project_id" IS NOT NULL)
    AND ("opportunities"."stage" IN ('adjudicada', 'perdida', 'descartada')) = ("opportunities"."closed_by" IS NOT NULL)
    AND ("opportunities"."closed_by" IS NULL) = ("opportunities"."closed_at" IS NULL)
    AND ("opportunities"."close_reason" IS NULL OR "opportunities"."stage" IN ('perdida', 'descartada'))
    AND ("opportunities"."stage" IN ('perdida', 'descartada')) = ("opportunities"."close_reason" IS NOT NULL)
    AND ("opportunities"."winner_name" IS NULL OR "opportunities"."stage" = 'perdida')
    AND ("opportunities"."winner_amount_cents" IS NULL OR ("opportunities"."winner_name" IS NOT NULL AND "opportunities"."winner_amount_cents" >= 0)))
);
--> statement-breakpoint
CREATE TABLE "tenders" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"reference" varchar(60) NOT NULL,
	"organism" varchar(200) NOT NULL,
	"title" varchar(300) NOT NULL,
	"typology" varchar(16) NOT NULL,
	"estimated_value_cents" bigint NOT NULL,
	"duration_months" smallint NOT NULL,
	"deadline" date NOT NULL,
	"opening_date" date,
	"required_group" char(1),
	"required_subgroup" smallint,
	"provisional_guarantee_cents" bigint,
	"solvency" text,
	"notes" text,
	"status" varchar(10) DEFAULT 'abierta' NOT NULL,
	"updated_by" uuid NOT NULL,
	"discarded_by" uuid,
	"discarded_at" timestamp with time zone,
	"discard_reason" varchar(500),
	CONSTRAINT "tenders_company_id_unique" UNIQUE("company_id","id"),
	CONSTRAINT "tenders_valid" CHECK ("tenders"."version" > 0
    AND "tenders"."typology" IN ('residencial', 'rehabilitacion', 'mantenimiento', 'obra_civil', 'industrial', 'otra')
    AND "tenders"."status" IN ('abierta', 'descartada')
    AND "tenders"."estimated_value_cents" > 0
    AND "tenders"."duration_months" BETWEEN 1 AND 600
    AND ("tenders"."opening_date" IS NULL OR "tenders"."opening_date" >= "tenders"."deadline")
    AND ("tenders"."required_group" IS NULL) = ("tenders"."required_subgroup" IS NULL)
    AND ("tenders"."required_group" IS NULL OR "tenders"."required_group" ~ '^[A-K]$')
    AND ("tenders"."required_subgroup" IS NULL OR "tenders"."required_subgroup" BETWEEN 1 AND 9)
    AND ("tenders"."provisional_guarantee_cents" IS NULL OR "tenders"."provisional_guarantee_cents" >= 0)
    AND ("tenders"."status" = 'descartada') = ("tenders"."discarded_by" IS NOT NULL)
    AND ("tenders"."discarded_by" IS NULL) = ("tenders"."discarded_at" IS NULL)
    AND ("tenders"."discarded_by" IS NULL) = ("tenders"."discard_reason" IS NULL))
);
--> statement-breakpoint
ALTER TABLE "bid_competitors" ADD CONSTRAINT "bid_competitors_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bid_competitors" ADD CONSTRAINT "bid_competitors_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bid_competitors" ADD CONSTRAINT "bid_competitors_bid_fk" FOREIGN KEY ("company_id","bid_id") REFERENCES "public"."bids"("company_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bids" ADD CONSTRAINT "bids_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bids" ADD CONSTRAINT "bids_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bids" ADD CONSTRAINT "bids_updated_by_users_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bids" ADD CONSTRAINT "bids_margin_approved_by_users_id_fk" FOREIGN KEY ("margin_approved_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bids" ADD CONSTRAINT "bids_submitted_by_users_id_fk" FOREIGN KEY ("submitted_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bids" ADD CONSTRAINT "bids_decided_by_users_id_fk" FOREIGN KEY ("decided_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bids" ADD CONSTRAINT "bids_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bids" ADD CONSTRAINT "bids_budget_id_budgets_id_fk" FOREIGN KEY ("budget_id") REFERENCES "public"."budgets"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bids" ADD CONSTRAINT "bids_opportunity_fk" FOREIGN KEY ("company_id","opportunity_id") REFERENCES "public"."opportunities"("company_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "commercial_settings" ADD CONSTRAINT "commercial_settings_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "commercial_settings" ADD CONSTRAINT "commercial_settings_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "commercial_settings" ADD CONSTRAINT "commercial_settings_updated_by_users_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "opportunities" ADD CONSTRAINT "opportunities_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "opportunities" ADD CONSTRAINT "opportunities_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "opportunities" ADD CONSTRAINT "opportunities_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "opportunities" ADD CONSTRAINT "opportunities_updated_by_users_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "opportunities" ADD CONSTRAINT "opportunities_closed_by_users_id_fk" FOREIGN KEY ("closed_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "opportunities" ADD CONSTRAINT "opportunities_client_fk" FOREIGN KEY ("company_id","client_id") REFERENCES "public"."contacts"("company_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "opportunities" ADD CONSTRAINT "opportunities_tender_fk" FOREIGN KEY ("company_id","tender_id") REFERENCES "public"."tenders"("company_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tenders" ADD CONSTRAINT "tenders_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tenders" ADD CONSTRAINT "tenders_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tenders" ADD CONSTRAINT "tenders_updated_by_users_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tenders" ADD CONSTRAINT "tenders_discarded_by_users_id_fk" FOREIGN KEY ("discarded_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "bid_competitors_bid_idx" ON "bid_competitors" USING btree ("bid_id");--> statement-breakpoint
CREATE UNIQUE INDEX "bid_competitors_winner_unique" ON "bid_competitors" USING btree ("bid_id") WHERE winner;--> statement-breakpoint
CREATE UNIQUE INDEX "bids_number_unique" ON "bids" USING btree ("opportunity_id","number");--> statement-breakpoint
CREATE UNIQUE INDEX "bids_live_unique" ON "bids" USING btree ("opportunity_id") WHERE status IN ('borrador', 'presentada');--> statement-breakpoint
CREATE INDEX "bids_company_status_idx" ON "bids" USING btree ("company_id","status");--> statement-breakpoint
CREATE UNIQUE INDEX "commercial_settings_company_unique" ON "commercial_settings" USING btree ("company_id");--> statement-breakpoint
CREATE UNIQUE INDEX "opportunities_code_unique" ON "opportunities" USING btree ("company_id","code");--> statement-breakpoint
CREATE UNIQUE INDEX "opportunities_tender_unique" ON "opportunities" USING btree ("company_id","tender_id") WHERE tender_id IS NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "opportunities_project_unique" ON "opportunities" USING btree ("project_id") WHERE project_id IS NOT NULL;--> statement-breakpoint
CREATE INDEX "opportunities_stage_idx" ON "opportunities" USING btree ("company_id","stage");--> statement-breakpoint
CREATE UNIQUE INDEX "tenders_reference_unique" ON "tenders" USING btree ("company_id","reference");--> statement-breakpoint
-- Manual (Fase 68): nada se borra y lo decidido no cambia. Cada trigger dice
-- qué columnas pueden cambiar.
CREATE FUNCTION erp_fase68_inmutable() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  -- Sin argumentos, TG_ARGV es NULL: se toma como lista vacía.
  IF TG_OP = 'DELETE' OR to_jsonb(NEW) - coalesce(TG_ARGV, '{}') IS DISTINCT FROM to_jsonb(OLD) - coalesce(TG_ARGV, '{}') THEN
    RAISE EXCEPTION 'El registro % de % no admite ese cambio', OLD.id, TG_TABLE_NAME
      USING ERRCODE = 'restrict_violation', CONSTRAINT = 'comercial_inmutable';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER tenders_sin_borrar
  BEFORE DELETE ON tenders
  FOR EACH ROW EXECUTE FUNCTION erp_fase68_inmutable();
--> statement-breakpoint
CREATE TRIGGER tenders_descartada
  BEFORE UPDATE ON tenders
  FOR EACH ROW WHEN (OLD.status = 'descartada') EXECUTE FUNCTION erp_fase68_inmutable();
--> statement-breakpoint
CREATE TRIGGER opportunities_sin_borrar
  BEFORE DELETE ON opportunities
  FOR EACH ROW EXECUTE FUNCTION erp_fase68_inmutable();
--> statement-breakpoint
CREATE TRIGGER opportunities_cerrada
  BEFORE UPDATE ON opportunities
  FOR EACH ROW WHEN (OLD.stage IN ('adjudicada', 'perdida', 'descartada')) EXECUTE FUNCTION erp_fase68_inmutable();
--> statement-breakpoint
CREATE TRIGGER bids_sin_borrar
  BEFORE DELETE ON bids
  FOR EACH ROW EXECUTE FUNCTION erp_fase68_inmutable();
--> statement-breakpoint
CREATE TRIGGER bids_presentada
  BEFORE UPDATE ON bids
  FOR EACH ROW WHEN (OLD.status = 'presentada') EXECUTE FUNCTION erp_fase68_inmutable('status', 'decided_by', 'decided_at', 'decision_date', 'project_id', 'budget_id', 'version', 'updated_at');
--> statement-breakpoint
CREATE TRIGGER bids_cerrada
  BEFORE UPDATE ON bids
  FOR EACH ROW WHEN (OLD.status IN ('adjudicada', 'perdida', 'sustituida')) EXECUTE FUNCTION erp_fase68_inmutable();
--> statement-breakpoint
CREATE TRIGGER bid_competitors_solo_alta
  BEFORE UPDATE OR DELETE ON bid_competitors
  FOR EACH ROW EXECUTE FUNCTION erp_fase68_inmutable();
