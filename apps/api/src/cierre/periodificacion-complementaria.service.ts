import {
  ConflictException,
  ForbiddenException,
  HttpException,
  Injectable,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { and, asc, desc, eq, inArray, isNull, lte, sql } from 'drizzle-orm';
import {
  budgets,
  certificacionesSubcontrata,
  complementaryAccrualLines,
  complementaryAccruals,
  contratosSubcontrata,
  fiscalPeriods,
  invoices,
  projects,
  proveedores,
  type ComplementaryAccrual,
  type DbOrTx,
  type Tx,
} from '@erp/db';
import {
  CODIGOS_CONFLICTO_ANALITICA_OBRA,
  ErrorAnaliticaObra,
  ErrorCierreMensual,
  asientoComplementaria,
  calcularComplementaria,
  complementariaDtoSchema,
  controlComplementariaCierre,
  cuadreAsiento,
  fechasCierreMes,
  propuestaComplementariaDtoSchema,
  toCents,
  validarAprobacionComplementaria,
  type ComplementariaCreateInput,
  type ComplementariaDto,
  type ControlPrevio,
  type DatosProduccionObra,
  type EstadoComplementaria,
  type LineaComplementaria,
  type PropuestaComplementariaDto,
  type ServicioDevengado,
} from '@erp/shared';
import { AuditService } from '../audit/audit.service';
import {
  completarIdempotenciaTx,
  reservarIdempotenciaTx,
} from '../common/idempotencia/idempotencia-transaccional';
import { getRequestContext } from '../common/request-context';
import { exigirIfMatchPositivo } from '../common/version';
import { ContabilidadService } from '../contabilidad/contabilidad.service';
import { ControlPresupuestarioService } from '../cost-control/control-presupuestario.service';
import { DbService } from '../db/db.service';

const CONFLICTOS = new Set<string>([
  ...CODIGOS_CONFLICTO_ANALITICA_OBRA,
  'CLOSE_PERIOD_CLOSED',
]);

const precondicionFallida = (versionActual: number) =>
  new HttpException({ code: 'VERSION_CONFLICT', versionActual }, 412);

function errorAnalitica(
  code: string,
  message: string,
  detalle?: Record<string, unknown>,
): HttpException {
  const cuerpo = { code, message, ...detalle };
  if (code === 'SOD_CONFLICT') return new ForbiddenException(cuerpo);
  if (code.endsWith('_NOT_FOUND')) return new NotFoundException(cuerpo);
  return CONFLICTOS.has(code)
    ? new ConflictException(cuerpo)
    : new UnprocessableEntityException(cuerpo);
}

function regla<T>(fn: () => T): T {
  try {
    return fn();
  } catch (e) {
    if (e instanceof ErrorAnaliticaObra || e instanceof ErrorCierreMensual)
      throw errorAnalitica(
        e.code,
        e.message,
        (e as { detalle?: Record<string, unknown> }).detalle,
      );
    throw e;
  }
}

const iso = (d: Date | null) => d?.toISOString() ?? null;
const VIVAS = ['borrador', 'aprobada'];

/**
 * Opción 2 · Tramo 3 — Periodificación complementaria del mes: obra
 * ejecutada pendiente de certificar (4309 / 7050, declarada por obra) y
 * certificaciones de subcontrata aprobadas sin factura (6070 / 4009). Al
 * aprobar (otra persona: SoD) se contabiliza a fin de mes con su
 * contra-asiento el día 1 del mes siguiente, en la misma transacción.
 */
@Injectable()
export class PeriodificacionComplementariaService {
  constructor(
    private readonly dbs: DbService,
    private readonly audit: AuditService,
    private readonly contabilidad: ContabilidadService,
    private readonly control: ControlPresupuestarioService,
  ) {}

  private usuario(): string {
    return getRequestContext()!.userId;
  }

  private fechas(ejercicio: number, mes: number) {
    return regla(() => fechasCierreMes(ejercicio, mes));
  }

  private async bloquearMes(tx: Tx, ejercicio: number, mes: number) {
    await tx.execute(
      sql`select pg_advisory_xact_lock(hashtext(${`complementaria:${this.dbs.getCompanyId()}:${ejercicio}:${mes}`}))`,
    );
  }

  private async exigirMesAbierto(tx: Tx, ejercicio: number, mes: number) {
    const [p] = await tx
      .select({ status: fiscalPeriods.status })
      .from(fiscalPeriods)
      .where(
        and(
          eq(fiscalPeriods.companyId, this.dbs.getCompanyId()),
          eq(fiscalPeriods.year, ejercicio),
          eq(fiscalPeriods.month, mes),
        ),
      );
    if (p?.status === 'cerrado')
      throw errorAnalitica(
        'CLOSE_PERIOD_CLOSED',
        `El periodo ${mes}/${ejercicio} está cerrado`,
      );
  }

  /* ───────────────────────────── fuentes ───────────────────────────── */

  /**
   * Certificaciones de subcontrata aprobadas (o pagadas) hasta el corte sin
   * factura de compra aprobada hasta el corte: coste devengado sin factura.
   */
  private async serviciosDevengados(
    ex: DbOrTx,
    corte: string,
  ): Promise<ServicioDevengado[]> {
    const companyId = this.dbs.getCompanyId();
    const filas = await ex
      .select({
        certId: certificacionesSubcontrata.id,
        numero: certificacionesSubcontrata.numero,
        importe: certificacionesSubcontrata.importePeriodo,
        projectId: contratosSubcontrata.proyectoId,
        proveedorId: contratosSubcontrata.proveedorId,
        contrato: contratosSubcontrata.numeroContrato,
        proveedor: proveedores.razonSocial,
      })
      .from(certificacionesSubcontrata)
      .innerJoin(
        contratosSubcontrata,
        eq(contratosSubcontrata.id, certificacionesSubcontrata.contratoId),
      )
      .innerJoin(
        proveedores,
        eq(proveedores.id, contratosSubcontrata.proveedorId),
      )
      .where(
        and(
          eq(certificacionesSubcontrata.companyId, companyId),
          inArray(certificacionesSubcontrata.status, ['aprobada', 'pagada']),
          isNull(certificacionesSubcontrata.deletedAt),
          lte(certificacionesSubcontrata.fecha, corte),
          sql`not exists (select 1 from ${invoices}
            where ${invoices.companyId} = ${certificacionesSubcontrata.companyId}
              and ${invoices.certSubcontrataId} = ${certificacionesSubcontrata.id}
              and ${invoices.deletedAt} is null
              and ${invoices.status} in ('aprobada', 'pagada')
              and ${invoices.issueDate} <= ${corte})`,
        ),
      );
    return filas
      .map((f) => ({
        certId: f.certId,
        projectId: f.projectId,
        proveedorId: f.proveedorId,
        importe: toCents(f.importe),
        descripcion:
          `Certificación nº ${f.numero} · ${f.contrato} · ${f.proveedor}`.slice(
            0,
            240,
          ),
      }))
      .filter((s) => s.importe > 0n);
  }

  /** Vigente y certificado a origen al corte de las obras indicadas. */
  private async datosProduccion(
    ex: DbOrTx,
    ids: readonly string[],
    corte: string,
  ): Promise<Map<string, DatosProduccionObra>> {
    const mags = await this.control.magnitudesControlObras(ex, ids, corte);
    return new Map(
      ids.map((id) => {
        const m = mags.get(id)!;
        return [
          id,
          {
            vigente: m.original + m.modificaciones,
            certificadoOrigen: m.certificado,
          },
        ];
      }),
    );
  }

  /** Obras de la empresa (no borradas); 404 si alguna no lo es. */
  private async obrasDeEmpresa(ex: DbOrTx, ids: readonly string[]) {
    if (ids.length === 0) return;
    const filas = await ex
      .select({ id: projects.id })
      .from(projects)
      .where(
        and(
          inArray(projects.id, [...ids]),
          eq(projects.companyId, this.dbs.getCompanyId()),
          isNull(projects.deletedAt),
        ),
      );
    if (filas.length !== new Set(ids).size)
      throw new NotFoundException({
        code: 'PROJECT_NOT_FOUND',
        message: 'Obra no encontrada',
      });
  }

  /* ───────────────────────────── lecturas ───────────────────────────── */

  private async leer(ex: DbOrTx, id: string): Promise<ComplementaryAccrual> {
    const [a] = await ex
      .select()
      .from(complementaryAccruals)
      .where(
        and(
          eq(complementaryAccruals.id, id),
          eq(complementaryAccruals.companyId, this.dbs.getCompanyId()),
        ),
      );
    if (!a)
      throw errorAnalitica(
        'COMPLEMENTARY_NOT_FOUND',
        'Periodificación complementaria no encontrada',
      );
    return a;
  }

  private async lineasDe(ex: DbOrTx, id: string) {
    return ex
      .select()
      .from(complementaryAccrualLines)
      .where(
        and(
          eq(complementaryAccrualLines.companyId, this.dbs.getCompanyId()),
          eq(complementaryAccrualLines.accrualId, id),
        ),
      )
      .orderBy(asc(complementaryAccrualLines.position));
  }

  private async dto(
    ex: DbOrTx,
    a: ComplementaryAccrual,
  ): Promise<ComplementariaDto> {
    const lineas = await this.lineasDe(ex, a.id);
    return complementariaDtoSchema.parse({
      id: a.id,
      ejercicio: a.year,
      mes: a.month,
      estado: a.status,
      fechaCorte: a.cutOffDate,
      fechaReversion: a.reversalDate,
      produccionCentimos: a.productionCents.toString(),
      serviciosCentimos: a.servicesCents.toString(),
      totalCentimos: a.totalCents.toString(),
      lineas: lineas.map((l) => ({
        posicion: l.position,
        tipo: l.kind,
        projectId: l.projectId,
        capitulo: l.chapter,
        certificacionSubcontrataId: l.subcontractCertId,
        proveedorId: l.supplierId,
        descripcion: l.description,
        ejecutadoOrigenCentimos: l.executedCents?.toString() ?? null,
        certificadoOrigenCentimos: l.certifiedCents?.toString() ?? null,
        importeCentimos: l.amountCents.toString(),
        cuenta: l.account,
      })),
      preparadaPor: a.preparedBy,
      aprobadaPor: a.approvedBy,
      aprobadaEn: iso(a.approvedAt),
      asientoId: a.journalEntryId,
      asientoReversionId: a.reversalEntryId,
      motivoAnulacion: a.cancelReason,
      version: a.version,
    });
  }

  async propuesta(
    ejercicio: number,
    mes: number,
  ): Promise<PropuestaComplementariaDto> {
    const f = this.fechas(ejercicio, mes);
    const ex = this.dbs.db;
    const obras = await ex
      .selectDistinct({
        id: projects.id,
        codigo: projects.code,
        nombre: projects.name,
      })
      .from(projects)
      .innerJoin(budgets, eq(budgets.projectId, projects.id))
      .where(
        and(
          eq(projects.companyId, this.dbs.getCompanyId()),
          isNull(projects.deletedAt),
          eq(budgets.status, 'activo'),
          isNull(budgets.deletedAt),
        ),
      )
      .orderBy(asc(projects.code));
    const [datos, servicios] = await Promise.all([
      this.datosProduccion(
        ex,
        obras.map((o) => o.id),
        f.hasta,
      ),
      this.serviciosDevengados(ex, f.hasta),
    ]);
    return propuestaComplementariaDtoSchema.parse({
      ejercicio,
      mes,
      fechaCorte: f.hasta,
      fechaReversion: f.reversion,
      obras: obras.map((o) => ({
        projectId: o.id,
        codigo: o.codigo,
        nombre: o.nombre,
        vigenteCentimos: datos.get(o.id)!.vigente.toString(),
        certificadoOrigenCentimos: datos
          .get(o.id)!
          .certificadoOrigen.toString(),
      })),
      servicios: servicios.map((s) => ({
        certificacionSubcontrataId: s.certId,
        projectId: s.projectId,
        proveedorId: s.proveedorId,
        descripcion: s.descripcion,
        importeCentimos: s.importe.toString(),
      })),
      serviciosCentimos: servicios
        .reduce((t, s) => t + s.importe, 0n)
        .toString(),
    });
  }

  /**
   * Fase 39 — control `periodificacion_complementaria` del checklist de
   * cierre (con `ex` se recalcula dentro de la transacción del cierre).
   */
  async controlCierre(
    ex: DbOrTx,
    ejercicio: number,
    mes: number,
  ): Promise<ControlPrevio> {
    const f = this.fechas(ejercicio, mes);
    const vivas = await ex
      .select({
        status: complementaryAccruals.status,
        total: complementaryAccruals.totalCents,
      })
      .from(complementaryAccruals)
      .where(
        and(
          eq(complementaryAccruals.companyId, this.dbs.getCompanyId()),
          eq(complementaryAccruals.year, ejercicio),
          eq(complementaryAccruals.month, mes),
          inArray(complementaryAccruals.status, VIVAS),
        ),
      );
    const aprobada = vivas.find((v) => v.status === 'aprobada') ?? null;
    const borrador = vivas.find((v) => v.status === 'borrador') ?? null;
    const servicios = aprobada
      ? []
      : await this.serviciosDevengados(ex, f.hasta);
    return controlComplementariaCierre({
      servicios: {
        numero: servicios.length,
        importe: servicios.reduce((s, x) => s + x.importe, 0n),
      },
      borrador,
      aprobada,
    });
  }

  async listar(ejercicio: number, mes: number): Promise<ComplementariaDto[]> {
    this.fechas(ejercicio, mes);
    const filas = await this.dbs.db
      .select()
      .from(complementaryAccruals)
      .where(
        and(
          eq(complementaryAccruals.companyId, this.dbs.getCompanyId()),
          eq(complementaryAccruals.year, ejercicio),
          eq(complementaryAccruals.month, mes),
        ),
      )
      .orderBy(desc(complementaryAccruals.createdAt));
    const out: ComplementariaDto[] = [];
    for (const a of filas) out.push(await this.dto(this.dbs.db, a));
    return out;
  }

  async obtener(id: string): Promise<ComplementariaDto> {
    return this.dto(this.dbs.db, await this.leer(this.dbs.db, id));
  }

  /* ───────────────────────────── mutaciones ───────────────────────────── */

  private async calcular(
    tx: DbOrTx,
    corte: string,
    produccion: {
      projectId: string;
      capitulo: string | null;
      ejecutadoOrigen: bigint;
      descripcion?: string | null;
    }[],
    incluirServicios: boolean,
  ) {
    const ids = [...new Set(produccion.map((p) => p.projectId))];
    await this.obrasDeEmpresa(tx, ids);
    const [datos, servicios] = await Promise.all([
      this.datosProduccion(tx, ids, corte),
      incluirServicios ? this.serviciosDevengados(tx, corte) : [],
    ]);
    return regla(() =>
      calcularComplementaria({ produccion, datos, servicios }),
    );
  }

  async crear(
    ejercicio: number,
    mes: number,
    input: ComplementariaCreateInput,
    clave?: string,
  ): Promise<ComplementariaDto> {
    const f = this.fechas(ejercicio, mes);
    const companyId = this.dbs.getCompanyId();
    return this.dbs.db.transaction(async (tx) => {
      const idem = await reservarIdempotenciaTx(tx, {
        companyId,
        userId: this.usuario(),
        clave,
        ruta: `/cierre-mensual/${ejercicio}/${mes}/complementaria`,
        metodo: 'POST',
        cuerpo: input,
        contexto: { ejercicio, mes },
      });
      if (idem.repetida) return complementariaDtoSchema.parse(idem.respuesta);
      await this.bloquearMes(tx, ejercicio, mes);
      await this.exigirMesAbierto(tx, ejercicio, mes);
      const [viva] = await tx
        .select({ id: complementaryAccruals.id })
        .from(complementaryAccruals)
        .where(
          and(
            eq(complementaryAccruals.companyId, companyId),
            eq(complementaryAccruals.year, ejercicio),
            eq(complementaryAccruals.month, mes),
            inArray(complementaryAccruals.status, VIVAS),
          ),
        );
      if (viva)
        throw errorAnalitica(
          'COMPLEMENTARY_EXISTS',
          `Ya hay una periodificación complementaria viva de ${mes}/${ejercicio}`,
          { periodificacionId: viva.id },
        );
      const c = await this.calcular(
        tx,
        f.hasta,
        (input.produccion ?? []).map((p) => ({
          projectId: p.projectId,
          capitulo: p.capitulo ?? null,
          ejecutadoOrigen: BigInt(p.ejecutadoOrigenCentimos),
          descripcion: p.descripcion ?? null,
        })),
        input.incluirServicios ?? true,
      );
      const [a] = await tx
        .insert(complementaryAccruals)
        .values({
          companyId,
          year: ejercicio,
          month: mes,
          cutOffDate: f.hasta,
          reversalDate: f.reversion,
          productionCents: c.produccion,
          servicesCents: c.servicios,
          totalCents: c.total,
          linesCount: c.lineas.length,
          preparedBy: this.usuario(),
        })
        .returning();
      await tx.insert(complementaryAccrualLines).values(
        c.lineas.map((l) => ({
          companyId,
          accrualId: a.id,
          position: l.posicion,
          kind: l.tipo,
          projectId: l.projectId,
          chapter: l.capitulo,
          subcontractCertId: l.certId,
          supplierId: l.proveedorId,
          description: l.descripcion,
          executedCents: l.ejecutadoOrigen,
          certifiedCents: l.certificadoOrigen,
          amountCents: l.importe,
          account: l.cuenta,
        })),
      );
      const dto = await this.dto(tx, a);
      await completarIdempotenciaTx(tx, idem.id, 201, dto);
      await this.audit.registrar(tx, {
        entityType: 'complementary_accrual',
        entityId: a.id,
        action: 'create',
        newData: {
          estado: dto.estado,
          produccionCentimos: dto.produccionCentimos,
          serviciosCentimos: dto.serviciosCentimos,
          totalCentimos: dto.totalCentimos,
          lineas: dto.lineas.length,
        },
        meta: { opcion: 2, tramo: 3, ejercicio, mes },
      });
      return dto;
    });
  }

  private accion(
    id: string,
    ifMatch: string | undefined,
    clave: string | undefined,
    nombre: 'aprobar' | 'anular' | 'recalcular',
    cuerpo: object,
    hacer: (tx: Tx, a: ComplementaryAccrual) => Promise<ComplementaryAccrual>,
  ): Promise<ComplementariaDto> {
    const version = exigirIfMatchPositivo(
      ifMatch,
      'la periodificación complementaria',
    );
    const companyId = this.dbs.getCompanyId();
    return this.dbs.db.transaction(async (tx) => {
      const previa = await this.leer(tx, id);
      const idem = await reservarIdempotenciaTx(tx, {
        companyId,
        userId: this.usuario(),
        clave,
        ruta: `/cierre-mensual/complementarias/${id}/${nombre}`,
        metodo: 'POST',
        cuerpo,
        contexto: { version },
      });
      if (idem.repetida) return complementariaDtoSchema.parse(idem.respuesta);
      await this.bloquearMes(tx, previa.year, previa.month);
      const a = await this.leer(tx, id);
      if (a.version !== version) throw precondicionFallida(a.version);
      const act = await hacer(tx, a);
      const dto = await this.dto(tx, act);
      await completarIdempotenciaTx(tx, idem.id, 200, dto);
      await this.audit.registrar(tx, {
        entityType: 'complementary_accrual',
        entityId: a.id,
        action: 'update',
        oldData: {
          estado: a.status,
          totalCentimos: a.totalCents.toString(),
          version: a.version,
        },
        newData: {
          estado: dto.estado,
          totalCentimos: dto.totalCentimos,
          asientoId: dto.asientoId,
          asientoReversionId: dto.asientoReversionId,
          version: dto.version,
          ...cuerpo,
        },
        meta: {
          opcion: 2,
          tramo: 3,
          accion: nombre,
          ejercicio: a.year,
          mes: a.month,
        },
      });
      return dto;
    });
  }

  private async guardar(
    tx: Tx,
    a: ComplementaryAccrual,
    cambios: Partial<typeof complementaryAccruals.$inferInsert>,
  ): Promise<ComplementaryAccrual> {
    const [act] = await tx
      .update(complementaryAccruals)
      .set({
        ...cambios,
        version: sql`${complementaryAccruals.version} + 1`,
        updatedAt: new Date(),
      })
      .where(
        and(
          eq(complementaryAccruals.id, a.id),
          eq(complementaryAccruals.version, a.version),
        ),
      )
      .returning();
    if (!act) throw precondicionFallida(a.version);
    return act;
  }

  /**
   * Aprueba (otra persona) y contabiliza a fin de mes con reversión el día 1.
   * Si cambiaron lo certificado a origen o los servicios devengados desde el
   * borrador: 409 COMPLEMENTARY_STALE.
   */
  aprobar(id: string, ifMatch?: string, clave?: string) {
    return this.accion(id, ifMatch, clave, 'aprobar', {}, async (tx, a) => {
      const guardadas = await this.lineasDe(tx, a.id);
      const lineas: Pick<
        LineaComplementaria,
        'tipo' | 'projectId' | 'importe'
      >[] = guardadas.map((l) => ({
        tipo: l.kind as LineaComplementaria['tipo'],
        projectId: l.projectId,
        importe: l.amountCents,
      }));
      const concepto = `Periodificación complementaria ${a.month}/${a.year}`;
      const asiento = asientoComplementaria(lineas, concepto);
      const c = cuadreAsiento(asiento);
      regla(() =>
        validarAprobacionComplementaria({
          estado: a.status as EstadoComplementaria,
          preparadaPor: a.preparedBy,
          usuario: this.usuario(),
          cuadra: c.cuadra && c.debe === a.totalCents,
        }),
      );
      await this.exigirMesAbierto(tx, a.year, a.month);
      const produccion = guardadas.filter((l) => l.kind === 'produccion');
      const servicios = guardadas.filter((l) => l.kind === 'servicio');
      let vigente: CalculoVigente;
      try {
        vigente = await this.calcular(
          tx,
          a.cutOffDate,
          produccion.map((l) => ({
            projectId: l.projectId,
            capitulo: l.chapter,
            ejecutadoOrigen: l.executedCents!,
          })),
          servicios.length > 0,
        );
      } catch (e) {
        if (e instanceof HttpException && e.getStatus() === 422)
          throw obsoleta();
        throw e;
      }
      const firma = (
        xs: readonly {
          tipo: string;
          projectId: string;
          certId: string | null;
          importe: bigint;
        }[],
      ) =>
        xs
          .map((x) => `${x.tipo}:${x.projectId}:${x.certId ?? ''}:${x.importe}`)
          .sort()
          .join('|');
      if (
        firma(vigente.lineas) !==
        firma(
          guardadas.map((l) => ({
            tipo: l.kind,
            projectId: l.projectId,
            certId: l.subcontractCertId,
            importe: l.amountCents,
          })),
        )
      )
        throw obsoleta();
      const original = await this.contabilidad.contabilizarEnTx(tx, {
        companyId: a.companyId,
        fecha: a.cutOffDate,
        concepto,
        origen: 'periodificacion',
        origenId: a.id,
        lineas: asiento,
      });
      const reversion = await this.contabilidad.anularEnTx(
        tx,
        a.companyId,
        original.id,
        `Reversión automática de la periodificación complementaria ${a.month}/${a.year}`,
        a.reversalDate,
      );
      return this.guardar(tx, a, {
        status: 'aprobada',
        approvedBy: this.usuario(),
        approvedAt: new Date(),
        journalEntryId: original.id,
        reversalEntryId: reversion.id,
      });
    });
  }

  /**
   * Recalcula un borrador: conserva la producción declarada (ejecutado a
   * origen por obra) y vuelve a leer lo certificado y los servicios
   * devengados. Quien recalcula pasa a ser el preparador (SoD al aprobar).
   */
  recalcular(id: string, ifMatch?: string, clave?: string) {
    return this.accion(id, ifMatch, clave, 'recalcular', {}, async (tx, a) => {
      if (a.status !== 'borrador')
        throw errorAnalitica(
          'COMPLEMENTARY_NOT_DRAFT',
          'Solo se recalcula una periodificación complementaria en borrador',
        );
      await this.exigirMesAbierto(tx, a.year, a.month);
      const previas = await this.lineasDe(tx, a.id);
      const c = await this.calcular(
        tx,
        a.cutOffDate,
        previas
          .filter((l) => l.kind === 'produccion')
          .map((l) => ({
            projectId: l.projectId,
            capitulo: l.chapter,
            ejecutadoOrigen: l.executedCents!,
            descripcion: l.description,
          })),
        true,
      );
      await tx
        .delete(complementaryAccrualLines)
        .where(
          and(
            eq(complementaryAccrualLines.companyId, a.companyId),
            eq(complementaryAccrualLines.accrualId, a.id),
          ),
        );
      await tx.insert(complementaryAccrualLines).values(
        c.lineas.map((l) => ({
          companyId: a.companyId,
          accrualId: a.id,
          position: l.posicion,
          kind: l.tipo,
          projectId: l.projectId,
          chapter: l.capitulo,
          subcontractCertId: l.certId,
          supplierId: l.proveedorId,
          description: l.descripcion,
          executedCents: l.ejecutadoOrigen,
          certifiedCents: l.certificadoOrigen,
          amountCents: l.importe,
          account: l.cuenta,
        })),
      );
      return this.guardar(tx, a, {
        productionCents: c.produccion,
        servicesCents: c.servicios,
        totalCents: c.total,
        linesCount: c.lineas.length,
        preparedBy: this.usuario(),
      });
    });
  }

  /** Anula un borrador con motivo (una aprobada se corrige con asientos). */
  anular(id: string, motivo: string, ifMatch?: string, clave?: string) {
    return this.accion(
      id,
      ifMatch,
      clave,
      'anular',
      { motivo },
      async (tx, a) => {
        if (a.status !== 'borrador')
          throw errorAnalitica(
            'COMPLEMENTARY_NOT_DRAFT',
            'Solo se anula una periodificación complementaria en borrador',
          );
        return this.guardar(tx, a, {
          status: 'anulada',
          cancelledBy: this.usuario(),
          cancelledAt: new Date(),
          cancelReason: motivo,
        });
      },
    );
  }
}

type CalculoVigente = ReturnType<typeof calcularComplementaria>;

const obsoleta = () =>
  errorAnalitica(
    'COMPLEMENTARY_STALE',
    'Lo certificado o los servicios devengados cambiaron desde el borrador: anúlala y prepara otra',
  );
