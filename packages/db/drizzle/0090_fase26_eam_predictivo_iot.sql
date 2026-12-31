ALTER TYPE "public"."journal_entry_source" ADD VALUE 'devolucion_mantenimiento';--> statement-breakpoint
ALTER TYPE "public"."stock_movement_type" ADD VALUE 'devolucion_mantenimiento';--> statement-breakpoint
CREATE TABLE "equipo_costes_operativos" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"equipo_id" uuid NOT NULL,
	"tipo" varchar(12) NOT NULL,
	"fecha" date NOT NULL,
	"desde" date,
	"hasta" date,
	"importe" numeric(14, 2) NOT NULL,
	"litros" numeric(10, 2),
	"project_id" uuid,
	"invoice_id" uuid,
	"referencia" varchar(80),
	"notas" varchar(500),
	"anulado_at" timestamp with time zone,
	"motivo_anulacion" varchar(240),
	"created_by" uuid,
	"version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "equipo_costes_operativos_valores" CHECK ("equipo_costes_operativos"."tipo" IN ('combustible', 'seguro', 'otro') AND "equipo_costes_operativos"."importe" > 0 AND ("equipo_costes_operativos"."litros" IS NULL OR "equipo_costes_operativos"."litros" > 0) AND ("equipo_costes_operativos"."tipo" <> 'seguro' OR ("equipo_costes_operativos"."desde" IS NOT NULL AND "equipo_costes_operativos"."hasta" IS NOT NULL)) AND ("equipo_costes_operativos"."desde" IS NULL) = ("equipo_costes_operativos"."hasta" IS NULL) AND ("equipo_costes_operativos"."hasta" IS NULL OR "equipo_costes_operativos"."hasta" >= "equipo_costes_operativos"."desde") AND ("equipo_costes_operativos"."anulado_at" IS NULL OR "equipo_costes_operativos"."motivo_anulacion" IS NOT NULL))
);
--> statement-breakpoint
CREATE TABLE "orden_trabajo_reservas" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"orden_trabajo_id" uuid NOT NULL,
	"warehouse_id" uuid NOT NULL,
	"article_id" uuid NOT NULL,
	"cantidad" numeric(14, 3) NOT NULL,
	"consumida" numeric(14, 3) DEFAULT '0' NOT NULL,
	"liberada" numeric(14, 3) DEFAULT '0' NOT NULL,
	"created_by" uuid,
	"version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "orden_trabajo_reservas_cantidades" CHECK ("orden_trabajo_reservas"."cantidad" > 0 AND "orden_trabajo_reservas"."consumida" >= 0 AND "orden_trabajo_reservas"."liberada" >= 0 AND "orden_trabajo_reservas"."consumida" + "orden_trabajo_reservas"."liberada" <= "orden_trabajo_reservas"."cantidad")
);
--> statement-breakpoint
ALTER TABLE "equipo_ingestas_contador" DROP CONSTRAINT "equipo_ingestas_valores";--> statement-breakpoint
ALTER TABLE "equipo_lecturas_contador" DROP CONSTRAINT "equipo_lecturas_valores";--> statement-breakpoint
ALTER TABLE "planes_mantenimiento" DROP CONSTRAINT "planes_mantenimiento_intervalos";--> statement-breakpoint
ALTER TABLE "stock_movements" DROP CONSTRAINT "stock_movements_mantenimiento";--> statement-breakpoint
ALTER TABLE "stock_movements" DROP CONSTRAINT "stock_movements_signo";--> statement-breakpoint
ALTER TABLE "equipo_ingestas_contador" ALTER COLUMN "tipo" SET DATA TYPE varchar(6);--> statement-breakpoint
ALTER TABLE "equipo_lecturas_contador" ALTER COLUMN "tipo" SET DATA TYPE varchar(6);--> statement-breakpoint
ALTER TABLE "equipos" ADD COLUMN "contador_ciclos" numeric(12, 2) DEFAULT '0' NOT NULL;--> statement-breakpoint
ALTER TABLE "iot_alertas" ADD COLUMN "reconocida_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "iot_alertas" ADD COLUMN "notas_cierre" varchar(500);--> statement-breakpoint
ALTER TABLE "iot_alertas" ADD COLUMN "version" integer DEFAULT 1 NOT NULL;--> statement-breakpoint
ALTER TABLE "iot_lecturas_telemetria" ADD COLUMN "ciclos" numeric(12, 2);--> statement-breakpoint
ALTER TABLE "iot_lecturas_telemetria" ADD COLUMN "referencia" varchar(80);--> statement-breakpoint
ALTER TABLE "iot_lecturas_telemetria" ADD COLUMN "contadores" jsonb;--> statement-breakpoint
ALTER TABLE "iot_lecturas_telemetria" ADD COLUMN "version" integer DEFAULT 1 NOT NULL;--> statement-breakpoint
ALTER TABLE "ordenes_trabajo" ADD COLUMN "origen" varchar(10) DEFAULT 'manual' NOT NULL;--> statement-breakpoint
ALTER TABLE "ordenes_trabajo" ADD COLUMN "disparo" jsonb;--> statement-breakpoint
ALTER TABLE "planes_mantenimiento" ADD COLUMN "intervalo_ciclos" numeric(12, 2);--> statement-breakpoint
ALTER TABLE "planes_mantenimiento" ADD COLUMN "aviso_ciclos" numeric(12, 2) DEFAULT '50' NOT NULL;--> statement-breakpoint
ALTER TABLE "planes_mantenimiento" ADD COLUMN "ultima_ciclos" numeric(12, 2);--> statement-breakpoint
ALTER TABLE "planes_mantenimiento" ADD COLUMN "generacion_automatica" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "equipo_costes_operativos" ADD CONSTRAINT "equipo_costes_operativos_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "equipo_costes_operativos" ADD CONSTRAINT "equipo_costes_operativos_equipo_id_equipos_id_fk" FOREIGN KEY ("equipo_id") REFERENCES "public"."equipos"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "equipo_costes_operativos" ADD CONSTRAINT "equipo_costes_operativos_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "equipo_costes_operativos" ADD CONSTRAINT "equipo_costes_operativos_invoice_id_invoices_id_fk" FOREIGN KEY ("invoice_id") REFERENCES "public"."invoices"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "equipo_costes_operativos" ADD CONSTRAINT "equipo_costes_operativos_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "orden_trabajo_reservas" ADD CONSTRAINT "orden_trabajo_reservas_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "orden_trabajo_reservas" ADD CONSTRAINT "orden_trabajo_reservas_orden_trabajo_id_ordenes_trabajo_id_fk" FOREIGN KEY ("orden_trabajo_id") REFERENCES "public"."ordenes_trabajo"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "orden_trabajo_reservas" ADD CONSTRAINT "orden_trabajo_reservas_warehouse_id_warehouses_id_fk" FOREIGN KEY ("warehouse_id") REFERENCES "public"."warehouses"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "orden_trabajo_reservas" ADD CONSTRAINT "orden_trabajo_reservas_article_id_stock_articles_id_fk" FOREIGN KEY ("article_id") REFERENCES "public"."stock_articles"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "orden_trabajo_reservas" ADD CONSTRAINT "orden_trabajo_reservas_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "equipo_costes_operativos_company_equipo_idx" ON "equipo_costes_operativos" USING btree ("company_id","equipo_id","fecha");--> statement-breakpoint
CREATE UNIQUE INDEX "equipo_costes_operativos_factura_unique" ON "equipo_costes_operativos" USING btree ("company_id","invoice_id","equipo_id","tipo") WHERE invoice_id IS NOT NULL AND anulado_at IS NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "orden_trabajo_reservas_unique" ON "orden_trabajo_reservas" USING btree ("company_id","orden_trabajo_id","warehouse_id","article_id");--> statement-breakpoint
CREATE INDEX "orden_trabajo_reservas_company_article_idx" ON "orden_trabajo_reservas" USING btree ("company_id","warehouse_id","article_id");--> statement-breakpoint
CREATE INDEX "iot_alertas_company_equipo_estado_idx" ON "iot_alertas" USING btree ("company_id","equipo_id","estado");--> statement-breakpoint
CREATE UNIQUE INDEX "iot_lecturas_referencia_unique" ON "iot_lecturas_telemetria" USING btree ("company_id","equipo_id","referencia") WHERE referencia IS NOT NULL;--> statement-breakpoint
CREATE INDEX "iot_lecturas_company_equipo_idx" ON "iot_lecturas_telemetria" USING btree ("company_id","equipo_id","capturado_en");--> statement-breakpoint
CREATE INDEX "planes_mantenimiento_company_auto_idx" ON "planes_mantenimiento" USING btree ("company_id","equipo_id") WHERE generacion_automatica AND activo;--> statement-breakpoint
ALTER TABLE "equipo_ingestas_contador" ADD CONSTRAINT "equipo_ingestas_valores" CHECK ("equipo_ingestas_contador"."tipo" IN ('horas', 'km', 'ciclos') AND "equipo_ingestas_contador"."valor" >= 0
        AND "equipo_ingestas_contador"."resultado" IN ('aceptada', 'rechazada', 'duplicada')
        AND ("equipo_ingestas_contador"."resultado" = 'aceptada') = ("equipo_ingestas_contador"."lectura_id" IS NOT NULL)
        AND ("equipo_ingestas_contador"."resultado" <> 'rechazada' OR "equipo_ingestas_contador"."codigo" IS NOT NULL));--> statement-breakpoint
ALTER TABLE "equipo_lecturas_contador" ADD CONSTRAINT "equipo_lecturas_valores" CHECK ("equipo_lecturas_contador"."tipo" IN ('horas', 'km', 'ciclos') AND "equipo_lecturas_contador"."valor" >= 0 AND "equipo_lecturas_contador"."origen" IN ('manual', 'orden', 'correccion', 'telemetria') AND ("equipo_lecturas_contador"."origen" <> 'correccion' OR "equipo_lecturas_contador"."motivo" IS NOT NULL));--> statement-breakpoint
ALTER TABLE "equipos" ADD CONSTRAINT "equipos_contador_ciclos" CHECK ("equipos"."contador_ciclos" >= 0);--> statement-breakpoint
ALTER TABLE "iot_lecturas_telemetria" ADD CONSTRAINT "iot_lecturas_valores" CHECK (("iot_lecturas_telemetria"."horas_uso" IS NULL OR "iot_lecturas_telemetria"."horas_uso" >= 0) AND ("iot_lecturas_telemetria"."km_recorridos" IS NULL OR "iot_lecturas_telemetria"."km_recorridos" >= 0) AND ("iot_lecturas_telemetria"."ciclos" IS NULL OR "iot_lecturas_telemetria"."ciclos" >= 0) AND ("iot_lecturas_telemetria"."combustible_nivel_pct" IS NULL OR "iot_lecturas_telemetria"."combustible_nivel_pct" BETWEEN 0 AND 100));--> statement-breakpoint
ALTER TABLE "ordenes_trabajo" ADD CONSTRAINT "ordenes_trabajo_origen" CHECK ("ordenes_trabajo"."origen" IN ('manual', 'plan', 'automatica') AND ("ordenes_trabajo"."origen" = 'manual' OR "ordenes_trabajo"."plan_id" IS NOT NULL));--> statement-breakpoint
ALTER TABLE "planes_mantenimiento" ADD CONSTRAINT "planes_mantenimiento_intervalos" CHECK ("planes_mantenimiento"."tipo" IN ('preventiva', 'itv', 'revision') AND ("planes_mantenimiento"."periodicidad_dias" IS NOT NULL OR "planes_mantenimiento"."intervalo_horas" IS NOT NULL OR "planes_mantenimiento"."intervalo_km" IS NOT NULL OR "planes_mantenimiento"."intervalo_ciclos" IS NOT NULL) AND coalesce("planes_mantenimiento"."periodicidad_dias", 1) > 0 AND coalesce("planes_mantenimiento"."intervalo_horas", 1) > 0 AND coalesce("planes_mantenimiento"."intervalo_km", 1) > 0 AND coalesce("planes_mantenimiento"."intervalo_ciclos", 1) > 0 AND "planes_mantenimiento"."aviso_ciclos" >= 0 AND coalesce("planes_mantenimiento"."ultima_ciclos", 0) >= 0);--> statement-breakpoint
ALTER TABLE "stock_movements" ADD CONSTRAINT "stock_movements_mantenimiento" CHECK (("stock_movements"."type"::text IN ('salida_mantenimiento', 'devolucion_mantenimiento')) = ("stock_movements"."orden_trabajo_id" IS NOT NULL)
        AND ("stock_movements"."type"::text NOT IN ('salida_mantenimiento', 'devolucion_mantenimiento') OR "stock_movements"."project_id" IS NULL));--> statement-breakpoint
ALTER TABLE "stock_movements" ADD CONSTRAINT "stock_movements_signo" CHECK ("stock_movements"."quantity" <> 0 AND "stock_movements"."unit_cost" >= 0 AND (
        ("stock_movements"."type" IN ('entrada_compra', 'devolucion') AND "stock_movements"."quantity" > 0 AND "stock_movements"."total_value" >= 0)
        OR ("stock_movements"."type" IN ('salida_obra', 'traspaso') AND "stock_movements"."quantity" < 0 AND "stock_movements"."total_value" <= 0)
        OR ("stock_movements"."type"::text = 'salida_mantenimiento' AND "stock_movements"."quantity" < 0 AND "stock_movements"."total_value" <= 0)
        OR ("stock_movements"."type"::text = 'devolucion_mantenimiento' AND "stock_movements"."quantity" > 0 AND "stock_movements"."total_value" >= 0)
        OR ("stock_movements"."type" = 'regularizacion' AND sign("stock_movements"."total_value") IN (0, sign("stock_movements"."quantity")))
      ));