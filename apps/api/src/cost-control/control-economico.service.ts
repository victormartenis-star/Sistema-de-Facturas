import { Injectable, NotFoundException } from '@nestjs/common';
import { and, desc, eq, inArray, isNull, sql } from 'drizzle-orm';
import {
  budgetItems,
  budgets,
  certifications,
  changeOrders,
  deliveryNotes,
  invoiceLines,
  invoices,
  partesMaquinaria,
  partesPersonal,
  paymentMilestones,
  projectPhases,
  projects,
  purchaseOrders,
} from '@erp/db';
import {
  computeResumenEconomico,
  pendienteServirPedido,
  round2,
  sumAmounts,
  type InvoiceStatus,
  type PartidaEconomicaInput,
  type ResumenEconomicoDto,
} from '@erp/shared';
import { esPartidaHoja } from '../budgets/partidas-hoja';
import { DbService } from '../db/db.service';

/** Una factura es coste o ingreso desde que se aprueba (emite/conforma). */
const ESTADOS_FIRMES: InvoiceStatus[] = ['aprobada', 'pagada'];

/** Clave de partida en los mapas: `''` = imputado a la obra sin partida. */
const SIN_PARTIDA = '';

export interface ControlEconomicoDto extends ResumenEconomicoDto {
  projectId: string;
  projectCode: string;
  projectName: string;
}

/**
 * Control económico de obra (Fase 3): reúne de la base de datos las cifras
 * de cada partida y del contrato, y delega todo el cálculo en
 * `computeResumenEconomico` (`@erp/shared`, puro y con tests). Ver allí la
 * definición de cada caja (facturado, devengado, partes, pendiente de servir).
 */
@Injectable()
export class ControlEconomicoService {
  constructor(private readonly dbs: DbService) {}

  async get(projectId: string): Promise<ControlEconomicoDto> {
    const project = await this.findProject(projectId);
    const db = this.dbs.db;

    const phases = await db
      .select()
      .from(projectPhases)
      .where(
        and(
          eq(projectPhases.projectId, projectId),
          isNull(projectPhases.deletedAt),
        ),
      )
      .orderBy(projectPhases.code);

    // ── Presupuestado: partidas del presupuesto activo; si no hay, el
    //    presupuesto teórico de cada fase.
    const presupuestado = new Map<string, number>();
    const [activo] = await db
      .select({ id: budgets.id })
      .from(budgets)
      .where(
        and(
          eq(budgets.projectId, projectId),
          eq(budgets.status, 'activo'),
          isNull(budgets.deletedAt),
        ),
      )
      .limit(1);
    if (activo) {
      const rows = await db
        .select({
          phaseId: budgetItems.phaseId,
          total: sql<string>`coalesce(sum(${budgetItems.totalAmount}), 0)`,
        })
        .from(budgetItems)
        // Solo hojas: los capítulos ya acumulan el importe de sus hijas
        .where(and(eq(budgetItems.budgetId, activo.id), esPartidaHoja()))
        .groupBy(budgetItems.phaseId);
      for (const r of rows)
        presupuestado.set(r.phaseId ?? SIN_PARTIDA, Number(r.total));
    } else {
      for (const p of phases)
        presupuestado.set(p.id, Number(p.budgetAmount ?? 0));
    }

    // ── Facturado: compras aprobadas o pagadas, por partida
    const facturado = await this.porPartida(
      db
        .select({
          phaseId: invoiceLines.phaseId,
          total: sql<string>`coalesce(sum(${invoiceLines.baseAmount}), 0)`,
        })
        .from(invoiceLines)
        .innerJoin(invoices, eq(invoiceLines.invoiceId, invoices.id))
        .where(
          and(
            eq(invoiceLines.projectId, projectId),
            eq(invoices.kind, 'compra'),
            inArray(invoices.status, ESTADOS_FIRMES),
            isNull(invoices.deletedAt),
          ),
        )
        .groupBy(invoiceLines.phaseId),
    );

    // ── Devengado: albaranes validados todavía sin factura
    const devengado = await this.porPartida(
      db
        .select({
          phaseId: deliveryNotes.phaseId,
          total: sql<string>`coalesce(sum(${deliveryNotes.amount}), 0)`,
        })
        .from(deliveryNotes)
        .where(
          and(
            eq(deliveryNotes.projectId, projectId),
            eq(deliveryNotes.status, 'validado'),
            isNull(deliveryNotes.deletedAt),
          ),
        )
        .groupBy(deliveryNotes.phaseId),
    );

    // ── Partes de personal y maquinaria
    const personal = await this.porPartida(
      db
        .select({
          phaseId: partesPersonal.phaseId,
          total: sql<string>`coalesce(sum(${partesPersonal.totalCost}), 0)`,
        })
        .from(partesPersonal)
        .where(
          and(
            eq(partesPersonal.projectId, projectId),
            isNull(partesPersonal.deletedAt),
          ),
        )
        .groupBy(partesPersonal.phaseId),
    );
    const maquinaria = await this.porPartida(
      db
        .select({
          phaseId: partesMaquinaria.phaseId,
          total: sql<string>`coalesce(sum(${partesMaquinaria.totalCost}), 0)`,
        })
        .from(partesMaquinaria)
        .where(
          and(
            eq(partesMaquinaria.projectId, projectId),
            isNull(partesMaquinaria.deletedAt),
          ),
        )
        .groupBy(partesMaquinaria.phaseId),
    );

    // ── Pendiente de servir: pedido − recibido (albaranes validados o facturados)
    const pedidos = await db
      .select({
        id: purchaseOrders.id,
        phaseId: purchaseOrders.phaseId,
        amount: purchaseOrders.amount,
        status: purchaseOrders.status,
        recibido: sql<string>`coalesce((
          select sum(${deliveryNotes.amount}) from ${deliveryNotes}
          where ${deliveryNotes.orderId} = ${purchaseOrders.id}
            and ${deliveryNotes.status} in ('validado', 'facturado')
            and ${deliveryNotes.deletedAt} is null
        ), 0)`,
      })
      .from(purchaseOrders)
      .where(
        and(
          eq(purchaseOrders.projectId, projectId),
          isNull(purchaseOrders.deletedAt),
        ),
      );
    const pendienteServir = new Map<string, number>();
    for (const p of pedidos) {
      const k = p.phaseId ?? SIN_PARTIDA;
      pendienteServir.set(
        k,
        sumAmounts([
          pendienteServir.get(k) ?? 0,
          pendienteServirPedido({
            amount: Number(p.amount),
            recibido: Number(p.recibido),
            status: p.status,
          }),
        ]),
      );
    }

    // ── Partidas: todas las fases de la obra, más "sin partida" si tiene algo
    const fuentes = [
      presupuestado,
      facturado,
      devengado,
      personal,
      maquinaria,
      pendienteServir,
    ];
    const partidas: PartidaEconomicaInput[] = phases.map((p) =>
      this.partida(p.id, p.code, p.name, fuentes),
    );
    if (fuentes.some((m) => (m.get(SIN_PARTIDA) ?? 0) !== 0)) {
      partidas.push(this.partida(null, '—', 'Sin partida asignada', fuentes));
    }

    // ── Ingresos: contrato, modificados, certificado, facturado al cliente
    const modificados = await db
      .select({
        aprobado: changeOrders.importeAprobado,
        estimado: changeOrders.importeEstimado,
      })
      .from(changeOrders)
      .where(
        and(
          eq(changeOrders.projectId, projectId),
          eq(changeOrders.estado, 'aprobado'),
          isNull(changeOrders.deletedAt),
        ),
      );
    const [ultimaCert] = await db
      .select({ acumulado: certifications.cumulativeAmount })
      .from(certifications)
      .where(
        and(
          eq(certifications.projectId, projectId),
          isNull(certifications.deletedAt),
        ),
      )
      .orderBy(desc(certifications.seq))
      .limit(1);
    const [ventas] = await db
      .select({
        total: sql<string>`coalesce(sum(${invoiceLines.baseAmount}), 0)`,
      })
      .from(invoiceLines)
      .innerJoin(invoices, eq(invoiceLines.invoiceId, invoices.id))
      .where(
        and(
          eq(invoiceLines.projectId, projectId),
          eq(invoices.kind, 'venta'),
          inArray(invoices.status, ESTADOS_FIRMES),
          isNull(invoices.deletedAt),
        ),
      );

    const tesoreria = await this.tesoreria(projectId);

    return {
      projectId,
      projectCode: project.code,
      projectName: project.name,
      ...computeResumenEconomico({
        contrato: Number(project.contractAmount ?? 0),
        modificadosAprobados: modificados.map((m) =>
          Number(m.aprobado ?? m.estimado),
        ),
        certificado: Number(ultimaCert?.acumulado ?? 0),
        facturadoCliente: Number(ventas?.total ?? 0),
        partidas,
        ...tesoreria,
      }),
    };
  }

  /**
   * Cobros y pagos pendientes y retenciones de garantía de la obra. Un
   * vencimiento cuelga de una factura, y la factura puede repartirse entre
   * varias obras: se atribuye a esta obra la parte proporcional a la base
   * de sus líneas en la factura.
   */
  private async tesoreria(projectId: string) {
    const rows = await this.dbs.db
      .select({
        direction: paymentMilestones.direction,
        kind: paymentMilestones.kind,
        amount: paymentMilestones.amount,
        baseObra: sql<string>`(
          select coalesce(sum(${invoiceLines.baseAmount}), 0) from ${invoiceLines}
          where ${invoiceLines.invoiceId} = ${invoices.id}
            and ${invoiceLines.projectId} = ${projectId}
        )`,
        baseFactura: invoices.baseAmount,
      })
      .from(paymentMilestones)
      .innerJoin(invoices, eq(paymentMilestones.invoiceId, invoices.id))
      .where(
        and(
          eq(paymentMilestones.status, 'previsto'),
          isNull(invoices.deletedAt),
          sql`exists (
            select 1 from ${invoiceLines}
            where ${invoiceLines.invoiceId} = ${invoices.id}
              and ${invoiceLines.projectId} = ${projectId}
          )`,
        ),
      );

    const acc = {
      pendienteCobro: [] as number[],
      pendientePago: [] as number[],
      retencionGarantiaCliente: [] as number[],
      retencionGarantiaProveedores: [] as number[],
    };
    for (const r of rows) {
      const baseFactura = Number(r.baseFactura);
      const parte = baseFactura === 0 ? 1 : Number(r.baseObra) / baseFactura;
      const importe = round2(Number(r.amount) * parte);
      const cobro = r.direction === 'cobro';
      (cobro ? acc.pendienteCobro : acc.pendientePago).push(importe);
      if (r.kind === 'retencion') {
        (cobro
          ? acc.retencionGarantiaCliente
          : acc.retencionGarantiaProveedores
        ).push(importe);
      }
    }
    return {
      pendienteCobro: sumAmounts(acc.pendienteCobro),
      pendientePago: sumAmounts(acc.pendientePago),
      retencionGarantiaCliente: sumAmounts(acc.retencionGarantiaCliente),
      retencionGarantiaProveedores: sumAmounts(
        acc.retencionGarantiaProveedores,
      ),
    };
  }

  private partida(
    phaseId: string | null,
    code: string,
    name: string,
    [presupuestado, facturado, devengado, personal, maquinaria, pendiente]: Map<
      string,
      number
    >[],
  ): PartidaEconomicaInput {
    const k = phaseId ?? SIN_PARTIDA;
    return {
      phaseId,
      code,
      name,
      presupuestado: presupuestado.get(k) ?? 0,
      facturado: facturado.get(k) ?? 0,
      devengado: devengado.get(k) ?? 0,
      partes: sumAmounts([personal.get(k) ?? 0, maquinaria.get(k) ?? 0]),
      pendienteServir: pendiente.get(k) ?? 0,
    };
  }

  private async porPartida(
    query: Promise<{ phaseId: string | null; total: string }[]>,
  ): Promise<Map<string, number>> {
    const rows = await query;
    return new Map(
      rows.map((r) => [r.phaseId ?? SIN_PARTIDA, Number(r.total)]),
    );
  }

  async findProject(projectId: string) {
    const companyId = this.dbs.getCompanyId();
    const allowed = await this.dbs.getObrasAccesibles();
    if (allowed !== null && !allowed.includes(projectId)) {
      throw new NotFoundException('Obra no encontrada');
    }
    const [row] = await this.dbs.db
      .select()
      .from(projects)
      .where(
        and(
          eq(projects.id, projectId),
          eq(projects.companyId, companyId),
          isNull(projects.deletedAt),
        ),
      )
      .limit(1);
    if (!row) throw new NotFoundException('Obra no encontrada');
    return row;
  }
}
