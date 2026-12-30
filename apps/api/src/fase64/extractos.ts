import { and, asc, eq, gte, isNull, lte, ne, sql, type SQL } from 'drizzle-orm';
import {
  actasRecepcion,
  corporateTaxReturns,
  projects,
  type Tx,
} from '@erp/db';
import { antiguedadPorTercero, type TipoSolicitudAuditoria } from '@erp/shared';
import { nombrarTerceros, type Ambito55 } from '../fase55/ambito';
import { leerCartera } from '../fase55/cartera';
import { conflicto } from './comun';

/** Asientos que se compensan entre ejercicios: no cambian el saldo vivo. */
const SIN_CIERRES = sql`coalesce(r.source, je.source) not in
  ('apertura_ejercicio', 'regularizacion_ejercicio', 'cierre_ejercicio')`;

const ES_APERTURA = sql`(coalesce(r.source, je.source) = 'apertura_ejercicio')`;

const filas = async (tx: Tx, q: SQL) =>
  (await tx.execute(q)).rows as Record<string, unknown>[];

/** Saldo deudor (+) de un tercero en unas cuentas, en céntimos. */
export async function saldoTercero(
  tx: Tx,
  companyId: string,
  contactId: string,
  grupo: 'cliente' | 'proveedor',
  corte: string,
) {
  const [f] = await filas(
    tx,
    sql`select (coalesce(sum(l.debit - l.credit), 0) * 100)::bigint::text as saldo
      from journal_entry_lines l
      join journal_entries je on je.id = l.entry_id
      join ledger_accounts la on la.id = l.account_id
      left join journal_entries r on r.id = je.reverses_id
      where l.company_id = ${companyId} and l.contact_id = ${contactId}
        and je.entry_date <= ${corte} and ${SIN_CIERRES}
        and ${grupo === 'cliente' ? sql`la.code like '43%'` : sql`(la.code like '40%' or la.code like '41%')`}`,
  );
  return BigInt(f.saldo as string);
}

/**
 * Saldo del último extracto hasta el corte. Si después hay movimientos, el
 * extracto ya no dice el saldo a esa fecha y no se inventa.
 */
export async function saldoBanco(
  tx: Tx,
  companyId: string,
  cuentaId: string,
  corte: string,
) {
  const [f] = await filas(
    tx,
    sql`select (s.closing_balance * 100)::bigint::text as saldo
      from bank_statements s
      where s.company_id = ${companyId} and s.bank_account_id = ${cuentaId}
        and s.to_date <= ${corte} and s.closing_balance is not null
        and not exists (select 1 from bank_transactions t
          where t.company_id = s.company_id and t.bank_account_id = s.bank_account_id
            and t.transaction_date > s.to_date and t.transaction_date <= ${corte})
      order by s.to_date desc, s.created_at desc limit 1`,
  );
  return f ? BigInt(f.saldo as string) : null;
}

/** Lo que el ERP puede entregar por sí solo de la lista PBC. */
export async function extraer(
  tx: Tx,
  a: Ambito55,
  tipo: Exclude<TipoSolicitudAuditoria, 'otro'>,
  ejercicio: number,
  corte: string,
): Promise<unknown> {
  const { companyId } = a;
  switch (tipo) {
    case 'sumas_saldos':
      return filas(
        tx,
        // Del diario y no del saldo mensual, que no sabe el día del corte.
        sql`select la.code as cuenta, la.name as nombre,
            (coalesce(sum(l.debit - l.credit) filter (where ${ES_APERTURA}), 0) * 100)::bigint::text as "aperturaCentimos",
            (coalesce(sum(l.debit) filter (where not ${ES_APERTURA}), 0) * 100)::bigint::text as "debeCentimos",
            (coalesce(sum(l.credit) filter (where not ${ES_APERTURA}), 0) * 100)::bigint::text as "haberCentimos",
            (sum(l.debit - l.credit) * 100)::bigint::text as "saldoCentimos"
          from journal_entries je
          join journal_entry_lines l on l.company_id = je.company_id and l.entry_id = je.id
          join ledger_accounts la on la.company_id = l.company_id and la.id = l.account_id
          left join journal_entries r on r.company_id = je.company_id and r.id = je.reverses_id
          where je.company_id = ${companyId} and je.fiscal_year = ${ejercicio} and je.entry_date <= ${corte}
            and coalesce(r.source, je.source) not in ('regularizacion_ejercicio', 'cierre_ejercicio')
          group by la.code, la.name order by la.code`,
      );
    case 'auxiliares':
      return filas(
        tx,
        sql`select la.code as cuenta, l.contact_id as "terceroId", c.legal_name as tercero,
            (sum(l.debit - l.credit) * 100)::bigint::text as "saldoCentimos"
          from journal_entry_lines l
          join journal_entries je on je.id = l.entry_id
          join ledger_accounts la on la.id = l.account_id
          left join journal_entries r on r.id = je.reverses_id
          left join contacts c on c.company_id = l.company_id and c.id = l.contact_id
          where l.company_id = ${companyId} and je.entry_date <= ${corte} and ${SIN_CIERRES}
            and (la.code like '40%' or la.code like '41%' or la.code like '43%')
          group by la.code, l.contact_id, c.legal_name
          having sum(l.debit - l.credit) <> 0
          order by la.code, c.legal_name, l.contact_id`,
      );
    case 'conciliaciones_bancarias': {
      const cuentas = await filas(
        tx,
        sql`select b.id as "cuentaId", b.name as cuenta, b.iban,
            count(t.id) filter (where t.reconciled_at is not null)::int as conciliados,
            count(t.id) filter (where t.reconciled_at is null)::int as pendientes,
            (coalesce(sum(t.amount) filter (where t.reconciled_at is null), 0) * 100)::bigint::text as "pendienteCentimos"
          from bank_accounts b
          left join bank_transactions t on t.company_id = b.company_id and t.bank_account_id = b.id
            and t.transaction_date between ${`${ejercicio}-01-01`} and ${corte}
          where b.company_id = ${companyId} and b.deleted_at is null
          group by b.id order by b.name, b.id`,
      );
      const salida = [];
      for (const c of cuentas)
        salida.push({
          ...c,
          saldoExtractoCentimos:
            (
              await saldoBanco(tx, companyId, c.cuentaId as string, corte)
            )?.toString() ?? null,
        });
      return salida;
    }
    case 'inmovilizado':
      return filas(
        tx,
        sql`select f.code as codigo, f.name as nombre, f.category as categoria,
            f.acquisition_date::text as adquisicion, f.disposal_date::text as baja,
            (f.cost * 100)::bigint::text as "costeCentimos",
            (coalesce(sum(d.amount), 0) * 100)::bigint::text as "amortizadoCentimos",
            (coalesce(sum(d.amount) filter (where d.year = ${ejercicio}), 0) * 100)::bigint::text as "dotacionCentimos"
          from fixed_assets f
          left join fixed_asset_depreciations d on d.company_id = f.company_id and d.asset_id = f.id
            and d.year <= ${ejercicio}
          where f.company_id = ${companyId} and f.acquisition_date <= ${corte}
            and (f.disposal_date is null or f.disposal_date >= ${`${ejercicio}-01-01`})
          group by f.id order by f.code`,
      );
    case 'antiguedad_saldos': {
      const c = await leerCartera(tx, a, `${ejercicio}-01-01`, corte);
      return nombrarTerceros(
        tx,
        companyId,
        antiguedadPorTercero(c.operaciones),
      );
    }
    case 'actas_recepcion':
      return tx
        .select({
          obra: projects.name,
          tipo: actasRecepcion.tipo,
          fecha: actasRecepcion.fecha,
          estado: actasRecepcion.estado,
        })
        .from(actasRecepcion)
        .innerJoin(
          projects,
          and(
            eq(projects.companyId, actasRecepcion.companyId),
            eq(projects.id, actasRecepcion.projectId),
          ),
        )
        .where(
          and(
            eq(actasRecepcion.companyId, companyId),
            gte(actasRecepcion.fecha, `${ejercicio}-01-01`),
            lte(actasRecepcion.fecha, corte),
            isNull(actasRecepcion.deletedAt),
          ),
        )
        .orderBy(asc(actasRecepcion.fecha), asc(actasRecepcion.id));
    case 'calculo_impuesto': {
      const [m] = await tx
        .select({
          contenido: corporateTaxReturns.content,
          huella: corporateTaxReturns.sha256,
          estado: corporateTaxReturns.status,
        })
        .from(corporateTaxReturns)
        .where(
          and(
            eq(corporateTaxReturns.companyId, companyId),
            eq(corporateTaxReturns.model, '200'),
            eq(corporateTaxReturns.year, ejercicio),
            ne(corporateTaxReturns.status, 'anulado'),
          ),
        );
      if (!m)
        throw conflicto(
          'AUDIT_EXTRACT_UNAVAILABLE',
          `El modelo 200 de ${ejercicio} no está cerrado`,
        );
      return { ...m, contenido: JSON.parse(m.contenido) as unknown };
    }
  }
}
