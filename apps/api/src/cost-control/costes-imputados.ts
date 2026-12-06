import {
  and,
  eq,
  gte,
  inArray,
  isNotNull,
  isNull,
  lte,
  sql,
  SQL,
} from 'drizzle-orm';
import {
  goodsReceiptLines,
  invoiceLines,
  invoices,
  journalEntries,
  journalEntryLines,
  ledgerAccounts,
  partesMaquinaria,
  partesPersonal,
  purchaseOrderLines,
  purchaseReceiptMatches,
  stockMovements,
  type DbOrTx,
} from '@erp/db';
import {
  desgloseCostePartes,
  partesPendientesDto,
  toCents,
  type PartesPendientesDto,
} from '@erp/shared';

/** El material inventariado se imputa cuando se consume; la factura aporta la diferencia. */
export function costeDirectoLineaCompra(): SQL<string> {
  return sql<string>`case
    when ${invoices.status} = 'borrador' and exists (
      select 1 from ${purchaseOrderLines}
      where ${purchaseOrderLines.id} = ${invoiceLines.purchaseOrderLineId}
        and ${purchaseOrderLines.companyId} = ${invoices.companyId}
        and ${purchaseOrderLines.kind} = 'material'
        and ${purchaseOrderLines.articleId} is not null
        and ${purchaseOrderLines.requiresReceipt}
    ) then 0
    when ${invoices.status} in ('aprobada', 'pagada') then ${invoiceLines.baseAmount} - coalesce((
      select sum(${purchaseReceiptMatches.receivedCents}) / 100
      from ${purchaseReceiptMatches}
      join ${goodsReceiptLines} on ${goodsReceiptLines.id} = ${purchaseReceiptMatches.receiptLineId}
      where ${purchaseReceiptMatches.invoiceLineId} = ${invoiceLines.id}
        and ${purchaseReceiptMatches.companyId} = ${invoices.companyId}
        and ${goodsReceiptLines.stockMovementId} is not null
    ), 0)
    else ${invoiceLines.baseAmount} end`;
}

/**
 * Costes que la obra recibe de otros módulos y que comparten la economía de
 * obra (`economics`, BAC/AC/EV) y el cuadro de márgenes, para que las cifras
 * por obra no se contradigan:
 *  - Almacén: consumos − devoluciones ± regularizaciones de acopio (kárdex).
 *  - Amortización: saldo deudor 681x imputado a la obra en el mayor (los
 *    contra-asientos de anulación netean solos).
 * Sin partida: ninguno de los dos se imputa a una partida concreta.
 */

export interface RangoFechas {
  desde?: string;
  hasta?: string;
}

/** Clave de agrupación: la obra o la obra y el mes (`AAAA-MM`). */
export type ClaveCoste = string;

export function claveObraMes(projectId: string, mes: string): ClaveCoste {
  return `${projectId}|${mes}`;
}

/**
 * Excluye la regularización, el cierre y la apertura del ejercicio (y sus
 * contra-asientos): saldan los grupos 6 y 7 por obra al 31-12, pero el coste
 * de la obra no desaparece por cerrar el ejercicio.
 */
function sinAsientosDeCierre(): SQL {
  return sql`${journalEntries.source} NOT IN ('regularizacion_ejercicio', 'cierre_ejercicio', 'apertura_ejercicio')
    AND (${journalEntries.reversesId} IS NULL OR ${journalEntries.reversesId} NOT IN (select je.id from journal_entries je where je.source IN ('regularizacion_ejercicio', 'cierre_ejercicio', 'apertura_ejercicio')))`;
}

function rango(col: Parameters<typeof gte>[0], r: RangoFechas): SQL[] {
  const out: SQL[] = [];
  if (r.desde) out.push(gte(col, r.desde));
  if (r.hasta) out.push(lte(col, r.hasta));
  return out;
}

/**
 * Consumo neto de almacén por obra (o por obra y mes con `porMes`), en
 * céntimos. Positivo = coste.
 */
export async function costeAlmacen(
  ex: DbOrTx,
  ids: string[],
  opciones: { rango?: RangoFechas; porMes?: boolean } = {},
): Promise<Map<ClaveCoste, bigint>> {
  const out = new Map<ClaveCoste, bigint>();
  if (ids.length === 0) return out;
  const mes = sql<string>`to_char(${stockMovements.movementDate}, 'YYYY-MM')`;
  const filas = await ex
    .select({
      projectId: stockMovements.projectId,
      mes: opciones.porMes ? mes : sql<string>`''`,
      total: sql<string>`coalesce(-sum(${stockMovements.totalValue}), 0)`,
    })
    .from(stockMovements)
    .where(
      and(
        inArray(stockMovements.projectId, ids),
        inArray(stockMovements.type, [
          'salida_obra',
          'devolucion',
          'regularizacion',
        ]),
        ...rango(stockMovements.movementDate, opciones.rango ?? {}),
      ),
    )
    .groupBy(stockMovements.projectId, ...(opciones.porMes ? [mes] : []));
  for (const f of filas) {
    if (!f.projectId) continue;
    const clave = opciones.porMes
      ? claveObraMes(f.projectId, f.mes)
      : f.projectId;
    out.set(clave, toCents(f.total));
  }
  return out;
}

/**
 * Amortización (681x) imputada por obra (o por obra y mes con `porMes`), en
 * céntimos: saldo deudor de las líneas del mayor con esa obra.
 */
export async function costeAmortizacion(
  ex: DbOrTx,
  ids: string[],
  opciones: { rango?: RangoFechas; porMes?: boolean } = {},
): Promise<Map<ClaveCoste, bigint>> {
  const out = new Map<ClaveCoste, bigint>();
  if (ids.length === 0) return out;
  const mes = sql<string>`to_char(${journalEntries.entryDate}, 'YYYY-MM')`;
  const filas = await ex
    .select({
      projectId: journalEntryLines.projectId,
      mes: opciones.porMes ? mes : sql<string>`''`,
      total: sql<string>`coalesce(sum(${journalEntryLines.debit} - ${journalEntryLines.credit}), 0)`,
    })
    .from(journalEntryLines)
    .innerJoin(
      ledgerAccounts,
      eq(ledgerAccounts.id, journalEntryLines.accountId),
    )
    .innerJoin(journalEntries, eq(journalEntries.id, journalEntryLines.entryId))
    .where(
      and(
        inArray(journalEntryLines.projectId, ids),
        sql`${ledgerAccounts.code} LIKE '681%'`,
        sinAsientosDeCierre(),
        ...rango(journalEntries.entryDate, opciones.rango ?? {}),
      ),
    )
    .groupBy(journalEntryLines.projectId, ...(opciones.porMes ? [mes] : []));
  for (const f of filas) {
    if (!f.projectId) continue;
    const clave = opciones.porMes
      ? claveObraMes(f.projectId, f.mes)
      : f.projectId;
    out.set(clave, toCents(f.total));
  }
  return out;
}

/**
 * Coste de avales por obra, en céntimos: saldo deudor de las cuentas de gasto
 * (grupo 6: comisiones 6260 y ejecuciones 6780) de los asientos de origen
 * `aval` imputados a la obra, contra-asientos de anulación incluidos. El
 * ingreso de un aval recibido ejecutado (7780) no es coste y no entra.
 */
export async function costeAvales(
  ex: DbOrTx,
  ids: string[],
  opciones: { rango?: RangoFechas; porMes?: boolean } = {},
): Promise<Map<ClaveCoste, bigint>> {
  const out = new Map<ClaveCoste, bigint>();
  if (ids.length === 0) return out;
  const mes = sql<string>`to_char(${journalEntries.entryDate}, 'YYYY-MM')`;
  const filas = await ex
    .select({
      projectId: journalEntryLines.projectId,
      mes: opciones.porMes ? mes : sql<string>`''`,
      total: sql<string>`coalesce(sum(${journalEntryLines.debit} - ${journalEntryLines.credit}), 0)`,
    })
    .from(journalEntryLines)
    .innerJoin(
      ledgerAccounts,
      eq(ledgerAccounts.id, journalEntryLines.accountId),
    )
    .innerJoin(journalEntries, eq(journalEntries.id, journalEntryLines.entryId))
    .where(
      and(
        inArray(journalEntryLines.projectId, ids),
        sql`${ledgerAccounts.code} LIKE '6%'`,
        sql`(${journalEntries.source} = 'aval' OR ${journalEntries.reversesId} IN (select je.id from journal_entries je where je.source = 'aval'))`,
        ...rango(journalEntries.entryDate, opciones.rango ?? {}),
      ),
    )
    .groupBy(journalEntryLines.projectId, ...(opciones.porMes ? [mes] : []));
  for (const f of filas) {
    if (!f.projectId) continue;
    out.set(
      opciones.porMes ? claveObraMes(f.projectId, f.mes) : f.projectId,
      toCents(f.total),
    );
  }
  return out;
}

/**
 * Criterio contable-operativo de la Fase 22: un parte (personal o
 * maquinaria) solo es coste imputado de la obra cuando está aprobado. Lo
 * pendiente se informa aparte y nunca se suma al coste real, así que
 * aprobarlo mueve el importe de «pendiente» a «imputado» sin duplicarlo.
 */
export const parteAprobado = (
  t: typeof partesPersonal | typeof partesMaquinaria,
) => isNotNull(t.approvedAt);

/**
 * Fase 27: el parte de personal de una subcontrata con contrato en la obra
 * no es coste de la obra (lo absorbe la certificación): sin duplicar.
 */
export const costeDeObra = () => eq(partesPersonal.imputacionCoste, 'obra');

/** Parte de personal que suma al coste real (AC): aprobado y de obra. */
export const partePersonalImputable = () =>
  and(parteAprobado(partesPersonal), costeDeObra());

/** Coste y número de partes pendientes de aprobar por obra (céntimos). */
export async function partesPendientesPorObra(
  db: DbOrTx,
  ids: string[],
): Promise<Map<string, PartesPendientesDto>> {
  const out = new Map<string, PartesPendientesDto>();
  if (ids.length === 0) return out;
  // Aprobado y pendiente por obra; la separación la hace la regla pura.
  const consulta = (
    t: typeof partesPersonal | typeof partesMaquinaria,
    extra?: SQL,
  ) =>
    db
      .select({
        projectId: t.projectId,
        aprobado: sql<boolean>`${t.approvedAt} is not null`,
        total: sql<string>`coalesce(sum(${t.totalCost}), 0)`,
        n: sql<string>`count(*)`,
      })
      .from(t)
      .where(and(inArray(t.projectId, ids), isNull(t.deletedAt), extra))
      .groupBy(t.projectId, sql`${t.approvedAt} is not null`);
  const [personal, maquinaria] = await Promise.all([
    consulta(partesPersonal, costeDeObra()),
    consulta(partesMaquinaria),
  ]);
  const pendientes = (filas: typeof personal, id: string) => {
    const deObra = filas.filter((f) => f.projectId === id);
    return {
      importe: desgloseCostePartes(deObra).pendiente,
      n: deObra.filter((f) => !f.aprobado).reduce((a, f) => a + Number(f.n), 0),
    };
  };
  for (const id of ids) {
    const p = pendientes(personal, id);
    const m = pendientes(maquinaria, id);
    out.set(
      id,
      partesPendientesDto({
        personal: p.importe,
        maquinaria: m.importe,
        numPersonal: p.n,
        numMaquinaria: m.n,
      }),
    );
  }
  return out;
}
