import { Injectable, NotFoundException } from '@nestjs/common';
import { and, asc, eq, isNull } from 'drizzle-orm';
import { IncidenciaPRL, NewIncidenciaPRL, incidenciasPRL } from '@erp/db';
import {
  IncidenciaPRLCreateInput,
  IncidenciaPRLDto,
  IncidenciaPRLUpdateInput,
  isIncidenciaFueraDePlazo,
  hoyMadrid,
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

function toDto(row: IncidenciaPRL, today: string): IncidenciaPRLDto {
  return {
    id: row.id,
    projectId: row.projectId,
    fecha: row.fecha,
    puntoInspeccion: row.puntoInspeccion,
    descripcion: row.descripcion,
    gravedad: row.gravedad,
    estado: row.estado,
    responsableSubsanacion: row.responsableSubsanacion,
    fechaLimiteSubsanacion: row.fechaLimiteSubsanacion,
    fechaCierre: row.fechaCierre,
    documentId: row.documentId,
    notas: row.notas,
    fueraDePlazo: isIncidenciaFueraDePlazo(row, today),
    version: row.version,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

function noEncontrada() {
  return new NotFoundException({
    code: 'INCIDENT_NOT_FOUND',
    message: 'Incidencia no encontrada',
  });
}

@Injectable()
export class IncidenciasPRLService {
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
    estado?: IncidenciaPRL['estado'],
  ): Promise<IncidenciaPRLDto[]> {
    const companyId = this.getCompanyId();
    const filters = [
      eq(incidenciasPRL.companyId, companyId),
      isNull(incidenciasPRL.deletedAt),
    ];
    if (projectId) filters.push(eq(incidenciasPRL.projectId, projectId));
    if (estado) filters.push(eq(incidenciasPRL.estado, estado));
    const obras = await filtroObrasAccesibles(
      this.dbs,
      incidenciasPRL.projectId,
      projectId,
    );
    if (obras === null) return [];
    if (obras) filters.push(obras);

    const rows = await this.db
      .select()
      .from(incidenciasPRL)
      .where(and(...filters))
      .orderBy(asc(incidenciasPRL.fecha));
    const today = hoyMadrid();
    return rows.map((r) => toDto(r, today));
  }

  /** Incidencias abiertas o en subsanación cuyo plazo ya venció. */
  async fueraDePlazo(projectId?: string): Promise<IncidenciaPRLDto[]> {
    const todas = await this.list(projectId);
    return todas.filter((i) => i.fueraDePlazo);
  }

  private async getRow(id: string): Promise<IncidenciaPRL> {
    const companyId = this.getCompanyId();
    const [row] = await this.db
      .select()
      .from(incidenciasPRL)
      .where(
        and(
          eq(incidenciasPRL.id, id),
          eq(incidenciasPRL.companyId, companyId),
          isNull(incidenciasPRL.deletedAt),
        ),
      )
      .limit(1);
    if (!row) throw noEncontrada();
    await exigirFilaVisible(this.dbs, row.projectId, noEncontrada);
    return row;
  }

  async get(id: string): Promise<IncidenciaPRLDto> {
    return toDto(await this.getRow(id), hoyMadrid());
  }

  async create(body: IncidenciaPRLCreateInput): Promise<IncidenciaPRLDto> {
    const companyId = this.getCompanyId();
    await exigirObraAccesible(this.dbs, body.projectId);
    await exigirDocumentoDeEmpresa(
      this.dbs,
      body.documentId,
      'DOCUMENT_NOT_FOUND',
    );
    const values: NewIncidenciaPRL = {
      companyId,
      projectId: body.projectId,
      fecha: body.fecha,
      puntoInspeccion: body.puntoInspeccion,
      descripcion: body.descripcion,
      gravedad: body.gravedad,
      responsableSubsanacion: body.responsableSubsanacion,
      fechaLimiteSubsanacion: body.fechaLimiteSubsanacion,
      documentId: body.documentId,
      notas: body.notas,
    };
    const row = await this.db.transaction(async (tx) => {
      const [row] = await tx.insert(incidenciasPRL).values(values).returning();
      await this.audit.registrar(tx, {
        entityType: 'incidencia_prl',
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
    body: IncidenciaPRLUpdateInput,
    versionEsperada?: number,
  ): Promise<IncidenciaPRLDto> {
    const current = await this.getRow(id);
    verificarVersion(current.version, versionEsperada);
    if (body.documentId !== undefined) {
      await exigirDocumentoDeEmpresa(
        this.dbs,
        body.documentId,
        'DOCUMENT_NOT_FOUND',
      );
    }
    // Cerrar la incidencia fija la fecha de cierre a hoy, salvo que venga indicada.
    const fechaCierre =
      body.estado === 'cerrada'
        ? (body.fechaCierre ?? hoyMadrid())
        : body.fechaCierre;

    const row = await this.db.transaction(async (tx) => {
      const [row] = await tx
        .update(incidenciasPRL)
        .set({
          ...(body.fecha !== undefined && { fecha: body.fecha }),
          ...(body.puntoInspeccion !== undefined && {
            puntoInspeccion: body.puntoInspeccion,
          }),
          ...(body.descripcion !== undefined && {
            descripcion: body.descripcion,
          }),
          ...(body.gravedad !== undefined && { gravedad: body.gravedad }),
          ...(body.estado !== undefined && { estado: body.estado }),
          ...(body.responsableSubsanacion !== undefined && {
            responsableSubsanacion: body.responsableSubsanacion,
          }),
          ...(body.fechaLimiteSubsanacion !== undefined && {
            fechaLimiteSubsanacion: body.fechaLimiteSubsanacion,
          }),
          ...(fechaCierre !== undefined && { fechaCierre }),
          ...(body.documentId !== undefined && {
            documentId: body.documentId,
          }),
          ...(body.notas !== undefined && { notas: body.notas }),
          version: incrementarVersion(incidenciasPRL),
          updatedAt: new Date(),
        })
        .where(
          and(
            eq(incidenciasPRL.id, id),
            isNull(incidenciasPRL.deletedAt),
            condicionVersion(incidenciasPRL, versionEsperada),
          ),
        )
        .returning();
      if (!row) {
        return falloActualizacion(
          tx,
          incidenciasPRL,
          id,
          versionEsperada,
          noEncontrada,
        );
      }
      await this.audit.registrar(tx, {
        entityType: 'incidencia_prl',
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
        .update(incidenciasPRL)
        .set({
          deletedAt: new Date(),
          updatedAt: new Date(),
          version: incrementarVersion(incidenciasPRL),
        })
        .where(
          and(
            eq(incidenciasPRL.id, id),
            isNull(incidenciasPRL.deletedAt),
            condicionVersion(incidenciasPRL, versionEsperada),
          ),
        )
        .returning();
      if (!row) {
        return falloActualizacion(
          tx,
          incidenciasPRL,
          id,
          versionEsperada,
          noEncontrada,
        );
      }
      await this.audit.registrar(tx, {
        entityType: 'incidencia_prl',
        entityId: id,
        action: 'delete',
        oldData: current,
        meta: { projectId: current.projectId },
      });
    });
  }
}
