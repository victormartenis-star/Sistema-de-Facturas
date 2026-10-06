CREATE TYPE "public"."mant_contrato_estado" AS ENUM('borrador', 'activo', 'suspendido', 'finalizado', 'cancelado');--> statement-breakpoint
CREATE TYPE "public"."mant_contrato_modalidad" AS ENUM('piloto', 'anual');--> statement-breakpoint
CREATE TYPE "public"."mant_cuota_estado" AS ENUM('emitida', 'cobrada', 'impagada', 'anulada');--> statement-breakpoint
CREATE TYPE "public"."mant_edificio_origen" AS ENUM('obra_propia', 'externo');--> statement-breakpoint
CREATE TYPE "public"."mant_edificio_uso" AS ENUM('residencial', 'terciario', 'hosteleria', 'residencia_estudiantes', 'industrial', 'publico', 'otro');--> statement-breakpoint
CREATE TYPE "public"."mant_estado_comercial" AS ENUM('prospecto', 'piloto', 'cliente', 'perdido');--> statement-breakpoint
CREATE TYPE "public"."mant_instalacion_tipo" AS ENUM('ascensor', 'pci', 'caldera_termica', 'electrica_bt', 'legionela', 'gas', 'fotovoltaica', 'aerotermia', 'cubierta', 'fontaneria', 'carpinteria', 'otra');--> statement-breakpoint
CREATE TYPE "public"."mant_loe_tipo_defecto" AS ENUM('acabados', 'habitabilidad', 'estructural');--> statement-breakpoint
CREATE TYPE "public"."mant_ot_cobertura" AS ENUM('contrato', 'garantia_obra', 'extra_facturable', 'cortesia');--> statement-breakpoint
CREATE TYPE "public"."mant_ot_estado" AS ENUM('abierta', 'asignada', 'en_curso', 'resuelta', 'cerrada', 'cancelada');--> statement-breakpoint
CREATE TYPE "public"."mant_ot_linea_tipo" AS ENUM('mano_obra', 'material', 'subcontrata');--> statement-breakpoint
CREATE TYPE "public"."mant_ot_origen" AS ENUM('cliente', 'tecnico', 'preventivo', 'sensor');--> statement-breakpoint
CREATE TYPE "public"."mant_ot_prioridad" AS ENUM('urgente', 'normal', 'programada');--> statement-breakpoint
CREATE TYPE "public"."mant_ot_tipo" AS ENUM('correctivo', 'preventivo', 'inspeccion', 'mejora');--> statement-breakpoint
CREATE TYPE "public"."mant_tarea_responsable" AS ENUM('propio', 'subcontrata');--> statement-breakpoint
CREATE TYPE "public"."mant_tarea_tipo" AS ENUM('preventivo', 'reglamentaria');--> statement-breakpoint
CREATE TABLE "mant_contratos" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"edificio_id" uuid NOT NULL,
	"cliente_contact_id" uuid,
	"codigo" text NOT NULL,
	"modalidad" "mant_contrato_modalidad" DEFAULT 'anual' NOT NULL,
	"estado" "mant_contrato_estado" DEFAULT 'borrador' NOT NULL,
	"fecha_inicio" date NOT NULL,
	"fecha_fin" date NOT NULL,
	"renovacion_automatica" boolean DEFAULT true NOT NULL,
	"permanencia_meses" integer DEFAULT 12 NOT NULL,
	"cuota_mensual" numeric(12, 2) NOT NULL,
	"horas_incluidas_mes" numeric(7, 2) DEFAULT '0' NOT NULL,
	"precio_hora_extra" numeric(10, 2) DEFAULT '0' NOT NULL,
	"sla_urgente_horas" integer DEFAULT 4 NOT NULL,
	"sla_normal_horas" integer DEFAULT 48 NOT NULL,
	"revision_ipc" boolean DEFAULT true NOT NULL,
	"ultima_revision_ipc" date,
	"domiciliado" boolean DEFAULT true NOT NULL,
	"dias_pago" integer DEFAULT 0 NOT NULL,
	"notas" text,
	"deleted_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "mant_cuotas" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"contrato_id" uuid NOT NULL,
	"periodo" varchar(7) NOT NULL,
	"fecha_emision" date NOT NULL,
	"fecha_vencimiento" date NOT NULL,
	"importe_cuota" numeric(12, 2) NOT NULL,
	"horas_exceso" numeric(7, 2) DEFAULT '0' NOT NULL,
	"importe_horas_extra" numeric(12, 2) DEFAULT '0' NOT NULL,
	"importe_extras" numeric(12, 2) DEFAULT '0' NOT NULL,
	"total" numeric(12, 2) NOT NULL,
	"estado" "mant_cuota_estado" DEFAULT 'emitida' NOT NULL,
	"fecha_cobro" date,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "mant_cuotas_contrato_periodo_unique" UNIQUE("contrato_id","periodo")
);
--> statement-breakpoint
CREATE TABLE "mant_edificios" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"codigo" text NOT NULL,
	"nombre" text NOT NULL,
	"direccion" text,
	"uso" "mant_edificio_uso" DEFAULT 'residencial' NOT NULL,
	"origen" "mant_edificio_origen" DEFAULT 'obra_propia' NOT NULL,
	"project_id" uuid,
	"cliente_contact_id" uuid,
	"superficie_m2" numeric(12, 2),
	"numero_unidades" integer,
	"fecha_entrega" date,
	"estado_comercial" "mant_estado_comercial" DEFAULT 'prospecto' NOT NULL,
	"contacto_nombre" text,
	"contacto_telefono" text,
	"contacto_email" text,
	"notas" text,
	"deleted_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "mant_instalaciones" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"edificio_id" uuid NOT NULL,
	"tipo" "mant_instalacion_tipo" NOT NULL,
	"descripcion" text NOT NULL,
	"marca_modelo" text,
	"mantenedor_contact_id" uuid,
	"fecha_instalacion" date,
	"garantia_fabricante_hasta" date,
	"notas" text,
	"deleted_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "mant_ordenes_trabajo" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"codigo" text NOT NULL,
	"edificio_id" uuid NOT NULL,
	"contrato_id" uuid,
	"instalacion_id" uuid,
	"tarea_preventiva_id" uuid,
	"tipo" "mant_ot_tipo" DEFAULT 'correctivo' NOT NULL,
	"prioridad" "mant_ot_prioridad" DEFAULT 'normal' NOT NULL,
	"origen" "mant_ot_origen" DEFAULT 'cliente' NOT NULL,
	"cobertura" "mant_ot_cobertura" NOT NULL,
	"tipo_defecto" "mant_loe_tipo_defecto",
	"estado" "mant_ot_estado" DEFAULT 'abierta' NOT NULL,
	"titulo" text NOT NULL,
	"descripcion" text,
	"solicitante" text,
	"ubicacion" text,
	"fecha_aviso" timestamp with time zone NOT NULL,
	"fecha_limite_sla" timestamp with time zone,
	"fecha_programada" date,
	"fecha_inicio" timestamp with time zone,
	"fecha_resolucion" timestamp with time zone,
	"fecha_cierre" timestamp with time zone,
	"tecnico_id" uuid,
	"subcontrata_contact_id" uuid,
	"resolucion" text,
	"satisfaccion" integer,
	"firmado_por" text,
	"importe_facturable" numeric(12, 2) DEFAULT '0' NOT NULL,
	"deleted_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "mant_ordenes_trabajo_company_codigo_unique" UNIQUE("company_id","codigo")
);
--> statement-breakpoint
CREATE TABLE "mant_ot_lineas" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"orden_id" uuid NOT NULL,
	"tipo" "mant_ot_linea_tipo" NOT NULL,
	"descripcion" text NOT NULL,
	"cantidad" numeric(10, 2) NOT NULL,
	"coste_unitario" numeric(12, 2) NOT NULL,
	"trabajador_id" uuid,
	"fecha" date NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "mant_tareas_preventivas" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"edificio_id" uuid NOT NULL,
	"instalacion_id" uuid,
	"nombre" text NOT NULL,
	"tipo" "mant_tarea_tipo" DEFAULT 'preventivo' NOT NULL,
	"normativa" text,
	"periodicidad_meses" integer NOT NULL,
	"proxima_fecha" date NOT NULL,
	"ultima_realizacion" date,
	"responsable" "mant_tarea_responsable" DEFAULT 'propio' NOT NULL,
	"proveedor_contact_id" uuid,
	"horas_estimadas" numeric(7, 2),
	"activa" boolean DEFAULT true NOT NULL,
	"notas" text,
	"deleted_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "mant_contratos" ADD CONSTRAINT "mant_contratos_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "mant_contratos" ADD CONSTRAINT "mant_contratos_edificio_id_mant_edificios_id_fk" FOREIGN KEY ("edificio_id") REFERENCES "public"."mant_edificios"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "mant_contratos" ADD CONSTRAINT "mant_contratos_cliente_contact_id_contacts_id_fk" FOREIGN KEY ("cliente_contact_id") REFERENCES "public"."contacts"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "mant_cuotas" ADD CONSTRAINT "mant_cuotas_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "mant_cuotas" ADD CONSTRAINT "mant_cuotas_contrato_id_mant_contratos_id_fk" FOREIGN KEY ("contrato_id") REFERENCES "public"."mant_contratos"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "mant_edificios" ADD CONSTRAINT "mant_edificios_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "mant_edificios" ADD CONSTRAINT "mant_edificios_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "mant_edificios" ADD CONSTRAINT "mant_edificios_cliente_contact_id_contacts_id_fk" FOREIGN KEY ("cliente_contact_id") REFERENCES "public"."contacts"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "mant_instalaciones" ADD CONSTRAINT "mant_instalaciones_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "mant_instalaciones" ADD CONSTRAINT "mant_instalaciones_edificio_id_mant_edificios_id_fk" FOREIGN KEY ("edificio_id") REFERENCES "public"."mant_edificios"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "mant_instalaciones" ADD CONSTRAINT "mant_instalaciones_mantenedor_contact_id_contacts_id_fk" FOREIGN KEY ("mantenedor_contact_id") REFERENCES "public"."contacts"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "mant_ordenes_trabajo" ADD CONSTRAINT "mant_ordenes_trabajo_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "mant_ordenes_trabajo" ADD CONSTRAINT "mant_ordenes_trabajo_edificio_id_mant_edificios_id_fk" FOREIGN KEY ("edificio_id") REFERENCES "public"."mant_edificios"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "mant_ordenes_trabajo" ADD CONSTRAINT "mant_ordenes_trabajo_contrato_id_mant_contratos_id_fk" FOREIGN KEY ("contrato_id") REFERENCES "public"."mant_contratos"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "mant_ordenes_trabajo" ADD CONSTRAINT "mant_ordenes_trabajo_instalacion_id_mant_instalaciones_id_fk" FOREIGN KEY ("instalacion_id") REFERENCES "public"."mant_instalaciones"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "mant_ordenes_trabajo" ADD CONSTRAINT "mant_ordenes_trabajo_tarea_preventiva_id_mant_tareas_preventivas_id_fk" FOREIGN KEY ("tarea_preventiva_id") REFERENCES "public"."mant_tareas_preventivas"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "mant_ordenes_trabajo" ADD CONSTRAINT "mant_ordenes_trabajo_tecnico_id_trabajadores_id_fk" FOREIGN KEY ("tecnico_id") REFERENCES "public"."trabajadores"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "mant_ordenes_trabajo" ADD CONSTRAINT "mant_ordenes_trabajo_subcontrata_contact_id_contacts_id_fk" FOREIGN KEY ("subcontrata_contact_id") REFERENCES "public"."contacts"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "mant_ot_lineas" ADD CONSTRAINT "mant_ot_lineas_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "mant_ot_lineas" ADD CONSTRAINT "mant_ot_lineas_orden_id_mant_ordenes_trabajo_id_fk" FOREIGN KEY ("orden_id") REFERENCES "public"."mant_ordenes_trabajo"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "mant_ot_lineas" ADD CONSTRAINT "mant_ot_lineas_trabajador_id_trabajadores_id_fk" FOREIGN KEY ("trabajador_id") REFERENCES "public"."trabajadores"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "mant_tareas_preventivas" ADD CONSTRAINT "mant_tareas_preventivas_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "mant_tareas_preventivas" ADD CONSTRAINT "mant_tareas_preventivas_edificio_id_mant_edificios_id_fk" FOREIGN KEY ("edificio_id") REFERENCES "public"."mant_edificios"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "mant_tareas_preventivas" ADD CONSTRAINT "mant_tareas_preventivas_instalacion_id_mant_instalaciones_id_fk" FOREIGN KEY ("instalacion_id") REFERENCES "public"."mant_instalaciones"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "mant_tareas_preventivas" ADD CONSTRAINT "mant_tareas_preventivas_proveedor_contact_id_contacts_id_fk" FOREIGN KEY ("proveedor_contact_id") REFERENCES "public"."contacts"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "mant_contratos_company_codigo_unique" ON "mant_contratos" USING btree ("company_id","codigo") WHERE deleted_at IS NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "mant_edificios_company_codigo_unique" ON "mant_edificios" USING btree ("company_id","codigo") WHERE deleted_at IS NULL;