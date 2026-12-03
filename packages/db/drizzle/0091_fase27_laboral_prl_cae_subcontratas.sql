ALTER TYPE "public"."documento_prl_type" ADD VALUE 'tc1';--> statement-breakpoint
ALTER TYPE "public"."documento_prl_type" ADD VALUE 'tc2';--> statement-breakpoint
CREATE TABLE "prl_cae_alertas" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"accion" text NOT NULL,
	"entidad_id" uuid,
	"trabajador_id" uuid,
	"proveedor_id" uuid,
	"fecha" date NOT NULL,
	"modo" text NOT NULL,
	"resultado" text NOT NULL,
	"estado" text DEFAULT 'abierta' NOT NULL,
	"incidencias" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"nota" text,
	"created_by" uuid,
	"revisada_by" uuid,
	"revisada_at" timestamp with time zone,
	"version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "prl_cae_alertas_accion_check" CHECK ("prl_cae_alertas"."accion" IN ('parte_personal', 'aprobacion_parte', 'asignacion', 'certificacion_subcontrata')),
	CONSTRAINT "prl_cae_alertas_modo_check" CHECK ("prl_cae_alertas"."modo" IN ('aviso', 'bloqueo')),
	CONSTRAINT "prl_cae_alertas_resultado_check" CHECK ("prl_cae_alertas"."resultado" IN ('bloqueado', 'permitido_con_aviso')),
	CONSTRAINT "prl_cae_alertas_estado_check" CHECK ("prl_cae_alertas"."estado" IN ('abierta', 'revisada')),
	CONSTRAINT "prl_cae_alertas_revision_check" CHECK ("prl_cae_alertas"."estado" = 'abierta' OR ("prl_cae_alertas"."revisada_at" IS NOT NULL AND "prl_cae_alertas"."nota" IS NOT NULL)),
	CONSTRAINT "prl_cae_alertas_version_check" CHECK ("prl_cae_alertas"."version" >= 1)
);
--> statement-breakpoint
CREATE TABLE "prl_cae_configuracion" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"modo_partes" text DEFAULT 'obra' NOT NULL,
	"modo_asignaciones" text DEFAULT 'obra' NOT NULL,
	"modo_certificaciones" text DEFAULT 'obra' NOT NULL,
	"exigir_tc" boolean DEFAULT false NOT NULL,
	"dias_aviso" integer DEFAULT 30 NOT NULL,
	"updated_by" uuid,
	"version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "prl_cae_configuracion_modos_check" CHECK ("prl_cae_configuracion"."modo_partes" IN ('obra', 'aviso', 'bloqueo') AND "prl_cae_configuracion"."modo_asignaciones" IN ('obra', 'aviso', 'bloqueo') AND "prl_cae_configuracion"."modo_certificaciones" IN ('obra', 'aviso', 'bloqueo')),
	CONSTRAINT "prl_cae_configuracion_dias_check" CHECK ("prl_cae_configuracion"."dias_aviso" BETWEEN 0 AND 365),
	CONSTRAINT "prl_cae_configuracion_version_check" CHECK ("prl_cae_configuracion"."version" >= 1)
);
--> statement-breakpoint
ALTER TABLE "partes_personal" ADD COLUMN "imputacion_coste" text DEFAULT 'obra' NOT NULL;--> statement-breakpoint
ALTER TABLE "partes_personal" ADD COLUMN "cert_subcontrata_id" uuid;--> statement-breakpoint
ALTER TABLE "prl_cae_alertas" ADD CONSTRAINT "prl_cae_alertas_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "prl_cae_alertas" ADD CONSTRAINT "prl_cae_alertas_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "prl_cae_alertas" ADD CONSTRAINT "prl_cae_alertas_trabajador_id_trabajadores_id_fk" FOREIGN KEY ("trabajador_id") REFERENCES "public"."trabajadores"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "prl_cae_alertas" ADD CONSTRAINT "prl_cae_alertas_proveedor_id_proveedores_id_fk" FOREIGN KEY ("proveedor_id") REFERENCES "public"."proveedores"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "prl_cae_alertas" ADD CONSTRAINT "prl_cae_alertas_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "prl_cae_alertas" ADD CONSTRAINT "prl_cae_alertas_revisada_by_users_id_fk" FOREIGN KEY ("revisada_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "prl_cae_configuracion" ADD CONSTRAINT "prl_cae_configuracion_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "prl_cae_configuracion" ADD CONSTRAINT "prl_cae_configuracion_updated_by_users_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "prl_cae_alertas_company_project_idx" ON "prl_cae_alertas" USING btree ("company_id","project_id","created_at");--> statement-breakpoint
CREATE INDEX "prl_cae_alertas_company_estado_idx" ON "prl_cae_alertas" USING btree ("company_id","estado");--> statement-breakpoint
CREATE UNIQUE INDEX "prl_cae_configuracion_company_unique" ON "prl_cae_configuracion" USING btree ("company_id");--> statement-breakpoint
ALTER TABLE "partes_personal" ADD CONSTRAINT "partes_personal_cert_subcontrata_id_certificaciones_subcontrata_id_fk" FOREIGN KEY ("cert_subcontrata_id") REFERENCES "public"."certificaciones_subcontrata"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "partes_personal_company_cert_idx" ON "partes_personal" USING btree ("company_id","cert_subcontrata_id");--> statement-breakpoint
ALTER TABLE "partes_personal" ADD CONSTRAINT "partes_personal_imputacion_coste_check" CHECK ("partes_personal"."imputacion_coste" IN ('obra', 'certificacion_subcontrata'));--> statement-breakpoint
ALTER TABLE "partes_personal" ADD CONSTRAINT "partes_personal_cert_subcontrata_check" CHECK ("partes_personal"."cert_subcontrata_id" IS NULL OR ("partes_personal"."imputacion_coste" = 'certificacion_subcontrata' AND "partes_personal"."approved_at" IS NOT NULL));