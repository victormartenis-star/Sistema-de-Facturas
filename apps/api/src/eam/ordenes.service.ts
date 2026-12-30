import { ForbiddenException, HttpException, Injectable } from '@nestjs/common';
import {
  and,
  asc,
  desc,
  eq,
  inArray,
  like,
  ne,
  or,
  sql,
  type SQL,
} from 'drizzle-orm';
import {
  equipoAsignaciones,
  equipos,
  mantenimientosEquipo,
  ordenTrabajoReservas,
  ordenesTrabajo,
  planesMantenimiento,
  projects,
  proveedores,
  stockArticles,
  stockLots,
  stockMovementLots,
  stockMovements,
  warehouses,
  type DbOrTx,
  type Equipo,
  type OrdenTrabajo,
  type Tx,
} from '@erp/db';
import {
  CUENTA_REPARACIONES,
  DESTINO_ACCION_ORDEN,
  ESTADOS_ORDEN_CONSUMO,
  ORDEN_TRABAJO_TRANSITIONS,
  addDays,
  centsToNumeric,
  consumoRepuestosSchema,
  costeOrden,
  costeRepuestosOrden,
  decidirGeneracionPreventiva,
  devolucionRepuestosSchema,
  diferenciasAuditoria,
  evaluarPreventivoSchema,
  fromCents,
  liberarReservaSchema,
  reservaALiberar,
  reservaRepuestosSchema,
  scaledToNumeric,
  toCents,
  toScaled,
  type ConsumoRepuestosInput,
  type DevolucionRepuestosInput,
  type DisparoPreventivo,
  type EvaluacionPreventivoDto,
  type EvaluarPreventivoInput,
  type LiberarReservaInput,
  type LineaEvaluacionPreventivo,
  type OrigenOrdenTrabajo,
  type RepuestoOrdenDto,
  type ReservaRepuestoDto,
  type ReservaRepuestosInput,
  ordenAccionSchema,
  ordenCreateSchema,
  hoyMadrid,
  validarCierreOrden,
  type EstadoOrdenTrabajo,
  type OrdenAccionInput,
  type OrdenCreateInput,
  type OrdenTrabajoDto,
  type OrdenesQuery,
  type PrioridadOrden,
  type TipoOrdenTrabajo,
} from '@erp/shared';
import { AlmacenService } from '../almacen/almacen.service';
import { AuditService } from '../audit/audit.service';
import { cambiarEstado } from '../common/cambiar-estado';
import { getRequestContext } from '../common/request-context';
import { verificarVersion } from '../common/version';
import { DbService } from '../db/db.service';
import { errorEam, n2, reglaEam } from './comun';
import { EquiposEamService } from './equipos-eam.service';

/** Pendiente de una reserva (milésimas): reservada − consumida − liberada. */
const pendienteReserva = (r: {
  cantidad: string;
  consumida: string;
  liberada: string;
}): bigint =>
  toScaled(r.cantidad, 3) - toScaled(r.consumida, 3) - toScaled(r.liberada, 3);

const TIPO_HISTORICO: Record<
  TipoOrdenTrabajo,
  'preventivo' | 'correctivo' | 'itv'
> = {
  preventiva: 'preventivo',
  revision: 'preventivo',
  correctiva: 'correctivo',
  itv: 'itv',
};

/**
 * Órdenes de trabajo de mantenimiento (SAP PM IW31/IW32/IW41, Oracle Work
 * Orders): aviso → planificada → en curso → cerrada (o cancelada).
 *  - Iniciar deja el equipo en mantenimiento; cerrar (o cancelar en curso)
 *    lo devuelve a operativo si no le queda otra orden en curso.
 *  - Cerrar fija parada y coste (mano de obra, repuestos, externo), registra
 *    las lecturas de contador, actualiza la última ejecución del plan y deja
 *    el mantenimiento en el histórico del equipo enlazado a la orden (el
 *    coste cuenta una sola vez).
 *  - La obra es atribución analítica: el coste no se carga a la obra.
 * El jefe de obra puede dar avisos de avería de equipos de sus obras.
 */
@Injectable()
export class OrdenesService {
  constructor(
    private readonly dbs: DbService,
    private readonly audit: AuditService,
    private readonly equiposEam: EquiposEamService,
    private readonly almacen: AlmacenService,
  ) {
    // Preventivo automático tras cada lectura aceptada (Fase 26).
    this.equiposEam.registrarDisparoPreventivo((tx, e, evento) =>
      this.generarAutomaticasEnTx(tx, e, evento),
    );
  }

  /** Repuestos consumidos (y devueltos, Fase 26) del almacén en la orden, con sus lotes. */
  private async repuestos(
    ex: DbOrTx,
    ordenId: string,
  ): Promise<RepuestoOrdenDto[]> {
    const movs = await ex
      .select({
        m: stockMovements,
        almacenCodigo: warehouses.code,
        articuloCodigo: stockArticles.code,
        articuloNombre: stockArticles.name,
      })
      .from(stockMovements)
      .innerJoin(warehouses, eq(warehouses.id, stockMovements.warehouseId))
      .innerJoin(stockArticles, eq(stockArticles.id, stockMovements.articleId))
      .where(
        and(
          eq(stockMovements.companyId, this.dbs.getCompanyId()),
          eq(stockMovements.ordenTrabajoId, ordenId),
        ),
      )
      .orderBy(asc(stockMovements.movementDate), asc(stockMovements.createdAt));
    if (movs.length === 0) return [];
    const lotes = await ex
      .select({
        movementId: stockMovementLots.movementId,
        codigo: stockLots.code,
        cantidad: stockMovementLots.quantity,
      })
      .from(stockMovementLots)
      .innerJoin(stockLots, eq(stockLots.id, stockMovementLots.lotId))
      .where(
        inArray(
          stockMovementLots.movementId,
          movs.map((x) => x.m.id),
        ),
      )
      .orderBy(asc(stockLots.code));
    return movs.map(({ m, almacenCodigo, articuloCodigo, articuloNombre }) => ({
      tipo:
        m.type === 'devolucion_mantenimiento'
          ? ('devolucion' as const)
          : ('consumo' as const),
      movimientoId: m.id,
      fecha: m.movementDate,
      almacenId: m.warehouseId,
      almacenCodigo,
      articuloId: m.articleId,
      articuloCodigo,
      articuloNombre,
      cantidad: -Number(m.quantity),
      valor: fromCents(-toCents(m.totalValue)),
      lotes: lotes
        .filter((l) => l.movementId === m.id)
        .map((l) => ({ codigo: l.codigo, cantidad: -Number(l.cantidad) })),
      asientoId: m.journalEntryId,
    }));
  }

  private async dto(ex: DbOrTx, o: OrdenTrabajo): Promise<OrdenTrabajoDto> {
    const repuestos = await this.repuestos(ex, o.id);
    const [e] = await ex
      .select({ nombre: equipos.nombre })
      .from(equipos)
      .where(eq(equipos.id, o.equipoId));
    const [p] = o.projectId
      ? await ex
          .select({ name: projects.name })
          .from(projects)
          .where(eq(projects.id, o.projectId))
      : [];
    return {
      id: o.id,
      numero: o.numero,
      equipoId: o.equipoId,
      equipoNombre: e?.nombre ?? '',
      planId: o.planId,
      tipo: o.tipo as TipoOrdenTrabajo,
      prioridad: o.prioridad as PrioridadOrden,
      estado: o.status,
      projectId: o.projectId,
      projectNombre: p?.name ?? null,
      descripcion: o.descripcion,
      fechaAviso: o.fechaAviso,
      fechaPlanificada: o.fechaPlanificada,
      inicio: o.inicio,
      fin: o.fin,
      horasParada: Number(o.horasParada),
      horasManoObra: Number(o.horasManoObra),
      tarifaManoObra: Number(o.tarifaManoObra),
      costeManoObra: Number(o.costeManoObra),
      costeRepuestos: Number(o.costeRepuestos),
      costeExterno: Number(o.costeExterno),
      costeTotal: Number(o.costeTotal),
      proveedorId: o.proveedorId,
      lecturaHoras: n2(o.lecturaHoras),
      lecturaKm: n2(o.lecturaKm),
      notasCierre: o.notasCierre,
      motivoCancelacion: o.motivoCancelacion,
      repuestos,
      costeRepuestosAlmacen: fromCents(
        costeRepuestosOrden({ almacen: repuestos }).almacen,
      ),
      origen: o.origen as OrigenOrdenTrabajo,
      disparo: (o.disparo as DisparoPreventivo | null) ?? null,
      reservas: await this.reservas(ex, o.id),
      version: o.version,
    };
  }

  /** Reservas de repuestos de la orden con lo pendiente (Fase 26). */
  private async reservas(
    ex: DbOrTx,
    ordenId: string,
  ): Promise<ReservaRepuestoDto[]> {
    const filas = await ex
      .select({
        r: ordenTrabajoReservas,
        almacenCodigo: warehouses.code,
        articuloCodigo: stockArticles.code,
        articuloNombre: stockArticles.name,
      })
      .from(ordenTrabajoReservas)
      .innerJoin(
        warehouses,
        eq(warehouses.id, ordenTrabajoReservas.warehouseId),
      )
      .innerJoin(
        stockArticles,
        eq(stockArticles.id, ordenTrabajoReservas.articleId),
      )
      .where(
        and(
          eq(ordenTrabajoReservas.companyId, this.dbs.getCompanyId()),
          eq(ordenTrabajoReservas.ordenTrabajoId, ordenId),
        ),
      )
      .orderBy(asc(stockArticles.code));
    return filas.map(
      ({ r, almacenCodigo, articuloCodigo, articuloNombre }) => ({
        id: r.id,
        almacenId: r.warehouseId,
        almacenCodigo,
        articuloId: r.articleId,
        articuloCodigo,
        articuloNombre,
        cantidad: Number(r.cantidad),
        consumida: Number(r.consumida),
        liberada: Number(r.liberada),
        pendiente: Number(scaledToNumeric(pendienteReserva(r), 3)),
        version: r.version,
      }),
    );
  }

  /** Orden bloqueada, visible para el usuario y con la versión esperada. */
  private async ordenBloqueada(
    tx: Tx,
    id: string,
    version: number | undefined,
  ): Promise<OrdenTrabajo> {
    const [o] = await tx
      .select()
      .from(ordenesTrabajo)
      .where(
        and(
          eq(ordenesTrabajo.id, id),
          eq(ordenesTrabajo.companyId, this.dbs.getCompanyId()),
        ),
      )
      .for('update');
    if (!o)
      throw errorEam('EAM_WO_NOT_FOUND', 'Orden de trabajo no encontrada');
    // Visibilidad del equipo (rol obra) con la misma regla que el resto.
    await this.equiposEam.equipo(tx, o.equipoId);
    verificarVersion(o.version, version);
    return o;
  }

  private exigirViva(o: OrdenTrabajo, que: string): void {
    if (!ESTADOS_ORDEN_CONSUMO.includes(o.status as EstadoOrdenTrabajo)) {
      throw errorEam(
        'EAM_WO_NOT_CONSUMABLE',
        `La orden está ${o.status}: solo se ${que} en órdenes vivas`,
      );
    }
  }

  private async subirVersion(
    tx: Tx,
    o: OrdenTrabajo,
    detalle: Record<string, unknown>,
  ): Promise<void> {
    await tx
      .update(ordenesTrabajo)
      .set({
        version: sql`${ordenesTrabajo.version} + 1`,
        updatedAt: new Date(),
      })
      .where(eq(ordenesTrabajo.id, o.id));
    await this.audit.registrar(tx, {
      entityType: 'orden_trabajo',
      entityId: o.id,
      action: 'update',
      oldData: { version: o.version },
      newData: { version: o.version + 1, ...detalle },
    });
  }

  /**
   * Reserva repuestos del almacén para la orden (Fase 26): sube la cantidad
   * reservada del saldo sin superar lo libre y acumula la reserva de la
   * orden por almacén y artículo. Solo en órdenes vivas; `If-Match`.
   */
  async reservarRepuestos(
    id: string,
    input: ReservaRepuestosInput,
    version: number | undefined,
  ): Promise<OrdenTrabajoDto> {
    const d = reservaRepuestosSchema.parse(input);
    const companyId = this.dbs.getCompanyId();
    await this.dbs.db.transaction(async (tx) => {
      const o = await this.ordenBloqueada(tx, id, version);
      this.exigirViva(o, 'reservan repuestos');
      const lineas = [...d.lineas].sort((a, b) =>
        a.articuloId.localeCompare(b.articuloId),
      );
      const hechas: Record<string, unknown>[] = [];
      for (const l of lineas) {
        const cantidad = l.cantidad.toFixed(3);
        const saldo = await this.almacen.reservarEnTx(tx, companyId, {
          almacenId: d.almacenId,
          articuloId: l.articuloId,
          cantidad,
          ordenProjectId: o.projectId,
        });
        const [previa] = await tx
          .select()
          .from(ordenTrabajoReservas)
          .where(
            and(
              eq(ordenTrabajoReservas.companyId, companyId),
              eq(ordenTrabajoReservas.ordenTrabajoId, o.id),
              eq(ordenTrabajoReservas.warehouseId, d.almacenId),
              eq(ordenTrabajoReservas.articleId, l.articuloId),
            ),
          )
          .for('update');
        if (previa) {
          const nueva = scaledToNumeric(
            toScaled(previa.cantidad, 3) + toScaled(cantidad, 3),
            3,
          );
          await tx
            .update(ordenTrabajoReservas)
            .set({
              cantidad: nueva,
              version: previa.version + 1,
              updatedAt: new Date(),
            })
            .where(eq(ordenTrabajoReservas.id, previa.id));
          await this.audit.registrar(tx, {
            entityType: 'orden_trabajo_reserva',
            entityId: previa.id,
            action: 'update',
            oldData: { cantidad: previa.cantidad },
            newData: { cantidad: nueva },
          });
        } else {
          const [r] = await tx
            .insert(ordenTrabajoReservas)
            .values({
              companyId,
              ordenTrabajoId: o.id,
              warehouseId: d.almacenId,
              articleId: l.articuloId,
              cantidad,
              createdBy: getRequestContext()?.userId ?? null,
            })
            .returning();
          await this.audit.registrar(tx, {
            entityType: 'orden_trabajo_reserva',
            entityId: r.id,
            action: 'create',
            newData: r,
          });
        }
        hechas.push({
          articuloId: l.articuloId,
          cantidad,
          reservadaSaldo: saldo.despues,
        });
      }
      await this.subirVersion(tx, o, {
        repuestosReservados: hechas,
        almacenId: d.almacenId,
      });
    });
    return this.detalle(id);
  }

  /** Suelta lo pendiente de una reserva (o parte), a mano. */
  async liberarReserva(
    id: string,
    input: LiberarReservaInput,
    version: number | undefined,
  ): Promise<OrdenTrabajoDto> {
    const d = liberarReservaSchema.parse(input);
    await this.dbs.db.transaction(async (tx) => {
      const o = await this.ordenBloqueada(tx, id, version);
      const [r] = await tx
        .select()
        .from(ordenTrabajoReservas)
        .where(
          and(
            eq(ordenTrabajoReservas.id, d.reservaId),
            eq(ordenTrabajoReservas.ordenTrabajoId, o.id),
          ),
        )
        .for('update');
      if (!r)
        throw errorEam('EAM_RESERVATION_NOT_FOUND', 'Reserva no encontrada');
      const pendiente = pendienteReserva(r);
      const pide =
        d.cantidad === undefined ? pendiente : toScaled(d.cantidad, 3);
      if (pide <= 0n || pide > pendiente) {
        throw errorEam(
          'EAM_PARTS_QUANTITY_INVALID',
          `Solo quedan ${scaledToNumeric(pendiente, 3)} pendientes en la reserva`,
        );
      }
      await this.soltarReserva(tx, r, pide, 'liberada');
      await this.subirVersion(tx, o, {
        reservaLiberada: r.id,
        cantidad: scaledToNumeric(pide, 3),
      });
    });
    return this.detalle(id);
  }

  /** Mueve `cantidad` (milésimas) de pendiente a consumida o liberada, y suelta el saldo. */
  private async soltarReserva(
    tx: Tx,
    r: typeof ordenTrabajoReservas.$inferSelect,
    cantidad: bigint,
    destino: 'consumida' | 'liberada',
  ): Promise<void> {
    if (cantidad <= 0n) return;
    const nuevo = scaledToNumeric(toScaled(r[destino], 3) + cantidad, 3);
    await tx
      .update(ordenTrabajoReservas)
      .set({
        [destino]: nuevo,
        version: r.version + 1,
        updatedAt: new Date(),
      })
      .where(eq(ordenTrabajoReservas.id, r.id));
    await this.almacen.liberarReservaEnTx(tx, r.companyId, {
      almacenId: r.warehouseId,
      articuloId: r.articleId,
      cantidad: scaledToNumeric(cantidad, 3),
    });
    await this.audit.registrar(tx, {
      entityType: 'orden_trabajo_reserva',
      entityId: r.id,
      action: 'update',
      oldData: { [destino]: r[destino] },
      newData: { [destino]: nuevo },
    });
  }

  /** Al cerrar o cancelar, lo pendiente de todas las reservas se libera. */
  private async liberarReservasEnTx(tx: Tx, ordenId: string): Promise<void> {
    const filas = await tx
      .select()
      .from(ordenTrabajoReservas)
      .where(eq(ordenTrabajoReservas.ordenTrabajoId, ordenId))
      .orderBy(asc(ordenTrabajoReservas.articleId))
      .for('update');
    for (const r of filas) {
      await this.soltarReserva(tx, r, pendienteReserva(r), 'liberada');
    }
  }

  /**
   * Devuelve al almacén repuestos consumidos en la orden (Fase 26): al
   * mismo almacén, sin superar lo consumido neto, al coste con que se
   * consumieron (revierte el 6220) y con sus lotes. Solo en órdenes vivas
   * (el coste de una cerrada ya está fijado); `If-Match`; período cerrado →
   * FISCAL_PERIOD_CLOSED.
   */
  async devolverRepuestos(
    id: string,
    input: DevolucionRepuestosInput,
    version: number | undefined,
  ): Promise<OrdenTrabajoDto> {
    const d = devolucionRepuestosSchema.parse(input);
    const companyId = this.dbs.getCompanyId();
    await this.dbs.db.transaction(async (tx) => {
      const o = await this.ordenBloqueada(tx, id, version);
      this.exigirViva(o, 'devuelven repuestos');
      if (d.fecha > hoyMadrid() || d.fecha < o.fechaAviso) {
        throw errorEam(
          'EAM_WO_DATES_INVALID',
          'La devolución no puede ser futura ni anterior al aviso',
        );
      }
      const movimientos = await this.almacen.devolucionMantenimientoEnTx(
        tx,
        companyId,
        {
          almacenId: d.almacenId,
          ordenTrabajoId: o.id,
          ordenNumero: o.numero,
          fecha: d.fecha,
          notas: d.notas ?? null,
          cuentaGasto: CUENTA_REPARACIONES,
          lineas: d.lineas.map((l) => ({
            articuloId: l.articuloId,
            cantidad: l.cantidad.toFixed(3),
            lotes: l.lotes,
          })),
        },
      );
      await this.subirVersion(tx, o, {
        repuestosDevueltos: movimientos,
        almacenId: d.almacenId,
        fecha: d.fecha,
      });
    });
    return this.detalle(id);
  }

  /**
   * Consume repuestos del almacén en la orden (Fase 16): FEFO o lotes
   * indicados, sin superar lo disponible (no reservado), valorados al PMP y
   * contabilizados a reparaciones (6220) sin obra; período cerrado →
   * FISCAL_PERIOD_CLOSED. Solo en órdenes vivas; sube la versión de la orden.
   */
  async consumirRepuestos(
    id: string,
    input: ConsumoRepuestosInput,
    version: number | undefined,
  ): Promise<OrdenTrabajoDto> {
    const d = consumoRepuestosSchema.parse(input);
    const companyId = this.dbs.getCompanyId();
    await this.dbs.db.transaction(async (tx) => {
      const o = await this.ordenBloqueada(tx, id, version);
      this.exigirViva(o, 'consumen repuestos');
      if (d.fecha > hoyMadrid() || d.fecha < o.fechaAviso) {
        throw errorEam(
          'EAM_WO_DATES_INVALID',
          'El consumo no puede ser futuro ni anterior al aviso',
        );
      }
      // Lo consumido suelta primero su reserva de la orden (Fase 26): así el
      // consumo puede usar lo que la orden tenía reservado.
      for (const l of [...d.lineas].sort((a, b) =>
        a.articuloId.localeCompare(b.articuloId),
      )) {
        const [r] = await tx
          .select()
          .from(ordenTrabajoReservas)
          .where(
            and(
              eq(ordenTrabajoReservas.companyId, companyId),
              eq(ordenTrabajoReservas.ordenTrabajoId, o.id),
              eq(ordenTrabajoReservas.warehouseId, d.almacenId),
              eq(ordenTrabajoReservas.articleId, l.articuloId),
            ),
          )
          .for('update');
        if (!r) continue;
        const suelta = reservaALiberar({
          pendiente: scaledToNumeric(pendienteReserva(r), 3),
          cantidad: l.cantidad.toFixed(3),
        });
        await this.soltarReserva(tx, r, suelta, 'consumida');
      }
      const movimientos = await this.almacen.consumoMantenimientoEnTx(
        tx,
        companyId,
        {
          almacenId: d.almacenId,
          ordenTrabajoId: o.id,
          ordenNumero: o.numero,
          ordenProjectId: o.projectId,
          fecha: d.fecha,
          notas: d.notas ?? null,
          cuentaGasto: CUENTA_REPARACIONES,
          lineas: d.lineas.map((l) => ({
            articuloId: l.articuloId,
            cantidad: l.cantidad.toFixed(3),
            lotes: l.lotes,
          })),
        },
      );
      await this.subirVersion(tx, o, {
        repuestosConsumidos: movimientos,
        almacenId: d.almacenId,
        fecha: d.fecha,
      });
    });
    return this.detalle(id);
  }

  /** Filtro de visibilidad del rol obra: órdenes de sus obras o de equipos asignados a ellas. */
  private async filtroObra(): Promise<SQL | undefined | null> {
    const obras = await this.dbs.getObrasAccesibles();
    if (obras === null) return undefined;
    if (obras.length === 0) return null;
    return or(
      inArray(ordenesTrabajo.projectId, obras),
      inArray(
        ordenesTrabajo.equipoId,
        this.dbs.db
          .select({ id: equipoAsignaciones.equipoId })
          .from(equipoAsignaciones)
          .where(inArray(equipoAsignaciones.projectId, obras)),
      ),
    );
  }

  async listar(q: OrdenesQuery): Promise<OrdenTrabajoDto[]> {
    const visible = await this.filtroObra();
    if (visible === null) return [];
    const filtros: SQL[] = [
      eq(ordenesTrabajo.companyId, this.dbs.getCompanyId()),
    ];
    if (visible) filtros.push(visible);
    if (q.equipoId) filtros.push(eq(ordenesTrabajo.equipoId, q.equipoId));
    if (q.projectId) filtros.push(eq(ordenesTrabajo.projectId, q.projectId));
    if (q.estado) filtros.push(eq(ordenesTrabajo.status, q.estado));
    if (q.tipo) filtros.push(eq(ordenesTrabajo.tipo, q.tipo));
    const filas = await this.dbs.db
      .select()
      .from(ordenesTrabajo)
      .where(and(...filtros))
      .orderBy(desc(ordenesTrabajo.fechaAviso), desc(ordenesTrabajo.numero))
      .limit(300);
    return Promise.all(filas.map((o) => this.dto(this.dbs.db, o)));
  }

  async detalle(id: string): Promise<OrdenTrabajoDto> {
    const visible = await this.filtroObra();
    const [o] =
      visible === null
        ? []
        : await this.dbs.db
            .select()
            .from(ordenesTrabajo)
            .where(
              and(
                eq(ordenesTrabajo.id, id),
                eq(ordenesTrabajo.companyId, this.dbs.getCompanyId()),
                ...(visible ? [visible] : []),
              ),
            );
    if (!o)
      throw errorEam('EAM_WO_NOT_FOUND', 'Orden de trabajo no encontrada');
    return this.dto(this.dbs.db, o);
  }

  private async numero(tx: Tx, fecha: string): Promise<string> {
    const companyId = this.dbs.getCompanyId();
    await tx.execute(
      sql`select pg_advisory_xact_lock(hashtext(${`orden-trabajo:${companyId}`}))`,
    );
    const anio = fecha.slice(0, 4);
    const [n] = await tx
      .select({ n: sql<number>`count(*)::int` })
      .from(ordenesTrabajo)
      .where(
        and(
          eq(ordenesTrabajo.companyId, companyId),
          like(ordenesTrabajo.numero, `OT-${anio}-%`),
        ),
      );
    return `OT-${anio}-${String((n?.n ?? 0) + 1).padStart(4, '0')}`;
  }

  /** Alta en la transacción del llamador (aviso manual o generación desde un plan). */
  private async crearEnTx(
    tx: Tx,
    e: Equipo,
    d: ReturnType<typeof ordenCreateSchema.parse>,
    origen: OrigenOrdenTrabajo = 'manual',
    disparo: DisparoPreventivo | null = null,
  ): Promise<OrdenTrabajo> {
    if (e.estado === 'baja')
      throw errorEam('EAM_EQUIPMENT_RETIRED', 'El equipo está dado de baja');
    if (d.fechaAviso > hoyMadrid())
      throw errorEam('EAM_WO_DATES_INVALID', 'El aviso no puede ser futuro');
    if (d.fechaPlanificada && d.fechaPlanificada < d.fechaAviso) {
      throw errorEam(
        'EAM_WO_DATES_INVALID',
        'La fecha planificada es anterior al aviso',
      );
    }
    if (d.projectId) await this.equiposEam.obraAccesible(tx, d.projectId);
    if (d.planId) {
      const [p] = await tx
        .select({ equipoId: planesMantenimiento.equipoId })
        .from(planesMantenimiento)
        .where(
          and(
            eq(planesMantenimiento.id, d.planId),
            eq(planesMantenimiento.companyId, e.companyId),
          ),
        );
      if (!p || p.equipoId !== e.id)
        throw errorEam('EAM_PLAN_NOT_FOUND', 'El plan no es de este equipo');
    }
    try {
      const [o] = await tx
        .insert(ordenesTrabajo)
        .values({
          companyId: e.companyId,
          numero: await this.numero(tx, d.fechaAviso),
          equipoId: e.id,
          planId: d.planId ?? null,
          tipo: d.tipo,
          prioridad: d.prioridad,
          projectId: d.projectId ?? null,
          descripcion: d.descripcion,
          fechaAviso: d.fechaAviso,
          fechaPlanificada: d.fechaPlanificada ?? null,
          origen,
          disparo,
          createdBy: getRequestContext()?.userId ?? null,
        })
        .returning();
      await this.audit.registrar(tx, {
        entityType: 'orden_trabajo',
        entityId: o.id,
        action: 'create',
        newData: o,
      });
      return o;
    } catch (err) {
      if ((err as { code?: string }).code === '23505') {
        throw errorEam(
          'EAM_WO_PLAN_OPEN',
          'El plan ya tiene una orden de trabajo viva',
        );
      }
      throw err;
    }
  }

  /**
   * Aviso u orden. El rol obra solo puede dar avisos correctivos de equipos
   * asignados a sus obras, imputados a una de ellas.
   */
  async crear(input: OrdenCreateInput): Promise<OrdenTrabajoDto> {
    const d = ordenCreateSchema.parse(input);
    const obras = await this.dbs.getObrasAccesibles();
    if (
      obras !== null &&
      (d.tipo !== 'correctiva' || !d.projectId || d.planId)
    ) {
      throw new ForbiddenException({
        code: 'FORBIDDEN',
        message:
          'Desde obra solo se dan avisos de avería (correctivos) imputados a la obra',
      });
    }
    const o = await this.dbs.db.transaction(async (tx) => {
      const e = await this.equiposEam.equipo(tx, d.equipoId, true);
      return this.crearEnTx(tx, e, d);
    });
    return this.dto(this.dbs.db, o);
  }

  /**
   * Genera las órdenes preventivas de los planes activos vencidos o próximos
   * que no tienen orden viva (idempotente: el índice único lo garantiza).
   */
  async generarDesdePlanes(fecha?: string): Promise<OrdenTrabajoDto[]> {
    const hoy = fecha ?? hoyMadrid();
    const companyId = this.dbs.getCompanyId();
    const creadas = await this.dbs.db.transaction(async (tx) => {
      const planes = await tx
        .select({
          id: planesMantenimiento.id,
          equipoId: planesMantenimiento.equipoId,
        })
        .from(planesMantenimiento)
        .innerJoin(equipos, eq(equipos.id, planesMantenimiento.equipoId))
        .where(
          and(
            eq(planesMantenimiento.companyId, companyId),
            eq(planesMantenimiento.activo, true),
            ne(equipos.estado, 'baja'),
            sql`${equipos.deletedAt} IS NULL`,
          ),
        );
      const out: OrdenTrabajo[] = [];
      for (const p of planes) {
        const plan = await this.equiposEam.plan(tx, p.id);
        if (plan.estado === 'al_dia' || plan.ordenAbiertaId) continue;
        const e = await this.equiposEam.equipo(tx, p.equipoId, true);
        out.push(
          await this.crearEnTx(
            tx,
            e,
            {
              equipoId: e.id,
              tipo:
                plan.tipo === 'itv'
                  ? 'itv'
                  : plan.tipo === 'revision'
                    ? 'revision'
                    : 'preventiva',
              prioridad: plan.estado === 'vencido' ? 'alta' : 'media',
              planId: p.id,
              projectId: null,
              descripcion: `${plan.nombre} (${plan.estado === 'vencido' ? 'vencido' : 'próximo'} por ${plan.criterio})`,
              fechaAviso: hoy,
              fechaPlanificada:
                plan.fechaProxima && plan.fechaProxima >= hoy
                  ? plan.fechaProxima
                  : hoy,
            },
            'plan',
          ),
        );
      }
      return out;
    });
    return Promise.all(creadas.map((o) => this.dto(this.dbs.db, o)));
  }

  /**
   * Evalúa un plan bloqueado y, si vence y no tiene orden viva, crea su
   * orden en un savepoint (Fase 26): si otra transacción la acaba de crear,
   * el índice único de orden viva por plan lo rechaza y aquí se informa sin
   * abortar la transacción del llamador. Idempotente.
   */
  private async evaluarPlanEnTx(
    tx: Tx,
    planId: string,
    e: Equipo,
    hoy: string,
    evento: string,
    o: { soloAutomaticos: boolean; simular: boolean },
  ): Promise<LineaEvaluacionPreventivo> {
    const [p] = await tx
      .select()
      .from(planesMantenimiento)
      .where(eq(planesMantenimiento.id, planId))
      .for('update');
    const plan = await this.equiposEam.planDto(tx, p, e, hoy);
    const decision = decidirGeneracionPreventiva({
      plan: {
        nombre: plan.nombre,
        tipo: plan.tipo,
        activo: plan.activo,
        generacionAutomatica: plan.generacionAutomatica,
      },
      estado: plan,
      ordenAbiertaId: plan.ordenAbiertaId,
      equipoBaja: e.estado === 'baja',
      soloAutomaticos: o.soloAutomaticos,
    });
    const linea: LineaEvaluacionPreventivo = {
      planId,
      planNombre: plan.nombre,
      equipoId: e.id,
      equipoNombre: e.nombre,
      estado: plan.estado,
      criterio: plan.criterio,
      motivo: decision.motivo,
      ordenId: plan.ordenAbiertaId,
      ordenNumero: null,
    };
    if (!decision.generar || o.simular) return linea;
    const disparo: DisparoPreventivo = {
      estado: plan.estado,
      criterio: plan.criterio,
      fechaProxima: plan.fechaProxima,
      horasProximas: plan.horasProximas,
      kmProximos: plan.kmProximos,
      ciclosProximos: plan.ciclosProximos,
      contadores: {
        horas: Number(e.contadorHoras),
        km: Number(e.contadorKm),
        ciclos: Number(e.contadorCiclos),
      },
      evento,
      fecha: hoy,
    };
    try {
      const creada = await tx.transaction((sp) =>
        this.crearEnTx(
          sp,
          e,
          {
            equipoId: e.id,
            tipo: decision.tipoOrden,
            prioridad: decision.prioridad,
            planId,
            projectId: null,
            descripcion: decision.descripcion,
            fechaAviso: hoy,
            fechaPlanificada:
              plan.fechaProxima && plan.fechaProxima >= hoy
                ? plan.fechaProxima
                : hoy,
          },
          // Planes automáticos: «automatica»; los demás, generados a petición.
          plan.generacionAutomatica ? 'automatica' : 'plan',
          disparo,
        ),
      );
      return { ...linea, ordenId: creada.id, ordenNumero: creada.numero };
    } catch (err) {
      if (
        err instanceof HttpException &&
        (err.getResponse() as { code?: string }).code === 'EAM_WO_PLAN_OPEN'
      ) {
        return { ...linea, motivo: 'ORDEN_VIVA' };
      }
      throw err;
    }
  }

  /**
   * Preventivo automático tras una lectura aceptada (Fase 26): evalúa los
   * planes automáticos activos del equipo y genera las órdenes que venzan,
   * en la transacción de la lectura. Devuelve los ids creados.
   */
  async generarAutomaticasEnTx(
    tx: Tx,
    e: Equipo,
    evento: string,
  ): Promise<string[]> {
    if (e.estado === 'baja') return [];
    const planes = await tx
      .select({ id: planesMantenimiento.id })
      .from(planesMantenimiento)
      .where(
        and(
          eq(planesMantenimiento.companyId, e.companyId),
          eq(planesMantenimiento.equipoId, e.id),
          eq(planesMantenimiento.activo, true),
          eq(planesMantenimiento.generacionAutomatica, true),
        ),
      )
      .orderBy(asc(planesMantenimiento.id));
    const hoy = hoyMadrid();
    const ids: string[] = [];
    for (const p of planes) {
      const l = await this.evaluarPlanEnTx(tx, p.id, e, hoy, evento, {
        soloAutomaticos: true,
        simular: false,
      });
      if (l.motivo === 'GENERAR' && l.ordenId) ids.push(l.ordenId);
    }
    return ids;
  }

  /**
   * Evaluación del preventivo por contador o calendario (Fase 26): recorre
   * los planes activos (solo los automáticos, por defecto) y genera las
   * órdenes que venzan sin duplicar una viva; con `simular`, solo informa.
   * Los planes por calendario vencen aunque no llegue ninguna lectura: esta
   * evaluación es la que los dispara (a mano, desde la web, MCP o un cron).
   */
  async evaluarPreventivo(
    input: EvaluarPreventivoInput,
  ): Promise<EvaluacionPreventivoDto> {
    const d = evaluarPreventivoSchema.parse(input);
    const hoy = d.fecha ?? hoyMadrid();
    if (hoy > hoyMadrid()) {
      throw errorEam(
        'EAM_WO_DATES_INVALID',
        'La evaluación no puede hacerse a una fecha futura',
      );
    }
    const companyId = this.dbs.getCompanyId();
    const lineas = await this.dbs.db.transaction(async (tx) => {
      if (d.equipoId) await this.equiposEam.equipo(tx, d.equipoId);
      const obras = await this.dbs.getObrasAccesibles();
      const planes = await tx
        .select({
          id: planesMantenimiento.id,
          equipoId: planesMantenimiento.equipoId,
        })
        .from(planesMantenimiento)
        .innerJoin(equipos, eq(equipos.id, planesMantenimiento.equipoId))
        .where(
          and(
            eq(planesMantenimiento.companyId, companyId),
            eq(planesMantenimiento.activo, true),
            ...(d.soloAutomaticos
              ? [eq(planesMantenimiento.generacionAutomatica, true)]
              : []),
            ...(d.equipoId
              ? [eq(planesMantenimiento.equipoId, d.equipoId)]
              : []),
            ne(equipos.estado, 'baja'),
            sql`${equipos.deletedAt} IS NULL`,
            // Rol obra: solo equipos asignados a sus obras.
            ...(obras === null
              ? []
              : obras.length === 0
                ? [sql`false`]
                : [
                    inArray(
                      equipos.id,
                      tx
                        .select({ id: equipoAsignaciones.equipoId })
                        .from(equipoAsignaciones)
                        .where(inArray(equipoAsignaciones.projectId, obras)),
                    ),
                  ]),
          ),
        )
        .orderBy(
          asc(planesMantenimiento.equipoId),
          asc(planesMantenimiento.id),
        );
      const out: LineaEvaluacionPreventivo[] = [];
      for (const p of planes) {
        const e = await this.equiposEam.equipo(tx, p.equipoId, true);
        out.push(
          await this.evaluarPlanEnTx(tx, p.id, e, hoy, 'evaluacion', {
            soloAutomaticos: d.soloAutomaticos,
            simular: d.simular,
          }),
        );
      }
      if (!d.simular) {
        await this.audit.registrar(tx, {
          entityType: 'evaluacion_preventivo',
          entityId: companyId,
          action: 'create',
          newData: {
            fecha: hoy,
            soloAutomaticos: d.soloAutomaticos,
            equipoId: d.equipoId ?? null,
            generadas: out
              .filter((l) => l.motivo === 'GENERAR')
              .map((l) => l.ordenNumero),
          },
        });
      }
      return out;
    });
    return {
      fecha: hoy,
      simulacion: d.simular,
      evaluados: lineas.length,
      generadas: lineas.filter((l) => l.motivo === 'GENERAR' && l.ordenId)
        .length,
      lineas,
    };
  }

  /** Devuelve el equipo a operativo si no le queda otra orden en curso. */
  private async liberarEquipo(tx: Tx, equipoId: string, ordenId: string) {
    const [otra] = await tx
      .select({ id: ordenesTrabajo.id })
      .from(ordenesTrabajo)
      .where(
        and(
          eq(ordenesTrabajo.equipoId, equipoId),
          eq(ordenesTrabajo.status, 'en_curso'),
          ne(ordenesTrabajo.id, ordenId),
        ),
      )
      .limit(1);
    if (!otra) {
      await tx
        .update(equipos)
        .set({ estado: 'operativo', updatedAt: new Date() })
        .where(
          and(
            eq(equipos.id, equipoId),
            inArray(equipos.estado, ['en_mantenimiento', 'averiado']),
          ),
        );
    }
  }

  async accion(
    id: string,
    input: OrdenAccionInput,
    version: number | undefined,
  ): Promise<OrdenTrabajoDto> {
    const d = ordenAccionSchema.parse(input);
    const hoy = hoyMadrid();
    await this.dbs.db.transaction(async (tx) => {
      const [o] = await tx
        .select()
        .from(ordenesTrabajo)
        .where(
          and(
            eq(ordenesTrabajo.id, id),
            eq(ordenesTrabajo.companyId, this.dbs.getCompanyId()),
          ),
        )
        .for('update');
      if (!o)
        throw errorEam('EAM_WO_NOT_FOUND', 'Orden de trabajo no encontrada');
      verificarVersion(o.version, version);
      const de = o.status as EstadoOrdenTrabajo;
      const a = DESTINO_ACCION_ORDEN[d.accion];
      // Misma máquina que cambiarEstado, pero con el código de error del dominio.
      if (!ORDEN_TRABAJO_TRANSITIONS[de].includes(a)) {
        throw errorEam(
          'EAM_WO_INVALID_TRANSITION',
          `Una orden ${de} no puede pasar a ${a}`,
        );
      }
      if (d.fecha > hoy)
        throw errorEam('EAM_WO_DATES_INVALID', 'La fecha no puede ser futura');
      const e = await this.equiposEam.equipo(tx, o.equipoId, true);
      const extra: Record<string, unknown> = {};

      if (d.accion === 'planificar') {
        if (!d.fechaPlanificada || d.fechaPlanificada < o.fechaAviso) {
          throw errorEam(
            'EAM_WO_DATES_INVALID',
            'Indica una fecha planificada no anterior al aviso',
          );
        }
        extra.fechaPlanificada = d.fechaPlanificada;
      } else if (d.accion === 'iniciar') {
        if (d.fecha < o.fechaAviso)
          throw errorEam(
            'EAM_WO_DATES_INVALID',
            'El inicio es anterior al aviso',
          );
        extra.inicio = d.fecha;
        await tx
          .update(equipos)
          .set({ estado: 'en_mantenimiento', updatedAt: new Date() })
          .where(eq(equipos.id, e.id));
      } else if (d.accion === 'cancelar') {
        if (!d.motivo || d.motivo.trim().length < 3) {
          throw errorEam(
            'EAM_WO_REASON_REQUIRED',
            'Indica el motivo de la cancelación',
          );
        }
        // Con repuestos consumidos netos no se cancela: o se devuelven todos
        // al almacén (Fase 26) o se cierra con su coste.
        const neto = (await this.repuestos(tx, o.id)).reduce(
          (s, r) => s + toScaled(r.cantidad, 3),
          0n,
        );
        if (neto !== 0n) {
          throw errorEam(
            'EAM_WO_HAS_PARTS',
            'La orden tiene repuestos consumidos del almacén: devuélvelos o ciérrala con su coste (no se cancela)',
          );
        }
        await this.liberarReservasEnTx(tx, o.id);
        extra.motivoCancelacion = d.motivo;
        if (de === 'en_curso') await this.liberarEquipo(tx, e.id, o.id);
      } else {
        // Cierre: parada, coste, contadores, plan e histórico.
        const repuestosAlmacen = await this.repuestos(tx, o.id);
        reglaEam(() =>
          validarCierreOrden({
            inicio: o.inicio!,
            fin: d.fecha,
            hoy,
            horasParada: d.horasParada,
          }),
        );
        // Repuestos: los del almacén (ya al PMP y en 6220) más los que se
        // informen a mano; cuentan una sola vez en el coste de la orden.
        const rep = reglaEam(() =>
          costeRepuestosOrden({
            almacen: repuestosAlmacen,
            otros: d.costeRepuestos,
          }),
        );
        const c = reglaEam(() =>
          costeOrden({
            horasManoObra: d.horasManoObra,
            tarifaManoObra: d.tarifaManoObra,
            repuestos: centsToNumeric(rep.total),
            externo: d.costeExterno,
          }),
        );
        if (d.proveedorId) {
          const [pv] = await tx
            .select({ id: proveedores.id })
            .from(proveedores)
            .where(
              and(
                eq(proveedores.id, d.proveedorId),
                eq(proveedores.companyId, e.companyId),
              ),
            );
          if (!pv)
            throw errorEam('EAM_WO_COST_INVALID', 'Proveedor no encontrado');
        }
        if (d.lecturaHoras !== undefined && d.lecturaHoras !== null) {
          await this.equiposEam.registrarLecturaEnTx(
            tx,
            e,
            { tipo: 'horas', fecha: d.fecha, valor: d.lecturaHoras },
            'orden',
            o.id,
          );
        }
        if (d.lecturaKm !== undefined && d.lecturaKm !== null) {
          await this.equiposEam.registrarLecturaEnTx(
            tx,
            e,
            { tipo: 'km', fecha: d.fecha, valor: d.lecturaKm },
            'orden',
            o.id,
          );
        }
        if (d.lecturaCiclos !== undefined && d.lecturaCiclos !== null) {
          await this.equiposEam.registrarLecturaEnTx(
            tx,
            e,
            { tipo: 'ciclos', fecha: d.fecha, valor: d.lecturaCiclos },
            'orden',
            o.id,
          );
        }
        // Lo reservado y no consumido vuelve a quedar libre (Fase 26).
        await this.liberarReservasEnTx(tx, o.id);
        let proxima: string | null = null;
        if (o.planId) {
          const [p] = await tx
            .select()
            .from(planesMantenimiento)
            .where(eq(planesMantenimiento.id, o.planId))
            .for('update');
          await tx
            .update(planesMantenimiento)
            .set({
              ultimaFecha: d.fecha,
              ultimaHoras: e.contadorHoras,
              ultimaKm: e.contadorKm,
              ultimaCiclos: e.contadorCiclos,
              version: sql`${planesMantenimiento.version} + 1`,
              updatedAt: new Date(),
            })
            .where(eq(planesMantenimiento.id, o.planId));
          await this.audit.registrar(tx, {
            entityType: 'plan_mantenimiento',
            entityId: o.planId,
            action: 'update',
            oldData: {
              ultimaFecha: p.ultimaFecha,
              ultimaHoras: p.ultimaHoras,
              ultimaKm: p.ultimaKm,
              ultimaCiclos: p.ultimaCiclos,
            },
            newData: {
              ultimaFecha: d.fecha,
              ultimaHoras: e.contadorHoras,
              ultimaKm: e.contadorKm,
              ultimaCiclos: e.contadorCiclos,
              ordenTrabajoId: o.id,
            },
          });
          if (p.periodicidadDias)
            proxima = addDays(d.fecha, p.periodicidadDias);
        }
        const [hist] = await tx
          .insert(mantenimientosEquipo)
          .values({
            companyId: e.companyId,
            equipoId: e.id,
            tipo: TIPO_HISTORICO[o.tipo as TipoOrdenTrabajo],
            fecha: d.fecha,
            proveedorId: d.proveedorId ?? null,
            coste: centsToNumeric(c.total),
            proximaRevisionFecha: proxima,
            descripcion: `${o.numero}: ${o.descripcion}`.slice(0, 1000),
            ordenTrabajoId: o.id,
          })
          .returning({ id: mantenimientosEquipo.id });
        Object.assign(extra, {
          fin: d.fecha,
          horasParada: (d.horasParada ?? 0).toFixed(2),
          horasManoObra: (d.horasManoObra ?? 0).toFixed(2),
          tarifaManoObra: (d.tarifaManoObra ?? 0).toFixed(2),
          costeManoObra: centsToNumeric(c.manoObra),
          costeRepuestos: centsToNumeric(c.repuestos),
          costeExterno: centsToNumeric(c.externo),
          costeTotal: centsToNumeric(c.total),
          proveedorId: d.proveedorId ?? null,
          lecturaHoras: d.lecturaHoras?.toFixed(2) ?? null,
          lecturaKm: d.lecturaKm?.toFixed(2) ?? null,
          notasCierre: d.notas ?? null,
        });
        await this.liberarEquipo(tx, e.id, o.id);
        await this.audit.registrar(tx, {
          entityType: 'mantenimiento_equipo',
          entityId: hist.id,
          action: 'create',
          newData: {
            equipoId: e.id,
            ordenTrabajoId: o.id,
            coste: centsToNumeric(c.total),
          },
        });
      }
      await cambiarEstado(
        tx,
        ordenesTrabajo,
        'orden_trabajo',
        o.id,
        de,
        a,
        extra,
        o.version,
      );
      const antes: Record<string, unknown> = { status: de };
      for (const k of Object.keys(extra))
        antes[k] = (o as Record<string, unknown>)[k];
      await this.audit.registrar(tx, {
        entityType: 'orden_trabajo',
        entityId: o.id,
        action: 'update',
        oldData: antes,
        newData: diferenciasAuditoria(antes, { status: a, ...extra }),
        meta: { accion: d.accion, fecha: d.fecha },
      });
    });
    return this.detalle(id);
  }
}
