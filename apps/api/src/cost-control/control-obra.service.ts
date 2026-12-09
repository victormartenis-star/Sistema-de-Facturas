import {
  ConflictException,
  ForbiddenException,
  HttpException,
  Injectable,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { and, asc, desc, eq, inArray, isNull, sql } from 'drizzle-orm';
import {
  budgetControlSnapshots,
  budgetDeviationAlerts,
  budgetItems,
  budgetModificationLines,
  budgetModifications,
  budgetThresholds,
  complementaryAccrualLines,
  complementaryAccruals,
  budgetChapterSnapshots,
  budgets,
  costAccrualLines,
  costAccruals,
  deliveryNotes,
  projects,
  type BudgetControlSnapshot,
  type BudgetDeviationAlert,
  type BudgetModification,
  type DbOrTx,
  type Tx,
} from '@erp/db';
import {
  CODIGOS_CONFLICTO_CONTROL_OBRA,
  ErrorControlObra,
  UMBRALES_OBRA_POR_DEFECTO,
  alertaDesviacionDtoSchema,
  aplicarModificacion,
  calcularControlObra,
  capituloDeCodigo,
  cifrasControlObra,
  controlObraDtoSchema,
  desgloseCapitulos,
  desgloseCapitulosDtoSchema,
  filaCapituloTexto,
  type DesgloseCapitulosDto,
  evaluacionControlObraDtoSchema,
  fechasCierreMes,
  fotoControlObraDtoSchema,
  modificacionPresupuestoDtoSchema,
  toCents,
  todayIso,
  transicionAlerta,
  umbralDeNivel,
  umbralesObraDtoSchema,
  validarDecisionModificacion,
  vigentePorCapitulo,
  type AlertaDesviacionDto,
  type ConsultaControlObraInput,
  type ControlObraDto,
  type EstadoModificacionPresupuesto,
  type EvaluacionControlObraDto,
  type EvaluarControlObraInput,
  type FotoControlObraDto,
  type ModificacionPresupuestoCreateInput,
  type ModificacionPresupuestoDto,
  type UmbralesObraDto,
  type UmbralesObraInput,
} from '@erp/shared';
import { AuditService } from '../audit/audit.service';
import {
  completarIdempotenciaTx,
  reservarIdempotenciaTx,
} from '../common/idempotencia/idempotencia-transaccional';
import { getRequestContext } from '../common/request-context';
import { exigirIfMatchPositivo } from '../common/version';
import { DbService } from '../db/db.service';
import { ControlPresupuestarioService } from './control-presupuestario.service';

const CONFLICTOS = new Set<string>(CODIGOS_CONFLICTO_CONTROL_OBRA);

const precondicionFallida = (versionActual: number) =>
  new HttpException({ code: 'VERSION_CONFLICT', versionActual }, 412);

/** `ErrorControlObra` → RFC 7807 (403 / 404 / 409 / 422). */
function errorControl(
  code: string,
  message: string,
  detalle?: Record<string, unknown>,
): HttpException {
  const cuerpo = { code, message, ...detalle };
  if (code === 'SOD_CONFLICT') return new ForbiddenException(cuerpo);
  if (code.endsWith('_NOT_FOUND')) return new NotFoundException(cuerpo);
  return CONFLICTOS.has(code)
    ? new ConflictException(cuerpo)
    : new UnprocessableEntityException(cuerpo);
}

function regla<T>(fn: () => T): T {
  try {
    return fn();
  } catch (e) {
    if (e instanceof ErrorControlObra)
      throw errorControl(e.code, e.message, e.detalle);
    throw e;
  }
}

const iso = (d: Date | null) => d?.toISOString() ?? null;

/**
 * Opción 2 · Tramo 2 — Control presupuestario por obra: vigente (activo +
 * modificaciones aprobadas), comprometido, real y periodificado, desviación
 * en céntimos y pb, umbrales, fotos mensuales y alertas. Reutiliza las
 * magnitudes del cuadro de márgenes (`ControlPresupuestarioService`), que a
 * su vez ya suma las modificaciones aprobadas al control de disponibilidad.
 */
@Injectable()
export class ControlObraService {
  constructor(
    private readonly dbs: DbService,
    private readonly audit: AuditService,
    private readonly control: ControlPresupuestarioService,
  ) {}

  private usuario(): string {
    return getRequestContext()!.userId;
  }

  /* ───────────────────────────── acceso ───────────────────────────── */

  /** Obra de la empresa y accesible para el usuario; si no, 404. */
  private async obra(ex: DbOrTx, projectId: string) {
    const accesibles = await this.dbs.getObrasAccesibles(ex);
    const [p] =
      accesibles !== null && !accesibles.includes(projectId)
        ? []
        : await ex
            .select({ id: projects.id, code: projects.code })
            .from(projects)
            .where(
              and(
                eq(projects.id, projectId),
                eq(projects.companyId, this.dbs.getCompanyId()),
                isNull(projects.deletedAt),
              ),
            );
    if (!p)
      throw new NotFoundException({
        code: 'PROJECT_NOT_FOUND',
        message: 'Obra no encontrada',
      });
    return p;
  }

  private async bloquearObra(tx: Tx, projectId: string) {
    await tx.execute(
      sql`select pg_advisory_xact_lock(hashtext(${`control-obra:${this.dbs.getCompanyId()}:${projectId}`}))`,
    );
  }

  /* ─────────────────────────── lecturas base ─────────────────────────── */

  private async filaUmbrales(ex: DbOrTx, projectId: string) {
    const [u] = await ex
      .select()
      .from(budgetThresholds)
      .where(
        and(
          eq(budgetThresholds.companyId, this.dbs.getCompanyId()),
          eq(budgetThresholds.projectId, projectId),
        ),
      );
    return u;
  }

  private async umbralesDto(
    ex: DbOrTx,
    projectId: string,
  ): Promise<UmbralesObraDto> {
    const u = await this.filaUmbrales(ex, projectId);
    return umbralesObraDtoSchema.parse(
      u
        ? {
            projectId,
            avisoBps: u.warningBps,
            criticoBps: u.criticalBps,
            version: u.version,
            porDefecto: false,
          }
        : {
            projectId,
            ...UMBRALES_OBRA_POR_DEFECTO,
            version: 0,
            porDefecto: true,
          },
    );
  }

  private async presupuestoActivo(ex: DbOrTx, projectId: string) {
    const [b] = await ex
      .select({ id: budgets.id })
      .from(budgets)
      .where(
        and(
          eq(budgets.companyId, this.dbs.getCompanyId()),
          eq(budgets.projectId, projectId),
          eq(budgets.status, 'activo'),
          isNull(budgets.deletedAt),
        ),
      )
      .orderBy(asc(budgets.createdAt))
      .limit(1);
    return b?.id ?? null;
  }

  /** Vigente por capítulo: partidas del presupuesto activo + modificaciones aprobadas. */
  private async capitulos(ex: DbOrTx, projectId: string) {
    const budgetId = await this.presupuestoActivo(ex, projectId);
    const original = new Map<string, bigint>();
    const partidas: {
      phaseId: string | null;
      capitulo: string;
      importe: bigint;
    }[] = [];
    if (budgetId) {
      const filas = await ex
        .select({
          code: budgetItems.code,
          phaseId: budgetItems.phaseId,
          total: budgetItems.totalAmount,
        })
        .from(budgetItems)
        .where(eq(budgetItems.budgetId, budgetId));
      for (const f of filas) {
        const cap = capituloDeCodigo(f.code) ?? f.code.trim();
        const c = toCents(f.total);
        original.set(cap, (original.get(cap) ?? 0n) + c);
        partidas.push({ phaseId: f.phaseId, capitulo: cap, importe: c });
      }
    }
    const mods = await ex
      .select({
        capitulo: budgetModificationLines.chapter,
        total: sql<string>`coalesce(sum(${budgetModificationLines.deltaCents}), 0)::text`,
      })
      .from(budgetModificationLines)
      .innerJoin(
        budgetModifications,
        eq(budgetModifications.id, budgetModificationLines.modificationId),
      )
      .where(
        and(
          eq(budgetModifications.companyId, this.dbs.getCompanyId()),
          eq(budgetModifications.projectId, projectId),
          eq(budgetModifications.status, 'aprobada'),
        ),
      )
      .groupBy(budgetModificationLines.chapter);
    return {
      budgetId,
      partidas,
      capitulos: vigentePorCapitulo(
        original,
        new Map(mods.map((m) => [m.capitulo, BigInt(m.total)])),
      ),
    };
  }

  /**
   * Periodificado del mes por obra: albaranes de la periodificación aprobada
   * (Tramo 1, con su pedido y fase) y servicios de subcontrata de la
   * periodificación complementaria aprobada (Tramo 3, sin capítulo).
   */
  async periodificadoMes(
    ex: DbOrTx,
    ids: readonly string[],
    ejercicio: number,
    mes: number,
  ) {
    const companyId = this.dbs.getCompanyId();
    const out = new Map(
      ids.map((id) => [
        id,
        [] as {
          pedidoId: string | null;
          phaseId: string | null;
          importe: bigint;
        }[],
      ]),
    );
    if (ids.length === 0) return out;
    const [albaranes, servicios] = await Promise.all([
      ex
        .select({
          projectId: costAccrualLines.projectId,
          pedidoId: deliveryNotes.orderId,
          phaseId: deliveryNotes.phaseId,
          importe: costAccrualLines.amountCents,
        })
        .from(costAccrualLines)
        .innerJoin(
          costAccruals,
          eq(costAccruals.id, costAccrualLines.accrualId),
        )
        .innerJoin(
          deliveryNotes,
          eq(deliveryNotes.id, costAccrualLines.deliveryNoteId),
        )
        .where(
          and(
            eq(costAccruals.companyId, companyId),
            eq(costAccruals.status, 'aprobada'),
            eq(costAccruals.year, ejercicio),
            eq(costAccruals.month, mes),
            inArray(costAccrualLines.projectId, [...ids]),
          ),
        ),
      ex
        .select({
          projectId: complementaryAccrualLines.projectId,
          importe: complementaryAccrualLines.amountCents,
        })
        .from(complementaryAccrualLines)
        .innerJoin(
          complementaryAccruals,
          eq(complementaryAccruals.id, complementaryAccrualLines.accrualId),
        )
        .where(
          and(
            eq(complementaryAccruals.companyId, companyId),
            eq(complementaryAccruals.status, 'aprobada'),
            eq(complementaryAccruals.year, ejercicio),
            eq(complementaryAccruals.month, mes),
            eq(complementaryAccrualLines.kind, 'servicio'),
            inArray(complementaryAccrualLines.projectId, [...ids]),
          ),
        ),
    ]);
    for (const a of albaranes)
      out.get(a.projectId)?.push({
        pedidoId: a.pedidoId,
        phaseId: a.phaseId,
        importe: a.importe,
      });
    for (const s of servicios)
      out
        .get(s.projectId)
        ?.push({ pedidoId: null, phaseId: null, importe: s.importe });
    return out;
  }

  private async periodificado(
    ex: DbOrTx,
    projectId: string,
    ejercicio: number,
    mes: number,
  ) {
    return (await this.periodificadoMes(ex, [projectId], ejercicio, mes)).get(
      projectId,
    )!;
  }

  private async alertaViva(ex: DbOrTx, projectId: string) {
    const [a] = await ex
      .select()
      .from(budgetDeviationAlerts)
      .where(
        and(
          eq(budgetDeviationAlerts.companyId, this.dbs.getCompanyId()),
          eq(budgetDeviationAlerts.projectId, projectId),
          inArray(budgetDeviationAlerts.status, ['abierta', 'reconocida']),
        ),
      );
    return a;
  }

  private corte(periodo: { ejercicio: number; mes: number } | null) {
    if (!periodo) return todayIso();
    try {
      return fechasCierreMes(periodo.ejercicio, periodo.mes).hasta;
    } catch {
      throw errorControl('BUDGET_PERIOD_INVALID', 'Periodo no válido');
    }
  }

  /** Cálculo completo a una fecha de corte (fin de mes o hoy). */
  private async calcular(
    ex: DbOrTx,
    projectId: string,
    periodo: { ejercicio: number; mes: number } | null,
  ) {
    const hasta = this.corte(periodo);
    const [mags, umbrales, periodificado] = await Promise.all([
      this.control.magnitudesControlObra(
        ex,
        projectId,
        periodo ? hasta : undefined,
      ),
      this.umbralesDto(ex, projectId),
      periodo
        ? this.periodificado(ex, projectId, periodo.ejercicio, periodo.mes)
        : Promise.resolve([]),
    ]);
    const u = { avisoBps: umbrales.avisoBps, criticoBps: umbrales.criticoBps };
    return {
      hasta,
      umbrales,
      mags,
      periodificado,
      resultado: calcularControlObra({ ...mags, periodificado, umbrales: u }),
    };
  }

  /** Desglose por capítulo con el mismo cálculo que el control de la obra. */
  private async desgloseEn(
    ex: DbOrTx,
    projectId: string,
    periodo: { ejercicio: number; mes: number } | null,
  ) {
    const [c, caps] = await Promise.all([
      this.calcular(ex, projectId, periodo),
      this.capitulos(ex, projectId),
    ]);
    return {
      ...c,
      desglose: desgloseCapitulos({
        vigente: caps.capitulos,
        partidas: caps.partidas,
        pedidos: c.mags.pedidos,
        subcontratas: c.mags.subcontratas,
        realPorFase: c.mags.realPorFase,
        periodificado: c.periodificado,
        umbrales: {
          avisoBps: c.umbrales.avisoBps,
          criticoBps: c.umbrales.criticoBps,
        },
      }),
    };
  }

  /** Opción 2 · Tramo 3: comprometido, real, periodificado y desviación por capítulo. */
  async desglose(
    projectId: string,
    q: ConsultaControlObraInput,
  ): Promise<DesgloseCapitulosDto> {
    const ex = this.dbs.db;
    await this.obra(ex, projectId);
    const periodo =
      q.ejercicio !== undefined && q.mes !== undefined
        ? { ejercicio: q.ejercicio, mes: q.mes }
        : null;
    const { hasta, desglose } = await this.desgloseEn(ex, projectId, periodo);
    return desgloseCapitulosDtoSchema.parse({
      projectId,
      fechaCorte: hasta,
      periodo,
      capitulos: desglose.capitulos.map(filaCapituloTexto),
      totales: filaCapituloTexto(desglose.totales),
    });
  }

  /* ─────────────────────────────── DTO ─────────────────────────────── */

  private alertaDto(a: BudgetDeviationAlert): AlertaDesviacionDto {
    return alertaDesviacionDtoSchema.parse({
      id: a.id,
      projectId: a.projectId,
      snapshotId: a.snapshotId,
      nivel: a.level,
      estado: a.status,
      observadoBps: a.observedBps.toString(),
      umbralBps: a.thresholdBps,
      desviacionCentimos: a.deviationCents.toString(),
      abiertaEn: a.openedAt.toISOString(),
      reconocidaPor: a.acknowledgedBy,
      reconocidaEn: iso(a.acknowledgedAt),
      nota: a.acknowledgeNote,
      resueltaEn: iso(a.resolvedAt),
      version: a.version,
    });
  }

  private fotoDto(f: BudgetControlSnapshot): FotoControlObraDto {
    const n = (x: bigint | null) => x?.toString() ?? null;
    return fotoControlObraDtoSchema.parse({
      id: f.id,
      projectId: f.projectId,
      ejercicio: f.year,
      mes: f.month,
      fechaCorte: f.cutOffDate,
      originalCentimos: f.originalCents.toString(),
      modificacionesCentimos: f.modificationsCents.toString(),
      vigenteCentimos: f.currentCents.toString(),
      comprometidoCentimos: f.committedCents.toString(),
      costeRealCentimos: f.actualCents.toString(),
      periodificadoCentimos: f.accruedCents.toString(),
      totalCentimos: f.totalCents.toString(),
      disponibleCentimos: f.availableCents.toString(),
      desviacionCentimos: f.deviationCents.toString(),
      desviacionBps: n(f.deviationBps),
      consumoBps: n(f.consumptionBps),
      certificadoCentimos: f.certifiedCents.toString(),
      facturadoCentimos: f.invoicedCents.toString(),
      nivel: f.level,
      umbrales: { avisoBps: f.warningBps, criticoBps: f.criticalBps },
      creadaPor: f.createdBy,
      creadaEn: f.createdAt.toISOString(),
    });
  }

  private async modificacionDto(
    ex: DbOrTx,
    m: BudgetModification,
  ): Promise<ModificacionPresupuestoDto> {
    const lineas = await ex
      .select()
      .from(budgetModificationLines)
      .where(eq(budgetModificationLines.modificationId, m.id))
      .orderBy(asc(budgetModificationLines.position));
    return modificacionPresupuestoDtoSchema.parse({
      id: m.id,
      projectId: m.projectId,
      budgetId: m.budgetId,
      motivo: m.reason,
      estado: m.status,
      totalCentimos: m.totalDeltaCents.toString(),
      lineas: lineas.map((l) => ({
        posicion: l.position,
        capitulo: l.chapter,
        descripcion: l.description,
        importeCentimos: l.deltaCents.toString(),
      })),
      preparadaPor: m.preparedBy,
      decididaPor: m.decidedBy,
      decididaEn: iso(m.decidedAt),
      motivoDecision: m.decisionReason,
      creadaEn: m.createdAt.toISOString(),
      version: m.version,
    });
  }

  /* ───────────────────────────── consultas ───────────────────────────── */

  async consultar(
    projectId: string,
    q: ConsultaControlObraInput,
  ): Promise<ControlObraDto> {
    const ex = this.dbs.db;
    await this.obra(ex, projectId);
    const periodo =
      q.ejercicio !== undefined && q.mes !== undefined
        ? { ejercicio: q.ejercicio, mes: q.mes }
        : null;
    const [{ hasta, umbrales, resultado }, caps, pendientes, alerta] =
      await Promise.all([
        this.calcular(ex, projectId, periodo),
        this.capitulos(ex, projectId),
        ex
          .select({ n: sql<number>`count(*)::int` })
          .from(budgetModifications)
          .where(
            and(
              eq(budgetModifications.companyId, this.dbs.getCompanyId()),
              eq(budgetModifications.projectId, projectId),
              eq(budgetModifications.status, 'borrador'),
            ),
          ),
        this.alertaViva(ex, projectId),
      ]);
    return controlObraDtoSchema.parse({
      projectId,
      fechaCorte: hasta,
      periodo,
      ...cifrasControlObra(resultado),
      umbrales,
      capitulos: caps.capitulos.map((c) => ({
        capitulo: c.capitulo,
        originalCentimos: c.original.toString(),
        modificacionesCentimos: c.modificaciones.toString(),
        vigenteCentimos: c.vigente.toString(),
      })),
      modificacionesPendientes: pendientes[0].n,
      alerta: alerta ? this.alertaDto(alerta) : null,
    });
  }

  async umbrales(projectId: string): Promise<UmbralesObraDto> {
    await this.obra(this.dbs.db, projectId);
    return this.umbralesDto(this.dbs.db, projectId);
  }

  async modificaciones(
    projectId: string,
  ): Promise<ModificacionPresupuestoDto[]> {
    await this.obra(this.dbs.db, projectId);
    const filas = await this.dbs.db
      .select()
      .from(budgetModifications)
      .where(
        and(
          eq(budgetModifications.companyId, this.dbs.getCompanyId()),
          eq(budgetModifications.projectId, projectId),
        ),
      )
      .orderBy(desc(budgetModifications.createdAt));
    const out: ModificacionPresupuestoDto[] = [];
    for (const m of filas) out.push(await this.modificacionDto(this.dbs.db, m));
    return out;
  }

  private async leerModificacion(ex: DbOrTx, id: string) {
    const [m] = await ex
      .select()
      .from(budgetModifications)
      .where(
        and(
          eq(budgetModifications.id, id),
          eq(budgetModifications.companyId, this.dbs.getCompanyId()),
        ),
      );
    if (!m)
      throw errorControl(
        'BUDGET_MOD_NOT_FOUND',
        'Modificación presupuestaria no encontrada',
      );
    // Obra no accesible: el mismo 404, sin filtrar su existencia.
    try {
      await this.obra(ex, m.projectId);
    } catch {
      throw errorControl(
        'BUDGET_MOD_NOT_FOUND',
        'Modificación presupuestaria no encontrada',
      );
    }
    return m;
  }

  async modificacion(id: string): Promise<ModificacionPresupuestoDto> {
    return this.modificacionDto(
      this.dbs.db,
      await this.leerModificacion(this.dbs.db, id),
    );
  }

  async fotos(projectId: string): Promise<FotoControlObraDto[]> {
    await this.obra(this.dbs.db, projectId);
    const filas = await this.dbs.db
      .select()
      .from(budgetControlSnapshots)
      .where(
        and(
          eq(budgetControlSnapshots.companyId, this.dbs.getCompanyId()),
          eq(budgetControlSnapshots.projectId, projectId),
        ),
      )
      .orderBy(
        desc(budgetControlSnapshots.year),
        desc(budgetControlSnapshots.month),
      );
    return filas.map((f) => this.fotoDto(f));
  }

  async alertas(projectId: string): Promise<AlertaDesviacionDto[]> {
    await this.obra(this.dbs.db, projectId);
    const filas = await this.dbs.db
      .select()
      .from(budgetDeviationAlerts)
      .where(
        and(
          eq(budgetDeviationAlerts.companyId, this.dbs.getCompanyId()),
          eq(budgetDeviationAlerts.projectId, projectId),
        ),
      )
      .orderBy(desc(budgetDeviationAlerts.openedAt));
    return filas.map((a) => this.alertaDto(a));
  }

  /* ─────────────────────── modificaciones presupuestarias ─────────────────────── */

  async crearModificacion(
    projectId: string,
    input: ModificacionPresupuestoCreateInput,
    clave?: string,
  ): Promise<ModificacionPresupuestoDto> {
    const companyId = this.dbs.getCompanyId();
    return this.dbs.db.transaction(async (tx) => {
      await this.obra(tx, projectId);
      const idem = await reservarIdempotenciaTx(tx, {
        companyId,
        userId: this.usuario(),
        clave,
        ruta: `/control-presupuestario/obras/${projectId}/modificaciones`,
        metodo: 'POST',
        cuerpo: input,
        contexto: { projectId },
      });
      if (idem.repetida)
        return modificacionPresupuestoDtoSchema.parse(idem.respuesta);
      await this.bloquearObra(tx, projectId);
      const { budgetId, capitulos } = await this.capitulos(tx, projectId);
      if (!budgetId)
        throw errorControl(
          'BUDGET_MOD_NO_BUDGET',
          'La obra no tiene presupuesto activo que modificar',
        );
      const lineas = input.lineas.map((l) => ({
        capitulo: l.capitulo,
        importe: BigInt(l.importeCentimos),
      }));
      const { total } = regla(() => aplicarModificacion(capitulos, lineas));
      const [m] = await tx
        .insert(budgetModifications)
        .values({
          companyId,
          projectId,
          budgetId,
          reason: input.motivo,
          totalDeltaCents: total,
          linesCount: lineas.length,
          preparedBy: this.usuario(),
        })
        .returning();
      await tx.insert(budgetModificationLines).values(
        input.lineas.map((l, i) => ({
          companyId,
          modificationId: m.id,
          position: i + 1,
          chapter: l.capitulo,
          description: l.descripcion ?? null,
          deltaCents: BigInt(l.importeCentimos),
        })),
      );
      const dto = await this.modificacionDto(tx, m);
      await completarIdempotenciaTx(tx, idem.id, 201, dto);
      await this.audit.registrar(tx, {
        entityType: 'budget_modification',
        entityId: m.id,
        action: 'create',
        newData: {
          projectId,
          estado: dto.estado,
          totalCentimos: dto.totalCentimos,
          lineas: dto.lineas.length,
        },
        meta: { opcion: 2, tramo: 2 },
      });
      return dto;
    });
  }

  /**
   * Aprobar, rechazar (otra persona: SoD) o anular (borrador) una
   * modificación. Al aprobar se revalida que ningún capítulo quede negativo
   * con el vigente de ese instante (serializado por obra).
   */
  decidirModificacion(
    id: string,
    accion: 'aprobar' | 'rechazar' | 'anular',
    motivo: string | undefined,
    ifMatch?: string,
    clave?: string,
  ): Promise<ModificacionPresupuestoDto> {
    const version = exigirIfMatchPositivo(ifMatch, 'la modificación');
    const companyId = this.dbs.getCompanyId();
    return this.dbs.db.transaction(async (tx) => {
      const previa = await this.leerModificacion(tx, id);
      const idem = await reservarIdempotenciaTx(tx, {
        companyId,
        userId: this.usuario(),
        clave,
        ruta: `/control-presupuestario/modificaciones/${id}/${accion}`,
        metodo: 'POST',
        cuerpo: { motivo: motivo ?? null },
        contexto: { version },
      });
      if (idem.repetida)
        return modificacionPresupuestoDtoSchema.parse(idem.respuesta);
      await this.bloquearObra(tx, previa.projectId);
      const m = await this.leerModificacion(tx, id);
      if (m.version !== version) throw precondicionFallida(m.version);
      regla(() =>
        validarDecisionModificacion({
          estado: m.status as EstadoModificacionPresupuesto,
          preparadaPor: m.preparedBy,
          usuario: this.usuario(),
          accion,
        }),
      );
      if (accion === 'aprobar') {
        const { capitulos } = await this.capitulos(tx, m.projectId);
        const lineas = await tx
          .select({
            capitulo: budgetModificationLines.chapter,
            importe: budgetModificationLines.deltaCents,
          })
          .from(budgetModificationLines)
          .where(eq(budgetModificationLines.modificationId, m.id));
        regla(() => aplicarModificacion(capitulos, lineas));
      }
      const estado =
        accion === 'aprobar'
          ? 'aprobada'
          : accion === 'rechazar'
            ? 'rechazada'
            : 'anulada';
      const [act] = await tx
        .update(budgetModifications)
        .set({
          status: estado,
          decidedBy: this.usuario(),
          decidedAt: new Date(),
          decisionReason: motivo ?? null,
          version: sql`${budgetModifications.version} + 1`,
          updatedAt: new Date(),
        })
        .where(
          and(
            eq(budgetModifications.id, m.id),
            eq(budgetModifications.version, m.version),
          ),
        )
        .returning();
      if (!act) throw precondicionFallida(m.version);
      const dto = await this.modificacionDto(tx, act);
      await completarIdempotenciaTx(tx, idem.id, 200, dto);
      await this.audit.registrar(tx, {
        entityType: 'budget_modification',
        entityId: m.id,
        action: 'update',
        oldData: { estado: m.status, version: m.version },
        newData: {
          estado: dto.estado,
          version: dto.version,
          totalCentimos: dto.totalCentimos,
          motivo: motivo ?? null,
        },
        meta: { opcion: 2, tramo: 2, accion, projectId: m.projectId },
      });
      return dto;
    });
  }

  /* ───────────────────────────── umbrales ───────────────────────────── */

  /** Alta (sin If-Match) o cambio (If-Match de la versión vigente). */
  async fijarUmbrales(
    projectId: string,
    input: UmbralesObraInput,
    ifMatch?: string,
  ): Promise<UmbralesObraDto> {
    const companyId = this.dbs.getCompanyId();
    return this.dbs.db.transaction(async (tx) => {
      await this.obra(tx, projectId);
      await this.bloquearObra(tx, projectId);
      const previa = await this.filaUmbrales(tx, projectId);
      if (previa) {
        const version = exigirIfMatchPositivo(ifMatch, 'los umbrales');
        if (version !== previa.version)
          throw precondicionFallida(previa.version);
        await tx
          .update(budgetThresholds)
          .set({
            warningBps: input.avisoBps,
            criticalBps: input.criticoBps,
            updatedBy: this.usuario(),
            version: sql`${budgetThresholds.version} + 1`,
            updatedAt: new Date(),
          })
          .where(
            and(
              eq(budgetThresholds.id, previa.id),
              eq(budgetThresholds.version, previa.version),
            ),
          );
      } else {
        if (ifMatch !== undefined) throw precondicionFallida(0);
        await tx.insert(budgetThresholds).values({
          companyId,
          projectId,
          warningBps: input.avisoBps,
          criticalBps: input.criticoBps,
          updatedBy: this.usuario(),
        });
      }
      const dto = await this.umbralesDto(tx, projectId);
      await this.audit.registrar(tx, {
        entityType: 'budget_threshold',
        entityId: projectId,
        action: previa ? 'update' : 'create',
        oldData: previa
          ? {
              avisoBps: previa.warningBps,
              criticoBps: previa.criticalBps,
              version: previa.version,
            }
          : null,
        newData: {
          avisoBps: dto.avisoBps,
          criticoBps: dto.criticoBps,
          version: dto.version,
        },
        meta: { opcion: 2, tramo: 2 },
      });
      return dto;
    });
  }

  /* ────────────────────────── foto y alertas ────────────────────────── */

  /**
   * Foto inmutable del control a fin de mes y transición de la alerta viva
   * (abrir, escalar, actualizar o resolver), todo en una transacción.
   */
  async evaluar(
    projectId: string,
    input: EvaluarControlObraInput,
    clave?: string,
  ): Promise<EvaluacionControlObraDto> {
    const companyId = this.dbs.getCompanyId();
    return this.dbs.db.transaction(async (tx) => {
      await this.obra(tx, projectId);
      const idem = await reservarIdempotenciaTx(tx, {
        companyId,
        userId: this.usuario(),
        clave,
        ruta: `/control-presupuestario/obras/${projectId}/evaluar`,
        metodo: 'POST',
        cuerpo: input,
        contexto: { projectId },
      });
      if (idem.repetida)
        return evaluacionControlObraDtoSchema.parse(idem.respuesta);
      await this.bloquearObra(tx, projectId);
      const [existe] = await tx
        .select({ id: budgetControlSnapshots.id })
        .from(budgetControlSnapshots)
        .where(
          and(
            eq(budgetControlSnapshots.companyId, companyId),
            eq(budgetControlSnapshots.projectId, projectId),
            eq(budgetControlSnapshots.year, input.ejercicio),
            eq(budgetControlSnapshots.month, input.mes),
          ),
        );
      if (existe)
        throw errorControl(
          'BUDGET_SNAPSHOT_EXISTS',
          `Ya hay una foto del control de ${input.mes}/${input.ejercicio}`,
          { fotoId: existe.id },
        );
      const {
        hasta,
        resultado: r,
        desglose,
      } = await this.desgloseEn(tx, projectId, input);
      const [foto] = await tx
        .insert(budgetControlSnapshots)
        .values({
          companyId,
          projectId,
          year: input.ejercicio,
          month: input.mes,
          cutOffDate: hasta,
          originalCents: r.original,
          modificationsCents: r.modificaciones,
          currentCents: r.vigente,
          committedCents: r.comprometido,
          actualCents: r.costeReal,
          accruedCents: r.periodificado,
          certifiedCents: r.certificado,
          invoicedCents: r.facturado,
          totalCents: r.total,
          availableCents: r.disponible,
          deviationCents: r.desviacion,
          deviationBps: r.desviacionBps,
          consumptionBps: r.consumoBps,
          level: r.nivel,
          warningBps: r.umbrales.avisoBps,
          criticalBps: r.umbrales.criticoBps,
          createdBy: this.usuario(),
        })
        .returning();
      await this.audit.registrar(tx, {
        entityType: 'budget_control_snapshot',
        entityId: foto.id,
        action: 'create',
        newData: {
          projectId,
          ejercicio: input.ejercicio,
          mes: input.mes,
          ...cifrasControlObra(r),
          capitulos: desglose.capitulos.length,
        },
        meta: { opcion: 2, tramo: 2 },
      });
      // Tramo 3: desglose por capítulo inmutable junto a la foto.
      if (desglose.capitulos.length > 0)
        await tx.insert(budgetChapterSnapshots).values(
          desglose.capitulos.map((c) => ({
            companyId,
            snapshotId: foto.id,
            projectId,
            chapter: c.capitulo,
            currentCents: c.vigente,
            committedCents: c.comprometido,
            actualCents: c.costeReal,
            accruedCents: c.periodificado,
            totalCents: c.total,
            availableCents: c.disponible,
            deviationCents: c.desviacion,
            deviationBps: c.desviacionBps,
            consumptionBps: c.consumoBps,
          })),
        );

      const viva = await this.alertaViva(tx, projectId);
      const t = transicionAlerta(
        viva ? { nivel: viva.level as 'aviso' | 'critico' } : null,
        r.nivel,
      );
      const observado = r.consumoBps ?? 0n;
      let alerta: BudgetDeviationAlert | undefined = viva;
      if (t.accion === 'abrir') {
        [alerta] = await tx
          .insert(budgetDeviationAlerts)
          .values({
            companyId,
            projectId,
            snapshotId: foto.id,
            level: t.nivel,
            observedBps: observado,
            thresholdBps: umbralDeNivel(t.nivel, r.umbrales),
            deviationCents: r.desviacion,
          })
          .returning();
      } else if (viva && t.accion !== 'ninguna') {
        const cambios =
          t.accion === 'resolver'
            ? {
                status: 'resuelta',
                resolvedAt: new Date(),
                resolvedBySnapshotId: foto.id,
              }
            : t.accion === 'escalar'
              ? {
                  level: 'critico',
                  status: 'abierta',
                  snapshotId: foto.id,
                  thresholdBps: umbralDeNivel('critico', r.umbrales),
                  observedBps: observado,
                  deviationCents: r.desviacion,
                  acknowledgedBy: null,
                  acknowledgedAt: null,
                  acknowledgeNote: null,
                }
              : {
                  snapshotId: foto.id,
                  observedBps: observado,
                  deviationCents: r.desviacion,
                };
        [alerta] = await tx
          .update(budgetDeviationAlerts)
          .set({
            ...cambios,
            version: sql`${budgetDeviationAlerts.version} + 1`,
            updatedAt: new Date(),
          })
          .where(eq(budgetDeviationAlerts.id, viva.id))
          .returning();
      }
      if (alerta && t.accion !== 'ninguna')
        await this.audit.registrar(tx, {
          entityType: 'budget_deviation_alert',
          entityId: alerta.id,
          action: t.accion === 'abrir' ? 'create' : 'update',
          oldData: viva
            ? { nivel: viva.level, estado: viva.status, version: viva.version }
            : null,
          newData: {
            nivel: alerta.level,
            estado: alerta.status,
            observadoBps: alerta.observedBps.toString(),
            version: alerta.version,
          },
          meta: { opcion: 2, tramo: 2, transicion: t.accion, fotoId: foto.id },
        });
      const dto = evaluacionControlObraDtoSchema.parse({
        foto: this.fotoDto(foto),
        alerta: alerta ? this.alertaDto(alerta) : null,
        transicion: t.accion,
      });
      await completarIdempotenciaTx(tx, idem.id, 201, dto);
      return dto;
    });
  }

  /** Reconoce una alerta abierta con nota (sigue viva hasta resolverse). */
  reconocerAlerta(
    id: string,
    nota: string,
    ifMatch?: string,
    clave?: string,
  ): Promise<AlertaDesviacionDto> {
    const version = exigirIfMatchPositivo(ifMatch, 'la alerta');
    const companyId = this.dbs.getCompanyId();
    const leer = async (ex: DbOrTx) => {
      const [a] = await ex
        .select()
        .from(budgetDeviationAlerts)
        .where(
          and(
            eq(budgetDeviationAlerts.id, id),
            eq(budgetDeviationAlerts.companyId, companyId),
          ),
        );
      const visible = a
        ? await this.obra(ex, a.projectId).then(
            () => true,
            () => false,
          )
        : false;
      if (!a || !visible)
        throw errorControl('BUDGET_ALERT_NOT_FOUND', 'Alerta no encontrada');
      return a;
    };
    return this.dbs.db.transaction(async (tx) => {
      const previa = await leer(tx);
      const idem = await reservarIdempotenciaTx(tx, {
        companyId,
        userId: this.usuario(),
        clave,
        ruta: `/control-presupuestario/alertas/${id}/reconocer`,
        metodo: 'POST',
        cuerpo: { nota },
        contexto: { version },
      });
      if (idem.repetida) return alertaDesviacionDtoSchema.parse(idem.respuesta);
      await this.bloquearObra(tx, previa.projectId);
      const a = await leer(tx);
      if (a.version !== version) throw precondicionFallida(a.version);
      if (a.status !== 'abierta')
        throw errorControl(
          'BUDGET_ALERT_NOT_OPEN',
          'Solo se reconoce una alerta abierta',
        );
      const [act] = await tx
        .update(budgetDeviationAlerts)
        .set({
          status: 'reconocida',
          acknowledgedBy: this.usuario(),
          acknowledgedAt: new Date(),
          acknowledgeNote: nota,
          version: sql`${budgetDeviationAlerts.version} + 1`,
          updatedAt: new Date(),
        })
        .where(
          and(
            eq(budgetDeviationAlerts.id, a.id),
            eq(budgetDeviationAlerts.version, a.version),
          ),
        )
        .returning();
      if (!act) throw precondicionFallida(a.version);
      const dto = this.alertaDto(act);
      await completarIdempotenciaTx(tx, idem.id, 200, dto);
      await this.audit.registrar(tx, {
        entityType: 'budget_deviation_alert',
        entityId: a.id,
        action: 'update',
        oldData: { estado: a.status, version: a.version },
        newData: { estado: dto.estado, version: dto.version, nota },
        meta: { opcion: 2, tramo: 2, accion: 'reconocer' },
      });
      return dto;
    });
  }
}
