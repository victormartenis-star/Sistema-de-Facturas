ALTER TABLE "idempotency_keys" ADD COLUMN "request_context_hash" char(64);--> statement-breakpoint
CREATE INDEX "audit_log_company_type_seq_idx" ON "audit_log" USING btree ("company_id","entity_type","sequence_number");--> statement-breakpoint
CREATE INDEX "bank_transactions_company_date_id_idx" ON "bank_transactions" USING btree ("company_id","transaction_date","id");--> statement-breakpoint
CREATE INDEX "bank_transactions_company_account_date_id_idx" ON "bank_transactions" USING btree ("company_id","bank_account_id","transaction_date","id");--> statement-breakpoint
CREATE INDEX "payment_milestones_company_direction_due_idx" ON "payment_milestones" USING btree ("company_id","direction","due_date");--> statement-breakpoint
CREATE INDEX "projects_company_created_id_idx" ON "projects" USING btree ("company_id","created_at","id") WHERE deleted_at IS NULL;