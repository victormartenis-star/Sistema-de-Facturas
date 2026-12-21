import { ForbiddenException, Injectable } from '@nestjs/common';
import { and, asc, desc, eq, gte, inArray, isNull, lte, ne } from 'drizzle-orm';
import { sql } from 'drizzle-orm';
import {
  contacts,
  equipmentLeases,
  equipoLecturasContador,
  equipos,
  insurancePolicies,
  leaseStudies,
  planesMantenimiento,
  type Tx,
} from '@erp/db';
import {
  CODIGOS_ERROR_FASE42 as E,
  CUENTAS_FASE42,
  ErrorFase42,
  addDays,
  costeTotalEquipo,
  cuadroCancelado,
  cuadroLeasing,
  daysBetween,
  estudioCancelacion,
  estudioCompraLeasing,
  interesesPeriodo,
  mulDivRound,
  previsionRevision,
  ritmoUso,
  situacionLeasing,
  toCents,
  todayIso,
  type CondicionesLeasing,
  type CosteEquipoQuery,
  type EstudioCancelacionInput,
  type EstudioCompraInput,
  type EstudiosLeasingQuery,
  type LeasingInput,
  type RechazarEstudioInput,
  type VincularSeguroInput,
} from '@erp/shared';
import { AuditService } from '../audit/audit.service';
import { conflictoVersion, exigirIfMatchPositivo } from '../common/version';
import { DbService } from '../db/db.service';
import { ExplotacionService } from '../eam/explotacion.service';
import { dto55 } from '../fase55/ambito';
import {
  conflicto,
  noEncontrado,
  noValido,
  sodConflicto,
} from '../fase64/comun';
import { escribir67 } from '../fase67/comun';

type Leasing = typeof equipmentLeases.$inferSelect;
type Estudio = typeof leaseStudies.$inferSelect;

/** Rechazo de una regla pura → RFC 7807 con `errorCode` (422 o 409). */
function regla<T>(fn: () => T): T {
  try {
    return fn();
  } catch (e) {
    if (e instanceof ErrorFase42)
      throw e.code === E.SIN_PENDIENTE
        ? conflicto(e.code, e.message)
        : noValido(e.code, e.message);
    throw e;
  }
}

const condiciones = (l: Leasing): CondicionesLeasing => ({
  principal: l.principalCents,
  tipoPb: l.rateBp,
  plazoMeses: l.termMonths,
  opcionCompra: l.purchaseOptionCents,
  fechaPrimeraCuota: l.firstDueDate,
});

/** Un leasing cancelado deja de pagar cuotas tras la fecha de cancelación. */
const cuadroVigente = (l: Leasing) => {
  const k = cuadroLeasing(condiciones(l));
  if (l.status !== 'cancelado') return k;
  return cuadroCancelado(
    k,
    l.principalCents,
    l.cancelledOn!,
    l.cancellationCostCents!,
  );
};

const dtoLeasing = (l: Leasing, fecha: string) => {
  const s =
    l.status === 'cancelado' && l.cancelledOn! <= fecha
      ? null
      : situacionLeasing(cuadroVigente(l), l.principalCents, fecha);
  return {
    id: l.id,
    referencia: l.reference,
    equipoId: l.equipoId,
    contactId: l.contactId,
    fechaPrimeraCuota: l.firstDueDate,
    plazoMeses: l.termMonths,
    principalCentimos: l.principalCents,
    tipoInteresPb: l.rateBp,
    opcionCompraCentimos: l.purchaseOptionCents,
    comisionCancelacionPb: l.cancellationFeeBp,
    cuotaCentimos: l.installmentCents,
    estado: l.status,
    canceladoEn: l.cancelledOn,
    costeCancelacionCentimos: l.cancellationCostCents,
    estudioCancelacionId: l.cancellationStudyId,
    notas: l.notes,
    fecha,
    capitalVivoCentimos: s?.capitalVivo ?? 0n,
    cortoPlazoCentimos: s?.cortoPlazo ?? 0n,
    largoPlazoCentimos: s?.largoPlazo ?? 0n,
    cuotasPendientes: s?.cuotasPendientes ?? 0,
    pagosPendientesCentimos: s?.pagosPendientes ?? 0n,
    interesesPendientesCentimos: s?.interesesPendientes ?? 0n,
    proximaCuota: s?.proximaCuota ?? null,
    creadoPor: l.createdBy,
    creadoEn: l.createdAt,
    version: l.version,
  };
};

const dtoEstudio = (x: Estudio) => ({
  id: x.id,
  tipo: x.kind,
  equipoId: x.equipoId,
  leasingId: x.leaseId,
  versionLeasing: x.leaseVersion,
  fecha: x.studyDate,
  descripcion: x.description,
  tasaDescuentoPb: x.discountRateBp,
  cajaDisponibleCentimos: x.cashAvailableCents,
  colchonCajaCentimos: x.cashBufferCents,
  parametros: x.params,
  resultado: x.result,
  recomendacion: x.recommendation,
  estado: x.status,
  propuestoPor: x.createdBy,
  propuestoEn: x.createdAt,
  revisadoPor: x.reviewedBy,
  revisadoEn: x.reviewedAt,
  motivoRevision: x.reviewReason,
  version: x.version,
});

/** Céntimos y demás `bigint` en texto, para guardar la foto en jsonb. */
const foto = (o: object) => dto55(o) as Record<string, unknown>;

/**
 * Equipos (Fase 42): leasing con su cuadro y su situación a una fecha,
 * cuadre con el mayor (1740/5240 e intereses 6623), estudios de compra frente
 * a leasing y de cancelación anticipada (propone administración, decide otra
 * persona), coste total y horario del equipo con los intereses del leasing,
 * previsión de la próxima revisión por el ritmo de uso y seguros de flota.
 */
@Injectable()
export class EquiposLeasingService {
  constructor(
    private readonly dbs: DbService,
    private readonly audit: AuditService,
    private readonly explotacionSvc: ExplotacionService,
  ) {}

  /* ─────────────────────────── comunes ─────────────────────────── */

  /** El leasing y los costes de equipo son de toda la empresa. */
  private async ambitoEmpresa(tx?: Tx) {
    if ((await this.dbs.getObrasAccesibles(tx)) !== null)
      throw new ForbiddenException({
        code: E.ALCANCE,
        message:
          'El leasing y el coste de los equipos abarcan toda la empresa y tu acceso está limitado a algunas obras',
      });
  }

  private leer<T>(fn: (tx: Tx, companyId: string) => Promise<T>) {
    return this.dbs.db.transaction(
      async (tx) => {
        await this.ambitoEmpresa(tx);
        return dto55(await fn(tx, this.dbs.getCompanyId()));
      },
      { isolationLevel: 'repeatable read', accessMode: 'read only' },
    );
  }

  private async escribir<T>(
    o: {
      entidad: 'equipment_lease' | 'lease_study' | 'insurance_policy_fleet';
      ruta: string;
      cuerpo: unknown;
      clave: string | undefined;
      version?: number;
      cerrojo: string;
    },
    ejecutar: Parameters<typeof escribir67<T>>[3],
  ) {
    await this.ambitoEmpresa();
    return escribir67<T>(
      this.dbs,
      this.audit,
      { ...o, metodo: 'POST', fase: 42 },
      ejecutar,
    );
  }

  private async equipo(tx: Tx, companyId: string, id: string) {
    const [e] = await tx
      .select()
      .from(equipos)
      .where(
        and(
          eq(equipos.companyId, companyId),
          eq(equipos.id, id),
          isNull(equipos.deletedAt),
        ),
      );
    if (!e) throw noEncontrado(E.EQUIPO, 'Equipo no encontrado');
    return e;
  }

  private async buscarLeasing(
    tx: Tx,
    companyId: string,
    id: string,
    bloquear = false,
  ) {
    const q = tx
      .select()
      .from(equipmentLeases)
      .where(
        and(
          eq(equipmentLeases.companyId, companyId),
          eq(equipmentLeases.id, id),
        ),
      );
    const [l] = bloquear ? await q.for('no key update') : await q;
    if (!l) throw noEncontrado(E.NO_ENCONTRADO, 'Leasing no encontrado');
    return l;
  }

  private async buscarEstudio(
    tx: Tx,
    companyId: string,
    id: string,
    bloquear = false,
  ) {
    const q = tx
      .select()
      .from(leaseStudies)
      .where(
        and(eq(leaseStudies.companyId, companyId), eq(leaseStudies.id, id)),
      );
    const [x] = bloquear ? await q.for('no key update') : await q;
    if (!x)
      throw noEncontrado(
        E.ESTUDIO_NO_ENCONTRADO,
        'Estudio de leasing no encontrado',
      );
    return x;
  }

  private exigirFecha(fecha: string) {
    if (fecha > todayIso())
      throw noValido(E.DATOS, 'La fecha del estudio no puede ser futura');
  }

  /* ─────────────────────────── leasing ─────────────────────────── */

  leasings(fecha = todayIso()) {
    return this.leer(async (tx, companyId) => {
      const filas = await tx
        .select()
        .from(equipmentLeases)
        .where(eq(equipmentLeases.companyId, companyId))
        .orderBy(asc(equipmentLeases.reference));
      return filas.map((l) => dtoLeasing(l, fecha));
    });
  }

  leasing(id: string, fecha = todayIso()) {
    return this.leer(async (tx, companyId) => {
      const l = await this.buscarLeasing(tx, companyId, id);
      const k = cuadroVigente(l);
      return {
        ...dtoLeasing(l, fecha),
        totalInteresesCentimos: k.filas.reduce((s, f) => s + f.intereses, 0n),
        cuadro: k.filas,
      };
    });
  }

  crear(d: LeasingInput, clave?: string) {
    return this.escribir(
      {
        entidad: 'equipment_lease',
        ruta: 'leasing',
        cuerpo: d,
        clave,
        cerrojo: `leasing-ref:${d.referencia}`,
      },
      async (tx, companyId, userId) => {
        await this.equipo(tx, companyId, d.equipoId);
        if (d.contactId) {
          const [c] = await tx
            .select({ id: contacts.id })
            .from(contacts)
            .where(
              and(
                eq(contacts.companyId, companyId),
                eq(contacts.id, d.contactId),
              ),
            );
          if (!c)
            throw noEncontrado(E.ENTIDAD, 'Entidad financiera no encontrada');
        }
        const [ya] = await tx
          .select({ id: equipmentLeases.id })
          .from(equipmentLeases)
          .where(
            and(
              eq(equipmentLeases.companyId, companyId),
              eq(equipmentLeases.reference, d.referencia),
            ),
          );
        if (ya)
          throw conflicto(
            E.REFERENCIA,
            `Ya hay un leasing con la referencia ${d.referencia}`,
          );
        const c: CondicionesLeasing = {
          principal: BigInt(d.principalCentimos),
          tipoPb: d.tipoInteresPb,
          plazoMeses: d.plazoMeses,
          opcionCompra: BigInt(d.opcionCompraCentimos ?? '0'),
          fechaPrimeraCuota: d.fechaPrimeraCuota,
        };
        const k = regla(() => cuadroLeasing(c));
        const [l] = await tx
          .insert(equipmentLeases)
          .values({
            companyId,
            createdBy: userId,
            reference: d.referencia,
            equipoId: d.equipoId,
            contactId: d.contactId ?? null,
            firstDueDate: c.fechaPrimeraCuota,
            termMonths: c.plazoMeses,
            principalCents: c.principal,
            rateBp: c.tipoPb,
            purchaseOptionCents: c.opcionCompra,
            cancellationFeeBp: d.comisionCancelacionPb ?? 0,
            installmentCents: k.cuota,
            notes: d.notas ?? null,
          })
          .returning();
        return { respuesta: dtoLeasing(l!, todayIso()), entidadId: l!.id };
      },
    );
  }

  /** Saldo del mayor a una fecha por patrón de cuenta (acreedor o deudor). */
  private async saldo(
    tx: Tx,
    companyId: string,
    patron: string,
    desde: string | null,
    hasta: string,
    acreedor: boolean,
  ) {
    const r = await tx.execute(sql`
      select coalesce(sum(${acreedor ? sql`l.credit - l.debit` : sql`l.debit - l.credit`}), 0)::text as v
      from journal_entry_lines l
      join journal_entries je on je.id = l.entry_id
      join ledger_accounts la on la.id = l.account_id
      where l.company_id = ${companyId} and je.entry_date <= ${hasta}
        and je.status = 'contabilizado' and je.source <> 'cierre_ejercicio'
        and je.source <> 'regularizacion_ejercicio'
        and not (je.source = 'apertura_ejercicio' and exists (
          select 1 from journal_entries ci where ci.company_id = je.company_id
            and ci.source = 'cierre_ejercicio' and ci.fiscal_year = je.fiscal_year - 1
            and ci.status = 'contabilizado' and ci.reverses_id is null))
        ${desde ? sql`and je.entry_date >= ${desde}` : sql``}
        and la.code like ${patron}`);
    return toCents((r.rows[0] as { v: string }).v);
  }

  /**
   * Leasing vivo de la empresa a una fecha, partido en corto (5240) y largo
   * plazo (1740), frente al mayor; e intereses del ejercicio según los
   * cuadros frente a la 6623 (que también recoge otras deudas bancarias).
   */
  resumen(fecha = todayIso()) {
    return this.leer(async (tx, companyId) => {
      const filas = await tx
        .select()
        .from(equipmentLeases)
        .where(eq(equipmentLeases.companyId, companyId));
      const inicio = `${fecha.slice(0, 4)}-01-01`;
      let vivo = 0n;
      let corto = 0n;
      let largo = 0n;
      let intereses = 0n;
      for (const l of filas) {
        const d = dtoLeasing(l, fecha);
        vivo += d.capitalVivoCentimos;
        corto += d.cortoPlazoCentimos;
        largo += d.largoPlazoCentimos;
        intereses += interesesPeriodo(cuadroVigente(l), inicio, fecha);
      }
      const mayorLargo = await this.saldo(
        tx,
        companyId,
        '174%',
        null,
        fecha,
        true,
      );
      const mayorCorto = await this.saldo(
        tx,
        companyId,
        '524%',
        null,
        fecha,
        true,
      );
      const mayorIntereses = await this.saldo(
        tx,
        companyId,
        `${CUENTAS_FASE42.INTERESES}%`,
        inicio,
        fecha,
        false,
      );
      return {
        fecha,
        contratosVigentes: filas.filter((l) => l.status === 'vigente').length,
        capitalVivoCentimos: vivo,
        cortoPlazoCentimos: corto,
        largoPlazoCentimos: largo,
        mayorLargoCentimos: mayorLargo,
        mayorCortoCentimos: mayorCorto,
        diferenciaCentimos: mayorLargo + mayorCorto - vivo,
        reclasificacionPendienteCentimos: corto - mayorCorto,
        interesesEjercicioCentimos: intereses,
        mayorInteresesCentimos: mayorIntereses,
      };
    });
  }

  /* ─────────────────────────── estudios ─────────────────────────── */

  estudios(q: EstudiosLeasingQuery) {
    return this.leer(async (tx, companyId) => {
      const filas = await tx
        .select()
        .from(leaseStudies)
        .where(
          and(
            eq(leaseStudies.companyId, companyId),
            q.estado ? eq(leaseStudies.status, q.estado) : undefined,
            q.leasingId ? eq(leaseStudies.leaseId, q.leasingId) : undefined,
          ),
        )
        .orderBy(desc(leaseStudies.createdAt));
      return filas.map(dtoEstudio);
    });
  }

  estudio(id: string) {
    return this.leer(async (tx, companyId) =>
      dtoEstudio(await this.buscarEstudio(tx, companyId, id)),
    );
  }

  proponerCompra(d: EstudioCompraInput, clave?: string) {
    this.exigirFecha(d.fecha);
    return this.escribir(
      {
        entidad: 'lease_study',
        ruta: 'leasing/estudios',
        cuerpo: d,
        clave,
        cerrojo: 'estudio-compra',
      },
      async (tx, companyId, userId) => {
        if (d.equipoId) await this.equipo(tx, companyId, d.equipoId);
        const precio = BigInt(d.precioContadoCentimos);
        const caja = {
          disponible: BigInt(d.cajaDisponibleCentimos),
          colchon: BigInt(d.colchonCajaCentimos ?? '0'),
        };
        const leasing: CondicionesLeasing = {
          principal: d.principalCentimos ? BigInt(d.principalCentimos) : precio,
          tipoPb: d.tipoInteresPb,
          plazoMeses: d.plazoMeses,
          opcionCompra: BigInt(d.opcionCompraCentimos ?? '0'),
          fechaPrimeraCuota: d.fechaPrimeraCuota,
        };
        const r = regla(() =>
          estudioCompraLeasing({
            precioContado: precio,
            leasing,
            fecha: d.fecha,
            tasaDescuentoPb: d.tasaDescuentoPb,
            caja,
          }),
        );
        const [x] = await tx
          .insert(leaseStudies)
          .values({
            companyId,
            createdBy: userId,
            kind: 'compra_leasing',
            equipoId: d.equipoId ?? null,
            studyDate: d.fecha,
            description: d.descripcion,
            discountRateBp: d.tasaDescuentoPb,
            cashAvailableCents: caja.disponible,
            cashBufferCents: caja.colchon,
            params: foto({ precioContado: precio, ...leasing }),
            result: foto(r),
            recommendation: r.recomendacion,
          })
          .returning();
        return { respuesta: dtoEstudio(x!), entidadId: x!.id };
      },
    );
  }

  proponerCancelacion(
    leasingId: string,
    d: EstudioCancelacionInput,
    clave?: string,
  ) {
    this.exigirFecha(d.fecha);
    return this.escribir(
      {
        entidad: 'lease_study',
        ruta: `leasing/${leasingId}/estudio-cancelacion`,
        cuerpo: d,
        clave,
        cerrojo: `leasing-id:${leasingId}`,
      },
      async (tx, companyId, userId) => {
        const l = await this.buscarLeasing(tx, companyId, leasingId, true);
        if (l.status !== 'vigente')
          throw conflicto(E.NO_VIGENTE, 'El leasing ya está cancelado');
        const [abierto] = await tx
          .select({ id: leaseStudies.id })
          .from(leaseStudies)
          .where(
            and(
              eq(leaseStudies.companyId, companyId),
              eq(leaseStudies.leaseId, leasingId),
              eq(leaseStudies.status, 'propuesto'),
            ),
          );
        if (abierto)
          throw conflicto(
            E.ESTUDIO_ABIERTO,
            'Ya hay un estudio de cancelación sin decidir para este leasing',
          );
        const caja = {
          disponible: BigInt(d.cajaDisponibleCentimos),
          colchon: BigInt(d.colchonCajaCentimos ?? '0'),
        };
        const r = regla(() =>
          estudioCancelacion({
            cuadro: cuadroLeasing(condiciones(l)),
            principal: l.principalCents,
            fecha: d.fecha,
            comisionPb: l.cancellationFeeBp,
            tasaDescuentoPb: d.tasaDescuentoPb,
            caja,
          }),
        );
        const [x] = await tx
          .insert(leaseStudies)
          .values({
            companyId,
            createdBy: userId,
            kind: 'cancelacion',
            equipoId: l.equipoId,
            leaseId: l.id,
            leaseVersion: l.version,
            studyDate: d.fecha,
            description: `Cancelación anticipada del leasing ${l.reference}`,
            discountRateBp: d.tasaDescuentoPb,
            cashAvailableCents: caja.disponible,
            cashBufferCents: caja.colchon,
            params: foto({
              comisionPb: l.cancellationFeeBp,
              ...condiciones(l),
            }),
            result: foto(r),
            recommendation: r.recomendacion,
          })
          .returning();
        return { respuesta: dtoEstudio(x!), entidadId: x!.id };
      },
    );
  }

  private async paraDecidir(
    tx: Tx,
    companyId: string,
    userId: string,
    id: string,
    version: number,
  ) {
    const x = await this.buscarEstudio(tx, companyId, id, true);
    if (x.version !== version) throw conflictoVersion(x.version);
    if (x.status !== 'propuesto')
      throw conflicto(
        E.ESTUDIO_ESTADO,
        `El estudio está ${x.status}: solo se decide uno propuesto`,
      );
    if (x.createdBy === userId)
      throw sodConflicto(
        'Quien propuso el estudio no puede decidirlo: lo hace otra persona',
      );
    return x;
  }

  /**
   * Aprueba la recomendación (otra persona que quien la propuso). Una
   * cancelación recomendada cancela el leasing a la fecha del estudio con su
   * coste; si el contrato cambió desde la propuesta, hay que volver a estudiar.
   */
  aprobar(id: string, ifMatch?: string, clave?: string) {
    const version = exigirIfMatchPositivo(ifMatch, 'el estudio');
    return this.escribir(
      {
        entidad: 'lease_study',
        ruta: `leasing/estudios/${id}/aprobar`,
        cuerpo: {},
        clave,
        version,
        cerrojo: `estudio-id:${id}`,
      },
      async (tx, companyId, userId) => {
        const x = await this.paraDecidir(tx, companyId, userId, id, version);
        // Primero el estudio: el trigger del leasing exige que esté aprobado.
        const [n] = await tx
          .update(leaseStudies)
          .set({
            status: 'aprobado',
            reviewedBy: userId,
            reviewedAt: new Date(),
            version: x.version + 1,
          })
          .where(
            and(eq(leaseStudies.companyId, companyId), eq(leaseStudies.id, id)),
          )
          .returning();
        if (x.kind === 'cancelacion') {
          const l = await this.buscarLeasing(tx, companyId, x.leaseId!, true);
          if (l.version !== x.leaseVersion || l.status !== 'vigente')
            throw conflicto(
              E.ESTUDIO_DESFASADO,
              'El leasing ha cambiado desde el estudio: recházalo y vuelve a estudiarlo',
            );
          if (x.recommendation === 'cancelar') {
            const coste = BigInt(
              (x.result as { costeCancelar: string }).costeCancelar,
            );
            await tx
              .update(equipmentLeases)
              .set({
                status: 'cancelado',
                cancelledOn: x.studyDate,
                cancellationCostCents: coste,
                cancellationStudyId: x.id,
                version: l.version + 1,
              })
              .where(
                and(
                  eq(equipmentLeases.companyId, companyId),
                  eq(equipmentLeases.id, l.id),
                ),
              );
          }
        }
        return {
          respuesta: dtoEstudio(n!),
          entidadId: id,
          anterior: dtoEstudio(x),
        };
      },
    );
  }

  rechazar(
    id: string,
    d: RechazarEstudioInput,
    ifMatch?: string,
    clave?: string,
  ) {
    const version = exigirIfMatchPositivo(ifMatch, 'el estudio');
    return this.escribir(
      {
        entidad: 'lease_study',
        ruta: `leasing/estudios/${id}/rechazar`,
        cuerpo: d,
        clave,
        version,
        cerrojo: `estudio-id:${id}`,
      },
      async (tx, companyId, userId) => {
        const x = await this.paraDecidir(tx, companyId, userId, id, version);
        const [n] = await tx
          .update(leaseStudies)
          .set({
            status: 'rechazado',
            reviewedBy: userId,
            reviewedAt: new Date(),
            reviewReason: d.motivo,
            version: x.version + 1,
          })
          .where(
            and(eq(leaseStudies.companyId, companyId), eq(leaseStudies.id, id)),
          )
          .returning();
        return {
          respuesta: dtoEstudio(n!),
          entidadId: id,
          anterior: dtoEstudio(x),
        };
      },
    );
  }

  /* ─────────────────────────── equipos ─────────────────────────── */

  /**
   * Coste total del equipo en el periodo: el TCO de la Fase 26 más los
   * intereses de sus leasings, el coste horario y la tarifa con margen; y
   * las pólizas de flota que lo cubren, con su prima prorrateada (informativa:
   * el seguro del TCO es el de los costes operativos).
   */
  async costeEquipo(equipoId: string, q: CosteEquipoQuery) {
    await this.ambitoEmpresa();
    if (daysBetween(q.desde, q.hasta) > 366)
      throw noValido(E.RANGO, 'El periodo no puede superar un año');
    const x = await this.explotacionSvc.explotacion({
      desde: q.desde,
      hasta: q.hasta,
      equipoId,
      jornadaHoras: 8,
    });
    return this.leer(async (tx, companyId) => {
      const e = await this.equipo(tx, companyId, equipoId);
      // La ruta admite el UUID en mayúsculas; Postgres lo devuelve en minúsculas.
      const fila = x.equipos.find((f) => f.equipoId === equipoId.toLowerCase());
      const leases = await tx
        .select()
        .from(equipmentLeases)
        .where(
          and(
            eq(equipmentLeases.companyId, companyId),
            eq(equipmentLeases.equipoId, equipoId),
          ),
        );
      const intereses = leases.reduce(
        (s, l) => s + interesesPeriodo(cuadroVigente(l), q.desde, q.hasta),
        0n,
      );
      const c = regla(() =>
        costeTotalEquipo({
          amortizacion: toCents(fila?.coste.amortizacion ?? 0),
          mantenimiento: toCents(fila?.coste.mantenimiento ?? 0),
          combustible: toCents(fila?.coste.combustible ?? 0),
          seguro: toCents(fila?.coste.seguro ?? 0),
          otros: toCents(fila?.coste.otros ?? 0),
          interesesLeasing: intereses,
          horasCentesimas: toCents(fila?.horasTrabajadas ?? 0),
          margenPb: Number(q.margenPb ?? 0),
        }),
      );
      const polizas = await this.polizasEquipo(
        tx,
        companyId,
        [equipoId],
        q.desde,
        q.hasta,
      );
      const avisos: string[] = [];
      if (leases.length > 0 && c.amortizacion === 0n)
        avisos.push(
          'Equipo en leasing sin amortización en el periodo: revisa que esté dado de alta como activo fijo',
        );
      if (polizas.length === 0)
        avisos.push('Equipo sin póliza de flota vigente en el periodo');
      return {
        equipoId,
        nombre: e.nombre,
        desde: q.desde,
        hasta: q.hasta,
        margenPb: Number(q.margenPb ?? 0),
        horasTrabajadas: fila?.horasTrabajadas ?? 0,
        imputadoObrasCentimos: toCents(fila?.coste.imputadoObras ?? 0),
        amortizacionCentimos: c.amortizacion,
        mantenimientoCentimos: c.mantenimiento,
        combustibleCentimos: c.combustible,
        seguroCentimos: c.seguro,
        otrosCentimos: c.otros,
        interesesLeasingCentimos: c.interesesLeasing,
        totalCentimos: c.total,
        costeHoraCentimos: c.costeHora,
        tarifaConMargenCentimos: c.tarifaConMargen,
        tarifaVigente: e.tarifaInternaHora,
        polizas,
        avisos,
      };
    });
  }

  /** Pólizas activas ligadas a los equipos que se solapan con el periodo. */
  private async polizasEquipo(
    tx: Tx,
    companyId: string,
    ids: string[],
    desde: string,
    hasta: string,
  ) {
    if (ids.length === 0) return [];
    const filas = await tx
      .select()
      .from(insurancePolicies)
      .where(
        and(
          eq(insurancePolicies.companyId, companyId),
          inArray(insurancePolicies.equipoId, ids),
          eq(insurancePolicies.status, 'activa'),
          lte(insurancePolicies.startDate, hasta),
          gte(insurancePolicies.endDate, desde),
        ),
      );
    return filas.map((p) => {
      const dias = BigInt(daysBetween(p.startDate, p.endDate) + 1);
      const ini = p.startDate > desde ? p.startDate : desde;
      const fin = p.endDate < hasta ? p.endDate : hasta;
      const solape = BigInt(daysBetween(ini, fin) + 1);
      return {
        id: p.id,
        equipoId: p.equipoId!,
        numero: p.policyNumber,
        descripcion: p.description,
        inicio: p.startDate,
        fin: p.endDate,
        primaCentimos: p.premiumCents,
        primaPeriodoCentimos: mulDivRound(p.premiumCents, solape, dias),
        version: p.version,
      };
    });
  }

  /**
   * Seguros de flota a una fecha: equipos en servicio (no de baja) con sus
   * pólizas vigentes y los que no tienen ninguna (alerta).
   */
  segurosFlota(fecha = todayIso()) {
    return this.leer(async (tx, companyId) => {
      const lista = await tx
        .select({
          id: equipos.id,
          nombre: equipos.nombre,
          codigo: equipos.codigo,
        })
        .from(equipos)
        .where(
          and(
            eq(equipos.companyId, companyId),
            isNull(equipos.deletedAt),
            ne(equipos.estado, 'baja'),
          ),
        )
        .orderBy(asc(equipos.nombre));
      const polizas = await this.polizasEquipo(
        tx,
        companyId,
        lista.map((e) => e.id),
        fecha,
        fecha,
      );
      const filas = lista.map((e) => {
        const suyas = polizas.filter((p) => p.equipoId === e.id);
        return {
          equipoId: e.id,
          nombre: e.nombre,
          codigo: e.codigo,
          cubierto: suyas.length > 0,
          polizas: suyas,
        };
      });
      return {
        fecha,
        equipos: filas,
        sinSeguro: filas.filter((f) => !f.cubierto).length,
      };
    });
  }

  /** Liga (o desliga, con null) una póliza activa de la Fase 56 a un equipo. */
  vincularSeguro(
    polizaId: string,
    d: VincularSeguroInput,
    ifMatch?: string,
    clave?: string,
  ) {
    const version = exigirIfMatchPositivo(ifMatch, 'la póliza');
    return this.escribir(
      {
        entidad: 'insurance_policy_fleet',
        ruta: `seguros-flota/${polizaId}/equipo`,
        cuerpo: d,
        clave,
        version,
        cerrojo: `poliza-id:${polizaId}`,
      },
      async (tx, companyId) => {
        const [p] = await tx
          .select()
          .from(insurancePolicies)
          .where(
            and(
              eq(insurancePolicies.companyId, companyId),
              eq(insurancePolicies.id, polizaId),
            ),
          )
          .for('no key update');
        if (!p) throw noEncontrado(E.POLIZA, 'Póliza no encontrada');
        if (p.version !== version) throw conflictoVersion(p.version);
        if (p.status !== 'activa')
          throw conflicto(
            E.POLIZA,
            'Solo se liga a un equipo una póliza activa',
          );
        if (d.equipoId) await this.equipo(tx, companyId, d.equipoId);
        const [n] = await tx
          .update(insurancePolicies)
          .set({ equipoId: d.equipoId, version: p.version + 1 })
          .where(
            and(
              eq(insurancePolicies.companyId, companyId),
              eq(insurancePolicies.id, polizaId),
            ),
          )
          .returning();
        const dto = (x: typeof n) => ({
          id: x!.id,
          numero: x!.policyNumber,
          equipoId: x!.equipoId,
          version: x!.version,
        });
        return { respuesta: dto(n), entidadId: polizaId, anterior: dto(p) };
      },
    );
  }

  /**
   * Previsión de la próxima revisión de cada plan activo del equipo: ritmo de
   * uso de las lecturas de los últimos 90 días y, por calendario, la última
   * revisión más la periodicidad.
   */
  prevision(equipoId: string, fecha = todayIso()) {
    return this.leer(async (tx, companyId) => {
      const e = await this.equipo(tx, companyId, equipoId);
      const lecturas = await tx
        .select()
        .from(equipoLecturasContador)
        .where(
          and(
            eq(equipoLecturasContador.companyId, companyId),
            eq(equipoLecturasContador.equipoId, equipoId),
            lte(equipoLecturasContador.fecha, fecha),
          ),
        )
        .orderBy(
          asc(equipoLecturasContador.fecha),
          asc(equipoLecturasContador.createdAt),
        );
      const desde = addDays(fecha, -90);
      const deTipo = (tipo: 'horas' | 'km' | 'ciclos') =>
        lecturas.filter((l) => l.tipo === tipo);
      const ritmo = (tipo: 'horas' | 'km' | 'ciclos') =>
        ritmoUso(
          deTipo(tipo)
            .filter((l) => l.fecha >= desde)
            .map((l) => ({ fecha: l.fecha, valor: toCents(l.valor) })),
        );
      /** Contador a la fecha: la última lectura hasta ella; sin lecturas, el vigente. */
      const contador = (tipo: 'horas' | 'km' | 'ciclos', vigente: string) =>
        toCents(deTipo(tipo).at(-1)?.valor ?? vigente);
      const ritmos = {
        horas: ritmo('horas'),
        km: ritmo('km'),
        ciclos: ritmo('ciclos'),
      };
      const actual = {
        horas: contador('horas', e.contadorHoras),
        km: contador('km', e.contadorKm),
        ciclos: contador('ciclos', e.contadorCiclos),
      };
      const planes = await tx
        .select()
        .from(planesMantenimiento)
        .where(
          and(
            eq(planesMantenimiento.companyId, companyId),
            eq(planesMantenimiento.equipoId, equipoId),
            eq(planesMantenimiento.activo, true),
          ),
        )
        .orderBy(asc(planesMantenimiento.nombre));
      return {
        equipoId,
        nombre: e.nombre,
        fecha,
        ritmoDiaCentesimas: ritmos,
        planes: planes.map((p) => {
          const usos = (
            [
              ['horas', p.intervaloHoras, p.ultimaHoras],
              ['km', p.intervaloKm, p.ultimaKm],
              ['ciclos', p.intervaloCiclos, p.ultimaCiclos],
            ] as const
          )
            .filter(([, intervalo]) => intervalo !== null)
            .map(([criterio, intervalo, ultima]) => ({
              criterio,
              intervalo: toCents(intervalo!),
              ultima: toCents(ultima ?? '0'),
              actual: actual[criterio],
              ritmoDia: ritmos[criterio],
            }));
          const r = previsionRevision({
            hoy: fecha,
            periodicidadDias: p.periodicidadDias,
            ultimaFecha: p.ultimaFecha,
            usos,
          });
          return { planId: p.id, nombre: p.nombre, tipo: p.tipo, ...r };
        }),
      };
    });
  }
}
