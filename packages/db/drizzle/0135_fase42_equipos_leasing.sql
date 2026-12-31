-- Fase 42 (0135): leasing de equipos, estudios de compra frente a leasing y
-- de cancelación anticipada, y seguros de flota (póliza → equipo). Aditiva.
-- El UNIQUE de equipos va primero: lo usan las FK compuestas de abajo.
ALTER TABLE "equipos" ADD CONSTRAINT "equipos_company_id_unique" UNIQUE("company_id","id");--> statement-breakpoint
CREATE TABLE "equipment_leases" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"reference" varchar(40) NOT NULL,
	"equipo_id" uuid NOT NULL,
	"contact_id" uuid,
	"first_due_date" date NOT NULL,
	"term_months" integer NOT NULL,
	"principal_cents" bigint NOT NULL,
	"rate_bp" integer NOT NULL,
	"purchase_option_cents" bigint DEFAULT 0 NOT NULL,
	"cancellation_fee_bp" integer DEFAULT 0 NOT NULL,
	"installment_cents" bigint NOT NULL,
	"status" varchar(10) DEFAULT 'vigente' NOT NULL,
	"cancelled_on" date,
	"cancellation_cost_cents" bigint,
	"cancellation_study_id" uuid,
	"notes" varchar(1000),
	CONSTRAINT "equipment_leases_company_id_unique" UNIQUE("company_id","id"),
	CONSTRAINT "equipment_leases_valid" CHECK ("equipment_leases"."version" > 0 AND length(btrim("equipment_leases"."reference")) > 0
    AND "equipment_leases"."principal_cents" > 0 AND "equipment_leases"."purchase_option_cents" >= 0 AND "equipment_leases"."purchase_option_cents" < "equipment_leases"."principal_cents"
    AND "equipment_leases"."term_months" BETWEEN 1 AND 360 AND "equipment_leases"."rate_bp" BETWEEN 0 AND 10000
    AND "equipment_leases"."cancellation_fee_bp" BETWEEN 0 AND 1000 AND "equipment_leases"."installment_cents" > 0
    AND extract(day from "equipment_leases"."first_due_date") <= 28),
	CONSTRAINT "equipment_leases_status" CHECK (("equipment_leases"."status" = 'vigente' AND "equipment_leases"."cancelled_on" IS NULL AND "equipment_leases"."cancellation_cost_cents" IS NULL AND "equipment_leases"."cancellation_study_id" IS NULL)
    OR ("equipment_leases"."status" = 'cancelado' AND "equipment_leases"."cancelled_on" IS NOT NULL AND "equipment_leases"."cancellation_cost_cents" > 0 AND "equipment_leases"."cancellation_study_id" IS NOT NULL))
);
--> statement-breakpoint
CREATE TABLE "lease_studies" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"kind" varchar(16) NOT NULL,
	"equipo_id" uuid,
	"lease_id" uuid,
	"lease_version" integer,
	"study_date" date NOT NULL,
	"description" varchar(240) NOT NULL,
	"discount_rate_bp" integer NOT NULL,
	"cash_available_cents" bigint NOT NULL,
	"cash_buffer_cents" bigint NOT NULL,
	"params" jsonb NOT NULL,
	"result" jsonb NOT NULL,
	"recommendation" varchar(10) NOT NULL,
	"status" varchar(10) DEFAULT 'propuesto' NOT NULL,
	"reviewed_by" uuid,
	"reviewed_at" timestamp with time zone,
	"review_reason" varchar(500),
	CONSTRAINT "lease_studies_valid" CHECK ("lease_studies"."version" > 0 AND length(btrim("lease_studies"."description")) > 0
    AND "lease_studies"."discount_rate_bp" BETWEEN 0 AND 10000 AND "lease_studies"."cash_available_cents" >= 0 AND "lease_studies"."cash_buffer_cents" >= 0
    AND jsonb_typeof("lease_studies"."params") = 'object' AND jsonb_typeof("lease_studies"."result") = 'object'
    AND "lease_studies"."status" IN ('propuesto', 'aprobado', 'rechazado')
    AND (("lease_studies"."kind" = 'compra_leasing' AND "lease_studies"."recommendation" IN ('comprar', 'leasing')
          AND "lease_studies"."lease_id" IS NULL AND "lease_studies"."lease_version" IS NULL)
      OR ("lease_studies"."kind" = 'cancelacion' AND "lease_studies"."recommendation" IN ('cancelar', 'mantener')
          AND "lease_studies"."lease_id" IS NOT NULL AND "lease_studies"."lease_version" > 0 AND "lease_studies"."equipo_id" IS NOT NULL))),
	CONSTRAINT "lease_studies_review" CHECK (("lease_studies"."status" = 'propuesto' AND "lease_studies"."reviewed_by" IS NULL AND "lease_studies"."reviewed_at" IS NULL)
    OR ("lease_studies"."status" <> 'propuesto' AND "lease_studies"."reviewed_by" IS NOT NULL AND "lease_studies"."reviewed_at" IS NOT NULL
      AND "lease_studies"."created_by" <> "lease_studies"."reviewed_by"
      AND ("lease_studies"."status" <> 'rechazado' OR "lease_studies"."review_reason" IS NOT NULL)))
);
--> statement-breakpoint
ALTER TABLE "insurance_policies" ADD COLUMN "equipo_id" uuid;--> statement-breakpoint
ALTER TABLE "equipment_leases" ADD CONSTRAINT "equipment_leases_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "equipment_leases" ADD CONSTRAINT "equipment_leases_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "equipment_leases" ADD CONSTRAINT "equipment_leases_contact_id_contacts_id_fk" FOREIGN KEY ("contact_id") REFERENCES "public"."contacts"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "equipment_leases" ADD CONSTRAINT "equipment_leases_cancellation_study_id_lease_studies_id_fk" FOREIGN KEY ("cancellation_study_id") REFERENCES "public"."lease_studies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "equipment_leases" ADD CONSTRAINT "equipment_leases_equipo_fk" FOREIGN KEY ("company_id","equipo_id") REFERENCES "public"."equipos"("company_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "lease_studies" ADD CONSTRAINT "lease_studies_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "lease_studies" ADD CONSTRAINT "lease_studies_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "lease_studies" ADD CONSTRAINT "lease_studies_reviewed_by_users_id_fk" FOREIGN KEY ("reviewed_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "lease_studies" ADD CONSTRAINT "lease_studies_equipo_fk" FOREIGN KEY ("company_id","equipo_id") REFERENCES "public"."equipos"("company_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "lease_studies" ADD CONSTRAINT "lease_studies_lease_fk" FOREIGN KEY ("company_id","lease_id") REFERENCES "public"."equipment_leases"("company_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "equipment_leases_reference_unique" ON "equipment_leases" USING btree ("company_id","reference");--> statement-breakpoint
CREATE INDEX "equipment_leases_company_equipo_idx" ON "equipment_leases" USING btree ("company_id","equipo_id");--> statement-breakpoint
CREATE UNIQUE INDEX "lease_studies_lease_open_unique" ON "lease_studies" USING btree ("company_id","lease_id") WHERE lease_id IS NOT NULL AND status = 'propuesto';--> statement-breakpoint
CREATE INDEX "lease_studies_company_status_idx" ON "lease_studies" USING btree ("company_id","status");--> statement-breakpoint
ALTER TABLE "insurance_policies" ADD CONSTRAINT "insurance_policies_equipo_fk" FOREIGN KEY ("company_id","equipo_id") REFERENCES "public"."equipos"("company_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "insurance_policies_company_equipo_idx" ON "insurance_policies" USING btree ("company_id","equipo_id") WHERE equipo_id IS NOT NULL;
--> statement-breakpoint
-- Manual (Fase 42): un contrato de leasing no se borra; sus condiciones no
-- cambian (cuadro estable); solo pasa de vigente a cancelado, con la versión
-- +1, y cancelado ya no cambia. Solo lo cancela un estudio de cancelación
-- aprobado del mismo contrato y empresa que recomiende cancelar.
CREATE FUNCTION erp_fase42_leasing_circuito() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  libres text[] := ARRAY['status', 'cancelled_on', 'cancellation_cost_cents',
    'cancellation_study_id', 'notes', 'version'];
BEGIN
  IF TG_OP = 'DELETE'
     OR OLD.status <> 'vigente'
     OR NEW.version <> OLD.version + 1
     OR NEW.status NOT IN ('vigente', 'cancelado')
     OR to_jsonb(NEW) - libres IS DISTINCT FROM to_jsonb(OLD) - libres
     OR (NEW.status = 'cancelado' AND NOT EXISTS (
       SELECT 1 FROM lease_studies s
       WHERE s.id = NEW.cancellation_study_id AND s.company_id = NEW.company_id
         AND s.lease_id = NEW.id AND s.kind = 'cancelacion'
         AND s.recommendation = 'cancelar' AND s.status = 'aprobado'
         AND s.study_date = NEW.cancelled_on)) THEN
    RAISE EXCEPTION 'El leasing % no admite ese cambio', OLD.id
      USING ERRCODE = 'restrict_violation', CONSTRAINT = 'leasing_equipo_circuito';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER equipment_leases_circuito
  BEFORE UPDATE OR DELETE ON equipment_leases
  FOR EACH ROW EXECUTE FUNCTION erp_fase42_leasing_circuito();
--> statement-breakpoint
-- Manual (Fase 42): un estudio no se borra; propuesto solo pasa a aprobado o
-- rechazado (versión +1) sin tocar su cálculo, y decidido queda congelado.
CREATE FUNCTION erp_fase42_estudio_circuito() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  libres text[] := ARRAY['status', 'reviewed_by', 'reviewed_at', 'review_reason', 'version'];
BEGIN
  IF TG_OP = 'DELETE'
     OR OLD.status <> 'propuesto'
     OR NEW.version <> OLD.version + 1
     OR NEW.status NOT IN ('aprobado', 'rechazado')
     OR to_jsonb(NEW) - libres IS DISTINCT FROM to_jsonb(OLD) - libres THEN
    RAISE EXCEPTION 'El estudio de leasing % no admite ese cambio', OLD.id
      USING ERRCODE = 'restrict_violation', CONSTRAINT = 'estudio_leasing_circuito';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER lease_studies_circuito
  BEFORE UPDATE OR DELETE ON lease_studies
  FOR EACH ROW EXECUTE FUNCTION erp_fase42_estudio_circuito();
