CREATE TABLE "b2b_invoice_lines" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"b2b_invoice_id" uuid NOT NULL,
	"position" integer NOT NULL,
	"description" varchar(500) NOT NULL,
	"quantity_milli" bigint NOT NULL,
	"unit_price_ten_thousandths" bigint NOT NULL,
	"base_cents" bigint NOT NULL,
	"vat_rate_bp" integer NOT NULL,
	"project_id" uuid,
	"cost_center_id" uuid,
	CONSTRAINT "b2b_invoice_lines_obra_o_centro" CHECK (("b2b_invoice_lines"."project_id" IS NULL) <> ("b2b_invoice_lines"."cost_center_id" IS NULL)),
	CONSTRAINT "b2b_invoice_lines_valores" CHECK ("b2b_invoice_lines"."quantity_milli" <> 0 AND "b2b_invoice_lines"."vat_rate_bp" IN (0, 400, 500, 1000, 2100) AND "b2b_invoice_lines"."position" > 0)
);
--> statement-breakpoint
CREATE TABLE "b2b_invoices" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"series_id" uuid NOT NULL,
	"number" varchar(30),
	"year" integer,
	"sequence" integer,
	"contact_id" uuid NOT NULL,
	"issue_date" date NOT NULL,
	"due_date" date,
	"isp" boolean DEFAULT false NOT NULL,
	"retention_bp" integer DEFAULT 0 NOT NULL,
	"retention_release_date" date,
	"rectifies_id" uuid,
	"rectification_kind" varchar(12),
	"rectification_motive" varchar(2),
	"rectification_reason" varchar(240),
	"facturae_reason_code" varchar(2),
	"base_cents" bigint NOT NULL,
	"vat_cents" bigint NOT NULL,
	"self_assessed_vat_cents" bigint DEFAULT 0 NOT NULL,
	"retention_cents" bigint NOT NULL,
	"total_cents" bigint NOT NULL,
	"payable_cents" bigint NOT NULL,
	"status" varchar(12) DEFAULT 'borrador' NOT NULL,
	"invoice_id" uuid,
	"notes" text,
	"created_by" uuid,
	"issued_by" uuid,
	"issued_at" timestamp with time zone,
	"version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "b2b_invoices_importes" CHECK ("b2b_invoices"."total_cents" = "b2b_invoices"."base_cents" + "b2b_invoices"."vat_cents" AND "b2b_invoices"."payable_cents" = "b2b_invoices"."total_cents" - "b2b_invoices"."retention_cents" AND (NOT "b2b_invoices"."isp" OR "b2b_invoices"."vat_cents" = 0)),
	CONSTRAINT "b2b_invoices_estado" CHECK ("b2b_invoices"."status" IN ('borrador', 'emitida', 'anulada') AND ("b2b_invoices"."status" <> 'emitida' OR ("b2b_invoices"."number" IS NOT NULL AND "b2b_invoices"."invoice_id" IS NOT NULL AND "b2b_invoices"."issued_at" IS NOT NULL))),
	CONSTRAINT "b2b_invoices_rectificacion" CHECK (("b2b_invoices"."rectifies_id" IS NULL) = ("b2b_invoices"."rectification_kind" IS NULL) AND ("b2b_invoices"."rectifies_id" IS NULL) = ("b2b_invoices"."rectification_motive" IS NULL) AND ("b2b_invoices"."rectifies_id" IS NULL) = ("b2b_invoices"."facturae_reason_code" IS NULL) AND ("b2b_invoices"."rectification_motive" IS NULL OR "b2b_invoices"."rectification_motive" IN ('R1', 'R2', 'R3', 'R4')) AND ("b2b_invoices"."rectification_kind" IS NULL OR "b2b_invoices"."rectification_kind" IN ('total', 'diferencias'))),
	CONSTRAINT "b2b_invoices_valores" CHECK ("b2b_invoices"."retention_bp" BETWEEN 0 AND 2000 AND "b2b_invoices"."version" > 0 AND ("b2b_invoices"."due_date" IS NULL OR "b2b_invoices"."due_date" >= "b2b_invoices"."issue_date"))
);
--> statement-breakpoint
CREATE TABLE "fiscal_transport_lines" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"transport_id" uuid NOT NULL,
	"position" integer NOT NULL,
	"description" varchar(300) NOT NULL,
	"article_id" uuid,
	"quantity_milli" bigint NOT NULL,
	"unit" varchar(10) NOT NULL,
	"weight_grams" bigint NOT NULL,
	"value_cents" bigint NOT NULL,
	CONSTRAINT "fiscal_transport_lines_valores" CHECK ("fiscal_transport_lines"."quantity_milli" > 0 AND "fiscal_transport_lines"."weight_grams" > 0 AND "fiscal_transport_lines"."value_cents" >= 0 AND "fiscal_transport_lines"."position" > 0)
);
--> statement-breakpoint
CREATE TABLE "fiscal_transports" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"number" varchar(30),
	"project_id" uuid NOT NULL,
	"b2b_invoice_id" uuid,
	"shipper_name" varchar(200) NOT NULL,
	"shipper_tax_id" varchar(20) NOT NULL,
	"carrier_contact_id" uuid NOT NULL,
	"carrier_tax_id" varchar(20) NOT NULL,
	"consignee_contact_id" uuid NOT NULL,
	"vehicle_plate" varchar(15) NOT NULL,
	"trailer_plate" varchar(15),
	"origin_address" varchar(200) NOT NULL,
	"origin_postal_code" varchar(5) NOT NULL,
	"destination_address" varchar(200) NOT NULL,
	"destination_postal_code" varchar(5) NOT NULL,
	"load_date" date NOT NULL,
	"delivery_date" date,
	"status" varchar(12) DEFAULT 'borrador' NOT NULL,
	"fiscal_status" varchar(12) DEFAULT 'sin_factura' NOT NULL,
	"total_weight_grams" bigint NOT NULL,
	"goods_value_cents" bigint NOT NULL,
	"cancel_reason" varchar(240),
	"created_by" uuid,
	"version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "fiscal_transports_estado" CHECK ("fiscal_transports"."status" IN ('borrador', 'expedido', 'entregado', 'anulado') AND "fiscal_transports"."fiscal_status" IN ('sin_factura', 'facturado') AND ("fiscal_transports"."status" = 'borrador' OR "fiscal_transports"."status" = 'anulado' OR "fiscal_transports"."number" IS NOT NULL) AND ("fiscal_transports"."status" <> 'entregado' OR "fiscal_transports"."delivery_date" IS NOT NULL) AND ("fiscal_transports"."fiscal_status" = 'sin_factura') = ("fiscal_transports"."b2b_invoice_id" IS NULL) AND ("fiscal_transports"."status" <> 'anulado' OR "fiscal_transports"."cancel_reason" IS NOT NULL)),
	CONSTRAINT "fiscal_transports_valores" CHECK ("fiscal_transports"."total_weight_grams" > 0 AND "fiscal_transports"."goods_value_cents" >= 0 AND "fiscal_transports"."version" > 0 AND ("fiscal_transports"."delivery_date" IS NULL OR "fiscal_transports"."delivery_date" >= "fiscal_transports"."load_date") AND ("fiscal_transports"."origin_address", "fiscal_transports"."origin_postal_code") IS DISTINCT FROM ("fiscal_transports"."destination_address", "fiscal_transports"."destination_postal_code"))
);
--> statement-breakpoint
CREATE TABLE "invoice_series" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"code" varchar(10) NOT NULL,
	"name" varchar(100) NOT NULL,
	"prefix" varchar(6) NOT NULL,
	"rectificativa" boolean DEFAULT false NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "invoice_series_valores" CHECK ("invoice_series"."prefix" ~ '^[A-Z0-9]{1,6}$' AND "invoice_series"."prefix" <> 'R' AND "invoice_series"."version" > 0)
);
--> statement-breakpoint
CREATE TABLE "invoice_series_counters" (
	"company_id" uuid NOT NULL,
	"series_id" uuid NOT NULL,
	"year" integer NOT NULL,
	"last_number" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "invoice_series_counters_series_id_year_pk" PRIMARY KEY("series_id","year"),
	CONSTRAINT "invoice_series_counters_valores" CHECK ("invoice_series_counters"."last_number" >= 0 AND "invoice_series_counters"."year" BETWEEN 2000 AND 2999)
);
--> statement-breakpoint
ALTER TABLE "b2b_invoice_lines" ADD CONSTRAINT "b2b_invoice_lines_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "b2b_invoice_lines" ADD CONSTRAINT "b2b_invoice_lines_b2b_invoice_id_b2b_invoices_id_fk" FOREIGN KEY ("b2b_invoice_id") REFERENCES "public"."b2b_invoices"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "b2b_invoice_lines" ADD CONSTRAINT "b2b_invoice_lines_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "b2b_invoice_lines" ADD CONSTRAINT "b2b_invoice_lines_cost_center_id_cost_centers_id_fk" FOREIGN KEY ("cost_center_id") REFERENCES "public"."cost_centers"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "b2b_invoices" ADD CONSTRAINT "b2b_invoices_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "b2b_invoices" ADD CONSTRAINT "b2b_invoices_series_id_invoice_series_id_fk" FOREIGN KEY ("series_id") REFERENCES "public"."invoice_series"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "b2b_invoices" ADD CONSTRAINT "b2b_invoices_contact_id_contacts_id_fk" FOREIGN KEY ("contact_id") REFERENCES "public"."contacts"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "b2b_invoices" ADD CONSTRAINT "b2b_invoices_rectifies_id_b2b_invoices_id_fk" FOREIGN KEY ("rectifies_id") REFERENCES "public"."b2b_invoices"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "b2b_invoices" ADD CONSTRAINT "b2b_invoices_invoice_id_invoices_id_fk" FOREIGN KEY ("invoice_id") REFERENCES "public"."invoices"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "b2b_invoices" ADD CONSTRAINT "b2b_invoices_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "b2b_invoices" ADD CONSTRAINT "b2b_invoices_issued_by_users_id_fk" FOREIGN KEY ("issued_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fiscal_transport_lines" ADD CONSTRAINT "fiscal_transport_lines_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fiscal_transport_lines" ADD CONSTRAINT "fiscal_transport_lines_transport_id_fiscal_transports_id_fk" FOREIGN KEY ("transport_id") REFERENCES "public"."fiscal_transports"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fiscal_transport_lines" ADD CONSTRAINT "fiscal_transport_lines_article_id_stock_articles_id_fk" FOREIGN KEY ("article_id") REFERENCES "public"."stock_articles"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fiscal_transports" ADD CONSTRAINT "fiscal_transports_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fiscal_transports" ADD CONSTRAINT "fiscal_transports_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fiscal_transports" ADD CONSTRAINT "fiscal_transports_b2b_invoice_id_b2b_invoices_id_fk" FOREIGN KEY ("b2b_invoice_id") REFERENCES "public"."b2b_invoices"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fiscal_transports" ADD CONSTRAINT "fiscal_transports_carrier_contact_id_contacts_id_fk" FOREIGN KEY ("carrier_contact_id") REFERENCES "public"."contacts"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fiscal_transports" ADD CONSTRAINT "fiscal_transports_consignee_contact_id_contacts_id_fk" FOREIGN KEY ("consignee_contact_id") REFERENCES "public"."contacts"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fiscal_transports" ADD CONSTRAINT "fiscal_transports_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "invoice_series" ADD CONSTRAINT "invoice_series_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "invoice_series_counters" ADD CONSTRAINT "invoice_series_counters_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "invoice_series_counters" ADD CONSTRAINT "invoice_series_counters_series_id_invoice_series_id_fk" FOREIGN KEY ("series_id") REFERENCES "public"."invoice_series"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "b2b_invoice_lines_position_unique" ON "b2b_invoice_lines" USING btree ("b2b_invoice_id","position");--> statement-breakpoint
CREATE INDEX "b2b_invoice_lines_company_project_idx" ON "b2b_invoice_lines" USING btree ("company_id","project_id") WHERE "b2b_invoice_lines"."project_id" IS NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "b2b_invoices_company_number_unique" ON "b2b_invoices" USING btree ("company_id","number") WHERE "b2b_invoices"."number" IS NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "b2b_invoices_series_sequence_unique" ON "b2b_invoices" USING btree ("company_id","series_id","year","sequence") WHERE "b2b_invoices"."sequence" IS NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "b2b_invoices_invoice_unique" ON "b2b_invoices" USING btree ("invoice_id") WHERE "b2b_invoices"."invoice_id" IS NOT NULL;--> statement-breakpoint
CREATE INDEX "b2b_invoices_company_status_idx" ON "b2b_invoices" USING btree ("company_id","status");--> statement-breakpoint
CREATE INDEX "b2b_invoices_company_contact_idx" ON "b2b_invoices" USING btree ("company_id","contact_id");--> statement-breakpoint
CREATE UNIQUE INDEX "fiscal_transport_lines_position_unique" ON "fiscal_transport_lines" USING btree ("transport_id","position");--> statement-breakpoint
CREATE UNIQUE INDEX "fiscal_transports_company_number_unique" ON "fiscal_transports" USING btree ("company_id","number") WHERE "fiscal_transports"."number" IS NOT NULL;--> statement-breakpoint
CREATE INDEX "fiscal_transports_company_project_idx" ON "fiscal_transports" USING btree ("company_id","project_id");--> statement-breakpoint
CREATE INDEX "fiscal_transports_company_invoice_idx" ON "fiscal_transports" USING btree ("company_id","b2b_invoice_id") WHERE "fiscal_transports"."b2b_invoice_id" IS NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "invoice_series_company_code_unique" ON "invoice_series" USING btree ("company_id","code");--> statement-breakpoint
CREATE UNIQUE INDEX "invoice_series_company_prefix_unique" ON "invoice_series" USING btree ("company_id","prefix");--> statement-breakpoint
CREATE INDEX "invoice_series_counters_company_idx" ON "invoice_series_counters" USING btree ("company_id","series_id");