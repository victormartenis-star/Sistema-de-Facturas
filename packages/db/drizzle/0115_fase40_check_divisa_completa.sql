-- Opción 3 · Fase 40 (Bloque A): cierra el hueco de NULL del CHECK de divisa
-- de 0114 (un CHECK que evalúa a NULL se da por cumplido). Solo ADD
-- CONSTRAINT: todos los campos de divisa juntos o ninguno.
ALTER TABLE "intercompany_transit_adjustments" ADD CONSTRAINT "intercompany_transit_adjustments_divisa_completa" CHECK (("intercompany_transit_adjustments"."buyer_currency" IS NULL) = ("intercompany_transit_adjustments"."presentation_currency" IS NULL)
        AND ("intercompany_transit_adjustments"."buyer_currency" IS NULL) = ("intercompany_transit_adjustments"."seller_closing_rate" IS NULL)
        AND ("intercompany_transit_adjustments"."buyer_currency" IS NULL) = ("intercompany_transit_adjustments"."buyer_closing_rate" IS NULL)
        AND ("intercompany_transit_adjustments"."buyer_currency" IS NOT NULL OR "intercompany_transit_adjustments"."fx_difference" = 0));