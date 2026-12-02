CREATE TABLE "intercompany_transit_adjustments" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"group_id" uuid NOT NULL,
	"period_from" date NOT NULL,
	"period_to" date NOT NULL,
	"seller_company_id" uuid NOT NULL,
	"buyer_company_id" uuid NOT NULL,
	"currency" varchar(3) NOT NULL,
	"collection_in_transit" numeric(14, 2) NOT NULL,
	"payment_in_transit" numeric(14, 2) NOT NULL,
	"lines" jsonb NOT NULL,
	"items" jsonb NOT NULL,
	"fingerprint" text NOT NULL,
	"status" varchar(10) DEFAULT 'aplicado' NOT NULL,
	"cancel_reason" varchar(240),
	"created_by" uuid,
	"version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "intercompany_transit_adjustments_valores" CHECK ("intercompany_transit_adjustments"."status" IN ('aplicado', 'anulado')
        AND ("intercompany_transit_adjustments"."status" = 'anulado') = ("intercompany_transit_adjustments"."cancel_reason" IS NOT NULL)
        AND "intercompany_transit_adjustments"."collection_in_transit" >= 0 AND "intercompany_transit_adjustments"."payment_in_transit" >= 0
        AND ("intercompany_transit_adjustments"."collection_in_transit" > 0 OR "intercompany_transit_adjustments"."payment_in_transit" > 0)
        AND "intercompany_transit_adjustments"."period_to" >= "intercompany_transit_adjustments"."period_from"
        AND "intercompany_transit_adjustments"."seller_company_id" <> "intercompany_transit_adjustments"."buyer_company_id"
        AND "intercompany_transit_adjustments"."currency" ~ '^[A-Z]{3}$' AND "intercompany_transit_adjustments"."version" >= 1)
);
--> statement-breakpoint
ALTER TABLE "corporate_group_members" ADD COLUMN "fair_value_useful_life_months" integer;--> statement-breakpoint
ALTER TABLE "intercompany_transit_adjustments" ADD CONSTRAINT "intercompany_transit_adjustments_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "intercompany_transit_adjustments" ADD CONSTRAINT "intercompany_transit_adjustments_group_id_corporate_groups_id_fk" FOREIGN KEY ("group_id") REFERENCES "public"."corporate_groups"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "intercompany_transit_adjustments" ADD CONSTRAINT "intercompany_transit_adjustments_seller_company_id_companies_id_fk" FOREIGN KEY ("seller_company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "intercompany_transit_adjustments" ADD CONSTRAINT "intercompany_transit_adjustments_buyer_company_id_companies_id_fk" FOREIGN KEY ("buyer_company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "intercompany_transit_adjustments" ADD CONSTRAINT "intercompany_transit_adjustments_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "intercompany_transit_adjustments_company_group_idx" ON "intercompany_transit_adjustments" USING btree ("company_id","group_id","period_from","period_to");--> statement-breakpoint
CREATE UNIQUE INDEX "intercompany_transit_adjustments_aplicado_unique" ON "intercompany_transit_adjustments" USING btree ("group_id","period_from","period_to","seller_company_id","buyer_company_id") WHERE status = 'aplicado';--> statement-breakpoint
ALTER TABLE "corporate_group_members" ADD CONSTRAINT "corporate_group_members_vida_plusvalias" CHECK ("corporate_group_members"."fair_value_useful_life_months" IS NULL OR "corporate_group_members"."fair_value_useful_life_months" BETWEEN 1 AND 600);