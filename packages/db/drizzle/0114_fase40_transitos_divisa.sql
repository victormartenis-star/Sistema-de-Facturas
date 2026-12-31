-- Opción 3 · Fase 40 (Bloque A): tránsitos intragrupo en divisa.
-- Aditiva: columnas nullables (y fx_difference con default 0) en
-- intercompany_transit_adjustments; el CHECK de valores solo se amplía
-- (admite un ajuste con solo diferencia de cambio) y el nuevo CHECK de
-- divisa exige todos los campos de divisa juntos o ninguno.
ALTER TABLE "intercompany_transit_adjustments" DROP CONSTRAINT "intercompany_transit_adjustments_valores";--> statement-breakpoint
ALTER TABLE "intercompany_transit_adjustments" ADD COLUMN "buyer_currency" char(3);--> statement-breakpoint
ALTER TABLE "intercompany_transit_adjustments" ADD COLUMN "presentation_currency" char(3);--> statement-breakpoint
ALTER TABLE "intercompany_transit_adjustments" ADD COLUMN "seller_closing_rate" numeric(18, 8);--> statement-breakpoint
ALTER TABLE "intercompany_transit_adjustments" ADD COLUMN "buyer_closing_rate" numeric(18, 8);--> statement-breakpoint
ALTER TABLE "intercompany_transit_adjustments" ADD COLUMN "fx_difference" numeric(14, 2) DEFAULT '0' NOT NULL;--> statement-breakpoint
ALTER TABLE "intercompany_transit_adjustments" ADD CONSTRAINT "intercompany_transit_adjustments_divisa" CHECK (("intercompany_transit_adjustments"."buyer_currency" IS NULL AND "intercompany_transit_adjustments"."presentation_currency" IS NULL
          AND "intercompany_transit_adjustments"."seller_closing_rate" IS NULL AND "intercompany_transit_adjustments"."buyer_closing_rate" IS NULL
          AND "intercompany_transit_adjustments"."fx_difference" = 0)
        OR ("intercompany_transit_adjustments"."buyer_currency" ~ '^[A-Z]{3}$' AND "intercompany_transit_adjustments"."buyer_currency" <> "intercompany_transit_adjustments"."currency"
          AND "intercompany_transit_adjustments"."presentation_currency" ~ '^[A-Z]{3}$'
          AND "intercompany_transit_adjustments"."seller_closing_rate" > 0 AND "intercompany_transit_adjustments"."buyer_closing_rate" > 0));--> statement-breakpoint
ALTER TABLE "intercompany_transit_adjustments" ADD CONSTRAINT "intercompany_transit_adjustments_valores" CHECK ("intercompany_transit_adjustments"."status" IN ('aplicado', 'anulado')
        AND ("intercompany_transit_adjustments"."status" = 'anulado') = ("intercompany_transit_adjustments"."cancel_reason" IS NOT NULL)
        AND "intercompany_transit_adjustments"."collection_in_transit" >= 0 AND "intercompany_transit_adjustments"."payment_in_transit" >= 0
        AND ("intercompany_transit_adjustments"."collection_in_transit" > 0 OR "intercompany_transit_adjustments"."payment_in_transit" > 0
          OR "intercompany_transit_adjustments"."fx_difference" <> 0)
        AND "intercompany_transit_adjustments"."period_to" >= "intercompany_transit_adjustments"."period_from"
        AND "intercompany_transit_adjustments"."seller_company_id" <> "intercompany_transit_adjustments"."buyer_company_id"
        AND "intercompany_transit_adjustments"."currency" ~ '^[A-Z]{3}$' AND "intercompany_transit_adjustments"."version" >= 1);