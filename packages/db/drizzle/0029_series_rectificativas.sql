CREATE TABLE "invoice_series" (
	"company_id" uuid NOT NULL,
	"serie" varchar(4) NOT NULL,
	"ejercicio" integer NOT NULL,
	"ultimo_numero" integer DEFAULT 0 NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "invoice_series_company_id_serie_ejercicio_pk" PRIMARY KEY("company_id","serie","ejercicio")
);
--> statement-breakpoint
ALTER TABLE "invoices" ADD COLUMN "numeracion_automatica" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "invoices" ADD COLUMN "rectifies_invoice_id" uuid;--> statement-breakpoint
ALTER TABLE "invoices" ADD COLUMN "rectification_reason" text;--> statement-breakpoint
ALTER TABLE "invoice_series" ADD CONSTRAINT "invoice_series_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "invoices" ADD CONSTRAINT "invoices_rectifies_invoice_id_invoices_id_fk" FOREIGN KEY ("rectifies_invoice_id") REFERENCES "public"."invoices"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "invoices_serie_number_unique" ON "invoices" USING btree ("company_id","invoice_number") WHERE kind = 'venta' AND numeracion_automatica AND deleted_at IS NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "invoices_rectifies_unique" ON "invoices" USING btree ("rectifies_invoice_id") WHERE rectifies_invoice_id IS NOT NULL AND deleted_at IS NULL;