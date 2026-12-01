import {
  ConflictException,
  Injectable,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { and, asc, eq, inArray, isNull, lte, or, gte, sql } from 'drizzle-orm';
import {
  type CaeHabilitacion,
  type DbOrTx,
  type ObraAsignacionTrabajador,
  type Trabajador,
  type TrabajadorRequisitoPrl,
  caeHabilitaciones,
  documentosPRL,
  obraAsignacionesTrabajador,
  partesPersonal,
  projects,
  proveedores,
  trabajadorRequisitosPrl,
  trabajadores,
} from '@erp/db';
import {
  CODIGOS_ERROR_LABORAL,
  type AsignacionObraCreateInput,
  type AsignacionObraDto,
  type AsignacionObraFinalizarInput,
  type CaeHabilitacionCreateInput,
  type CaeHabilitacionDto,
  type CaeHabilitacionUpdateInput,
  type EstadoPrlCaeObraDto,
  type EstadoSubcontrataObraDto,
  type EstadoTrabajadorObraDto,
  type RequisitoPrlCreateInput,
  type RequisitoPrlDto,
  type RequisitoPrlTipo,
  type RequisitoPrlUpdateInput,
  type ResultadoControlPrlCae,
  asignacionCubreFecha,
  asignacionObraCreateSchema,
  asignacionObraFinalizarSchema,
  caeHabilitacionCreateSchema,
  caeHabilitacionUpdateSchema,
  centesimasAHoras,
  combinarControlPrlCae,
  evaluarCaeSubcontrata,
  evaluarPrlTrabajador,
  fromCents,
  horasACentesimas,
  requisitoPrlCreateSchema,
  requisitoPrlUpdateSchema,
  resumenControlPrlCae,
  toCents,
} from '@erp/shared';
import { AuditService } from '../../audit/audit.service';
import { DbService } from '../../db/db.service';
import {
  condicionVersion,
  falloActualizacion,
  incrementarVersion,
  verificarVersion,
} from '../../common/version';

function hoyIso(): string {
  return new Date().toISOString().slice(0, 10);
}

function requisitoToDto(r: TrabajadorRequisitoPrl): RequisitoPrlDto {
  return {
    id: r.id,
    trabajadorId: r.trabajadorId,
    projectId: r.projectId,
    tipo: r.tipo as RequisitoPrlTipo,
    referencia: r.referencia,
    fechaEmision: r.fechaEmision,
    fechaCaducidad: r.fechaCaducidad,
    rechazado: r.rechazado,
    notas: r.notas,
    version: r.version,
    createdAt: r.createdAt.toISOString(),
  };
}

function asignacionToDto(
  a: ObraAsignacionTrabajador,
  t: Pick<Trabajador, 'nombre' | 'tipo' | 'proveedorId'> | null,
): AsignacionObraDto {
  return {
    id: a.id,
    projectId: a.projectId,
    trabajadorId: a.trabajadorId,
    trabajadorNombre: t?.nombre ?? null,
    trabajadorTipo: t?.tipo ?? null,
    proveedorId: t?.proveedorId ?? null,
    fechaDesde: a.fechaDesde,
    fechaHasta: a.fechaHasta,
    estado: a.estado as AsignacionObraDto['estado'],
    notas: a.notas,
    version: a.version,
  };
}

function caeToDto(
  h: CaeHabilitacion,
  proveedorNombre: string | null,
): CaeHabilitacionDto {
  return {
    id: h.id,
    projectId: h.projectId,
    proveedorId: h.proveedorId,
    proveedorNombre,
    fechaDesde: h.fechaDesde,
    fechaHasta: h.fechaHasta,
    estado: h.estado as CaeHabilitacionDto['estado'],
    motivo: h.motivo,
    notas: h.notas,
    version: h.version,
  };
}

/** Error 422 con el detalle de los bloqueos (RFC 7807 `errores`). */
function errorControl(
  codigo: string,
  mensaje: string,
  control: ResultadoControlPrlCae,
): UnprocessableEntityException {
  return new UnprocessableEntityException({
    code: codigo,
    message: `${mensaje}: ${control.bloqueos.map((b) => b.mensaje).join('; ')}`,
    bloqueos: control.bloqueos,
    avisos: control.avisos,
  });
}

@Injectable()
export class LaboralService {
  constructor(
    private readonly dbs: DbService,
    private readonly audit: AuditService,
  ) {}

  /* ────────────────────── control PRL / CAE ────────────────────── */

  /** PRL del trabajador + CAE de su subcontrata, en la obra y fecha dadas. */
  async evaluarTrabajador(
    db: DbOrTx,
    companyId: string,
    trabajador: Pick<Trabajador, 'id' | 'tipo' | 'proveedorId'>,
    projectId: string,
    fecha: string,
  ): Promise<{
    prl: ResultadoControlPrlCae;
    cae: ResultadoControlPrlCae | null;
  }> {
    const docs = await db
      .select()
      .from(trabajadorRequisitosPrl)
      .where(
        and(
          eq(trabajadorRequisitosPrl.companyId, companyId),
          eq(trabajadorRequisitosPrl.trabajadorId, trabajador.id),
          isNull(trabajadorRequisitosPrl.deletedAt),
        ),
      );
    const prl = evaluarPrlTrabajador(
      docs.map((d) => ({
        tipo: d.tipo as RequisitoPrlTipo,
        projectId: d.projectId,
        fechaEmision: d.fechaEmision,
        fechaCaducidad: d.fechaCaducidad,
        rechazado: d.rechazado,
      })),
      fecha,
      projectId,
    );
    if (trabajador.tipo !== 'subcontratado') return { prl, cae: null };
    if (!trabajador.proveedorId) {
      return {
        prl,
        cae: {
          estado: 'no_conforme',
          bloqueos: [
            {
              codigo: CODIGOS_ERROR_LABORAL.SUBCONTRATA_REQUERIDA,
              mensaje: 'Trabajador subcontratado sin subcontrata asignada',
            },
          ],
          avisos: [],
        },
      };
    }
    const cae = await this.evaluarSubcontrata(
      db,
      companyId,
      trabajador.proveedorId,
      projectId,
      fecha,
    );
    return { prl, cae: cae.control };
  }

  async evaluarSubcontrata(
    db: DbOrTx,
    companyId: string,
    proveedorId: string,
    projectId: string,
    fecha: string,
  ): Promise<{
    habilitacionId: string | null;
    control: ResultadoControlPrlCae;
  }> {
    const [hab] = await db
      .select()
      .from(caeHabilitaciones)
      .where(
        and(
          eq(caeHabilitaciones.companyId, companyId),
          eq(caeHabilitaciones.projectId, projectId),
          eq(caeHabilitaciones.proveedorId, proveedorId),
          isNull(caeHabilitaciones.deletedAt),
        ),
      )
      .limit(1);
    const docs = await db
      .select()
      .from(documentosPRL)
      .where(
        and(
          eq(documentosPRL.companyId, companyId),
          eq(documentosPRL.proveedorId, proveedorId),
          isNull(documentosPRL.deletedAt),
        ),
      );
    const control = evaluarCaeSubcontrata({
      habilitacion: hab
        ? {
            estado: hab.estado as CaeHabilitacionDto['estado'],
            fechaDesde: hab.fechaDesde,
            fechaHasta: hab.fechaHasta,
          }
        : null,
      documentos: docs.map((d) => ({
        docType: d.docType,
        fechaEmision: d.fechaEmision,
        fechaVencimiento: d.fechaVencimiento,
        rechazado: d.status === 'rechazado',
      })),
      fecha,
    });
    return { habilitacionId: hab?.id ?? null, control };
  }

  /**
   * Regla bloqueante de imputación (obra con `control_prl_cae`): ficha de
   * trabajador, asignación vigente, PRL y CAE conformes en `fecha`. En obras
   * sin control activo no hace nada (el panel de estado avisa).
   */
  async exigirImputacionPermitida(
    db: DbOrTx,
    companyId: string,
    projectId: string,
    trabajadorId: string | null,
    fecha: string,
  ): Promise<void> {
    const [obra] = await db
      .select({ control: projects.controlPrlCae })
      .from(projects)
      .where(and(eq(projects.id, projectId), eq(projects.companyId, companyId)))
      .limit(1);
    if (!obra?.control) return;
    if (!trabajadorId) {
      throw new UnprocessableEntityException({
        code: CODIGOS_ERROR_LABORAL.TRABAJADOR_REQUERIDO,
        message:
          'La obra tiene el control PRL/CAE activo: el parte debe enlazar la ficha del trabajador',
      });
    }
    const trabajador = await this.findTrabajador(db, companyId, trabajadorId);
    const asignaciones = await db
      .select()
      .from(obraAsignacionesTrabajador)
      .where(
        and(
          eq(obraAsignacionesTrabajador.companyId, companyId),
          eq(obraAsignacionesTrabajador.projectId, projectId),
          eq(obraAsignacionesTrabajador.trabajadorId, trabajadorId),
          isNull(obraAsignacionesTrabajador.deletedAt),
        ),
      );
    if (
      !asignacionCubreFecha(
        asignaciones.map((a) => ({
          fechaDesde: a.fechaDesde,
          fechaHasta: a.fechaHasta,
          estado: a.estado as AsignacionObraDto['estado'],
        })),
        fecha,
      )
    ) {
      throw new UnprocessableEntityException({
        code: CODIGOS_ERROR_LABORAL.NO_ASIGNADO,
        message: `${trabajador.nombre} no está asignado a la obra en la fecha ${fecha}`,
      });
    }
    await this.exigirConforme(db, companyId, trabajador, projectId, fecha);
  }

  private async exigirConforme(
    db: DbOrTx,
    companyId: string,
    trabajador: Trabajador,
    projectId: string,
    fecha: string,
  ): Promise<ResultadoControlPrlCae> {
    const { prl, cae } = await this.evaluarTrabajador(
      db,
      companyId,
      trabajador,
      projectId,
      fecha,
    );
    if (prl.estado === 'no_conforme') {
      throw errorControl(
        CODIGOS_ERROR_LABORAL.PRL_NO_CONFORME,
        `Documentación PRL de ${trabajador.nombre} no conforme en ${fecha}`,
        prl,
      );
    }
    if (cae && cae.estado === 'no_conforme') {
      throw errorControl(
        CODIGOS_ERROR_LABORAL.CAE_NO_CONFORME,
        `Habilitación CAE de la subcontrata de ${trabajador.nombre} no conforme en ${fecha}`,
        cae,
      );
    }
    return combinarControlPrlCae(prl, cae);
  }

  /* ────────────────────── requisitos PRL ────────────────────── */

  async listRequisitos(
    trabajadorId: string,
    fecha?: string,
  ): Promise<{
    requisitos: RequisitoPrlDto[];
    control: ResultadoControlPrlCae;
  }> {
    const companyId = this.dbs.getCompanyId();
    const trabajador = await this.findTrabajador(
      this.dbs.db,
      companyId,
      trabajadorId,
    );
    const rows = await this.dbs.db
      .select()
      .from(trabajadorRequisitosPrl)
      .where(
        and(
          eq(trabajadorRequisitosPrl.companyId, companyId),
          eq(trabajadorRequisitosPrl.trabajadorId, trabajador.id),
          isNull(trabajadorRequisitosPrl.deletedAt),
        ),
      )
      .orderBy(
        asc(trabajadorRequisitosPrl.tipo),
        asc(trabajadorRequisitosPrl.fechaEmision),
      );
    const control = evaluarPrlTrabajador(
      rows.map((d) => ({
        tipo: d.tipo as RequisitoPrlTipo,
        projectId: d.projectId,
        fechaEmision: d.fechaEmision,
        fechaCaducidad: d.fechaCaducidad,
        rechazado: d.rechazado,
      })),
      fecha ?? hoyIso(),
      null,
    );
    return { requisitos: rows.map(requisitoToDto), control };
  }

  async createRequisito(
    trabajadorId: string,
    input: RequisitoPrlCreateInput,
  ): Promise<RequisitoPrlDto> {
    const ctx = this.dbs.getContext();
    const companyId = ctx.companyId;
    const data = requisitoPrlCreateSchema.parse(input);
    await this.findTrabajador(this.dbs.db, companyId, trabajadorId);
    if (data.projectId) await this.findProject(data.projectId);
    const row = await this.dbs.db.transaction(async (tx) => {
      const [row] = await tx
        .insert(trabajadorRequisitosPrl)
        .values({
          companyId,
          trabajadorId,
          projectId: data.projectId ?? null,
          tipo: data.tipo,
          referencia: data.referencia ?? null,
          fechaEmision: data.fechaEmision,
          fechaCaducidad: data.fechaCaducidad ?? null,
          notas: data.notas ?? null,
          createdBy: ctx.userId,
        })
        .returning();
      await this.audit.registrar(tx, {
        entityType: 'requisito_prl',
        entityId: row!.id,
        action: 'create',
        newData: row,
      });
      return row!;
    });
    return requisitoToDto(row);
  }

  async updateRequisito(
    id: string,
    input: RequisitoPrlUpdateInput,
    versionEsperada?: number,
  ): Promise<RequisitoPrlDto> {
    const companyId = this.dbs.getCompanyId();
    const data = requisitoPrlUpdateSchema.parse(input);
    const existing = await this.findRequisito(id, companyId);
    verificarVersion(existing.version, versionEsperada);
    const emision = data.fechaEmision ?? existing.fechaEmision;
    const caducidad =
      data.fechaCaducidad !== undefined
        ? data.fechaCaducidad
        : existing.fechaCaducidad;
    if (caducidad !== null && caducidad < emision) {
      throw new UnprocessableEntityException({
        code: CODIGOS_ERROR_LABORAL.FECHAS_INVALIDAS,
        message: 'La caducidad no puede ser anterior a la emisión',
      });
    }
    const row = await this.dbs.db.transaction(async (tx) => {
      const [row] = await tx
        .update(trabajadorRequisitosPrl)
        .set({
          ...(data.referencia !== undefined && {
            referencia: data.referencia ?? null,
          }),
          fechaEmision: emision,
          fechaCaducidad: caducidad,
          ...(data.rechazado !== undefined && { rechazado: data.rechazado }),
          ...(data.notas !== undefined && { notas: data.notas ?? null }),
          version: incrementarVersion(trabajadorRequisitosPrl),
          updatedAt: new Date(),
        })
        .where(
          and(
            eq(trabajadorRequisitosPrl.id, id),
            isNull(trabajadorRequisitosPrl.deletedAt),
            condicionVersion(trabajadorRequisitosPrl, versionEsperada),
          ),
        )
        .returning();
      if (!row) {
        return falloActualizacion(
          tx,
          trabajadorRequisitosPrl,
          id,
          versionEsperada,
          () => new NotFoundException('Requisito PRL no encontrado'),
        );
      }
      await this.audit.registrar(tx, {
        entityType: 'requisito_prl',
        entityId: id,
        action: 'update',
        oldData: existing,
        newData: row,
      });
      return row;
    });
    return requisitoToDto(row);
  }

  async removeRequisito(id: string, versionEsperada?: number): Promise<void> {
    const companyId = this.dbs.getCompanyId();
    const existing = await this.findRequisito(id, companyId);
    verificarVersion(existing.version, versionEsperada);
    await this.dbs.db.transaction(async (tx) => {
      const [row] = await tx
        .update(trabajadorRequisitosPrl)
        .set({
          deletedAt: new Date(),
          updatedAt: new Date(),
          version: incrementarVersion(trabajadorRequisitosPrl),
        })
        .where(
          and(
            eq(trabajadorRequisitosPrl.id, id),
            isNull(trabajadorRequisitosPrl.deletedAt),
            condicionVersion(trabajadorRequisitosPrl, versionEsperada),
          ),
        )
        .returning();
      if (!row) {
        return falloActualizacion(
          tx,
          trabajadorRequisitosPrl,
          id,
          versionEsperada,
          () => new NotFoundException('Requisito PRL no encontrado'),
        );
      }
      await this.audit.registrar(tx, {
        entityType: 'requisito_prl',
        entityId: id,
        action: 'delete',
        oldData: existing,
      });
    });
  }

  /* ────────────────────── asignaciones a obra ────────────────────── */

  async listAsignaciones(projectId: string): Promise<AsignacionObraDto[]> {
    const companyId = this.dbs.getCompanyId();
    await this.findProject(projectId);
    const rows = await this.dbs.db
      .select({ a: obraAsignacionesTrabajador, t: trabajadores })
      .from(obraAsignacionesTrabajador)
      .leftJoin(
        trabajadores,
        eq(obraAsignacionesTrabajador.trabajadorId, trabajadores.id),
      )
      .where(
        and(
          eq(obraAsignacionesTrabajador.companyId, companyId),
          eq(obraAsignacionesTrabajador.projectId, projectId),
          isNull(obraAsignacionesTrabajador.deletedAt),
        ),
      )
      .orderBy(
        asc(trabajadores.nombre),
        asc(obraAsignacionesTrabajador.fechaDesde),
      );
    return rows.map((r) => asignacionToDto(r.a, r.t));
  }

  /**
   * Asigna personal a la obra. Con control PRL/CAE activo se exige
   * conformidad en `fechaDesde` (422 con el detalle); sin él se devuelve la
   * evaluación como aviso operativo en `control`.
   */
  async createAsignacion(
    projectId: string,
    input: AsignacionObraCreateInput,
  ): Promise<AsignacionObraDto> {
    const ctx = this.dbs.getContext();
    const companyId = ctx.companyId;
    const data = asignacionObraCreateSchema.parse(input);
    const obra = await this.findProject(projectId);
    const trabajador = await this.findTrabajador(
      this.dbs.db,
      companyId,
      data.trabajadorId,
    );
    let control: ResultadoControlPrlCae;
    if (obra.controlPrlCae) {
      control = await this.exigirConforme(
        this.dbs.db,
        companyId,
        trabajador,
        projectId,
        data.fechaDesde,
      );
    } else {
      const { prl, cae } = await this.evaluarTrabajador(
        this.dbs.db,
        companyId,
        trabajador,
        projectId,
        data.fechaDesde,
      );
      control = combinarControlPrlCae(prl, cae);
    }
    try {
      const row = await this.dbs.db.transaction(async (tx) => {
        const [row] = await tx
          .insert(obraAsignacionesTrabajador)
          .values({
            companyId,
            projectId,
            trabajadorId: trabajador.id,
            fechaDesde: data.fechaDesde,
            fechaHasta: data.fechaHasta ?? null,
            notas: data.notas ?? null,
            createdBy: ctx.userId,
          })
          .returning();
        await this.audit.registrar(tx, {
          entityType: 'asignacion_obra',
          entityId: row!.id,
          action: 'create',
          newData: row,
          meta: {
            controlPrlCae: control.estado,
            controlActivo: obra.controlPrlCae,
          },
        });
        return row!;
      });
      return { ...asignacionToDto(row, trabajador), control };
    } catch (e) {
      if (esUnicaViolada(e)) {
        throw new ConflictException({
          code: CODIGOS_ERROR_LABORAL.ASIGNACION_DUPLICADA,
          message: `${trabajador.nombre} ya tiene una asignación activa en esta obra`,
        });
      }
      throw e;
    }
  }

  async finalizarAsignacion(
    id: string,
    input: AsignacionObraFinalizarInput,
    versionEsperada?: number,
  ): Promise<AsignacionObraDto> {
    const companyId = this.dbs.getCompanyId();
    const data = asignacionObraFinalizarSchema.parse(input);
    const [existing] = await this.dbs.db
      .select()
      .from(obraAsignacionesTrabajador)
      .where(
        and(
          eq(obraAsignacionesTrabajador.id, id),
          eq(obraAsignacionesTrabajador.companyId, companyId),
          isNull(obraAsignacionesTrabajador.deletedAt),
        ),
      )
      .limit(1);
    if (!existing) throw this.asignacionNoEncontrada();
    await this.findProject(existing.projectId).catch(() => {
      throw this.asignacionNoEncontrada();
    });
    verificarVersion(existing.version, versionEsperada);
    if (existing.estado === 'finalizada') {
      throw new ConflictException({
        code: CODIGOS_ERROR_LABORAL.ASIGNACION_FINALIZADA,
        message: 'La asignación ya está finalizada',
      });
    }
    if (data.fechaHasta < existing.fechaDesde) {
      throw new UnprocessableEntityException({
        code: CODIGOS_ERROR_LABORAL.FECHAS_INVALIDAS,
        message: 'La fecha de fin no puede ser anterior a la de inicio',
      });
    }
    const row = await this.dbs.db.transaction(async (tx) => {
      const [row] = await tx
        .update(obraAsignacionesTrabajador)
        .set({
          fechaHasta: data.fechaHasta,
          estado: 'finalizada',
          version: incrementarVersion(obraAsignacionesTrabajador),
          updatedAt: new Date(),
        })
        .where(
          and(
            eq(obraAsignacionesTrabajador.id, id),
            eq(obraAsignacionesTrabajador.estado, 'activa'),
            condicionVersion(obraAsignacionesTrabajador, versionEsperada),
          ),
        )
        .returning();
      if (!row) {
        return falloActualizacion(
          tx,
          obraAsignacionesTrabajador,
          id,
          versionEsperada,
          () =>
            new ConflictException({
              code: CODIGOS_ERROR_LABORAL.ASIGNACION_FINALIZADA,
              message: 'La asignación ya está finalizada',
            }),
        );
      }
      await this.audit.registrar(tx, {
        entityType: 'asignacion_obra',
        entityId: id,
        action: 'update',
        oldData: existing,
        newData: row,
      });
      return row;
    });
    const t = await this.findTrabajador(
      this.dbs.db,
      companyId,
      row.trabajadorId,
    );
    return asignacionToDto(row, t);
  }

  /* ────────────────────── habilitaciones CAE ────────────────────── */

  async listCae(projectId: string): Promise<CaeHabilitacionDto[]> {
    const companyId = this.dbs.getCompanyId();
    await this.findProject(projectId);
    const rows = await this.dbs.db
      .select({ h: caeHabilitaciones, nombre: proveedores.razonSocial })
      .from(caeHabilitaciones)
      .leftJoin(proveedores, eq(caeHabilitaciones.proveedorId, proveedores.id))
      .where(
        and(
          eq(caeHabilitaciones.companyId, companyId),
          eq(caeHabilitaciones.projectId, projectId),
          isNull(caeHabilitaciones.deletedAt),
        ),
      )
      .orderBy(asc(proveedores.razonSocial));
    return rows.map((r) => caeToDto(r.h, r.nombre));
  }

  async createCae(
    projectId: string,
    input: CaeHabilitacionCreateInput,
  ): Promise<CaeHabilitacionDto> {
    const ctx = this.dbs.getContext();
    const companyId = ctx.companyId;
    const data = caeHabilitacionCreateSchema.parse(input);
    await this.findProject(projectId);
    const proveedor = await this.findProveedor(companyId, data.proveedorId);
    try {
      const row = await this.dbs.db.transaction(async (tx) => {
        const [row] = await tx
          .insert(caeHabilitaciones)
          .values({
            companyId,
            projectId,
            proveedorId: proveedor.id,
            fechaDesde: data.fechaDesde,
            fechaHasta: data.fechaHasta,
            notas: data.notas ?? null,
            createdBy: ctx.userId,
          })
          .returning();
        await this.audit.registrar(tx, {
          entityType: 'cae_habilitacion',
          entityId: row!.id,
          action: 'create',
          newData: row,
        });
        return row!;
      });
      return caeToDto(row, proveedor.razonSocial);
    } catch (e) {
      if (esUnicaViolada(e)) {
        throw new ConflictException({
          code: CODIGOS_ERROR_LABORAL.CAE_DUPLICADA,
          message: `${proveedor.razonSocial} ya tiene habilitación CAE en esta obra: modifícala`,
        });
      }
      throw e;
    }
  }

  async updateCae(
    id: string,
    input: CaeHabilitacionUpdateInput,
    versionEsperada?: number,
  ): Promise<CaeHabilitacionDto> {
    const companyId = this.dbs.getCompanyId();
    const data = caeHabilitacionUpdateSchema.parse(input);
    const [existing] = await this.dbs.db
      .select()
      .from(caeHabilitaciones)
      .where(
        and(
          eq(caeHabilitaciones.id, id),
          eq(caeHabilitaciones.companyId, companyId),
          isNull(caeHabilitaciones.deletedAt),
        ),
      )
      .limit(1);
    if (!existing) throw this.caeNoEncontrada();
    await this.findProject(existing.projectId).catch(() => {
      throw this.caeNoEncontrada();
    });
    verificarVersion(existing.version, versionEsperada);
    const fechaHasta = data.fechaHasta ?? existing.fechaHasta;
    if (fechaHasta < existing.fechaDesde) {
      throw new UnprocessableEntityException({
        code: CODIGOS_ERROR_LABORAL.FECHAS_INVALIDAS,
        message: 'La fecha de fin no puede ser anterior a la de inicio',
      });
    }
    const estado = data.estado ?? existing.estado;
    const motivo =
      data.motivo !== undefined
        ? (data.motivo ?? null)
        : estado === 'habilitada'
          ? null
          : existing.motivo;
    const row = await this.dbs.db.transaction(async (tx) => {
      const [row] = await tx
        .update(caeHabilitaciones)
        .set({
          estado,
          fechaHasta,
          motivo,
          version: incrementarVersion(caeHabilitaciones),
          updatedAt: new Date(),
        })
        .where(
          and(
            eq(caeHabilitaciones.id, id),
            isNull(caeHabilitaciones.deletedAt),
            condicionVersion(caeHabilitaciones, versionEsperada),
          ),
        )
        .returning();
      if (!row) {
        return falloActualizacion(
          tx,
          caeHabilitaciones,
          id,
          versionEsperada,
          () => this.caeNoEncontrada(),
        );
      }
      await this.audit.registrar(tx, {
        entityType: 'cae_habilitacion',
        entityId: id,
        action: 'update',
        oldData: existing,
        newData: row,
      });
      return row;
    });
    const prov = await this.findProveedor(companyId, row.proveedorId);
    return caeToDto(row, prov.razonSocial);
  }

  /* ────────────────────── obra: control y panel ────────────────────── */

  async setControlObra(
    projectId: string,
    activo: boolean,
    versionEsperada?: number,
  ): Promise<{ projectId: string; controlActivo: boolean; version: number }> {
    const obra = await this.findProject(projectId);
    verificarVersion(obra.version, versionEsperada);
    const row = await this.dbs.db.transaction(async (tx) => {
      const [row] = await tx
        .update(projects)
        .set({
          controlPrlCae: activo,
          version: incrementarVersion(projects),
          updatedAt: new Date(),
        })
        .where(
          and(
            eq(projects.id, projectId),
            condicionVersion(projects, versionEsperada),
          ),
        )
        .returning();
      if (!row) {
        return falloActualizacion(
          tx,
          projects,
          projectId,
          versionEsperada,
          () => new NotFoundException('Obra no encontrada'),
        );
      }
      await this.audit.registrar(tx, {
        entityType: 'project',
        entityId: projectId,
        action: 'update',
        oldData: { controlPrlCae: obra.controlPrlCae, version: obra.version },
        newData: { controlPrlCae: row.controlPrlCae, version: row.version },
      });
      return row;
    });
    return {
      projectId,
      controlActivo: row.controlPrlCae,
      version: row.version,
    };
  }

  /**
   * Panel de la obra en `fecha`: estado PRL/CAE de cada trabajador asignado
   * (vigente en la fecha), de cada subcontrata habilitada o con personal
   * asignado, y coste laboral imputado (todos los partes / aprobados) en
   * BigInt.
   */
  async estadoObra(
    projectId: string,
    fecha?: string,
  ): Promise<EstadoPrlCaeObraDto> {
    const companyId = this.dbs.getCompanyId();
    const obra = await this.findProject(projectId);
    const f = fecha ?? hoyIso();
    const db = this.dbs.db;

    const asignaciones = await db
      .select({ a: obraAsignacionesTrabajador, t: trabajadores })
      .from(obraAsignacionesTrabajador)
      .innerJoin(
        trabajadores,
        eq(obraAsignacionesTrabajador.trabajadorId, trabajadores.id),
      )
      .where(
        and(
          eq(obraAsignacionesTrabajador.companyId, companyId),
          eq(obraAsignacionesTrabajador.projectId, projectId),
          isNull(obraAsignacionesTrabajador.deletedAt),
          lte(obraAsignacionesTrabajador.fechaDesde, f),
          or(
            isNull(obraAsignacionesTrabajador.fechaHasta),
            gte(obraAsignacionesTrabajador.fechaHasta, f),
          ),
        ),
      )
      .orderBy(asc(trabajadores.nombre));

    const trabajadoresDto: EstadoTrabajadorObraDto[] = [];
    for (const { a, t } of asignaciones) {
      const { prl, cae } = await this.evaluarTrabajador(
        db,
        companyId,
        t,
        projectId,
        f,
      );
      trabajadoresDto.push({
        asignacionId: a.id,
        trabajadorId: t.id,
        trabajadorNombre: t.nombre,
        trabajadorTipo: t.tipo,
        proveedorId: t.proveedorId,
        control: combinarControlPrlCae(prl, cae),
      });
    }

    const habs = await db
      .select({ proveedorId: caeHabilitaciones.proveedorId })
      .from(caeHabilitaciones)
      .where(
        and(
          eq(caeHabilitaciones.companyId, companyId),
          eq(caeHabilitaciones.projectId, projectId),
          isNull(caeHabilitaciones.deletedAt),
        ),
      );
    const proveedorIds = [
      ...new Set([
        ...habs.map((h) => h.proveedorId),
        ...asignaciones
          .map((x) => x.t.proveedorId)
          .filter((p): p is string => p !== null),
      ]),
    ];
    const nombres =
      proveedorIds.length === 0
        ? []
        : await db
            .select({ id: proveedores.id, nombre: proveedores.razonSocial })
            .from(proveedores)
            .where(
              and(
                eq(proveedores.companyId, companyId),
                inArray(proveedores.id, proveedorIds),
              ),
            );
    const nombrePorId = new Map(nombres.map((n) => [n.id, n.nombre]));
    const subcontratas: EstadoSubcontrataObraDto[] = [];
    for (const pid of proveedorIds) {
      const r = await this.evaluarSubcontrata(db, companyId, pid, projectId, f);
      subcontratas.push({
        proveedorId: pid,
        proveedorNombre: nombrePorId.get(pid) ?? null,
        habilitacionId: r.habilitacionId,
        control: r.control,
      });
    }
    subcontratas.sort((x, y) =>
      (x.proveedorNombre ?? '').localeCompare(y.proveedorNombre ?? ''),
    );

    const partes = await db
      .select({
        ordinaryHours: partesPersonal.ordinaryHours,
        overtimeHours: partesPersonal.overtimeHours,
        totalCost: partesPersonal.totalCost,
        aprobado: sql<boolean>`${partesPersonal.approvedAt} IS NOT NULL`,
      })
      .from(partesPersonal)
      .where(
        and(
          eq(partesPersonal.companyId, companyId),
          eq(partesPersonal.projectId, projectId),
          isNull(partesPersonal.deletedAt),
        ),
      );
    let horas = 0n;
    let horasAprob = 0n;
    let coste = 0n;
    let costeAprob = 0n;
    let aprobados = 0;
    for (const p of partes) {
      const h =
        horasACentesimas(p.ordinaryHours) + horasACentesimas(p.overtimeHours);
      const c = toCents(p.totalCost);
      horas += h;
      coste += c;
      if (p.aprobado) {
        aprobados += 1;
        horasAprob += h;
        costeAprob += c;
      }
    }

    return {
      projectId,
      fecha: f,
      controlActivo: obra.controlPrlCae,
      projectVersion: obra.version,
      trabajadores: trabajadoresDto,
      subcontratas,
      costeLaboral: {
        partes: partes.length,
        partesAprobados: aprobados,
        horas: centesimasAHoras(horas),
        horasAprobadas: centesimasAHoras(horasAprob),
        coste: fromCents(coste),
        costeAprobado: fromCents(costeAprob),
      },
      resumen: resumenControlPrlCae([
        ...trabajadoresDto.map((t) => t.control),
        ...subcontratas.map((s) => s.control),
      ]),
    };
  }

  /* ────────────────────── privados ────────────────────── */

  async findTrabajador(
    db: DbOrTx,
    companyId: string,
    trabajadorId: string,
  ): Promise<Trabajador> {
    const [row] = await db
      .select()
      .from(trabajadores)
      .where(
        and(
          eq(trabajadores.id, trabajadorId),
          eq(trabajadores.companyId, companyId),
          isNull(trabajadores.deletedAt),
        ),
      )
      .limit(1);
    if (!row) {
      throw new NotFoundException({
        code: 'WORKER_NOT_FOUND',
        message: 'Trabajador no encontrado',
      });
    }
    return row;
  }

  private async findRequisito(id: string, companyId: string) {
    const [row] = await this.dbs.db
      .select()
      .from(trabajadorRequisitosPrl)
      .where(
        and(
          eq(trabajadorRequisitosPrl.id, id),
          eq(trabajadorRequisitosPrl.companyId, companyId),
          isNull(trabajadorRequisitosPrl.deletedAt),
        ),
      )
      .limit(1);
    if (!row) {
      throw new NotFoundException({
        code: 'PRL_REQUIREMENT_NOT_FOUND',
        message: 'Requisito PRL no encontrado',
      });
    }
    return row;
  }

  private async findProveedor(companyId: string, proveedorId: string) {
    const [row] = await this.dbs.db
      .select()
      .from(proveedores)
      .where(
        and(
          eq(proveedores.id, proveedorId),
          eq(proveedores.companyId, companyId),
          isNull(proveedores.deletedAt),
        ),
      )
      .limit(1);
    if (!row) {
      throw new NotFoundException({
        code: 'PROVEEDOR_NOT_FOUND',
        message: 'Subcontrata no encontrada',
      });
    }
    return row;
  }

  /** Obra de la empresa y accesible para el usuario (`getObrasAccesibles`). */
  async findProject(projectId: string) {
    const companyId = this.dbs.getCompanyId();
    const allowed = await this.dbs.getObrasAccesibles();
    if (allowed !== null && !allowed.includes(projectId)) {
      throw new NotFoundException({
        code: 'PROJECT_NOT_FOUND',
        message: 'Obra no encontrada',
      });
    }
    const [row] = await this.dbs.db
      .select()
      .from(projects)
      .where(
        and(
          eq(projects.id, projectId),
          eq(projects.companyId, companyId),
          isNull(projects.deletedAt),
        ),
      )
      .limit(1);
    if (!row) {
      throw new NotFoundException({
        code: 'PROJECT_NOT_FOUND',
        message: 'Obra no encontrada',
      });
    }
    return row;
  }

  private asignacionNoEncontrada() {
    return new NotFoundException({
      code: 'WORKER_ASSIGNMENT_NOT_FOUND',
      message: 'Asignación no encontrada',
    });
  }

  private caeNoEncontrada() {
    return new NotFoundException({
      code: 'CAE_AUTHORIZATION_NOT_FOUND',
      message: 'Habilitación CAE no encontrada',
    });
  }
}

/** Violación de índice único (SQLSTATE 23505), directa o envuelta por drizzle. */
function esUnicaViolada(e: unknown): boolean {
  const err = e as { code?: string; cause?: { code?: string } };
  return err?.code === '23505' || err?.cause?.code === '23505';
}
