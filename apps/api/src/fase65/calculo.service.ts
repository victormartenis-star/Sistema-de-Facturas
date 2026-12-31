import { Injectable } from '@nestjs/common';
import {
  and,
  asc,
  desc,
  eq,
  inArray,
  isNull,
  lte,
  sql,
  type SQL,
} from 'drizzle-orm';
import {
  bankGuarantees,
  certifications,
  changeOrders,
  invoices,
  lossProvisions,
  projectEconomicProfiles,
  projects,
  type DbOrTx,
} from '@erp/db';
import {
  addDays,
  calcularProvisionPerdidas,
  centsToNumeric,
  margenPb,
  repartirCents,
  toCents,
  UMBRALES_RIESGO_OBRA,
  type EntradaRiesgoObra,
  type TipologiaObra,
} from '@erp/shared';
import { obraNoEncontrada } from '../common/acceso-obra';
import { ControlPresupuestarioService } from '../cost-control/control-presupuestario.service';
import { CostControlService } from '../cost-control/cost-control.service';
import { DbService } from '../db/db.service';
import { OBRA_TERMINADA } from './comun';

export type ObraFila = {
  id: string;
  codigo: string;
  nombre: string;
  estado: string;
  contrato: string | null;
  finPrevisto: string | null;
};

/** Magnitudes de una obra a una fecha de corte, todas en céntimos. */
export interface MagnitudesObra65 {
  contrato: bigint | null;
  presupuestoCoste: bigint;
  costeReal: bigint;
  costeEac: bigint;
  ejecutada: bigint;
  certificada: bigint;
  facturada: bigint;
  cobrada: bigint;
  terminada: boolean;
}

export interface PerfilObra {
  id: string;
  tipologia: TipologiaObra;
  clienteId: string | null;
  ventaOferta: bigint | null;
  costeEstudio: bigint | null;
  objetivoMargenPb: number | null;
  fuente: string | null;
  version: number;
}

const VENTA_EMITIDA = ['aprobada', 'pagada', 'rectificada'] as const;
const centimos = (v: number | string | null | undefined) => toCents(v ?? 0);

/**
 * Cálculo de la Fase 65 sobre las fuentes que ya existen: el cuadro de
 * márgenes (presupuesto, coste real, producción, facturado, cobrado y coste
 * estimado al cierre), el EVM de cartera y la provisión por pérdidas. Todo
 * lo que lee acepta la transacción en curso, salvo el EVM (ver `evm`).
 */
@Injectable()
export class CalculoEconomiaObraService {
  constructor(
    private readonly dbs: DbService,
    private readonly control: ControlPresupuestarioService,
    private readonly costes: CostControlService,
  ) {}

  /** Obras visibles para el usuario, de la empresa y sin borrar. */
  async obras(
    ex: DbOrTx,
    f: { projectId?: string; estados?: readonly string[] } = {},
  ): Promise<ObraFila[]> {
    const filtros: SQL[] = [
      eq(projects.companyId, this.dbs.getCompanyId()),
      isNull(projects.deletedAt),
    ];
    const accesibles = await this.dbs.getObrasAccesibles(ex);
    if (accesibles !== null) {
      if (accesibles.length === 0) {
        if (f.projectId) throw obraNoEncontrada();
        return [];
      }
      filtros.push(inArray(projects.id, accesibles));
    }
    if (f.projectId) filtros.push(eq(projects.id, f.projectId));
    if (f.estados)
      filtros.push(inArray(sql`${projects.status}::text`, [...f.estados]));
    const filas = await ex
      .select({
        id: projects.id,
        codigo: projects.code,
        nombre: projects.name,
        estado: projects.status,
        contrato: projects.contractAmount,
        finPrevisto: projects.expectedEnd,
      })
      .from(projects)
      .where(and(...filtros))
      .orderBy(asc(projects.code));
    if (f.projectId && filas.length === 0) throw obraNoEncontrada();
    return filas;
  }

  async perfiles(ex: DbOrTx, ids: readonly string[]) {
    const m = new Map<string, PerfilObra>();
    if (ids.length === 0) return m;
    const filas = await ex
      .select()
      .from(projectEconomicProfiles)
      .where(
        and(
          eq(projectEconomicProfiles.companyId, this.dbs.getCompanyId()),
          inArray(projectEconomicProfiles.projectId, [...ids]),
        ),
      );
    for (const p of filas)
      m.set(p.projectId, {
        id: p.id,
        tipologia: p.typology as TipologiaObra,
        clienteId: p.clientId,
        ventaOferta: p.bidSaleCents,
        costeEstudio: p.bidCostCents,
        objetivoMargenPb: p.targetMarginBp,
        fuente: p.source,
        version: p.version,
      });
    return m;
  }

  /** Las magnitudes de varias obras a una fecha, con un número fijo de consultas. */
  async magnitudes(
    ex: DbOrTx,
    obras: readonly ObraFila[],
    fecha: string,
  ): Promise<Map<string, MagnitudesObra65>> {
    const cuadros = await this.control.cuadrosObras(
      ex,
      obras.map((o) => ({ id: o.id, contrato: o.contrato })),
      fecha,
    );
    const certificadas = await this.certificadas(
      ex,
      obras.map((o) => o.id),
      fecha,
    );
    return new Map(
      obras.map((o) => {
        const c = cuadros.get(o.id)!;
        return [
          o.id,
          {
            contrato: o.contrato === null ? null : centimos(o.contrato),
            presupuestoCoste: centimos(c.presupuestado),
            costeReal: centimos(c.costeReal),
            costeEac: centimos(c.costeEstimadoCierre),
            // La producción ejecutada del ERP: certificaciones a origen en
            // cualquier estado, como la obra en curso y la provisión.
            ejecutada: centimos(c.certificado),
            certificada: certificadas.get(o.id) ?? 0n,
            facturada: centimos(c.facturado),
            cobrada: centimos(c.cobrado),
            terminada: (OBRA_TERMINADA as readonly string[]).includes(o.estado),
          },
        ] as const;
      }),
    );
  }

  /**
   * Certificaciones ya facturadas a origen: la última certificación facturada
   * de cada obra cuya factura se emitió hasta la fecha. No se suman
   * acumulados: cada una ya trae el total a origen.
   */
  private async certificadas(
    ex: DbOrTx,
    ids: readonly string[],
    fecha: string,
  ): Promise<Map<string, bigint>> {
    if (ids.length === 0) return new Map();
    const filas = await ex
      .selectDistinctOn([certifications.projectId], {
        projectId: certifications.projectId,
        total: certifications.cumulativeAmount,
      })
      .from(certifications)
      .innerJoin(invoices, eq(invoices.id, certifications.invoiceId))
      .where(
        and(
          eq(certifications.companyId, this.dbs.getCompanyId()),
          inArray(certifications.projectId, [...ids]),
          eq(certifications.status, 'facturada'),
          isNull(certifications.deletedAt),
          isNull(invoices.deletedAt),
          inArray(invoices.status, [...VENTA_EMITIDA]),
          lte(invoices.issueDate, fecha),
        ),
      )
      .orderBy(certifications.projectId, desc(certifications.seq));
    return new Map(filas.map((f) => [f.projectId, centimos(f.total)]));
  }

  /**
   * CPI y SPI en escala ×10 000. El EVM lee con su propia conexión, fuera de
   * la transacción: sus índices son del momento de la consulta.
   */
  async evm(ids: string[], periodo: string) {
    const m = await this.costes.evmCartera(ids, periodo);
    return new Map(
      ids.map((id) => {
        const i = m.get(id);
        return [id, { cpi: i?.cpi ?? null, spi: i?.spi ?? null }] as const;
      }),
    );
  }

  /** Provisión necesaria según la regla de la obra en curso. */
  async provision(
    ex: DbOrTx,
    obras: readonly ObraFila[],
    m: Map<string, MagnitudesObra65>,
    periodo: string,
  ) {
    const ids = obras.map((o) => o.id);
    const anteriores = new Map<string, string>();
    if (ids.length > 0) {
      const filas = await ex
        .selectDistinctOn([lossProvisions.projectId], {
          projectId: lossProvisions.projectId,
          importe: lossProvisions.requiredProvision,
        })
        .from(lossProvisions)
        .where(
          and(
            eq(lossProvisions.companyId, this.dbs.getCompanyId()),
            inArray(lossProvisions.projectId, ids),
            eq(lossProvisions.status, 'contabilizado'),
            // La anterior es la del último cierre antes del mes pedido.
            sql`${lossProvisions.year} * 100 + ${lossProvisions.month} < ${Number(periodo.replace('-', ''))}`,
          ),
        )
        .orderBy(
          lossProvisions.projectId,
          desc(lossProvisions.year),
          desc(lossProvisions.month),
        );
      for (const f of filas) anteriores.set(f.projectId, f.importe);
    }
    return new Map(
      obras.map((o) => {
        const x = m.get(o.id)!;
        const p = calcularProvisionPerdidas({
          contrato: x.contrato === null ? null : centsToNumeric(x.contrato),
          costeEstimadoCierre: centsToNumeric(x.costeEac),
          produccion: centsToNumeric(x.ejecutada),
          costeReal: centsToNumeric(x.costeReal),
          provisionAnterior: anteriores.get(o.id) ?? '0',
          obraTerminada: x.terminada,
        });
        return [
          o.id,
          {
            necesaria: toCents(p.provisionNecesaria),
            anterior: toCents(p.provisionAnterior),
            ajuste: toCents(p.ajuste),
          },
        ] as const;
      }),
    );
  }

  /**
   * Lo que hoy frena la obra: certificación sin facturar más antigua, cobros
   * vencidos hace más de 90 días, retenciones vencidas y modificados sin
   * resolver. Una factura de varias obras se reparte por su base.
   */
  async atascos(ex: DbOrTx, ids: readonly string[], hoy: string) {
    const vacio = () => ({
      certificacionPendienteDesde: null as string | null,
      cobroVencido: { importe: 0n, desde: null as string | null },
      retencionesVencidas: 0n,
      modificadosPendientes: { numero: 0, importe: 0n },
      retencionesPendientes: 0n,
    });
    const m = new Map(ids.map((id) => [id, vacio()]));
    if (ids.length === 0) return m;
    const companyId = this.dbs.getCompanyId();

    const certs = await ex
      .select({
        projectId: certifications.projectId,
        desde: sql<string>`min(${certifications.certDate})::text`,
      })
      .from(certifications)
      .where(
        and(
          eq(certifications.companyId, companyId),
          inArray(certifications.projectId, [...ids]),
          eq(certifications.status, 'borrador'),
          isNull(certifications.deletedAt),
        ),
      )
      .groupBy(certifications.projectId);
    for (const c of certs)
      m.get(c.projectId)!.certificacionPendienteDesde = c.desde;

    const limiteCobro = addDays(hoy, -UMBRALES_RIESGO_OBRA.diasCobroVencido);
    // Cada vencimiento vivo, con la base de cada obra en su factura (también
    // la de obras ajenas o sin obra), para repartirlo en céntimos exactos.
    const { rows } = await ex.execute<{
      hito: string;
      kind: string;
      vence: string;
      saldo: string;
      project_id: string | null;
      base: string;
    }>(sql`
      with fac as (
        select distinct il.invoice_id
        from invoice_lines il
        join invoices i on i.id = il.invoice_id
        where i.company_id = ${companyId} and i.kind = 'venta'
          and i.status in ('aprobada', 'pagada', 'rectificada')
          and i.deleted_at is null and ${inArray(sql`il.project_id`, [...ids])}
      )
      select pm.id::text as hito, pm.kind::text as kind, pm.due_date::text as vence,
        (pm.amount - pm.settled_amount)::text as saldo, il.project_id,
        sum(il.base_amount)::text as base
      from payment_milestones pm
      join invoice_lines il on il.invoice_id = pm.invoice_id
      where pm.invoice_id in (select invoice_id from fac)
        and pm.company_id = ${companyId} and pm.direction = 'cobro'
        and pm.status = 'previsto'
      group by pm.id, il.project_id
      order by pm.id, il.project_id nulls last`);
    const hitos = new Map<string, typeof rows>();
    for (const r of rows) hitos.set(r.hito, [...(hitos.get(r.hito) ?? []), r]);
    for (const partes of hitos.values()) {
      const { kind, vence, saldo } = partes[0]!;
      const pesos = partes.map((p) => {
        const b = centimos(p.base);
        return b > 0n ? b : 0n;
      });
      if (pesos.every((p) => p === 0n)) continue;
      const importes = repartirCents(centimos(saldo), pesos);
      const vencido = kind === 'retencion' ? vence < hoy : vence < limiteCobro;
      partes.forEach((p, i) => {
        const x = p.project_id ? m.get(p.project_id) : undefined;
        if (!x) return;
        const importe = importes[i]!;
        if (kind === 'retencion') {
          x.retencionesPendientes += importe;
          if (vencido) x.retencionesVencidas += importe;
        } else if (vencido) {
          x.cobroVencido.importe += importe;
          if (!x.cobroVencido.desde || vence < x.cobroVencido.desde)
            x.cobroVencido.desde = vence;
        }
      });
    }

    const mods = await ex
      .select({
        projectId: changeOrders.projectId,
        numero: sql<number>`count(*)::int`,
        importe: sql<string>`coalesce(sum(${changeOrders.importeEstimado}), 0)::text`,
      })
      .from(changeOrders)
      .where(
        and(
          eq(changeOrders.companyId, companyId),
          inArray(changeOrders.projectId, [...ids]),
          inArray(changeOrders.estado, ['borrador', 'enviado_df']),
          isNull(changeOrders.deletedAt),
        ),
      )
      .groupBy(changeOrders.projectId);
    for (const c of mods)
      m.get(c.projectId)!.modificadosPendientes = {
        numero: c.numero,
        importe: centimos(c.importe),
      };
    return m;
  }

  /** Modificados aprobados: informativos, el contrato de la obra no los suma. */
  async modificadosAprobados(ex: DbOrTx, projectId: string): Promise<bigint> {
    const [f] = await ex
      .select({
        importe: sql<string>`coalesce(sum(${changeOrders.importeAprobado}), 0)::text`,
      })
      .from(changeOrders)
      .where(
        and(
          eq(changeOrders.companyId, this.dbs.getCompanyId()),
          eq(changeOrders.projectId, projectId),
          eq(changeOrders.estado, 'aprobado'),
          isNull(changeOrders.deletedAt),
        ),
      );
    return centimos(f?.importe);
  }

  /** Avales que la empresa dio por la obra y siguen vivos. */
  async avalesPendientes(ex: DbOrTx, projectId: string): Promise<bigint> {
    const [f] = await ex
      .select({
        importe: sql<string>`coalesce(sum(${bankGuarantees.outstandingAmount}), 0)::text`,
      })
      .from(bankGuarantees)
      .where(
        and(
          eq(bankGuarantees.companyId, this.dbs.getCompanyId()),
          eq(bankGuarantees.projectId, projectId),
          eq(bankGuarantees.direction, 'emitido'),
          inArray(bankGuarantees.status, ['vigente', 'liberado_parcial']),
        ),
      );
    return centimos(f?.importe);
  }

  /** La entrada de `indicadorRiesgoObra` para una obra. */
  entradaRiesgo(
    x: MagnitudesObra65,
    perfil: PerfilObra | undefined,
    evm: { cpi: bigint | null; spi: bigint | null },
    atasco: Awaited<
      ReturnType<CalculoEconomiaObraService['atascos']>
    > extends Map<string, infer V>
      ? V
      : never,
    provisionNecesaria: bigint,
    hoy: string,
  ): EntradaRiesgoObra {
    const objetivoPresupuesto =
      x.contrato !== null && x.presupuestoCoste > 0n
        ? margenPb(x.contrato - x.presupuestoCoste, x.contrato)
        : null;
    return {
      contrato: x.contrato,
      presupuestoCoste: x.presupuestoCoste,
      costeEac: x.costeEac,
      objetivoPb: perfil?.objetivoMargenPb ?? objetivoPresupuesto,
      cpi: evm.cpi,
      spi: evm.spi,
      certificacionPendienteDesde: atasco.certificacionPendienteDesde,
      cobroVencido: atasco.cobroVencido,
      retencionesVencidas: atasco.retencionesVencidas,
      modificadosPendientes: atasco.modificadosPendientes,
      provisionNecesaria,
      hoy,
    };
  }
}
