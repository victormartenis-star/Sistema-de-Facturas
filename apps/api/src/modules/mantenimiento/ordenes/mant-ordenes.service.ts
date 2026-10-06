import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  and,
  asc,
  desc,
  eq,
  gte,
  inArray,
  isNull,
  like,
  lte,
  notInArray,
} from 'drizzle-orm';
import {
  MantOrdenTrabajo,
  MantOtLinea,
  contacts,
  mantContratos,
  mantEdificios,
  mantInstalaciones,
  mantOrdenesTrabajo,
  mantOtLineas,
  mantTareasPreventivas,
  trabajadores,
} from '@erp/db';
import {
  MantOrdenCreateInput,
  MantOrdenDetalleDto,
  MantOrdenDto,
  MantOrdenTransicionInput,
  MantOrdenUpdateInput,
  MantOtLineaCreateInput,
  MantOtLineaDto,
  SLA_POR_DEFECTO,
  computeCosteOt,
  computeFechaLimiteSla,
  computeSlaCumplido,
  isEnGarantiaObra,
  mantOrdenCreateSchema,
  mantOrdenTransicionSchema,
  mantOrdenUpdateSchema,
  mantOtLineaCreateSchema,
  proponerCobertura,
  puedeTransicionarOt,
  round2,
  siguienteFecha,
  todayIso,
} from '@erp/shared';
import { AuditService } from '../../../audit/audit.service';
import { DbService } from '../../../db/db.service';
import {
  findContactNombre,
  findEdificioRow,
  findTrabajadorRow,
} from '../mant-common';

export interface MantOrdenesFilter {
  edificioId?: string;
  contratoId?: string;
  estado?: string;
  prioridad?: string;
  tecnicoId?: string;
  /** Solo las que siguen vivas (ni cerradas ni canceladas). */
  abiertas?: boolean;
  desde?: string;
  hasta?: string;
}

/** Datos que no vienen del formulario sino de otro módulo (plan preventivo). */
export interface MantOrdenOrigenInterno {
  tareaPreventivaId?: string;
}

const ESTADOS_CERRADOS = ['cerrada', 'cancelada'] as const;

interface Nombres {
  edificioNombre: string;
  contratoCodigo: string | null;
  tecnicoNombre: string | null;
  subcontrataNombre: string | null;
}

function toDto(
  row: MantOrdenTrabajo,
  nombres: Nombres,
  lineas: Pick<MantOtLinea, 'tipo' | 'cantidad' | 'costeUnitario'>[],
): MantOrdenDto {
  return {
    id: row.id,
    codigo: row.codigo,
    edificioId: row.edificioId,
    edificioNombre: nombres.edificioNombre,
    contratoId: row.contratoId,
    contratoCodigo: nombres.contratoCodigo,
    instalacionId: row.instalacionId,
    tareaPreventivaId: row.tareaPreventivaId,
    tipo: row.tipo,
    prioridad: row.prioridad,
    origen: row.origen,
    cobertura: row.cobertura,
    tipoDefecto: row.tipoDefecto,
    estado: row.estado,
    titulo: row.titulo,
    descripcion: row.descripcion,
    solicitante: row.solicitante,
    ubicacion: row.ubicacion,
    fechaAviso: row.fechaAviso.toISOString(),
    fechaLimiteSla: row.fechaLimiteSla?.toISOString() ?? null,
    fechaProgramada: row.fechaProgramada,
    fechaInicio: row.fechaInicio?.toISOString() ?? null,
    fechaResolucion: row.fechaResolucion?.toISOString() ?? null,
    fechaCierre: row.fechaCierre?.toISOString() ?? null,
    tecnicoId: row.tecnicoId,
    tecnicoNombre: nombres.tecnicoNombre,
    subcontrataContactId: row.subcontrataContactId,
    subcontrataNombre: nombres.subcontrataNombre,
    resolucion: row.resolucion,
    satisfaccion: row.satisfaccion,
    firmadoPor: row.firmadoPor,
    importeFacturable: Number(row.importeFacturable),
    coste: computeCosteOt(
      lineas.map((l) => ({
        tipo: l.tipo,
        cantidad: Number(l.cantidad),
        costeUnitario: Number(l.costeUnitario),
      })),
    ),
    slaCumplido: computeSlaCumplido(
      row.fechaLimiteSla,
      row.fechaInicio,
      new Date(),
    ),
    createdAt: row.createdAt.toISOString(),
  };
}

function lineaToDto(
  row: MantOtLinea,
  trabajadorNombre: string | null,
): MantOtLineaDto {
  const cantidad = Number(row.cantidad);
  const costeUnitario = Number(row.costeUnitario);
  return {
    id: row.id,
    ordenId: row.ordenId,
    tipo: row.tipo,
    descripcion: row.descripcion,
    cantidad,
    costeUnitario,
    importe: round2(cantidad * costeUnitario),
    trabajadorId: row.trabajadorId,
    trabajadorNombre,
    fecha: row.fecha,
  };
}

@Injectable()
export class MantOrdenesService {
  constructor(
    private readonly dbs: DbService,
    private readonly audit: AuditService,
  ) {}

  async list(filter: MantOrdenesFilter): Promise<MantOrdenDto[]> {
    const companyId = this.dbs.getCompanyId();
    const conditions = [
      eq(mantOrdenesTrabajo.companyId, companyId),
      isNull(mantOrdenesTrabajo.deletedAt),
    ];
    if (filter.edificioId)
      conditions.push(eq(mantOrdenesTrabajo.edificioId, filter.edificioId));
    if (filter.contratoId)
      conditions.push(eq(mantOrdenesTrabajo.contratoId, filter.contratoId));
    if (filter.estado)
      conditions.push(
        eq(
          mantOrdenesTrabajo.estado,
          filter.estado as MantOrdenTrabajo['estado'],
        ),
      );
    if (filter.prioridad)
      conditions.push(
        eq(
          mantOrdenesTrabajo.prioridad,
          filter.prioridad as MantOrdenTrabajo['prioridad'],
        ),
      );
    if (filter.tecnicoId)
      conditions.push(eq(mantOrdenesTrabajo.tecnicoId, filter.tecnicoId));
    if (filter.abiertas)
      conditions.push(
        notInArray(mantOrdenesTrabajo.estado, [...ESTADOS_CERRADOS]),
      );
    if (filter.desde)
      conditions.push(
        gte(
          mantOrdenesTrabajo.fechaAviso,
          new Date(`${filter.desde}T00:00:00Z`),
        ),
      );
    if (filter.hasta)
      conditions.push(
        lte(
          mantOrdenesTrabajo.fechaAviso,
          new Date(`${filter.hasta}T23:59:59Z`),
        ),
      );

    const rows = await this.selectConNombres()
      .where(and(...conditions))
      .orderBy(desc(mantOrdenesTrabajo.fechaAviso));
    const lineas = await this.lineasDe(rows.map((r) => r.orden.id));
    return rows.map((r) =>
      toDto(
        r.orden,
        r,
        lineas.filter((l) => l.ordenId === r.orden.id),
      ),
    );
  }

  async get(id: string): Promise<MantOrdenDetalleDto> {
    const companyId = this.dbs.getCompanyId();
    const [r] = await this.selectConNombres()
      .where(
        and(
          eq(mantOrdenesTrabajo.id, id),
          eq(mantOrdenesTrabajo.companyId, companyId),
          isNull(mantOrdenesTrabajo.deletedAt),
        ),
      )
      .limit(1);
    if (!r) throw new NotFoundException('Orden de trabajo no encontrada');
    const lineas = await this.dbs.db
      .select({ linea: mantOtLineas, trabajadorNombre: trabajadores.nombre })
      .from(mantOtLineas)
      .leftJoin(trabajadores, eq(mantOtLineas.trabajadorId, trabajadores.id))
      .where(eq(mantOtLineas.ordenId, id))
      .orderBy(asc(mantOtLineas.fecha), asc(mantOtLineas.createdAt));
    return {
      ...toDto(
        r.orden,
        r,
        lineas.map((l) => l.linea),
      ),
      lineas: lineas.map((l) => lineaToDto(l.linea, l.trabajadorNombre)),
    };
  }

  /**
   * Abre una OT. Resuelve el contrato vigente del edificio si no se indica,
   * calcula la fecha límite del SLA con el del contrato (o el por defecto
   * del plan) y propone la cobertura: garantía de obra si el defecto sigue
   * dentro del plazo LOE, contrato si hay uno vigente, extra si no.
   */
  async create(
    input: MantOrdenCreateInput,
    interno: MantOrdenOrigenInterno = {},
  ): Promise<MantOrdenDetalleDto> {
    const companyId = this.dbs.getCompanyId();
    const data = mantOrdenCreateSchema.parse(input);
    const edificio = await findEdificioRow(
      this.dbs.db,
      companyId,
      data.edificioId,
    );
    const fechaAviso = data.fechaAviso ? new Date(data.fechaAviso) : new Date();
    const contrato = await this.resolverContrato(
      companyId,
      edificio.id,
      data.contratoId ?? null,
      fechaAviso.toISOString().slice(0, 10),
    );
    await this.validarAsignacion(companyId, data);
    if (data.instalacionId)
      await this.validarInstalacion(edificio.id, data.instalacionId);

    const cobertura =
      data.cobertura ??
      proponerCobertura({
        enGarantiaObra: isEnGarantiaObra(
          edificio.origen,
          edificio.fechaEntrega,
          data.tipoDefecto ?? null,
          fechaAviso.toISOString().slice(0, 10),
        ),
        tieneContrato: contrato !== null,
      });
    if (cobertura === 'contrato' && !contrato)
      throw new BadRequestException(
        'El edificio no tiene un contrato vigente que cubra el aviso',
      );

    const fechaLimiteSla = computeFechaLimiteSla(
      fechaAviso,
      data.prioridad,
      contrato
        ? {
            urgenteHoras: contrato.slaUrgenteHoras,
            normalHoras: contrato.slaNormalHoras,
          }
        : SLA_POR_DEFECTO,
    );
    const asignada = Boolean(data.tecnicoId || data.subcontrataContactId);

    const row = await this.dbs.db.transaction(async (tx) => {
      const prefijo = `OT-${fechaAviso.getUTCFullYear()}-`;
      const [ultima] = await tx
        .select({ codigo: mantOrdenesTrabajo.codigo })
        .from(mantOrdenesTrabajo)
        .where(
          and(
            eq(mantOrdenesTrabajo.companyId, companyId),
            like(mantOrdenesTrabajo.codigo, `${prefijo}%`),
          ),
        )
        .orderBy(desc(mantOrdenesTrabajo.codigo))
        .limit(1);
      const siguiente = ultima
        ? Number(ultima.codigo.slice(prefijo.length)) + 1
        : 1;
      const [inserted] = await tx
        .insert(mantOrdenesTrabajo)
        .values({
          companyId,
          codigo: `${prefijo}${String(siguiente).padStart(4, '0')}`,
          edificioId: edificio.id,
          contratoId: contrato?.id ?? null,
          instalacionId: data.instalacionId ?? null,
          tareaPreventivaId: interno.tareaPreventivaId ?? null,
          tipo: data.tipo,
          prioridad: data.prioridad,
          origen: data.origen,
          cobertura,
          tipoDefecto: data.tipoDefecto ?? null,
          estado: asignada ? 'asignada' : 'abierta',
          titulo: data.titulo,
          descripcion: data.descripcion ?? null,
          solicitante: data.solicitante ?? null,
          ubicacion: data.ubicacion ?? null,
          fechaAviso,
          fechaLimiteSla,
          fechaProgramada: data.fechaProgramada ?? null,
          tecnicoId: data.tecnicoId ?? null,
          subcontrataContactId: data.subcontrataContactId ?? null,
        })
        .returning();
      return inserted;
    });

    void this.audit.log({
      entityType: 'mant_orden_trabajo',
      entityId: row.id,
      action: 'create',
      newData: row,
    });
    return this.get(row.id);
  }

  async update(
    id: string,
    input: MantOrdenUpdateInput,
  ): Promise<MantOrdenDetalleDto> {
    const companyId = this.dbs.getCompanyId();
    const before = await this.findRow(id);
    if (
      ESTADOS_CERRADOS.includes(
        before.estado as (typeof ESTADOS_CERRADOS)[number],
      )
    )
      throw new BadRequestException(
        'Una orden cerrada o cancelada no se puede modificar',
      );
    const data = mantOrdenUpdateSchema.parse(input);
    await this.validarAsignacion(companyId, data);
    if (data.instalacionId)
      await this.validarInstalacion(before.edificioId, data.instalacionId);
    if (data.contratoId)
      await this.resolverContrato(
        companyId,
        before.edificioId,
        data.contratoId,
        todayIso(),
      );

    const [row] = await this.dbs.db
      .update(mantOrdenesTrabajo)
      .set({
        ...(data.contratoId !== undefined && {
          contratoId: data.contratoId ?? null,
        }),
        ...(data.instalacionId !== undefined && {
          instalacionId: data.instalacionId ?? null,
        }),
        ...(data.tipo !== undefined && { tipo: data.tipo }),
        ...(data.prioridad !== undefined && { prioridad: data.prioridad }),
        ...(data.origen !== undefined && { origen: data.origen }),
        ...(data.cobertura !== undefined && { cobertura: data.cobertura }),
        ...(data.tipoDefecto !== undefined && {
          tipoDefecto: data.tipoDefecto ?? null,
        }),
        ...(data.titulo !== undefined && { titulo: data.titulo }),
        ...(data.descripcion !== undefined && {
          descripcion: data.descripcion ?? null,
        }),
        ...(data.solicitante !== undefined && {
          solicitante: data.solicitante ?? null,
        }),
        ...(data.ubicacion !== undefined && {
          ubicacion: data.ubicacion ?? null,
        }),
        ...(data.fechaProgramada !== undefined && {
          fechaProgramada: data.fechaProgramada ?? null,
        }),
        ...(data.tecnicoId !== undefined && {
          tecnicoId: data.tecnicoId ?? null,
        }),
        ...(data.subcontrataContactId !== undefined && {
          subcontrataContactId: data.subcontrataContactId ?? null,
        }),
        ...(data.importeFacturable !== undefined && {
          importeFacturable: data.importeFacturable.toFixed(2),
        }),
        ...(data.resolucion !== undefined && {
          resolucion: data.resolucion ?? null,
        }),
        updatedAt: new Date(),
      })
      .where(eq(mantOrdenesTrabajo.id, id))
      .returning();
    void this.audit.log({
      entityType: 'mant_orden_trabajo',
      entityId: id,
      action: 'update',
      oldData: before,
      newData: row,
    });
    return this.get(id);
  }

  /**
   * Cambio de estado según `MANT_OT_TRANSICIONES`. Al cerrar una OT que
   * viene del plan preventivo, la tarea avanza su próxima fecha contando
   * desde la fecha de realización.
   */
  async transicion(
    id: string,
    input: MantOrdenTransicionInput,
  ): Promise<MantOrdenDetalleDto> {
    const before = await this.findRow(id);
    const data = mantOrdenTransicionSchema.parse(input);
    if (!puedeTransicionarOt(before.estado, data.estado))
      throw new BadRequestException(
        `No se puede pasar una orden de «${before.estado}» a «${data.estado}»`,
      );
    if (
      data.estado === 'asignada' &&
      !before.tecnicoId &&
      !before.subcontrataContactId
    )
      throw new BadRequestException(
        'Asigna un técnico o una subcontrata antes de marcar la orden como asignada',
      );
    if (data.estado === 'cancelada' && !data.motivoCancelacion)
      throw new BadRequestException('Indica el motivo de la cancelación');

    const fecha = data.fecha ? new Date(data.fecha) : new Date();
    const cambios: Partial<MantOrdenTrabajo> = {
      estado: data.estado,
      updatedAt: new Date(),
    };
    if (data.estado === 'en_curso' && !before.fechaInicio)
      cambios.fechaInicio = fecha;
    if (data.estado === 'resuelta') {
      cambios.fechaResolucion = fecha;
      cambios.fechaInicio = before.fechaInicio ?? fecha;
      if (data.resolucion !== undefined)
        cambios.resolucion = data.resolucion ?? null;
    }
    if (data.estado === 'cerrada') {
      cambios.fechaCierre = fecha;
      cambios.satisfaccion = data.satisfaccion ?? null;
      cambios.firmadoPor = data.firmadoPor ?? null;
    }
    if (data.estado === 'cancelada')
      cambios.resolucion = `Cancelada: ${data.motivoCancelacion}`;

    await this.dbs.db.transaction(async (tx) => {
      await tx
        .update(mantOrdenesTrabajo)
        .set(cambios)
        .where(eq(mantOrdenesTrabajo.id, id));
      if (data.estado === 'cerrada' && before.tareaPreventivaId) {
        const [tarea] = await tx
          .select()
          .from(mantTareasPreventivas)
          .where(eq(mantTareasPreventivas.id, before.tareaPreventivaId))
          .limit(1);
        if (tarea) {
          const realizada = (before.fechaResolucion ?? fecha)
            .toISOString()
            .slice(0, 10);
          await tx
            .update(mantTareasPreventivas)
            .set({
              ultimaRealizacion: realizada,
              proximaFecha: siguienteFecha(realizada, tarea.periodicidadMeses),
              updatedAt: new Date(),
            })
            .where(eq(mantTareasPreventivas.id, tarea.id));
        }
      }
    });
    void this.audit.log({
      entityType: 'mant_orden_trabajo',
      entityId: id,
      action: 'update',
      oldData: { estado: before.estado },
      newData: cambios,
    });
    return this.get(id);
  }

  /** Baja lógica: solo de órdenes que no llegaron a trabajarse. */
  async remove(id: string): Promise<void> {
    const row = await this.findRow(id);
    if (row.estado !== 'abierta' && row.estado !== 'cancelada')
      throw new BadRequestException(
        'Solo se pueden borrar órdenes abiertas o canceladas; las demás se cancelan',
      );
    await this.dbs.db
      .update(mantOrdenesTrabajo)
      .set({ deletedAt: new Date(), updatedAt: new Date() })
      .where(eq(mantOrdenesTrabajo.id, id));
    void this.audit.log({
      entityType: 'mant_orden_trabajo',
      entityId: id,
      action: 'delete',
    });
  }

  /* ────────────────────── partes de trabajo ────────────────────── */

  /**
   * Añade horas, material o subcontrata a una OT. En mano de obra sin coste
   * explícito se usa la tarifa habitual del trabajador (maestro de
   * trabajadores); sin ninguna de las dos se rechaza, para no registrar
   * horas a coste cero que inflarían el margen.
   */
  async addLinea(
    ordenId: string,
    input: MantOtLineaCreateInput,
  ): Promise<MantOtLineaDto> {
    const companyId = this.dbs.getCompanyId();
    const orden = await this.findRow(ordenId);
    if (orden.estado === 'cerrada' || orden.estado === 'cancelada')
      throw new BadRequestException(
        'No se pueden añadir partes a una orden cerrada o cancelada',
      );
    const data = mantOtLineaCreateSchema.parse(input);
    const trabajadorId =
      data.trabajadorId ?? (data.tipo === 'mano_obra' ? orden.tecnicoId : null);
    const trabajador = trabajadorId
      ? await findTrabajadorRow(this.dbs.db, companyId, trabajadorId)
      : null;
    let costeUnitario = data.costeUnitario;
    if (costeUnitario === undefined && data.tipo === 'mano_obra')
      costeUnitario =
        trabajador?.ordinaryRateDefault !== null &&
        trabajador?.ordinaryRateDefault !== undefined
          ? Number(trabajador.ordinaryRateDefault)
          : undefined;
    if (costeUnitario === undefined)
      throw new BadRequestException(
        'Indica el coste unitario (el trabajador no tiene tarifa habitual)',
      );

    const [row] = await this.dbs.db
      .insert(mantOtLineas)
      .values({
        companyId,
        ordenId,
        tipo: data.tipo,
        descripcion: data.descripcion,
        cantidad: data.cantidad.toFixed(2),
        costeUnitario: costeUnitario.toFixed(2),
        trabajadorId,
        fecha: data.fecha,
      })
      .returning();
    return lineaToDto(row, trabajador?.nombre ?? null);
  }

  async removeLinea(lineaId: string): Promise<void> {
    const companyId = this.dbs.getCompanyId();
    const [linea] = await this.dbs.db
      .select({ id: mantOtLineas.id, ordenId: mantOtLineas.ordenId })
      .from(mantOtLineas)
      .where(
        and(
          eq(mantOtLineas.id, lineaId),
          eq(mantOtLineas.companyId, companyId),
        ),
      )
      .limit(1);
    if (!linea) throw new NotFoundException('Parte de trabajo no encontrado');
    const orden = await this.findRow(linea.ordenId);
    if (orden.estado === 'cerrada')
      throw new BadRequestException(
        'No se pueden quitar partes de una orden cerrada',
      );
    await this.dbs.db.delete(mantOtLineas).where(eq(mantOtLineas.id, lineaId));
  }

  /* ────────────────────── privados ────────────────────── */

  private selectConNombres() {
    return this.dbs.db
      .select({
        orden: mantOrdenesTrabajo,
        edificioNombre: mantEdificios.nombre,
        contratoCodigo: mantContratos.codigo,
        tecnicoNombre: trabajadores.nombre,
        subcontrataNombre: contacts.legalName,
      })
      .from(mantOrdenesTrabajo)
      .innerJoin(
        mantEdificios,
        eq(mantOrdenesTrabajo.edificioId, mantEdificios.id),
      )
      .leftJoin(
        mantContratos,
        eq(mantOrdenesTrabajo.contratoId, mantContratos.id),
      )
      .leftJoin(trabajadores, eq(mantOrdenesTrabajo.tecnicoId, trabajadores.id))
      .leftJoin(
        contacts,
        eq(mantOrdenesTrabajo.subcontrataContactId, contacts.id),
      )
      .$dynamic();
  }

  private async lineasDe(ordenIds: string[]) {
    if (ordenIds.length === 0) return [];
    return this.dbs.db
      .select({
        ordenId: mantOtLineas.ordenId,
        tipo: mantOtLineas.tipo,
        cantidad: mantOtLineas.cantidad,
        costeUnitario: mantOtLineas.costeUnitario,
      })
      .from(mantOtLineas)
      .where(inArray(mantOtLineas.ordenId, ordenIds));
  }

  private async findRow(id: string): Promise<MantOrdenTrabajo> {
    const companyId = this.dbs.getCompanyId();
    const [row] = await this.dbs.db
      .select()
      .from(mantOrdenesTrabajo)
      .where(
        and(
          eq(mantOrdenesTrabajo.id, id),
          eq(mantOrdenesTrabajo.companyId, companyId),
          isNull(mantOrdenesTrabajo.deletedAt),
        ),
      )
      .limit(1);
    if (!row) throw new NotFoundException('Orden de trabajo no encontrada');
    return row;
  }

  /**
   * Contrato que cubre el aviso: el indicado (debe ser del mismo edificio)
   * o, si no se indica, el activo cuya vigencia incluye la fecha del aviso.
   */
  private async resolverContrato(
    companyId: string,
    edificioId: string,
    contratoId: string | null,
    fecha: string,
  ) {
    if (contratoId) {
      const [c] = await this.dbs.db
        .select()
        .from(mantContratos)
        .where(
          and(
            eq(mantContratos.id, contratoId),
            eq(mantContratos.companyId, companyId),
            isNull(mantContratos.deletedAt),
          ),
        )
        .limit(1);
      if (!c) throw new NotFoundException('Contrato no encontrado');
      if (c.edificioId !== edificioId)
        throw new BadRequestException('El contrato es de otro edificio');
      return c;
    }
    const [vigente] = await this.dbs.db
      .select()
      .from(mantContratos)
      .where(
        and(
          eq(mantContratos.edificioId, edificioId),
          eq(mantContratos.estado, 'activo'),
          isNull(mantContratos.deletedAt),
          lte(mantContratos.fechaInicio, fecha),
          gte(mantContratos.fechaFin, fecha),
        ),
      )
      .orderBy(desc(mantContratos.fechaInicio))
      .limit(1);
    return vigente ?? null;
  }

  private async validarAsignacion(
    companyId: string,
    data: { tecnicoId?: string | null; subcontrataContactId?: string | null },
  ): Promise<void> {
    if (data.tecnicoId)
      await findTrabajadorRow(this.dbs.db, companyId, data.tecnicoId);
    if (data.subcontrataContactId)
      await findContactNombre(
        this.dbs.db,
        companyId,
        data.subcontrataContactId,
      );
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
