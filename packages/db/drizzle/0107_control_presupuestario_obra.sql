CREATE TABLE "budget_control_snapshots" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"year" smallint NOT NULL,
	"month" smallint NOT NULL,
	"cut_off_date" date NOT NULL,
	"original_cents" bigint NOT NULL,
	"modifications_cents" bigint NOT NULL,
	"current_cents" bigint NOT NULL,
	"committed_cents" bigint NOT NULL,
	"actual_cents" bigint NOT NULL,
	"accrued_cents" bigint NOT NULL,
	"certified_cents" bigint NOT NULL,
	"invoiced_cents" bigint NOT NULL,
	"total_cents" bigint NOT NULL,
	"available_cents" bigint NOT NULL,
	"deviation_cents" bigint NOT NULL,
	"deviation_bps" bigint,
	"consumption_bps" bigint,
	"level" varchar(16) NOT NULL,
	"warning_bps" integer NOT NULL,
	"critical_bps" integer NOT NULL,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "budget_control_snapshots_coherencia" CHECK ("budget_control_snapshots"."month" BETWEEN 1 AND 12 AND "budget_control_snapshots"."year" BETWEEN 2000 AND 2100
        AND "budget_control_snapshots"."level" IN ('sin_presupuesto', 'ok', 'aviso', 'critico')
        AND "budget_control_snapshots"."current_cents" = "budget_control_snapshots"."original_cents" + "budget_control_snapshots"."modifications_cents"
        AND "budget_control_snapshots"."total_cents" = "budget_control_snapshots"."committed_cents" + "budget_control_snapshots"."actual_cents" + "budget_control_snapshots"."accrued_cents"
        AND "budget_control_snapshots"."available_cents" = "budget_control_snapshots"."current_cents" - "budget_control_snapshots"."total_cents"
        AND "budget_control_snapshots"."deviation_cents" = "budget_control_snapshots"."total_cents" - "budget_control_snapshots"."current_cents")
);
--> statement-breakpoint
CREATE TABLE "budget_deviation_alerts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"snapshot_id" uuid NOT NULL,
	"level" varchar(10) NOT NULL,
	"status" varchar(12) DEFAULT 'abierta' NOT NULL,
	"observed_bps" bigint NOT NULL,
	"threshold_bps" integer NOT NULL,
	"deviation_cents" bigint NOT NULL,
	"opened_at" timestamp with time zone DEFAULT now() NOT NULL,
	"acknowledged_by" uuid,
	"acknowledged_at" timestamp with time zone,
	"acknowledge_note" varchar(500),
	"resolved_at" timestamp with time zone,
	"resolved_by_snapshot_id" uuid,
	"version" integer DEFAULT 1 NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "budget_deviation_alerts_estado" CHECK ("budget_deviation_alerts"."level" IN ('aviso', 'critico')
        AND "budget_deviation_alerts"."status" IN ('abierta', 'reconocida', 'resuelta')
        AND "budget_deviation_alerts"."version" > 0
        AND ("budget_deviation_alerts"."status" <> 'reconocida' OR ("budget_deviation_alerts"."acknowledged_by" IS NOT NULL AND "budget_deviation_alerts"."acknowledged_at" IS NOT NULL AND "budget_deviation_alerts"."acknowledge_note" IS NOT NULL))
        AND (("budget_deviation_alerts"."status" = 'resuelta') = ("budget_deviation_alerts"."resolved_at" IS NOT NULL AND "budget_deviation_alerts"."resolved_by_snapshot_id" IS NOT NULL)))
);
--> statement-breakpoint
CREATE TABLE "budget_modification_lines" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"modification_id" uuid NOT NULL,
	"position" integer NOT NULL,
	"chapter" varchar(20) NOT NULL,
	"description" varchar(240),
	"delta_cents" bigint NOT NULL,
	CONSTRAINT "budget_modification_lines_importe" CHECK ("budget_modification_lines"."delta_cents" <> 0 AND "budget_modification_lines"."position" > 0 AND char_length(btrim("budget_modification_lines"."chapter")) > 0)
);
--> statement-breakpoint
CREATE TABLE "budget_modifications" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"budget_id" uuid NOT NULL,
	"reason" varchar(500) NOT NULL,
	"status" varchar(10) DEFAULT 'borrador' NOT NULL,
	"total_delta_cents" bigint DEFAULT 0 NOT NULL,
	"lines_count" integer DEFAULT 0 NOT NULL,
	"prepared_by" uuid NOT NULL,
	"decided_by" uuid,
	"decided_at" timestamp with time zone,
	"decision_reason" varchar(500),
	"version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "budget_modifications_estado" CHECK ("budget_modifications"."status" IN ('borrador', 'aprobada', 'rechazada', 'anulada')
        AND "budget_modifications"."version" > 0
        AND "budget_modifications"."lines_count" >= 0
        AND char_length(btrim("budget_modifications"."reason")) >= 5
        AND (("budget_modifications"."status" = 'borrador') = ("budget_modifications"."decided_by" IS NULL AND "budget_modifications"."decided_at" IS NULL))
        AND ("budget_modifications"."status" NOT IN ('rechazada', 'anulada') OR "budget_modifications"."decision_reason" IS NOT NULL))
);
--> statement-breakpoint
CREATE TABLE "budget_thresholds" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"warning_bps" integer NOT NULL,
	"critical_bps" integer NOT NULL,
	"updated_by" uuid,
	"version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "budget_thresholds_rango" CHECK ("budget_thresholds"."warning_bps" > 0 AND "budget_thresholds"."warning_bps" < "budget_thresholds"."critical_bps" AND "budget_thresholds"."critical_bps" <= 100000 AND "budget_thresholds"."version" > 0)
);
--> statement-breakpoint
ALTER TABLE "budget_control_snapshots" ADD CONSTRAINT "budget_control_snapshots_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "budget_control_snapshots" ADD CONSTRAINT "budget_control_snapshots_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "budget_control_snapshots" ADD CONSTRAINT "budget_control_snapshots_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "budget_deviation_alerts" ADD CONSTRAINT "budget_deviation_alerts_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "budget_deviation_alerts" ADD CONSTRAINT "budget_deviation_alerts_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "budget_deviation_alerts" ADD CONSTRAINT "budget_deviation_alerts_snapshot_id_budget_control_snapshots_id_fk" FOREIGN KEY ("snapshot_id") REFERENCES "public"."budget_control_snapshots"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "budget_deviation_alerts" ADD CONSTRAINT "budget_deviation_alerts_acknowledged_by_users_id_fk" FOREIGN KEY ("acknowledged_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "budget_deviation_alerts" ADD CONSTRAINT "budget_deviation_alerts_resolved_by_snapshot_id_budget_control_snapshots_id_fk" FOREIGN KEY ("resolved_by_snapshot_id") REFERENCES "public"."budget_control_snapshots"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "budget_modification_lines" ADD CONSTRAINT "budget_modification_lines_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "budget_modification_lines" ADD CONSTRAINT "budget_modification_lines_modification_id_budget_modifications_id_fk" FOREIGN KEY ("modification_id") REFERENCES "public"."budget_modifications"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "budget_modifications" ADD CONSTRAINT "budget_modifications_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "budget_modifications" ADD CONSTRAINT "budget_modifications_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "budget_modifications" ADD CONSTRAINT "budget_modifications_budget_id_budgets_id_fk" FOREIGN KEY ("budget_id") REFERENCES "public"."budgets"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "budget_modifications" ADD CONSTRAINT "budget_modifications_prepared_by_users_id_fk" FOREIGN KEY ("prepared_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "budget_modifications" ADD CONSTRAINT "budget_modifications_decided_by_users_id_fk" FOREIGN KEY ("decided_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "budget_thresholds" ADD CONSTRAINT "budget_thresholds_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "budget_thresholds" ADD CONSTRAINT "budget_thresholds_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "budget_thresholds" ADD CONSTRAINT "budget_thresholds_updated_by_users_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "budget_control_snapshots_periodo_unique" ON "budget_control_snapshots" USING btree ("company_id","project_id","year","month");--> statement-breakpoint
CREATE UNIQUE INDEX "budget_deviation_alerts_viva_unique" ON "budget_deviation_alerts" USING btree ("company_id","project_id") WHERE "budget_deviation_alerts"."status" IN ('abierta', 'reconocida');--> statement-breakpoint
CREATE INDEX "budget_deviation_alerts_company_status_idx" ON "budget_deviation_alerts" USING btree ("company_id","status");--> statement-breakpoint
CREATE UNIQUE INDEX "budget_modification_lines_posicion_unique" ON "budget_modification_lines" USING btree ("modification_id","position");--> statement-breakpoint
CREATE INDEX "budget_modification_lines_company_idx" ON "budget_modification_lines" USING btree ("company_id","modification_id");--> statement-breakpoint
CREATE INDEX "budget_modifications_company_project_idx" ON "budget_modifications" USING btree ("company_id","project_id","status");--> statement-breakpoint
CREATE UNIQUE INDEX "budget_thresholds_obra_unique" ON "budget_thresholds" USING btree ("company_id","project_id");