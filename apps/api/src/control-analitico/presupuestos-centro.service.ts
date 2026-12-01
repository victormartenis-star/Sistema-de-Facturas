import {
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { and, asc, eq } from 'drizzle-orm';
import { costCenterBudgets, costCenters, type CostCenterBudget } from '@erp/db';
import {
  evaluarPresupuesto,
  fromCents,
  presupuestoCentroCreateSchema,
  presupuestoCentroUpdateSchema,
  presupuestoCentrosQuerySchema,
  presupuestoMensual,
  sumCents,
  toCents,
  type PresupuestoCentroCreateInput,
  type PresupuestoCentroDto,
  type PresupuestoCentroRealDto,
  type PresupuestoCentrosQuery,
  type PresupuestoCentrosRealDto,
  type PresupuestoCentroUpdateInput,
} from '@erp/shared';
import { AuditService } from '../audit/audit.service';
import { verificarVersion } from '../common/version';
import { DbService } from '../db/db.service';
import { saldosCentros } from './analitica';
import { centroNoEncontrado } from './centros-coste.service';

const presupuestoNoEncontrado = () =>
  new NotFoundException({
    code: 'COST_CENTER_BUDGET_NOT_FOUND',
    message: 'Presupuesto del centro no encontrado',
  });

/** Último día del mes `mes` (1–12) de `anio`, en ISO. */
function finDeMes(anio: number, mes: number): string {
  const d = new Date(Date.UTC(anio, mes, 0));
  return d.toISOString().slice(0, 10);
}

/**
 * Presupuesto por centro de coste (SAP KP06 / Oracle Budgetary Control):
 * importes anuales (mes 0) y mensuales, y control real frente a presupuesto.
 * El real de un centro en un mes es su coste primario más lo recibido por
 * repartos vigentes (mismo mayor analítico que los saldos de centros); lo
 * repartido se informa aparte.
 */
@Injectable()
export class PresupuestosCentroService {
  constructor(
    private readonly dbs: DbService,
    private readonly audit: AuditService,
  ) {}

  private ctx() {
    return this.dbs.getContext();
  }

  private dto(b: CostCenterBudget): PresupuestoCentroDto {
    return {
      id: b.id,
      centroId: b.costCenterId,
      ejercicio: b.year,
      mes: b.month,
      importe: Number(b.amount),
      notas: b.notes,
      version: b.version,
    };
  }

  async listar(ejercicio: number): Promise<PresupuestoCentroDto[]> {
    const filas = await this.dbs.db
      .select()
      .from(costCenterBudgets)
      .where(
        and(
          eq(costCenterBudgets.companyId, this.ctx().companyId),
          eq(costCenterBudgets.year, ejercicio),
        ),
      )
      .orderBy(
        asc(costCenterBudgets.costCenterId),
        asc(costCenterBudgets.month),
      );
    return filas.map((b) => this.dto(b));
  }

  async crear(
    input: PresupuestoCentroCreateInput,
  ): Promise<PresupuestoCentroDto> {
    const d = presupuestoCentroCreateSchema.parse(input);
    const { companyId, userId } = this.ctx();
    const nuevo = await this.dbs.db.transaction(async (tx) => {
      const [centro] = await tx
        .select({ id: costCenters.id })
        .from(costCenters)
        .where(
          and(
            eq(costCenters.id, d.centroId),
            eq(costCenters.companyId, companyId),
          ),
        );
      if (!centro) throw centroNoEncontrado();
      const [b] = await tx
        .insert(costCenterBudgets)
        .values({
          companyId,
          costCenterId: d.centroId,
          year: d.ejercicio,
          month: d.mes,
          amount: d.importe.toFixed(2),
          notes: d.notas ?? null,
          createdBy: userId,
        })
        .onConflictDoNothing()
        .returning();
      if (!b) {
        throw new ConflictException({
          code: 'COST_CENTER_BUDGET_DUPLICATE',
          message: `Ya hay presupuesto para ese centro en ${d.mes === 0 ? 'el año' : `el mes ${d.mes}`} de ${d.ejercicio}: modifícalo`,
        });
      }
      await this.audit.registrar(tx, {
        entityType: 'cost_center_budget',
        entityId: b.id,
        action: 'create',
        newData: b,
      });
      return b;
    });
    return this.dto(nuevo);
  }

  async actualizar(
    id: string,
    input: PresupuestoCentroUpdateInput,
    version?: number,
  ): Promise<PresupuestoCentroDto> {
    const d = presupuestoCentroUpdateSchema.parse(input);
    const companyId = this.ctx().companyId;
    const nuevo = await this.dbs.db.transaction(async (tx) => {
      const [actual] = await tx
        .select()
        .from(costCenterBudgets)
        .where(
          and(
            eq(costCenterBudgets.id, id),
            eq(costCenterBudgets.companyId, companyId),
          ),
        )
        .for('update');
      if (!actual) throw presupuestoNoEncontrado();
      verificarVersion(actual.version, version);
      const [n] = await tx
        .update(costCenterBudgets)
        .set({
          amount: d.importe.toFixed(2),
          ...(d.notas !== undefined && { notes: d.notas ?? null }),
          version: actual.version + 1,
          updatedAt: new Date(),
        })
        .where(eq(costCenterBudgets.id, id))
        .returning();
      await this.audit.registrar(tx, {
        entityType: 'cost_center_budget',
        entityId: id,
        action: 'update',
        oldData: {
          importe: actual.amount,
          notas: actual.notes,
          version: actual.version,
        },
        newData: { importe: n.amount, notas: n.notes, version: n.version },
      });
      return n;
    });
    return this.dto(nuevo);
  }

  /**
   * Real frente a presupuesto por centro, de enero a `mesHasta`, con serie
   * mensual, desviación y semáforo (`evaluarPresupuesto`, BigInt).
   */
  async control(
    input: PresupuestoCentrosQuery,
  ): Promise<PresupuestoCentrosRealDto> {
    const q = presupuestoCentrosQuerySchema.parse(input);
    const companyId = this.ctx().companyId;
    const centros = await this.dbs.db
      .select({
        id: costCenters.id,
        codigo: costCenters.code,
        nombre: costCenters.name,
      })
      .from(costCenters)
      .where(
        and(
          eq(costCenters.companyId, companyId),
          ...(q.centroId ? [eq(costCenters.id, q.centroId)] : []),
        ),
      )
      .orderBy(asc(costCenters.code));
    if (q.centroId && centros.length === 0) throw centroNoEncontrado();
    const presupuestos = await this.listar(q.ejercicio);
    // Real por mes: primario + recibido; repartido aparte.
    const reales = new Map<string, bigint[]>();
    const repartidos = new Map<string, bigint>();
    for (let mes = 1; mes <= q.mesHasta; mes++) {
      const saldos = await saldosCentros(
        this.dbs.db,
        companyId,
        {
          desde: `${q.ejercicio}-${String(mes).padStart(2, '0')}-01`,
          hasta: finDeMes(q.ejercicio, mes),
        },
        centros.map((c) => c.id),
      );
      for (const s of saldos) {
        const serie = reales.get(s.centroId) ?? Array<bigint>(12).fill(0n);
        serie[mes - 1] = toCents(s.primario) + toCents(s.recibido);
        reales.set(s.centroId, serie);
        repartidos.set(
          s.centroId,
          (repartidos.get(s.centroId) ?? 0n) + toCents(s.repartido),
        );
      }
    }
    const filas: PresupuestoCentroRealDto[] = [];
    for (const c of centros) {
      const propios = presupuestos.filter((p) => p.centroId === c.id);
      const anual = propios.find((p) => p.mes === 0)?.importe ?? null;
      const mensual = Array.from(
        { length: 12 },
        (_, i) => propios.find((p) => p.mes === i + 1)?.importe ?? null,
      );
      const plan = presupuestoMensual({ anual, mensual });
      const real = reales.get(c.id) ?? Array<bigint>(12).fill(0n);
      const tieneAlgo =
        propios.length > 0 ||
        real.some((v) => v !== 0n) ||
        (repartidos.get(c.id) ?? 0n) !== 0n;
      if (!tieneAlgo && !q.centroId) continue;
      const meses = Array.from({ length: q.mesHasta }, (_, i) => {
        const pres = toCents(plan.meses[i]);
        return {
          mes: i + 1,
          presupuesto: fromCents(pres),
          real: fromCents(real[i]),
          desviacion: fromCents(real[i] - pres),
        };
      });
      const presPeriodo = sumCents(meses.map((m) => toCents(m.presupuesto)));
      const realPeriodo = sumCents(real.slice(0, q.mesHasta));
      filas.push({
        centroId: c.id,
        codigo: c.codigo,
        nombre: c.nombre,
        presupuestoAnual: plan.total,
        repartido: fromCents(repartidos.get(c.id) ?? 0n),
        descuadreAnual: plan.descuadreAnual,
        meses,
        ...evaluarPresupuesto({
          presupuesto: fromCents(presPeriodo),
          real: fromCents(realPeriodo),
          umbralAlertaPct: q.umbralAlertaPct,
        }),
      });
    }
    const total = (f: (x: PresupuestoCentroRealDto) => number) =>
      fromCents(sumCents(filas.map((x) => toCents(f(x)))));
    return {
      ejercicio: q.ejercicio,
      mesHasta: q.mesHasta,
      umbralAlertaPct: q.umbralAlertaPct,
      centros: filas,
      totales: {
        presupuestoAnual: total((x) => x.presupuestoAnual),
        ...evaluarPresupuesto({
          presupuesto: total((x) => x.presupuesto),
          real: total((x) => x.real),
          umbralAlertaPct: q.umbralAlertaPct,
        }),
      },
    };
  }
}
