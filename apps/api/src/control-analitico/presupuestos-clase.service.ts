import {
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { and, asc, eq } from 'drizzle-orm';
import {
  costCenterBudgets,
  costCenterClassBudgets,
  costCenters,
  type CostCenterClassBudget,
} from '@erp/db';
import {
  controlPresupuestoPorClase,
  fromCents,
  presupuestoClaseCreateSchema,
  presupuestoClasesQuerySchema,
  presupuestoClaseUpdateSchema,
  presupuestoMensual,
  sumCents,
  toCents,
  type PresupuestoClaseCreateInput,
  type PresupuestoClaseDto,
  type PresupuestoClasesCentroDto,
  type PresupuestoClasesQuery,
  type PresupuestoClasesRealDto,
  type PresupuestoClaseUpdateInput,
} from '@erp/shared';
import { AuditService } from '../audit/audit.service';
import { verificarVersion } from '../common/version';
import { DbService } from '../db/db.service';
import { saldosCentros } from './analitica';
import { centroNoEncontrado } from './centros-coste.service';

const presupuestoNoEncontrado = () =>
  new NotFoundException({
    code: 'COST_CENTER_CLASS_BUDGET_NOT_FOUND',
    message: 'Presupuesto por clase de coste no encontrado',
  });

/** Último día del mes `mes` (1–12) de `anio`, en ISO. */
function finDeMes(anio: number, mes: number): string {
  return new Date(Date.UTC(anio, mes, 0)).toISOString().slice(0, 10);
}

/**
 * Presupuesto por centro y clase de coste (Fase 24, SAP KP06 por clase de
 * coste / Oracle Budgetary Control por cuenta). Es un desglose opcional del
 * presupuesto general del centro (Fase 19), que no cambia: el control
 * compara la suma de clases con él. El real es el del mayor analítico
 * (primario + recibido por repartos vigentes) por cuenta y mes; cada cuenta
 * cae en su clase de prefijo más largo.
 */
@Injectable()
export class PresupuestosClaseService {
  constructor(
    private readonly dbs: DbService,
    private readonly audit: AuditService,
  ) {}

  private ctx() {
    return this.dbs.getContext();
  }

  private dto(b: CostCenterClassBudget): PresupuestoClaseDto {
    return {
      id: b.id,
      centroId: b.costCenterId,
      clase: b.accountPrefix,
      ejercicio: b.year,
      mes: b.month,
      importe: Number(b.amount),
      notas: b.notes,
      version: b.version,
    };
  }

  async listar(
    ejercicio: number,
    centroId?: string,
  ): Promise<PresupuestoClaseDto[]> {
    const filas = await this.dbs.db
      .select()
      .from(costCenterClassBudgets)
      .where(
        and(
          eq(costCenterClassBudgets.companyId, this.ctx().companyId),
          eq(costCenterClassBudgets.year, ejercicio),
          ...(centroId
            ? [eq(costCenterClassBudgets.costCenterId, centroId)]
            : []),
        ),
      )
      .orderBy(
        asc(costCenterClassBudgets.costCenterId),
        asc(costCenterClassBudgets.accountPrefix),
        asc(costCenterClassBudgets.month),
      );
    return filas.map((b) => this.dto(b));
  }

  async crear(
    input: PresupuestoClaseCreateInput,
  ): Promise<PresupuestoClaseDto> {
    const d = presupuestoClaseCreateSchema.parse(input);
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
        .insert(costCenterClassBudgets)
        .values({
          companyId,
          costCenterId: d.centroId,
          year: d.ejercicio,
          month: d.mes,
          accountPrefix: d.clase,
          amount: d.importe.toFixed(2),
          notes: d.notas ?? null,
          createdBy: userId,
        })
        .onConflictDoNothing()
        .returning();
      if (!b) {
        throw new ConflictException({
          code: 'COST_CENTER_CLASS_BUDGET_DUPLICATE',
          message: `Ya hay presupuesto de la clase ${d.clase} para ese centro en ${d.mes === 0 ? 'el año' : `el mes ${d.mes}`} de ${d.ejercicio}: modifícalo`,
        });
      }
      await this.audit.registrar(tx, {
        entityType: 'cost_center_class_budget',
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
    input: PresupuestoClaseUpdateInput,
    version?: number,
  ): Promise<PresupuestoClaseDto> {
    const d = presupuestoClaseUpdateSchema.parse(input);
    const companyId = this.ctx().companyId;
    const nuevo = await this.dbs.db.transaction(async (tx) => {
      const [actual] = await tx
        .select()
        .from(costCenterClassBudgets)
        .where(
          and(
            eq(costCenterClassBudgets.id, id),
            eq(costCenterClassBudgets.companyId, companyId),
          ),
        )
        .for('update');
      if (!actual) throw presupuestoNoEncontrado();
      verificarVersion(actual.version, version);
      const [n] = await tx
        .update(costCenterClassBudgets)
        .set({
          amount: d.importe.toFixed(2),
          ...(d.notas !== undefined && { notes: d.notas ?? null }),
          version: actual.version + 1,
          updatedAt: new Date(),
        })
        .where(eq(costCenterClassBudgets.id, id))
        .returning();
      await this.audit.registrar(tx, {
        entityType: 'cost_center_class_budget',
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
   * Real frente a presupuesto por centro y clase de coste, de enero a
   * `mesHasta` (`controlPresupuestoPorClase`, BigInt). Solo centros con
   * clases presupuestadas (o el pedido con `centroId`).
   */
  async control(
    input: PresupuestoClasesQuery,
  ): Promise<PresupuestoClasesRealDto> {
    const q = presupuestoClasesQuerySchema.parse(input);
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
    const clases = await this.listar(q.ejercicio, q.centroId);
    const conClases = centros.filter(
      (c) => q.centroId || clases.some((p) => p.centroId === c.id),
    );
    if (conClases.length === 0) {
      return {
        ejercicio: q.ejercicio,
        mesHasta: q.mesHasta,
        umbralAlertaPct: q.umbralAlertaPct,
        centros: [],
      };
    }
    const generales = await this.dbs.db
      .select()
      .from(costCenterBudgets)
      .where(
        and(
          eq(costCenterBudgets.companyId, companyId),
          eq(costCenterBudgets.year, q.ejercicio),
        ),
      );
    // Real por centro, cuenta y mes (primario + recibido).
    const real = new Map<string, Map<string, bigint[]>>();
    for (let mes = 1; mes <= q.mesHasta; mes++) {
      const saldos = await saldosCentros(
        this.dbs.db,
        companyId,
        {
          desde: `${q.ejercicio}-${String(mes).padStart(2, '0')}-01`,
          hasta: finDeMes(q.ejercicio, mes),
        },
        conClases.map((c) => c.id),
      );
      for (const s of saldos) {
        const porCuenta = real.get(s.centroId) ?? new Map<string, bigint[]>();
        for (const c of s.porCuenta) {
          const serie = porCuenta.get(c.cuenta) ?? Array<bigint>(12).fill(0n);
          serie[mes - 1] = toCents(c.primario) + toCents(c.recibido);
          porCuenta.set(c.cuenta, serie);
        }
        real.set(s.centroId, porCuenta);
      }
    }
    const filas: PresupuestoClasesCentroDto[] = conClases.map((c) => {
      const propias = clases.filter((p) => p.centroId === c.id);
      const codigos = [...new Set(propias.map((p) => p.clase))].sort();
      const general = generales.filter((g) => g.costCenterId === c.id);
      let presupuestoCentro: number | null = null;
      if (general.length > 0) {
        const plan = presupuestoMensual({
          anual: general.find((g) => g.month === 0)?.amount ?? null,
          mensual: Array.from(
            { length: 12 },
            (_, i) => general.find((g) => g.month === i + 1)?.amount ?? null,
          ),
        });
        presupuestoCentro = fromCents(
          sumCents(plan.meses.slice(0, q.mesHasta).map((m) => toCents(m))),
        );
      }
      const calculo = controlPresupuestoPorClase({
        clases: codigos.map((clase) => {
          const de = propias.filter((p) => p.clase === clase);
          return {
            clase,
            anual: de.find((p) => p.mes === 0)?.importe ?? null,
            mensual: Array.from(
              { length: 12 },
              (_, i) => de.find((p) => p.mes === i + 1)?.importe ?? null,
            ),
          };
        }),
        realPorCuenta: [...(real.get(c.id) ?? new Map<string, bigint[]>())].map(
          ([cuenta, meses]) => ({
            cuenta,
            meses: meses.map((m) => fromCents(m)),
          }),
        ),
        mesHasta: q.mesHasta,
        umbralAlertaPct: q.umbralAlertaPct,
        presupuestoCentro,
      });
      return { centroId: c.id, codigo: c.codigo, nombre: c.nombre, ...calculo };
    });
    return {
      ejercicio: q.ejercicio,
      mesHasta: q.mesHasta,
      umbralAlertaPct: q.umbralAlertaPct,
      centros: filas,
    };
  }
}
