CREATE TABLE "compliance_hold_runs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"origin" varchar(10) NOT NULL,
	"contact_id" uuid,
	"project_id" uuid,
	"reference_date" date NOT NULL,
	"activated_count" integer DEFAULT 0 NOT NULL,
	"resolved_count" integer DEFAULT 0 NOT NULL,
	"updated_count" integer DEFAULT 0 NOT NULL,
	"retained_cents" bigint DEFAULT 0 NOT NULL,
	"executed_by" uuid,
	"version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "compliance_hold_runs_valores" CHECK ("compliance_hold_runs"."origin" IN ('manual', 'propuesta', 'revision') AND "compliance_hold_runs"."activated_count" >= 0 AND "compliance_hold_runs"."resolved_count" >= 0 AND "compliance_hold_runs"."updated_count" >= 0 AND "compliance_hold_runs"."retained_cents" >= 0 AND "compliance_hold_runs"."version" > 0)
);
--> statement-breakpoint
CREATE TABLE "compliance_payment_holds" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"contact_id" uuid NOT NULL,
	"project_id" uuid,
	"scope" varchar(15) NOT NULL,
	"hold_id" uuid NOT NULL,
	"status" varchar(10) DEFAULT 'activo' NOT NULL,
	"reasons" jsonb NOT NULL,
	"activated_run_id" uuid NOT NULL,
	"resolved_run_id" uuid,
	"resolved_at" timestamp with time zone,
	"resolution" varchar(12),
	"reviewed_at" timestamp with time zone,
	"reviewed_by" uuid,
	"version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "compliance_payment_holds_estado" CHECK ("compliance_payment_holds"."scope" IN ('documentacion', 'cae_obra') AND ("compliance_payment_holds"."scope" = 'cae_obra') = ("compliance_payment_holds"."project_id" IS NOT NULL) AND "compliance_payment_holds"."status" IN ('activo', 'resuelto') AND ("compliance_payment_holds"."status" = 'resuelto') = ("compliance_payment_holds"."resolved_at" IS NOT NULL AND "compliance_payment_holds"."resolution" IS NOT NULL AND "compliance_payment_holds"."resolved_run_id" IS NOT NULL) AND ("compliance_payment_holds"."resolution" IS NULL OR "compliance_payment_holds"."resolution" IN ('regularizada', 'exencion', 'no_aplica')) AND jsonb_typeof("compliance_payment_holds"."reasons") = 'array' AND "compliance_payment_holds"."version" > 0)
);
--> statement-breakpoint
ALTER TABLE "compliance_hold_runs" ADD CONSTRAINT "compliance_hold_runs_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "compliance_hold_runs" ADD CONSTRAINT "compliance_hold_runs_contact_id_contacts_id_fk" FOREIGN KEY ("contact_id") REFERENCES "public"."contacts"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "compliance_hold_runs" ADD CONSTRAINT "compliance_hold_runs_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "compliance_hold_runs" ADD CONSTRAINT "compliance_hold_runs_executed_by_users_id_fk" FOREIGN KEY ("executed_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "compliance_payment_holds" ADD CONSTRAINT "compliance_payment_holds_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "compliance_payment_holds" ADD CONSTRAINT "compliance_payment_holds_contact_id_contacts_id_fk" FOREIGN KEY ("contact_id") REFERENCES "public"."contacts"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "compliance_payment_holds" ADD CONSTRAINT "compliance_payment_holds_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "compliance_payment_holds" ADD CONSTRAINT "compliance_payment_holds_hold_id_supplier_payment_holds_id_fk" FOREIGN KEY ("hold_id") REFERENCES "public"."supplier_payment_holds"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "compliance_payment_holds" ADD CONSTRAINT "compliance_payment_holds_activated_run_id_compliance_hold_runs_id_fk" FOREIGN KEY ("activated_run_id") REFERENCES "public"."compliance_hold_runs"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "compliance_payment_holds" ADD CONSTRAINT "compliance_payment_holds_resolved_run_id_compliance_hold_runs_id_fk" FOREIGN KEY ("resolved_run_id") REFERENCES "public"."compliance_hold_runs"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "compliance_payment_holds" ADD CONSTRAINT "compliance_payment_holds_reviewed_by_users_id_fk" FOREIGN KEY ("reviewed_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "compliance_hold_runs_company_idx" ON "compliance_hold_runs" USING btree ("company_id","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "compliance_payment_holds_hold_unique" ON "compliance_payment_holds" USING btree ("hold_id");--> statement-breakpoint
CREATE UNIQUE INDEX "compliance_payment_holds_doc_activo" ON "compliance_payment_holds" USING btree ("company_id","contact_id") WHERE "compliance_payment_holds"."status" = 'activo' AND "compliance_payment_holds"."project_id" IS NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "compliance_payment_holds_obra_activo" ON "compliance_payment_holds" USING btree ("company_id","contact_id","project_id") WHERE "compliance_payment_holds"."status" = 'activo' AND "compliance_payment_holds"."project_id" IS NOT NULL;