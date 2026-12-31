import { sql } from 'drizzle-orm';
import type { DbOrTx } from '@erp/db';
import {
  ahorroContratacion,
  disciplinaOfertas,
  type Ahorro,
  type DisciplinaLote,
  type LoteCompra,
  type TipoExcepcionCompra,
} from '@erp/shared';

/** Un lote adjudicado: un comparativo o una petición de ofertas. */
export interface Lote {
  lote: LoteCompra;
  id: string;
  projectId: string;
  codigoObra: string;
  titulo: string;
  fecha: string;
  /** Quien lanzó la petición; los comparativos no lo guardan. */
  compradorId: string | null;
  adjudicatarios: string[];
  ahorro: Ahorro;
  disciplina: DisciplinaLote;
  excepciones: TipoExcepcionCompra[];
}

type FilaOferta = {
  id: string;
  project_id: string;
  codigo: string;
  titulo: string;
  fecha: string;
  comprador: string | null;
  linea: string;
  contact_id: string | null;
  adjudicada: boolean | null;
  importe: string | null;
  presupuesto: string | null;
  lineas: number;
};

/**
 * Lotes adjudicados entre dos fechas (o uno concreto), con su ahorro y su
 * disciplina de ofertas. En un comparativo cada oferta es un total; en una
 * petición se puede adjudicar por líneas, así que «lo más barato» es la suma
 * del mejor precio de cada línea.
 */
export async function cargarLotes(
  ex: DbOrTx,
  companyId: string,
  f: { desde: string; hasta: string } | { lote: LoteCompra; id: string },
): Promise<Lote[]> {
  const enFechas = (col: ReturnType<typeof sql>) =>
    'desde' in f ? sql`AND ${col} BETWEEN ${f.desde} AND ${f.hasta}` : sql``;
  const soloComparativo =
    'lote' in f
      ? f.lote === 'comparativo'
        ? sql`AND c.id = ${f.id}`
        : null
      : sql``;
  const soloPeticion =
    'lote' in f
      ? f.lote === 'peticion'
        ? sql`AND r.id = ${f.id}`
        : null
      : sql``;
  const crudos: Crudo[] = [];

  if (soloComparativo) {
    const { rows } = await ex.execute<FilaOferta>(sql`
      WITH c AS (
        SELECT c.id, c.project_id, c.title, (c.awarded_at AT TIME ZONE 'Europe/Madrid')::date AS fecha
        FROM comparativos c
        WHERE c.company_id = ${companyId} AND c.status = 'adjudicado' AND c.deleted_at IS NULL
          AND c.awarded_at IS NOT NULL ${soloComparativo})
      SELECT c.id, c.project_id, p.code AS codigo, c.title AS titulo, c.fecha::text AS fecha,
        NULL::uuid AS comprador, o.id::text AS linea, o.contact_id, o.is_awarded AS adjudicada,
        round(sum(l.total_amount) * 100)::bigint::text AS importe,
        -- El presupuesto, sobre la medición ofertada: el ahorro es de precio.
        round(sum(bi.unit_price * l.quantity) * 100)::bigint::text AS presupuesto,
        count(*)::int AS lineas
      FROM c
      JOIN projects p ON p.id = c.project_id
      JOIN comparativo_ofertas o ON o.comparativo_id = c.id
      JOIN comparativo_oferta_lineas l ON l.oferta_id = o.id
      JOIN budget_items bi ON bi.id = l.budget_item_id
      WHERE true ${enFechas(sql`c.fecha`)}
      GROUP BY c.id, c.project_id, p.code, c.title, c.fecha, o.id, o.contact_id, o.is_awarded
      ORDER BY c.fecha, c.id`);
    for (const [id, filas] of agrupar(rows)) {
      const ganadora = filas.find((x) => x.adjudicada);
      if (!ganadora) continue;
      crudos.push({
        tipo: 'comparativo',
        id,
        f: filas[0]!,
        adjudicatarios: [ganadora.contact_id!],
        adjudicado: BigInt(ganadora.importe!),
        presupuesto: BigInt(ganadora.presupuesto!),
        // Solo compiten las ofertas del mismo alcance que la adjudicada.
        ofertas: filas
          .filter((x) => x.lineas === ganadora.lineas)
          .map((x) => ({
            contactId: x.contact_id!,
            importeCents: BigInt(x.importe!),
          })),
      });
    }
  }

  if (soloPeticion) {
    const { rows } = await ex.execute<FilaOferta>(sql`
      WITH r AS (
        SELECT r.id, r.project_id, r.number || ' · ' || r.title AS titulo, r.created_by,
          (SELECT min(po.order_date) FROM purchase_orders po
            WHERE po.rfq_id = r.id AND po.deleted_at IS NULL) AS fecha
        FROM purchase_rfqs r
        WHERE r.company_id = ${companyId} AND r.status = 'adjudicada' ${soloPeticion})
      SELECT r.id, r.project_id, p.code AS codigo, r.titulo, r.fecha::text AS fecha,
        r.created_by AS comprador, l.id::text AS linea, q.contact_id, q.awarded AS adjudicada,
        round(q.unit_price * l.quantity * 100)::bigint::text AS importe,
        round(rl.estimated_unit_price * l.quantity * 100)::bigint::text AS presupuesto,
        1 AS lineas
      FROM r
      JOIN projects p ON p.id = r.project_id
      JOIN purchase_rfq_lines l ON l.rfq_id = r.id
      LEFT JOIN purchase_requisition_lines rl ON rl.id = l.requisition_line_id
      LEFT JOIN purchase_rfq_quotes q ON q.rfq_line_id = l.id
      WHERE r.fecha IS NOT NULL ${enFechas(sql`r.fecha`)}
      ORDER BY r.fecha, r.id, l.id`);
    for (const [id, filas] of agrupar(rows)) {
      const porLinea = new Map<string, FilaOferta[]>();
      for (const x of filas)
        porLinea.set(x.linea, [...(porLinea.get(x.linea) ?? []), x]);
      let adjudicado = 0n;
      let masBarato: bigint | null = 0n;
      let presupuesto: bigint | null = 0n;
      const porProveedor = new Map<string, bigint>();
      const adjudicatarios = new Set<string>();
      for (const linea of porLinea.values()) {
        const precios = linea.filter((x) => x.importe !== null);
        const ganadora = precios.find((x) => x.adjudicada);
        // Una línea sin adjudicar no entra en el lote: ni presupuesto ni mínimo.
        if (!ganadora) continue;
        adjudicado += BigInt(ganadora.importe!);
        adjudicatarios.add(ganadora.contact_id!);
        masBarato =
          masBarato === null || precios.length === 0
            ? null
            : masBarato +
              precios
                .map((x) => BigInt(x.importe!))
                .reduce((a, b) => (b < a ? b : a));
        const p = linea[0]!.presupuesto;
        presupuesto =
          presupuesto === null || p === null ? null : presupuesto + BigInt(p);
        for (const x of precios)
          porProveedor.set(
            x.contact_id!,
            (porProveedor.get(x.contact_id!) ?? 0n) + BigInt(x.importe!),
          );
      }
      if (!adjudicatarios.size) continue;
      crudos.push({
        tipo: 'peticion',
        id,
        f: filas[0]!,
        adjudicatarios: [...adjudicatarios].sort(),
        adjudicado,
        presupuesto,
        masBarato: masBarato ?? undefined,
        ofertas: [...porProveedor].map(([contactId, importeCents]) => ({
          contactId,
          importeCents,
        })),
      });
    }
  }

  if (!crudos.length) return [];
  const { rows: aprobadas } = await ex.execute<{
    lot_kind: LoteCompra;
    lot_id: string;
    kind: TipoExcepcionCompra;
  }>(sql`
    SELECT lot_kind, lot_id, kind FROM procurement_exceptions
    WHERE company_id = ${companyId} AND status = 'aprobada'`);
  return crudos.map((c) => {
    const excepciones = aprobadas
      .filter((e) => e.lot_kind === c.tipo && e.lot_id === c.id)
      .map((e) => e.kind);
    return {
      lote: c.tipo,
      id: c.id,
      projectId: c.f.project_id,
      codigoObra: c.f.codigo,
      titulo: c.f.titulo,
      fecha: c.f.fecha,
      compradorId: c.f.comprador,
      adjudicatarios: c.adjudicatarios,
      ahorro: ahorroContratacion(c.presupuesto, c.adjudicado),
      disciplina: disciplinaOfertas({
        ofertas: c.ofertas,
        adjudicadoCents: c.adjudicado,
        masBaratoCents: c.masBarato,
        excepciones,
      }),
      excepciones,
    };
  });
}

interface Crudo {
  tipo: LoteCompra;
  id: string;
  f: FilaOferta;
  adjudicatarios: string[];
  adjudicado: bigint;
  presupuesto: bigint | null;
  masBarato?: bigint;
  ofertas: { contactId: string; importeCents: bigint }[];
}

function agrupar(filas: FilaOferta[]) {
  const m = new Map<string, FilaOferta[]>();
  for (const f of filas) m.set(f.id, [...(m.get(f.id) ?? []), f]);
  return m;
}
