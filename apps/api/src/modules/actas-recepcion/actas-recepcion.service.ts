import { Injectable, NotFoundException } from '@nestjs/common';
import { and, asc, eq, isNull } from 'drizzle-orm';
import {
  ActaRecepcion,
  ActaRecepcionRepaso,
  NewActaRecepcion,
  actaRecepcionRepasos,
  actasRecepcion,
} from '@erp/db';
import {
  ActaRecepcionCreateInput,
  ActaRecepcionDto,
  ActaRecepcionRepasoDto,
  ActaRecepcionUpdateInput,
  RepasoCreateInput,
  RepasoUpdateInput,
  computeActaEstadoFirma,
  computeRepasosProgreso,
} from '@erp/shared';
import { AuditService } from '../../audit/audit.service';
import { DbService } from '../../db/db.service';
import {
  exigirFilaVisible,
  exigirObraAccesible,
  filtroObrasAccesibles,
} from '../../common/acceso-obra';
import { exigirDocumentoDeEmpresa } from '../../common/pertenencia-empresa';
import {
  condicionVersion,
  falloActualizacion,
  incrementarVersion,
  verificarVersion,
} from '../../common/version';

function toDto(row: ActaRecepcion): ActaRecepcionDto {
  return {
    id: row.id,
    projectId: row.projectId,
    tipo: row.tipo,
    fecha: row.fecha,
    estado: row.estado,
    documentId: row.documentId,
    notas: row.notas,
    version: row.version,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

function toRepasoDto(row: ActaRecepcionRepaso): ActaRecepcionRepasoDto {
  return {
    id: row.id,
    actaId: row.actaId,
    descripcion: row.descripcion,
    responsable: row.responsable,
    fechaLimite: row.fechaLimite,
    estado: row.estado,
    fechaSubsanacion: row.fechaSubsanacion,
    sortOrder: row.sortOrder,
    version: row.version,
  };
}

function actaNoEncontrada() {
  return new NotFoundException({
    code: 'RECEPTION_ACT_NOT_FOUND',
    message: 'Acta de recepción no encontrada',
  });
}

function repasoNoEncontrado() {
  return new NotFoundException({
    code: 'REVIEW_NOT_FOUND',
    message: 'Repaso no encontrado',
  });
}

@Injectable()
export class ActasRecepcionService {
  constructor(
    private readonly dbs: DbService,
    private readonly audit: AuditService,
  ) {}

  private get db() {
    return this.dbs.db;
  }

  private getCompanyId(): string {
    return this.dbs.getCompanyId();
  }

  async list(
    projectId?: string,
    tipo?: ActaRecepcion['tipo'],
  ): Promise<ActaRecepcionDto[]> {
    const companyId = this.getCompanyId();
    const filters = [
      eq(actasRecepcion.companyId, companyId),
      isNull(actasRecepcion.deletedAt),
    ];
    if (projectId) filters.push(eq(actasRecepcion.projectId, projectId));
    if (tipo) filters.push(eq(actasRecepcion.tipo, tipo));
    const obras = await filtroObrasAccesibles(
      this.dbs,
      actasRecepcion.projectId,
      projectId,
    );
    if (obras === null) return [];
    if (obras) filters.push(obras);

    const rows = await this.db
      .select()
      .from(actasRecepcion)
      .where(and(...filters))
      .orderBy(asc(actasRecepcion.fecha));
    return rows.map(toDto);
  }

  private async getRow(id: string): Promise<ActaRecepcion> {
    const companyId = this.getCompanyId();
    const [row] = await this.db
      .select()
      .from(actasRecepcion)
      .where(
        and(
          eq(actasRecepcion.id, id),
          eq(actasRecepcion.companyId, companyId),
          isNull(actasRecepcion.deletedAt),
        ),
      )
      .limit(1);
    if (!row) throw actaNoEncontrada();
    await exigirFilaVisible(this.dbs, row.projectId, actaNoEncontrada);
    return row;
  }

  async get(id: string): Promise<ActaRecepcionDto> {
    return toDto(await this.getRow(id));
  }

  async create(body: ActaRecepcionCreateInput): Promise<ActaRecepcionDto> {
    const companyId = this.getCompanyId();
    await exigirObraAccesible(this.dbs, body.projectId);
    await exigirDocumentoDeEmpresa(
      this.dbs,
      body.documentId,
      'DOCUMENT_NOT_FOUND',
    );
    const values: NewActaRecepcion = {
      companyId,
      projectId: body.projectId,
      tipo: body.tipo,
      fecha: body.fecha,
      documentId: body.documentId,
      notas: body.notas,
    };
    const row = await this.db.transaction(async (tx) => {
      const [row] = await tx.insert(actasRecepcion).values(values).returning();
      await this.audit.registrar(tx, {
        entityType: 'acta_recepcion',
        entityId: row.id,
        action: 'create',
        newData: row,
        meta: { projectId: row.projectId },
      });
      return row;
    });
    return toDto(row);
  }

  async update(
    id: string,
    body: ActaRecepcionUpdateInput,
    versionEsperada?: number,
  ): Promise<ActaRecepcionDto> {
    const current = await this.getRow(id);
    verificarVersion(current.version, versionEsperada);
    if (body.documentId !== undefined) {
      await exigirDocumentoDeEmpresa(
        this.dbs,
        body.documentId,
        'DOCUMENT_NOT_FOUND',
      );
    }
    const row = await this.db.transaction(async (tx) => {
      const [row] = await tx
        .update(actasRecepcion)
        .set({
          ...(body.tipo !== undefined && { tipo: body.tipo }),
          ...(body.fecha !== undefined && { fecha: body.fecha }),
          ...(body.documentId !== undefined && {
            documentId: body.documentId,
          }),
          ...(body.notas !== undefined && { notas: body.notas }),
          version: incrementarVersion(actasRecepcion),
          updatedAt: new Date(),
        })
        .where(
          and(
            eq(actasRecepcion.id, id),
            isNull(actasRecepcion.deletedAt),
            condicionVersion(actasRecepcion, versionEsperada),
          ),
        )
        .returning();
      if (!row) {
        return falloActualizacion(
          tx,
          actasRecepcion,
          id,
          versionEsperada,
          actaNoEncontrada,
        );
      }
      await this.audit.registrar(tx, {
        entityType: 'acta_recepcion',
        entityId: id,
        action: 'update',
        oldData: current,
        newData: row,
        meta: { projectId: row.projectId },
      });
      return row;
    });
    return toDto(row);
  }

  async remove(id: string, versionEsperada?: number): Promise<void> {
    const current = await this.getRow(id);
    verificarVersion(current.version, versionEsperada);
    await this.db.transaction(async (tx) => {
      const [row] = await tx
        .update(actasRecepcion)
        .set({
          deletedAt: new Date(),
          updatedAt: new Date(),
          version: incrementarVersion(actasRecepcion),
        })
        .where(
          and(
            eq(actasRecepcion.id, id),
            isNull(actasRecepcion.deletedAt),
            condicionVersion(actasRecepcion, versionEsperada),
          ),
        )
        .returning();
      if (!row) {
        return falloActualizacion(
          tx,
          actasRecepcion,
          id,
          versionEsperada,
          actaNoEncontrada,
        );
      }
      await this.audit.registrar(tx, {
        entityType: 'acta_recepcion',
        entityId: id,
        action: 'delete',
        oldData: current,
        meta: { projectId: current.projectId },
      });
    });
  }

  async listRepasos(actaId: string): Promise<ActaRecepcionRepasoDto[]> {
    await this.getRow(actaId);
    const rows = await this.db
      .select()
      .from(actaRecepcionRepasos)
      .where(eq(actaRecepcionRepasos.actaId, actaId))
      .orderBy(asc(actaRecepcionRepasos.sortOrder));
    return rows.map(toRepasoDto);
  }

  async addRepaso(
    actaId: string,
    body: RepasoCreateInput,
  ): Promise<ActaRecepcionRepasoDto> {
    const acta = await this.getRow(actaId);
    const row = await this.db.transaction(async (tx) => {
      const [row] = await tx
        .insert(actaRecepcionRepasos)
        .values({
          actaId,
          descripcion: body.descripcion,
          responsable: body.responsable,
          fechaLimite: body.fechaLimite,
        })
        .returning();
      await this.audit.registrar(tx, {
        entityType: 'acta_repaso',
        entityId: row.id,
        action: 'create',
        newData: row,
        meta: { actaId, projectId: acta.projectId },
      });
      return row;
    });
    return toRepasoDto(row);
  }

  /**
   * El repaso no lleva company_id: se valida a través de su acta (empresa y
   * obra accesible) antes de tocarlo, con If-Match sobre su propia versión.
   */
  async updateRepaso(
    repasoId: string,
    body: RepasoUpdateInput,
    versionEsperada?: number,
  ): Promise<ActaRecepcionRepasoDto> {
    const [current] = await this.db
      .select()
      .from(actaRecepcionRepasos)
      .where(eq(actaRecepcionRepasos.id, repasoId))
      .limit(1);
    if (!current) throw repasoNoEncontrado();
    const acta = await this.getRow(current.actaId).catch(() => {
      throw repasoNoEncontrado();
    });
    verificarVersion(current.version, versionEsperada);
    const row = await this.db.transaction(async (tx) => {
      const [row] = await tx
        .update(actaRecepcionRepasos)
        .set({
          ...(body.descripcion !== undefined && {
            descripcion: body.descripcion,
          }),
          ...(body.responsable !== undefined && {
            responsable: body.responsable,
          }),
          ...(body.fechaLimite !== undefined && {
            fechaLimite: body.fechaLimite,
          }),
          ...(body.estado !== undefined && { estado: body.estado }),
          ...(body.fechaSubsanacion !== undefined && {
            fechaSubsanacion: body.fechaSubsanacion,
          }),
          version: incrementarVersion(actaRecepcionRepasos),
          updatedAt: new Date(),
        })
        .where(
          and(
            eq(actaRecepcionRepasos.id, repasoId),
            condicionVersion(actaRecepcionRepasos, versionEsperada),
          ),
        )
        .returning();
      if (!row) {
        return falloActualizacion(
          tx,
          actaRecepcionRepasos,
          repasoId,
          versionEsperada,
          repasoNoEncontrado,
        );
      }
      await this.audit.registrar(tx, {
        entityType: 'acta_repaso',
        entityId: repasoId,
        action: 'update',
        oldData: current,
        newData: row,
        meta: { actaId: current.actaId, projectId: acta.projectId },
      });
      return row;
    });
    return toRepasoDto(row);
  }

  /**
   * Firma el acta: `firmada_sin_reservas` si no queda ningún repaso
   * pendiente, `firmada_con_reservas` en caso contrario — regla pura de
   * `computeActaEstadoFirma`, no una elección manual del usuario.
   */
  async firmar(
    actaId: string,
    versionEsperada?: number,
  ): Promise<ActaRecepcionDto> {
    const current = await this.getRow(actaId);
    verificarVersion(current.version, versionEsperada);
    const repasos = await this.listRepasos(actaId);
    const estado = computeActaEstadoFirma(repasos);
    const row = await this.db.transaction(async (tx) => {
      const [row] = await tx
        .update(actasRecepcion)
        .set({
          estado,
          version: incrementarVersion(actasRecepcion),
          updatedAt: new Date(),
        })
        .where(
          and(
            eq(actasRecepcion.id, actaId),
            condicionVersion(actasRecepcion, versionEsperada),
          ),
        )
        .returning();
      if (!row) {
        return falloActualizacion(
          tx,
          actasRecepcion,
          actaId,
          versionEsperada,
          actaNoEncontrada,
        );
      }
      await this.audit.registrar(tx, {
        entityType: 'acta_recepcion',
        entityId: actaId,
        action: 'update',
        oldData: { estado: current.estado, version: current.version },
        newData: { estado: row.estado, version: row.version },
        meta: { operacion: 'firmar', projectId: row.projectId },
      });
      return row;
    });
    return toDto(row);
  }

  async progresoRepasos(actaId: string) {
    const repasos = await this.listRepasos(actaId);
    return computeRepasosProgreso(repasos);
  }
}
