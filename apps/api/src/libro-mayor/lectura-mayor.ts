import { sql } from 'drizzle-orm';
import type { Tx } from '@erp/db';
import type { MovimientoInforme, SaldoPgcLiquidez } from '@erp/shared';

/*
 * Lectura única del mayor (tramo 73.0): saldos por cuenta a una fecha y
 * movimientos entre fechas. La usan los ratios (55), las cuentas anuales (64),
 * el plan financiero (69) y los informes. Funciones, no proveedores: no crean
 * dependencias entre módulos.
 */
export interface AmbitoMayor {
  companyId: string;
  obra?: string;
  centro?: string;
  /** Obra del centro elegido: sus imputaciones directas también cuentan. */
  obraCentro?: string;
  terceroId?: string;
}
/** Vale la transacción o la conexión directa. */
type Lector = Pick<Tx, 'execute'>;

export interface SaldoMayor extends SaldoPgcLiquidez {
  nombre: string;
}
type Fila = Omit<SaldoMayor, 'netoDeudorCentimos'> & { neto: string };
function saldo({ neto, ...cuenta }: Fila): SaldoMayor {
  return { ...cuenta, netoDeudorCentimos: BigInt(neto) };
}

export const esAnalitico = (a: AmbitoMayor) =>
  !!(a.obra || a.centro || a.terceroId);

const atributos = sql`a.code as codigo,a.name as nombre,a.type as tipo,a.masa_balance as "masaBalance",
  a.ciclo,a.deuda_financiera as "deudaFinanciera"`;

// En el mayor de empresa los meses completos ya están acumulados en céntimos.
// La apertura se consulta por fecha para respetar también su contra-asiento.
// El último mes se corta por día. La regularización y el cierre nunca entran.
function movimientosEmpresa(a: AmbitoMayor, ejercicio: number, fecha: string) {
  const mes = Number(fecha.slice(5, 7));
  return sql`select b.account_id, b.debit_cents-b.credit_cents as neto
    from ledger_balances_monthly b where b.company_id=${a.companyId}
      and b.fiscal_year=${ejercicio} and b.month between 1 and ${mes - 1}
    union all
    select l.account_id, (l.debit-l.credit)*100
    from journal_entries e
    join journal_entry_lines l on l.company_id=e.company_id and l.entry_id=e.id
    left join journal_entries o on o.company_id=e.company_id and o.id=e.reverses_id
    where e.company_id=${a.companyId} and e.fiscal_year=${ejercicio} and e.entry_date<=${fecha}
      and (e.entry_date>=${fecha.slice(0, 7) + '-01'} or coalesce(o.source,e.source)='apertura_ejercicio')
      and coalesce(o.source,e.source) not in ('regularizacion_ejercicio','cierre_ejercicio')`;
}

// La vista analítica mensual no guarda día ni tercero. Se reproduce la regla
// de la 54 (prefijo más largo y repartos contabilizados) hasta el corte exacto.
function movimientosAnaliticos(
  a: AmbitoMayor,
  ejercicio: number,
  fecha: string,
) {
  const repartos = a.terceroId
    ? sql``
    : sql`union all
    select ac.id,d.obra,d.importe*100,d.centro
    from allocation_runs r
    join allocation_run_lines l on l.company_id=r.company_id and l.run_id=r.id
    join ledger_accounts ac on ac.company_id=r.company_id and ac.code=l.account_code
    cross join lateral (values
      (null::uuid,l.sender_cost_center_id,-l.amount),
      (l.receiver_project_id,l.receiver_cost_center_id,l.amount)
    ) d(obra,centro,importe)
    where r.company_id=${a.companyId} and r.status='contabilizado' and l.amount<>0
      and r.period_to between ${ejercicio + '-01-01'} and ${fecha}`;
  return sql`select m.account_id,m.neto from (
    select l.account_id,l.project_id,l.debit*100-l.credit*100 as neto,
      coalesce(l.cost_center_id,case when l.project_id is null and ac.code like '6%' then (
        select ca.cost_center_id from cost_center_accounts ca
        where ca.company_id=l.company_id and ac.code like ca.account_prefix||'%'
        order by length(ca.account_prefix) desc limit 1
      ) end) as cost_center_id
    from journal_entries e
    join journal_entry_lines l on l.company_id=e.company_id and l.entry_id=e.id
    join ledger_accounts ac on ac.company_id=l.company_id and ac.id=l.account_id
    left join journal_entries o on o.company_id=e.company_id and o.id=e.reverses_id
    where e.company_id=${a.companyId} and e.fiscal_year=${ejercicio} and e.entry_date<=${fecha}
      and coalesce(o.source,e.source) not in ('regularizacion_ejercicio','cierre_ejercicio','importacion_historica')
      ${a.terceroId ? sql`and l.contact_id=${a.terceroId}` : sql``}
    ${repartos}
  ) m left join cost_centers c on c.company_id=${a.companyId} and c.id=m.cost_center_id
  where true
    ${a.obra ? sql`and (m.project_id=${a.obra} or c.project_id=${a.obra})` : sql``}
    ${a.centro ? sql`and (c.id=${a.centro} ${a.obraCentro ? sql`or m.project_id=${a.obraCentro}` : sql``})` : sql``}`;
}

export async function leerDoceMeses(
  tx: Lector,
  companyId: string,
  fecha: string,
) {
  const { rows } = await tx.execute<Fila>(sql`with meses as (
    select b.account_id,b.fiscal_year,b.month,b.debit_cents-b.credit_cents as neto
    from ledger_balances_monthly b
    where b.company_id=${companyId} and b.month between 1 and 12
      and b.fiscal_year between extract(year from ${fecha}::date)::int-1 and extract(year from ${fecha}::date)::int
      and b.fiscal_year*12+b.month between
        (extract(year from ${fecha}::date)::int*12+extract(month from ${fecha}::date)::int-11)
        and (extract(year from ${fecha}::date)::int*12+extract(month from ${fecha}::date)::int)
      and ${fecha}::date=date_trunc('month',${fecha}::date)+interval '1 month - 1 day'
  )
  select ${atributos},sum(m.neto)::text as neto
  from meses m join ledger_accounts a on a.company_id=${companyId} and a.id=m.account_id
  where (select count(distinct(fiscal_year,month)) from meses)=12
  group by a.id`);
  return rows.map(saldo);
}

// La reserva de apertura de 53.0 implica que un ejercicio con actividad
// anterior no tiene todavía balance inicial hasta que se contabilice.
export async function faltaApertura(
  tx: Lector,
  companyId: string,
  ejercicio: number,
  fecha: string,
) {
  const { rows } = await tx.execute<{ pendiente: boolean }>(sql`select
    exists(select 1 from journal_entries e where e.company_id=${companyId} and e.fiscal_year=${ejercicio - 1})
    and not exists(
      select 1 from journal_entries e
      left join journal_entries r on r.company_id=e.company_id and r.id=e.reversed_by_id
      where e.company_id=${companyId} and e.fiscal_year=${ejercicio}
        and e.source='apertura_ejercicio' and e.entry_date<=${fecha}
        and (r.id is null or r.entry_date>${fecha})
    ) as pendiente`);
  return rows[0].pendiente;
}

/** Saldo de cada cuenta al corte, con la apertura y sin regularización ni cierre. */
export async function leerSaldosMayor(
  tx: Lector,
  a: AmbitoMayor,
  ejercicio: number,
  fecha: string,
): Promise<SaldoMayor[]> {
  const origen = esAnalitico(a)
    ? movimientosAnaliticos(a, ejercicio, fecha)
    : movimientosEmpresa(a, ejercicio, fecha);
  const { rows } =
    await tx.execute<Fila>(sql`select ${atributos}, trim_scale(sum(m.neto))::text as neto
    from (${origen}) m join ledger_accounts a on a.company_id=${a.companyId} and a.id=m.account_id
    group by a.id order by a.code`);
  return rows.map(saldo);
}

/**
 * Movimientos del ejercicio hasta `hasta`, por cuenta, mes y naturaleza del
 * asiento, sin regularización ni cierre. `previo` separa lo anterior a
 * `desde`. Un contra-asiento lleva la naturaleza del asiento que anula, así
 * los dos se compensan en la misma fila.
 */
export async function leerMovimientosMayor(
  tx: Lector,
  companyId: string,
  desde: string,
  hasta: string,
): Promise<MovimientoInforme[]> {
  const { rows } = await tx.execute<
    Fila & Pick<MovimientoInforme, 'origen' | 'mes' | 'previo'>
  >(sql`select ${atributos},m.origen,m.mes,m.previo,trim_scale(m.neto)::text as neto
    from (
      select l.account_id,extract(month from e.entry_date)::int as mes,e.entry_date<${desde} as previo,
        case coalesce(o.source,e.source) when 'apertura_ejercicio' then 'apertura'
          when 'aplicacion_resultado' then 'aplicacion'
          when 'baja_inmovilizado' then 'baja' else 'otro' end as origen,
        sum((l.debit-l.credit)*100) as neto
      from journal_entries e
      join journal_entry_lines l on l.company_id=e.company_id and l.entry_id=e.id
      left join journal_entries o on o.company_id=e.company_id and o.id=e.reverses_id
      where e.company_id=${companyId} and e.fiscal_year=${Number(hasta.slice(0, 4))} and e.entry_date<=${hasta}
        and coalesce(o.source,e.source) not in ('regularizacion_ejercicio','cierre_ejercicio')
      group by 1,2,3,4
    ) m join ledger_accounts a on a.company_id=${companyId} and a.id=m.account_id
    order by a.code,m.mes`);
  return rows.map(({ origen, mes, previo, ...f }) => ({
    ...saldo(f),
    origen,
    mes,
    previo,
  }));
}

/**
 * Meses del ejercicio, hasta `fecha`, en los que la empresa no tiene apuntes.
 * El mes del corte se mira por día: un apunte posterior no lo completa.
 */
export async function mesesSinApuntes(
  tx: Lector,
  companyId: string,
  fecha: string,
): Promise<number[]> {
  const ejercicio = Number(fecha.slice(0, 4));
  const mes = Number(fecha.slice(5, 7));
  const { rows } = await tx.execute<{ mes: number }>(sql`select m.mes
    from generate_series(1,${mes}::int) m(mes)
    where not exists(select 1 from ledger_balances_monthly b where b.company_id=${companyId}
        and b.fiscal_year=${ejercicio} and b.month=m.mes and m.mes<${mes}::int)
      and not exists(select 1 from journal_entries e
        left join journal_entries o on o.company_id=e.company_id and o.id=e.reverses_id
        where m.mes=${mes}::int and e.company_id=${companyId} and e.fiscal_year=${ejercicio}
          and e.entry_date between ${fecha.slice(0, 7) + '-01'} and ${fecha}
          and coalesce(o.source,e.source) not in
            ('apertura_ejercicio','regularizacion_ejercicio','cierre_ejercicio'))
    order by 1`);
  return rows.map((r) => r.mes);
}
