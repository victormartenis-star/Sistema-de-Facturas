CREATE TABLE "goodwill_impairments" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"group_id" uuid NOT NULL,
	"member_company_id" uuid NOT NULL,
	"impairment_date" date NOT NULL,
	"amount" numeric(14, 2) NOT NULL,
	"reason" varchar(240) NOT NULL,
	"status" varchar(10) DEFAULT 'vigente' NOT NULL,
	"cancel_reason" varchar(240),
	"created_by" uuid,
	"version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "goodwill_impairments_valores" CHECK ("goodwill_impairments"."amount" > 0 AND "goodwill_impairments"."status" IN ('vigente', 'anulado')
        AND ("goodwill_impairments"."status" = 'anulado') = ("goodwill_impairments"."cancel_reason" IS NOT NULL)
        AND "goodwill_impairments"."version" >= 1)
);
--> statement-breakpoint
CREATE TABLE "intercompany_eliminations" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"group_id" uuid NOT NULL,
	"period_from" date NOT NULL,
	"period_to" date NOT NULL,
	"seller_company_id" uuid NOT NULL,
	"buyer_company_id" uuid NOT NULL,
	"kind" varchar(12) NOT NULL,
	"amount" numeric(14, 2) NOT NULL,
	"difference" numeric(14, 2) NOT NULL,
	"lines" jsonb NOT NULL,
	"fingerprint" text NOT NULL,
	"status" varchar(10) DEFAULT 'aplicada' NOT NULL,
	"cancel_reason" varchar(240),
	"created_by" uuid,
	"version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "intercompany_eliminations_valores" CHECK ("intercompany_eliminations"."kind" IN ('operaciones', 'saldos')
        AND "intercompany_eliminations"."status" IN ('aplicada', 'anulada')
        AND ("intercompany_eliminations"."status" = 'anulada') = ("intercompany_eliminations"."cancel_reason" IS NOT NULL)
        AND "intercompany_eliminations"."amount" >= 0 AND "intercompany_eliminations"."period_to" >= "intercompany_eliminations"."period_from"
        AND "intercompany_eliminations"."seller_company_id" <> "intercompany_eliminations"."buyer_company_id" AND "intercompany_eliminations"."version" >= 1)
);
--> statement-breakpoint
ALTER TABLE "corporate_group_members" ADD COLUMN "fair_value_adjustment" numeric(14, 2);--> statement-breakpoint
ALTER TABLE "corporate_group_members" ADD COLUMN "goodwill_useful_life_months" integer;--> statement-breakpoint
ALTER TABLE "goodwill_impairments" ADD CONSTRAINT "goodwill_impairments_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "goodwill_impairments" ADD CONSTRAINT "goodwill_impairments_group_id_corporate_groups_id_fk" FOREIGN KEY ("group_id") REFERENCES "public"."corporate_groups"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "goodwill_impairments" ADD CONSTRAINT "goodwill_impairments_member_company_id_companies_id_fk" FOREIGN KEY ("member_company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "goodwill_impairments" ADD CONSTRAINT "goodwill_impairments_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "intercompany_eliminations" ADD CONSTRAINT "intercompany_eliminations_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "intercompany_eliminations" ADD CONSTRAINT "intercompany_eliminations_group_id_corporate_groups_id_fk" FOREIGN KEY ("group_id") REFERENCES "public"."corporate_groups"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "intercompany_eliminations" ADD CONSTRAINT "intercompany_eliminations_seller_company_id_companies_id_fk" FOREIGN KEY ("seller_company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "intercompany_eliminations" ADD CONSTRAINT "intercompany_eliminations_buyer_company_id_companies_id_fk" FOREIGN KEY ("buyer_company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "intercompany_eliminations" ADD CONSTRAINT "intercompany_eliminations_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "goodwill_impairments_company_group_idx" ON "goodwill_impairments" USING btree ("company_id","group_id","member_company_id","impairment_date");--> statement-breakpoint
CREATE INDEX "intercompany_eliminations_company_group_idx" ON "intercompany_eliminations" USING btree ("company_id","group_id","period_from","period_to");--> statement-breakpoint
CREATE UNIQUE INDEX "intercompany_eliminations_aplicada_unique" ON "intercompany_eliminations" USING btree ("group_id","period_from","period_to","seller_company_id","buyer_company_id","kind") WHERE status = 'aplicada';--> statement-breakpoint
ALTER TABLE "corporate_group_members" ADD CONSTRAINT "corporate_group_members_fondo_comercio" CHECK (("corporate_group_members"."goodwill_useful_life_months" IS NULL OR "corporate_group_members"."goodwill_useful_life_months" BETWEEN 1 AND 600)
        AND ("corporate_group_members"."fair_value_adjustment" IS NULL OR "corporate_group_members"."investment_cost" IS NOT NULL));