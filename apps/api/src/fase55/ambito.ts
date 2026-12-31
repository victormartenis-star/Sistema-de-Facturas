import { ForbiddenException, NotFoundException } from '@nestjs/common';
import { and, eq, inArray, isNull, sql } from 'drizzle-orm';
import { companies, contacts, costCenters, invoices, type Tx } from '@erp/db';
import { exigirObraAccesible } from '../common/acceso-obra';
import { centroNoEncontrado } from '../control-analitico/centros-coste.service';
import type { DbService } from '../db/db.service';

interface Filtros {
  obra?: string;
  centro?: string;
  terceroId?: string;
}
export interface Ambito55 extends Filtros {
  companyId: string;
  moneda: string;
  obraCentro?: string;
  restringido: boolean;
}

export const terceroNoEncontrado = () =>
  new NotFoundException({
    code: 'CONTACT_NOT_FOUND',
    message: 'Tercero no encontrado',
  });

export async function ambito55(
  dbs: DbService,
  tx: Tx,
  q: Filtros = {},
): Promise<Ambito55> {
  const companyId = dbs.getCompanyId();
  const obras = await dbs.getObrasAccesibles(tx);
  if (obras !== null && !q.obra && !q.centro)
    throw new ForbiddenException({
      code: 'PERMISSION_DENIED',
      message: 'Se necesita acceso a la empresa o indicar una obra autorizada',
    });
  const [empresa] = await tx
    .select({ moneda: companies.functionalCurrency })
    .from(companies)
    .where(eq(companies.id, companyId));
  if (!empresa)
    throw new ForbiddenException({
      code: 'PERMISSION_DENIED',
      message: 'Empresa no accesible',
    });
  let obraCentro: string | undefined;
  if (q.centro) {
    const [centro] = await tx
      .select({ obra: costCenters.projectId })
      .from(costCenters)
      .where(
        and(
          eq(costCenters.companyId, companyId),
          eq(costCenters.id, q.centro),
          obras === null ? undefined : inArray(costCenters.projectId, obras),
        ),
      );
    if (!centro) throw centroNoEncontrado();
    obraCentro = centro.obra ?? undefined;
  }
  const obra = q.obra ?? obraCentro;
  if (obra) await exigirObraAccesible(dbs, obra, { tx });
  // Un usuario de obra solo puede conocer terceros de sus propios documentos.
  if (q.terceroId && obras === null) {
    const [tercero] = await tx
      .select({ id: contacts.id })
      .from(contacts)
      .where(
        and(
          eq(contacts.companyId, companyId),
          eq(contacts.id, q.terceroId),
          isNull(contacts.deletedAt),
        ),
      );
    if (!tercero) throw terceroNoEncontrado();
  }
  return {
    companyId,
    moneda: empresa.moneda,
    obra: q.obra,
    centro: q.centro,
    obraCentro,
    terceroId: q.terceroId,
    restringido: obras !== null,
  };
}

// La línea hereda compañía de i. El reparto multícentro sustituye, nunca
// duplica, el importe de la línea original.
export function fraccionesFactura(a: Ambito55) {
  const visible = a.obra
    ? sql`(il.project_id=${a.obra} or cc.project_id=${a.obra})`
    : sql`(cc.id=${a.centro} ${a.obraCentro ? sql`or il.project_id=${a.obraCentro}` : sql``})`;
  return sql`select
      (coalesce(s.amount,il.base_amount)*100)::bigint::text as base,
      (il.vat_pct*100)::bigint::text as iva, (${visible}) is true as visible,
      il.sort_order as orden, il.id as linea, s.sort_order as parte
    from invoice_lines il
    left join invoice_line_cost_center_splits s on s.company_id=i.company_id and s.invoice_line_id=il.id
    left join cost_centers cc on cc.company_id=i.company_id and cc.id=coalesce(s.cost_center_id,il.cost_center_id)
    where il.invoice_id=i.id`;
}

// Nombres de las filas ya autorizadas por la consulta de cartera.
export async function nombrarTerceros<T extends { terceroId: string }>(
  tx: Tx,
  companyId: string,
  filas: readonly T[],
) {
  const ids = [...new Set(filas.map((f) => f.terceroId))];
  const rows = ids.length
    ? await tx
        .select({ id: contacts.id, nombre: contacts.legalName })
        .from(contacts)
        .where(
          and(eq(contacts.companyId, companyId), inArray(contacts.id, ids)),
        )
    : [];
  const nombres = new Map(rows.map((r) => [r.id, r.nombre]));
  return filas.map((f) => ({
    ...f,
    terceroNombre: nombres.get(f.terceroId) ?? '',
  }));
}
export async function identificar<
  T extends { facturaId: string; terceroId: string },
>(tx: Tx, companyId: string, filas: readonly T[]) {
  const ids = [...new Set(filas.map((f) => f.facturaId))];
  const rows = ids.length
    ? await tx
        .select({ id: invoices.id, numero: invoices.invoiceNumber })
        .from(invoices)
        .where(
          and(eq(invoices.companyId, companyId), inArray(invoices.id, ids)),
        )
    : [];
  const numeros = new Map(rows.map((r) => [r.id, r.numero]));
  return (await nombrarTerceros(tx, companyId, filas)).map((f) => ({
    ...f,
    facturaNumero: numeros.get(f.facturaId) ?? '',
  }));
}

type Json55<T> = T extends bigint | Date
  ? string
  : T extends object
    ? { [K in keyof T]: Json55<T[K]> }
    : T;
/** La misma representación exacta llega al HTTP, auditoría e idempotencia. */
export function dto55<T>(dato: T): Json55<T> {
  return JSON.parse(
    JSON.stringify(dato, (_k, v: unknown) =>
      typeof v === 'bigint' ? v.toString() : v,
    ),
  ) as Json55<T>;
}
