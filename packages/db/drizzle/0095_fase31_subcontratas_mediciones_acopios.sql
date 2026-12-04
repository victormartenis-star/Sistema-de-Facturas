CREATE TABLE "mediciones_subcontrata" (
	"cert_id" uuid PRIMARY KEY NOT NULL,
	"company_id" uuid NOT NULL,
	"contract_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"obra_centimos" bigint NOT NULL,
	"altas_centimos" bigint NOT NULL,
	"amortizado_centimos" bigint NOT NULL,
	"factura_id" uuid,
	"asiento_id" uuid,
	"liberacion_id" uuid,
	"autofactura" jsonb,
	CONSTRAINT "medicion_sub_importes_check" CHECK ("mediciones_subcontrata"."obra_centimos" >= "mediciones_subcontrata"."amortizado_centimos" AND "mediciones_subcontrata"."amortizado_centimos" >= 0 AND "mediciones_subcontrata"."altas_centimos" >= 0 AND "mediciones_subcontrata"."obra_centimos" + "mediciones_subcontrata"."altas_centimos" > "mediciones_subcontrata"."amortizado_centimos"),
	CONSTRAINT "mediciones_subcontrata_cert_id_certificaciones_subcontrata_id_fk" FOREIGN KEY ("cert_id") REFERENCES "public"."certificaciones_subcontrata"("id") ON DELETE no action ON UPDATE no action,
	CONSTRAINT "mediciones_subcontrata_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action,
	CONSTRAINT "mediciones_subcontrata_contract_id_contratos_subcontrata_id_fk" FOREIGN KEY ("contract_id") REFERENCES "public"."contratos_subcontrata"("id") ON DELETE no action ON UPDATE no action,
	CONSTRAINT "mediciones_subcontrata_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE no action ON UPDATE no action,
	CONSTRAINT "mediciones_subcontrata_factura_id_invoices_id_fk" FOREIGN KEY ("factura_id") REFERENCES "public"."invoices"("id") ON DELETE no action ON UPDATE no action,
	CONSTRAINT "mediciones_subcontrata_asiento_id_journal_entries_id_fk" FOREIGN KEY ("asiento_id") REFERENCES "public"."journal_entries"("id") ON DELETE no action ON UPDATE no action,
	CONSTRAINT "mediciones_subcontrata_liberacion_id_retention_releases_id_fk" FOREIGN KEY ("liberacion_id") REFERENCES "public"."retention_releases"("id") ON DELETE no action ON UPDATE no action
);
--> statement-breakpoint
CREATE TABLE "mediciones_subcontrata_lineas" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"cert_id" uuid NOT NULL,
	"origen_id" uuid NOT NULL,
	"budget_item_id" uuid,
	"cambio_linea_id" uuid,
	"phase_id" uuid,
	"clase" text NOT NULL,
	"descripcion" text NOT NULL,
	"unidad" text NOT NULL,
	"cantidad_limite" bigint NOT NULL,
	"cantidad_origen" bigint NOT NULL,
	"cantidad_periodo" bigint NOT NULL,
	"precio" bigint NOT NULL,
	"origen_centimos" bigint NOT NULL,
	"periodo_centimos" bigint NOT NULL,
	CONSTRAINT "medicion_sub_lineas_origen_check" CHECK (("mediciones_subcontrata_lineas"."origen_id" = "mediciones_subcontrata_lineas"."budget_item_id" AND "mediciones_subcontrata_lineas"."cambio_linea_id" IS NULL AND "mediciones_subcontrata_lineas"."clase" = 'presupuesto') OR ("mediciones_subcontrata_lineas"."origen_id" = "mediciones_subcontrata_lineas"."cambio_linea_id" AND "mediciones_subcontrata_lineas"."budget_item_id" IS NULL AND "mediciones_subcontrata_lineas"."clase" IN ('contradictorio','modificado'))),
	CONSTRAINT "medicion_sub_lineas_importes_check" CHECK ("mediciones_subcontrata_lineas"."cantidad_limite" >= "mediciones_subcontrata_lineas"."cantidad_origen" AND "mediciones_subcontrata_lineas"."cantidad_origen" >= "mediciones_subcontrata_lineas"."cantidad_periodo" AND "mediciones_subcontrata_lineas"."cantidad_periodo" > 0 AND "mediciones_subcontrata_lineas"."precio" > 0 AND "mediciones_subcontrata_lineas"."origen_centimos" >= "mediciones_subcontrata_lineas"."periodo_centimos" AND "mediciones_subcontrata_lineas"."periodo_centimos" >= 0),
	CONSTRAINT "mediciones_subcontrata_lineas_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action,
	CONSTRAINT "mediciones_subcontrata_lineas_cert_id_mediciones_subcontrata_cert_id_fk" FOREIGN KEY ("cert_id") REFERENCES "public"."mediciones_subcontrata"("cert_id") ON DELETE no action ON UPDATE no action,
	CONSTRAINT "mediciones_subcontrata_lineas_budget_item_id_budget_items_id_fk" FOREIGN KEY ("budget_item_id") REFERENCES "public"."budget_items"("id") ON DELETE no action ON UPDATE no action,
	CONSTRAINT "mediciones_subcontrata_lineas_cambio_linea_id_change_order_lineas_id_fk" FOREIGN KEY ("cambio_linea_id") REFERENCES "public"."change_order_lineas"("id") ON DELETE no action ON UPDATE no action,
	CONSTRAINT "mediciones_subcontrata_lineas_phase_id_project_phases_id_fk" FOREIGN KEY ("phase_id") REFERENCES "public"."project_phases"("id") ON DELETE no action ON UPDATE no action
);
--> statement-breakpoint
CREATE TABLE "acopios_subcontrata" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"contract_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"budget_item_id" uuid,
	"article_id" uuid,
	"lot_id" uuid,
	"warehouse_id" uuid,
	"cert_alta_id" uuid,
	"referencia" text NOT NULL,
	"fecha" date NOT NULL,
	"importe_centimos" bigint NOT NULL,
	"amortizado_centimos" bigint DEFAULT 0 NOT NULL,
	"anulado_at" timestamp with time zone,
	"version" integer DEFAULT 1 NOT NULL,
	CONSTRAINT "acopio_sub_valores_check" CHECK ("acopios_subcontrata"."version" > 0 AND "acopios_subcontrata"."importe_centimos" > 0 AND "acopios_subcontrata"."amortizado_centimos" BETWEEN 0 AND "acopios_subcontrata"."importe_centimos" AND ("acopios_subcontrata"."cert_alta_id" IS NOT NULL OR "acopios_subcontrata"."amortizado_centimos" = 0) AND ("acopios_subcontrata"."lot_id" IS NULL OR "acopios_subcontrata"."article_id" IS NOT NULL)),
	CONSTRAINT "acopios_subcontrata_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action,
	CONSTRAINT "acopios_subcontrata_contract_id_contratos_subcontrata_id_fk" FOREIGN KEY ("contract_id") REFERENCES "public"."contratos_subcontrata"("id") ON DELETE no action ON UPDATE no action,
	CONSTRAINT "acopios_subcontrata_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE no action ON UPDATE no action,
	CONSTRAINT "acopios_subcontrata_budget_item_id_budget_items_id_fk" FOREIGN KEY ("budget_item_id") REFERENCES "public"."budget_items"("id") ON DELETE no action ON UPDATE no action,
	CONSTRAINT "acopios_subcontrata_article_id_stock_articles_id_fk" FOREIGN KEY ("article_id") REFERENCES "public"."stock_articles"("id") ON DELETE no action ON UPDATE no action,
	CONSTRAINT "acopios_subcontrata_lot_id_stock_lots_id_fk" FOREIGN KEY ("lot_id") REFERENCES "public"."stock_lots"("id") ON DELETE no action ON UPDATE no action,
	CONSTRAINT "acopios_subcontrata_warehouse_id_warehouses_id_fk" FOREIGN KEY ("warehouse_id") REFERENCES "public"."warehouses"("id") ON DELETE no action ON UPDATE no action,
	CONSTRAINT "acopios_subcontrata_cert_alta_id_mediciones_subcontrata_cert_id_fk" FOREIGN KEY ("cert_alta_id") REFERENCES "public"."mediciones_subcontrata"("cert_id") ON DELETE no action ON UPDATE no action
);
--> statement-breakpoint
CREATE TABLE "acopios_subcontrata_aplicaciones" (
	"company_id" uuid NOT NULL,
	"cert_id" uuid NOT NULL,
	"acopio_id" uuid NOT NULL,
	"tipo" text NOT NULL,
	"importe_centimos" bigint NOT NULL,
	"version_acopio" integer NOT NULL,
	CONSTRAINT "acopios_subcontrata_aplicaciones_company_id_cert_id_acopio_id_pk" PRIMARY KEY("company_id","cert_id","acopio_id"),
	CONSTRAINT "acopio_sub_aplicaciones_valores_check" CHECK ("acopios_subcontrata_aplicaciones"."importe_centimos" > 0 AND "acopios_subcontrata_aplicaciones"."version_acopio" > 0 AND "acopios_subcontrata_aplicaciones"."tipo" IN ('alta','amortizacion')),
	CONSTRAINT "acopios_subcontrata_aplicaciones_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action,
	CONSTRAINT "acopios_subcontrata_aplicaciones_cert_id_mediciones_subcontrata_cert_id_fk" FOREIGN KEY ("cert_id") REFERENCES "public"."mediciones_subcontrata"("cert_id") ON DELETE no action ON UPDATE no action,
	CONSTRAINT "acopios_subcontrata_aplicaciones_acopio_id_acopios_subcontrata_id_fk" FOREIGN KEY ("acopio_id") REFERENCES "public"."acopios_subcontrata"("id") ON DELETE no action ON UPDATE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX "acopio_sub_company_contrato_ref_uq" ON "acopios_subcontrata" USING btree ("company_id","contract_id","referencia");
--> statement-breakpoint
CREATE INDEX "acopio_sub_company_obra_fecha_idx" ON "acopios_subcontrata" USING btree ("company_id","project_id","fecha");
--> statement-breakpoint
CREATE INDEX "acopio_sub_aplicaciones_acopio_idx" ON "acopios_subcontrata_aplicaciones" USING btree ("company_id","acopio_id");
--> statement-breakpoint
CREATE INDEX "medicion_sub_company_contrato_idx" ON "mediciones_subcontrata" USING btree ("company_id","contract_id","cert_id");
--> statement-breakpoint
CREATE INDEX "medicion_sub_company_obra_idx" ON "mediciones_subcontrata" USING btree ("company_id","project_id","cert_id");
--> statement-breakpoint
CREATE UNIQUE INDEX "medicion_sub_lineas_cert_origen_uq" ON "mediciones_subcontrata_lineas" USING btree ("company_id","cert_id","origen_id");
--> statement-breakpoint
CREATE INDEX "medicion_sub_lineas_company_origen_idx" ON "mediciones_subcontrata_lineas" USING btree ("company_id","origen_id");
