import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { and, asc, desc, eq, gte, isNull, lt, lte, sql } from 'drizzle-orm';
import {
  MantContrato,
  MantCuota,
  contacts,
  mantContratos,
  mantCuotas,
  mantEdificios,
  mantOrdenesTrabajo,
  mantOtLineas,
} from '@erp/db';
import {
  MantContratoCreateInput,
  MantContratoDto,
  MantContratoUpdateInput,
  MantCuotaDto,
  MantCuotaEstadoInput,
  MantGenerarCuotasInput,
  MantGenerarCuotasResultado,
  MantRevisionIpcInput,
  addDays,
  addMonths,
  aplicarRevisionIpc,
  computeCuotaPeriodo,
  computeVigencia,
  mantContratoCreateSchema,
  mantContratoUpdateSchema,
  mantCuotaEstadoSchema,
  mantGenerarCuotasSchema,
  mantRevisionIpcSchema,
  periodoEnVigencia,
  rangoPeriodo,
  todayIso,
  vencimientoCuota,
} from '@erp/shared';
import { AuditService } from '../../../audit/audit.service';
import { DbService } from '../../../db/db.service';
import { findContactNombre, findEdificioRow } from '../mant-common';

export interface MantContratosFilter {
  edificioId?: string;
  estado?: string;
}

export interface MantCuotasFilter {
  contratoId?: string;
  periodo?: string;
  estado?: string;
}

function toDto(
  row: MantContrato,
  edificioNombre: string,
  clienteNombre: string | null,
): MantContratoDto {
  return {
    id: row.id,
    edificioId: row.edificioId,
    edificioNombre,
    clienteContactId: row.clienteContactId,
    clienteNombre,
    codigo: row.codigo,
    modalidad: row.modalidad,
    estado: row.estado,
    fechaInicio: row.fechaInicio,
    fechaFin: row.fechaFin,
    renovacionAutomatica: row.renovacionAutomatica,
    permanenciaMeses: row.permanenciaMeses,
    cuotaMensual: Number(row.cuotaMensual),
    horasIncluidasMes: Number(row.horasIncluidasMes),
    precioHoraExtra: Number(row.precioHoraExtra),
    slaUrgenteHoras: row.slaUrgenteHoras,
    slaNormalHoras: row.slaNormalHoras,
    revisionIpc: row.revisionIpc,
    ultimaRevisionIpc: row.ultimaRevisionIpc,
    domiciliado: row.domiciliado,
    diasPago: row.diasPago,
    notas: row.notas,
    vigencia: computeVigencia(
      row.fechaFin,
      row.renovacionAutomatica,
      todayIso(),
    ),
    createdAt: row.createdAt.toISOString(),
  };
}

function cuotaToDto(
  row: MantCuota,
  contratoCodigo: string,
  edificioNombre: string,
): MantCuotaDto {
  return {
    id: row.id,
    contratoId: row.contratoId,
    contratoCodigo,
    edificioNombre,
    periodo: row.periodo,
    fechaEmision: row.fechaEmision,
    fechaVencimiento: row.fechaVencimiento,
    importeCuota: Number(row.importeCuota),
    horasExceso: Number(row.horasExceso),
    importeHorasExtra: Number(row.importeHorasExtra),
    importeExtras: Number(row.importeExtras),
    total: Number(row.total),
    estado: row.estado,
    fechaCobro: row.fechaCobro,
    vencida: row.estado === 'emitida' && row.fechaVencimiento < todayIso(),
  };
}

@Injectable()
export class MantContratosService {
  constructor(
    private readonly dbs: DbService,
    private readonly audit: AuditService,
  ) {}

  /* ────────────────────── contratos ────────────────────── */

  async list(filter: MantContratosFilter): Promise<MantContratoDto[]> {
    const companyId = this.dbs.getCompanyId();
    const conditions = [
      eq(mantContratos.companyId, companyId),
      isNull(mantContratos.deletedAt),
    ];
    if (filter.edificioId)
      conditions.push(eq(mantContratos.edificioId, filter.edificioId));
    if (filter.estado)
      conditions.push(
        eq(mantContratos.estado, filter.estado as MantContrato['estado']),
      );
    const rows = await this.dbs.db
      .select({
        contrato: mantContratos,
        edificioNombre: mantEdificios.nombre,
        clienteNombre: contacts.legalName,
      })
      .from(mantContratos)
      .innerJoin(mantEdificios, eq(mantContratos.edificioId, mantEdificios.id))
      .leftJoin(contacts, eq(mantContratos.clienteContactId, contacts.id))
      .where(and(...conditions))
      .orderBy(asc(mantContratos.codigo));
    return rows.map((r) =>
      toDto(r.contrato, r.edificioNombre, r.clienteNombre),
    );
  }

  async get(id: string): Promise<MantContratoDto> {
    const row = await this.findRow(id);
    return this.withNames(row);
  }

  async create(input: MantContratoCreateInput): Promise<MantContratoDto> {
    const companyId = this.dbs.getCompanyId();
    const data = mantContratoCreateSchema.parse(input);
    const edificio = await findEdificioRow(
      this.dbs.db,
      companyId,
      data.edificioId,
    );
    // Sin cliente explícito, el titular del contrato es el cliente del edificio.
    const clienteContactId =
      data.clienteContactId ?? edificio.clienteContactId ?? null;
    if (clienteContactId)
      await findContactNombre(this.dbs.db, companyId, clienteContactId);

    const [row] = await this.dbs.db
      .insert(mantContratos)
      .values({
        companyId,
        edificioId: data.edificioId,
        clienteContactId,
        codigo: data.codigo,
        modalidad: data.modalidad,
        fechaInicio: data.fechaInicio,
        fechaFin: data.fechaFin,
        renovacionAutomatica: data.renovacionAutomatica,
        permanenciaMeses: data.permanenciaMeses,
        cuotaMensual: data.cuotaMensual.toFixed(2),
        horasIncluidasMes: data.horasIncluidasMes.toFixed(2),
        precioHoraExtra: data.precioHoraExtra.toFixed(2),
        slaUrgenteHoras: data.slaUrgenteHoras,
        slaNormalHoras: data.slaNormalHoras,
        revisionIpc: data.revisionIpc,
        domiciliado: data.domiciliado,
        diasPago: data.diasPago,
        notas: data.notas ?? null,
      })
      .returning();
    void this.audit.log({
      entityType: 'mant_contrato',
      entityId: row.id,
      action: 'create',
      newData: row,
    });
    return this.withNames(row);
  }

  async update(
    id: string,
    input: MantContratoUpdateInput,
  ): Promise<MantContratoDto> {
    const companyId = this.dbs.getCompanyId();
    const before = await this.findRow(id);
    const data = mantContratoUpdateSchema.parse(input);
    const fechaInicio = data.fechaInicio ?? before.fechaInicio;
    const fechaFin = data.fechaFin ?? before.fechaFin;
    if (fechaFin <= fechaInicio)
      throw new BadRequestException(
        'La fecha de fin debe ser posterior a la de inicio',
      );
    if (data.clienteContactId)
      await findContactNombre(this.dbs.db, companyId, data.clienteContactId);

    const [row] = await this.dbs.db
      .update(mantContratos)
      .set({
        ...(data.clienteContactId !== undefined && {
          clienteContactId: data.clienteContactId ?? null,
        }),
        ...(data.codigo !== undefined && { codigo: data.codigo }),
        ...(data.modalidad !== undefined && { modalidad: data.modalidad }),
        ...(data.estado !== undefined && { estado: data.estado }),
        fechaInicio,
        fechaFin,
        ...(data.renovacionAutomatica !== undefined && {
          renovacionAutomatica: data.renovacionAutomatica,
        }),
        ...(data.permanenciaMeses !== undefined && {
          permanenciaMeses: data.permanenciaMeses,
        }),
        ...(data.cuotaMensual !== undefined && {
          cuotaMensual: data.cuotaMensual.toFixed(2),
        }),
        ...(data.horasIncluidasMes !== undefined && {
          horasIncluidasMes: data.horasIncluidasMes.toFixed(2),
        }),
        ...(data.precioHoraExtra !== undefined && {
          precioHoraExtra: data.precioHoraExtra.toFixed(2),
        }),
        ...(data.slaUrgenteHoras !== undefined && {
          slaUrgenteHoras: data.slaUrgenteHoras,
        }),
        ...(data.slaNormalHoras !== undefined && {
          slaNormalHoras: data.slaNormalHoras,
        }),
        ...(data.revisionIpc !== undefined && {
          revisionIpc: data.revisionIpc,
        }),
        ...(data.domiciliado !== undefined && {
          domiciliado: data.domiciliado,
        }),
        ...(data.diasPago !== undefined && { diasPago: data.diasPago }),
        ...(data.notas !== undefined && { notas: data.notas ?? null }),
        updatedAt: new Date(),
      })
      .where(eq(mantContratos.id, id))
      .returning();
    void this.audit.log({
      entityType: 'mant_contrato',
      entityId: id,
      action: 'update',
      oldData: before,
      newData: row,
    });
    return this.withNames(row);
  }

  /** Baja lógica; solo si nunca se ha emitido una cuota (si no, se finaliza o cancela). */
  async remove(id: string): Promise<void> {
    await this.findRow(id);
    const [cuota] = await this.dbs.db
      .select({ id: mantCuotas.id })
      .from(mantCuotas)
      .where(eq(mantCuotas.contratoId, id))
      .limit(1);
    if (cuota)
      throw new BadRequestException(
        'El contrato ya tiene cuotas emitidas: finalízalo o cancélalo en lugar de borrarlo',
      );
    await this.dbs.db
      .update(mantContratos)
      .set({ deletedAt: new Date(), updatedAt: new Date() })
      .where(eq(mantContratos.id, id));
    void this.audit.log({
      entityType: 'mant_contrato',
      entityId: id,
      action: 'delete',
    });
  }

  /** Revisión anual de la cuota por IPC (cláusula del contrato). */
  async revisionIpc(
    id: string,
    input: MantRevisionIpcInput,
  ): Promise<MantContratoDto> {
    const before = await this.findRow(id);
    const data = mantRevisionIpcSchema.parse(input);
    if (!before.revisionIpc)
      throw new BadRequestException(
        'El contrato no tiene cláusula de revisión por IPC',
      );
    if (
      before.ultimaRevisionIpc &&
      data.fecha < addMonths(before.ultimaRevisionIpc, 12)
    )
      throw new BadRequestException(
        'Ya se aplicó una revisión por IPC en los últimos 12 meses',
      );
    const cuotaMensual = aplicarRevisionIpc(
      Number(before.cuotaMensual),
      data.ipcPct,
    );
    const [row] = await this.dbs.db
      .update(mantContratos)
      .set({
        cuotaMensual: cuotaMensual.toFixed(2),
        ultimaRevisionIpc: data.fecha,
        updatedAt: new Date(),
      })
      .where(eq(mantContratos.id, id))
      .returning();
    void this.audit.log({
      entityType: 'mant_contrato',
      entityId: id,
      action: 'update',
      oldData: { cuotaMensual: before.cuotaMensual },
      newData: { cuotaMensual: row.cuotaMensual },
      meta: { revisionIpc: data },
    });
    return this.withNames(row);
  }

  /* ────────────────────── cuotas ────────────────────── */

  async listCuotas(filter: MantCuotasFilter): Promise<MantCuotaDto[]> {
    const companyId = this.dbs.getCompanyId();
    const conditions = [eq(mantCuotas.companyId, companyId)];
    if (filter.contratoId)
      conditions.push(eq(mantCuotas.contratoId, filter.contratoId));
    if (filter.periodo) conditions.push(eq(mantCuotas.periodo, filter.periodo));
    if (filter.estado)
      conditions.push(
        eq(mantCuotas.estado, filter.estado as MantCuota['estado']),
      );
    const rows = await this.dbs.db
      .select({
        cuota: mantCuotas,
        contratoCodigo: mantContratos.codigo,
        edificioNombre: mantEdificios.nombre,
      })
      .from(mantCuotas)
      .innerJoin(mantContratos, eq(mantCuotas.contratoId, mantContratos.id))
      .innerJoin(mantEdificios, eq(mantContratos.edificioId, mantEdificios.id))
      .where(and(...conditions))
      .orderBy(desc(mantCuotas.periodo), asc(mantContratos.codigo));
    return rows.map((r) =>
      cuotaToDto(r.cuota, r.contratoCodigo, r.edificioNombre),
    );
  }

  /**
   * Emite la cuota de un periodo para cada contrato activo y vigente: parte
   * fija + horas por encima del tope + extras facturables cerrados ese mes.
   * Idempotente: un contrato que ya tiene cuota en el periodo se omite.
   */
  async generarCuotas(
    input: MantGenerarCuotasInput,
  ): Promise<MantGenerarCuotasResultado> {
    const companyId = this.dbs.getCompanyId();
    const data = mantGenerarCuotasSchema.parse(input);
    const { desde, hasta } = rangoPeriodo(data.periodo);

    const conditions = [
      eq(mantContratos.companyId, companyId),
      isNull(mantContratos.deletedAt),
    ];
    if (data.contratoId) {
      await this.findRow(data.contratoId);
      conditions.push(eq(mantContratos.id, data.contratoId));
    } else {
      conditions.push(eq(mantContratos.estado, 'activo'));
    }
    const contratos = await this.dbs.db
      .select({ contrato: mantContratos, edificioNombre: mantEdificios.nombre })
      .from(mantContratos)
      .innerJoin(mantEdificios, eq(mantContratos.edificioId, mantEdificios.id))
      .where(and(...conditions));

    const resultado: MantGenerarCuotasResultado = {
      generadas: [],
      omitidos: [],
    };
    for (const { contrato: c, edificioNombre } of contratos) {
      if (c.estado !== 'activo') {
        resultado.omitidos.push({
          contratoId: c.id,
          motivo: 'Contrato no activo',
        });
        continue;
      }
      if (!periodoEnVigencia(data.periodo, c.fechaInicio, c.fechaFin)) {
        resultado.omitidos.push({
          contratoId: c.id,
          motivo: 'Periodo fuera de la vigencia del contrato',
        });
        continue;
      }
      const [existente] = await this.dbs.db
        .select({ id: mantCuotas.id })
        .from(mantCuotas)
        .where(
          and(
            eq(mantCuotas.contratoId, c.id),
            eq(mantCuotas.periodo, data.periodo),
          ),
        )
        .limit(1);
      if (existente) {
        resultado.omitidos.push({
          contratoId: c.id,
          motivo: 'Ya tiene cuota emitida en el periodo',
        });
        continue;
      }

      const horasConsumidas = await this.horasContratoEnRango(
        c.id,
        desde,
        hasta,
      );
      const extrasFacturables = await this.extrasCerradosEnRango(
        c.id,
        desde,
        hasta,
      );
      const calculo = computeCuotaPeriodo({
        cuotaMensual: Number(c.cuotaMensual),
        horasIncluidasMes: Number(c.horasIncluidasMes),
        precioHoraExtra: Number(c.precioHoraExtra),
        horasConsumidas,
        extrasFacturables,
      });
      const [row] = await this.dbs.db
        .insert(mantCuotas)
        .values({
          companyId,
          contratoId: c.id,
          periodo: data.periodo,
          fechaEmision: desde,
          fechaVencimiento: vencimientoCuota(desde, c.diasPago),
          importeCuota: calculo.importeCuota.toFixed(2),
          horasExceso: calculo.horasExceso.toFixed(2),
          importeHorasExtra: calculo.importeHorasExtra.toFixed(2),
          importeExtras: calculo.importeExtras.toFixed(2),
          total: calculo.total.toFixed(2),
        })
        .returning();
      void this.audit.log({
        entityType: 'mant_cuota',
        entityId: row.id,
        action: 'create',
        newData: row,
      });
      resultado.generadas.push(cuotaToDto(row, c.codigo, edificioNombre));
    }
    return resultado;
  }

  async updateCuotaEstado(
    id: string,
    input: MantCuotaEstadoInput,
  ): Promise<MantCuotaDto> {
    const companyId = this.dbs.getCompanyId();
    const data = mantCuotaEstadoSchema.parse(input);
    const [actual] = await this.dbs.db
      .select({
        cuota: mantCuotas,
        contratoCodigo: mantContratos.codigo,
        edificioNombre: mantEdificios.nombre,
      })
      .from(mantCuotas)
      .innerJoin(mantContratos, eq(mantCuotas.contratoId, mantContratos.id))
      .innerJoin(mantEdificios, eq(mantContratos.edificioId, mantEdificios.id))
      .where(and(eq(mantCuotas.id, id), eq(mantCuotas.companyId, companyId)))
      .limit(1);
    if (!actual) throw new NotFoundException('Cuota no encontrada');
    if (actual.cuota.estado === 'anulada' || actual.cuota.estado === 'cobrada')
      throw new BadRequestException(
        `La cuota ya está ${actual.cuota.estado} y no admite cambios`,
      );

    const [row] = await this.dbs.db
      .update(mantCuotas)
      .set({
        estado: data.estado,
        fechaCobro:
          data.estado === 'cobrada' ? (data.fechaCobro ?? todayIso()) : null,
        updatedAt: new Date(),
      })
      .where(eq(mantCuotas.id, id))
      .returning();
    void this.audit.log({
      entityType: 'mant_cuota',
      entityId: id,
      action: 'update',
      oldData: { estado: actual.cuota.estado },
      newData: { estado: row.estado, fechaCobro: row.fechaCobro },
    });
    return cuotaToDto(row, actual.contratoCodigo, actual.edificioNombre);
  }

  /* ────────────────────── privados ────────────────────── */

  /** Horas de mano de obra de avisos cubiertos por el contrato, por fecha del parte. */
  private async horasContratoEnRango(
    contratoId: string,
    desde: string,
    hasta: string,
  ): Promise<number> {
    const [r] = await this.dbs.db
      .select({
        horas: sql<string>`coalesce(sum(${mantOtLineas.cantidad}), 0)`,
      })
      .from(mantOtLineas)
      .innerJoin(
        mantOrdenesTrabajo,
        eq(mantOtLineas.ordenId, mantOrdenesTrabajo.id),
      )
      .where(
        and(
          eq(mantOrdenesTrabajo.contratoId, contratoId),
          eq(mantOrdenesTrabajo.cobertura, 'contrato'),
          isNull(mantOrdenesTrabajo.deletedAt),
          eq(mantOtLineas.tipo, 'mano_obra'),
          gte(mantOtLineas.fecha, desde),
          lte(mantOtLineas.fecha, hasta),
        ),
      );
    return Number(r?.horas ?? 0);
  }

  /** Importe facturable aparte de las OT cerradas dentro del periodo. */
  private async extrasCerradosEnRango(
    contratoId: string,
    desde: string,
    hasta: string,
  ): Promise<number> {
    const [r] = await this.dbs.db
      .select({
        total: sql<string>`coalesce(sum(${mantOrdenesTrabajo.importeFacturable}), 0)`,
      })
      .from(mantOrdenesTrabajo)
      .where(
        and(
          eq(mantOrdenesTrabajo.contratoId, contratoId),
          eq(mantOrdenesTrabajo.cobertura, 'extra_facturable'),
          eq(mantOrdenesTrabajo.estado, 'cerrada'),
          isNull(mantOrdenesTrabajo.deletedAt),
          gte(mantOrdenesTrabajo.fechaCierre, new Date(`${desde}T00:00:00Z`)),
          lt(
            mantOrdenesTrabajo.fechaCierre,
            new Date(`${addDays(hasta, 1)}T00:00:00Z`),
          ),
        ),
      );
    return Number(r?.total ?? 0);
  }

  private async findRow(id: string): Promise<MantContrato> {
    const companyId = this.dbs.getCompanyId();
    const [row] = await this.dbs.db
      .select()
      .from(mantContratos)
      .where(
        and(
          eq(mantContratos.id, id),
          eq(mantContratos.companyId, companyId),
          isNull(mantContratos.deletedAt),
        ),
      )
      .limit(1);
    if (!row) throw new NotFoundException('Contrato no encontrado');
    return row;
  }

  private async withNames(row: MantContrato): Promise<MantContratoDto> {
    const companyId = this.dbs.getCompanyId();
    const [edificio] = await this.dbs.db
      .select({ nombre: mantEdificios.nombre })
      .from(mantEdificios)
      .where(eq(mantEdificios.id, row.edificioId))
      .limit(1);
    const clienteNombre = row.clienteContactId
      ? await findContactNombre(this.dbs.db, companyId, row.clienteContactId)
      : null;
    return toDto(row, edificio?.nombre ?? '', clienteNombre);
  }
}
