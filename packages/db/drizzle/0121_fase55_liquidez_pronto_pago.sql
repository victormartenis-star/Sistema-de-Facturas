ALTER TABLE "contacts" ADD CONSTRAINT "contacts_company_id_unique" UNIQUE("company_id","id");--> statement-breakpoint
ALTER TABLE "invoices" ADD CONSTRAINT "invoices_company_contact_id_unique" UNIQUE("company_id","contact_id","id");--> statement-breakpoint
ALTER TABLE "payment_milestones" ADD CONSTRAINT "payment_milestones_company_invoice_id_unique" UNIQUE("company_id","invoice_id","id");--> statement-breakpoint
CREATE TABLE "early_payment_offers" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"contact_id" uuid NOT NULL,
	"invoice_id" uuid NOT NULL,
	"milestone_id" uuid NOT NULL,
	"nominal_cents" bigint NOT NULL,
	"due_date" date NOT NULL,
	"payment_date" date NOT NULL,
	"discount_bps" integer NOT NULL,
	"financing_bps" integer NOT NULL,
	"status" varchar(12) DEFAULT 'propuesta' NOT NULL,
	"reviewed_by" uuid,
	"reviewed_at" timestamp with time zone,
	CONSTRAINT "early_payment_offers_valid" CHECK ("early_payment_offers"."version" > 0 AND "early_payment_offers"."nominal_cents" > 0
    AND "early_payment_offers"."payment_date" < "early_payment_offers"."due_date" AND "early_payment_offers"."discount_bps" BETWEEN 1 AND 9999
    AND "early_payment_offers"."financing_bps" BETWEEN 0 AND 10000
    AND round("early_payment_offers"."nominal_cents"::numeric * "early_payment_offers"."discount_bps" / 10000) BETWEEN 1 AND "early_payment_offers"."nominal_cents" - 1),
	CONSTRAINT "early_payment_offers_review" CHECK (
    ("early_payment_offers"."status" = 'propuesta' AND "early_payment_offers"."reviewed_by" IS NULL AND "early_payment_offers"."reviewed_at" IS NULL)
    OR ("early_payment_offers"."status" IN ('aceptada','rechazada','anulada') AND "early_payment_offers"."reviewed_by" IS NOT NULL AND "early_payment_offers"."reviewed_at" IS NOT NULL
      AND ("early_payment_offers"."status" <> 'aceptada' OR "early_payment_offers"."created_by" <> "early_payment_offers"."reviewed_by")))
);
--> statement-breakpoint
CREATE TABLE "liquidity_scenarios" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"contact_id" uuid,
	"name" varchar(120) NOT NULL,
	"cutoff_date" date NOT NULL,
	"target_pmp_days" integer NOT NULL,
	"pmc_delay_days" integer NOT NULL,
	"release_retentions" boolean NOT NULL,
	CONSTRAINT "liquidity_scenarios_valid" CHECK ("liquidity_scenarios"."version" > 0 AND length(btrim("liquidity_scenarios"."name")) > 0
    AND "liquidity_scenarios"."target_pmp_days" BETWEEN 0 AND 60 AND "liquidity_scenarios"."pmc_delay_days" BETWEEN 0 AND 365)
);
--> statement-breakpoint
CREATE TABLE "payment_terms_agreed" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"contact_id" uuid NOT NULL,
	"effective_from" date NOT NULL,
	"term_days" integer NOT NULL,
	"reference" varchar(240) NOT NULL,
	CONSTRAINT "payment_terms_agreed_valid" CHECK ("payment_terms_agreed"."version" > 0 AND "payment_terms_agreed"."term_days" BETWEEN 0 AND 60 AND length(btrim("payment_terms_agreed"."reference")) > 0)
);
--> statement-breakpoint
ALTER TABLE "early_payment_offers" ADD CONSTRAINT "early_payment_offers_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "early_payment_offers" ADD CONSTRAINT "early_payment_offers_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "early_payment_offers" ADD CONSTRAINT "early_payment_offers_reviewed_by_users_id_fk" FOREIGN KEY ("reviewed_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "early_payment_offers" ADD CONSTRAINT "early_payment_offers_contact_fk" FOREIGN KEY ("company_id","contact_id") REFERENCES "public"."contacts"("company_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "early_payment_offers" ADD CONSTRAINT "early_payment_offers_invoice_fk" FOREIGN KEY ("company_id","contact_id","invoice_id") REFERENCES "public"."invoices"("company_id","contact_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "early_payment_offers" ADD CONSTRAINT "early_payment_offers_milestone_fk" FOREIGN KEY ("company_id","invoice_id","milestone_id") REFERENCES "public"."payment_milestones"("company_id","invoice_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "liquidity_scenarios" ADD CONSTRAINT "liquidity_scenarios_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "liquidity_scenarios" ADD CONSTRAINT "liquidity_scenarios_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "liquidity_scenarios" ADD CONSTRAINT "liquidity_scenarios_contact_fk" FOREIGN KEY ("company_id","contact_id") REFERENCES "public"."contacts"("company_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payment_terms_agreed" ADD CONSTRAINT "payment_terms_agreed_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payment_terms_agreed" ADD CONSTRAINT "payment_terms_agreed_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payment_terms_agreed" ADD CONSTRAINT "payment_terms_agreed_contact_fk" FOREIGN KEY ("company_id","contact_id") REFERENCES "public"."contacts"("company_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "early_payment_offers_active_unique" ON "early_payment_offers" USING btree ("company_id","milestone_id") WHERE "early_payment_offers"."status" IN ('propuesta', 'aceptada');--> statement-breakpoint
CREATE INDEX "early_payment_offers_company_contact_idx" ON "early_payment_offers" USING btree ("company_id","contact_id","payment_date");--> statement-breakpoint
CREATE INDEX "liquidity_scenarios_company_cutoff_idx" ON "liquidity_scenarios" USING btree ("company_id","cutoff_date","contact_id");--> statement-breakpoint
CREATE UNIQUE INDEX "payment_terms_agreed_effective_unique" ON "payment_terms_agreed" USING btree ("company_id","contact_id","effective_from");
