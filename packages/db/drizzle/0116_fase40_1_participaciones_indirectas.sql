-- Opción 3 · Fase 40.1 (Bloque A): participaciones indirectas. Titular
-- directo de cada miembro del grupo (null = dominante), con FK, índice y
-- CHECK contra la autoparticipación. Aditiva: 0 DROP, sin backfill.
ALTER TABLE "corporate_group_members" ADD COLUMN "parent_company_id" uuid;--> statement-breakpoint
ALTER TABLE "corporate_group_members" ADD CONSTRAINT "corporate_group_members_parent_company_id_companies_id_fk" FOREIGN KEY ("parent_company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "corporate_group_members_parent_idx" ON "corporate_group_members" USING btree ("group_id","parent_company_id");--> statement-breakpoint
ALTER TABLE "corporate_group_members" ADD CONSTRAINT "corporate_group_members_titular" CHECK ("corporate_group_members"."parent_company_id" IS NULL OR "corporate_group_members"."parent_company_id" <> "corporate_group_members"."member_company_id");