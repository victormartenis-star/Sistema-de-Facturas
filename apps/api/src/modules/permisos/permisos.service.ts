import { Injectable, NotFoundException } from '@nestjs/common';
import { and, asc, eq, isNull } from 'drizzle-orm';
import { NewPermisoPublico, PermisoPublico, permisosPublicos } from '@erp/db';
import {
  PermisoCreateInput,
  PermisoPublicoDto,
  PermisoUpdateInput,
  computePermisoAlertLevel,
  computePermisoAlerts,
  hoyMadrid,
} from '@erp/shared';
import { AuditService } from '../../audit/audit.service';
import { DbService } from '../../db/db.service';
import { exigirDocumentoDeEmpresa } from '../../common/pertenencia-empresa';
import {
  condicionVersion,
  falloActualizacion,
  incrementarVersion,
  verificarVersion,
} from '../../common/version';
import {
  exigirFilaVisible,
  exigirObraAccesible,
  filtroObrasAccesibles,
} from '../../common/acceso-obra';

function toDto(row: PermisoPublico, today: string): PermisoPublicoDto {
  return {
    id: row.id,
    projectId: row.projectId,
    tipo: row.tipo,
    organismoPublico: row.organismoPublico,
    numeroExpediente: row.numeroExpediente,
    fechaSolicitud: row.fechaSolicitud,
    fechaResolucion: row.fechaResolucion,
    fechaVencimiento: row.fechaVencimiento,
    status: row.status,
    canonImporte: row.canonImporte === null ? null : Number(row.canonImporte),
    documentId: row.documentId,
    notas: row.notas,
    alertLevel: computePermisoAlertLevel(row, today),
    version: row.version,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

function permisoNoEncontrado() {
  return new NotFoundException({
    code: 'PERMIT_NOT_FOUND',
    message: 'Permiso no encontrado',
  });
}

@Injectable()
export class PermisosService {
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

  /** Lista permisos de una obra, opcionalmente filtrados por estado. */
  async list(
    projectId?: string,
    status?: PermisoPublico['status'],
  ): Promise<PermisoPublicoDto[]> {
    const companyId = this.getCompanyId();
    const filters = [
      eq(permisosPublicos.companyId, companyId),
      isNull(permisosPublicos.deletedAt),
    ];
    if (projectId) filters.push(eq(permisosPublicos.projectId, projectId));
    if (status) filters.push(eq(permisosPublicos.status, status));
    const obras = await filtroObrasAccesibles(
      this.dbs,
      permisosPublicos.projectId,
      projectId,
    );
    if (obras === null) return [];
    if (obras) filters.push(obras);

    const rows = await this.db
      .select()
      .from(permisosPublicos)
      .where(and(...filters))
      .orderBy(asc(permisosPublicos.fechaVencimiento));
    const today = hoyMadrid();
    return rows.map((r) => toDto(r, today));
  }

  /** Permisos concedidos vencidos o próximos a caducar, para el aviso previo a renovación. */
  async alertas(projectId?: string, horizonDays?: number) {
    const companyId = this.getCompanyId();
    const filters = [
      eq(permisosPublicos.companyId, companyId),
      isNull(permisosPublicos.deletedAt),
    ];
    if (projectId) filters.push(eq(permisosPublicos.projectId, projectId));
    const obras = await filtroObrasAccesibles(
      this.dbs,
      permisosPublicos.projectId,
      projectId,
    );
    if (obras === null) return computePermisoAlerts([], hoyMadrid());
    if (obras) filters.push(obras);

    const permisos = await this.db
      .select()
      .from(permisosPublicos)
      .where(and(...filters));
    return computePermisoAlerts(
      permisos,
      hoyMadrid(),
      ...(horizonDays !== undefined ? [horizonDays] : []),
    );
  }

  private async getRow(id: string): Promise<PermisoPublico> {
    const companyId = this.getCompanyId();
    const [row] = await this.db
      .select()
      .from(permisosPublicos)
      .where(
        and(
          eq(permisosPublicos.id, id),
          eq(permisosPublicos.companyId, companyId),
          isNull(permisosPublicos.deletedAt),
        ),
      )
      .limit(1);
    if (!row) throw permisoNoEncontrado();
    await exigirFilaVisible(this.dbs, row.projectId, permisoNoEncontrado);
    return row;
  }

  async get(id: string): Promise<PermisoPublicoDto> {
    return toDto(await this.getRow(id), hoyMadrid());
  }

  async create(body: PermisoCreateInput): Promise<PermisoPublicoDto> {
    const companyId = this.getCompanyId();
    await exigirObraAccesible(this.dbs, body.projectId);
    await exigirDocumentoDeEmpresa(
      this.dbs,
      body.documentId,
      'DOCUMENT_NOT_FOUND',
    );
    const values: NewPermisoPublico = {
      companyId,
      projectId: body.projectId,
      tipo: body.tipo,
      organismoPublico: body.organismoPublico,
      numeroExpediente: body.numeroExpediente,
      fechaSolicitud: body.fechaSolicitud,
      fechaResolucion: body.fechaResolucion,
      fechaVencimiento: body.fechaVencimiento,
      status: body.status,
      canonImporte: body.canonImporte?.toFixed(2),
      documentId: body.documentId,
      notas: body.notas,
    };
    const row = await this.db.transaction(async (tx) => {
      const [row] = await tx
        .insert(permisosPublicos)
        .values(values)
        .returning();
      await this.audit.registrar(tx, {
        entityType: 'permiso_publico',
        entityId: row.id,
        action: 'create',
        newData: row,
        meta: { projectId: row.projectId },
      });
      return row;
    });
    return toDto(row, hoyMadrid());
  }

  async update(
    id: string,
    body: PermisoUpdateInput,
    versionEsperada?: number,
  ): Promise<PermisoPublicoDto> {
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
        .update(permisosPublicos)
        .set({
          ...(body.tipo !== undefined && { tipo: body.tipo }),
          ...(body.organismoPublico !== undefined && {
            organismoPublico: body.organismoPublico,
          }),
          ...(body.numeroExpediente !== undefined && {
            numeroExpediente: body.numeroExpediente,
          }),
          ...(body.fechaSolicitud !== undefined && {
            fechaSolicitud: body.fechaSolicitud,
          }),
          ...(body.fechaResolucion !== undefined && {
            fechaResolucion: body.fechaResolucion,
          }),
          ...(body.fechaVencimiento !== undefined && {
            fechaVencimiento: body.fechaVencimiento,
          }),
          ...(body.status !== undefined && { status: body.status }),
          ...(body.canonImporte !== undefined && {
            canonImporte: body.canonImporte?.toFixed(2) ?? null,
          }),
          ...(body.documentId !== undefined && { documentId: body.documentId }),
          ...(body.notas !== undefined && { notas: body.notas }),
          version: incrementarVersion(permisosPublicos),
          updatedAt: new Date(),
        })
        .where(
          and(
            eq(permisosPublicos.id, id),
            isNull(permisosPublicos.deletedAt),
            condicionVersion(permisosPublicos, versionEsperada),
          ),
        )
        .returning();
      if (!row) {
        return falloActualizacion(
          tx,
          permisosPublicos,
          id,
          versionEsperada,
          permisoNoEncontrado,
        );
      }
      await this.audit.registrar(tx, {
        entityType: 'permiso_publico',
        entityId: id,
        action: 'update',
        oldData: current,
        newData: row,
        meta: { projectId: row.projectId },
      });
      return row;
    });
    return toDto(row, hoyMadrid());
  }

  async remove(id: string, versionEsperada?: number): Promise<void> {
    const current = await this.getRow(id);
    verificarVersion(current.version, versionEsperada);
    await this.db.transaction(async (tx) => {
      const [row] = await tx
        .update(permisosPublicos)
        .set({
          deletedAt: new Date(),
          updatedAt: new Date(),
          version: incrementarVersion(permisosPublicos),
        })
        .where(
          and(
            eq(permisosPublicos.id, id),
            isNull(permisosPublicos.deletedAt),
            condicionVersion(permisosPublicos, versionEsperada),
          ),
        )
        .returning();
      if (!row) {
        return falloActualizacion(
          tx,
          permisosPublicos,
          id,
          versionEsperada,
          permisoNoEncontrado,
        );
      }
      await this.audit.registrar(tx, {
        entityType: 'permiso_publico',
        entityId: id,
        action: 'delete',
        oldData: current,
        meta: { projectId: current.projectId },
      });
    });
  }
}
