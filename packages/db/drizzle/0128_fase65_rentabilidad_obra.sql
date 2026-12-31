CREATE TABLE "project_closeouts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"project_id" uuid NOT NULL,
	"status" varchar(12) DEFAULT 'borrador' NOT NULL,
	"lessons" text NOT NULL,
	"figures" jsonb NOT NULL,
	"final_sale_cents" bigint NOT NULL,
	"final_cost_cents" bigint NOT NULL,
	"pending_retentions_cents" bigint NOT NULL,
	"pending_guarantees_cents" bigint NOT NULL,
	"updated_by" uuid NOT NULL,
	"approved_by" uuid,
	"approved_at" timestamp with time zone,
	CONSTRAINT "project_closeouts_company_id_unique" UNIQUE("company_id","id"),
	CONSTRAINT "project_closeouts_valid" CHECK ("project_closeouts"."version" > 0
    AND "project_closeouts"."status" IN ('borrador', 'aprobada')
    AND char_length("project_closeouts"."lessons") BETWEEN 1 AND 8000
    AND "project_closeouts"."pending_retentions_cents" >= 0 AND "project_closeouts"."pending_guarantees_cents" >= 0
    AND ("project_closeouts"."status" = 'aprobada') = ("project_closeouts"."approved_by" IS NOT NULL)
    AND ("project_closeouts"."approved_by" IS NULL) = ("project_closeouts"."approved_at" IS NULL)
    AND ("project_closeouts"."approved_by" IS NULL OR "project_closeouts"."approved_by" <> "project_closeouts"."updated_by"))
);
--> statement-breakpoint
CREATE TABLE "project_committee_packages" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"period" char(7) NOT NULL,
	"cutoff" date NOT NULL,
	"summary" jsonb NOT NULL,
	"fingerprint" char(64) NOT NULL,
	CONSTRAINT "project_committee_packages_company_id_unique" UNIQUE("company_id","id"),
	CONSTRAINT "project_committee_packages_valid" CHECK ("project_committee_packages"."version" > 0
    AND "project_committee_packages"."period" ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'
    AND "project_committee_packages"."fingerprint" ~ '^[0-9a-f]{64}$')
);
--> statement-breakpoint
CREATE TABLE "project_economic_profiles" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"project_id" uuid NOT NULL,
	"typology" varchar(16) NOT NULL,
	"client_id" uuid,
	"bid_sale_cents" bigint,
	"bid_cost_cents" bigint,
	"target_margin_bp" integer,
	"source" varchar(500),
	"updated_by" uuid NOT NULL,
	CONSTRAINT "project_economic_profiles_company_id_unique" UNIQUE("company_id","id"),
	CONSTRAINT "project_economic_profiles_valid" CHECK ("project_economic_profiles"."version" > 0
    AND "project_economic_profiles"."typology" IN ('residencial', 'rehabilitacion', 'mantenimiento', 'obra_civil', 'industrial', 'otra')
    AND ("project_economic_profiles"."bid_sale_cents" IS NULL) = ("project_economic_profiles"."bid_cost_cents" IS NULL)
    AND ("project_economic_profiles"."bid_sale_cents" IS NULL OR ("project_economic_profiles"."bid_sale_cents" > 0 AND "project_economic_profiles"."bid_cost_cents" >= 0))
    AND ("project_economic_profiles"."target_margin_bp" IS NULL OR "project_economic_profiles"."target_margin_bp" BETWEEN -10000 AND 10000))
);
--> statement-breakpoint
CREATE TABLE "project_economics_snapshots" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"project_id" uuid NOT NULL,
	"period" char(7) NOT NULL,
	"package_id" uuid,
	"executed_cents" bigint,
	"certified_cents" bigint,
	"invoiced_cents" bigint,
	"collected_cents" bigint,
	"actual_cost_cents" bigint,
	"contract_cents" bigint,
	"eac_cost_cents" bigint,
	"forecast_margin_cents" bigint,
	"backlog_cents" bigint,
	"sheet" jsonb,
	"comment" text,
	"comment_by" uuid,
	"comment_at" timestamp with time zone,
	CONSTRAINT "project_economics_snapshots_company_id_unique" UNIQUE("company_id","id"),
	CONSTRAINT "project_economics_snapshots_valid" CHECK ("project_economics_snapshots"."version" > 0
    AND "project_economics_snapshots"."period" ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'
    AND ("project_economics_snapshots"."comment" IS NULL) = ("project_economics_snapshots"."comment_by" IS NULL)
    AND ("project_economics_snapshots"."comment" IS NULL) = ("project_economics_snapshots"."comment_at" IS NULL)
    AND ("project_economics_snapshots"."comment" IS NULL OR char_length("project_economics_snapshots"."comment") BETWEEN 1 AND 4000)
    AND ("project_economics_snapshots"."package_id" IS NULL) = ("project_economics_snapshots"."sheet" IS NULL)
    AND ("project_economics_snapshots"."package_id" IS NULL) = ("project_economics_snapshots"."executed_cents" IS NULL)
    AND ("project_economics_snapshots"."package_id" IS NULL OR ("project_economics_snapshots"."certified_cents" IS NOT NULL
      AND "project_economics_snapshots"."invoiced_cents" IS NOT NULL AND "project_economics_snapshots"."collected_cents" IS NOT NULL
      AND "project_economics_snapshots"."actual_cost_cents" IS NOT NULL AND "project_economics_snapshots"."eac_cost_cents" IS NOT NULL
      AND "project_economics_snapshots"."backlog_cents" IS NOT NULL)))
);
--> statement-breakpoint
CREATE TABLE "project_risk_flags" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"project_id" uuid NOT NULL,
	"kind" varchar(32) NOT NULL,
	"severity" varchar(8) NOT NULL,
	"status" varchar(12) DEFAULT 'abierta' NOT NULL,
	"value" varchar(40) NOT NULL,
	"threshold" varchar(40) NOT NULL,
	"detail" jsonb NOT NULL,
	"last_seen_at" timestamp with time zone DEFAULT now() NOT NULL,
	"acknowledged_by" uuid,
	"acknowledged_at" timestamp with time zone,
	"acknowledge_reason" varchar(500),
	"resolved_at" timestamp with time zone,
	CONSTRAINT "project_risk_flags_company_id_unique" UNIQUE("company_id","id"),
	CONSTRAINT "project_risk_flags_valid" CHECK ("project_risk_flags"."version" > 0
    AND "project_risk_flags"."kind" IN ('margen_bajo_objetivo', 'perdida_prevista', 'desviacion_coste', 'cpi_bajo', 'spi_bajo', 'produccion_sin_certificar', 'cobro_atascado', 'retenciones_atascadas', 'modificados_pendientes')
    AND "project_risk_flags"."severity" IN ('alta', 'media')
    AND "project_risk_flags"."status" IN ('abierta', 'reconocida', 'resuelta')
    AND ("project_risk_flags"."acknowledged_at" IS NULL) = ("project_risk_flags"."acknowledged_by" IS NULL)
    AND ("project_risk_flags"."acknowledged_at" IS NULL) = ("project_risk_flags"."acknowledge_reason" IS NULL)
    AND ("project_risk_flags"."status" = 'resuelta' OR ("project_risk_flags"."status" = 'abierta') = ("project_risk_flags"."acknowledged_at" IS NULL))
    AND ("project_risk_flags"."status" = 'resuelta') = ("project_risk_flags"."resolved_at" IS NOT NULL))
);
--> statement-breakpoint
ALTER TABLE "project_closeouts" ADD CONSTRAINT "project_closeouts_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_closeouts" ADD CONSTRAINT "project_closeouts_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_closeouts" ADD CONSTRAINT "project_closeouts_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_closeouts" ADD CONSTRAINT "project_closeouts_updated_by_users_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_closeouts" ADD CONSTRAINT "project_closeouts_approved_by_users_id_fk" FOREIGN KEY ("approved_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_committee_packages" ADD CONSTRAINT "project_committee_packages_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_committee_packages" ADD CONSTRAINT "project_committee_packages_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_economic_profiles" ADD CONSTRAINT "project_economic_profiles_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_economic_profiles" ADD CONSTRAINT "project_economic_profiles_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_economic_profiles" ADD CONSTRAINT "project_economic_profiles_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_economic_profiles" ADD CONSTRAINT "project_economic_profiles_updated_by_users_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_economic_profiles" ADD CONSTRAINT "project_economic_profiles_client_fk" FOREIGN KEY ("company_id","client_id") REFERENCES "public"."contacts"("company_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_economics_snapshots" ADD CONSTRAINT "project_economics_snapshots_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_economics_snapshots" ADD CONSTRAINT "project_economics_snapshots_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_economics_snapshots" ADD CONSTRAINT "project_economics_snapshots_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_economics_snapshots" ADD CONSTRAINT "project_economics_snapshots_comment_by_users_id_fk" FOREIGN KEY ("comment_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_economics_snapshots" ADD CONSTRAINT "project_economics_snapshots_package_fk" FOREIGN KEY ("company_id","package_id") REFERENCES "public"."project_committee_packages"("company_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_risk_flags" ADD CONSTRAINT "project_risk_flags_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_risk_flags" ADD CONSTRAINT "project_risk_flags_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_risk_flags" ADD CONSTRAINT "project_risk_flags_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_risk_flags" ADD CONSTRAINT "project_risk_flags_acknowledged_by_users_id_fk" FOREIGN KEY ("acknowledged_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "project_closeouts_project_unique" ON "project_closeouts" USING btree ("company_id","project_id");--> statement-breakpoint
CREATE UNIQUE INDEX "project_committee_packages_period_unique" ON "project_committee_packages" USING btree ("company_id","period");--> statement-breakpoint
CREATE UNIQUE INDEX "project_economic_profiles_project_unique" ON "project_economic_profiles" USING btree ("company_id","project_id");--> statement-breakpoint
CREATE UNIQUE INDEX "project_economics_snapshots_period_unique" ON "project_economics_snapshots" USING btree ("company_id","project_id","period");--> statement-breakpoint
CREATE INDEX "project_economics_snapshots_package_idx" ON "project_economics_snapshots" USING btree ("company_id","package_id");--> statement-breakpoint
CREATE UNIQUE INDEX "project_risk_flags_open_unique" ON "project_risk_flags" USING btree ("company_id","project_id","kind") WHERE status <> 'resuelta';--> statement-breakpoint
CREATE INDEX "project_risk_flags_company_status_idx" ON "project_risk_flags" USING btree ("company_id","status");--> statement-breakpoint
-- A mano (drizzle-kit no genera funciones ni triggers).
-- Nada de la Fase 65 se borra. Lo congelado o aprobado no cambia; en lo demás,
-- cada trigger dice qué columnas pueden cambiar.
CREATE FUNCTION erp_economia_obra_inmutable() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  -- Sin argumentos, TG_ARGV es NULL: se toma como lista vacía.
  IF TG_OP = 'DELETE' OR to_jsonb(NEW) - coalesce(TG_ARGV, '{}') IS DISTINCT FROM to_jsonb(OLD) - coalesce(TG_ARGV, '{}') THEN
    RAISE EXCEPTION 'El registro % de % no admite ese cambio', OLD.id, TG_TABLE_NAME
      USING ERRCODE = 'restrict_violation', CONSTRAINT = 'economia_obra_inmutable';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER project_economic_profiles_sin_borrar
  BEFORE DELETE ON project_economic_profiles
  FOR EACH ROW EXECUTE FUNCTION erp_economia_obra_inmutable();
--> statement-breakpoint
CREATE TRIGGER project_committee_packages_inmutable
  BEFORE UPDATE OR DELETE ON project_committee_packages
  FOR EACH ROW EXECUTE FUNCTION erp_economia_obra_inmutable();
--> statement-breakpoint
CREATE TRIGGER project_economics_snapshots_sin_borrar
  BEFORE DELETE ON project_economics_snapshots
  FOR EACH ROW EXECUTE FUNCTION erp_economia_obra_inmutable();
--> statement-breakpoint
CREATE TRIGGER project_economics_snapshots_congelada
  BEFORE UPDATE ON project_economics_snapshots
  FOR EACH ROW WHEN (OLD.package_id IS NOT NULL) EXECUTE FUNCTION erp_economia_obra_inmutable();
--> statement-breakpoint
CREATE TRIGGER project_risk_flags_inmutable
  BEFORE UPDATE OR DELETE ON project_risk_flags
  FOR EACH ROW EXECUTE FUNCTION erp_economia_obra_inmutable('status', 'severity', 'value', 'threshold', 'detail', 'last_seen_at', 'acknowledged_by', 'acknowledged_at', 'acknowledge_reason', 'resolved_at', 'version', 'updated_at');
--> statement-breakpoint
CREATE TRIGGER project_closeouts_sin_borrar
  BEFORE DELETE ON project_closeouts
  FOR EACH ROW EXECUTE FUNCTION erp_economia_obra_inmutable();
--> statement-breakpoint
CREATE TRIGGER project_closeouts_aprobada
  BEFORE UPDATE ON project_closeouts
  FOR EACH ROW WHEN (OLD.status = 'aprobada') EXECUTE FUNCTION erp_economia_obra_inmutable();
