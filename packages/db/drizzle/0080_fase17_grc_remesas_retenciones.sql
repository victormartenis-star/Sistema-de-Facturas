ALTER TYPE "public"."approval_operation" ADD VALUE 'remesa_sepa';--> statement-breakpoint
ALTER TYPE "public"."approval_operation" ADD VALUE 'liberacion_retencion';--> statement-breakpoint
CREATE TABLE "retention_release_proposals" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"contact_id" uuid NOT NULL,
	"kind" varchar(10) NOT NULL,
	"side" "milestone_direction" NOT NULL,
	"guarantee_id" uuid,
	"release_date" date NOT NULL,
	"amount" numeric(14, 2) NOT NULL,
	"reason" varchar(240) NOT NULL,
	"plan" jsonb NOT NULL,
	"status" varchar(10) DEFAULT 'pendiente' NOT NULL,
	"release_id" uuid,
	"cancel_reason" varchar(240),
	"created_by" uuid,
	"version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "retention_release_proposals_valores" CHECK ("retention_release_proposals"."amount" > 0 AND "retention_release_proposals"."kind" IN ('aval', 'hito')
        AND ("retention_release_proposals"."kind" = 'aval') = ("retention_release_proposals"."guarantee_id" IS NOT NULL)
        AND "retention_release_proposals"."status" IN ('pendiente', 'ejecutada', 'anulada')
        AND ("retention_release_proposals"."status" = 'ejecutada') = ("retention_release_proposals"."release_id" IS NOT NULL)
        AND ("retention_release_proposals"."status" = 'anulada') = ("retention_release_proposals"."cancel_reason" IS NOT NULL)
        AND "retention_release_proposals"."version" >= 1)
);
--> statement-breakpoint
ALTER TABLE "retention_release_proposals" ADD CONSTRAINT "retention_release_proposals_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "retention_release_proposals" ADD CONSTRAINT "retention_release_proposals_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "retention_release_proposals" ADD CONSTRAINT "retention_release_proposals_contact_id_contacts_id_fk" FOREIGN KEY ("contact_id") REFERENCES "public"."contacts"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "retention_release_proposals" ADD CONSTRAINT "retention_release_proposals_guarantee_id_bank_guarantees_id_fk" FOREIGN KEY ("guarantee_id") REFERENCES "public"."bank_guarantees"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "retention_release_proposals" ADD CONSTRAINT "retention_release_proposals_release_id_retention_releases_id_fk" FOREIGN KEY ("release_id") REFERENCES "public"."retention_releases"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "retention_release_proposals" ADD CONSTRAINT "retention_release_proposals_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "retention_release_proposals_company_project_idx" ON "retention_release_proposals" USING btree ("company_id","project_id","status");--> statement-breakpoint
CREATE UNIQUE INDEX "retention_release_proposals_release_unique" ON "retention_release_proposals" USING btree ("release_id") WHERE release_id IS NOT NULL;