import {
  ConflictException,
  Injectable,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import {
  and,
  asc,
  desc,
  eq,
  gte,
  inArray,
  isNull,
  lte,
  ne,
  sql,
} from 'drizzle-orm';
import {
  ParteMaquinaria,
  PartePersonal,
  type Tx,
  equipoAsignaciones,
  equipos,
  partesMaquinaria,
  partesPersonal,
  projectPhases,
  projects,
  trabajadores,
} from '@erp/db';
import {
  ParteMaquinariaCreateInput,
  ParteMaquinariaDto,
  ParteMaquinariaUpdateInput,
  PartePersonalCreateInput,
  PartePersonalDto,
  PartePersonalUpdateInput,
  parteMaquinariaCreateSchema,
  parteMaquinariaUpdateSchema,
  partePersonalCreateSchema,
  partePersonalUpdateSchema,
  CODIGOS_ERROR_LABORAL,
  ErrorFase22,
  resolverParteMaquinaria,
  type MaquinariaOwnership,
  type ParteMaquinariaResuelto,
  centesimasAHoras,
  centsToNumeric,
  costeParteCentimos,
  costeParteMaquinariaCentimos,
  horasACentesimas,
  toCents,
  validarHorasDia,
} from '@erp/shared';
import { AuditService, type EntradaAuditoria } from '../../audit/audit.service';
import { ContabilidadService } from '../../contabilidad/contabilidad.service';
import { DbService } from '../../db/db.service';
import {
  condicionVersion,
  falloActualizacion,
  incrementarVersion,
  verificarVersion,
} from '../../common/version';
import {
  LaboralService,
  type AlertaPrlCaePendiente,
} from '../laboral/laboral.service';

function personalToDto(
  row: PartePersonal,
  phaseCode: string | null,
  trabajadorNombre: string | null,
): PartePersonalDto {
  return {
    id: row.id,
    projectId: row.projectId,
    phaseId: row.phaseId,
    phaseCode,
    workerName: row.workerName,
    trabajadorId: row.trabajadorId,
    trabajadorNombre,
    categoryId: row.categoryId,
    workDate: row.workDate,
    ordinaryHours: Number(row.ordinaryHours),
    overtimeHours: Number(row.overtimeHours),
    ordinaryRate: Number(row.ordinaryRate),
    overtimeRate: Number(row.overtimeRate),
    totalCost: Number(row.totalCost),
    notes: row.notes,
    approvedBy: row.approvedBy,
    approvedAt: row.approvedAt?.toISOString() ?? null,
    estadoAprobacion: row.approvedAt ? 'aprobado' : 'pendiente',
    imputacionCoste: row.imputacionCoste as PartePersonalDto['imputacionCoste'],
    certSubcontrataId: row.certSubcontrataId,
    version: row.version,
    createdAt: row.createdAt.toISOString(),
  };
}

function parteAprobado(): ConflictException {
  return new ConflictException({
    code: CODIGOS_ERROR_LABORAL.PARTE_APROBADO,
    message:
      'El parte de personal ya está aprobado: su coste está imputado a la obra y no se modifica',
  });
}

function maquinariaToDto(
  row: ParteMaquinaria,
  phaseCode: string | null,
  equipoNombre: string | null,
): ParteMaquinariaDto {
  return {
    id: row.id,
    projectId: row.projectId,
    phaseId: row.phaseId,
    phaseCode,
    machineName: row.machineName,
    equipoId: row.equipoId,
    equipoNombre,
    ownership: row.ownership,
    workDate: row.workDate,
    hoursUsed: Number(row.hoursUsed),
    fuelLiters: row.fuelLiters === null ? null : Number(row.fuelLiters),
    hourlyRate: Number(row.hourlyRate),
    totalCost: Number(row.totalCost),
    notes: row.notes,
    approvedBy: row.approvedBy,
    approvedAt: row.approvedAt?.toISOString() ?? null,
    estadoAprobacion: row.approvedAt ? 'aprobado' : 'pendiente',
    version: row.version,
    createdAt: row.createdAt.toISOString(),
  };
}

function maquinariaAprobada(): ConflictException {
  return new ConflictException({
    code: CODIGOS_ERROR_LABORAL.MAQUINARIA_APROBADO,
    message:
      'El parte de maquinaria ya está aprobado: su coste está imputado a la obra y no se modifica',
  });
}

export interface PartesListFilter {
  projectId?: string;
  from?: string;
  to?: string;
}

@Injectable()
export class PartesDiariosService {
  constructor(
    private readonly dbs: DbService,
    private readonly audit: AuditService,
    private readonly contabilidad: ContabilidadService,
    private readonly laboral: LaboralService,
  ) {}

  /**
   * Validaciones de imputación de un parte de personal dentro de la tx:
   * período contable abierto en la fecha del parte (FISCAL_PERIOD_CLOSED),
   * control PRL/CAE de la obra y máximo de 24 h por trabajador y día entre
   * todas las obras (serializado con un advisory lock por trabajador y día).
   */
  private async validarImputacion(
    tx: Tx,
    companyId: string,
    p: {
      id?: string;
      projectId: string;
      trabajadorId: string | null;
      workDate: string;
      centesimas: bigint;
    },
  ): Promise<AlertaPrlCaePendiente | null> {
    await this.contabilidad.exigirPeriodoAbiertoEnTx(tx, companyId, p.workDate);
    const alerta = await this.laboral.exigirImputacionPermitida(
      tx,
      companyId,
      p.projectId,
      p.trabajadorId,
      p.workDate,
      'parte_personal',
      p.id ?? null,
    );
    if (!p.trabajadorId) return alerta;
    await tx.execute(
      sql`select pg_advisory_xact_lock(hashtext(${`parte-dia:${p.trabajadorId}:${p.workDate}`}))`,
    );
    const otros = await tx
      .select({
        ordinaryHours: partesPersonal.ordinaryHours,
        overtimeHours: partesPersonal.overtimeHours,
      })
      .from(partesPersonal)
      .where(
        and(
          eq(partesPersonal.companyId, companyId),
          eq(partesPersonal.trabajadorId, p.trabajadorId),
          eq(partesPersonal.workDate, p.workDate),
          isNull(partesPersonal.deletedAt),
          ...(p.id ? [ne(partesPersonal.id, p.id)] : []),
        ),
      );
    const r = validarHorasDia(
      otros.map(
        (o) =>
          horasACentesimas(o.ordinaryHours) + horasACentesimas(o.overtimeHours),
      ),
      p.centesimas,
    );
    if (!r.ok) {
      throw new UnprocessableEntityException({
        code: CODIGOS_ERROR_LABORAL.HORAS_DIA,
        message: `El trabajador sumaría ${centesimasAHoras(r.totalCentesimas)} h el ${p.workDate} entre todas las obras (máximo 24 h)`,
      });
    }
    return alerta;
  }

  /** Entradas de auditoría del parte más la de su alerta PRL/CAE (si la hay). */
  private async conAlerta(
    tx: Tx,
    entrada: EntradaAuditoria,
    alerta: AlertaPrlCaePendiente | null,
    entidadId: string,
  ): Promise<EntradaAuditoria[]> {
    if (!alerta) return [entrada];
    return [
      entrada,
      await this.laboral.insertarAlerta(tx, { ...alerta, entidadId }),
    ];
  }

  /* ────────────────────── personal ────────────────────── */

  async listPersonal(filter: PartesListFilter): Promise<PartePersonalDto[]> {
    const companyId = await this.dbs.getCompanyId();
    const allowed = await this.dbs.getObrasAccesibles();
    if (allowed !== null) {
      if (allowed.length === 0) return [];
      if (filter.projectId && !allowed.includes(filter.projectId)) return [];
    }

    const conditions = [
      eq(partesPersonal.companyId, companyId),
      isNull(partesPersonal.deletedAt),
    ];
    if (filter.projectId)
      conditions.push(eq(partesPersonal.projectId, filter.projectId));
    if (allowed !== null)
      conditions.push(inArray(partesPersonal.projectId, allowed));
    if (filter.from) conditions.push(gte(partesPersonal.workDate, filter.from));
    if (filter.to) conditions.push(lte(partesPersonal.workDate, filter.to));

    const rows = await this.dbs.db
      .select({
        parte: partesPersonal,
        phaseCode: projectPhases.code,
        trabajadorNombre: trabajadores.nombre,
      })
      .from(partesPersonal)
      .leftJoin(projectPhases, eq(partesPersonal.phaseId, projectPhases.id))
      .leftJoin(trabajadores, eq(partesPersonal.trabajadorId, trabajadores.id))
      .where(and(...conditions))
      .orderBy(desc(partesPersonal.workDate), asc(partesPersonal.workerName));

    return rows.map((r) =>
      personalToDto(r.parte, r.phaseCode, r.trabajadorNombre),
    );
  }

  async createPersonal(
    input: PartePersonalCreateInput,
  ): Promise<PartePersonalDto> {
    const companyId = await this.dbs.getCompanyId();
    const data = partePersonalCreateSchema.parse(input);
    await this.findProject(data.projectId);
    const phase = data.phaseId
      ? await this.findPhase(data.phaseId, data.projectId)
      : null;
    const trabajador = data.trabajadorId
      ? await this.findTrabajador(data.trabajadorId, companyId)
      : null;
    const totalCost = costeParteCentimos(data);

    const row = await this.dbs.db.transaction(async (tx) => {
      const alerta = await this.validarImputacion(tx, companyId, {
        projectId: data.projectId,
        trabajadorId: data.trabajadorId ?? null,
        workDate: data.workDate,
        centesimas:
          horasACentesimas(data.ordinaryHours) +
          horasACentesimas(data.overtimeHours),
      });
      const imputacionCoste = await this.laboral.imputacionCosteParte(
        tx,
        companyId,
        data.projectId,
        data.trabajadorId ?? null,
      );
      const [row] = await tx
        .insert(partesPersonal)
        .values({
          companyId,
          projectId: data.projectId,
          phaseId: data.phaseId ?? null,
          workerName: data.workerName,
          trabajadorId: data.trabajadorId ?? null,
          categoryId: data.categoryId ?? null,
          workDate: data.workDate,
          ordinaryHours: data.ordinaryHours.toFixed(2),
          overtimeHours: data.overtimeHours.toFixed(2),
          ordinaryRate: data.ordinaryRate.toFixed(2),
          overtimeRate: data.overtimeRate.toFixed(2),
          totalCost: centsToNumeric(totalCost),
          notes: data.notes ?? null,
          imputacionCoste,
        })
        .returning();
      await this.audit.registrar(
        tx,
        await this.conAlerta(
          tx,
          {
            entityType: 'parte_personal',
            entityId: row.id,
            action: 'create',
            newData: row,
          },
          alerta,
          row.id,
        ),
      );
      return row;
    });
    return personalToDto(row, phase?.code ?? null, trabajador?.nombre ?? null);
  }

  /**
   * Edita un parte pendiente (If-Match). Un parte aprobado ya es coste
   * imputado a la obra: 409 PARTE_PERSONAL_APROBADO. Se valida el período de
   * la fecha anterior y de la nueva, el control PRL/CAE y las 24 h/día.
   */
  async updatePersonal(
    id: string,
    input: PartePersonalUpdateInput,
    versionEsperada?: number,
  ): Promise<PartePersonalDto> {
    const existing = await this.findPersonal(id);
    verificarVersion(existing.version, versionEsperada);
    if (existing.approvedAt) throw parteAprobado();
    const companyId = await this.dbs.getCompanyId();
    const data = partePersonalUpdateSchema.parse(input);
    const phaseId =
      data.phaseId !== undefined ? data.phaseId : existing.phaseId;
    if (data.phaseId) await this.findPhase(data.phaseId, existing.projectId);
    if (data.trabajadorId)
      await this.findTrabajador(data.trabajadorId, companyId);

    const merged = {
      ordinaryHours: data.ordinaryHours ?? existing.ordinaryHours,
      overtimeHours: data.overtimeHours ?? existing.overtimeHours,
      ordinaryRate: data.ordinaryRate ?? existing.ordinaryRate,
      overtimeRate: data.overtimeRate ?? existing.overtimeRate,
    };
    const totalCost = costeParteCentimos(merged);
    const trabajadorId =
      data.trabajadorId !== undefined
        ? (data.trabajadorId ?? null)
        : existing.trabajadorId;
    const workDate = data.workDate ?? existing.workDate;

    const row = await this.dbs.db.transaction(async (tx) => {
      if (workDate !== existing.workDate) {
        await this.contabilidad.exigirPeriodoAbiertoEnTx(
          tx,
          companyId,
          existing.workDate,
        );
      }
      const alerta = await this.validarImputacion(tx, companyId, {
        id,
        projectId: existing.projectId,
        trabajadorId,
        workDate,
        centesimas:
          horasACentesimas(merged.ordinaryHours) +
          horasACentesimas(merged.overtimeHours),
      });
      const imputacionCoste = await this.laboral.imputacionCosteParte(
        tx,
        companyId,
        existing.projectId,
        trabajadorId,
      );
      const [row] = await tx
        .update(partesPersonal)
        .set({
          imputacionCoste,
          ...(data.phaseId !== undefined && { phaseId: data.phaseId ?? null }),
          ...(data.workerName !== undefined && {
            workerName: data.workerName,
          }),
          trabajadorId,
          ...(data.categoryId !== undefined && {
            categoryId: data.categoryId ?? null,
          }),
          workDate,
          ordinaryHours: centsToNumeric(horasACentesimas(merged.ordinaryHours)),
          overtimeHours: centsToNumeric(horasACentesimas(merged.overtimeHours)),
          ordinaryRate: centsToNumeric(toCents(merged.ordinaryRate)),
          overtimeRate: centsToNumeric(toCents(merged.overtimeRate)),
          totalCost: centsToNumeric(totalCost),
          ...(data.notes !== undefined && { notes: data.notes ?? null }),
          version: incrementarVersion(partesPersonal),
          updatedAt: new Date(),
        })
        .where(
          and(
            eq(partesPersonal.id, id),
            isNull(partesPersonal.deletedAt),
            isNull(partesPersonal.approvedAt),
            condicionVersion(partesPersonal, versionEsperada),
          ),
        )
        .returning();
      if (!row) {
        return falloActualizacion(
          tx,
          partesPersonal,
          id,
          versionEsperada,
          parteAprobado,
        );
      }
      await this.audit.registrar(
        tx,
        await this.conAlerta(
          tx,
          {
            entityType: 'parte_personal',
            entityId: id,
            action: 'update',
            oldData: existing,
            newData: row,
          },
          alerta,
          id,
        ),
      );
      return row;
    });

    const phase = phaseId ? await this.findPhase(phaseId, row.projectId) : null;
    const trabajador = row.trabajadorId
      ? await this.findTrabajador(row.trabajadorId, companyId)
      : null;
    return personalToDto(row, phase?.code ?? null, trabajador?.nombre ?? null);
  }

  /** Baja lógica de un parte pendiente (If-Match, período abierto, auditada). */
  async removePersonal(id: string, versionEsperada?: number): Promise<void> {
    const existing = await this.findPersonal(id);
    verificarVersion(existing.version, versionEsperada);
    if (existing.approvedAt) throw parteAprobado();
    const companyId = await this.dbs.getCompanyId();
    await this.dbs.db.transaction(async (tx) => {
      await this.contabilidad.exigirPeriodoAbiertoEnTx(
        tx,
        companyId,
        existing.workDate,
      );
      const [row] = await tx
        .update(partesPersonal)
        .set({
          deletedAt: new Date(),
          updatedAt: new Date(),
          version: incrementarVersion(partesPersonal),
        })
        .where(
          and(
            eq(partesPersonal.id, id),
            isNull(partesPersonal.deletedAt),
            isNull(partesPersonal.approvedAt),
            condicionVersion(partesPersonal, versionEsperada),
          ),
        )
        .returning();
      if (!row) {
        return falloActualizacion(
          tx,
          partesPersonal,
          id,
          versionEsperada,
          parteAprobado,
        );
      }
      await this.audit.registrar(tx, {
        entityType: 'parte_personal',
        entityId: id,
        action: 'delete',
        oldData: existing,
      });
    });
  }

  /**
   * Aprueba el parte una sola vez (409 PARTE_PERSONAL_YA_APROBADO si se
   * repite: el coste no se duplica). Revalida período y PRL/CAE en la fecha
   * del parte: la documentación pudo caducar o rechazarse desde el alta.
   */
  async approvePersonal(
    id: string,
    userId: string,
    versionEsperada?: number,
  ): Promise<PartePersonalDto> {
    const existing = await this.findPersonal(id);
    verificarVersion(existing.version, versionEsperada);
    const yaAprobado = () =>
      new ConflictException({
        code: CODIGOS_ERROR_LABORAL.PARTE_YA_APROBADO,
        message: 'El parte de personal ya estaba aprobado',
      });
    if (existing.approvedAt) throw yaAprobado();
    const companyId = await this.dbs.getCompanyId();
    const row = await this.dbs.db.transaction(async (tx) => {
      await this.contabilidad.exigirPeriodoAbiertoEnTx(
        tx,
        companyId,
        existing.workDate,
      );
      const alerta = await this.laboral.exigirImputacionPermitida(
        tx,
        companyId,
        existing.projectId,
        existing.trabajadorId,
        existing.workDate,
        'aprobacion_parte',
        id,
      );
      // Fase 27: se reclasifica al aprobar (el contrato pudo nacer después del alta).
      const imputacionCoste = await this.laboral.imputacionCosteParte(
        tx,
        companyId,
        existing.projectId,
        existing.trabajadorId,
      );
      const [row] = await tx
        .update(partesPersonal)
        .set({
          imputacionCoste,
          approvedBy: userId,
          approvedAt: new Date(),
          version: incrementarVersion(partesPersonal),
          updatedAt: new Date(),
        })
        .where(
          and(
            eq(partesPersonal.id, id),
            isNull(partesPersonal.deletedAt),
            isNull(partesPersonal.approvedAt),
            condicionVersion(partesPersonal, versionEsperada),
          ),
        )
        .returning();
      if (!row) {
        return falloActualizacion(
          tx,
          partesPersonal,
          id,
          versionEsperada,
          yaAprobado,
        );
      }
      await this.audit.registrar(
        tx,
        await this.conAlerta(
          tx,
          {
            entityType: 'parte_personal',
            entityId: id,
            action: 'update',
            oldData: {
              approvedBy: null,
              approvedAt: null,
              imputacionCoste: existing.imputacionCoste,
              version: existing.version,
            },
            newData: {
              approvedBy: row.approvedBy,
              approvedAt: row.approvedAt,
              imputacionCoste: row.imputacionCoste,
              version: row.version,
              totalCost: row.totalCost,
            },
            meta: { operacion: 'aprobar' },
          },
          alerta,
          id,
        ),
      );
      return row;
    });
    const phase = existing.phaseId
      ? await this.findPhase(existing.phaseId, existing.projectId)
      : null;
    const trabajador = existing.trabajadorId
      ? await this.findTrabajador(
          existing.trabajadorId,
          await this.dbs.getCompanyId(),
        )
      : null;
    return personalToDto(row, phase?.code ?? null, trabajador?.nombre ?? null);
  }

  /* ────────────────────── maquinaria ────────────────────── */

  async listMaquinaria(
    filter: PartesListFilter,
  ): Promise<ParteMaquinariaDto[]> {
    const companyId = await this.dbs.getCompanyId();
    const allowed = await this.dbs.getObrasAccesibles();
    if (allowed !== null) {
      if (allowed.length === 0) return [];
      if (filter.projectId && !allowed.includes(filter.projectId)) return [];
    }

    const conditions = [
      eq(partesMaquinaria.companyId, companyId),
      isNull(partesMaquinaria.deletedAt),
    ];
    if (filter.projectId)
      conditions.push(eq(partesMaquinaria.projectId, filter.projectId));
    if (allowed !== null)
      conditions.push(inArray(partesMaquinaria.projectId, allowed));
    if (filter.from)
      conditions.push(gte(partesMaquinaria.workDate, filter.from));
    if (filter.to) conditions.push(lte(partesMaquinaria.workDate, filter.to));

    const rows = await this.dbs.db
      .select({
        parte: partesMaquinaria,
        phaseCode: projectPhases.code,
        equipoNombre: equipos.nombre,
      })
      .from(partesMaquinaria)
      .leftJoin(projectPhases, eq(partesMaquinaria.phaseId, projectPhases.id))
      .leftJoin(equipos, eq(partesMaquinaria.equipoId, equipos.id))
      .where(and(...conditions))
      .orderBy(
        desc(partesMaquinaria.workDate),
        asc(partesMaquinaria.machineName),
      );

    return rows.map((r) =>
      maquinariaToDto(r.parte, r.phaseCode, r.equipoNombre),
    );
  }

  async createMaquinaria(
    input: ParteMaquinariaCreateInput,
  ): Promise<ParteMaquinariaDto> {
    const companyId = await this.dbs.getCompanyId();
    const data = parteMaquinariaCreateSchema.parse(input);
    await this.findProject(data.projectId);
    const phase = data.phaseId
      ? await this.findPhase(data.phaseId, data.projectId)
      : null;
    const equipo = data.equipoId
      ? await this.findEquipo(data.equipoId, companyId)
      : null;
    // Fase 22: propiedad y tarifa coherentes con la ficha del equipo.
    const resuelto = await this.resolverMaquinaria(companyId, {
      projectId: data.projectId,
      workDate: data.workDate,
      equipoId: data.equipoId ?? null,
      ownership: data.ownership,
      hourlyRate: data.hourlyRate,
    });
    const totalCost = costeParteMaquinariaCentimos({
      hoursUsed: data.hoursUsed,
      hourlyRate: resuelto.hourlyRate,
    });

    const row = await this.dbs.db.transaction(async (tx) => {
      await this.contabilidad.exigirPeriodoAbiertoEnTx(
        tx,
        companyId,
        data.workDate,
      );
      const [row] = await tx
        .insert(partesMaquinaria)
        .values({
          companyId,
          projectId: data.projectId,
          phaseId: data.phaseId ?? null,
          machineName: data.machineName,
          equipoId: data.equipoId ?? null,
          ownership: resuelto.ownership,
          workDate: data.workDate,
          hoursUsed: data.hoursUsed.toFixed(2),
          fuelLiters: data.fuelLiters?.toFixed(2) ?? null,
          hourlyRate: resuelto.hourlyRate,
          totalCost: centsToNumeric(totalCost),
          notes: data.notes ?? null,
        })
        .returning();
      await this.audit.registrar(tx, {
        entityType: 'parte_maquinaria',
        entityId: row.id,
        action: 'create',
        newData: row,
        meta: { origenTarifa: resuelto.origenTarifa },
      });
      return row;
    });
    return maquinariaToDto(row, phase?.code ?? null, equipo?.nombre ?? null);
  }

  /**
   * Mismo contrato que los partes de personal (auditoría de las 20 fases):
   * If-Match, período abierto en la fecha anterior y la nueva, parte aprobado
   * inmutable y auditoría antes/después.
   */
  async updateMaquinaria(
    id: string,
    input: ParteMaquinariaUpdateInput,
    versionEsperada?: number,
  ): Promise<ParteMaquinariaDto> {
    const existing = await this.findMaquinaria(id);
    verificarVersion(existing.version, versionEsperada);
    if (existing.approvedAt) throw maquinariaAprobada();
    const companyId = await this.dbs.getCompanyId();
    const data = parteMaquinariaUpdateSchema.parse(input);
    const phaseId =
      data.phaseId !== undefined ? data.phaseId : existing.phaseId;
    if (data.phaseId) await this.findPhase(data.phaseId, existing.projectId);
    const workDate = data.workDate ?? existing.workDate;
    const equipoId =
      data.equipoId !== undefined ? (data.equipoId ?? null) : existing.equipoId;
    // Fase 22: se revalida contra la ficha del equipo solo si cambia algo que
    // la afecta (equipo, propiedad, fecha o tarifa a recalcular); editar las
    // horas de un parte histórico no lo bloquea.
    const revalidar =
      data.equipoId !== undefined ||
      data.ownership !== undefined ||
      data.workDate !== undefined ||
      data.hourlyRate === null;
    const resuelto = revalidar
      ? await this.resolverMaquinaria(companyId, {
          projectId: existing.projectId,
          workDate,
          equipoId,
          ownership:
            data.ownership ?? (equipoId ? undefined : existing.ownership),
          hourlyRate:
            data.hourlyRate === null
              ? null
              : (data.hourlyRate ?? existing.hourlyRate),
        })
      : null;

    const merged = {
      hoursUsed: data.hoursUsed ?? existing.hoursUsed,
      hourlyRate:
        resuelto?.hourlyRate ?? data.hourlyRate ?? existing.hourlyRate,
    };
    const totalCost = costeParteMaquinariaCentimos(merged);

    const row = await this.dbs.db.transaction(async (tx) => {
      await this.contabilidad.exigirPeriodoAbiertoEnTx(
        tx,
        companyId,
        existing.workDate,
      );
      if (workDate !== existing.workDate) {
        await this.contabilidad.exigirPeriodoAbiertoEnTx(
          tx,
          companyId,
          workDate,
        );
      }
      const [row] = await tx
        .update(partesMaquinaria)
        .set({
          ...(data.phaseId !== undefined && { phaseId: data.phaseId ?? null }),
          ...(data.machineName !== undefined && {
            machineName: data.machineName,
          }),
          ...(data.equipoId !== undefined && {
            equipoId: data.equipoId ?? null,
          }),
          ...(resuelto && { ownership: resuelto.ownership }),
          workDate,
          hoursUsed: centsToNumeric(horasACentesimas(merged.hoursUsed)),
          ...(data.fuelLiters !== undefined && {
            fuelLiters: data.fuelLiters?.toFixed(2) ?? null,
          }),
          hourlyRate: centsToNumeric(toCents(merged.hourlyRate)),
          totalCost: centsToNumeric(totalCost),
          ...(data.notes !== undefined && { notes: data.notes ?? null }),
          version: incrementarVersion(partesMaquinaria),
          updatedAt: new Date(),
        })
        .where(
          and(
            eq(partesMaquinaria.id, id),
            isNull(partesMaquinaria.deletedAt),
            isNull(partesMaquinaria.approvedAt),
            condicionVersion(partesMaquinaria, versionEsperada),
          ),
        )
        .returning();
      if (!row) {
        return falloActualizacion(
          tx,
          partesMaquinaria,
          id,
          versionEsperada,
          maquinariaAprobada,
        );
      }
      await this.audit.registrar(tx, {
        entityType: 'parte_maquinaria',
        entityId: id,
        action: 'update',
        oldData: existing,
        newData: row,
      });
      return row;
    });

    const phase = phaseId ? await this.findPhase(phaseId, row.projectId) : null;
    const equipo = row.equipoId
      ? await this.findEquipo(row.equipoId, companyId)
      : null;
    return maquinariaToDto(row, phase?.code ?? null, equipo?.nombre ?? null);
  }

  /** Baja lógica de un parte pendiente (If-Match, período abierto, auditada). */
  async removeMaquinaria(id: string, versionEsperada?: number): Promise<void> {
    const existing = await this.findMaquinaria(id);
    verificarVersion(existing.version, versionEsperada);
    if (existing.approvedAt) throw maquinariaAprobada();
    const companyId = await this.dbs.getCompanyId();
    await this.dbs.db.transaction(async (tx) => {
      await this.contabilidad.exigirPeriodoAbiertoEnTx(
        tx,
        companyId,
        existing.workDate,
      );
      const [row] = await tx
        .update(partesMaquinaria)
        .set({
          deletedAt: new Date(),
          updatedAt: new Date(),
          version: incrementarVersion(partesMaquinaria),
        })
        .where(
          and(
            eq(partesMaquinaria.id, id),
            isNull(partesMaquinaria.deletedAt),
            isNull(partesMaquinaria.approvedAt),
            condicionVersion(partesMaquinaria, versionEsperada),
          ),
        )
        .returning();
      if (!row) {
        return falloActualizacion(
          tx,
          partesMaquinaria,
          id,
          versionEsperada,
          maquinariaAprobada,
        );
      }
      await this.audit.registrar(tx, {
        entityType: 'parte_maquinaria',
        entityId: id,
        action: 'delete',
        oldData: existing,
      });
    });
  }

  /** Aprobación única (el coste no se duplica) con período abierto y auditoría. */
  async approveMaquinaria(
    id: string,
    userId: string,
    versionEsperada?: number,
  ): Promise<ParteMaquinariaDto> {
    const existing = await this.findMaquinaria(id);
    verificarVersion(existing.version, versionEsperada);
    const yaAprobado = () =>
      new ConflictException({
        code: CODIGOS_ERROR_LABORAL.MAQUINARIA_YA_APROBADO,
        message: 'El parte de maquinaria ya estaba aprobado',
      });
    if (existing.approvedAt) throw yaAprobado();
    const companyId = await this.dbs.getCompanyId();
    // Fase 22: como el PRL/CAE del personal, el equipo se revalida al
    // aprobar (pudo darse de baja o asignarse a otra obra desde el alta).
    if (existing.equipoId) {
      await this.resolverMaquinaria(companyId, {
        projectId: existing.projectId,
        workDate: existing.workDate,
        equipoId: existing.equipoId,
        hourlyRate: existing.hourlyRate,
      });
    }
    const row = await this.dbs.db.transaction(async (tx) => {
      await this.contabilidad.exigirPeriodoAbiertoEnTx(
        tx,
        companyId,
        existing.workDate,
      );
      const [row] = await tx
        .update(partesMaquinaria)
        .set({
          approvedBy: userId,
          approvedAt: new Date(),
          version: incrementarVersion(partesMaquinaria),
          updatedAt: new Date(),
        })
        .where(
          and(
            eq(partesMaquinaria.id, id),
            isNull(partesMaquinaria.deletedAt),
            isNull(partesMaquinaria.approvedAt),
            condicionVersion(partesMaquinaria, versionEsperada),
          ),
        )
        .returning();
      if (!row) {
        return falloActualizacion(
          tx,
          partesMaquinaria,
          id,
          versionEsperada,
          yaAprobado,
        );
      }
      await this.audit.registrar(tx, {
        entityType: 'parte_maquinaria',
        entityId: id,
        action: 'update',
        oldData: {
          approvedBy: null,
          approvedAt: null,
          version: existing.version,
        },
        newData: {
          approvedBy: row.approvedBy,
          approvedAt: row.approvedAt,
          version: row.version,
          totalCost: row.totalCost,
        },
        meta: { operacion: 'aprobar' },
      });
      return row;
    });
    const phase = existing.phaseId
      ? await this.findPhase(existing.phaseId, existing.projectId)
      : null;
    const equipo = existing.equipoId
      ? await this.findEquipo(existing.equipoId, await this.dbs.getCompanyId())
      : null;
    return maquinariaToDto(row, phase?.code ?? null, equipo?.nombre ?? null);
  }

  /* ────────────────────── privados ────────────────────── */

  private async findPersonal(id: string): Promise<PartePersonal> {
    const companyId = await this.dbs.getCompanyId();
    const allowed = await this.dbs.getObrasAccesibles();
    const [row] = await this.dbs.db
      .select()
      .from(partesPersonal)
      .where(
        and(
          eq(partesPersonal.id, id),
          eq(partesPersonal.companyId, companyId),
          isNull(partesPersonal.deletedAt),
        ),
      )
      .limit(1);
    if (!row || (allowed !== null && !allowed.includes(row.projectId))) {
      throw new NotFoundException({
        code: 'PERSONNEL_REPORT_NOT_FOUND',
        message: 'Parte de personal no encontrado',
      });
    }
    return row;
  }

  private async findMaquinaria(id: string): Promise<ParteMaquinaria> {
    const companyId = await this.dbs.getCompanyId();
    const allowed = await this.dbs.getObrasAccesibles();
    const [row] = await this.dbs.db
      .select()
      .from(partesMaquinaria)
      .where(
        and(
          eq(partesMaquinaria.id, id),
          eq(partesMaquinaria.companyId, companyId),
          isNull(partesMaquinaria.deletedAt),
        ),
      )
      .limit(1);
    if (!row || (allowed !== null && !allowed.includes(row.projectId))) {
      throw new NotFoundException({
        code: 'MACHINERY_REPORT_NOT_FOUND',
        message: 'Parte de maquinaria no encontrado',
      });
    }
    return row;
  }

  /**
   * Fase 22: propiedad y tarifa del parte contra la ficha del equipo (baja,
   * propiedad, asignación a otra obra ese día y tarifa interna TCO). Errores
   * de la regla pura → 422 / 409 con su código.
   */
  private async resolverMaquinaria(
    companyId: string,
    p: {
      projectId: string;
      workDate: string;
      equipoId: string | null;
      ownership?: MaquinariaOwnership | null;
      hourlyRate?: number | string | null;
    },
  ): Promise<ParteMaquinariaResuelto> {
    const equipo = p.equipoId
      ? await this.findEquipo(p.equipoId, companyId)
      : null;
    const asignaciones = equipo
      ? await this.dbs.db
          .select({
            projectId: equipoAsignaciones.projectId,
            desde: equipoAsignaciones.desde,
            hasta: equipoAsignaciones.hasta,
          })
          .from(equipoAsignaciones)
          .where(
            and(
              eq(equipoAsignaciones.companyId, companyId),
              eq(equipoAsignaciones.equipoId, equipo.id),
              lte(equipoAsignaciones.desde, p.workDate),
            ),
          )
      : [];
    try {
      return resolverParteMaquinaria({
        projectId: p.projectId,
        workDate: p.workDate,
        hourlyRate: p.hourlyRate,
        ownership: p.ownership,
        equipo: equipo
          ? {
              ownership: equipo.ownership,
              estado: equipo.estado,
              fechaBaja: equipo.fechaBaja,
              tarifaInternaHora: equipo.tarifaInternaHora,
              tarifaInternaDesde: equipo.tarifaInternaDesde,
            }
          : null,
        asignaciones,
      });
    } catch (e) {
      if (e instanceof ErrorFase22) {
        const cuerpo = { code: e.codigo, message: e.message };
        throw e.estado === 409
          ? new ConflictException(cuerpo)
          : new UnprocessableEntityException(cuerpo);
      }
      throw e;
    }
  }

  private async findEquipo(equipoId: string, companyId: string) {
    const [row] = await this.dbs.db
      .select()
      .from(equipos)
      .where(
        and(
          eq(equipos.id, equipoId),
          eq(equipos.companyId, companyId),
          isNull(equipos.deletedAt),
        ),
      )
      .limit(1);
    if (!row)
      throw new NotFoundException({
        code: 'EQUIPMENT_NOT_FOUND',
        message: 'Equipo no encontrado',
      });
    return row;
  }

  private async findTrabajador(trabajadorId: string, companyId: string) {
    const [row] = await this.dbs.db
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
    if (!row)
      throw new NotFoundException({
        code: 'WORKER_NOT_FOUND',
        message: 'Trabajador no encontrado',
      });
    return row;
  }

  private async findPhase(phaseId: string, projectId: string) {
    const [row] = await this.dbs.db
      .select()
      .from(projectPhases)
      .where(
        and(
          eq(projectPhases.id, phaseId),
          eq(projectPhases.projectId, projectId),
          isNull(projectPhases.deletedAt),
        ),
      )
      .limit(1);
    if (!row)
      throw new NotFoundException({
        code: 'BUDGET_ITEM_NOT_FOUND',
        message: 'Partida no encontrada en esta obra',
      });
    return row;
  }

  private async findProject(projectId: string) {
    const companyId = await this.dbs.getCompanyId();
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
    if (!row)
      throw new NotFoundException({
        code: 'PROJECT_NOT_FOUND',
        message: 'Obra no encontrada',
      });
    return row;
  }
}
