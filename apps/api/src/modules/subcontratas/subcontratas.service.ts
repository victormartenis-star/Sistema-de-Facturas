import {
  ConflictException,
  ForbiddenException,
  HttpException,
  Injectable,
  NotFoundException,
  PreconditionFailedException,
  UnprocessableEntityException,
} from '@nestjs/common';
import {
  and,
  asc,
  desc,
  eq,
  inArray,
  isNull,
  notInArray,
  sql,
} from 'drizzle-orm';
import {
  type CertificacionSubcontrata,
  type ContratoSubcontrata,
  type DbOrTx,
  type Tx,
  budgets,
  medicionesSubcontrata,
  paymentMilestones,
  certificacionesSubcontrata,
  contratosSubcontrata,
  devolucionesGarantiaSubcontrata,
  invoices,
  projects,
  proveedores,
} from '@erp/db';
import {
  CERT_SUBCONTRATA_FACTURABLES,
  CERT_SUBCONTRATA_VIGENTES,
  asignarEdtSubcontrataSchema,
  certEdtParamsSchema,
  expedienteEdtSubcontrataSchema,
  type AsignarEdtSubcontrataInput,
  CertSubcontrataInvalidaError,
  type CertSubcontrataAnularInput,
  type CertSubcontrataCreateInput,
  type FacturarCertificacionMedidaInput,
  type AcopioSubcontrataInput,
  type MedicionSubcontrataInput,
  medicionSubcontrataSchema,
  facturarCertificacionMedidaSchema,
  todayIso,
  type CertSubcontrataDto,
  type CertSubcontrataPagarInput,
  type CertSubcontrataStatus,
  type CertSubcontrataUpdateInput,
  type ContratoSubcontrataResumenDto,
  type ContratosSubcontrataQuery,
  type DevolucionGarantiaCreateInput,
  type DevolucionGarantiaDto,
  type FacturaCompraEnlaceDto,
  type RetencionGarantiaDto,
  certSubcontrataAnularSchema,
  certSubcontrataCreateSchema,
  certSubcontrataPagarSchema,
  certSubcontrataUpdateSchema,
  computeCertSubcontrata,
  devolucionGarantiaCreateSchema,
  esCertSubcontrataVigente,
  motivoDevolucionInvalida,
  motivoNoFacturableCertSubcontrata,
  RETENCION_MAXIMA_FACTURA_PCT,
  resumenRetencionGarantia,
  type ActividadLaboralCertDto,
  type ParteImputable,
  centesimasAHoras,
  centesimasParte,
  fechasControlCertificacion,
  fromCents,
  seleccionarPartesCertificables,
  toCents,
  validarActividadCertificacion,
} from '@erp/shared';
import { AprobacionesService } from '../../aprobaciones/aprobaciones.service';
import { AuditService, type EntradaAuditoria } from '../../audit/audit.service';
import { ROLES_ADMINISTRACION, ROLES_OBRA } from '../../auth/roles';
import { exigirObraAccesible } from '../../common/acceso-obra';
import {
  completarIdempotenciaTx,
  reservarIdempotenciaTx,
} from '../../common/idempotencia/idempotencia-transaccional';
import { LaboralService } from '../laboral/laboral.service';
import { cambiarEstado } from '../../common/cambiar-estado';
import {
  condicionVersion,
  CODIGO_VERSION_CONFLICT,
  exigirIfMatchPositivo,
  falloActualizacion,
  incrementarVersion,
  verificarVersion,
} from '../../common/version';
import { ComplianceService } from '../../compliance/compliance.service';
import { DbService } from '../../db/db.service';
import { InvoicesService } from '../../invoices/invoices.service';
import { ProveedoresService } from '../proveedores/proveedores.service';
import { ContabilidadService } from '../../contabilidad/contabilidad.service';
import { ProjectSystemService } from '../../project-system/project-system.service';
import { SubcontratasMedicionService } from './subcontratas-medicion.service';
import { SubcontratasEdtService } from './subcontratas-edt.service';

function exigirVersionMedida(version?: number): void {
  if (version === undefined)
    throw new HttpException(
      {
        code: 'PRECONDITION_REQUIRED',
        message: 'La certificación medida exige una versión en If-Match',
      },
      428,
    );
}

function aDto(
  c: CertificacionSubcontrata,
  facturaCompra: FacturaCompraEnlaceDto | null = null,
): CertSubcontrataDto {
  return {
    id: c.id,
    version: c.version,
    contratoId: c.contratoId,
    numero: c.numero,
    fecha: c.fecha,
    periodoDesde: c.periodoDesde,
    periodoHasta: c.periodoHasta,
    importeOrigen: Number(c.importeOrigen),
    importeAnterior: Number(c.importeAnterior),
    importePeriodo: Number(c.importePeriodo),
    retencionPct: Number(c.retencionPct),
    retencionImporte: Number(c.retencionImporte),
    importeLiquido: Number(c.importeLiquido),
    status: c.status as CertSubcontrataStatus,
    aprobadaAt: c.aprobadaAt?.toISOString() ?? null,
    fechaPago: c.fechaPago,
    anuladaAt: c.anuladaAt?.toISOString() ?? null,
    motivoAnulacion: c.motivoAnulacion,
    notas: c.notas,
    facturaCompra,
    createdAt: c.createdAt.toISOString(),
    updatedAt: c.updatedAt.toISOString(),
  };
}

/** Lo que se audita de una certificación (importes y estado). */
function instantanea(c: CertificacionSubcontrata) {
  const d = aDto(c);
  return {
    contratoId: d.contratoId,
    numero: d.numero,
    fecha: d.fecha,
    periodoDesde: d.periodoDesde,
    periodoHasta: d.periodoHasta,
    importeOrigen: d.importeOrigen,
    importeAnterior: d.importeAnterior,
    importePeriodo: d.importePeriodo,
    retencionPct: d.retencionPct,
    retencionImporte: d.retencionImporte,
    importeLiquido: d.importeLiquido,
    status: d.status,
  };
}

/** Cálculo puro → columnas `numeric` (o 422 si la medición no cuadra). */
function calcular(
  contrato: ContratoSubcontrata,
  importeOrigen: number,
  importeAnterior: number,
) {
  try {
    const r = computeCertSubcontrata(
      Number(contrato.importeTotal),
      importeOrigen,
      importeAnterior,
      Number(contrato.retencionGarantiaPct),
    );
    return {
      importeOrigen: r.importeOrigen.toFixed(2),
      importeAnterior: r.importeAnterior.toFixed(2),
      importePeriodo: r.importePeriodo.toFixed(2),
      retencionPct: Number(contrato.retencionGarantiaPct).toFixed(2),
      retencionImporte: r.retencionImporte.toFixed(2),
      importeLiquido: r.importeLiquido.toFixed(2),
      pctEjecutado: r.pctEjecutado,
    };
  } catch (e) {
    if (e instanceof CertSubcontrataInvalidaError) {
      throw new UnprocessableEntityException({
        code: 'SUBCONTRACT_CERT_INVALID',
        message: e.message,
      });
    }
    throw e;
  }
}

/**
 * Certificaciones de subcontrata y retención de garantía.
 *
 * Toda mutación bloquea primero la fila del CONTRATO (`FOR UPDATE`) y
 * después la de la certificación: así se serializan la numeración, el
 * "anterior a origen" y el saldo de garantía de un mismo contrato, y el
 * orden de bloqueo es siempre el mismo (sin interbloqueos). La auditoría se
 * registra dentro de la transacción y como última operación.
 */
@Injectable()
export class SubcontratasService {
  constructor(
    private readonly dbs: DbService,
    private readonly audit: AuditService,
    private readonly proveedores: ProveedoresService,
    private readonly invoices: InvoicesService,
    private readonly compliance: ComplianceService,
    private readonly aprobaciones: AprobacionesService,
    private readonly laboral: LaboralService,
    private readonly medicion: SubcontratasMedicionService,
    private readonly edt: SubcontratasEdtService,
    private readonly contabilidad: ContabilidadService,
    private readonly projectSystem: ProjectSystemService,
  ) {}

  /* ─────────────────────────── contratos ─────────────────────────── */

  async listContratos(
    query: ContratosSubcontrataQuery,
  ): Promise<ContratoSubcontrataResumenDto[]> {
    const companyId = this.dbs.getCompanyId();
    const obras = await this.dbs.getObrasAccesibles();
    if (obras !== null && obras.length === 0) return [];
    const filas = await this.dbs.db
      .select({
        contrato: contratosSubcontrata,
        proveedorNombre: proveedores.razonSocial,
        proyectoCodigo: projects.code,
        proyectoNombre: projects.name,
      })
      .from(contratosSubcontrata)
      .innerJoin(
        proveedores,
        eq(proveedores.id, contratosSubcontrata.proveedorId),
      )
      .innerJoin(projects, eq(projects.id, contratosSubcontrata.proyectoId))
      .where(
        and(
          eq(contratosSubcontrata.companyId, companyId),
          isNull(contratosSubcontrata.deletedAt),
          query.proyectoId
            ? eq(contratosSubcontrata.proyectoId, query.proyectoId)
            : undefined,
          query.proveedorId
            ? eq(contratosSubcontrata.proveedorId, query.proveedorId)
            : undefined,
          obras !== null
            ? inArray(contratosSubcontrata.proyectoId, obras)
            : undefined,
        ),
      )
      .orderBy(asc(projects.code), asc(contratosSubcontrata.numeroContrato));
    if (filas.length === 0) return [];

    const ids = filas.map((f) => f.contrato.id);
    const certs = await this.dbs.db
      .select({
        contratoId: certificacionesSubcontrata.contratoId,
        status: certificacionesSubcontrata.status,
        retencionImporte: certificacionesSubcontrata.retencionImporte,
      })
      .from(certificacionesSubcontrata)
      .where(
        and(
          eq(certificacionesSubcontrata.companyId, companyId),
          inArray(certificacionesSubcontrata.contratoId, ids),
          isNull(certificacionesSubcontrata.deletedAt),
        ),
      );
    const devoluciones = await this.dbs.db
      .select({
        contratoId: devolucionesGarantiaSubcontrata.contratoId,
        importe: devolucionesGarantiaSubcontrata.importe,
      })
      .from(devolucionesGarantiaSubcontrata)
      .where(
        and(
          eq(devolucionesGarantiaSubcontrata.companyId, companyId),
          inArray(devolucionesGarantiaSubcontrata.contratoId, ids),
        ),
      );

    return filas.map(({ contrato: c, ...f }) => {
      const propias = certs.filter((x) => x.contratoId === c.id);
      const vigentes = propias.filter((x) =>
        esCertSubcontrataVigente(x.status as CertSubcontrataStatus),
      );
      const saldo = resumenRetencionGarantia(
        vigentes.map((x) => Number(x.retencionImporte)),
        devoluciones
          .filter((d) => d.contratoId === c.id)
          .map((d) => Number(d.importe)),
      );
      return {
        id: c.id,
        numeroContrato: c.numeroContrato,
        proveedorId: c.proveedorId,
        proveedorNombre: f.proveedorNombre,
        proyectoId: c.proyectoId,
        proyectoCodigo: f.proyectoCodigo,
        proyectoNombre: f.proyectoNombre,
        status: c.status,
        importeTotal: Number(c.importeTotal),
        importeEjecutado: Number(c.importeEjecutado),
        pctEjecutado: Number(c.pctEjecutado),
        retencionGarantiaPct: Number(c.retencionGarantiaPct),
        retencionPendiente: saldo.pendiente,
        certificacionesVigentes: vigentes.length,
        hayBorrador: propias.some((x) => x.status === 'borrador'),
      };
    });
  }

  /* ─────────────────────── certificaciones ─────────────────────── */

  async listCertificaciones(contratoId: string): Promise<CertSubcontrataDto[]> {
    await this.contrato(this.dbs.db, contratoId);
    const filas = await this.dbs.db
      .select()
      .from(certificacionesSubcontrata)
      .where(
        and(
          eq(certificacionesSubcontrata.companyId, this.dbs.getCompanyId()),
          eq(certificacionesSubcontrata.contratoId, contratoId),
          isNull(certificacionesSubcontrata.deletedAt),
        ),
      )
      .orderBy(asc(certificacionesSubcontrata.numero));
    return this.dtos(this.dbs.db, filas);
  }

  async getCertificacion(id: string): Promise<CertSubcontrataDto> {
    const cert = await this.cert(this.dbs.db, id);
    await this.contrato(this.dbs.db, cert.contratoId);
    return this.dto(this.dbs.db, cert);
  }

  async catalogoMedicion(contratoId: string) {
    const contrato = await this.contrato(this.dbs.db, contratoId);
    return this.medicion.catalogo(this.dbs.db, contrato);
  }

  async listarAcopios(contratoId: string) {
    const contrato = await this.contrato(this.dbs.db, contratoId);
    return this.medicion.listarAcopios(this.dbs.db, contrato);
  }

  registrarAcopio(contratoId: string, input: AcopioSubcontrataInput) {
    return this.dbs.db.transaction(async (tx) => {
      const contrato = await this.contrato(tx, contratoId, true);
      this.exigirContratoActivo(contrato);
      await this.contabilidad.exigirPeriodoAbiertoEnTx(
        tx,
        contrato.companyId,
        input.fecha,
      );
      return this.medicion.registrarAcopio(tx, contrato, input);
    });
  }

  anularAcopio(
    contratoId: string,
    id: string,
    motivo: string,
    version?: number,
  ) {
    exigirVersionMedida(version);
    return this.dbs.db.transaction(async (tx) => {
      const contrato = await this.contrato(tx, contratoId, true);
      return this.medicion.anularAcopio(tx, contrato, id, motivo, version);
    });
  }

  async obtenerMedicion(id: string) {
    const cert = await this.cert(this.dbs.db, id);
    const contrato = await this.contrato(this.dbs.db, cert.contratoId);
    const dto = await this.medicion.dto(this.dbs.db, contrato.companyId, id);
    if (!dto)
      throw new NotFoundException({
        code: 'SUB_MEASUREMENT_NOT_FOUND',
        message: 'Medición no encontrada',
      });
    return { ...dto, certificacion: await this.dto(this.dbs.db, cert) };
  }

  async obtenerEdt(id: string) {
    const { certId } = certEdtParamsSchema.parse({ certId: id });
    return this.dbs.db.transaction(
      async (tx) => {
        const cert = await this.cert(tx, certId);
        const contrato = await this.contrato(tx, cert.contratoId);
        await exigirObraAccesible(this.dbs, contrato.proyectoId, { tx });
        return (await this.edt.expediente(tx, contrato, cert)).dto;
      },
      { isolationLevel: 'repeatable read', accessMode: 'read only' },
    );
  }

  async asignarEdt(
    id: string,
    input: AsignarEdtSubcontrataInput,
    ifMatch: string | undefined,
    clave?: string,
  ) {
    const { certId } = certEdtParamsSchema.parse({ certId: id });
    const data = asignarEdtSubcontrataSchema.parse(input);
    const version = exigirIfMatchPositivo(ifMatch, 'la certificación');
    const { companyId, userId, role } = this.dbs.getContext();
    if (
      !(data.tipo === 'historica' ? ROLES_ADMINISTRACION : ROLES_OBRA).includes(
        role,
      )
    ) {
      throw new ForbiddenException({
        code: 'PERMISSION_DENIED',
        message: 'No tienes permiso para esta imputación EDT',
      });
    }
    return this.dbs.db.transaction(async (tx) => {
      const { contrato, cert } = await this.bloquear(tx, certId, true);
      const reserva = await reservarIdempotenciaTx(tx, {
        companyId,
        userId,
        clave,
        metodo: 'PUT',
        ruta: `/subcontratas/certificaciones/${certId}/edt`,
        cuerpo: data,
        contexto: { userId, obraId: contrato.proyectoId, certId, version },
      });
      if (reserva.repetida)
        return {
          expediente: expedienteEdtSubcontrataSchema.parse(reserva.respuesta),
          repetida: true,
        };
      if (cert.version !== version)
        throw new PreconditionFailedException({
          code: CODIGO_VERSION_CONFLICT,
          versionActual: cert.version,
          message: 'La versión de la certificación ha cambiado',
        });
      const { anterior, expediente } = await this.edt.asignar(
        tx,
        contrato,
        cert,
        data,
      );
      await completarIdempotenciaTx(tx, reserva.id, 200, expediente);
      await this.audit.registrar(tx, {
        entityType: 'imputacion_edt_subcontrata',
        entityId: cert.id,
        action: anterior.revision ? 'update' : 'create',
        oldData: anterior,
        newData: expediente,
      });
      return { expediente, repetida: false };
    });
  }

  crearMedicion(contratoId: string, input: MedicionSubcontrataInput) {
    const data = medicionSubcontrataSchema.parse(input);
    return this.dbs.db.transaction(async (tx) => {
      const contrato = await this.bloquearContratoEdt(tx, contratoId);
      const previas = await this.exigirPuedeCrear(tx, contrato);
      const previa = previas
        .filter((c) =>
          esCertSubcontrataVigente(c.status as CertSubcontrataStatus),
        )
        .at(-1);
      if (
        data.periodoDesde < contrato.fechaInicio ||
        data.fecha > todayIso() ||
        (previa && data.periodoDesde <= previa.periodoHasta)
      ) {
        throw new UnprocessableEntityException({
          code: 'SUB_MEASUREMENT_PERIOD_INVALID',
          message:
            'El periodo debe estar dentro de la ejecución y ser posterior al último certificado',
        });
      }
      await this.contabilidad.exigirPeriodoAbiertoEnTx(
        tx,
        contrato.companyId,
        data.periodoHasta,
      );
      const medida = await this.medicion.preparar(tx, contrato, data);
      const importeOrigen = fromCents(
        toCents(this.anteriorAOrigen(previas)) + medida.base,
      );
      const cert = await this.crearCertificacion(
        tx,
        contrato,
        { ...data, importeOrigen },
        previas,
      );
      await this.medicion.guardar(tx, contrato, cert.id, medida);
      return {
        ...(await this.medicion.dto(tx, contrato.companyId, cert.id))!,
        certificacion: await this.dto(tx, cert),
      };
    });
  }

  async create(
    contratoId: string,
    input: CertSubcontrataCreateInput,
  ): Promise<CertSubcontrataDto> {
    const data = certSubcontrataCreateSchema.parse(input);
    return this.dbs.db.transaction(async (tx) => {
      const contrato = await this.contrato(tx, contratoId, true);
      const previas = await this.exigirPuedeCrear(tx, contrato);
      return this.dto(
        tx,
        await this.crearCertificacion(tx, contrato, data, previas),
      );
    });
  }

  private exigirContratoActivo(contrato: ContratoSubcontrata) {
    if (contrato.status !== 'activo') {
      throw new ConflictException({
        code: 'SUBCONTRACT_NOT_ACTIVE',
        message: 'Solo se certifica sobre contratos de subcontrata activos',
      });
    }
  }

  private async exigirPuedeCrear(tx: Tx, contrato: ContratoSubcontrata) {
    this.exigirContratoActivo(contrato);
    const previas = await this.certsDelContrato(tx, contrato.id);
    if (previas.some((c) => c.status === 'borrador')) {
      throw new ConflictException({
        code: 'SUBCONTRACT_CERT_DRAFT_EXISTS',
        message:
          'El contrato ya tiene una certificación en borrador: apruébala o elimínala antes de crear otra',
      });
    }
    return previas;
  }

  private async crearCertificacion(
    tx: Tx,
    contrato: ContratoSubcontrata,
    data: CertSubcontrataCreateInput,
    previas: CertificacionSubcontrata[],
  ) {
    const companyId = contrato.companyId;
    const contratoId = contrato.id;
    const importes = calcular(
      contrato,
      data.importeOrigen,
      this.anteriorAOrigen(previas),
    );
    const numero = previas.reduce((m, c) => Math.max(m, c.numero), 0) + 1;
    const [creada] = await tx
      .insert(certificacionesSubcontrata)
      .values({
        companyId,
        contratoId,
        numero,
        fecha: data.fecha,
        periodoDesde: data.periodoDesde,
        periodoHasta: data.periodoHasta,
        importeOrigen: importes.importeOrigen,
        importeAnterior: importes.importeAnterior,
        importePeriodo: importes.importePeriodo,
        retencionPct: importes.retencionPct,
        retencionImporte: importes.retencionImporte,
        importeLiquido: importes.importeLiquido,
        notas: data.notas ?? null,
      })
      .returning();
    await this.audit.registrar(tx, {
      entityType: 'cert_subcontrata',
      entityId: creada.id,
      action: 'create',
      newData: instantanea(creada),
    });
    return creada;
  }

  async update(
    id: string,
    input: CertSubcontrataUpdateInput,
    versionEsperada?: number,
  ): Promise<CertSubcontrataDto> {
    const data = certSubcontrataUpdateSchema.parse(input);
    return this.dbs.db.transaction(async (tx) => {
      const { contrato, cert } = await this.bloquear(tx, id);
      verificarVersion(cert.version, versionEsperada);
      if (await this.medicion.fila(tx, contrato.companyId, id)) {
        throw new ConflictException({
          code: 'SUB_MEASUREMENT_IMMUTABLE',
          message: 'Anula el borrador medido y vuelve a medir para corregirlo',
        });
      }
      if (cert.status !== 'borrador') {
        throw new ConflictException({
          code: 'SUBCONTRACT_CERT_NOT_DRAFT',
          message: 'Solo se editan certificaciones en borrador',
        });
      }
      const periodoDesde = data.periodoDesde ?? cert.periodoDesde;
      const periodoHasta = data.periodoHasta ?? cert.periodoHasta;
      if (periodoDesde > periodoHasta) {
        throw new UnprocessableEntityException({
          code: 'SUBCONTRACT_PERIOD_INVALID',
          message: 'El inicio del periodo no puede ser posterior al final',
        });
      }
      const previas = await this.certsDelContrato(tx, cert.contratoId);
      const importes = calcular(
        contrato,
        data.importeOrigen ?? Number(cert.importeOrigen),
        this.anteriorAOrigen(previas),
      );
      const { pctEjecutado: _pct, ...columnas } = importes;
      const [editada] = await tx
        .update(certificacionesSubcontrata)
        .set({
          ...columnas,
          ...(data.fecha !== undefined && { fecha: data.fecha }),
          periodoDesde,
          periodoHasta,
          ...(data.notas !== undefined && { notas: data.notas ?? null }),
          updatedAt: new Date(),
          version: incrementarVersion(certificacionesSubcontrata),
        })
        .where(
          and(
            eq(certificacionesSubcontrata.id, id),
            condicionVersion(certificacionesSubcontrata, versionEsperada),
          ),
        )
        .returning();
      if (!editada) {
        await falloActualizacion(
          tx,
          certificacionesSubcontrata,
          id,
          versionEsperada,
          () =>
            new ConflictException({
              code: 'VERSION_CONFLICT',
              message: 'La certificación ha cambiado: recarga',
            }),
          'Certificación no encontrada',
        );
      }
      await this.aprobaciones.invalidarSiProcede(tx, {
        operacion: 'certificacion_subcontrata',
        entidadId: id,
        importeNuevo: columnas.importePeriodo,
        motivo: 'Certificación modificada',
      });
      await this.audit.registrar(tx, {
        entityType: 'cert_subcontrata',
        entityId: id,
        action: 'update',
        oldData: instantanea(cert),
        newData: instantanea(editada),
      });
      return this.dto(tx, editada);
    });
  }

  async remove(id: string, versionEsperada?: number): Promise<void> {
    await this.dbs.db.transaction(async (tx) => {
      const { cert } = await this.bloquear(tx, id);
      verificarVersion(cert.version, versionEsperada);
      if (cert.status !== 'borrador') {
        throw new ConflictException({
          code: 'SUBCONTRACT_CERT_NOT_DRAFT',
          message:
            'Solo se eliminan certificaciones en borrador: una aprobada se anula',
        });
      }
      await tx
        .update(certificacionesSubcontrata)
        .set({
          deletedAt: new Date(),
          updatedAt: new Date(),
          version: incrementarVersion(certificacionesSubcontrata),
        })
        .where(eq(certificacionesSubcontrata.id, id));
      await this.audit.registrar(tx, {
        entityType: 'cert_subcontrata',
        entityId: id,
        action: 'delete',
        oldData: instantanea(cert),
      });
    });
  }

  /**
   * borrador → aprobada. Recalcula con el contrato vigente (importe y % de
   * garantía pueden haber cambiado desde el borrador), exige que la
   * subcontrata esté apta por PRL y actualiza la producción ejecutada del
   * contrato.
   */
  async aprobar(
    id: string,
    versionEsperada?: number,
  ): Promise<CertSubcontrataDto> {
    return this.dbs.db.transaction(async (tx) => {
      const { contrato, cert } = await this.bloquear(tx, id, true);
      const medida = await this.medicion.fila(tx, contrato.companyId, id);
      if (medida) exigirVersionMedida(versionEsperada);
      verificarVersion(cert.version, versionEsperada);
      if (cert.status !== 'borrador') {
        throw new ConflictException({
          code: 'SUBCONTRACT_CERT_NOT_DRAFT',
          message: 'Solo se aprueban certificaciones en borrador',
        });
      }
      await this.exigirAptaPrl(contrato, 'aprobar la certificación');
      // Fase 27: control PRL/CAE configurable en la ejecución y al certificar.
      const ctl = await this.laboral.controlCertificacion(tx, {
        companyId: contrato.companyId,
        projectId: contrato.proyectoId,
        proveedorId: contrato.proveedorId,
        fechas: fechasControlCertificacion(cert),
        certId: id,
      });
      await this.aprobaciones.exigir(tx, 'certificacion_subcontrata', id);
      if (medida) {
        this.exigirContratoActivo(contrato);
        await this.contabilidad.exigirPeriodoAbiertoEnTx(
          tx,
          contrato.companyId,
          cert.periodoHasta,
        );
        await this.contabilidad.exigirPeriodoAbiertoEnTx(
          tx,
          contrato.companyId,
          cert.fecha,
        );
        await this.medicion.validarFuentes(tx, contrato, id);
        await this.edt.validarAprobacion(tx, contrato, cert);
        await this.medicion.aplicarAcopios(tx, contrato, id);
      }
      const previas = await this.certsDelContrato(tx, cert.contratoId);
      const { pctEjecutado, ...columnas } = calcular(
        contrato,
        Number(cert.importeOrigen),
        this.anteriorAOrigen(previas),
      );
      const aprobada = await cambiarEstado(
        tx,
        certificacionesSubcontrata,
        'cert_subcontrata',
        id,
        'borrador',
        'aprobada',
        { ...columnas, aprobadaAt: new Date() },
        versionEsperada,
      );
      await this.fijarEjecutado(
        tx,
        contrato,
        columnas.importeOrigen,
        pctEjecutado,
      );
      // Fase 27: las horas aprobadas del período quedan certificadas.
      const vinculo = await this.laboral.vincularPartesCertificacion(tx, {
        companyId: contrato.companyId,
        projectId: contrato.proyectoId,
        proveedorId: contrato.proveedorId,
        periodoDesde: cert.periodoDesde,
        periodoHasta: cert.periodoHasta,
        certId: id,
      });
      const entradas: EntradaAuditoria[] = [
        {
          entityType: 'cert_subcontrata',
          entityId: id,
          action: 'update',
          oldData: instantanea(cert),
          newData: instantanea(aprobada),
          meta: {
            accion: 'aprobar',
            // Fase 27: solo si hubo control o vínculo (el meta histórico no cambia).
            ...((ctl.modo !== 'ninguno' || vinculo.ids.length > 0) && {
              controlPrlCae: ctl.control.estado,
              modoControlPrlCae: ctl.modo,
              partesVinculados: vinculo.ids.length,
            }),
          },
        },
        ...vinculo.entradas,
      ];
      if (ctl.alerta)
        entradas.push(await this.laboral.insertarAlerta(tx, ctl.alerta));
      await this.audit.registrar(tx, entradas);
      return this.dto(tx, aprobada);
    });
  }

  /** aprobada → pagada. Se vuelve a exigir PRL: es el momento del dinero. */
  async pagar(
    id: string,
    input: CertSubcontrataPagarInput,
    versionEsperada?: number,
  ): Promise<CertSubcontrataDto> {
    const { fechaPago } = certSubcontrataPagarSchema.parse(input);
    return this.dbs.db.transaction(async (tx) => {
      const { contrato, cert } = await this.bloquear(tx, id);
      verificarVersion(cert.version, versionEsperada);
      if (await this.medicion.fila(tx, contrato.companyId, id)) {
        exigirVersionMedida(versionEsperada);
        const factura = await this.facturaActiva(tx, id);
        if (!factura || factura.status !== 'pagada')
          throw new ConflictException({
            code: 'SUB_MEASUREMENT_PAYMENT_PENDING',
            message: 'Liquida la factura y su retención desde tesorería',
          });
      }
      if (fechaPago < cert.fecha) {
        throw new UnprocessableEntityException({
          code: 'SUBCONTRACT_PAYMENT_DATE_INVALID',
          message:
            'La fecha de pago no puede ser anterior a la de la certificación',
        });
      }
      await this.exigirAptaPrl(contrato, 'pagar la certificación');
      const pagada = await cambiarEstado(
        tx,
        certificacionesSubcontrata,
        'cert_subcontrata',
        id,
        cert.status as CertSubcontrataStatus,
        'pagada',
        { fechaPago },
        versionEsperada,
      );
      await this.audit.registrar(tx, {
        entityType: 'cert_subcontrata',
        entityId: id,
        action: 'update',
        oldData: { status: cert.status },
        newData: { status: 'pagada', fechaPago },
        meta: { accion: 'pagar', importeLiquido: Number(cert.importeLiquido) },
      });
      return this.dto(tx, pagada);
    });
  }

  /**
   * borrador | aprobada → anulada. Una aprobada solo se anula si es la
   * ÚLTIMA vigente (las posteriores se calcularon sobre su a origen), si no
   * hay un borrador pendiente encima y si lo ya devuelto de garantía no
   * supera lo que quedaría retenido.
   */
  async anular(
    id: string,
    input: CertSubcontrataAnularInput,
    versionEsperada?: number,
  ): Promise<CertSubcontrataDto> {
    const { motivo } = certSubcontrataAnularSchema.parse(input);
    return this.dbs.db.transaction(async (tx) => {
      const { contrato, cert } = await this.bloquear(tx, id, true);
      const medida = await this.medicion.fila(tx, contrato.companyId, id);
      if (medida) exigirVersionMedida(versionEsperada);
      verificarVersion(cert.version, versionEsperada);
      const de = cert.status as CertSubcontrataStatus;
      const resto = (await this.certsDelContrato(tx, cert.contratoId)).filter(
        (c) => c.id !== id,
      );
      const factura = await this.facturaActiva(tx, id);
      if (factura && !medida) {
        throw new ConflictException({
          code: 'SUBCONTRACT_CERT_HAS_INVOICE',
          message: `La certificación tiene la factura de compra ${factura.invoiceNumber}: anúlala o rectifícala antes de anular la certificación`,
        });
      }
      if (de === 'aprobada') {
        if (
          resto.some((c) => c.numero > cert.numero && c.status !== 'anulada')
        ) {
          throw new ConflictException({
            code: 'SUBCONTRACT_CERT_NOT_LAST',
            message:
              'Solo se anula la última certificación del contrato: hay certificaciones posteriores',
          });
        }
        const quedaRetenido = resumenRetencionGarantia(
          resto
            .filter((c) =>
              esCertSubcontrataVigente(c.status as CertSubcontrataStatus),
            )
            .map((c) => Number(c.retencionImporte)),
          await this.devueltoDelContrato(tx, cert.contratoId),
        );
        if (quedaRetenido.pendiente < 0) {
          throw new ConflictException({
            code: 'SUBCONTRACT_GUARANTEE_OVER_RELEASED',
            message:
              'No se puede anular: ya se ha devuelto más garantía de la que quedaría retenida',
          });
        }
      }
      if (medida && de === 'aprobada') {
        await this.contabilidad.exigirPeriodoAbiertoEnTx(
          tx,
          contrato.companyId,
          cert.periodoHasta,
        );
        await this.contabilidad.exigirPeriodoAbiertoEnTx(
          tx,
          contrato.companyId,
          cert.fecha,
        );
        if (factura)
          await this.invoices.anularMedidaEnTx(
            tx,
            contrato.companyId,
            factura.id,
            motivo,
          );
        await this.medicion.aplicarAcopios(tx, contrato, id, true);
      }
      const anulada = await cambiarEstado(
        tx,
        certificacionesSubcontrata,
        'cert_subcontrata',
        id,
        de,
        'anulada',
        { anuladaAt: new Date(), motivoAnulacion: motivo },
        versionEsperada,
      );
      if (de === 'aprobada') {
        const origen = this.anteriorAOrigen(resto);
        const total = Number(contrato.importeTotal);
        await this.fijarEjecutado(
          tx,
          contrato,
          origen.toFixed(2),
          total > 0 ? Math.round((origen / total) * 10000) / 100 : 0,
        );
      }
      // Fase 27: las horas vuelven a quedar pendientes de certificar.
      const desvinculados = await this.laboral.desvincularPartesCertificacion(
        tx,
        contrato.companyId,
        id,
      );
      await this.audit.registrar(tx, [
        {
          entityType: 'cert_subcontrata',
          entityId: id,
          action: 'update',
          oldData: { status: de },
          newData: { status: 'anulada' },
          meta: {
            accion: 'anular',
            motivo,
            ...(desvinculados.length > 0 && {
              partesDesvinculados: desvinculados.length,
            }),
          },
        },
        ...desvinculados,
      ]);
      return this.dto(tx, anulada);
    });
  }

  /* ─────────────── Fase 27: actividad laboral ─────────────── */

  /**
   * Contraste de la certificación con las horas del personal de la
   * subcontrata en su período: vinculadas (aprobada/pagada) o candidatas
   * (borrador), pendientes de aprobar, coste informativo (no se suma a la
   * obra), precio hora implícito y estado PRL/CAE en las fechas de control.
   * Solo lectura: no muta nada.
   */
  async actividadLaboral(id: string): Promise<ActividadLaboralCertDto> {
    const cert = await this.cert(this.dbs.db, id);
    const contrato = await this.contrato(this.dbs.db, cert.contratoId);
    const companyId = contrato.companyId;
    const partes = await this.laboral.partesImputables(this.dbs.db, companyId, {
      projectId: contrato.proyectoId,
      proveedorId: contrato.proveedorId,
      desde: cert.periodoDesde,
      hasta: cert.periodoHasta,
    });
    const vinculados = partes.filter((p) => p.certSubcontrataId === id);
    const candidatos = seleccionarPartesCertificables(partes, {
      proveedorId: contrato.proveedorId,
      periodoDesde: cert.periodoDesde,
      periodoHasta: cert.periodoHasta,
    });
    const base = cert.status === 'borrador' ? candidatos : vinculados;
    const pendientes = partes.filter((p) => !p.aprobado);
    const sumaH = (xs: readonly ParteImputable[]) =>
      xs.reduce((a, p) => a + centesimasParte(p), 0n);
    const sumaC = (xs: readonly ParteImputable[]) =>
      xs.reduce((a, p) => a + toCents(p.totalCost), 0n);
    const horas = sumaH(base);
    const coste = sumaC(base);
    const importePeriodo = toCents(cert.importePeriodo);
    const validacion = validarActividadCertificacion({
      importePeriodoCentimos: importePeriodo,
      centesimasAprobadas: horas,
      costePartesCentimos: coste,
      partesPendientes: pendientes.length,
    });
    const porTrabajador = new Map<
      string,
      { nombre: string | null; c: bigint }
    >();
    for (const p of base) {
      const k = p.trabajadorId ?? p.id;
      const prev = porTrabajador.get(k) ?? {
        nombre: p.trabajadorNombre ?? null,
        c: 0n,
      };
      porTrabajador.set(k, { ...prev, c: prev.c + centesimasParte(p) });
    }
    const ctl = await this.laboral.evaluacionCertificacion(this.dbs.db, {
      companyId,
      projectId: contrato.proyectoId,
      proveedorId: contrato.proveedorId,
      fechas: fechasControlCertificacion(cert),
    });
    return {
      certificacionId: id,
      contratoId: contrato.id,
      projectId: contrato.proyectoId,
      proveedorId: contrato.proveedorId,
      periodoDesde: cert.periodoDesde,
      periodoHasta: cert.periodoHasta,
      estadoCertificacion: cert.status,
      importePeriodo: fromCents(importePeriodo),
      partesVinculados: vinculados.length,
      partesCandidatos: candidatos.length,
      horasAprobadas: centesimasAHoras(horas),
      horasPendientes: centesimasAHoras(sumaH(pendientes)),
      partesPendientes: pendientes.length,
      costeInformativo: fromCents(coste),
      precioHoraImplicito:
        validacion.precioHoraImplicitoCentimos === null
          ? null
          : fromCents(validacion.precioHoraImplicitoCentimos),
      trabajadores: [...porTrabajador.entries()].map(([k, v]) => ({
        trabajadorId: k,
        nombre: v.nombre,
        horas: centesimasAHoras(v.c),
      })),
      modoControl: ctl.modo,
      control: ctl.control,
      avisos: validacion.avisos,
    };
  }

  /* ─────────────────── factura de compra ─────────────────── */

  /**
   * Registra la factura de compra del subcontratista a partir de una
   * certificación aprobada (o pagada) y la aprueba en la misma transacción.
   *
   * - Base = periodo certificado; retención = la de la certificación (mismo
   *   cálculo en céntimos: se comprueba que coinciden); imputación a la obra
   *   del contrato. Número y fecha son los de la factura del subcontratista.
   * - La certificación es el documento de conformidad: sustituye al cruce
   *   con albaranes (`InvoicesService.aprobarEnTx`).
   * - Homologación del contacto y PRL de la subcontrata se exigen antes,
   *   igual que al aprobar cualquier compra.
   * - Una sola factura viva por certificación (también índice único parcial).
   * - La versión de la certificación sube: es una mutación de su estado.
   */
  async facturar(
    id: string,
    input: FacturarCertificacionMedidaInput,
    versionEsperada?: number,
  ): Promise<CertSubcontrataDto> {
    const data = facturarCertificacionMedidaSchema.parse(input);
    const previa = await this.cert(this.dbs.db, id);
    const medida = await this.medicion.fila(this.dbs.db, previa.companyId, id);
    if (medida) exigirVersionMedida(versionEsperada);
    if (!medida && (data.autofactura || data.aval))
      throw new UnprocessableEntityException({
        code: 'SUB_MEASUREMENT_REQUIRED',
        message:
          'La autofactura o el aval integrado requieren una certificación medida',
      });
    if (
      medida &&
      (data.issueDate < previa.fecha ||
        data.issueDate > todayIso() ||
        (data.autofactura &&
          data.autofactura.fechaAcuerdo >= previa.periodoDesde))
    ) {
      throw new UnprocessableEntityException({
        code: 'SUB_MEASUREMENT_INVOICE_DATE_INVALID',
        message:
          'La factura debe fecharse desde la certificación y el acuerdo de autofactura debe preceder al periodo',
      });
    }
    verificarVersion(previa.version, versionEsperada);
    const contrato = await this.contrato(this.dbs.db, previa.contratoId);
    this.exigirFacturable(previa, await this.facturaActiva(this.dbs.db, id));

    const [proveedor] = await this.dbs.db
      .select({
        contactId: proveedores.contactId,
        razonSocial: proveedores.razonSocial,
      })
      .from(proveedores)
      .where(
        and(
          eq(proveedores.id, contrato.proveedorId),
          eq(proveedores.companyId, contrato.companyId),
        ),
      );
    if (!proveedor?.contactId) {
      throw new ConflictException({
        code: 'SUBCONTRACT_NO_CONTACT',
        message: `La subcontrata «${proveedor?.razonSocial ?? contrato.proveedorId}» no tiene contacto vinculado: enlaza su ficha con un contacto antes de registrar facturas`,
      });
    }
    const accion = 'registrar la factura de compra';
    await this.compliance.assertCanTransact(proveedor.contactId, accion);
    await this.proveedores.assertAptoParaPago(proveedor.contactId, accion);

    const [obra] = await this.dbs.db
      .select({ code: projects.code })
      .from(projects)
      .where(eq(projects.id, contrato.proyectoId));
    const lineasMedidas = await this.medicion.lineasFactura(
      this.dbs.db,
      contrato.companyId,
      id,
      contrato.proyectoId,
      data.vatPct,
    );
    const prep = await this.invoices.prepararCreacion({
      kind: 'compra',
      contactId: proveedor.contactId,
      invoiceNumber: data.invoiceNumber,
      issueDate: data.issueDate,
      dueDate: data.dueDate ?? null,
      isp: data.isp,
      retentionPct: Number(previa.retencionPct),
      retentionReleaseDate: data.retentionReleaseDate ?? null,
      notes: `${data.autofactura ? 'Facturación por el destinatario. ' : ''}Generada desde la certificación de subcontrata nº ${previa.numero} del contrato ${contrato.numeroContrato}`,
      lines: lineasMedidas ?? [
        {
          description:
            `Certificación nº ${previa.numero} — contrato ${contrato.numeroContrato}` +
            `${obra ? ` (obra ${obra.code})` : ''}: ` +
            `periodo ${previa.periodoDesde} a ${previa.periodoHasta}; ` +
            `a origen ${Number(previa.importeOrigen).toFixed(2)} €, ` +
            `anterior ${Number(previa.importeAnterior).toFixed(2)} €`,
          baseAmount: Number(previa.importePeriodo),
          vatPct: data.vatPct,
          projectId: contrato.proyectoId,
        },
      ],
      deliveryNoteIds: [],
    });
    // Mismo cálculo en céntimos a ambos lados: si no cuadra, algo se ha
    // desviado y no se registra una factura que contradiga la certificación.
    if (
      Math.round(prep.amounts.retentionAmount * 100) !==
      Math.round(Number(previa.retencionImporte) * 100)
    ) {
      throw new ConflictException({
        code: 'SUBCONTRACT_RETENTION_MISMATCH',
        message: `La retención calculada para la factura (${prep.amounts.retentionAmount.toFixed(2)} €) no coincide con la de la certificación (${Number(previa.retencionImporte).toFixed(2)} €)`,
      });
    }

    return this.dbs.db.transaction(async (tx) => {
      const { cert } = await this.bloquear(tx, id);
      verificarVersion(cert.version, versionEsperada);
      this.exigirFacturable(cert, await this.facturaActiva(tx, id));

      const factura = await this.invoices.crearEnTx(
        tx,
        prep.companyId,
        prep.data,
        prep.amounts,
        undefined,
        { certSubcontrataId: id },
      );
      await this.invoices.aprobarEnTx(tx, factura, prep.contact);
      if (medida) {
        const asiento = await this.contabilidad.contabilizarFacturaMedidaEnTx(
          tx,
          contrato.companyId,
          factura.id,
        );
        let liberacionId: string | null = null;
        if (data.aval) {
          const retenciones = await tx
            .select({ id: paymentMilestones.id })
            .from(paymentMilestones)
            .where(
              and(
                eq(paymentMilestones.companyId, contrato.companyId),
                eq(paymentMilestones.invoiceId, factura.id),
                eq(paymentMilestones.kind, 'retencion'),
              ),
            );
          if (!retenciones.length)
            throw new UnprocessableEntityException({
              code: 'SUB_MEASUREMENT_NO_RETENTION',
              message: 'La factura no tiene retención sustituible por aval',
            });
          liberacionId = await this.projectSystem.liberarEnTx(
            tx,
            contrato.proyectoId,
            {
              tipo: 'aval',
              avalId: data.aval.avalId,
              motivo: data.aval.motivo,
              fecha: data.issueDate,
              vencimientoIds: retenciones.map((r) => r.id),
            },
          );
        }
        const cierre = {
          facturaId: factura.id,
          asientoId: asiento.id,
          liberacionId,
          autofactura: data.autofactura ?? null,
        };
        await tx
          .update(medicionesSubcontrata)
          .set(cierre)
          .where(
            and(
              eq(medicionesSubcontrata.certId, id),
              eq(medicionesSubcontrata.companyId, contrato.companyId),
            ),
          );
        await this.audit.registrar(tx, {
          entityType: 'medicion_subcontrata',
          entityId: id,
          action: 'update',
          oldData: {
            facturaId: medida.facturaId,
            asientoId: medida.asientoId,
            liberacionId: medida.liberacionId,
          },
          newData: cierre,
        });
      }
      const [actualizada] = await tx
        .update(certificacionesSubcontrata)
        .set({
          updatedAt: new Date(),
          version: incrementarVersion(certificacionesSubcontrata),
        })
        .where(
          and(
            eq(certificacionesSubcontrata.id, id),
            condicionVersion(certificacionesSubcontrata, versionEsperada),
          ),
        )
        .returning();
      if (!actualizada) {
        await falloActualizacion(
          tx,
          certificacionesSubcontrata,
          id,
          versionEsperada,
          () =>
            new ConflictException({
              code: 'VERSION_CONFLICT',
              message: 'La certificación ha cambiado: recarga',
            }),
          'Certificación no encontrada',
        );
      }
      await this.audit.registrar(tx, [
        {
          entityType: 'invoice',
          entityId: factura.id,
          action: 'create',
          newData: {
            invoiceId: factura.id,
            kind: 'compra',
            status: 'borrador',
            certSubcontrataId: id,
            baseAmount: prep.amounts.baseAmount,
            retentionAmount: prep.amounts.retentionAmount,
            totalAmount: prep.amounts.totalAmount,
          },
        },
        {
          entityType: 'invoice',
          entityId: factura.id,
          action: 'update',
          newData: { status: 'aprobada' },
        },
        {
          entityType: 'cert_subcontrata',
          entityId: id,
          action: 'update',
          newData: { facturaCompraId: factura.id },
          meta: { accion: 'facturar', invoiceNumber: data.invoiceNumber },
        },
      ]);
      return this.dto(tx, actualizada);
    });
  }

  private exigirFacturable(
    cert: CertificacionSubcontrata,
    factura: FacturaCompraEnlaceDto | null,
  ): void {
    const motivo = motivoNoFacturableCertSubcontrata({
      status: cert.status as CertSubcontrataStatus,
      numero: cert.numero,
      retencionPct: Number(cert.retencionPct),
      facturaCompra: factura,
    });
    if (!motivo) return;
    // Estado y duplicado son conflictos (409); la retención fuera de rango
    // es un dato que la factura no admite (422).
    const soloRetencion =
      CERT_SUBCONTRATA_FACTURABLES.includes(
        cert.status as CertSubcontrataStatus,
      ) &&
      !factura &&
      Number(cert.retencionPct) > RETENCION_MAXIMA_FACTURA_PCT;
    if (soloRetencion)
      throw new UnprocessableEntityException({
        code: 'SUBCONTRACT_RETENTION_NOT_INVOICEABLE',
        message: motivo,
      });
    throw new ConflictException({
      code: 'SUBCONTRACT_CERT_NOT_INVOICEABLE',
      message: motivo,
    });
  }

  /* ─────────────────────── garantía ─────────────────────── */

  async retenciones(contratoId: string): Promise<RetencionGarantiaDto> {
    const db = this.dbs.db;
    await this.contrato(db, contratoId);
    const certs = await this.certsDelContrato(db, contratoId);
    const devoluciones = await db
      .select()
      .from(devolucionesGarantiaSubcontrata)
      .where(
        and(
          eq(
            devolucionesGarantiaSubcontrata.companyId,
            this.dbs.getCompanyId(),
          ),
          eq(devolucionesGarantiaSubcontrata.contratoId, contratoId),
        ),
      )
      .orderBy(desc(devolucionesGarantiaSubcontrata.fecha));
    const saldo = resumenRetencionGarantia(
      certs
        .filter((c) =>
          esCertSubcontrataVigente(c.status as CertSubcontrataStatus),
        )
        .map((c) => Number(c.retencionImporte)),
      devoluciones.map((d) => Number(d.importe)),
    );
    return {
      contratoId,
      ...saldo,
      devoluciones: devoluciones.map((d): DevolucionGarantiaDto => ({
        id: d.id,
        contratoId: d.contratoId,
        fecha: d.fecha,
        importe: Number(d.importe),
        motivo: d.motivo,
        createdAt: d.createdAt.toISOString(),
      })),
    };
  }

  /**
   * Devuelve (total o parcialmente) la garantía retenida. Solo con el
   * contrato completado: la garantía cubre la obra ya terminada.
   */
  async devolverGarantia(
    contratoId: string,
    input: DevolucionGarantiaCreateInput,
  ): Promise<RetencionGarantiaDto> {
    const data = devolucionGarantiaCreateSchema.parse(input);
    const { companyId, userId } = this.dbs.getContext();
    await this.dbs.db.transaction(async (tx) => {
      const contrato = await this.contrato(tx, contratoId, true);
      if (contrato.status !== 'completado') {
        throw new ConflictException({
          code: 'SUBCONTRACT_GUARANTEE_NOT_RELEASABLE',
          message:
            'La garantía solo se devuelve con el contrato de subcontrata completado',
        });
      }
      const certs = await this.certsDelContrato(tx, contratoId);
      const saldo = resumenRetencionGarantia(
        certs
          .filter((c) =>
            esCertSubcontrataVigente(c.status as CertSubcontrataStatus),
          )
          .map((c) => Number(c.retencionImporte)),
        await this.devueltoDelContrato(tx, contratoId),
      );
      const motivo = motivoDevolucionInvalida(data.importe, saldo.pendiente);
      if (motivo)
        throw new UnprocessableEntityException({
          code: 'SUBCONTRACT_GUARANTEE_AMOUNT_INVALID',
          message: motivo,
        });
      const [devolucion] = await tx
        .insert(devolucionesGarantiaSubcontrata)
        .values({
          companyId,
          contratoId,
          fecha: data.fecha,
          importe: data.importe.toFixed(2),
          motivo: data.motivo,
          createdBy: userId,
        })
        .returning();
      await this.audit.registrar(tx, {
        entityType: 'devolucion_garantia',
        entityId: devolucion.id,
        action: 'create',
        newData: {
          contratoId,
          fecha: data.fecha,
          importe: data.importe,
          motivo: data.motivo,
        },
        meta: { pendienteAntes: saldo.pendiente },
      });
    });
    return this.retenciones(contratoId);
  }

  /* ─────────────────────── auxiliares ─────────────────────── */

  /** Contrato de la empresa (y de una obra accesible para el rol obra); 404 si no. */
  private async contrato(
    db: DbOrTx,
    id: string,
    paraActualizar = false,
  ): Promise<ContratoSubcontrata> {
    const consulta = db
      .select()
      .from(contratosSubcontrata)
      .where(
        and(
          eq(contratosSubcontrata.id, id),
          eq(contratosSubcontrata.companyId, this.dbs.getCompanyId()),
          isNull(contratosSubcontrata.deletedAt),
        ),
      );
    const [fila] = paraActualizar
      ? await consulta.for('update')
      : await consulta;
    const obras = fila ? await this.dbs.getObrasAccesibles(db) : null;
    if (!fila || (obras !== null && !obras.includes(fila.proyectoId))) {
      throw new NotFoundException({
        code: 'SUBCONTRACT_NOT_FOUND',
        message: 'Contrato de subcontrata no encontrado',
      });
    }
    return fila;
  }

  private async cert(
    db: DbOrTx,
    id: string,
    paraActualizar = false,
  ): Promise<CertificacionSubcontrata> {
    const consulta = db
      .select()
      .from(certificacionesSubcontrata)
      .where(
        and(
          eq(certificacionesSubcontrata.id, id),
          eq(certificacionesSubcontrata.companyId, this.dbs.getCompanyId()),
          isNull(certificacionesSubcontrata.deletedAt),
        ),
      );
    const [fila] = paraActualizar
      ? await consulta.for('update')
      : await consulta;
    if (!fila)
      throw new NotFoundException({
        code: 'SUBCONTRACT_CERT_NOT_FOUND',
        message: 'Certificación no encontrada',
      });
    return fila;
  }

  /** Facturas de compra vivas (ni anuladas ni rectificadas) de las certificaciones dadas. */
  private async facturasActivas(
    db: DbOrTx,
    certIds: string[],
  ): Promise<Map<string, FacturaCompraEnlaceDto>> {
    const mapa = new Map<string, FacturaCompraEnlaceDto>();
    if (certIds.length === 0) return mapa;
    const filas = await db
      .select({
        id: invoices.id,
        certSubcontrataId: invoices.certSubcontrataId,
        invoiceNumber: invoices.invoiceNumber,
        status: invoices.status,
        baseAmount: invoices.baseAmount,
        totalAmount: invoices.totalAmount,
        retentionAmount: invoices.retentionAmount,
      })
      .from(invoices)
      .where(
        and(
          eq(invoices.companyId, this.dbs.getCompanyId()),
          inArray(invoices.certSubcontrataId, certIds),
          isNull(invoices.deletedAt),
          notInArray(invoices.status, ['anulada', 'rectificada']),
        ),
      );
    for (const f of filas) {
      mapa.set(f.certSubcontrataId as string, {
        id: f.id,
        invoiceNumber: f.invoiceNumber,
        status: f.status,
        baseAmount: Number(f.baseAmount),
        totalAmount: Number(f.totalAmount),
        retentionAmount: Number(f.retentionAmount),
      });
    }
    return mapa;
  }

  private async facturaActiva(
    db: DbOrTx,
    certId: string,
  ): Promise<FacturaCompraEnlaceDto | null> {
    return (await this.facturasActivas(db, [certId])).get(certId) ?? null;
  }

  private async dtos(
    db: DbOrTx,
    filas: CertificacionSubcontrata[],
  ): Promise<CertSubcontrataDto[]> {
    if (!filas.length) return [];
    const ids = filas.map((f) => f.id);
    const facturas = await this.facturasActivas(db, ids);
    const medidas = await db
      .select({ id: medicionesSubcontrata.certId })
      .from(medicionesSubcontrata)
      .where(
        and(
          eq(medicionesSubcontrata.companyId, this.dbs.getCompanyId()),
          inArray(medicionesSubcontrata.certId, ids),
        ),
      );
    const idsMedidos = new Set(medidas.map((m) => m.id));
    return filas.map((f) => ({
      ...aDto(f, facturas.get(f.id) ?? null),
      ...(idsMedidos.has(f.id) && { medida: true as const }),
    }));
  }

  private async dto(
    db: DbOrTx,
    fila: CertificacionSubcontrata,
  ): Promise<CertSubcontrataDto> {
    return (await this.dtos(db, [fila]))[0];
  }

  /** Orden común con la activación del presupuesto y entre contratos de una obra. */
  private async bloquearContratoEdt(tx: Tx, id: string) {
    const contrato = await this.contrato(tx, id);
    await exigirObraAccesible(this.dbs, contrato.proyectoId, {
      tx,
      bloquear: true,
    });
    const bloqueado = await this.contrato(tx, id, true);
    await tx
      .select({ id: budgets.id })
      .from(budgets)
      .where(
        and(
          eq(budgets.companyId, bloqueado.companyId),
          eq(budgets.projectId, bloqueado.proyectoId),
          eq(budgets.status, 'activo'),
          isNull(budgets.deletedAt),
        ),
      )
      .orderBy(budgets.id)
      .for('share');
    return bloqueado;
  }

  /** Las escrituras de EDT toman primero la obra y después el contrato y la certificación. */
  private async bloquear(tx: Tx, id: string, bloquearObra = false) {
    const previa = await this.cert(tx, id);
    const contrato = bloquearObra
      ? await this.bloquearContratoEdt(tx, previa.contratoId)
      : await this.contrato(tx, previa.contratoId, true);
    const cert = await this.cert(tx, id, true);
    return { contrato, cert };
  }

  private certsDelContrato(
    db: DbOrTx,
    contratoId: string,
  ): Promise<CertificacionSubcontrata[]> {
    return db
      .select()
      .from(certificacionesSubcontrata)
      .where(
        and(
          eq(certificacionesSubcontrata.companyId, this.dbs.getCompanyId()),
          eq(certificacionesSubcontrata.contratoId, contratoId),
          isNull(certificacionesSubcontrata.deletedAt),
        ),
      )
      .orderBy(asc(certificacionesSubcontrata.numero));
  }

  /** A origen de la última certificación vigente (0 si no hay ninguna). */
  private anteriorAOrigen(certs: CertificacionSubcontrata[]): number {
    const vigentes = certs
      .filter((c) =>
        CERT_SUBCONTRATA_VIGENTES.includes(c.status as CertSubcontrataStatus),
      )
      .sort((a, b) => b.numero - a.numero);
    return vigentes.length ? Number(vigentes[0].importeOrigen) : 0;
  }

  private async devueltoDelContrato(
    tx: DbOrTx,
    contratoId: string,
  ): Promise<number[]> {
    const filas = await tx
      .select({ importe: devolucionesGarantiaSubcontrata.importe })
      .from(devolucionesGarantiaSubcontrata)
      .where(
        and(
          eq(
            devolucionesGarantiaSubcontrata.companyId,
            this.dbs.getCompanyId(),
          ),
          eq(devolucionesGarantiaSubcontrata.contratoId, contratoId),
        ),
      );
    return filas.map((f) => Number(f.importe));
  }

  private async fijarEjecutado(
    tx: DbOrTx,
    contrato: ContratoSubcontrata,
    importeEjecutado: string,
    pctEjecutado: number,
  ): Promise<void> {
    await tx
      .update(contratosSubcontrata)
      .set({
        importeEjecutado,
        pctEjecutado: pctEjecutado.toFixed(2),
        updatedAt: sql`now()`,
      })
      .where(
        and(
          eq(contratosSubcontrata.id, contrato.id),
          eq(contratosSubcontrata.companyId, contrato.companyId),
        ),
      );
  }

  private async exigirAptaPrl(
    contrato: ContratoSubcontrata,
    accion: string,
  ): Promise<void> {
    const { apto, razones } = await this.proveedores.validarAptoParaPago(
      contrato.proveedorId,
    );
    if (!apto) {
      throw new ConflictException({
        code: 'SUBCONTRACT_PRL_NOT_APT',
        message: `No se puede ${accion}: la subcontrata no está apta por PRL. ${razones.join('; ')}.`,
      });
    }
  }
}
