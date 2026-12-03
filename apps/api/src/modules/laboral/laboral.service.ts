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
  inArray,
  isNull,
  isNotNull,
  lte,
  or,
  gte,
  sql,
} from 'drizzle-orm';
import {
  type CaeHabilitacion,
  type DbOrTx,
  type ObraAsignacionTrabajador,
  type PrlCaeAlerta,
  type PrlCaeConfiguracion,
  type Trabajador,
  type TrabajadorRequisitoPrl,
  caeHabilitaciones,
  contratosSubcontrata,
  documentosPRL,
  obraAsignacionesTrabajador,
  partesPersonal,
  prlCaeAlertas,
  prlCaeConfiguracion,
  projectPhases,
  projects,
  proveedores,
  trabajadorRequisitosPrl,
  trabajadores,
} from '@erp/db';
import {
  CODIGOS_ERROR_FASE27,
  CONFIG_PRL_CAE_DEFECTO,
  type AccionControlPrlCae,
  type AlertaPrlCaeDto,
  type AlertasPrlCaeQuery,
  type AlertaPrlCaeRevisarInput,
  type ConfigPrlCaeUpdateInput,
  type ConfiguracionPrlCae,
  type ConfiguracionPrlCaeDto,
  type DocumentoPRLType,
  type ImputacionCosteParte,
  type ImputacionLaboralObraDto,
  type ImputacionLaboralQuery,
  type IncidenciaPrlCae,
  type ModoControlPrlCae,
  type ModoEfectivoPrlCae,
  type ParteImputable,
  type ResultadoAlertaPrlCae,
  agregarImputacionLaboral,
  alertaPrlCaeRevisarSchema,
  alertasPrlCaeQuerySchema,
  clasificarImputacionParte,
  configPrlCaeUpdateSchema,
  decidirControlPrlCae,
  documentosCaeObligatorios,
  imputacionLaboralQuerySchema,
  modoDeAccion,
  resolverModoControl,
  seleccionarPartesCertificables,
  totalesDto,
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
import { AuditService, type EntradaAuditoria } from '../../audit/audit.service';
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

/** No conformidad con el `errorCode` RFC 7807 con que se bloquearía. */
interface FalloControl {
  codigo: string;
  mensaje: string;
  control: ResultadoControlPrlCae;
}

/** Alerta PRL/CAE a registrar (Fase 27). */
export interface AlertaPrlCaePendiente {
  companyId: string;
  projectId: string;
  accion: AccionControlPrlCae;
  entidadId: string | null;
  trabajadorId: string | null;
  proveedorId: string | null;
  fecha: string;
  modo: 'aviso' | 'bloqueo';
  resultado: ResultadoAlertaPrlCae;
  incidencias: IncidenciaPrlCae[];
}

export interface OpcionesEvaluacion {
  diasAviso?: number;
  obligatorios?: readonly DocumentoPRLType[];
}

function opcionesEvaluacion(c: ConfiguracionPrlCae): OpcionesEvaluacion {
  return {
    diasAviso: c.diasAviso,
    obligatorios: documentosCaeObligatorios(c.exigirTc),
  };
}

function configDto(
  c: ConfiguracionPrlCae,
  row: PrlCaeConfiguracion | null,
): ConfiguracionPrlCaeDto {
  return {
    ...c,
    version: row?.version ?? 0,
    updatedAt: row?.updatedAt.toISOString() ?? null,
  };
}

function alertaToDto(
  a: PrlCaeAlerta,
  extra: {
    projectCodigo: string | null;
    trabajadorNombre: string | null;
    proveedorNombre: string | null;
  },
): AlertaPrlCaeDto {
  return {
    id: a.id,
    projectId: a.projectId,
    projectCodigo: extra.projectCodigo,
    accion: a.accion as AlertaPrlCaeDto['accion'],
    entidadId: a.entidadId,
    trabajadorId: a.trabajadorId,
    trabajadorNombre: extra.trabajadorNombre,
    proveedorId: a.proveedorId,
    proveedorNombre: extra.proveedorNombre,
    fecha: a.fecha,
    modo: a.modo as AlertaPrlCaeDto['modo'],
    resultado: a.resultado as AlertaPrlCaeDto['resultado'],
    estado: a.estado as AlertaPrlCaeDto['estado'],
    incidencias: a.incidencias as IncidenciaPrlCae[],
    nota: a.nota,
    createdAt: a.createdAt.toISOString(),
    revisadaAt: a.revisadaAt?.toISOString() ?? null,
    version: a.version,
  };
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
    opciones: OpcionesEvaluacion = {},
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
      opciones.diasAviso,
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
      opciones,
    );
    return { prl, cae: cae.control };
  }

  async evaluarSubcontrata(
    db: DbOrTx,
    companyId: string,
    proveedorId: string,
    projectId: string,
    fecha: string,
    opciones: OpcionesEvaluacion = {},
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
      diasAviso: opciones.diasAviso,
      obligatorios: opciones.obligatorios,
    });
    return { habilitacionId: hab?.id ?? null, control };
  }

  /**
   * Control PRL/CAE de una imputación de horas (alta, edición o aprobación
   * de un parte). Fase 27: el modo sale de la configuración de la empresa
   * (`modo_partes`) resuelto contra el interruptor de la obra:
   *  - `ninguno`: no hace nada (Fase 20 con la obra sin control).
   *  - `bloqueo`: ficha, asignación vigente, PRL y CAE conformes en `fecha`;
   *    si no, deja la alerta del intento y responde 422 con `errorCode`.
   *  - `aviso`: nunca bloquea; devuelve la alerta pendiente para que el
   *    llamante la registre en su transacción con el id del parte.
   */
  async exigirImputacionPermitida(
    db: DbOrTx,
    companyId: string,
    projectId: string,
    trabajadorId: string | null,
    fecha: string,
    accion: AccionControlPrlCae = 'parte_personal',
    entidadId: string | null = null,
  ): Promise<AlertaPrlCaePendiente | null> {
    const [obra] = await db
      .select({ control: projects.controlPrlCae })
      .from(projects)
      .where(and(eq(projects.id, projectId), eq(projects.companyId, companyId)))
      .limit(1);
    const { config } = await this.configuracion(db, companyId);
    const modo = resolverModoControl(
      modoDeAccion(config, accion),
      obra?.control ?? false,
    );
    if (modo === 'ninguno') return null;
    const fallos = await this.fallosTrabajador(
      db,
      companyId,
      projectId,
      trabajadorId,
      fecha,
      config,
      true,
    );
    return this.aplicarDecision(modo, fallos.fallos, {
      companyId,
      projectId,
      accion,
      entidadId,
      trabajadorId: fallos.trabajador?.id ?? null,
      proveedorId: fallos.trabajador?.proveedorId ?? null,
      fecha,
    });
  }

  /**
   * No conformidades de un trabajador en una obra y fecha, en orden de
   * prioridad (ficha → asignación → PRL → CAE). Cada una con su `errorCode`.
   */
  private async fallosTrabajador(
    db: DbOrTx,
    companyId: string,
    projectId: string,
    trabajadorId: string | null,
    fecha: string,
    config: ConfiguracionPrlCae,
    exigirAsignacion: boolean,
  ): Promise<{
    trabajador: Trabajador | null;
    fallos: FalloControl[];
    control: ResultadoControlPrlCae;
  }> {
    if (!trabajadorId) {
      const control: ResultadoControlPrlCae = {
        estado: 'no_conforme',
        bloqueos: [
          {
            codigo: CODIGOS_ERROR_LABORAL.TRABAJADOR_REQUERIDO,
            mensaje: 'El parte debe enlazar la ficha del trabajador',
          },
        ],
        avisos: [],
      };
      return {
        trabajador: null,
        control,
        fallos: [
          {
            codigo: CODIGOS_ERROR_LABORAL.TRABAJADOR_REQUERIDO,
            mensaje:
              'La obra tiene el control PRL/CAE activo: el parte debe enlazar la ficha del trabajador',
            control,
          },
        ],
      };
    }
    const trabajador = await this.findTrabajador(db, companyId, trabajadorId);
    const fallos: FalloControl[] = [];
    if (exigirAsignacion) {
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
        const mensaje = `${trabajador.nombre} no está asignado a la obra en la fecha ${fecha}`;
        fallos.push({
          codigo: CODIGOS_ERROR_LABORAL.NO_ASIGNADO,
          mensaje,
          control: {
            estado: 'no_conforme',
            bloqueos: [{ codigo: CODIGOS_ERROR_LABORAL.NO_ASIGNADO, mensaje }],
            avisos: [],
          },
        });
      }
    }
    const { prl, cae } = await this.evaluarTrabajador(
      db,
      companyId,
      trabajador,
      projectId,
      fecha,
      opcionesEvaluacion(config),
    );
    if (prl.estado === 'no_conforme') {
      fallos.push({
        codigo: CODIGOS_ERROR_LABORAL.PRL_NO_CONFORME,
        mensaje: `Documentación PRL de ${trabajador.nombre} no conforme en ${fecha}`,
        control: prl,
      });
    }
    if (cae && cae.estado === 'no_conforme') {
      fallos.push({
        codigo: CODIGOS_ERROR_LABORAL.CAE_NO_CONFORME,
        mensaje: `Habilitación CAE de la subcontrata de ${trabajador.nombre} no conforme en ${fecha}`,
        control: cae,
      });
    }
    return {
      trabajador,
      fallos,
      control: combinarControlPrlCae(
        prl,
        cae,
        ...fallos
          .filter((f) => f.codigo === CODIGOS_ERROR_LABORAL.NO_ASIGNADO)
          .map((f) => f.control),
      ),
    };
  }

  /**
   * Aplica la decisión: en `bloqueo` registra la alerta del intento en su
   * propia transacción (sobrevive al rollback de la operación) y lanza el
   * 422 del primer fallo; en `aviso` devuelve la alerta pendiente.
   */
  private async aplicarDecision(
    modo: ModoEfectivoPrlCae,
    fallos: FalloControl[],
    base: Omit<
      AlertaPrlCaePendiente,
      'modo' | 'resultado' | 'incidencias' | 'companyId'
    > & { companyId: string },
  ): Promise<AlertaPrlCaePendiente | null> {
    if (fallos.length === 0 || modo === 'ninguno') return null;
    const control = combinarControlPrlCae(...fallos.map((f) => f.control));
    const decision = decidirControlPrlCae(modo, control);
    if (!decision.alerta) return null;
    const alerta: AlertaPrlCaePendiente = {
      ...base,
      modo: modo === 'bloqueo' ? 'bloqueo' : 'aviso',
      resultado: decision.alerta,
      incidencias: control.bloqueos,
    };
    if (decision.permitido) return alerta;
    await this.registrarAlertaAislada(alerta);
    const primero = fallos[0]!;
    throw errorControl(primero.codigo, primero.mensaje, primero.control);
  }

  /** Alerta de un intento bloqueado: transacción propia con su auditoría. */
  private async registrarAlertaAislada(
    alerta: AlertaPrlCaePendiente,
  ): Promise<void> {
    await this.dbs.db.transaction(async (tx) => {
      const entrada = await this.insertarAlerta(tx, alerta);
      await this.audit.registrar(tx, entrada);
    });
  }

  /**
   * Inserta la alerta y devuelve su entrada de auditoría: el llamante la
   * incluye en SU única llamada a `audit.registrar` (regla de la cadena).
   */
  async insertarAlerta(
    tx: DbOrTx,
    alerta: AlertaPrlCaePendiente,
  ): Promise<EntradaAuditoria> {
    const ctx = this.dbs.getContext();
    const [row] = await tx
      .insert(prlCaeAlertas)
      .values({
        companyId: alerta.companyId,
        projectId: alerta.projectId,
        accion: alerta.accion,
        entidadId: alerta.entidadId,
        trabajadorId: alerta.trabajadorId,
        proveedorId: alerta.proveedorId,
        fecha: alerta.fecha,
        modo: alerta.modo,
        resultado: alerta.resultado,
        incidencias: alerta.incidencias,
        createdBy: ctx.userId,
      })
      .returning();
    return {
      entityType: 'prl_cae_alerta',
      entityId: row!.id,
      action: 'create',
      newData: {
        accion: row!.accion,
        entidadId: row!.entidadId,
        projectId: row!.projectId,
        modo: row!.modo,
        resultado: row!.resultado,
        incidencias: row!.incidencias,
      },
    };
  }

  /** Configuración PRL/CAE de la empresa (por defecto = Fase 20). */
  async configuracion(
    db: DbOrTx,
    companyId: string,
  ): Promise<{ config: ConfiguracionPrlCae; row: PrlCaeConfiguracion | null }> {
    const [row] = await db
      .select()
      .from(prlCaeConfiguracion)
      .where(eq(prlCaeConfiguracion.companyId, companyId))
      .limit(1);
    if (!row) return { config: { ...CONFIG_PRL_CAE_DEFECTO }, row: null };
    return {
      row,
      config: {
        modoPartes: row.modoPartes as ModoControlPrlCae,
        modoAsignaciones: row.modoAsignaciones as ModoControlPrlCae,
        modoCertificaciones: row.modoCertificaciones as ModoControlPrlCae,
        exigirTc: row.exigirTc,
        diasAviso: row.diasAviso,
      },
    };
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
    // Fase 27: modo configurable (`modo_asignaciones`) contra el interruptor de la obra.
    const { config } = await this.configuracion(this.dbs.db, companyId);
    const modo = resolverModoControl(
      config.modoAsignaciones,
      obra.controlPrlCae,
    );
    const ev = await this.fallosTrabajador(
      this.dbs.db,
      companyId,
      projectId,
      trabajador.id,
      data.fechaDesde,
      config,
      false,
    );
    const control = ev.control;
    const alerta = await this.aplicarDecision(modo, ev.fallos, {
      companyId,
      projectId,
      accion: 'asignacion',
      entidadId: null,
      trabajadorId: trabajador.id,
      proveedorId: trabajador.proveedorId,
      fecha: data.fechaDesde,
    });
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
        const entradas: EntradaAuditoria[] = [
          {
            entityType: 'asignacion_obra',
            entityId: row!.id,
            action: 'create',
            newData: row,
            meta: {
              controlPrlCae: control.estado,
              controlActivo: obra.controlPrlCae,
              modoControl: modo,
            },
          },
        ];
        if (alerta) {
          entradas.push(
            await this.insertarAlerta(tx, { ...alerta, entidadId: row!.id }),
          );
        }
        await this.audit.registrar(tx, entradas);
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
    const opciones = opcionesEvaluacion(
      (await this.configuracion(db, companyId)).config,
    );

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
        opciones,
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
      const r = await this.evaluarSubcontrata(
        db,
        companyId,
        pid,
        projectId,
        f,
        opciones,
      );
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

  /* ─────────────── Fase 27: configuración PRL/CAE ─────────────── */

  async getConfiguracion(): Promise<ConfiguracionPrlCaeDto> {
    const { config, row } = await this.configuracion(
      this.dbs.db,
      this.dbs.getCompanyId(),
    );
    return configDto(config, row);
  }

  /**
   * Alta o cambio de la configuración (admin/gerente). If-Match opcional en
   * el alta (versión 0) y verificado si llega; auditada antes/después.
   */
  async updateConfiguracion(
    input: ConfigPrlCaeUpdateInput,
    versionEsperada?: number,
  ): Promise<ConfiguracionPrlCaeDto> {
    const data = configPrlCaeUpdateSchema.parse(input);
    const ctx = this.dbs.getContext();
    const companyId = ctx.companyId;
    try {
      return await this.dbs.db.transaction(async (tx) => {
        const [previa] = await tx
          .select()
          .from(prlCaeConfiguracion)
          .where(eq(prlCaeConfiguracion.companyId, companyId))
          .for('update');
        const antes: ConfiguracionPrlCae = previa
          ? (await this.configuracion(tx, companyId)).config
          : { ...CONFIG_PRL_CAE_DEFECTO };
        verificarVersion(previa?.version ?? 0, versionEsperada);
        const despues: ConfiguracionPrlCae = {
          modoPartes: data.modoPartes ?? antes.modoPartes,
          modoAsignaciones: data.modoAsignaciones ?? antes.modoAsignaciones,
          modoCertificaciones:
            data.modoCertificaciones ?? antes.modoCertificaciones,
          exigirTc: data.exigirTc ?? antes.exigirTc,
          diasAviso: data.diasAviso ?? antes.diasAviso,
        };
        const [row] = previa
          ? await tx
              .update(prlCaeConfiguracion)
              .set({
                ...despues,
                updatedBy: ctx.userId,
                updatedAt: new Date(),
                version: incrementarVersion(prlCaeConfiguracion),
              })
              .where(eq(prlCaeConfiguracion.id, previa.id))
              .returning()
          : await tx
              .insert(prlCaeConfiguracion)
              .values({ companyId, ...despues, updatedBy: ctx.userId })
              .returning();
        await this.audit.registrar(tx, {
          entityType: 'prl_cae_configuracion',
          entityId: row!.id,
          action: previa ? 'update' : 'create',
          oldData: previa ? { ...antes, version: previa.version } : undefined,
          newData: { ...despues, version: row!.version },
        });
        return configDto(despues, row!);
      });
    } catch (e) {
      if (esUnicaViolada(e)) {
        throw new ConflictException({
          code: 'VERSION_CONFLICT',
          message: 'La configuración PRL/CAE ha cambiado: recarga',
        });
      }
      throw e;
    }
  }

  /* ─────────────── Fase 27: alertas trazables ─────────────── */

  async listAlertas(query: AlertasPrlCaeQuery): Promise<AlertaPrlCaeDto[]> {
    const q = alertasPrlCaeQuerySchema.parse(query);
    const companyId = this.dbs.getCompanyId();
    const obras = await this.dbs.getObrasAccesibles();
    if (obras !== null && obras.length === 0) return [];
    if (q.projectId && obras !== null && !obras.includes(q.projectId))
      return [];
    const rows = await this.dbs.db
      .select({
        a: prlCaeAlertas,
        projectCodigo: projects.code,
        trabajadorNombre: trabajadores.nombre,
        proveedorNombre: proveedores.razonSocial,
      })
      .from(prlCaeAlertas)
      .innerJoin(projects, eq(projects.id, prlCaeAlertas.projectId))
      .leftJoin(trabajadores, eq(trabajadores.id, prlCaeAlertas.trabajadorId))
      .leftJoin(proveedores, eq(proveedores.id, prlCaeAlertas.proveedorId))
      .where(
        and(
          eq(prlCaeAlertas.companyId, companyId),
          q.projectId ? eq(prlCaeAlertas.projectId, q.projectId) : undefined,
          obras !== null ? inArray(prlCaeAlertas.projectId, obras) : undefined,
          q.estado ? eq(prlCaeAlertas.estado, q.estado) : undefined,
          q.accion ? eq(prlCaeAlertas.accion, q.accion) : undefined,
          q.desde ? gte(prlCaeAlertas.fecha, q.desde) : undefined,
          q.hasta ? lte(prlCaeAlertas.fecha, q.hasta) : undefined,
        ),
      )
      .orderBy(desc(prlCaeAlertas.createdAt))
      .limit(q.limite);
    return rows.map((r) => alertaToDto(r.a, r));
  }

  /** Marca una alerta como revisada (If-Match, nota obligatoria, auditada). */
  async revisarAlerta(
    id: string,
    input: AlertaPrlCaeRevisarInput,
    versionEsperada?: number,
  ): Promise<AlertaPrlCaeDto> {
    const { nota } = alertaPrlCaeRevisarSchema.parse(input);
    const ctx = this.dbs.getContext();
    const noEncontrada = () =>
      new NotFoundException({
        code: CODIGOS_ERROR_FASE27.ALERTA_NO_ENCONTRADA,
        message: 'Alerta PRL/CAE no encontrada',
      });
    const yaRevisada = () =>
      new ConflictException({
        code: CODIGOS_ERROR_FASE27.ALERTA_REVISADA,
        message: 'La alerta ya está revisada',
      });
    const [previa] = await this.dbs.db
      .select()
      .from(prlCaeAlertas)
      .where(
        and(
          eq(prlCaeAlertas.id, id),
          eq(prlCaeAlertas.companyId, ctx.companyId),
        ),
      )
      .limit(1);
    if (!previa) throw noEncontrada();
    const obras = await this.dbs.getObrasAccesibles();
    if (obras !== null && !obras.includes(previa.projectId))
      throw noEncontrada();
    verificarVersion(previa.version, versionEsperada);
    if (previa.estado === 'revisada') throw yaRevisada();
    await this.dbs.db.transaction(async (tx) => {
      const [row] = await tx
        .update(prlCaeAlertas)
        .set({
          estado: 'revisada',
          nota,
          revisadaBy: ctx.userId,
          revisadaAt: new Date(),
          updatedAt: new Date(),
          version: incrementarVersion(prlCaeAlertas),
        })
        .where(
          and(
            eq(prlCaeAlertas.id, id),
            eq(prlCaeAlertas.estado, 'abierta'),
            condicionVersion(prlCaeAlertas, versionEsperada),
          ),
        )
        .returning();
      if (!row) {
        return falloActualizacion(
          tx,
          prlCaeAlertas,
          id,
          versionEsperada,
          yaRevisada,
        );
      }
      await this.audit.registrar(tx, {
        entityType: 'prl_cae_alerta',
        entityId: id,
        action: 'update',
        oldData: { estado: previa.estado, nota: null, version: previa.version },
        newData: { estado: row.estado, nota: row.nota, version: row.version },
      });
    });
    return (await this.listAlertasPorId(id))!;
  }

  private async listAlertasPorId(id: string): Promise<AlertaPrlCaeDto | null> {
    const [r] = await this.dbs.db
      .select({
        a: prlCaeAlertas,
        projectCodigo: projects.code,
        trabajadorNombre: trabajadores.nombre,
        proveedorNombre: proveedores.razonSocial,
      })
      .from(prlCaeAlertas)
      .innerJoin(projects, eq(projects.id, prlCaeAlertas.projectId))
      .leftJoin(trabajadores, eq(trabajadores.id, prlCaeAlertas.trabajadorId))
      .leftJoin(proveedores, eq(proveedores.id, prlCaeAlertas.proveedorId))
      .where(eq(prlCaeAlertas.id, id))
      .limit(1);
    return r ? alertaToDto(r.a, r) : null;
  }

  /* ─────────────── Fase 27: imputación laboral ─────────────── */

  /** Partes de personal en forma evaluable por las reglas puras. */
  async partesImputables(
    db: DbOrTx,
    companyId: string,
    f: {
      projectId: string;
      proveedorId?: string;
      desde?: string | null;
      hasta?: string | null;
      certSubcontrataId?: string;
    },
  ): Promise<(ParteImputable & { phaseCode: string | null })[]> {
    const rows = await db
      .select({
        p: partesPersonal,
        tipo: trabajadores.tipo,
        proveedorId: trabajadores.proveedorId,
        nombre: trabajadores.nombre,
        phaseCode: projectPhases.code,
      })
      .from(partesPersonal)
      .leftJoin(trabajadores, eq(trabajadores.id, partesPersonal.trabajadorId))
      .leftJoin(projectPhases, eq(projectPhases.id, partesPersonal.phaseId))
      .where(
        and(
          eq(partesPersonal.companyId, companyId),
          eq(partesPersonal.projectId, f.projectId),
          isNull(partesPersonal.deletedAt),
          f.proveedorId
            ? eq(trabajadores.proveedorId, f.proveedorId)
            : undefined,
          f.desde ? gte(partesPersonal.workDate, f.desde) : undefined,
          f.hasta ? lte(partesPersonal.workDate, f.hasta) : undefined,
          f.certSubcontrataId
            ? eq(partesPersonal.certSubcontrataId, f.certSubcontrataId)
            : undefined,
        ),
      )
      .orderBy(asc(partesPersonal.workDate));
    return rows.map((r) => ({
      id: r.p.id,
      trabajadorId: r.p.trabajadorId,
      trabajadorNombre: r.nombre ?? r.p.workerName,
      trabajadorTipo: r.tipo ?? null,
      proveedorId: r.proveedorId ?? null,
      phaseId: r.p.phaseId,
      phaseCode: r.phaseCode ?? null,
      workDate: r.p.workDate,
      ordinaryHours: r.p.ordinaryHours,
      overtimeHours: r.p.overtimeHours,
      totalCost: r.p.totalCost,
      aprobado: r.p.approvedAt !== null,
      imputacionCoste: r.p.imputacionCoste as ImputacionCosteParte,
      certSubcontrataId: r.p.certSubcontrataId,
    }));
  }

  /**
   * Imputación laboral de la obra en un período: aprobado vs pendiente,
   * propio vs subcontrata, coste imputable a la obra (solo aprobado y de
   * obra) y coste cubierto por certificación (informativo, no se suma).
   */
  async imputacionObra(
    projectId: string,
    query: ImputacionLaboralQuery,
  ): Promise<ImputacionLaboralObraDto> {
    const q = imputacionLaboralQuerySchema.parse(query);
    const companyId = this.dbs.getCompanyId();
    await this.findProject(projectId);
    const partes = await this.partesImputables(this.dbs.db, companyId, {
      projectId,
      desde: q.desde,
      hasta: q.hasta,
    });
    const r = agregarImputacionLaboral(partes);
    const codigos = new Map(partes.map((p) => [p.phaseId, p.phaseCode]));
    const provIds = [...r.porSubcontrata.keys()];
    const nombres =
      provIds.length === 0
        ? []
        : await this.dbs.db
            .select({ id: proveedores.id, nombre: proveedores.razonSocial })
            .from(proveedores)
            .where(
              and(
                eq(proveedores.companyId, companyId),
                inArray(proveedores.id, provIds),
              ),
            );
    const nombre = new Map(nombres.map((n) => [n.id, n.nombre]));
    return {
      projectId,
      desde: q.desde ?? null,
      hasta: q.hasta ?? null,
      aprobado: totalesDto(r.aprobado),
      pendiente: totalesDto(r.pendiente),
      propio: {
        aprobado: totalesDto(r.propio.aprobado),
        pendiente: totalesDto(r.propio.pendiente),
      },
      subcontrata: {
        aprobado: totalesDto(r.subcontrata.aprobado),
        pendiente: totalesDto(r.subcontrata.pendiente),
      },
      costeImputableObra: fromCents(r.costeImputableObra),
      costeCubiertoCertificacion: fromCents(r.costeCubiertoCertificacion),
      porPartida: [...r.porPartida.entries()]
        .map(([phaseId, v]) => ({
          phaseId,
          phaseCode: codigos.get(phaseId) ?? null,
          horasAprobadas: centesimasAHoras(v.centesimas),
          costeImputable: fromCents(v.centimos),
        }))
        .sort((a, b) => (a.phaseCode ?? '').localeCompare(b.phaseCode ?? '')),
      porSubcontrata: [...r.porSubcontrata.entries()]
        .map(([proveedorId, v]) => ({
          proveedorId,
          proveedorNombre: nombre.get(proveedorId) ?? null,
          horasAprobadas: centesimasAHoras(v.aprobadas),
          horasPendientes: centesimasAHoras(v.pendientes),
          horasVinculadas: centesimasAHoras(v.vinculadas),
          costeInformativo: fromCents(v.centimos),
        }))
        .sort((a, b) =>
          (a.proveedorNombre ?? '').localeCompare(b.proveedorNombre ?? ''),
        ),
    };
  }

  /**
   * Quién absorbe el coste de un parte: la certificación si el trabajador es
   * de una subcontrata con contrato vivo (activo o completado) en la obra.
   */
  async imputacionCosteParte(
    db: DbOrTx,
    companyId: string,
    projectId: string,
    trabajadorId: string | null,
  ): Promise<ImputacionCosteParte> {
    if (!trabajadorId) return 'obra';
    const t = await this.findTrabajador(db, companyId, trabajadorId);
    if (t.tipo !== 'subcontratado' || !t.proveedorId) return 'obra';
    const contratos = await db
      .select({ proveedorId: contratosSubcontrata.proveedorId })
      .from(contratosSubcontrata)
      .where(
        and(
          eq(contratosSubcontrata.companyId, companyId),
          eq(contratosSubcontrata.proyectoId, projectId),
          eq(contratosSubcontrata.proveedorId, t.proveedorId),
          inArray(contratosSubcontrata.status, ['activo', 'completado']),
          isNull(contratosSubcontrata.deletedAt),
        ),
      );
    return clasificarImputacionParte(
      t,
      new Set(contratos.map((c) => c.proveedorId)),
    );
  }

  /* ─────────── Fase 27: certificaciones de subcontrata ─────────── */

  /** Evaluación CAE de la subcontrata en las fechas de control (solo lectura). */
  async evaluacionCertificacion(
    db: DbOrTx,
    c: {
      companyId: string;
      projectId: string;
      proveedorId: string;
      fechas: string[];
    },
  ): Promise<{ modo: ModoEfectivoPrlCae; control: ResultadoControlPrlCae }> {
    const [obra] = await db
      .select({ control: projects.controlPrlCae })
      .from(projects)
      .where(
        and(eq(projects.id, c.projectId), eq(projects.companyId, c.companyId)),
      )
      .limit(1);
    const { config } = await this.configuracion(db, c.companyId);
    const modo = resolverModoControl(
      config.modoCertificaciones,
      obra?.control ?? false,
    );
    const resultados: ResultadoControlPrlCae[] = [];
    for (const fecha of c.fechas) {
      resultados.push(
        (
          await this.evaluarSubcontrata(
            db,
            c.companyId,
            c.proveedorId,
            c.projectId,
            fecha,
            opcionesEvaluacion(config),
          )
        ).control,
      );
    }
    return { modo, control: combinarControlPrlCae(...resultados) };
  }

  /**
   * Control CAE de la subcontrata para certificar (`modo_certificaciones`)
   * en el final del período y en la fecha de certificación. Bloquea con 422
   * `CERT_SUBCONTRATA_PRL_CAE_NO_CONFORME` o devuelve la alerta pendiente.
   */
  async controlCertificacion(
    db: DbOrTx,
    c: {
      companyId: string;
      projectId: string;
      proveedorId: string;
      fechas: string[];
      certId: string;
    },
  ): Promise<{
    modo: ModoEfectivoPrlCae;
    control: ResultadoControlPrlCae;
    alerta: AlertaPrlCaePendiente | null;
  }> {
    const { modo, control } = await this.evaluacionCertificacion(db, c);
    const fallos: FalloControl[] =
      control.estado === 'no_conforme'
        ? [
            {
              codigo: CODIGOS_ERROR_FASE27.CERT_NO_CONFORME,
              mensaje: `No se puede certificar: la subcontrata no está conforme PRL/CAE en ${c.fechas.join(' y ')}`,
              control,
            },
          ]
        : [];
    const alerta = await this.aplicarDecision(modo, fallos, {
      companyId: c.companyId,
      projectId: c.projectId,
      accion: 'certificacion_subcontrata',
      entidadId: c.certId,
      trabajadorId: null,
      proveedorId: c.proveedorId,
      fecha: c.fechas[c.fechas.length - 1]!,
    });
    return { modo, control, alerta };
  }

  /**
   * Vincula a la certificación los partes aprobados del personal de la
   * subcontrata en el período (cubiertos por certificación y sin vincular).
   * No cambia ningún coste: solo traza qué horas se certificaron.
   */
  async vincularPartesCertificacion(
    tx: DbOrTx,
    c: {
      companyId: string;
      projectId: string;
      proveedorId: string;
      periodoDesde: string;
      periodoHasta: string;
      certId: string;
    },
  ): Promise<{ ids: string[]; entradas: EntradaAuditoria[] }> {
    const partes = await this.partesImputables(tx, c.companyId, {
      projectId: c.projectId,
      proveedorId: c.proveedorId,
      desde: c.periodoDesde,
      hasta: c.periodoHasta,
    });
    const elegibles = seleccionarPartesCertificables(partes, c);
    if (elegibles.length === 0) return { ids: [], entradas: [] };
    const ids = elegibles.map((p) => p.id);
    const filas = await tx
      .update(partesPersonal)
      .set({
        certSubcontrataId: c.certId,
        version: incrementarVersion(partesPersonal),
        updatedAt: new Date(),
      })
      .where(
        and(
          eq(partesPersonal.companyId, c.companyId),
          inArray(partesPersonal.id, ids),
          isNull(partesPersonal.certSubcontrataId),
          isNotNull(partesPersonal.approvedAt),
        ),
      )
      .returning({ id: partesPersonal.id, version: partesPersonal.version });
    return {
      ids: filas.map((f) => f.id),
      entradas: filas.map((f) => ({
        entityType: 'parte_personal' as const,
        entityId: f.id,
        action: 'update' as const,
        oldData: { certSubcontrataId: null, version: f.version - 1 },
        newData: { certSubcontrataId: c.certId, version: f.version },
        meta: { operacion: 'vincular_certificacion' },
      })),
    };
  }

  /** Desvincula los partes de una certificación anulada (auditado). */
  async desvincularPartesCertificacion(
    tx: DbOrTx,
    companyId: string,
    certId: string,
  ): Promise<EntradaAuditoria[]> {
    const filas = await tx
      .update(partesPersonal)
      .set({
        certSubcontrataId: null,
        version: incrementarVersion(partesPersonal),
        updatedAt: new Date(),
      })
      .where(
        and(
          eq(partesPersonal.companyId, companyId),
          eq(partesPersonal.certSubcontrataId, certId),
        ),
      )
      .returning({ id: partesPersonal.id, version: partesPersonal.version });
    return filas.map((f) => ({
      entityType: 'parte_personal' as const,
      entityId: f.id,
      action: 'update' as const,
      oldData: { certSubcontrataId: certId, version: f.version - 1 },
      newData: { certSubcontrataId: null, version: f.version },
      meta: { operacion: 'desvincular_certificacion' },
    }));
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
