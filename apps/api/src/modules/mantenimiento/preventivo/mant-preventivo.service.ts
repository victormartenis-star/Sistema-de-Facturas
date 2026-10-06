import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { and, asc, eq, inArray, isNull, lte, notInArray } from 'drizzle-orm';
import {
  MantTareaPreventiva,
  contacts,
  mantEdificios,
  mantInstalaciones,
  mantOrdenesTrabajo,
  mantTareasPreventivas,
} from '@erp/db';
import {
  MantCalendarioItemDto,
  MantGenerarOrdenesInput,
  MantGenerarOrdenesResultado,
  MantPlanReglamentarioInput,
  MantTareaCreateInput,
  MantTareaDto,
  MantTareaUpdateInput,
  PLANTILLAS_REVISION,
  addDays,
  computeEstadoVencimiento,
  mantGenerarOrdenesSchema,
  mantPlanReglamentarioSchema,
  mantTareaCreateSchema,
  mantTareaUpdateSchema,
  ocurrenciasEnRango,
  todayIso,
} from '@erp/shared';
import { AuditService } from '../../../audit/audit.service';
import { DbService } from '../../../db/db.service';
import { findContactNombre, findEdificioRow, toNum } from '../mant-common';
import { MantOrdenesService } from '../ordenes/mant-ordenes.service';

export interface MantTareasFilter {
  edificioId?: string;
  /** `vencida` | `proxima` | `al_dia` (calculado, se filtra tras leer). */
  vencimiento?: string;
  tipo?: string;
}

const ESTADOS_OT_CERRADOS = ['cerrada', 'cancelada'] as const;

@Injectable()
export class MantPreventivoService {
  constructor(
    private readonly dbs: DbService,
    private readonly audit: AuditService,
    private readonly ordenes: MantOrdenesService,
  ) {}

  async list(filter: MantTareasFilter): Promise<MantTareaDto[]> {
    const companyId = this.dbs.getCompanyId();
    const conditions = [
      eq(mantTareasPreventivas.companyId, companyId),
      isNull(mantTareasPreventivas.deletedAt),
    ];
    if (filter.edificioId)
      conditions.push(eq(mantTareasPreventivas.edificioId, filter.edificioId));
    if (filter.tipo)
      conditions.push(
        eq(
          mantTareasPreventivas.tipo,
          filter.tipo as MantTareaPreventiva['tipo'],
        ),
      );
    const tareas = await this.selectTareas(conditions);
    return filter.vencimiento
      ? tareas.filter(
          (t) => t.activa && t.estadoVencimiento === filter.vencimiento,
        )
      : tareas;
  }

  /** Tareas activas que vencen dentro de `dias` (o ya vencidas): la bandeja de avisos. */
  async vencimientos(dias: number): Promise<MantTareaDto[]> {
    const companyId = this.dbs.getCompanyId();
    return this.selectTareas([
      eq(mantTareasPreventivas.companyId, companyId),
      isNull(mantTareasPreventivas.deletedAt),
      eq(mantTareasPreventivas.activa, true),
      lte(mantTareasPreventivas.proximaFecha, addDays(todayIso(), dias)),
    ]);
  }

  async create(input: MantTareaCreateInput): Promise<MantTareaDto> {
    const companyId = this.dbs.getCompanyId();
    const data = mantTareaCreateSchema.parse(input);
    await findEdificioRow(this.dbs.db, companyId, data.edificioId);
    if (data.instalacionId)
      await this.validarInstalacion(data.edificioId, data.instalacionId);
    if (data.proveedorContactId)
      await findContactNombre(this.dbs.db, companyId, data.proveedorContactId);

    const [row] = await this.dbs.db
      .insert(mantTareasPreventivas)
      .values({
        companyId,
        edificioId: data.edificioId,
        instalacionId: data.instalacionId ?? null,
        nombre: data.nombre,
        tipo: data.tipo,
        normativa: data.normativa ?? null,
        periodicidadMeses: data.periodicidadMeses,
        proximaFecha: data.proximaFecha,
        responsable: data.responsable,
        proveedorContactId: data.proveedorContactId ?? null,
        horasEstimadas: data.horasEstimadas?.toFixed(2) ?? null,
        activa: data.activa,
        notas: data.notas ?? null,
      })
      .returning();
    void this.audit.log({
      entityType: 'mant_tarea_preventiva',
      entityId: row.id,
      action: 'create',
      newData: row,
    });
    return this.get(row.id);
  }

  async get(id: string): Promise<MantTareaDto> {
    const companyId = this.dbs.getCompanyId();
    const [t] = await this.selectTareas([
      eq(mantTareasPreventivas.id, id),
      eq(mantTareasPreventivas.companyId, companyId),
      isNull(mantTareasPreventivas.deletedAt),
    ]);
    if (!t) throw new NotFoundException('Tarea preventiva no encontrada');
    return t;
  }

  async update(id: string, input: MantTareaUpdateInput): Promise<MantTareaDto> {
    const companyId = this.dbs.getCompanyId();
    const before = await this.findRow(id);
    const data = mantTareaUpdateSchema.parse(input);
    if (data.instalacionId)
      await this.validarInstalacion(before.edificioId, data.instalacionId);
    if (data.proveedorContactId)
      await findContactNombre(this.dbs.db, companyId, data.proveedorContactId);

    const [row] = await this.dbs.db
      .update(mantTareasPreventivas)
      .set({
        ...(data.instalacionId !== undefined && {
          instalacionId: data.instalacionId ?? null,
        }),
        ...(data.nombre !== undefined && { nombre: data.nombre }),
        ...(data.tipo !== undefined && { tipo: data.tipo }),
        ...(data.normativa !== undefined && {
          normativa: data.normativa ?? null,
        }),
        ...(data.periodicidadMeses !== undefined && {
          periodicidadMeses: data.periodicidadMeses,
        }),
        ...(data.proximaFecha !== undefined && {
          proximaFecha: data.proximaFecha,
        }),
        ...(data.responsable !== undefined && {
          responsable: data.responsable,
        }),
        ...(data.proveedorContactId !== undefined && {
          proveedorContactId: data.proveedorContactId ?? null,
        }),
        ...(data.horasEstimadas !== undefined && {
          horasEstimadas: data.horasEstimadas?.toFixed(2) ?? null,
        }),
        ...(data.activa !== undefined && { activa: data.activa }),
        ...(data.notas !== undefined && { notas: data.notas ?? null }),
        updatedAt: new Date(),
      })
      .where(eq(mantTareasPreventivas.id, id))
      .returning();
    void this.audit.log({
      entityType: 'mant_tarea_preventiva',
      entityId: id,
      action: 'update',
      oldData: before,
      newData: row,
    });
    return this.get(id);
  }

  async remove(id: string): Promise<void> {
    await this.findRow(id);
    await this.dbs.db
      .update(mantTareasPreventivas)
      .set({ deletedAt: new Date(), updatedAt: new Date() })
      .where(eq(mantTareasPreventivas.id, id));
    void this.audit.log({
      entityType: 'mant_tarea_preventiva',
      entityId: id,
      action: 'delete',
    });
  }

  /**
   * Crea el calendario de revisiones del edificio a partir de su inventario
   * de instalaciones y las plantillas `PLANTILLAS_REVISION`. Idempotente:
   * una tarea con el mismo nombre sobre la misma instalación no se duplica.
   */
  async planReglamentario(
    edificioId: string,
    input: MantPlanReglamentarioInput,
  ): Promise<MantTareaDto[]> {
    const companyId = this.dbs.getCompanyId();
    const data = mantPlanReglamentarioSchema.parse(input);
    await findEdificioRow(this.dbs.db, companyId, edificioId);
    const instalaciones = await this.dbs.db
      .select()
      .from(mantInstalaciones)
      .where(
        and(
          eq(mantInstalaciones.edificioId, edificioId),
          isNull(mantInstalaciones.deletedAt),
        ),
      );
    if (instalaciones.length === 0)
      throw new BadRequestException(
        'El edificio no tiene instalaciones inventariadas',
      );
    const existentes = await this.dbs.db
      .select({
        instalacionId: mantTareasPreventivas.instalacionId,
        nombre: mantTareasPreventivas.nombre,
      })
      .from(mantTareasPreventivas)
      .where(
        and(
          eq(mantTareasPreventivas.edificioId, edificioId),
          isNull(mantTareasPreventivas.deletedAt),
        ),
      );
    const yaHay = new Set(
      existentes.map((e) => `${e.instalacionId}|${e.nombre}`),
    );

    const nuevas = instalaciones.flatMap((inst) =>
      (PLANTILLAS_REVISION[inst.tipo] ?? [])
        .filter((p) => !yaHay.has(`${inst.id}|${p.nombre}`))
        .map((p) => ({
          companyId,
          edificioId,
          instalacionId: inst.id,
          nombre: p.nombre,
          tipo: p.tipo,
          normativa: p.normativa,
          periodicidadMeses: p.periodicidadMeses,
          proximaFecha: data.desde,
          responsable: p.responsable,
          proveedorContactId:
            p.responsable === 'subcontrata' ? inst.mantenedorContactId : null,
        })),
    );
    if (nuevas.length === 0) return [];
    const rows = await this.dbs.db
      .insert(mantTareasPreventivas)
      .values(nuevas)
      .returning({ id: mantTareasPreventivas.id });
    return this.selectTareas([
      inArray(
        mantTareasPreventivas.id,
        rows.map((r) => r.id),
      ),
    ]);
  }

  /** Ocurrencias de todas las tareas activas entre dos fechas (calendario anual). */
  async calendario(
    desde: string,
    hasta: string,
    edificioId?: string,
  ): Promise<MantCalendarioItemDto[]> {
    if (
      !/^\d{4}-\d{2}-\d{2}$/.test(desde) ||
      !/^\d{4}-\d{2}-\d{2}$/.test(hasta)
    )
      throw new BadRequestException('Fechas esperadas en formato AAAA-MM-DD');
    if (hasta < desde)
      throw new BadRequestException('La fecha final debe ser posterior');
    const companyId = this.dbs.getCompanyId();
    const conditions = [
      eq(mantTareasPreventivas.companyId, companyId),
      isNull(mantTareasPreventivas.deletedAt),
      eq(mantTareasPreventivas.activa, true),
    ];
    if (edificioId)
      conditions.push(eq(mantTareasPreventivas.edificioId, edificioId));
    const rows = await this.dbs.db
      .select({
        tarea: mantTareasPreventivas,
        edificioNombre: mantEdificios.nombre,
      })
      .from(mantTareasPreventivas)
      .innerJoin(
        mantEdificios,
        eq(mantTareasPreventivas.edificioId, mantEdificios.id),
      )
      .where(and(...conditions));
    return rows
      .flatMap(({ tarea, edificioNombre }) =>
        ocurrenciasEnRango(
          tarea.proximaFecha,
          tarea.periodicidadMeses,
          desde,
          hasta,
        ).map((fecha) => ({
          fecha,
          tareaId: tarea.id,
          tareaNombre: tarea.nombre,
          tipo: tarea.tipo,
          edificioId: tarea.edificioId,
          edificioNombre,
          responsable: tarea.responsable,
        })),
      )
      .sort((a, b) => a.fecha.localeCompare(b.fecha));
  }

  /**
   * Abre una OT programada por cada tarea activa cuya próxima fecha sea
   * anterior o igual a `hasta`. Idempotente: una tarea con OT viva no
   * genera otra.
   */
  async generarOrdenes(
    input: MantGenerarOrdenesInput,
  ): Promise<MantGenerarOrdenesResultado> {
    const companyId = this.dbs.getCompanyId();
    const data = mantGenerarOrdenesSchema.parse(input);
    const conditions = [
      eq(mantTareasPreventivas.companyId, companyId),
      isNull(mantTareasPreventivas.deletedAt),
      eq(mantTareasPreventivas.activa, true),
      lte(mantTareasPreventivas.proximaFecha, data.hasta),
    ];
    if (data.edificioId)
      conditions.push(eq(mantTareasPreventivas.edificioId, data.edificioId));
    const tareas = await this.dbs.db
      .select()
      .from(mantTareasPreventivas)
      .where(and(...conditions))
      .orderBy(asc(mantTareasPreventivas.proximaFecha));
    const abiertas = await this.ordenesAbiertasPorTarea(
      tareas.map((t) => t.id),
    );

    const resultado: MantGenerarOrdenesResultado = {
      generadas: 0,
      ordenIds: [],
      yaAbiertas: 0,
    };
    for (const t of tareas) {
      if (abiertas.has(t.id)) {
        resultado.yaAbiertas += 1;
        continue;
      }
      const orden = await this.ordenes.create(
        {
          edificioId: t.edificioId,
          instalacionId: t.instalacionId,
          tipo: t.tipo === 'reglamentaria' ? 'inspeccion' : 'preventivo',
          prioridad: 'programada',
          origen: 'preventivo',
          titulo: t.nombre,
          descripcion: t.normativa ? `Normativa: ${t.normativa}` : null,
          fechaProgramada: t.proximaFecha,
          subcontrataContactId:
            t.responsable === 'subcontrata' ? t.proveedorContactId : null,
        },
        { tareaPreventivaId: t.id },
      );
      resultado.generadas += 1;
      resultado.ordenIds.push(orden.id);
    }
    return resultado;
  }

  /* ────────────────────── privados ────────────────────── */

  private async selectTareas(
    conditions: Parameters<typeof and>,
  ): Promise<MantTareaDto[]> {
    const rows = await this.dbs.db
      .select({
        tarea: mantTareasPreventivas,
        edificioNombre: mantEdificios.nombre,
        instalacionDescripcion: mantInstalaciones.descripcion,
        proveedorNombre: contacts.legalName,
      })
      .from(mantTareasPreventivas)
      .innerJoin(
        mantEdificios,
        eq(mantTareasPreventivas.edificioId, mantEdificios.id),
      )
      .leftJoin(
        mantInstalaciones,
        eq(mantTareasPreventivas.instalacionId, mantInstalaciones.id),
      )
      .leftJoin(
        contacts,
        eq(mantTareasPreventivas.proveedorContactId, contacts.id),
      )
      .where(and(...conditions))
      .orderBy(asc(mantTareasPreventivas.proximaFecha));
    const abiertas = await this.ordenesAbiertasPorTarea(
      rows.map((r) => r.tarea.id),
    );
    const hoy = todayIso();
    return rows.map(({ tarea: t, ...n }) => ({
      id: t.id,
      edificioId: t.edificioId,
      edificioNombre: n.edificioNombre,
      instalacionId: t.instalacionId,
      instalacionDescripcion: n.instalacionDescripcion,
      nombre: t.nombre,
      tipo: t.tipo,
      normativa: t.normativa,
      periodicidadMeses: t.periodicidadMeses,
      proximaFecha: t.proximaFecha,
      ultimaRealizacion: t.ultimaRealizacion,
      responsable: t.responsable,
      proveedorContactId: t.proveedorContactId,
      proveedorNombre: n.proveedorNombre,
      horasEstimadas: toNum(t.horasEstimadas),
      activa: t.activa,
      notas: t.notas,
      estadoVencimiento: computeEstadoVencimiento(t.proximaFecha, hoy),
      ordenAbiertaId: abiertas.get(t.id) ?? null,
    }));
  }

  private async ordenesAbiertasPorTarea(
    tareaIds: string[],
  ): Promise<Map<string, string>> {
    if (tareaIds.length === 0) return new Map();
    const rows = await this.dbs.db
      .select({
        id: mantOrdenesTrabajo.id,
        tareaId: mantOrdenesTrabajo.tareaPreventivaId,
      })
      .from(mantOrdenesTrabajo)
      .where(
        and(
          inArray(mantOrdenesTrabajo.tareaPreventivaId, tareaIds),
          notInArray(mantOrdenesTrabajo.estado, [...ESTADOS_OT_CERRADOS]),
          isNull(mantOrdenesTrabajo.deletedAt),
        ),
      );
    return new Map(rows.map((r) => [r.tareaId as string, r.id]));
  }

  private async findRow(id: string): Promise<MantTareaPreventiva> {
    const companyId = this.dbs.getCompanyId();
    const [row] = await this.dbs.db
      .select()
      .from(mantTareasPreventivas)
      .where(
        and(
          eq(mantTareasPreventivas.id, id),
          eq(mantTareasPreventivas.companyId, companyId),
          isNull(mantTareasPreventivas.deletedAt),
        ),
      )
      .limit(1);
    if (!row) throw new NotFoundException('Tarea preventiva no encontrada');
    return row;
  }

  private async validarInstalacion(
    edificioId: string,
    instalacionId: string,
  ): Promise<void> {
    const [inst] = await this.dbs.db
      .select({ edificioId: mantInstalaciones.edificioId })
      .from(mantInstalaciones)
      .where(
        and(
          eq(mantInstalaciones.id, instalacionId),
          isNull(mantInstalaciones.deletedAt),
        ),
      )
      .limit(1);
    if (!inst) throw new NotFoundException('Instalación no encontrada');
    if (inst.edificioId !== edificioId)
      throw new BadRequestException('La instalación es de otro edificio');
  }
}
