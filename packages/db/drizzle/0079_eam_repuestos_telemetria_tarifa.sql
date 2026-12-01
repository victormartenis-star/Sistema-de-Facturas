ALTER TYPE "public"."journal_entry_source" ADD VALUE 'consumo_mantenimiento';--> statement-breakpoint
ALTER TYPE "public"."stock_movement_type" ADD VALUE 'salida_mantenimiento';--> statement-breakpoint
CREATE TABLE "equipo_ingestas_contador" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"equipo_id" uuid NOT NULL,
	"tipo" varchar(5) NOT NULL,
	"fecha" date NOT NULL,
	"valor" numeric(12, 2) NOT NULL,
	"fuente" varchar(60) NOT NULL,
	"referencia" varchar(80),
	"resultado" varchar(10) NOT NULL,
	"codigo" varchar(40),
	"motivo" varchar(240),
	"lectura_id" uuid,
	"created_by" uuid,
	"version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "equipo_ingestas_valores" CHECK ("equipo_ingestas_contador"."tipo" IN ('horas', 'km') AND "equipo_ingestas_contador"."valor" >= 0
        AND "equipo_ingestas_contador"."resultado" IN ('aceptada', 'rechazada', 'duplicada')
        AND ("equipo_ingestas_contador"."resultado" = 'aceptada') = ("equipo_ingestas_contador"."lectura_id" IS NOT NULL)
        AND ("equipo_ingestas_contador"."resultado" <> 'rechazada' OR "equipo_ingestas_contador"."codigo" IS NOT NULL))
);
--> statement-breakpoint
ALTER TABLE "equipo_lecturas_contador" DROP CONSTRAINT "equipo_lecturas_valores";--> statement-breakpoint
ALTER TABLE "stock_movements" DROP CONSTRAINT "stock_movements_signo";--> statement-breakpoint
ALTER TABLE "equipos" ADD COLUMN "tarifa_interna_hora" numeric(10, 2);--> statement-breakpoint
ALTER TABLE "equipos" ADD COLUMN "tarifa_interna_desde" date;--> statement-breakpoint
ALTER TABLE "stock_movements" ADD COLUMN "orden_trabajo_id" uuid;--> statement-breakpoint
ALTER TABLE "equipo_ingestas_contador" ADD CONSTRAINT "equipo_ingestas_contador_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "equipo_ingestas_contador" ADD CONSTRAINT "equipo_ingestas_contador_equipo_id_equipos_id_fk" FOREIGN KEY ("equipo_id") REFERENCES "public"."equipos"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "equipo_ingestas_contador" ADD CONSTRAINT "equipo_ingestas_contador_lectura_id_equipo_lecturas_contador_id_fk" FOREIGN KEY ("lectura_id") REFERENCES "public"."equipo_lecturas_contador"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "equipo_ingestas_contador" ADD CONSTRAINT "equipo_ingestas_contador_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "equipo_ingestas_company_equipo_idx" ON "equipo_ingestas_contador" USING btree ("company_id","equipo_id","fecha");--> statement-breakpoint
CREATE UNIQUE INDEX "equipo_ingestas_referencia_unique" ON "equipo_ingestas_contador" USING btree ("company_id","equipo_id","tipo","referencia") WHERE referencia IS NOT NULL AND resultado = 'aceptada';--> statement-breakpoint
ALTER TABLE "stock_movements" ADD CONSTRAINT "stock_movements_orden_trabajo_id_ordenes_trabajo_id_fk" FOREIGN KEY ("orden_trabajo_id") REFERENCES "public"."ordenes_trabajo"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "stock_movements_company_orden_idx" ON "stock_movements" USING btree ("company_id","orden_trabajo_id") WHERE orden_trabajo_id IS NOT NULL;--> statement-breakpoint
ALTER TABLE "equipo_lecturas_contador" ADD CONSTRAINT "equipo_lecturas_valores" CHECK ("equipo_lecturas_contador"."tipo" IN ('horas', 'km') AND "equipo_lecturas_contador"."valor" >= 0 AND "equipo_lecturas_contador"."origen" IN ('manual', 'orden', 'correccion', 'telemetria') AND ("equipo_lecturas_contador"."origen" <> 'correccion' OR "equipo_lecturas_contador"."motivo" IS NOT NULL));--> statement-breakpoint
ALTER TABLE "equipos" ADD CONSTRAINT "equipos_tarifa_interna" CHECK (("equipos"."tarifa_interna_hora" IS NULL OR "equipos"."tarifa_interna_hora" >= 0)
        AND ("equipos"."tarifa_interna_hora" IS NULL) = ("equipos"."tarifa_interna_desde" IS NULL));--> statement-breakpoint
ALTER TABLE "stock_movements" ADD CONSTRAINT "stock_movements_mantenimiento" CHECK (("stock_movements"."type"::text = 'salida_mantenimiento') = ("stock_movements"."orden_trabajo_id" IS NOT NULL)
        AND ("stock_movements"."type"::text <> 'salida_mantenimiento' OR "stock_movements"."project_id" IS NULL));--> statement-breakpoint
ALTER TABLE "stock_movements" ADD CONSTRAINT "stock_movements_signo" CHECK ("stock_movements"."quantity" <> 0 AND "stock_movements"."unit_cost" >= 0 AND (
        ("stock_movements"."type" IN ('entrada_compra', 'devolucion') AND "stock_movements"."quantity" > 0 AND "stock_movements"."total_value" >= 0)
        OR ("stock_movements"."type" IN ('salida_obra', 'traspaso') AND "stock_movements"."quantity" < 0 AND "stock_movements"."total_value" <= 0)
        OR ("stock_movements"."type"::text = 'salida_mantenimiento' AND "stock_movements"."quantity" < 0 AND "stock_movements"."total_value" <= 0)
        OR ("stock_movements"."type" = 'regularizacion' AND sign("stock_movements"."total_value") IN (0, sign("stock_movements"."quantity")))
      ));