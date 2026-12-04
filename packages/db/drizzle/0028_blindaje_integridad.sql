-- Fase 2 · Blindaje de integridad (generada con drizzle-kit desde schema.ts).
--
-- · created_by / updated_by en las tablas económicas: se rellenan solas desde
--   el usuario de la petición (packages/db/src/actor.ts).
-- · budgets.project_id y payment_milestones.invoice_id pasan de CASCADE a
--   RESTRICT: un borrado físico ya no arrastra presupuestos ni vencimientos.
-- · Índices sobre las FK y filtros más consultados (Postgres no indexa las FK
--   por sí solo) + único parcial "un presupuesto activo por obra".
-- · CHECK: total = base + IVA, porcentajes en [0, 100], y vencimiento pagado
--   ⇔ con fecha de pago.
--
-- OJO al fusionar ramas: feat/servidor-mcp (0027_audit_log_partition) y
-- feat/mantenimiento-integral (0027_mantenimiento_integral) también tienen
-- una 0027. Hay que renumerar y regenerar snapshots al integrarlas.
ALTER TABLE "budgets" DROP CONSTRAINT "budgets_project_id_projects_id_fk";
--> statement-breakpoint
ALTER TABLE "payment_milestones" DROP CONSTRAINT "payment_milestones_invoice_id_invoices_id_fk";
--> statement-breakpoint
ALTER TABLE "budget_items" ADD COLUMN "created_by" uuid;--> statement-breakpoint
ALTER TABLE "budget_items" ADD COLUMN "updated_by" uuid;--> statement-breakpoint
ALTER TABLE "budgets" ADD COLUMN "created_by" uuid;--> statement-breakpoint
ALTER TABLE "budgets" ADD COLUMN "updated_by" uuid;--> statement-breakpoint
ALTER TABLE "certification_lines" ADD COLUMN "created_by" uuid;--> statement-breakpoint
ALTER TABLE "certification_lines" ADD COLUMN "updated_by" uuid;--> statement-breakpoint
ALTER TABLE "certifications" ADD COLUMN "created_by" uuid;--> statement-breakpoint
ALTER TABLE "certifications" ADD COLUMN "updated_by" uuid;--> statement-breakpoint
ALTER TABLE "change_orders" ADD COLUMN "created_by" uuid;--> statement-breakpoint
ALTER TABLE "change_orders" ADD COLUMN "updated_by" uuid;--> statement-breakpoint
ALTER TABLE "compliance_waivers" ADD COLUMN "created_by" uuid;--> statement-breakpoint
ALTER TABLE "compliance_waivers" ADD COLUMN "updated_by" uuid;--> statement-breakpoint
ALTER TABLE "contacts" ADD COLUMN "created_by" uuid;--> statement-breakpoint
ALTER TABLE "contacts" ADD COLUMN "updated_by" uuid;--> statement-breakpoint
ALTER TABLE "delivery_notes" ADD COLUMN "created_by" uuid;--> statement-breakpoint
ALTER TABLE "delivery_notes" ADD COLUMN "updated_by" uuid;--> statement-breakpoint
ALTER TABLE "invoices" ADD COLUMN "created_by" uuid;--> statement-breakpoint
ALTER TABLE "invoices" ADD COLUMN "updated_by" uuid;--> statement-breakpoint
ALTER TABLE "payment_milestones" ADD COLUMN "created_by" uuid;--> statement-breakpoint
ALTER TABLE "payment_milestones" ADD COLUMN "updated_by" uuid;--> statement-breakpoint
ALTER TABLE "project_phases" ADD COLUMN "created_by" uuid;--> statement-breakpoint
ALTER TABLE "project_phases" ADD COLUMN "updated_by" uuid;--> statement-breakpoint
ALTER TABLE "projects" ADD COLUMN "created_by" uuid;--> statement-breakpoint
ALTER TABLE "projects" ADD COLUMN "updated_by" uuid;--> statement-breakpoint
ALTER TABLE "purchase_orders" ADD COLUMN "created_by" uuid;--> statement-breakpoint
ALTER TABLE "purchase_orders" ADD COLUMN "updated_by" uuid;--> statement-breakpoint
ALTER TABLE "budget_items" ADD CONSTRAINT "budget_items_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "budget_items" ADD CONSTRAINT "budget_items_updated_by_users_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "budgets" ADD CONSTRAINT "budgets_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "budgets" ADD CONSTRAINT "budgets_updated_by_users_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "budgets" ADD CONSTRAINT "budgets_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "certification_lines" ADD CONSTRAINT "certification_lines_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "certification_lines" ADD CONSTRAINT "certification_lines_updated_by_users_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "certifications" ADD CONSTRAINT "certifications_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "certifications" ADD CONSTRAINT "certifications_updated_by_users_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "change_orders" ADD CONSTRAINT "change_orders_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "change_orders" ADD CONSTRAINT "change_orders_updated_by_users_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "compliance_waivers" ADD CONSTRAINT "compliance_waivers_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "compliance_waivers" ADD CONSTRAINT "compliance_waivers_updated_by_users_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contacts" ADD CONSTRAINT "contacts_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contacts" ADD CONSTRAINT "contacts_updated_by_users_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "delivery_notes" ADD CONSTRAINT "delivery_notes_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "delivery_notes" ADD CONSTRAINT "delivery_notes_updated_by_users_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "invoices" ADD CONSTRAINT "invoices_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "invoices" ADD CONSTRAINT "invoices_updated_by_users_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payment_milestones" ADD CONSTRAINT "payment_milestones_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payment_milestones" ADD CONSTRAINT "payment_milestones_updated_by_users_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payment_milestones" ADD CONSTRAINT "payment_milestones_invoice_id_invoices_id_fk" FOREIGN KEY ("invoice_id") REFERENCES "public"."invoices"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_phases" ADD CONSTRAINT "project_phases_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_phases" ADD CONSTRAINT "project_phases_updated_by_users_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "projects" ADD CONSTRAINT "projects_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "projects" ADD CONSTRAINT "projects_updated_by_users_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "purchase_orders" ADD CONSTRAINT "purchase_orders_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "purchase_orders" ADD CONSTRAINT "purchase_orders_updated_by_users_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "budget_items_phase_idx" ON "budget_items" USING btree ("phase_id");--> statement-breakpoint
CREATE UNIQUE INDEX "budgets_one_active_per_project" ON "budgets" USING btree ("project_id") WHERE status = 'activo' AND deleted_at IS NULL;--> statement-breakpoint
CREATE INDEX "budgets_project_idx" ON "budgets" USING btree ("project_id") WHERE deleted_at IS NULL;--> statement-breakpoint
CREATE INDEX "certification_lines_budget_item_idx" ON "certification_lines" USING btree ("budget_item_id");--> statement-breakpoint
CREATE INDEX "certifications_invoice_idx" ON "certifications" USING btree ("invoice_id");--> statement-breakpoint
CREATE INDEX "change_orders_project_estado_idx" ON "change_orders" USING btree ("project_id","estado") WHERE deleted_at IS NULL;--> statement-breakpoint
CREATE INDEX "compliance_waivers_contact_idx" ON "compliance_waivers" USING btree ("contact_id");--> statement-breakpoint
CREATE INDEX "contact_compliance_docs_contact_idx" ON "contact_compliance_docs" USING btree ("contact_id","doc_type") WHERE deleted_at IS NULL;--> statement-breakpoint
CREATE INDEX "contacts_company_kind_idx" ON "contacts" USING btree ("company_id","kind") WHERE deleted_at IS NULL;--> statement-breakpoint
CREATE INDEX "delivery_notes_contact_date_idx" ON "delivery_notes" USING btree ("contact_id","note_date") WHERE deleted_at IS NULL;--> statement-breakpoint
CREATE INDEX "delivery_notes_invoice_idx" ON "delivery_notes" USING btree ("invoice_id") WHERE deleted_at IS NULL;--> statement-breakpoint
CREATE INDEX "delivery_notes_order_idx" ON "delivery_notes" USING btree ("order_id") WHERE deleted_at IS NULL;--> statement-breakpoint
CREATE INDEX "delivery_notes_project_phase_idx" ON "delivery_notes" USING btree ("project_id","phase_id") WHERE deleted_at IS NULL;--> statement-breakpoint
CREATE INDEX "documents_company_status_idx" ON "documents" USING btree ("company_id","status","created_at") WHERE deleted_at IS NULL;--> statement-breakpoint
CREATE INDEX "documents_project_idx" ON "documents" USING btree ("project_id") WHERE deleted_at IS NULL;--> statement-breakpoint
CREATE INDEX "invoice_lines_invoice_idx" ON "invoice_lines" USING btree ("invoice_id");--> statement-breakpoint
CREATE INDEX "invoice_lines_project_phase_idx" ON "invoice_lines" USING btree ("project_id","phase_id");--> statement-breakpoint
CREATE INDEX "invoices_company_kind_status_date_idx" ON "invoices" USING btree ("company_id","kind","status","issue_date") WHERE deleted_at IS NULL;--> statement-breakpoint
CREATE INDEX "invoices_contact_idx" ON "invoices" USING btree ("contact_id") WHERE deleted_at IS NULL;--> statement-breakpoint
CREATE INDEX "partes_maquinaria_project_phase_date_idx" ON "partes_maquinaria" USING btree ("project_id","phase_id","work_date") WHERE deleted_at IS NULL;--> statement-breakpoint
CREATE INDEX "partes_personal_project_phase_date_idx" ON "partes_personal" USING btree ("project_id","phase_id","work_date") WHERE deleted_at IS NULL;--> statement-breakpoint
CREATE INDEX "payment_milestones_invoice_idx" ON "payment_milestones" USING btree ("invoice_id");--> statement-breakpoint
CREATE INDEX "payment_milestones_company_status_due_idx" ON "payment_milestones" USING btree ("company_id","status","due_date");--> statement-breakpoint
CREATE INDEX "projects_company_status_idx" ON "projects" USING btree ("company_id","status") WHERE deleted_at IS NULL;--> statement-breakpoint
CREATE INDEX "purchase_orders_project_phase_status_idx" ON "purchase_orders" USING btree ("project_id","phase_id","status") WHERE deleted_at IS NULL;--> statement-breakpoint
CREATE INDEX "purchase_orders_contact_date_idx" ON "purchase_orders" USING btree ("contact_id","order_date") WHERE deleted_at IS NULL;--> statement-breakpoint
CREATE INDEX "refresh_tokens_user_idx" ON "refresh_tokens" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "user_project_access_project_idx" ON "user_project_access" USING btree ("project_id");--> statement-breakpoint
ALTER TABLE "certification_lines" ADD CONSTRAINT "certification_lines_pct_range" CHECK ("certification_lines"."cumulative_pct" BETWEEN 0 AND 100);--> statement-breakpoint
ALTER TABLE "certifications" ADD CONSTRAINT "certifications_pct_range" CHECK ("certifications"."cumulative_pct" BETWEEN 0 AND 100 AND "certifications"."retention_pct" BETWEEN 0 AND 100);--> statement-breakpoint
ALTER TABLE "invoice_lines" ADD CONSTRAINT "invoice_lines_vat_pct_range" CHECK ("invoice_lines"."vat_pct" BETWEEN 0 AND 100);--> statement-breakpoint
ALTER TABLE "invoices" ADD CONSTRAINT "invoices_total_cuadra" CHECK ("invoices"."total_amount" = "invoices"."base_amount" + "invoices"."vat_amount");--> statement-breakpoint
ALTER TABLE "invoices" ADD CONSTRAINT "invoices_retention_pct_range" CHECK ("invoices"."retention_pct" BETWEEN 0 AND 100);--> statement-breakpoint
ALTER TABLE "payment_milestones" ADD CONSTRAINT "payment_milestones_paid_at_coherente" CHECK (("payment_milestones"."status" = 'pagado') = ("payment_milestones"."paid_at" IS NOT NULL));--> statement-breakpoint
ALTER TABLE "projects" ADD CONSTRAINT "projects_retention_pct_range" CHECK ("projects"."retention_pct" BETWEEN 0 AND 100);