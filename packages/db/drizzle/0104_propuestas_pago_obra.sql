CREATE TABLE "payment_proposal_lines" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"proposal_id" uuid NOT NULL,
	"position" integer NOT NULL,
	"milestone_id" uuid NOT NULL,
	"invoice_id" uuid NOT NULL,
	"contact_id" uuid NOT NULL,
	"due_date" date NOT NULL,
	"pending_cents" bigint NOT NULL,
	"included" boolean NOT NULL,
	"exclusion_reason" varchar(20),
	"hold_id" uuid,
	"note" text,
	CONSTRAINT "payment_proposal_lines_motivo" CHECK ("payment_proposal_lines"."pending_cents" > 0 AND "payment_proposal_lines"."position" > 0 AND ("payment_proposal_lines"."included") = ("payment_proposal_lines"."exclusion_reason" IS NULL) AND ("payment_proposal_lines"."exclusion_reason" IS NULL OR "payment_proposal_lines"."exclusion_reason" IN ('remesado', 'en_propuesta', 'bloqueado', 'sin_iban', 'obra_compartida', 'sin_saldo', 'manual')))
);
--> statement-breakpoint
CREATE TABLE "payment_proposals" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"number" varchar(20) NOT NULL,
	"bank_account_id" uuid NOT NULL,
	"cutoff_date" date NOT NULL,
	"execution_date" date NOT NULL,
	"criterion" varchar(20) NOT NULL,
	"limit_cents" bigint,
	"selected_cents" bigint NOT NULL,
	"selected_count" integer NOT NULL,
	"status" varchar(12) DEFAULT 'borrador' NOT NULL,
	"remittance_id" uuid,
	"memo" varchar(100),
	"created_by" uuid,
	"approved_by" uuid,
	"approved_at" timestamp with time zone,
	"remitted_at" timestamp with time zone,
	"cancel_reason" varchar(240),
	"version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "payment_proposals_importes" CHECK ("payment_proposals"."selected_cents" >= 0 AND "payment_proposals"."selected_count" >= 0 AND ("payment_proposals"."limit_cents" IS NULL OR ("payment_proposals"."limit_cents" > 0 AND "payment_proposals"."selected_cents" <= "payment_proposals"."limit_cents"))),
	CONSTRAINT "payment_proposals_estado" CHECK ("payment_proposals"."criterion" IN ('vencimiento', 'menor_importe', 'mayor_importe') AND "payment_proposals"."status" IN ('borrador', 'aprobada', 'remesada', 'anulada') AND ("payment_proposals"."status" IN ('aprobada', 'remesada')) = ("payment_proposals"."approved_at" IS NOT NULL) AND ("payment_proposals"."status" = 'remesada') = ("payment_proposals"."remittance_id" IS NOT NULL) AND ("payment_proposals"."status" = 'anulada') = ("payment_proposals"."cancel_reason" IS NOT NULL) AND "payment_proposals"."version" > 0)
);
--> statement-breakpoint
CREATE TABLE "supplier_payment_holds" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"contact_id" uuid NOT NULL,
	"project_id" uuid,
	"invoice_id" uuid,
	"reason_kind" varchar(20) NOT NULL,
	"reason" varchar(240) NOT NULL,
	"status" varchar(10) DEFAULT 'activo' NOT NULL,
	"created_by" uuid,
	"released_by" uuid,
	"released_at" timestamp with time zone,
	"release_reason" varchar(240),
	"version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "supplier_payment_holds_estado" CHECK ("supplier_payment_holds"."reason_kind" IN ('cumplimiento', 'discrepancia', 'embargo', 'manual') AND "supplier_payment_holds"."status" IN ('activo', 'levantado') AND ("supplier_payment_holds"."status" = 'levantado') = ("supplier_payment_holds"."released_at" IS NOT NULL AND "supplier_payment_holds"."release_reason" IS NOT NULL) AND "supplier_payment_holds"."version" > 0)
);
--> statement-breakpoint
ALTER TABLE "payment_proposal_lines" ADD CONSTRAINT "payment_proposal_lines_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payment_proposal_lines" ADD CONSTRAINT "payment_proposal_lines_proposal_id_payment_proposals_id_fk" FOREIGN KEY ("proposal_id") REFERENCES "public"."payment_proposals"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payment_proposal_lines" ADD CONSTRAINT "payment_proposal_lines_milestone_id_payment_milestones_id_fk" FOREIGN KEY ("milestone_id") REFERENCES "public"."payment_milestones"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payment_proposal_lines" ADD CONSTRAINT "payment_proposal_lines_invoice_id_invoices_id_fk" FOREIGN KEY ("invoice_id") REFERENCES "public"."invoices"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payment_proposal_lines" ADD CONSTRAINT "payment_proposal_lines_contact_id_contacts_id_fk" FOREIGN KEY ("contact_id") REFERENCES "public"."contacts"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payment_proposal_lines" ADD CONSTRAINT "payment_proposal_lines_hold_id_supplier_payment_holds_id_fk" FOREIGN KEY ("hold_id") REFERENCES "public"."supplier_payment_holds"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payment_proposals" ADD CONSTRAINT "payment_proposals_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payment_proposals" ADD CONSTRAINT "payment_proposals_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payment_proposals" ADD CONSTRAINT "payment_proposals_bank_account_id_bank_accounts_id_fk" FOREIGN KEY ("bank_account_id") REFERENCES "public"."bank_accounts"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payment_proposals" ADD CONSTRAINT "payment_proposals_remittance_id_sepa_remittances_id_fk" FOREIGN KEY ("remittance_id") REFERENCES "public"."sepa_remittances"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payment_proposals" ADD CONSTRAINT "payment_proposals_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payment_proposals" ADD CONSTRAINT "payment_proposals_approved_by_users_id_fk" FOREIGN KEY ("approved_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "supplier_payment_holds" ADD CONSTRAINT "supplier_payment_holds_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "supplier_payment_holds" ADD CONSTRAINT "supplier_payment_holds_contact_id_contacts_id_fk" FOREIGN KEY ("contact_id") REFERENCES "public"."contacts"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "supplier_payment_holds" ADD CONSTRAINT "supplier_payment_holds_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "supplier_payment_holds" ADD CONSTRAINT "supplier_payment_holds_invoice_id_invoices_id_fk" FOREIGN KEY ("invoice_id") REFERENCES "public"."invoices"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "supplier_payment_holds" ADD CONSTRAINT "supplier_payment_holds_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "supplier_payment_holds" ADD CONSTRAINT "supplier_payment_holds_released_by_users_id_fk" FOREIGN KEY ("released_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "payment_proposal_lines_milestone_unique" ON "payment_proposal_lines" USING btree ("proposal_id","milestone_id");--> statement-breakpoint
CREATE UNIQUE INDEX "payment_proposal_lines_position_unique" ON "payment_proposal_lines" USING btree ("proposal_id","position");--> statement-breakpoint
CREATE INDEX "payment_proposal_lines_company_milestone_idx" ON "payment_proposal_lines" USING btree ("company_id","milestone_id");--> statement-breakpoint
CREATE UNIQUE INDEX "payment_proposals_company_number_unique" ON "payment_proposals" USING btree ("company_id","number");--> statement-breakpoint
CREATE INDEX "payment_proposals_company_project_idx" ON "payment_proposals" USING btree ("company_id","project_id","status");--> statement-breakpoint
CREATE UNIQUE INDEX "payment_proposals_remittance_unique" ON "payment_proposals" USING btree ("remittance_id") WHERE "payment_proposals"."remittance_id" IS NOT NULL;--> statement-breakpoint
CREATE INDEX "supplier_payment_holds_company_contact_idx" ON "supplier_payment_holds" USING btree ("company_id","contact_id") WHERE "supplier_payment_holds"."status" = 'activo';