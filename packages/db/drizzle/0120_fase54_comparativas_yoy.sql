CREATE VIEW "public"."ledger_balances_monthly_analytic" AS (
  with movimientos as (
    select l.company_id, e.fiscal_year, extract(month from e.entry_date)::smallint as month,
           l.account_id, l.project_id,
           coalesce(l.cost_center_id, case when l.project_id is null and a.code like '6%' then (
             select ca.cost_center_id from cost_center_accounts ca
             where ca.company_id = l.company_id and a.code like ca.account_prefix || '%'
             order by length(ca.account_prefix) desc limit 1
           ) end) as cost_center_id,
           l.debit - l.credit as neto
    from journal_entry_lines l
    join journal_entries e on e.company_id = l.company_id and e.id = l.entry_id
    join ledger_accounts a on a.company_id = l.company_id and a.id = l.account_id
    left join journal_entries o on o.company_id = e.company_id and o.id = e.reverses_id
    where coalesce(o.source, e.source)::text not in
      ('apertura_ejercicio', 'regularizacion_ejercicio', 'cierre_ejercicio', 'importacion_historica')
    union all
    select l.company_id, extract(year from r.period_to)::smallint,
           extract(month from r.period_to)::smallint, a.id, d.obra, d.centro, d.importe
    from allocation_run_lines l
    join allocation_runs r on r.company_id = l.company_id and r.id = l.run_id
    join ledger_accounts a on a.company_id = l.company_id and a.code = l.account_code
    cross join lateral (values
      (null::uuid, l.sender_cost_center_id, -l.amount),
      (l.receiver_project_id, l.receiver_cost_center_id, l.amount)
    ) d(obra, centro, importe)
    where r.status = 'contabilizado' and l.amount <> 0
  )
  select m.company_id, m.fiscal_year, m.month, m.account_id, m.project_id,
         coalesce(c.id, m.cost_center_id) as cost_center_id,
         sum(m.neto * 100)::bigint as net_debit_cents
  from movimientos m
  left join cost_centers c on c.company_id = m.company_id and c.project_id = m.project_id
  where m.project_id is not null or m.cost_center_id is not null
  group by 1, 2, 3, 4, 5, 6
);