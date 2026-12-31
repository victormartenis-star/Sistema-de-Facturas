CREATE TABLE "cae_habilitaciones" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"proveedor_id" uuid NOT NULL,
	"fecha_desde" date NOT NULL,
	"fecha_hasta" date NOT NULL,
	"estado" text DEFAULT 'habilitada' NOT NULL,
	"motivo" text,
	"notas" text,
	"created_by" uuid,
	"version" integer DEFAULT 1 NOT NULL,
	"deleted_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "cae_habilitaciones_estado_check" CHECK ("cae_habilitaciones"."estado" IN ('habilitada', 'suspendida')),
	CONSTRAINT "cae_habilitaciones_fechas_check" CHECK ("cae_habilitaciones"."fecha_hasta" >= "cae_habilitaciones"."fecha_desde"),
	CONSTRAINT "cae_habilitaciones_suspension_check" CHECK ("cae_habilitaciones"."estado" <> 'suspendida' OR "cae_habilitaciones"."motivo" IS NOT NULL),
	CONSTRAINT "cae_habilitaciones_version_check" CHECK ("cae_habilitaciones"."version" >= 1)
);
--> statement-breakpoint
CREATE TABLE "obra_asignaciones_trabajador" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"trabajador_id" uuid NOT NULL,
	"fecha_desde" date NOT NULL,
	"fecha_hasta" date,
	"estado" text DEFAULT 'activa' NOT NULL,
	"notas" text,
	"created_by" uuid,
	"version" integer DEFAULT 1 NOT NULL,
	"deleted_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "obra_asignaciones_trabajador_estado_check" CHECK ("obra_asignaciones_trabajador"."estado" IN ('activa', 'finalizada')),
	CONSTRAINT "obra_asignaciones_trabajador_fechas_check" CHECK ("obra_asignaciones_trabajador"."fecha_hasta" IS NULL OR "obra_asignaciones_trabajador"."fecha_hasta" >= "obra_asignaciones_trabajador"."fecha_desde"),
	CONSTRAINT "obra_asignaciones_trabajador_version_check" CHECK ("obra_asignaciones_trabajador"."version" >= 1)
);
--> statement-breakpoint
CREATE TABLE "trabajador_requisitos_prl" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"trabajador_id" uuid NOT NULL,
	"project_id" uuid,
	"tipo" text NOT NULL,
	"referencia" text,
	"fecha_emision" date NOT NULL,
	"fecha_caducidad" date,
	"rechazado" boolean DEFAULT false NOT NULL,
	"notas" text,
	"created_by" uuid,
	"version" integer DEFAULT 1 NOT NULL,
	"deleted_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "trabajador_requisitos_prl_tipo_check" CHECK ("trabajador_requisitos_prl"."tipo" IN ('formacion_prl', 'reconocimiento_medico', 'entrega_epi', 'formacion_especifica', 'otro')),
	CONSTRAINT "trabajador_requisitos_prl_fechas_check" CHECK ("trabajador_requisitos_prl"."fecha_caducidad" IS NULL OR "trabajador_requisitos_prl"."fecha_caducidad" >= "trabajador_requisitos_prl"."fecha_emision"),
	CONSTRAINT "trabajador_requisitos_prl_version_check" CHECK ("trabajador_requisitos_prl"."version" >= 1)
);
--> statement-breakpoint
ALTER TABLE "partes_personal" ADD COLUMN "version" integer DEFAULT 1 NOT NULL;--> statement-breakpoint
ALTER TABLE "projects" ADD COLUMN "control_prl_cae" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "cae_habilitaciones" ADD CONSTRAINT "cae_habilitaciones_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cae_habilitaciones" ADD CONSTRAINT "cae_habilitaciones_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cae_habilitaciones" ADD CONSTRAINT "cae_habilitaciones_proveedor_id_proveedores_id_fk" FOREIGN KEY ("proveedor_id") REFERENCES "public"."proveedores"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cae_habilitaciones" ADD CONSTRAINT "cae_habilitaciones_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "obra_asignaciones_trabajador" ADD CONSTRAINT "obra_asignaciones_trabajador_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "obra_asignaciones_trabajador" ADD CONSTRAINT "obra_asignaciones_trabajador_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "obra_asignaciones_trabajador" ADD CONSTRAINT "obra_asignaciones_trabajador_trabajador_id_trabajadores_id_fk" FOREIGN KEY ("trabajador_id") REFERENCES "public"."trabajadores"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "obra_asignaciones_trabajador" ADD CONSTRAINT "obra_asignaciones_trabajador_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "trabajador_requisitos_prl" ADD CONSTRAINT "trabajador_requisitos_prl_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "trabajador_requisitos_prl" ADD CONSTRAINT "trabajador_requisitos_prl_trabajador_id_trabajadores_id_fk" FOREIGN KEY ("trabajador_id") REFERENCES "public"."trabajadores"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "trabajador_requisitos_prl" ADD CONSTRAINT "trabajador_requisitos_prl_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "trabajador_requisitos_prl" ADD CONSTRAINT "trabajador_requisitos_prl_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "cae_habilitaciones_obra_proveedor_unique" ON "cae_habilitaciones" USING btree ("company_id","project_id","proveedor_id") WHERE deleted_at IS NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "obra_asignaciones_trabajador_activa_unique" ON "obra_asignaciones_trabajador" USING btree ("company_id","project_id","trabajador_id") WHERE deleted_at IS NULL AND estado = 'activa';--> statement-breakpoint
CREATE INDEX "obra_asignaciones_trabajador_company_trabajador_idx" ON "obra_asignaciones_trabajador" USING btree ("company_id","trabajador_id");--> statement-breakpoint
CREATE INDEX "trabajador_requisitos_prl_company_trabajador_idx" ON "trabajador_requisitos_prl" USING btree ("company_id","trabajador_id","tipo");--> statement-breakpoint
CREATE INDEX "partes_personal_company_trabajador_date_idx" ON "partes_personal" USING btree ("company_id","trabajador_id","work_date");