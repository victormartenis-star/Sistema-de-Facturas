CREATE TABLE "subcontrata_edt_imputaciones" (
	"company_id" uuid NOT NULL,
	"cert_id" uuid NOT NULL,
	"version" integer NOT NULL,
	"orden" integer NOT NULL,
	"actividad_id" uuid NOT NULL,
	"linea_medicion_id" uuid,
	"partida_historica_id" uuid,
	"unidad" text,
	"cantidad" bigint,
	"importe_centimos" bigint NOT NULL,
	CONSTRAINT "subcontrata_edt_imputaciones_company_id_cert_id_version_orden_pk" PRIMARY KEY("company_id","cert_id","version","orden"),
	CONSTRAINT "subcontrata_edt_imputacion_importes" CHECK ("subcontrata_edt_imputaciones"."importe_centimos" >= 0 AND "subcontrata_edt_imputaciones"."orden" >= 0),
	CONSTRAINT "subcontrata_edt_imputacion_origen" CHECK (
    NOT ("subcontrata_edt_imputaciones"."linea_medicion_id" IS NOT NULL AND "subcontrata_edt_imputaciones"."partida_historica_id" IS NOT NULL)
    AND (("subcontrata_edt_imputaciones"."linea_medicion_id" IS NOT NULL OR "subcontrata_edt_imputaciones"."partida_historica_id" IS NOT NULL) = ("subcontrata_edt_imputaciones"."cantidad" IS NOT NULL))
    AND (("subcontrata_edt_imputaciones"."unidad" IS NOT NULL) = ("subcontrata_edt_imputaciones"."cantidad" IS NOT NULL))
    AND ("subcontrata_edt_imputaciones"."cantidad" IS NULL OR "subcontrata_edt_imputaciones"."cantidad" > 0)
  )
);
--> statement-breakpoint
CREATE TABLE "subcontrata_edt_revisiones" (
	"company_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"cert_id" uuid NOT NULL,
	"version" integer NOT NULL,
	"linea_base_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "subcontrata_edt_revisiones_company_id_cert_id_version_pk" PRIMARY KEY("company_id","cert_id","version"),
	CONSTRAINT "subcontrata_edt_revision_version_positiva" CHECK ("subcontrata_edt_revisiones"."version" > 0)
);
--> statement-breakpoint
ALTER TABLE "subcontrata_edt_imputaciones" ADD CONSTRAINT "subcontrata_edt_imputaciones_actividad_id_project_phases_id_fk" FOREIGN KEY ("actividad_id") REFERENCES "public"."project_phases"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "subcontrata_edt_imputaciones" ADD CONSTRAINT "subcontrata_edt_imputaciones_linea_medicion_id_mediciones_subcontrata_lineas_id_fk" FOREIGN KEY ("linea_medicion_id") REFERENCES "public"."mediciones_subcontrata_lineas"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "subcontrata_edt_imputaciones" ADD CONSTRAINT "subcontrata_edt_imputaciones_partida_historica_id_budget_items_id_fk" FOREIGN KEY ("partida_historica_id") REFERENCES "public"."budget_items"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "subcontrata_edt_imputaciones" ADD CONSTRAINT "subcontrata_edt_imputacion_revision_fk" FOREIGN KEY ("company_id","cert_id","version") REFERENCES "public"."subcontrata_edt_revisiones"("company_id","cert_id","version") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "subcontrata_edt_revisiones" ADD CONSTRAINT "subcontrata_edt_revisiones_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "subcontrata_edt_revisiones" ADD CONSTRAINT "subcontrata_edt_revisiones_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "subcontrata_edt_revisiones" ADD CONSTRAINT "subcontrata_edt_revisiones_cert_id_certificaciones_subcontrata_id_fk" FOREIGN KEY ("cert_id") REFERENCES "public"."certificaciones_subcontrata"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "subcontrata_edt_revisiones" ADD CONSTRAINT "subcontrata_edt_revision_linea_base_fk" FOREIGN KEY ("company_id","linea_base_id") REFERENCES "public"."planificacion_lineas_base"("company_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "subcontrata_edt_imputaciones_partida_idx" ON "subcontrata_edt_imputaciones" USING btree ("company_id","partida_historica_id") WHERE "subcontrata_edt_imputaciones"."partida_historica_id" is not null;--> statement-breakpoint
CREATE INDEX "subcontrata_edt_revisiones_obra_idx" ON "subcontrata_edt_revisiones" USING btree ("company_id","project_id","cert_id","version" DESC NULLS LAST);