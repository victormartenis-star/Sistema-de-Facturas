import { ForbiddenException, Injectable } from '@nestjs/common';
import { copaReconciliations, type DbOrTx } from '@erp/db';
import {
  basesCobradas,
  coPaConciliacionSchema,
  conciliarMargenCoPa,
  cuboMargenCoPa,
  CUENTAS_WIP,
  toCents,
  type ConciliacionCoPaDto,
  type CuboCoPaDto,
  type CuboCoPaQuery,
  type HechoCoPa,
} from '@erp/shared';
import { sql, type SQL } from 'drizzle-orm';
import { AuditService } from '../audit/audit.service';
import { exigirObraAccesible } from '../common/acceso-obra';
import { DbService } from '../db/db.service';
import { fechasCoPa } from './abc.service';

type Periodo = ReturnType<typeof fechasCoPa>;
type DimensionesFila = {
  obra: string | null;
  capitulo: string | null;
  partida: string | null;
  tipo: string | null;
  cliente: string | null;
  centro: string | null;
};
type Fila = DimensionesFila & {
  corte: HechoCoPa['corte'];
  ingresos: string;
  costes: string;
  wip: string;
};
type FacturaFila = DimensionesFila & {
  factura: string;
  venta: boolean;
  emitida: boolean;
  base: string;
  bruto: string;
  liquidado: string;
  liquidadoAnterior: string;
  medida: boolean;
  acopio: boolean;
};

function dimensiones(
  companyId: string,
  f: DimensionesFila,
): HechoCoPa['dimensiones'] {
  return {
    sociedad: companyId,
    obra: f.obra,
    capitulo: f.capitulo,
    partida: f.partida,
    tipoContrato: f.tipo,
    cliente: f.cliente,
    centroCoste: f.centro,
  };
}

function importes<T extends Record<string, bigint>>(origen: T) {
  return Object.fromEntries(
    Object.entries(origen).map(([k, v]) => [k, v.toString()]),
  ) as { [K in keyof T]: string };
}

const origenesCierre = sql`('regularizacion_ejercicio', 'cierre_ejercicio', 'apertura_ejercicio', 'aplicacion_resultado')`;

/** Fuentes independientes del mayor para facturación, mediciones y WIP. */
@Injectable()
export class MargenCoPaService {
  constructor(
    private readonly dbs: DbService,
    private readonly audit: AuditService,
  ) {}

  private catalogos(companyId: string) {
    return sql`
      contratos as (
        select project_id, contact_id, min(tipo::text) as tipo
        from contratos_obra where company_id = ${companyId} and deleted_at is null and estado_firma = 'firmado'
        group by project_id, contact_id having count(distinct tipo) = 1
      ), promotores as (
        select project_id, min(contact_id::text)::uuid as cliente
        from contratos where tipo = 'cliente' group by project_id having count(*) = 1
      ), capitulos as (
        select b.project_id, l.phase_id, min(l.parent_code) as capitulo
        from budgets b join budget_items l on l.budget_id = b.id
        where b.company_id = ${companyId} and b.status = 'activo' and b.deleted_at is null and l.phase_id is not null
        group by b.project_id, l.phase_id having count(distinct l.parent_code) = 1
      )`;
  }

  private wipVigente(companyId: string, corte: string) {
    return sql`
      select distinct on (w.project_id) w.project_id, w.wip_amount
      from work_in_progress w
      left join journal_entries reversal on reversal.id = w.reversal_entry_id and reversal.company_id = w.company_id
      where w.company_id = ${companyId} and w.closing_date <= ${corte}
        and (w.status = 'contabilizado' or reversal.entry_date > ${corte})
      order by w.project_id, w.closing_date desc, w.id
    `;
  }

  private async hechos(
    tx: DbOrTx,
    companyId: string,
    p: Periodo,
    alcance: string[] | null,
  ) {
    const visible = (col: SQL) =>
      alcance === null
        ? sql`true`
        : sql`${col} = any(ARRAY[${sql.join(
            alcance.map((id) => sql`${id}::uuid`),
            sql`, `,
          )}]::uuid[])`;
    const { rows } = await tx.execute<Fila>(sql`
      with ${this.catalogos(companyId)}, wip as (${this.wipVigente(companyId, p.hasta)}), hechos as (
        select 'previsto' as corte, o.id as obra, null::text as capitulo, null::uuid as partida,
          'cliente'::text as tipo, null::uuid as cliente, null::uuid as centro,
          coalesce(o.contract_amount, 0) as ingresos, 0::numeric as costes, 0::numeric as wip
        from projects o where o.company_id = ${companyId} and o.deleted_at is null
        union all
        select 'previsto', b.project_id, l.parent_code, coalesce(l.phase_id, l.id), 'cliente', null, null, 0, l.total_amount, 0
        from budgets b join budget_items l on l.budget_id = b.id
        where b.company_id = ${companyId} and b.status = 'activo' and b.deleted_at is null
          and not exists (select 1 from budget_items child where child.budget_id = b.id and child.parent_code = l.code)
        union all
        select 'curso', c.project_id, partida.parent_code, coalesce(partida.phase_id, partida.id), 'cliente', i.contact_id, null,
          coalesce(l.period_amount, c.period_amount), 0, 0
        from certifications c
        left join certification_lines l on l.certification_id = c.id
        left join budget_items partida on partida.id = l.budget_item_id
        left join invoices i on i.id = c.invoice_id and i.company_id = c.company_id
        where c.company_id = ${companyId} and c.deleted_at is null and c.cert_date between ${p.desde} and ${p.hasta}
        union all
        select 'curso', m.project_id, partida.parent_code, coalesce(l.phase_id, l.budget_item_id), 'subcontrata', null, null,
          0, l.periodo_centimos::numeric / 100, 0
        from mediciones_subcontrata m
        join certificaciones_subcontrata c on c.id = m.cert_id and c.company_id = m.company_id
        join mediciones_subcontrata_lineas l on l.cert_id = m.cert_id and l.company_id = m.company_id
        left join budget_items partida on partida.id = l.budget_item_id
        where m.company_id = ${companyId} and c.deleted_at is null and c.status in ('aprobada','pagada')
          and c.fecha between ${p.desde} and ${p.hasta}
        union all
        select 'curso', project_id, null, null, 'cliente', null, null, 0, 0, wip_amount from wip
        union all
        select corte.valor, l.project_id, null, null, null, null, l.cost_center_id,
          case when a.code like '7%' and corte.valor = 'realizado' then l.credit-l.debit else 0 end,
          case when a.code like '6%' then l.debit-l.credit else 0 end, 0
        from journal_entry_lines l
        join journal_entries e on e.id = l.entry_id and e.company_id = l.company_id
        join ledger_accounts a on a.id = l.account_id and a.company_id = l.company_id
        left join journal_entries original on original.id = e.reverses_id and original.company_id = e.company_id
        cross join (values ('curso'), ('realizado')) as corte(valor)
        where l.company_id = ${companyId} and e.entry_date between ${p.desde} and ${p.hasta}
          and left(a.code, 1) in ('6','7') and coalesce(original.source, e.source) not in ${origenesCierre}
          and coalesce(original.source, e.source) not in ('factura_venta', 'factura_compra', 'obra_en_curso')
      )
      select h.corte, h.obra, h.capitulo, h.partida, h.tipo, coalesce(h.cliente, promotores.cliente) as cliente, h.centro,
        sum(h.ingresos)::text as ingresos, sum(h.costes)::text as costes, sum(h.wip)::text as wip
      from hechos h left join promotores on promotores.project_id = h.obra
      where ${visible(sql`h.obra`)} and (h.obra is null or exists(select 1 from projects p where p.id = h.obra and p.company_id = ${companyId}))
      group by h.corte, h.obra, h.capitulo, h.partida, h.tipo, coalesce(h.cliente, promotores.cliente), h.centro
    `);
    const hechos: HechoCoPa[] = rows.map((f) => ({
      dimensiones: dimensiones(companyId, f),
      corte: f.corte,
      ingresos: toCents(f.ingresos),
      costes: toCents(f.costes),
      wip: toCents(f.wip),
    }));
    const facturas = await this.facturas(tx, companyId, p);
    for (const lineas of facturas.values()) {
      const { bruto, liquidado, liquidadoAnterior } = lineas[0];
      const bases = lineas.map((l) => toCents(l.base));
      const caja = basesCobradas(toCents(bruto), toCents(liquidado), bases);
      const cajaAnterior = basesCobradas(
        toCents(bruto),
        toCents(liquidadoAnterior),
        bases,
      );
      for (const [i, l] of lineas.entries()) {
        if (alcance !== null && (!l.obra || !alcance.includes(l.obra)))
          continue;
        const dim = dimensiones(companyId, l);
        if (l.emitida && !l.acopio) {
          hechos.push({
            dimensiones: dim,
            corte: 'realizado',
            ingresos: l.venta ? bases[i] : 0n,
            costes: l.venta ? 0n : bases[i],
          });
          if (!l.venta && !l.medida)
            hechos.push({
              dimensiones: dim,
              corte: 'curso',
              ingresos: 0n,
              costes: bases[i],
            });
        }
        const movimiento = caja[i] - cajaAnterior[i];
        if (movimiento !== 0n)
          hechos.push({
            dimensiones: dim,
            corte: 'caja',
            ingresos: l.venta ? movimiento : 0n,
            costes: l.venta ? 0n : movimiento,
          });
      }
    }
    return hechos;
  }

  private async facturas(tx: DbOrTx, companyId: string, p: Periodo) {
    const { rows } = await tx.execute<FacturaFila>(sql`
      with ${this.catalogos(companyId)}, caja as (
        select v.invoice_id,
          sum(s.amount - case when (s.reversed_at at time zone 'UTC')::date <= ${p.hasta} then s.amount else 0 end) as liquidado,
          sum((case when s.settled_on < ${p.desde} then s.amount else 0 end) -
              (case when (s.reversed_at at time zone 'UTC')::date < ${p.desde} then s.amount else 0 end)) as anterior
        from payment_settlements s join payment_milestones v on v.id = s.milestone_id and v.company_id = s.company_id
        where s.company_id = ${companyId} and (s.source = 'tesoreria' or (s.source = 'aplicacion_cobro' and s.offset_account = '5720')) and s.settled_on <= ${p.hasta}
        group by v.invoice_id
      )
      select i.id as factura, i.kind = 'venta' as venta,
        (i.issue_date between ${p.desde} and ${p.hasta} and i.status in ('aprobada','pagada','rectificada') and i.deleted_at is null) as emitida,
        coalesce(s.amount, l.base_amount)::text as base, i.total_amount::text as bruto,
        coalesce(caja.liquidado, 0)::text as liquidado, coalesce(caja.anterior, 0)::text as "liquidadoAnterior",
        coalesce(l.project_id, m.project_id) as obra,
        l.phase_id as partida, capitulos.capitulo,
        case when i.kind = 'venta' then 'cliente' when m.cert_id is not null then 'subcontrata' else contratos.tipo end as tipo,
        case when i.kind = 'venta' then i.contact_id else promotores.cliente end as cliente,
        coalesce(s.cost_center_id, l.cost_center_id) as centro,
        m.cert_id is not null as medida,
        m.cert_id is not null and l.project_id is null as acopio
      from invoices i
      join invoice_lines l on l.invoice_id = i.id
      left join mediciones_subcontrata m on m.cert_id = i.cert_subcontrata_id and m.company_id = i.company_id
      left join invoice_line_cost_center_splits s on s.invoice_line_id = l.id and s.company_id = i.company_id
      left join caja on caja.invoice_id = i.id
      left join contratos on contratos.project_id = l.project_id and contratos.contact_id = i.contact_id
      left join capitulos on capitulos.project_id = l.project_id and capitulos.phase_id = l.phase_id
      left join promotores on promotores.project_id = coalesce(l.project_id, m.project_id)
      where i.company_id = ${companyId} and (
        (i.issue_date between ${p.desde} and ${p.hasta} and i.status in ('aprobada','pagada','rectificada') and i.deleted_at is null)
        or coalesce(caja.liquidado, 0) <> coalesce(caja.anterior, 0)
      ) and (l.project_id is null or exists(select 1 from projects p where p.id = l.project_id and p.company_id = i.company_id))
      order by i.id, l.id, s.id
    `);
    const facturas = new Map<string, FacturaFila[]>();
    for (const l of rows) {
      const lineas = facturas.get(l.factura) ?? [];
      lineas.push(l);
      facturas.set(l.factura, lineas);
    }
    return facturas;
  }

  async cubo(query: CuboCoPaQuery): Promise<CuboCoPaDto> {
    if (query.obraId) await exigirObraAccesible(this.dbs, query.obraId);
    const alcance = query.obraId
      ? [query.obraId]
      : await this.dbs.getObrasAccesibles();
    const companyId = this.dbs.getCompanyId();
    const hechos = await this.dbs.db.transaction(
      (tx) => this.hechos(tx, companyId, fechasCoPa(query.periodo), alcance),
      { isolationLevel: 'repeatable read', accessMode: 'read only' },
    );
    return {
      companyId,
      periodo: query.periodo,
      por: query.por,
      unidad: 'centimos' as const,
      filas: cuboMargenCoPa(hechos, query.por).map((f) => ({
        dimensiones: f.dimensiones,
        previsto: importes(f.previsto),
        curso: importes(f.curso),
        realizado: importes(f.realizado),
        caja: importes(f.caja),
      })),
    };
  }

  async conciliar(input: { periodo: string }): Promise<ConciliacionCoPaDto> {
    const { periodo } = coPaConciliacionSchema.parse(input);
    if ((await this.dbs.getObrasAccesibles()) !== null)
      throw new ForbiddenException({
        code: 'COPA_COMPANY_REQUIRED',
        message: 'La conciliación requiere acceso a toda la sociedad',
      });
    const { companyId, userId } = this.dbs.getContext();
    const p = fechasCoPa(periodo);
    const inicial = `${p.anterior.ejercicio}-${String(p.anterior.mes).padStart(2, '0')}`;
    return this.dbs.db.transaction(
      async (tx) => {
        const hechos = await this.hechos(tx, companyId, p, null);
        const analitico = hechos.reduce(
          (tot, h) =>
            h.corte === 'realizado'
              ? {
                  ingresos: tot.ingresos + h.ingresos,
                  costes: tot.costes + h.costes,
                }
              : tot,
          { ingresos: 0n, costes: 0n },
        );
        const {
          rows: [s],
        } = await tx.execute<
          Record<
            | 'wipInicial'
            | 'wipFinal'
            | 'wipMayor'
            | 'wipEnPyg'
            | 'grupo6'
            | 'grupo7',
            string
          >
        >(sql`
        with apuntes as (
          select a.code, e.entry_date, l.debit-l.credit as saldo, coalesce(original.source, e.source) as origen
          from journal_entry_lines l
          join journal_entries e on e.id = l.entry_id and e.company_id = l.company_id
          join ledger_accounts a on a.id = l.account_id and a.company_id = l.company_id
          left join journal_entries original on original.id = e.reverses_id and original.company_id = e.company_id
          where l.company_id = ${companyId} and e.entry_date <= ${p.hasta}
            and coalesce(original.source, e.source) not in ${origenesCierre}
        ) select
          coalesce((select sum(wip_amount) from (${this.wipVigente(companyId, fechasCoPa(inicial).hasta)}) a), 0)::text as "wipInicial",
          coalesce((select sum(wip_amount) from (${this.wipVigente(companyId, p.hasta)}) a), 0)::text as "wipFinal",
          coalesce(sum(saldo) filter(where code in (${CUENTAS_WIP.pendiente}, ${CUENTAS_WIP.anticipado})), 0)::text as "wipMayor",
          coalesce(-sum(saldo) filter(where entry_date >= ${p.desde} and origen = 'obra_en_curso' and code like '7%'), 0)::text as "wipEnPyg",
          coalesce(sum(saldo) filter(where entry_date >= ${p.desde} and code like '6%'), 0)::text as "grupo6",
          coalesce(-sum(saldo) filter(where entry_date >= ${p.desde} and code like '7%'), 0)::text as "grupo7"
        from apuntes
      `);
        const puente = conciliarMargenCoPa({
          analitico,
          wipInicial: toCents(s.wipInicial),
          wipFinal: toCents(s.wipFinal),
          wipMayor: toCents(s.wipMayor),
          wipEnPyg: toCents(s.wipEnPyg),
          grupo6: toCents(s.grupo6),
          grupo7: toCents(s.grupo7),
        });
        const { analitico: a, diferencias, cuadra, ...saldos } = puente;
        const result = {
          unidad: 'centimos' as const,
          analitico: importes(a),
          diferencias: importes(diferencias),
          cuadra,
          ...importes(saldos),
        };
        const [registro] = await tx
          .insert(copaReconciliations)
          .values({ companyId, period: periodo, createdBy: userId, result })
          .returning();
        const dto: ConciliacionCoPaDto = {
          ...registro,
          result,
          createdAt: registro.createdAt.toISOString(),
        };
        await this.audit.registrar(tx, {
          entityType: 'copa_reconciliation',
          entityId: registro.id,
          action: 'create',
          newData: dto,
        });
        return dto;
      },
      { isolationLevel: 'repeatable read' },
    );
  }
}
