CREATE TABLE "escenarios_what_if" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"nombre" text NOT NULL,
	"descripcion" text,
	"alcance" text NOT NULL,
	"project_ids" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"parametros" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"estado" text DEFAULT 'borrador' NOT NULL,
	"base" jsonb,
	"resultado" jsonb,
	"huella" text,
	"calculado_at" timestamp with time zone,
	"created_by" uuid,
	"version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "escenarios_what_if_alcance_check" CHECK ("escenarios_what_if"."alcance" IN ('obra', 'cartera')),
	CONSTRAINT "escenarios_what_if_estado_check" CHECK ("escenarios_what_if"."estado" IN ('borrador', 'calculado')),
	CONSTRAINT "escenarios_what_if_calculo_check" CHECK ("escenarios_what_if"."estado" = 'borrador' OR ("escenarios_what_if"."huella" IS NOT NULL AND "escenarios_what_if"."resultado" IS NOT NULL AND "escenarios_what_if"."calculado_at" IS NOT NULL)),
	CONSTRAINT "escenarios_what_if_version_check" CHECK ("escenarios_what_if"."version" >= 1)
);
--> statement-breakpoint
ALTER TABLE "escenarios_what_if" ADD CONSTRAINT "escenarios_what_if_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "escenarios_what_if" ADD CONSTRAINT "escenarios_what_if_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "escenarios_what_if_nombre_unique" ON "escenarios_what_if" USING btree ("company_id","nombre");--> statement-breakpoint
CREATE INDEX "escenarios_what_if_company_estado_idx" ON "escenarios_what_if" USING btree ("company_id","estado","updated_at");