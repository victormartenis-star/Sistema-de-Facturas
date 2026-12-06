CREATE TYPE "public"."planificacion_linea_base_estado" AS ENUM('borrador', 'aprobada');--> statement-breakpoint
CREATE TABLE "planificacion_lineas_base" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"budget_id" uuid NOT NULL,
	"numero" integer NOT NULL,
	"status" "planificacion_linea_base_estado" DEFAULT 'borrador' NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"fecha_inicio" date,
	"fecha_fin" date,
	"presupuesto_programado_centimos" bigint NOT NULL,
	"presupuesto_sin_programar_centimos" bigint NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"approved_at" timestamp with time zone,
	CONSTRAINT "planificacion_lineas_base_obra_numero_uq" UNIQUE("company_id","project_id","numero"),
	CONSTRAINT "planificacion_lineas_base_empresa_id_uq" UNIQUE("company_id","id"),
	CONSTRAINT "planificacion_lineas_base_version_positiva" CHECK ("planificacion_lineas_base"."version" > 0 and "planificacion_lineas_base"."numero" > 0),
	CONSTRAINT "planificacion_lineas_base_aprobacion" CHECK (("planificacion_lineas_base"."status" = 'aprobada') = ("planificacion_lineas_base"."approved_at" is not null)),
	CONSTRAINT "planificacion_lineas_base_fechas" CHECK (
      ("planificacion_lineas_base"."fecha_inicio" is null and "planificacion_lineas_base"."fecha_fin" is null and "planificacion_lineas_base"."presupuesto_programado_centimos" = 0)
      or ("planificacion_lineas_base"."fecha_inicio" is not null and "planificacion_lineas_base"."fecha_fin" is not null and "planificacion_lineas_base"."fecha_inicio" <= "planificacion_lineas_base"."fecha_fin")
    )
);
--> statement-breakpoint
CREATE TABLE "planificacion_linea_base_meses" (
	"company_id" uuid NOT NULL,
	"linea_base_id" uuid NOT NULL,
	"mes" varchar(7) NOT NULL,
	"pv_centimos" bigint NOT NULL,
	CONSTRAINT "planificacion_linea_base_meses_company_id_linea_base_id_mes_pk" PRIMARY KEY("company_id","linea_base_id","mes"),
	CONSTRAINT "planificacion_linea_base_meses_mes_valido" CHECK ("planificacion_linea_base_meses"."mes" ~ '^[1-9][0-9]{3}-(0[1-9]|1[0-2])$')
);
--> statement-breakpoint
ALTER TABLE "planificacion_lineas_base" ADD CONSTRAINT "planificacion_lineas_base_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "planificacion_lineas_base" ADD CONSTRAINT "planificacion_lineas_base_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "planificacion_lineas_base" ADD CONSTRAINT "planificacion_lineas_base_budget_id_budgets_id_fk" FOREIGN KEY ("budget_id") REFERENCES "public"."budgets"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "planificacion_linea_base_meses" ADD CONSTRAINT "planificacion_linea_base_meses_cabecera_fk" FOREIGN KEY ("company_id","linea_base_id") REFERENCES "public"."planificacion_lineas_base"("company_id","id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
CREATE FUNCTION planificacion_proteger_linea_base() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP <> 'INSERT' AND OLD.status = 'aprobada' THEN
    RAISE EXCEPTION 'La línea base aprobada es inmutable' USING ERRCODE = '23514';
  END IF;
  IF TG_OP = 'DELETE' THEN
    RETURN OLD;
  END IF;
  IF NEW.status = 'aprobada' THEN
    IF TG_OP = 'INSERT' THEN
      RAISE EXCEPTION 'La línea base debe generarse en borrador' USING ERRCODE = '23514';
    END IF;
    IF NEW.presupuesto_programado_centimos <> (
      SELECT coalesce(sum(m.pv_centimos), 0)
      FROM planificacion_linea_base_meses m
      WHERE m.company_id = NEW.company_id AND m.linea_base_id = NEW.id
    ) THEN
      RAISE EXCEPTION 'El desglose mensual no cuadra con el presupuesto programado' USING ERRCODE = '23514';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER planificacion_proteger_linea_base
  BEFORE INSERT OR UPDATE OR DELETE ON planificacion_lineas_base
  FOR EACH ROW EXECUTE FUNCTION planificacion_proteger_linea_base();
--> statement-breakpoint
CREATE FUNCTION planificacion_proteger_mes_base() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP <> 'INSERT' THEN
    RAISE EXCEPTION 'El desglose mensual de la línea base es inmutable' USING ERRCODE = '23514';
  END IF;
  -- El bloqueo serializa las nuevas filas con la aprobación de la cabecera.
  PERFORM 1 FROM planificacion_lineas_base
    WHERE company_id = NEW.company_id AND id = NEW.linea_base_id AND status = 'borrador'
    FOR SHARE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'El mes requiere una línea base en borrador' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER planificacion_proteger_mes_base
  BEFORE INSERT OR UPDATE OR DELETE ON planificacion_linea_base_meses
  FOR EACH ROW EXECUTE FUNCTION planificacion_proteger_mes_base();
