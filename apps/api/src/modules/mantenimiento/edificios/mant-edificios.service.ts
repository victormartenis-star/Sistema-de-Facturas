import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { and, asc, count, eq, inArray, isNull } from 'drizzle-orm';
import {
  MantEdificio,
  MantInstalacion,
  contacts,
  mantContratos,
  mantEdificios,
  mantInstalaciones,
  projects,
} from '@erp/db';
import {
  MantEdificioCreateInput,
  MantEdificioDto,
  MantEdificioUpdateInput,
  MantInstalacionCreateInput,
  MantInstalacionDto,
  MantInstalacionUpdateInput,
  computeGarantiasLoe,
  isInstalacionRegulada,
  mantEdificioCreateSchema,
  mantEdificioUpdateSchema,
  mantInstalacionCreateSchema,
  mantInstalacionUpdateSchema,
  todayIso,
} from '@erp/shared';
import { AuditService } from '../../../audit/audit.service';
import { DbService } from '../../../db/db.service';
import { findContactNombre, findEdificioRow, toNum } from '../mant-common';

export interface MantEdificiosFilter {
  estadoComercial?: string;
  origen?: string;
}

/** Obra entregada que todavía no tiene ficha de edificio (análisis de cartera, Fase 0). */
export interface ObraSinFichaDto {
  projectId: string;
  code: string;
  name: string;
  status: string;
  expectedEnd: string | null;
}

const ESTADOS_OBRA_ENTREGADA = ['finalizada', 'garantia', 'cerrada'] as const;

function toDto(
  row: MantEdificio,
  extra: {
    projectNombre: string | null;
    clienteNombre: string | null;
    numInstalaciones: number;
  },
): MantEdificioDto {
  return {
    id: row.id,
    codigo: row.codigo,
    nombre: row.nombre,
    direccion: row.direccion,
    uso: row.uso,
    origen: row.origen,
    projectId: row.projectId,
    projectNombre: extra.projectNombre,
    clienteContactId: row.clienteContactId,
    clienteNombre: extra.clienteNombre,
    superficieM2: toNum(row.superficieM2),
    numeroUnidades: row.numeroUnidades,
    fechaEntrega: row.fechaEntrega,
    estadoComercial: row.estadoComercial,
    contactoNombre: row.contactoNombre,
    contactoTelefono: row.contactoTelefono,
    contactoEmail: row.contactoEmail,
    notas: row.notas,
    garantias: computeGarantiasLoe(row.fechaEntrega, todayIso()),
    numInstalaciones: extra.numInstalaciones,
    createdAt: row.createdAt.toISOString(),
  };
}

function instalacionToDto(
  row: MantInstalacion,
  mantenedorNombre: string | null,
): MantInstalacionDto {
  return {
    id: row.id,
    edificioId: row.edificioId,
    tipo: row.tipo,
    regulada: isInstalacionRegulada(row.tipo),
    descripcion: row.descripcion,
    marcaModelo: row.marcaModelo,
    mantenedorContactId: row.mantenedorContactId,
    mantenedorNombre,
    fechaInstalacion: row.fechaInstalacion,
    garantiaFabricanteHasta: row.garantiaFabricanteHasta,
    notas: row.notas,
    createdAt: row.createdAt.toISOString(),
  };
}

@Injectable()
export class MantEdificiosService {
  constructor(
    private readonly dbs: DbService,
    private readonly audit: AuditService,
  ) {}

  /* ────────────────────── edificios ────────────────────── */

  async list(filter: MantEdificiosFilter): Promise<MantEdificioDto[]> {
    const companyId = this.dbs.getCompanyId();
    const conditions = [
      eq(mantEdificios.companyId, companyId),
      isNull(mantEdificios.deletedAt),
    ];
    if (filter.estadoComercial)
      conditions.push(
        eq(
          mantEdificios.estadoComercial,
          filter.estadoComercial as MantEdificio['estadoComercial'],
        ),
      );
    if (filter.origen)
      conditions.push(
        eq(mantEdificios.origen, filter.origen as MantEdificio['origen']),
      );

    const rows = await this.dbs.db
      .select({
        edificio: mantEdificios,
        projectNombre: projects.name,
        clienteNombre: contacts.legalName,
      })
      .from(mantEdificios)
      .leftJoin(projects, eq(mantEdificios.projectId, projects.id))
      .leftJoin(contacts, eq(mantEdificios.clienteContactId, contacts.id))
      .where(and(...conditions))
      .orderBy(asc(mantEdificios.codigo));

    const conteos = await this.contarInstalaciones(
      rows.map((r) => r.edificio.id),
    );
    return rows.map((r) =>
      toDto(r.edificio, {
        projectNombre: r.projectNombre,
        clienteNombre: r.clienteNombre,
        numInstalaciones: conteos.get(r.edificio.id) ?? 0,
      }),
    );
  }

  async get(id: string): Promise<MantEdificioDto> {
    const companyId = this.dbs.getCompanyId();
    const row = await findEdificioRow(this.dbs.db, companyId, id);
    return this.withNames(row);
  }

  async create(input: MantEdificioCreateInput): Promise<MantEdificioDto> {
    const companyId = this.dbs.getCompanyId();
    const data = mantEdificioCreateSchema.parse(input);
    await this.validarReferencias(companyId, data);

    const [row] = await this.dbs.db
      .insert(mantEdificios)
      .values({
        companyId,
        codigo: data.codigo,
        nombre: data.nombre,
        direccion: data.direccion ?? null,
        uso: data.uso,
        origen: data.origen,
        projectId: data.projectId ?? null,
        clienteContactId: data.clienteContactId ?? null,
        superficieM2: data.superficieM2?.toFixed(2) ?? null,
        numeroUnidades: data.numeroUnidades ?? null,
        fechaEntrega: data.fechaEntrega ?? null,
        estadoComercial: data.estadoComercial,
        contactoNombre: data.contactoNombre ?? null,
        contactoTelefono: data.contactoTelefono ?? null,
        contactoEmail: data.contactoEmail ?? null,
        notas: data.notas ?? null,
      })
      .returning();

    void this.audit.log({
      entityType: 'mant_edificio',
      entityId: row.id,
      action: 'create',
      newData: row,
    });
    return this.withNames(row);
  }

  async update(
    id: string,
    input: MantEdificioUpdateInput,
  ): Promise<MantEdificioDto> {
    const companyId = this.dbs.getCompanyId();
    const before = await findEdificioRow(this.dbs.db, companyId, id);
    const data = mantEdificioUpdateSchema.parse(input);
    await this.validarReferencias(companyId, {
      origen: data.origen ?? before.origen,
      projectId:
        data.projectId === undefined ? before.projectId : data.projectId,
      clienteContactId: data.clienteContactId,
    });

    const [row] = await this.dbs.db
      .update(mantEdificios)
      .set({
        ...(data.codigo !== undefined && { codigo: data.codigo }),
        ...(data.nombre !== undefined && { nombre: data.nombre }),
        ...(data.direccion !== undefined && {
          direccion: data.direccion ?? null,
        }),
        ...(data.uso !== undefined && { uso: data.uso }),
        ...(data.origen !== undefined && { origen: data.origen }),
        ...(data.projectId !== undefined && {
          projectId: data.projectId ?? null,
        }),
        ...(data.clienteContactId !== undefined && {
          clienteContactId: data.clienteContactId ?? null,
        }),
        ...(data.superficieM2 !== undefined && {
          superficieM2: data.superficieM2?.toFixed(2) ?? null,
        }),
        ...(data.numeroUnidades !== undefined && {
          numeroUnidades: data.numeroUnidades ?? null,
        }),
        ...(data.fechaEntrega !== undefined && {
          fechaEntrega: data.fechaEntrega ?? null,
        }),
        ...(data.estadoComercial !== undefined && {
          estadoComercial: data.estadoComercial,
        }),
        ...(data.contactoNombre !== undefined && {
          contactoNombre: data.contactoNombre ?? null,
        }),
        ...(data.contactoTelefono !== undefined && {
          contactoTelefono: data.contactoTelefono ?? null,
        }),
        ...(data.contactoEmail !== undefined && {
          contactoEmail: data.contactoEmail ?? null,
        }),
        ...(data.notas !== undefined && { notas: data.notas ?? null }),
        updatedAt: new Date(),
      })
      .where(eq(mantEdificios.id, id))
      .returning();

    void this.audit.log({
      entityType: 'mant_edificio',
      entityId: id,
      action: 'update',
      oldData: before,
      newData: row,
    });
    return this.withNames(row);
  }

  /** Baja lógica; se rechaza si el edificio tiene un contrato activo. */
  async remove(id: string): Promise<void> {
    const companyId = this.dbs.getCompanyId();
    await findEdificioRow(this.dbs.db, companyId, id);
    const [activo] = await this.dbs.db
      .select({ id: mantContratos.id })
      .from(mantContratos)
      .where(
        and(
          eq(mantContratos.edificioId, id),
          eq(mantContratos.estado, 'activo'),
          isNull(mantContratos.deletedAt),
        ),
      )
      .limit(1);
    if (activo)
      throw new BadRequestException(
        'El edificio tiene un contrato de mantenimiento activo',
      );
    await this.dbs.db
      .update(mantEdificios)
      .set({ deletedAt: new Date(), updatedAt: new Date() })
      .where(eq(mantEdificios.id, id));
    void this.audit.log({
      entityType: 'mant_edificio',
      entityId: id,
      action: 'delete',
    });
  }

  /**
   * Obras ya entregadas (finalizadas, en garantía o cerradas) que aún no
   * tienen ficha de edificio: la lista de partida del análisis de cartera.
   */
  async obrasSinFicha(): Promise<ObraSinFichaDto[]> {
    const companyId = this.dbs.getCompanyId();
    const conFicha = await this.dbs.db
      .select({ projectId: mantEdificios.projectId })
      .from(mantEdificios)
      .where(
        and(
          eq(mantEdificios.companyId, companyId),
          isNull(mantEdificios.deletedAt),
        ),
      );
    const yaDadas = new Set(conFicha.map((r) => r.projectId));
    const obras = await this.dbs.db
      .select({
        projectId: projects.id,
        code: projects.code,
        name: projects.name,
        status: projects.status,
        expectedEnd: projects.expectedEnd,
      })
      .from(projects)
      .where(
        and(
          eq(projects.companyId, companyId),
          isNull(projects.deletedAt),
          inArray(projects.status, [...ESTADOS_OBRA_ENTREGADA]),
        ),
      )
      .orderBy(asc(projects.code));
    return obras.filter((o) => !yaDadas.has(o.projectId));
  }

  /* ────────────────────── instalaciones ────────────────────── */

  async listInstalaciones(edificioId: string): Promise<MantInstalacionDto[]> {
    const companyId = this.dbs.getCompanyId();
    await findEdificioRow(this.dbs.db, companyId, edificioId);
    const rows = await this.dbs.db
      .select({
        instalacion: mantInstalaciones,
        mantenedor: contacts.legalName,
      })
      .from(mantInstalaciones)
      .leftJoin(
        contacts,
        eq(mantInstalaciones.mantenedorContactId, contacts.id),
      )
      .where(
        and(
          eq(mantInstalaciones.edificioId, edificioId),
          isNull(mantInstalaciones.deletedAt),
        ),
      )
      .orderBy(asc(mantInstalaciones.tipo), asc(mantInstalaciones.descripcion));
    return rows.map((r) => instalacionToDto(r.instalacion, r.mantenedor));
  }

  async createInstalacion(
    input: MantInstalacionCreateInput,
  ): Promise<MantInstalacionDto> {
    const companyId = this.dbs.getCompanyId();
    const data = mantInstalacionCreateSchema.parse(input);
    await findEdificioRow(this.dbs.db, companyId, data.edificioId);
    const mantenedor = data.mantenedorContactId
      ? await findContactNombre(
          this.dbs.db,
          companyId,
          data.mantenedorContactId,
        )
      : null;

    const [row] = await this.dbs.db
      .insert(mantInstalaciones)
      .values({
        companyId,
        edificioId: data.edificioId,
        tipo: data.tipo,
        descripcion: data.descripcion,
        marcaModelo: data.marcaModelo ?? null,
        mantenedorContactId: data.mantenedorContactId ?? null,
        fechaInstalacion: data.fechaInstalacion ?? null,
        garantiaFabricanteHasta: data.garantiaFabricanteHasta ?? null,
        notas: data.notas ?? null,
      })
      .returning();
    void this.audit.log({
      entityType: 'mant_instalacion',
      entityId: row.id,
      action: 'create',
      newData: row,
    });
    return instalacionToDto(row, mantenedor);
  }

  async updateInstalacion(
    id: string,
    input: MantInstalacionUpdateInput,
  ): Promise<MantInstalacionDto> {
    const companyId = this.dbs.getCompanyId();
    await this.findInstalacionRow(companyId, id);
    const data = mantInstalacionUpdateSchema.parse(input);
    if (data.mantenedorContactId)
      await findContactNombre(this.dbs.db, companyId, data.mantenedorContactId);

    const [row] = await this.dbs.db
      .update(mantInstalaciones)
      .set({
        ...(data.tipo !== undefined && { tipo: data.tipo }),
        ...(data.descripcion !== undefined && {
          descripcion: data.descripcion,
        }),
        ...(data.marcaModelo !== undefined && {
          marcaModelo: data.marcaModelo ?? null,
        }),
        ...(data.mantenedorContactId !== undefined && {
          mantenedorContactId: data.mantenedorContactId ?? null,
        }),
        ...(data.fechaInstalacion !== undefined && {
          fechaInstalacion: data.fechaInstalacion ?? null,
        }),
        ...(data.garantiaFabricanteHasta !== undefined && {
          garantiaFabricanteHasta: data.garantiaFabricanteHasta ?? null,
        }),
        ...(data.notas !== undefined && { notas: data.notas ?? null }),
        updatedAt: new Date(),
      })
      .where(eq(mantInstalaciones.id, id))
      .returning();
    const mantenedor = row.mantenedorContactId
      ? await findContactNombre(this.dbs.db, companyId, row.mantenedorContactId)
      : null;
    return instalacionToDto(row, mantenedor);
  }

  async removeInstalacion(id: string): Promise<void> {
    const companyId = this.dbs.getCompanyId();
    await this.findInstalacionRow(companyId, id);
    await this.dbs.db
      .update(mantInstalaciones)
      .set({ deletedAt: new Date(), updatedAt: new Date() })
      .where(eq(mantInstalaciones.id, id));
  }

  /* ────────────────────── privados ────────────────────── */

  private async findInstalacionRow(
    companyId: string,
    id: string,
  ): Promise<MantInstalacion> {
    const [row] = await this.dbs.db
      .select()
      .from(mantInstalaciones)
      .where(
        and(
          eq(mantInstalaciones.id, id),
          eq(mantInstalaciones.companyId, companyId),
          isNull(mantInstalaciones.deletedAt),
        ),
      )
      .limit(1);
    if (!row) throw new NotFoundException('Instalación no encontrada');
    return row;
  }

  private async validarReferencias(
    companyId: string,
    data: {
      origen: MantEdificio['origen'];
      projectId?: string | null;
      clienteContactId?: string | null;
    },
  ): Promise<void> {
    if (data.projectId) {
      if (data.origen !== 'obra_propia')
        throw new BadRequestException(
          'Solo un edificio de obra propia puede enlazarse a una obra',
        );
      const [obra] = await this.dbs.db
        .select({ id: projects.id })
        .from(projects)
        .where(
          and(
            eq(projects.id, data.projectId),
            eq(projects.companyId, companyId),
            isNull(projects.deletedAt),
          ),
        )
        .limit(1);
      if (!obra) throw new NotFoundException('Obra no encontrada');
    }
    if (data.clienteContactId)
      await findContactNombre(this.dbs.db, companyId, data.clienteContactId);
  }

  private async withNames(row: MantEdificio): Promise<MantEdificioDto> {
    const companyId = this.dbs.getCompanyId();
    let projectNombre: string | null = null;
    if (row.projectId) {
      const [p] = await this.dbs.db
        .select({ name: projects.name })
        .from(projects)
        .where(eq(projects.id, row.projectId))
        .limit(1);
      projectNombre = p?.name ?? null;
    }
    const clienteNombre = row.clienteContactId
      ? await findContactNombre(this.dbs.db, companyId, row.clienteContactId)
      : null;
    const conteos = await this.contarInstalaciones([row.id]);
    return toDto(row, {
      projectNombre,
      clienteNombre,
      numInstalaciones: conteos.get(row.id) ?? 0,
    });
  }

  private async contarInstalaciones(
    edificioIds: string[],
  ): Promise<Map<string, number>> {
    if (edificioIds.length === 0) return new Map();
    const rows = await this.dbs.db
      .select({ edificioId: mantInstalaciones.edificioId, n: count() })
      .from(mantInstalaciones)
      .where(
        and(
          inArray(mantInstalaciones.edificioId, edificioIds),
          isNull(mantInstalaciones.deletedAt),
        ),
      )
      .groupBy(mantInstalaciones.edificioId);
    return new Map(rows.map((r) => [r.edificioId, Number(r.n)]));
  }
}
