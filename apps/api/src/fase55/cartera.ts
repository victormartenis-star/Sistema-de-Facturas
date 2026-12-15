import { UnprocessableEntityException } from '@nestjs/common';
import { sql, type SQL } from 'drizzle-orm';
import type { Tx } from '@erp/db';
import {
  CUENTAS_INTERFAZ,
  periodosMediosTransaccional,
  type FacturaPlazos,
  type OrigenLiquidacion,
} from '@erp/shared';
import { liquidacionEnVigorA } from '../contabilidad/conciliacion-cierre.service';
import { fraccionesFactura, type Ambito55 } from './ambito';

type Documento = {
  id: string;
  tercero: string;
  tipo: 'venta' | 'compra';
  emision: string;
  prestacion: string | null;
  subcontrata: boolean;
  pacto: number | null;
  base: string;
  iva: string;
  retencion: string;
  isp: boolean;
  rectificativa: boolean;
  partes: { base: string; iva: string; visible: boolean }[] | null;
  plazos:
    | {
        id: string;
        tipo: 'ordinario' | 'retencion';
        vencimiento: string;
        importe: string;
        pagos:
          | {
              id: string;
              origen: OrigenLiquidacion;
              importe: string;
              fecha: string;
              caja: string | null;
            }[]
          | null;
      }[]
    | null;
};

// Un centro sin obra tampoco puede heredar albaranes o contratos de una obra.
function soloProyecto(a: Ambito55, columna: SQL) {
  const obra = a.obra ?? a.obraCentro;
  if (obra) return sql`and ${columna}=${obra}`;
  return a.centro ? sql`and ${columna} is null` : sql``;
}

// El justificante debe cubrir la factura completa en el ámbito consultado.
// En una factura mixta no se puede atribuir a una fracción la recepción del resto.
function fechaPrestacion(a: Ambito55, corte: string) {
  return sql`case when i.kind='compra' ${a.obra || a.centro ? sql`and dist.completa` : sql``} then coalesce(
    (select min(gr.receipt_date) from invoice_lines il
      join purchase_receipt_matches prm on prm.company_id=i.company_id and prm.invoice_line_id=il.id
      join goods_receipt_lines gl on gl.company_id=prm.company_id and gl.id=prm.receipt_line_id
      join goods_receipts gr on gr.company_id=gl.company_id and gr.id=gl.receipt_id
      join delivery_notes d on d.company_id=gr.company_id and d.id=gr.delivery_note_id
      where il.invoice_id=i.id and gr.receipt_date<=${corte}
        and d.contact_id=i.contact_id and d.deleted_at is null ${soloProyecto(a, sql`d.project_id`)}
        and (gr.status='registrada' or gr.cancellation_date>${corte})
      having count(distinct gr.receipt_date)=1 and sum(prm.invoice_cents)=i.base_amount*100),
    (select min(d.note_date) from delivery_notes d
      where d.company_id=i.company_id and d.invoice_id=i.id and d.contact_id=i.contact_id
        ${soloProyecto(a, sql`d.project_id`)}
        and d.deleted_at is null and d.status in ('validado','facturado') and d.note_date<=${corte}
      having count(distinct d.note_date)=1 and sum(d.amount)=i.base_amount),
    (select cs.periodo_hasta from certificaciones_subcontrata cs
      join contratos_subcontrata co on co.company_id=cs.company_id and co.id=cs.contrato_id
      where cs.company_id=i.company_id and cs.id=i.cert_subcontrata_id and co.proveedor_id=i.contact_id
        and co.deleted_at is null ${soloProyecto(a, sql`co.proyecto_id`)}
        and cs.status in ('aprobada','pagada') and cs.deleted_at is null
        and cs.periodo_hasta<=${corte} and cs.importe_periodo=i.base_amount)
  ) end`;
}

function plazos(corte: string) {
  return sql`(select jsonb_agg(jsonb_build_object(
      'id',pm.id,'tipo',pm.kind,'importe',(pm.amount*100)::bigint::text,
      'vencimiento',coalesce((select rl.previous_due_date
        from retention_release_lines rl join retention_releases r
          on r.company_id=rl.company_id and r.id=rl.release_id
        where rl.company_id=pm.company_id and rl.milestone_id=pm.id
          and r.status='vigente' and r.release_date>${corte}
        order by r.release_date,r.created_at limit 1),pm.due_date),
      'pagos',(select jsonb_agg(jsonb_build_object(
        'id',ps.id,'importe',(ps.amount*100)::bigint::text,'fecha',ps.settled_on,
        'caja',case when ps.check_id is null then ps.settled_on else ch.cleared_on end,
        'origen',case when ps.source='aplicacion_cobro' then
          case when ps.offset_account=${CUENTAS_INTERFAZ.bancos} then 'tesoreria' else 'compensacion' end
          else ps.source end
        ) order by ps.settled_on,ps.id)
        from payment_settlements ps
        left join checks ch on ch.company_id=ps.company_id and ch.id=ps.check_id
        left join sepa_remittance_items ri on ri.company_id=ps.company_id and ri.id=ps.remittance_item_id
        where ps.company_id=pm.company_id and ps.milestone_id=pm.id
          and ps.settled_on<=${corte}
          -- La fecha bancaria de baja prevalece sobre la de registro de la reversión.
          and coalesce(ch.voided_on>${corte}, ri.returned_on>${corte}, ${liquidacionEnVigorA(corte)}))
    ) order by pm.due_date,pm.id)
    from payment_milestones pm
    where pm.company_id=i.company_id and pm.invoice_id=i.id
      and ((i.kind='compra' and pm.direction='pago') or (i.kind='venta' and pm.direction='cobro')))`;
}

function factura(f: Documento): FacturaPlazos {
  return {
    id: f.id,
    terceroId: f.tercero,
    tipo: f.tipo,
    fechaFactura: f.emision,
    fechaPrestacion: f.prestacion,
    sujetaLeyMorosidad: f.tipo === 'venta' ? false : f.prestacion ? true : null,
    plazoPactadoDias: f.pacto === null ? null : BigInt(f.pacto),
    subcontrata: f.subcontrata,
    baseCentimos: BigInt(f.base),
    ivaCentimos: BigInt(f.iva),
    retencionCentimos: BigInt(f.retencion),
    isp: f.isp,
    rectificativa: f.rectificativa,
    imputaciones: f.partes?.map((l) => ({
      baseCentimos: BigInt(l.base),
      ivaBps: BigInt(l.iva),
      visible: l.visible,
    })),
    vencimientos: (f.plazos ?? []).map((v) => ({
      id: v.id,
      tipo: v.tipo,
      fechaVencimiento: v.vencimiento,
      importeCentimos: BigInt(v.importe),
      liquidaciones: (v.pagos ?? []).map((p) => ({
        id: p.id,
        origen: p.origen,
        importeCentimos: BigInt(p.importe),
        fecha: p.fecha,
        fechaCaja: p.caja,
      })),
    })),
  };
}

export async function leerCartera(
  tx: Tx,
  a: Ambito55,
  desde: string,
  corte: string,
) {
  const filtrar = !!(a.obra || a.centro);
  const { rows } =
    await tx.execute<Documento>(sql`select i.id, i.contact_id as tercero,
    i.kind as tipo,i.issue_date::text as emision, (${fechaPrestacion(a, corte)})::text as prestacion,
    exists(select 1 from contratos_subcontrata cs
      where cs.company_id=i.company_id and cs.proveedor_id=i.contact_id and cs.deleted_at is null
        ${soloProyecto(a, sql`cs.proyecto_id`)}
        and ((cs.fecha_inicio<=i.issue_date and (cs.fecha_fin_real is null or cs.fecha_fin_real>=i.issue_date))
          or exists(select 1 from certificaciones_subcontrata cert
            where cert.company_id=cs.company_id and cert.contrato_id=cs.id
              and cert.id=i.cert_subcontrata_id and cert.deleted_at is null))) as subcontrata,
    (select t.term_days from payment_terms_agreed t
      where t.company_id=i.company_id and t.contact_id=i.contact_id and t.effective_from<=i.issue_date
      order by t.effective_from desc limit 1) as pacto,
    (i.base_amount*100)::bigint::text as base,(i.vat_amount*100)::bigint::text as iva,
    (i.retention_amount*100)::bigint::text as retencion,i.isp,
    (i.rectifies_invoice_id is not null or i.status='rectificada') as rectificativa,
    ${filtrar ? sql`dist.partes` : sql`null`} as partes, ${plazos(corte)} as plazos
    from invoices i
    join contacts c on c.company_id=i.company_id and c.id=i.contact_id
    ${
      filtrar
        ? sql`join lateral (
      select bool_and(x.visible) as completa,
        jsonb_agg(x order by x.orden,x.linea,x.parte) as partes from (${fraccionesFactura(a)}) x
      having bool_or(x.visible)
    ) dist on true`
        : sql``
    }
    where i.company_id=${a.companyId} and i.issue_date<=${corte} and i.deleted_at is null
      and i.status in ('aprobada','pagada','rectificada')
      ${a.terceroId ? sql`and i.contact_id=${a.terceroId}` : sql``}
    order by i.issue_date,i.id`);
  try {
    return periodosMediosTransaccional(rows.map(factura), { desde, corte });
  } catch (e) {
    if (!(e instanceof RangeError)) throw e;
    throw new UnprocessableEntityException({
      code: 'LIQUIDITY_INCONSISTENT_SETTLEMENT',
      message: e.message,
    });
  }
}
