CREATE TABLE "efacturas" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"invoice_id" uuid NOT NULL,
	"formato" text DEFAULT 'facturae_3_2_2' NOT NULL,
	"numero_emision" integer NOT NULL,
	"estado" text DEFAULT 'generada' NOT NULL,
	"xml" text NOT NULL,
	"xml_sha256" varchar(64) NOT NULL,
	"firmada" boolean DEFAULT false NOT NULL,
	"xsd_valida" boolean,
	"avisos" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"canal" text,
	"referencia_envio" text,
	"enviada_at" timestamp with time zone,
	"referencia_acuse" text,
	"acuse_at" timestamp with time zone,
	"motivo" text,
	"created_by" uuid,
	"version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "efacturas_estado_check" CHECK ("efacturas"."estado" IN ('generada', 'enviada', 'aceptada', 'rechazada', 'anulada')),
	CONSTRAINT "efacturas_formato_check" CHECK ("efacturas"."formato" = 'facturae_3_2_2'),
	CONSTRAINT "efacturas_canal_check" CHECK ("efacturas"."canal" IS NULL OR "efacturas"."canal" IN ('face', 'email', 'portal', 'otro')),
	CONSTRAINT "efacturas_envio_check" CHECK ("efacturas"."estado" IN ('generada', 'anulada') OR ("efacturas"."canal" IS NOT NULL AND "efacturas"."referencia_envio" IS NOT NULL AND "efacturas"."enviada_at" IS NOT NULL)),
	CONSTRAINT "efacturas_acuse_check" CHECK ("efacturas"."estado" NOT IN ('aceptada', 'rechazada') OR "efacturas"."acuse_at" IS NOT NULL),
	CONSTRAINT "efacturas_motivo_check" CHECK ("efacturas"."estado" NOT IN ('rechazada', 'anulada') OR "efacturas"."motivo" IS NOT NULL),
	CONSTRAINT "efacturas_sha_check" CHECK ("efacturas"."xml_sha256" ~ '^[0-9a-f]{64}$'),
	CONSTRAINT "efacturas_emision_check" CHECK ("efacturas"."numero_emision" >= 1),
	CONSTRAINT "efacturas_version_check" CHECK ("efacturas"."version" >= 1)
);
--> statement-breakpoint
CREATE TABLE "ejecuciones_liquidacion_auto" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"regla_id" uuid NOT NULL,
	"fecha" date NOT NULL,
	"estado" text DEFAULT 'en_curso' NOT NULL,
	"liquidadas" integer DEFAULT 0 NOT NULL,
	"omitidas" integer DEFAULT 0 NOT NULL,
	"importe_total" numeric(14, 2) DEFAULT '0' NOT NULL,
	"partidas" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"omitidos" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"created_by" uuid,
	"finalizada_at" timestamp with time zone,
	"version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "ejecuciones_liquidacion_auto_estado_check" CHECK ("ejecuciones_liquidacion_auto"."estado" IN ('en_curso', 'completada', 'con_omisiones')),
	CONSTRAINT "ejecuciones_liquidacion_auto_cierre_check" CHECK ("ejecuciones_liquidacion_auto"."estado" = 'en_curso' OR "ejecuciones_liquidacion_auto"."finalizada_at" IS NOT NULL),
	CONSTRAINT "ejecuciones_liquidacion_auto_contadores_check" CHECK ("ejecuciones_liquidacion_auto"."liquidadas" >= 0 AND "ejecuciones_liquidacion_auto"."omitidas" >= 0 AND "ejecuciones_liquidacion_auto"."importe_total" >= 0 AND "ejecuciones_liquidacion_auto"."version" >= 1)
);
--> statement-breakpoint
CREATE TABLE "registros_fiscales" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"invoice_id" uuid NOT NULL,
	"sistema" text NOT NULL,
	"libro" text NOT NULL,
	"tipo_registro" text DEFAULT 'alta' NOT NULL,
	"tipo_factura" text NOT NULL,
	"secuencia" integer NOT NULL,
	"huella" varchar(64),
	"huella_anterior" varchar(64),
	"fecha_hora_huso" text NOT NULL,
	"nif_emisor" text NOT NULL,
	"nif_contraparte" text,
	"fecha_expedicion" date NOT NULL,
	"base" numeric(14, 2) NOT NULL,
	"cuota" numeric(14, 2) NOT NULL,
	"importe_total" numeric(14, 2) NOT NULL,
	"estado" text DEFAULT 'pendiente' NOT NULL,
	"intentos" integer DEFAULT 0 NOT NULL,
	"codigo_respuesta" text,
	"descripcion_respuesta" text,
	"csv" text,
	"remitido_at" timestamp with time zone,
	"respuesta_at" timestamp with time zone,
	"subsana_id" uuid,
	"created_by" uuid,
	"version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "registros_fiscales_sistema_check" CHECK (("registros_fiscales"."sistema" = 'verifactu' AND "registros_fiscales"."libro" = 'emitidas' AND "registros_fiscales"."huella" IS NOT NULL AND "registros_fiscales"."huella_anterior" IS NOT NULL) OR ("registros_fiscales"."sistema" = 'sii' AND "registros_fiscales"."libro" IN ('emitidas', 'recibidas') AND "registros_fiscales"."huella" IS NULL AND "registros_fiscales"."huella_anterior" IS NULL)),
	CONSTRAINT "registros_fiscales_huella_check" CHECK ("registros_fiscales"."huella" IS NULL OR "registros_fiscales"."huella" ~ '^[0-9A-F]{64}$'),
	CONSTRAINT "registros_fiscales_tipo_check" CHECK ("registros_fiscales"."tipo_factura" IN ('F1', 'R1', 'R2', 'R3', 'R4')),
	CONSTRAINT "registros_fiscales_subsanacion_check" CHECK (("registros_fiscales"."tipo_registro" = 'alta' AND "registros_fiscales"."subsana_id" IS NULL) OR ("registros_fiscales"."tipo_registro" = 'subsanacion' AND "registros_fiscales"."subsana_id" IS NOT NULL)),
	CONSTRAINT "registros_fiscales_estado_check" CHECK ("registros_fiscales"."estado" IN ('pendiente', 'remitido', 'aceptado', 'aceptado_con_errores', 'rechazado', 'error_envio', 'subsanado')),
	CONSTRAINT "registros_fiscales_respuesta_check" CHECK ("registros_fiscales"."estado" NOT IN ('rechazado', 'aceptado_con_errores', 'error_envio') OR "registros_fiscales"."descripcion_respuesta" IS NOT NULL),
	CONSTRAINT "registros_fiscales_importe_check" CHECK ("registros_fiscales"."importe_total" = "registros_fiscales"."base" + "registros_fiscales"."cuota"),
	CONSTRAINT "registros_fiscales_contadores_check" CHECK ("registros_fiscales"."secuencia" >= 1 AND "registros_fiscales"."intentos" >= 0 AND "registros_fiscales"."version" >= 1)
);
--> statement-breakpoint
CREATE TABLE "reglas_liquidacion_auto" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"nombre" text NOT NULL,
	"direccion" text NOT NULL,
	"payment_instrument" text,
	"bank_account_id" uuid NOT NULL,
	"project_id" uuid,
	"importe_maximo" numeric(14, 2),
	"horizonte_dias" integer DEFAULT 0 NOT NULL,
	"incluir_retenciones" boolean DEFAULT false NOT NULL,
	"activa" boolean DEFAULT true NOT NULL,
	"created_by" uuid,
	"version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "reglas_liquidacion_auto_direccion_check" CHECK ("reglas_liquidacion_auto"."direccion" IN ('cobro', 'pago')),
	CONSTRAINT "reglas_liquidacion_auto_instrumento_check" CHECK ("reglas_liquidacion_auto"."payment_instrument" IS NULL OR "reglas_liquidacion_auto"."payment_instrument" IN ('transferencia', 'confirming', 'pagare', 'efectivo', 'domiciliacion', 'talon')),
	CONSTRAINT "reglas_liquidacion_auto_importe_check" CHECK ("reglas_liquidacion_auto"."importe_maximo" IS NULL OR "reglas_liquidacion_auto"."importe_maximo" > 0),
	CONSTRAINT "reglas_liquidacion_auto_horizonte_check" CHECK ("reglas_liquidacion_auto"."horizonte_dias" BETWEEN 0 AND 90),
	CONSTRAINT "reglas_liquidacion_auto_version_check" CHECK ("reglas_liquidacion_auto"."version" >= 1)
);
--> statement-breakpoint
ALTER TABLE "efacturas" ADD CONSTRAINT "efacturas_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "efacturas" ADD CONSTRAINT "efacturas_invoice_id_invoices_id_fk" FOREIGN KEY ("invoice_id") REFERENCES "public"."invoices"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "efacturas" ADD CONSTRAINT "efacturas_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ejecuciones_liquidacion_auto" ADD CONSTRAINT "ejecuciones_liquidacion_auto_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ejecuciones_liquidacion_auto" ADD CONSTRAINT "ejecuciones_liquidacion_auto_regla_id_reglas_liquidacion_auto_id_fk" FOREIGN KEY ("regla_id") REFERENCES "public"."reglas_liquidacion_auto"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ejecuciones_liquidacion_auto" ADD CONSTRAINT "ejecuciones_liquidacion_auto_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "registros_fiscales" ADD CONSTRAINT "registros_fiscales_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "registros_fiscales" ADD CONSTRAINT "registros_fiscales_invoice_id_invoices_id_fk" FOREIGN KEY ("invoice_id") REFERENCES "public"."invoices"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "registros_fiscales" ADD CONSTRAINT "registros_fiscales_subsana_id_registros_fiscales_id_fk" FOREIGN KEY ("subsana_id") REFERENCES "public"."registros_fiscales"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "registros_fiscales" ADD CONSTRAINT "registros_fiscales_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "reglas_liquidacion_auto" ADD CONSTRAINT "reglas_liquidacion_auto_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "reglas_liquidacion_auto" ADD CONSTRAINT "reglas_liquidacion_auto_bank_account_id_bank_accounts_id_fk" FOREIGN KEY ("bank_account_id") REFERENCES "public"."bank_accounts"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "reglas_liquidacion_auto" ADD CONSTRAINT "reglas_liquidacion_auto_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "reglas_liquidacion_auto" ADD CONSTRAINT "reglas_liquidacion_auto_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "efacturas_invoice_viva_unique" ON "efacturas" USING btree ("company_id","invoice_id") WHERE estado IN ('generada', 'enviada', 'aceptada');--> statement-breakpoint
CREATE UNIQUE INDEX "efacturas_invoice_emision_unique" ON "efacturas" USING btree ("company_id","invoice_id","numero_emision");--> statement-breakpoint
CREATE INDEX "efacturas_company_estado_idx" ON "efacturas" USING btree ("company_id","estado","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "ejecuciones_liquidacion_auto_regla_fecha_unique" ON "ejecuciones_liquidacion_auto" USING btree ("company_id","regla_id","fecha");--> statement-breakpoint
CREATE INDEX "ejecuciones_liquidacion_auto_company_fecha_idx" ON "ejecuciones_liquidacion_auto" USING btree ("company_id","fecha");--> statement-breakpoint
CREATE UNIQUE INDEX "registros_fiscales_secuencia_unique" ON "registros_fiscales" USING btree ("company_id","sistema","secuencia");--> statement-breakpoint
CREATE UNIQUE INDEX "registros_fiscales_invoice_vivo_unique" ON "registros_fiscales" USING btree ("company_id","sistema","invoice_id") WHERE estado <> 'subsanado';--> statement-breakpoint
CREATE INDEX "registros_fiscales_company_estado_idx" ON "registros_fiscales" USING btree ("company_id","sistema","estado");--> statement-breakpoint
CREATE INDEX "registros_fiscales_company_invoice_idx" ON "registros_fiscales" USING btree ("company_id","invoice_id");--> statement-breakpoint
CREATE UNIQUE INDEX "reglas_liquidacion_auto_nombre_unique" ON "reglas_liquidacion_auto" USING btree ("company_id","nombre");--> statement-breakpoint
CREATE INDEX "reglas_liquidacion_auto_company_activa_idx" ON "reglas_liquidacion_auto" USING btree ("company_id","activa");