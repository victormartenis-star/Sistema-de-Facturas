CREATE TABLE "purchase_receipt_matches" (
	"company_id" uuid NOT NULL,
	"invoice_line_id" uuid NOT NULL,
	"receipt_line_id" uuid NOT NULL,
	"quantity_milli" bigint NOT NULL,
	"received_cents" bigint NOT NULL,
	"invoice_cents" bigint NOT NULL,
	CONSTRAINT "purchase_receipt_matches_invoice_line_id_receipt_line_id_pk" PRIMARY KEY("invoice_line_id","receipt_line_id"),
	CONSTRAINT "purchase_receipt_matches_positive" CHECK ("purchase_receipt_matches"."quantity_milli" > 0 AND "purchase_receipt_matches"."received_cents" >= 0 AND "purchase_receipt_matches"."invoice_cents" >= 0)
);
--> statement-breakpoint
ALTER TABLE "goods_receipts" ADD COLUMN "exact_valuation" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "stock_movements" ADD COLUMN "value_after" numeric(14, 2);--> statement-breakpoint
ALTER TABLE "purchase_receipt_matches" ADD CONSTRAINT "purchase_receipt_matches_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "purchase_receipt_matches" ADD CONSTRAINT "purchase_receipt_matches_invoice_line_id_invoice_lines_id_fk" FOREIGN KEY ("invoice_line_id") REFERENCES "public"."invoice_lines"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "purchase_receipt_matches" ADD CONSTRAINT "purchase_receipt_matches_receipt_line_id_goods_receipt_lines_id_fk" FOREIGN KEY ("receipt_line_id") REFERENCES "public"."goods_receipt_lines"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "purchase_receipt_matches_receipt_idx" ON "purchase_receipt_matches" USING btree ("company_id","receipt_line_id");--> statement-breakpoint
ALTER TABLE "goods_receipts" ADD CONSTRAINT "goods_receipts_version_positive" CHECK ("goods_receipts"."version" > 0);--> statement-breakpoint
ALTER TABLE "goods_receipts" ADD CONSTRAINT "goods_receipts_exact_warehouse" CHECK (NOT "goods_receipts"."exact_valuation" OR "goods_receipts"."warehouse_id" IS NOT NULL);