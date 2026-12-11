import {
  ConflictException,
  ForbiddenException,
  HttpException,
  Injectable,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { and, asc, eq, inArray, isNull, lte, sql } from 'drizzle-orm';
import {
  bankTransactions,
  closeChecklistItems,
  fiscalPeriods,
  fixedAssetDepreciations,
  fixedAssets,
  sepaRemittances,
  stockItems,
  users,
  type CloseChecklistItem,
  type DbOrTx,
  type Tx,
} from '@erp/db';
import {
  CONTROLES_VOLATILES_CIERRE,
  TAREAS_CIERRE,
  reverificarCierre,
  type PoliticaCierreDto,
  type PoliticaCierreInput,
  clavePeriodo,
  cuadroAmortizacion,
  evaluarCierre,
  firmaTareaCierreSchema,
  fromCents,
  limitesPeriodo,
  resumenDescuadreAsientos,
  sumCents,
  toCents,
  type AuditIntegrityReportDto,
  type CockpitCierreDto,
  type ControlAutomaticoDto,
  type DefinicionTareaCierre,
  type FirmaCierreDto,
  type FirmaTareaCierreInput,
  type ResumenCierreEjercicioDto,
  type TareaCierreDto,
  ROLES_DIRECCION,
  tieneRol,
} from '@erp/shared';
import { AuditIntegrityService } from '../audit/audit-integrity.service';
import { AuditService } from '../audit/audit.service';
import { exigirVersionActivo, verificarVersion } from '../common/version';
import { ConciliacionCierreService } from '../contabilidad/conciliacion-cierre.service';
import { ContabilidadService } from '../contabilidad/contabilidad.service';
import { saldosCentros } from '../control-analitico/analitica';
import { DbService } from '../db/db.service';
import { CierreMensualService } from './cierre-mensual.service';

interface Periodo {
  ejercicio: number;
  mes: number;
  desde: string;
  hasta: string;
  anterior: { ejercicio: number; mes: number };
}

const ok = (detalle: string): ControlAutomaticoDto => ({
  estado: 'ok',
  detalle,
  incidencias: 0,
  importe: null,
});

/**
 * Financial Close Cockpit: checklist de cierre mensual por sociedad con los
 * controles automáticos (calculados en vivo, salvo la cadena de auditoría,
 * que se verifica bajo demanda por su coste), firmas con evidencia y
 * excepciones justificadas. Solo se cierra el periodo sin bloqueos; el
 * cierre lo hace la misma regla de contabilidad (`cambiarEstadoPeriodo`).
 */
@Injectable()
export class CierreService {
  constructor(
    private readonly dbs: DbService,
    private readonly audit: AuditService,
    private readonly integridad: AuditIntegrityService,
    private readonly conciliacion: ConciliacionCierreService,
    private readonly contabilidad: ContabilidadService,
    private readonly cierreMensual: CierreMensualService,
  ) {}

  private ctx() {
    return this.dbs.getContext();
  }

  private periodo(ejercicio: number, mes: number): Periodo {
    if (ejercicio < 2000 || ejercicio > 2100) {
      throw new UnprocessableEntityException({
        code: 'CLOSE_PERIOD_INVALID',
        message: 'Periodo no válido: ejercicio 2000-2100 y mes 1-12',
      });
    }
    try {
      return { ejercicio, mes, ...limitesPeriodo(ejercicio, mes) };
    } catch {
      throw new UnprocessableEntityException({
        code: 'CLOSE_PERIOD_INVALID',
        message: 'Periodo no válido: ejercicio 2000-2100 y mes 1-12',
      });
    }
  }

  private definicion(codigo: string): DefinicionTareaCierre {
    const d = TAREAS_CIERRE.find((t) => t.codigo === codigo);
    if (!d) {
      throw new NotFoundException({
        code: 'CLOSE_TASK_UNKNOWN',
        message: `No existe la tarea de cierre «${codigo}»`,
      });
    }
    return d;
  }

  /* ───────────────────────── controles automáticos ───────────────────────── */

  private async periodoAnterior(
    p: Periodo,
    ex: DbOrTx = this.dbs.db,
  ): Promise<ControlAutomaticoDto> {
    const companyId = this.ctx().companyId;
    const [prev] = await ex
      .select({ estado: fiscalPeriods.status })
      .from(fiscalPeriods)
      .where(
        and(
          eq(fiscalPeriods.companyId, companyId),
          eq(fiscalPeriods.year, p.anterior.ejercicio),
          eq(fiscalPeriods.month, p.anterior.mes),
        ),
      );
    const etiqueta = `${p.anterior.mes}/${p.anterior.ejercicio}`;
    if (prev?.estado === 'cerrado')
      return ok(`El periodo ${etiqueta} está cerrado`);
    const r = await ex.execute(sql`
      select exists (select 1 from journal_entries je
        where je.company_id = ${companyId} and je.entry_date < ${p.desde}) as hay`);
    const hay = (r.rows[0] as { hay: boolean }).hay;
    return hay
      ? {
          estado: 'pendiente',
          detalle: `El periodo ${etiqueta} tiene movimientos y sigue abierto`,
          incidencias: 1,
          importe: null,
        }
      : ok('Sin movimientos anteriores');
  }

  private async interfaz(
    p: Periodo,
    ex: DbOrTx = this.dbs.db,
  ): Promise<ControlAutomaticoDto> {
    const companyId = this.ctx().companyId;
    const r = await ex.execute(sql`
      select count(*)::int as n, coalesce(sum(i.base_amount), 0)::text as importe
      from invoices i
      where i.company_id = ${companyId} and i.deleted_at is null
        and i.status in ('aprobada', 'pagada', 'rectificada')
        and i.issue_date <= ${p.hasta}
        and not exists (select 1 from journal_entries je
          where je.company_id = ${companyId}
            and je.source in ('factura_venta', 'factura_compra')
            and je.source_id = i.id and je.status = 'contabilizado'
            and je.reverses_id is null)`);
    const f = r.rows[0] as { n: number; importe: string };
    return f.n === 0
      ? ok('Todas las facturas hasta fin de mes tienen asiento')
      : {
          estado: 'pendiente',
          detalle: `${f.n} factura(s) sin contabilizar: ejecuta la interfaz contable`,
          incidencias: f.n,
          importe: fromCents(toCents(f.importe)),
        };
  }

  private async asientos(
    p: Periodo,
    ex: DbOrTx = this.dbs.db,
  ): Promise<ControlAutomaticoDto> {
    const r = await ex.execute(sql`
      select coalesce(sum(jl.debit), 0)::text as debe, coalesce(sum(jl.credit), 0)::text as haber
      from journal_entries je join journal_entry_lines jl on jl.entry_id = je.id
      where je.company_id = ${this.ctx().companyId}
        and je.entry_date between ${p.desde} and ${p.hasta}
      group by je.id
      having sum(jl.debit) <> sum(jl.credit)`);
    const res = resumenDescuadreAsientos(
      r.rows as { debe: string; haber: string }[],
    );
    return res.asientos === 0
      ? ok('Debe = haber en todos los asientos del periodo')
      : {
          estado: 'error',
          detalle: `${res.asientos} asiento(s) descuadrado(s)`,
          incidencias: res.asientos,
          importe: res.importe,
        };
  }

  private async amortizacion(
    p: Periodo,
    ex: DbOrTx = this.dbs.db,
  ): Promise<ControlAutomaticoDto> {
    const companyId = this.ctx().companyId;
    const activos = await ex
      .select()
      .from(fixedAssets)
      .where(
        and(
          eq(fixedAssets.companyId, companyId),
          eq(fixedAssets.status, 'activo'),
          lte(fixedAssets.startDate, p.hasta),
        ),
      );
    if (activos.length === 0) return ok('Sin activos en uso');
    const hechas = await ex
      .select({
        assetId: fixedAssetDepreciations.assetId,
        year: fixedAssetDepreciations.year,
        month: fixedAssetDepreciations.month,
      })
      .from(fixedAssetDepreciations)
      .where(
        and(
          eq(fixedAssetDepreciations.companyId, companyId),
          inArray(
            fixedAssetDepreciations.assetId,
            activos.map((a) => a.id),
          ),
        ),
      );
    const ya = new Set(
      hechas.map((h) => `${h.assetId}|${clavePeriodo(h.year, h.month)}`),
    );
    const limite = clavePeriodo(p.ejercicio, p.mes);
    let pendientes = 0;
    const importes: bigint[] = [];
    for (const a of activos) {
      for (const c of cuadroAmortizacion({
        coste: a.cost,
        residual: a.residualValue,
        vidaMeses: a.usefulLifeMonths,
        inicio: a.startDate,
      })) {
        const clave = clavePeriodo(c.ejercicio, c.mes);
        if (clave > limite) break;
        if (c.cuota > 0 && !ya.has(`${a.id}|${clave}`)) {
          pendientes += 1;
          importes.push(toCents(c.cuota));
        }
      }
    }
    return pendientes === 0
      ? ok('Cuotas de amortización contabilizadas hasta el mes')
      : {
          estado: 'pendiente',
          detalle: `${pendientes} cuota(s) de amortización sin contabilizar hasta el mes`,
          incidencias: pendientes,
          importe: fromCents(sumCents(importes)),
        };
  }

  private async auxiliares(p: Periodo): Promise<ControlAutomaticoDto> {
    // La conciliación no admite fechas futuras: un mes en curso, a hoy.
    const hoy = new Date().toISOString().slice(0, 10);
    const corte = p.hasta > hoy ? hoy : p.hasta;
    if (corte < p.desde) return ok('Periodo futuro: nada que conciliar');
    const c = await this.conciliacion.consultar(corte);
    if (c.cuadra) return ok(`Auxiliares y mayor cuadran a ${corte}`);
    const descuadre = sumCents(
      c.partidas
        .filter((x) => !x.cuadra)
        .map((x) => {
          const d = toCents(x.diferencia);
          return d < 0n ? -d : d;
        }),
    );
    return {
      estado: 'error',
      detalle: `Descuadres en: ${c.partidas
        .filter((x) => !x.cuadra)
        .map((x) => x.etiqueta)
        .join('; ')}`,
      incidencias: c.descuadres,
      importe: fromCents(descuadre),
    };
  }

  private async extractos(
    p: Periodo,
    ex: DbOrTx = this.dbs.db,
  ): Promise<ControlAutomaticoDto> {
    const [f] = await ex
      .select({
        n: sql<number>`count(*)::int`,
        importe: sql<string>`coalesce(sum(abs(${bankTransactions.amount})), 0)::text`,
      })
      .from(bankTransactions)
      .where(
        and(
          eq(bankTransactions.companyId, this.ctx().companyId),
          lte(bankTransactions.transactionDate, p.hasta),
          isNull(bankTransactions.reconciledAt),
        ),
      );
    return f.n === 0
      ? ok('Sin movimientos de extracto pendientes')
      : {
          estado: 'pendiente',
          detalle: `${f.n} movimiento(s) bancario(s) sin conciliar hasta fin de mes`,
          incidencias: f.n,
          importe: fromCents(toCents(f.importe)),
        };
  }

  private async remesas(p: Periodo): Promise<ControlAutomaticoDto> {
    const [f] = await this.dbs.db
      .select({
        n: sql<number>`count(*)::int`,
        importe: sql<string>`coalesce(sum(${sepaRemittances.totalAmount}), 0)::text`,
      })
      .from(sepaRemittances)
      .where(
        and(
          eq(sepaRemittances.companyId, this.ctx().companyId),
          eq(sepaRemittances.status, 'generada'),
          lte(sepaRemittances.executionDate, p.hasta),
        ),
      );
    return f.n === 0
      ? ok('Sin remesas generadas pendientes de remitir')
      : {
          estado: 'aviso',
          detalle: `${f.n} remesa(s) generada(s) sin remitir`,
          incidencias: f.n,
          importe: fromCents(toCents(f.importe)),
        };
  }

  private async stock(ex: DbOrTx = this.dbs.db): Promise<ControlAutomaticoDto> {
    const [f] = await ex
      .select({ n: sql<number>`count(*)::int` })
      .from(stockItems)
      .where(
        and(
          eq(stockItems.companyId, this.ctx().companyId),
          sql`${stockItems.quantity} < 0`,
        ),
      );
    return f.n === 0
      ? ok('Sin existencias negativas')
      : {
          estado: 'error',
          detalle: `${f.n} artículo(s) con stock negativo`,
          incidencias: f.n,
          importe: null,
        };
  }

  private async repartos(p: Periodo): Promise<ControlAutomaticoDto> {
    const saldos = await saldosCentros(this.dbs.db, this.ctx().companyId, {
      desde: p.desde,
      hasta: p.hasta,
    });
    if (saldos.length === 0) return ok('Sin centros de coste');
    const pendientes = saldos.filter((s) => toCents(s.saldo) !== 0n);
    return pendientes.length === 0
      ? ok('Centros de coste sin saldo pendiente de repartir')
      : {
          estado: 'aviso',
          detalle: `Pendiente de repartir: ${pendientes.map((s) => s.codigo).join(', ')}`,
          incidencias: pendientes.length,
          importe: fromCents(sumCents(pendientes.map((s) => toCents(s.saldo)))),
        };
  }

  private cadena(fila: CloseChecklistItem | undefined): ControlAutomaticoDto {
    const r = fila?.autoResult as
      | { integra: boolean; entradasVerificadas: number; detalle?: string }
      | undefined;
    if (!r || !fila?.verifiedAt) {
      return {
        estado: 'pendiente',
        detalle: 'Sin verificar: un admin debe ejecutar la verificación',
        incidencias: 0,
        importe: null,
        verificadoEn: null,
      };
    }
    return {
      estado: r.integra ? 'ok' : 'error',
      detalle: r.integra
        ? `${r.entradasVerificadas} entradas verificadas`
        : (r.detalle ?? 'Cadena rota'),
      incidencias: r.integra ? 0 : 1,
      importe: null,
      verificadoEn: fila.verifiedAt.toISOString(),
    };
  }

  private async control(
    codigo: string,
    p: Periodo,
    filas: Map<string, CloseChecklistItem>,
  ): Promise<ControlAutomaticoDto | null> {
    switch (codigo) {
      case 'periodo_anterior':
        return this.periodoAnterior(p);
      case 'interfaz_contable':
        return this.interfaz(p);
      case 'asientos_cuadrados':
        return this.asientos(p);
      case 'amortizacion':
        return this.amortizacion(p);
      case 'conciliacion_auxiliares':
        return this.auxiliares(p);
      case 'extractos_bancarios':
        return this.extractos(p);
      case 'remesas':
        return this.remesas(p);
      case 'stock_negativo':
        return this.stock();
      case 'repartos_analiticos':
        return this.repartos(p);
      case 'cadena_auditoria':
        return this.cadena(filas.get(codigo));
      default:
        return this.cierreMensual.controlPrevio(codigo, p);
    }
  }

  /* ────────────────────────────── cockpit ────────────────────────────── */

  private async filas(p: Periodo): Promise<Map<string, CloseChecklistItem>> {
    const filas = await this.dbs.db
      .select()
      .from(closeChecklistItems)
      .where(
        and(
          eq(closeChecklistItems.companyId, this.ctx().companyId),
          eq(closeChecklistItems.year, p.ejercicio),
          eq(closeChecklistItems.month, p.mes),
        ),
      );
    return new Map(filas.map((f) => [f.taskCode, f]));
  }

  private async estadoPeriodo(p: Periodo) {
    const [f] = await this.dbs.db
      .select({
        estado: fiscalPeriods.status,
        cerradoEn: fiscalPeriods.closedAt,
        cerradoPor: fiscalPeriods.closedBy,
        version: fiscalPeriods.version,
      })
      .from(fiscalPeriods)
      .where(
        and(
          eq(fiscalPeriods.companyId, this.ctx().companyId),
          eq(fiscalPeriods.year, p.ejercicio),
          eq(fiscalPeriods.month, p.mes),
        ),
      );
    return {
      estado: (f?.estado ?? 'abierto') as 'abierto' | 'cerrado',
      cerradoEn: f?.cerradoEn?.toISOString() ?? null,
      cerradoPor: f?.cerradoPor ?? null,
      version: f?.version ?? 0,
    };
  }

  private async calcular(p: Periodo): Promise<CockpitCierreDto> {
    const [filas, periodo] = await Promise.all([
      this.filas(p),
      this.estadoPeriodo(p),
    ]);
    // Secuencial: los controles comparten el pool y evitan picos de conexiones.
    const autos: (ControlAutomaticoDto | null)[] = [];
    for (const t of TAREAS_CIERRE) {
      autos.push(
        t.tipo === 'automatica' ? await this.control(t.codigo, p, filas) : null,
      );
    }
    const firmantes = [
      ...new Set(
        [...filas.values()]
          .map((f) => f.signedBy)
          .filter((x): x is string => !!x),
      ),
    ];
    const nombres = new Map(
      firmantes.length === 0
        ? []
        : (
            await this.dbs.db
              .select({ id: users.id, nombre: users.fullName })
              .from(users)
              .where(inArray(users.id, firmantes))
          ).map((u) => [u.id, u.nombre]),
    );
    const firmaDe = (codigo: string): FirmaCierreDto | null => {
      const f = filas.get(codigo);
      if (!f?.status || !f.signedAt) return null;
      return {
        estado: f.status as 'completada' | 'no_aplica',
        evidencia: f.evidence ?? '',
        referencia: f.reference,
        firmadoPor: f.signedBy,
        firmadoPorNombre: f.signedBy ? (nombres.get(f.signedBy) ?? null) : null,
        firmadoEn: f.signedAt.toISOString(),
      };
    };
    const obligatoria = (t: DefinicionTareaCierre) =>
      t.obligatoria === 'anual' ? p.mes === 12 : t.obligatoria;
    const evaluacion = evaluarCierre({
      periodoCerrado: periodo.estado === 'cerrado',
      tareas: TAREAS_CIERRE.map((t, i) => ({
        codigo: t.codigo,
        tipo: t.tipo,
        obligatoria: obligatoria(t),
        admiteExcepcion: t.admiteExcepcion,
        automatico: autos[i],
        firma: firmaDe(t.codigo),
      })),
    });
    const tareas: TareaCierreDto[] = TAREAS_CIERRE.map((t, i) => ({
      codigo: t.codigo,
      etiqueta: t.etiqueta,
      descripcion: t.descripcion,
      tipo: t.tipo,
      obligatoria: obligatoria(t),
      admiteExcepcion: t.admiteExcepcion,
      soloDireccion: Boolean(t.soloDireccion),
      automatico: autos[i],
      firma: firmaDe(t.codigo),
      satisfecha: evaluacion.tareas[i].satisfecha,
      motivo: evaluacion.tareas[i].motivo,
      version: filas.get(t.codigo)?.version ?? 0,
    }));
    return {
      ejercicio: p.ejercicio,
      mes: p.mes,
      desde: p.desde,
      hasta: p.hasta,
      generadoEn: new Date().toISOString(),
      periodo,
      estado: evaluacion.estado,
      progresoPct: evaluacion.progresoPct,
      bloqueos: evaluacion.bloqueos,
      avisos: evaluacion.avisos,
      tareas,
    };
  }

  async cockpit(ejercicio: number, mes: number): Promise<CockpitCierreDto> {
    return this.calcular(this.periodo(ejercicio, mes));
  }

  async resumen(ejercicio: number): Promise<ResumenCierreEjercicioDto> {
    this.periodo(ejercicio, 1);
    const companyId = this.ctx().companyId;
    const [periodos, firmas] = await Promise.all([
      this.dbs.db
        .select()
        .from(fiscalPeriods)
        .where(
          and(
            eq(fiscalPeriods.companyId, companyId),
            eq(fiscalPeriods.year, ejercicio),
          ),
        ),
      this.dbs.db
        .select({
          mes: closeChecklistItems.month,
          n: sql<number>`count(*) filter (where ${closeChecklistItems.status} is not null)::int`,
        })
        .from(closeChecklistItems)
        .where(
          and(
            eq(closeChecklistItems.companyId, companyId),
            eq(closeChecklistItems.year, ejercicio),
          ),
        )
        .groupBy(closeChecklistItems.month)
        .orderBy(asc(closeChecklistItems.month)),
    ]);
    return {
      ejercicio,
      meses: Array.from({ length: 12 }, (_, i) => {
        const pe = periodos.find((x) => x.month === i + 1);
        return {
          mes: i + 1,
          estado: (pe?.status ?? 'abierto') as 'abierto' | 'cerrado',
          cerradoEn: pe?.closedAt?.toISOString() ?? null,
          firmas: firmas.find((f) => f.mes === i + 1)?.n ?? 0,
        };
      }),
    };
  }

  /* ─────────────────────────── firmas y cierre ─────────────────────────── */

  private async bloquear(tx: Tx, p: Periodo) {
    await tx.execute(
      sql`select pg_advisory_xact_lock(hashtext(${`cierre:${this.ctx().companyId}:${p.ejercicio}:${p.mes}`}))`,
    );
  }

  async firmar(
    ejercicio: number,
    mes: number,
    codigo: string,
    input: FirmaTareaCierreInput,
    version?: number,
  ): Promise<CockpitCierreDto> {
    const p = this.periodo(ejercicio, mes);
    const d = firmaTareaCierreSchema.parse(input);
    const def = this.definicion(codigo);
    const { companyId, userId, role } = this.ctx();
    if (def.soloDireccion && !tieneRol(role, ROLES_DIRECCION)) {
      throw new ForbiddenException({
        code: 'CLOSE_TASK_FORBIDDEN',
        message: `«${def.etiqueta}» solo la firman admin o gerente`,
      });
    }
    if (
      def.tipo === 'automatica' &&
      !def.admiteExcepcion &&
      d.estado !== 'pendiente'
    ) {
      throw new UnprocessableEntityException({
        code: 'CLOSE_TASK_NOT_SIGNABLE',
        message: `«${def.etiqueta}» es un control de integridad: se corrige, no se firma como excepción`,
      });
    }
    if ((await this.estadoPeriodo(p)).estado === 'cerrado') {
      throw new ConflictException({
        code: 'CLOSE_PERIOD_CLOSED',
        message: `El periodo ${mes}/${ejercicio} está cerrado: reábrelo para cambiar el checklist`,
      });
    }
    // Resultado del control en el momento de la firma (evidencia).
    const auto =
      def.tipo === 'automatica'
        ? await this.control(codigo, p, await this.filas(p))
        : null;
    await this.dbs.db.transaction(async (tx) => {
      await this.bloquear(tx, p);
      const [actual] = await tx
        .select()
        .from(closeChecklistItems)
        .where(
          and(
            eq(closeChecklistItems.companyId, companyId),
            eq(closeChecklistItems.year, ejercicio),
            eq(closeChecklistItems.month, mes),
            eq(closeChecklistItems.taskCode, codigo),
          ),
        )
        .for('update');
      const firma =
        d.estado === 'pendiente'
          ? {
              status: null,
              evidence: null,
              reference: null,
              signedBy: null,
              signedAt: null,
            }
          : {
              status: d.estado,
              evidence: d.evidencia!,
              reference: d.referencia ?? null,
              signedBy: userId,
              signedAt: new Date(),
            };
      if (actual) {
        if (version === undefined && exigirVersionActivo()) {
          throw new HttpException(
            {
              code: 'PRECONDITION_REQUIRED',
              message: 'Falta la cabecera If-Match con la versión de la tarea',
            },
            428,
          );
        }
        verificarVersion(actual.version, version);
        const [nuevo] = await tx
          .update(closeChecklistItems)
          .set({
            ...firma,
            ...(auto && codigo !== 'cadena_auditoria' && { autoResult: auto }),
            version: actual.version + 1,
            updatedAt: new Date(),
          })
          .where(eq(closeChecklistItems.id, actual.id))
          .returning();
        await this.audit.registrar(tx, {
          entityType: 'close_checklist_item',
          entityId: actual.id,
          action: 'update',
          oldData: actual,
          newData: nuevo,
        });
      } else {
        if (d.estado === 'pendiente') return;
        const [nuevo] = await tx
          .insert(closeChecklistItems)
          .values({
            companyId,
            year: ejercicio,
            month: mes,
            taskCode: codigo,
            ...firma,
            autoResult: auto,
          })
          .returning();
        await this.audit.registrar(tx, {
          entityType: 'close_checklist_item',
          entityId: nuevo.id,
          action: 'create',
          newData: nuevo,
        });
      }
    });
    return this.calcular(p);
  }

  /**
   * Verificación bajo demanda (admin): recorre la cadena de auditoría y
   * guarda su resultado en el checklist, y registra la conciliación
   * auxiliares ↔ mayor como evidencia del cierre.
   */
  async verificar(ejercicio: number, mes: number): Promise<CockpitCierreDto> {
    const p = this.periodo(ejercicio, mes);
    const { companyId } = this.ctx();
    const informe: AuditIntegrityReportDto = await this.integridad.verificar();
    const resultado = {
      integra: informe.integra,
      entradasVerificadas: informe.entradasVerificadas,
      ultimaSecuencia: informe.ultimaSecuencia,
      ...(informe.primerPuntoRoto && {
        detalle: `Cadena rota en la secuencia ${informe.primerPuntoRoto.sequenceNumber}`,
      }),
    };
    await this.dbs.db.transaction(async (tx) => {
      await this.bloquear(tx, p);
      const [actual] = await tx
        .select()
        .from(closeChecklistItems)
        .where(
          and(
            eq(closeChecklistItems.companyId, companyId),
            eq(closeChecklistItems.year, ejercicio),
            eq(closeChecklistItems.month, mes),
            eq(closeChecklistItems.taskCode, 'cadena_auditoria'),
          ),
        )
        .for('update');
      if (actual) {
        const [nuevo] = await tx
          .update(closeChecklistItems)
          .set({
            autoResult: resultado,
            verifiedAt: new Date(),
            version: actual.version + 1,
            updatedAt: new Date(),
          })
          .where(eq(closeChecklistItems.id, actual.id))
          .returning();
        await this.audit.registrar(tx, {
          entityType: 'close_checklist_item',
          entityId: actual.id,
          action: 'update',
          oldData: {
            autoResult: actual.autoResult,
            verifiedAt: actual.verifiedAt,
          },
          newData: {
            autoResult: nuevo.autoResult,
            verifiedAt: nuevo.verifiedAt,
          },
        });
      } else {
        const [nuevo] = await tx
          .insert(closeChecklistItems)
          .values({
            companyId,
            year: ejercicio,
            month: mes,
            taskCode: 'cadena_auditoria',
            autoResult: resultado,
            verifiedAt: new Date(),
          })
          .returning();
        await this.audit.registrar(tx, {
          entityType: 'close_checklist_item',
          entityId: nuevo.id,
          action: 'create',
          newData: nuevo,
        });
      }
    });
    const hoy = new Date().toISOString().slice(0, 10);
    const corte = p.hasta > hoy ? hoy : p.hasta;
    if (corte >= p.desde) await this.conciliacion.registrar(corte);
    return this.calcular(p);
  }

  /** Controles volátiles recalculados con el ejecutor de la transacción. */
  private async controlesVolatiles(
    p: Periodo,
    tx: Tx,
  ): Promise<Record<string, ControlAutomaticoDto>> {
    const out: Record<string, ControlAutomaticoDto> = {};
    for (const codigo of CONTROLES_VOLATILES_CIERRE) {
      switch (codigo) {
        case 'periodo_anterior':
          out[codigo] = await this.periodoAnterior(p, tx);
          break;
        case 'interfaz_contable':
          out[codigo] = await this.interfaz(p, tx);
          break;
        case 'asientos_cuadrados':
          out[codigo] = await this.asientos(p, tx);
          break;
        case 'amortizacion':
          out[codigo] = await this.amortizacion(p, tx);
          break;
        case 'extractos_bancarios':
          out[codigo] = await this.extractos(p, tx);
          break;
        case 'stock_negativo':
          out[codigo] = await this.stock(tx);
          break;
        case 'periodificacion_costes':
        case 'revaloracion_divisas':
        case 'devengo_intereses_polizas':
        case 'periodificacion_complementaria':
        case 'cierre_copa':
          out[codigo] = (await this.cierreMensual.controlPrevio(
            codigo,
            p,
            tx,
          ))!;
          break;
      }
    }
    return out;
  }

  /**
   * Cierre atómico. 1) Evaluación completa fuera de la transacción (incluye
   * la conciliación y los repartos, que son costosos). 2) En una sola
   * transacción: bloqueo del cockpit y del periodo —el mismo que toma
   * `contabilizar`, así que ningún asiento entra en el mes hasta el
   * commit—, re-verificación de los controles volátiles con ese ejecutor
   * (`reverificarCierre`), cierre del mes y auditoría. Si un cambio
   * concurrente crea un bloqueo nuevo: 409 `CLOSE_BLOCKED_CONCURRENT` y el
   * periodo sigue abierto.
   */
  async cerrar(ejercicio: number, mes: number): Promise<CockpitCierreDto> {
    const p = this.periodo(ejercicio, mes);
    const c = await this.calcular(p);
    if (c.periodo.estado === 'cerrado') {
      throw new ConflictException({
        code: 'CLOSE_PERIOD_CLOSED',
        message: `El periodo ${mes}/${ejercicio} ya está cerrado`,
      });
    }
    if (c.bloqueos.length > 0) {
      throw new ConflictException({
        code: 'CLOSE_BLOCKED',
        message: `No se puede cerrar ${mes}/${ejercicio}: ${c.bloqueos.length} tarea(s) obligatoria(s) pendiente(s)`,
        bloqueos: c.bloqueos,
      });
    }
    const { companyId } = this.ctx();
    await this.dbs.db.transaction(async (tx) => {
      await this.bloquear(tx, p);
      await this.contabilidad.bloquearPeriodoEnTx(
        tx,
        companyId,
        ejercicio,
        mes,
      );
      const [actual] = await tx
        .select({ status: fiscalPeriods.status })
        .from(fiscalPeriods)
        .where(
          and(
            eq(fiscalPeriods.companyId, companyId),
            eq(fiscalPeriods.year, ejercicio),
            eq(fiscalPeriods.month, mes),
          ),
        );
      if (actual?.status === 'cerrado') {
        throw new ConflictException({
          code: 'CLOSE_PERIOD_CLOSED',
          message: `El periodo ${mes}/${ejercicio} ya está cerrado`,
        });
      }
      const recalculados = await this.controlesVolatiles(p, tx);
      const r = reverificarCierre({
        periodoCerrado: false,
        tareas: c.tareas.map((t) => ({
          codigo: t.codigo,
          tipo: t.tipo,
          obligatoria: t.obligatoria,
          admiteExcepcion: t.admiteExcepcion,
          automatico: t.automatico,
          firma: t.firma,
        })),
        recalculados,
      });
      if (r.bloqueos.length > 0) {
        throw new ConflictException({
          code: 'CLOSE_BLOCKED_CONCURRENT',
          message: `Un cambio concurrente ha bloqueado el cierre de ${mes}/${ejercicio}: ${r.nuevosBloqueos.join(', ') || r.bloqueos.join(', ')}`,
          bloqueos: r.bloqueos,
          nuevosBloqueos: r.nuevosBloqueos,
          detalle: Object.fromEntries(
            r.bloqueos
              .filter((b) => recalculados[b])
              .map((b) => [b, recalculados[b].detalle]),
          ),
        });
      }
      const fila = await this.contabilidad.fijarEstadoPeriodoEnTx(
        tx,
        companyId,
        ejercicio,
        mes,
        'cerrado',
        { via: 'cockpit' },
      );
      await this.audit.registrar(tx, {
        entityType: 'fiscal_period_close',
        entityId: fila.id,
        action: 'update',
        oldData: { estado: fila.estadoAnterior },
        newData: {
          estado: 'cerrado',
          via: 'cockpit',
          reverificados: [...CONTROLES_VOLATILES_CIERRE],
          cambiados: r.cambiados,
          progresoPct: r.progresoPct,
          avisos: r.avisos,
          tareas: c.tareas.map((t, i) => ({
            codigo: t.codigo,
            satisfecha: r.tareas[i].satisfecha,
            motivo: r.tareas[i].motivo,
          })),
        },
      });
    });
    return this.calcular(p);
  }

  /* ───────────────────────── política de cierre ───────────────────────── */

  politica(): Promise<PoliticaCierreDto> {
    return this.contabilidad.politicaCierre();
  }

  fijarPolitica(
    input: PoliticaCierreInput,
    version?: number,
  ): Promise<PoliticaCierreDto> {
    return this.contabilidad.fijarPoliticaCierre(input, version);
  }
}
