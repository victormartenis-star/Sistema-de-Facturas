import { sql, type SQL } from 'drizzle-orm';
import type { Tx } from '@erp/db';

/**
 * `normalizarConcepto` de `@erp/shared` en SQL: minúsculas, sin tildes y un
 * solo espacio. Las dos tablas de letras tienen que coincidir.
 */
const clave = (columna: SQL) =>
  sql`left(trim(regexp_replace(translate(lower(${columna}), 'áéíóúàèìòùäëïöüâêîôûñç', 'aeiouaeiouaeiouaeiounc'), '[ \\t\\n\\r\\f\\v]+', ' ', 'g')), 500)`;

export type LoteAdjudicado =
  { comparativoId: string } | { peticionId: string } | 'todos';

/**
 * Lleva al banco de precios las líneas adjudicadas de un lote (o de todos los
 * de la empresa, para recuperar lo anterior a la Fase 66). Cada línea entra
 * una sola vez: repetirlo no duplica nada. Devuelve cuántas entraron.
 */
export async function registrarAdjudicacionEnBanco(
  tx: Tx,
  companyId: string,
  userId: string,
  lote: LoteAdjudicado,
): Promise<number> {
  const comparativo =
    lote === 'todos'
      ? sql``
      : 'comparativoId' in lote
        ? sql`AND c.id = ${lote.comparativoId}`
        : null;
  const peticion =
    lote === 'todos'
      ? sql``
      : 'peticionId' in lote
        ? sql`AND r.id = ${lote.peticionId}`
        : null;
  let n = 0;
  if (comparativo) {
    const r = await tx.execute(sql`
      INSERT INTO price_bank_items (company_id, created_by, source, source_ref, project_id, contact_id,
        unit, concept, concept_key, price_date, unit_price_cents, quantity_milli)
      SELECT c.company_id, ${userId}, 'comparativo', l.id, c.project_id, o.contact_id,
        left(coalesce(nullif(trim(bi.unit), ''), 'ud'), 10), left(bi.name, 500), ${clave(sql`bi.name`)},
        (c.awarded_at AT TIME ZONE 'Europe/Madrid')::date,
        -- Una medición de menos de una milésima se guarda sin medición.
        round(l.unit_price * 100)::bigint, nullif(round(l.quantity * 1000)::bigint, 0)
      FROM comparativos c
      JOIN comparativo_ofertas o ON o.comparativo_id = c.id AND o.is_awarded
      JOIN comparativo_oferta_lineas l ON l.oferta_id = o.id
      JOIN budget_items bi ON bi.id = l.budget_item_id
      WHERE c.company_id = ${companyId} AND c.status = 'adjudicado' AND c.deleted_at IS NULL
        AND c.awarded_at IS NOT NULL AND l.quantity > 0 ${comparativo}
      ON CONFLICT (company_id, source, source_ref) WHERE source_ref IS NOT NULL DO NOTHING`);
    n += r.rowCount ?? 0;
  }
  if (peticion) {
    const r = await tx.execute(sql`
      INSERT INTO price_bank_items (company_id, created_by, source, source_ref, project_id, contact_id,
        unit, concept, concept_key, price_date, unit_price_cents, quantity_milli)
      SELECT r.company_id, ${userId}, 'peticion', q.id, r.project_id, q.contact_id,
        l.unit, left(l.description, 500), ${clave(sql`l.description`)},
        coalesce(
          (SELECT min(po.order_date) FROM purchase_orders po WHERE po.rfq_id = r.id AND po.deleted_at IS NULL),
          (r.updated_at AT TIME ZONE 'Europe/Madrid')::date),
        round(q.unit_price * 100)::bigint, nullif(round(l.quantity * 1000)::bigint, 0)
      FROM purchase_rfqs r
      JOIN purchase_rfq_lines l ON l.rfq_id = r.id
      JOIN purchase_rfq_quotes q ON q.rfq_line_id = l.id AND q.awarded
      WHERE r.company_id = ${companyId} AND r.status = 'adjudicada' ${peticion}
      ON CONFLICT (company_id, source, source_ref) WHERE source_ref IS NOT NULL DO NOTHING`);
    n += r.rowCount ?? 0;
  }
  return n;
}
