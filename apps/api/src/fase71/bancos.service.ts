import { randomUUID } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import { and, asc, desc, eq, sql } from 'drizzle-orm';
import {
  bankFacilities,
  bankFacilityBalances,
  bankGuaranteeLines,
  cashInvestments,
  cirbeImports,
  companies,
  contacts,
  creditLines,
  equipmentLeases,
  ledgerAccounts,
  loanSchedules,
  type Tx,
} from '@erp/db';
import {
  CODIGOS_ERROR_FASE71 as E,
  CUENTAS_FASE71,
  DIAS_AVISO_VENCIMIENTO,
  GRUPOS_CIERRE_FINANCIERO,
  addDays,
  centsToNumeric,
  conciliarCirbe,
  costeEfectivoCuadro,
  cuadroPrestamo,
  cuentaColocacion,
  hoyMadrid,
  interesesDevengadosCuadro,
  reclasificacionCortoPlazo,
  rendimientoColocacion,
  repartoPlazos,
  toCents,
  type ActualizarPosicionInput,
  type CancelarPosicionInput,
  type CierreFinancieroInput,
  type ColocacionInput,
  type ColocacionesQuery,
  type ExcedentesQuery,
  type GrupoCierreFinanciero,
  type ImportarCirbeInput,
  type LiquidarColocacionInput,
  type MotivoBancosInput,
  type PosicionBancariaInput,
  type RiesgoEntidad,
  type TipoColocacion,
} from '@erp/shared';
import { AuditService } from '../audit/audit.service';
import { cambiarEstado } from '../common/cambiar-estado';
import { conflictoVersion, exigirIfMatchPositivo } from '../common/version';
import { ContabilidadService } from '../contabilidad/contabilidad.service';
import { DbService } from '../db/db.service';
import { listarOfertas } from '../fase55/ofertas';
import { leerRatios } from '../fase55/saldos';
import {
  conflicto,
  noEncontrado,
  noValido,
  sodConflicto,
} from '../fase64/comun';
import { escribir67 } from '../fase67/comun';
import { ambitoEmpresa71, exigirNoFutura, leer71, regla71 } from './comun';
import { CovenantsService } from './covenants.service';
import {
  cajaMinimaDesde,
  cuadrePool,
  leerColocaciones,
  leerDeudaConCuadro,
  leerMayor,
  leerPosiciones,
  riesgosDelPool,
  type Facilidad,
  type Posicion,
} from './lectura';

type Colocacion = typeof cashInvestments.$inferSelect;
type Informe = typeof cirbeImports.$inferSelect;
type LineaCirbe = ImportarCirbeInput['lineas'][number];

const dtoPosicion = (p: Posicion) => ({
  posicionId: p.posicionId,
  origenId: p.origenId,
  tipo: p.tipo,
  entidad: p.entidad,
  codigoEntidad: p.codigoEntidad,
  referencia: p.referencia,
  limiteCentimos: p.limite,
  dispuestoCentimos: p.dispuesto,
  disponibleCentimos: p.disponible,
  cortoPlazoCentimos: p.corto,
  largoPlazoCentimos: p.largo,
  saldoCentimos: p.saldo,
  fechaInicio: p.inicio,
  fechaVencimiento: p.vencimiento,
  tipoInteresPb: p.tipoPb,
  costeAnualCentimos: p.costeAnual,
  costeEfectivoPb: p.costeEfectivoPb,
  fechaDispuesto: p.dispuestoA,
  version: p.version,
});

const dtoFacilidad = (f: Facilidad) => ({
  id: f.id,
  tipo: f.kind,
  referencia: f.reference,
  entidad: f.entity,
  codigoEntidad: f.entityCode,
  origenId: f.creditLineId ?? f.leaseId ?? f.guaranteeLineId,
  limiteCentimos: f.limitCents,
  dispuestoCentimos: f.drawnCents,
  fechaDispuesto: f.drawnOn,
  tipoInteresPb: f.rateBp,
  fechaInicio: f.startDate,
  fechaVencimiento: f.maturityDate,
  plazoMeses: f.termMonths,
  cuotaCentimos: f.installmentCents,
  comisionAperturaPb: f.openingFeeBp,
  gastosEstudioCentimos: f.studyFeeCents,
  comisionNoDisposicionPb: f.unusedFeeBp,
  estado: f.status,
  canceladaEn: f.cancelledOn,
  motivoCancelacion: f.cancelReason,
  creadaPor: f.createdBy,
  creadaEn: f.createdAt,
  version: f.version,
});

const dtoColocacion = (c: Colocacion, fecha = hoyMadrid()) => {
  const r = rendimientoColocacion(
    {
      principal: c.principalCents,
      tipoPb: c.rateBp,
      inicio: c.startDate,
      vencimiento: c.maturityDate,
    },
    fecha,
  );
  return {
    id: c.id,
    referencia: c.reference,
    tipo: c.kind,
    entidad: c.entity,
    principalCentimos: c.principalCents,
    tipoInteresPb: c.rateBp,
    fechaInicio: c.startDate,
    fechaVencimiento: c.maturityDate,
    notas: c.notes,
    estado: c.status,
    dias: r.dias,
    interesesEsperadosCentimos: r.esperado,
    interesesDevengadosCentimos: c.status === 'vigente' ? r.devengado : 0n,
    propuestaPor: c.createdBy,
    propuestaEn: c.createdAt,
    revisadaPor: c.reviewedBy,
    revisadaEn: c.reviewedAt,
    motivoRevision: c.reviewReason,
    asientoId: c.entryId,
    liquidadaEn: c.settledOn,
    interesesCentimos: c.interestCents,
    retencionCentimos: c.withholdingCents,
    asientoLiquidacionId: c.settlementEntryId,
    motivoAnulacion: c.cancelReason,
    version: c.version,
  };
};

/** [cuenta, debe, haber] en céntimos. */
type Apunte = [string, bigint, bigint];
const apunte = (cuenta: string, saldo: bigint): Apunte =>
  saldo >= 0n ? [cuenta, saldo, 0n] : [cuenta, 0n, -saldo];

/**
 * Financiación bancaria (Fase 71): pool por entidad con su coste y su cuadre
 * con el mayor, cuadros de préstamo, conciliación con la CIRBE, cierre
 * financiero (corto plazo e intereses devengados), colocación de excedentes
 * (propone administración, decide otra persona) y pack para bancos.
 */
@Injectable()
export class BancosService {
  constructor(
    private readonly dbs: DbService,
    private readonly audit: AuditService,
    private readonly contabilidad: ContabilidadService,
    private readonly covenantsSvc: CovenantsService,
  ) {}

  private async escribir<T>(
    o: {
      entidad:
        | 'bank_facility'
        | 'cirbe_import'
        | 'cash_investment'
        | 'financing_close';
      ruta: string;
      metodo?: 'POST' | 'PUT';
      cuerpo: unknown;
      clave: string | undefined;
      version?: number;
      cerrojo: string;
    },
    ejecutar: Parameters<typeof escribir67<T>>[3],
  ) {
    await ambitoEmpresa71(this.dbs);
    return escribir67<T>(
      this.dbs,
      this.audit,
      { metodo: 'POST', ...o, fase: 71 },
      ejecutar,
    );
  }

  /* ─────────────────────────── pool ─────────────────────────── */

  pool(fecha = hoyMadrid()) {
    return leer71(this.dbs, (tx, companyId) =>
      this.leerPool(tx, companyId, fecha),
    );
  }

  private async leerPool(tx: Tx, companyId: string, fecha: string) {
    const posiciones = await leerPosiciones(tx, companyId, fecha);
    const entidades = new Map<
      string,
      {
        entidad: string;
        limite: bigint;
        dispuesto: bigint;
        avales: bigint;
        disponible: bigint;
        costeAnual: bigint;
      }
    >();
    for (const p of posiciones) {
      if (p.tipo === 'cuenta') continue;
      const clave = p.codigoEntidad ?? p.entidad.toLowerCase();
      const e = entidades.get(clave) ?? {
        entidad: p.entidad,
        limite: 0n,
        dispuesto: 0n,
        avales: 0n,
        disponible: 0n,
        costeAnual: 0n,
      };
      e.limite += p.limite ?? 0n;
      if (p.tipo === 'avales') e.avales += p.dispuesto;
      else e.dispuesto += p.dispuesto;
      e.disponible += p.disponible;
      e.costeAnual += p.costeAnual ?? 0n;
      entidades.set(clave, e);
    }
    const suma = (f: (p: Posicion) => bigint) =>
      posiciones.reduce((s, p) => s + f(p), 0n);
    const cuadre = await cuadrePool(tx, companyId, fecha, posiciones);
    return {
      fecha,
      totales: {
        // El confirming es deuda con proveedores, no bancaria, en el mayor;
        // en el pool cuenta como riesgo dispuesto con la entidad.
        dispuestoCentimos: suma((p) =>
          p.tipo === 'avales' ? 0n : p.dispuesto,
        ),
        avalesCentimos: suma((p) => (p.tipo === 'avales' ? p.dispuesto : 0n)),
        // Caja disponible en líneas: los avales no son caja.
        disponibleCentimos: suma((p) =>
          p.tipo === 'avales' ? 0n : p.disponible,
        ),
        disponibleAvalesCentimos: suma((p) =>
          p.tipo === 'avales' ? p.disponible : 0n,
        ),
        saldoCuentasCentimos: suma((p) => p.saldo ?? 0n),
      },
      entidades: [...entidades.values()]
        .sort((a, b) => a.entidad.localeCompare(b.entidad, 'es'))
        .map((e) => ({
          entidad: e.entidad,
          limiteCentimos: e.limite,
          dispuestoCentimos: e.dispuesto,
          avalesCentimos: e.avales,
          disponibleCentimos: e.disponible,
          costeAnualLineasCentimos: e.costeAnual,
        })),
      posiciones: posiciones.map(dtoPosicion),
      cuadre,
      cuadra: cuadre.every((g) => g.diferenciaCentimos === 0n),
    };
  }

  posicion(id: string, fecha = hoyMadrid()) {
    return leer71(this.dbs, async (tx, companyId) => {
      const f = await this.buscarPosicion(tx, companyId, id);
      if (f.kind !== 'prestamo') return { ...dtoFacilidad(f), prestamo: null };
      const filas = (
        await tx
          .select()
          .from(loanSchedules)
          .where(
            and(
              eq(loanSchedules.companyId, companyId),
              eq(loanSchedules.facilityId, id),
            ),
          )
          .orderBy(loanSchedules.number)
      ).map((c) => ({
        numero: c.number,
        tipo: 'cuota' as const,
        fecha: c.dueDate,
        importe: c.amountCents,
        intereses: c.interestCents,
        capital: c.principalCents,
        pendiente: c.outstandingCents,
      }));
      const r = repartoPlazos(filas, fecha);
      const viva =
        f.startDate! <= fecha && (!f.cancelledOn || f.cancelledOn > fecha);
      return {
        ...dtoFacilidad(f),
        prestamo: {
          fecha,
          capitalVivoCentimos: viva ? r.vivo : 0n,
          cortoPlazoCentimos: viva ? r.corto : 0n,
          largoPlazoCentimos: viva ? r.largo : 0n,
          interesesDevengadosCentimos: viva
            ? interesesDevengadosCuadro(filas, fecha, f.startDate!)
            : 0n,
          costeEfectivoPb: costeEfectivoCuadro(f.limitCents!, filas, {
            aperturaPb: f.openingFeeBp,
            estudio: f.studyFeeCents,
          }),
          cuadro: filas,
        },
      };
    });
  }

  private async buscarPosicion(
    tx: Tx,
    companyId: string,
    id: string,
    bloquear = false,
  ) {
    const q = tx
      .select()
      .from(bankFacilities)
      .where(
        and(eq(bankFacilities.companyId, companyId), eq(bankFacilities.id, id)),
      );
    const [f] = bloquear ? await q.for('no key update') : await q;
    if (!f) throw noEncontrado(E.POSICION, 'Posición bancaria no encontrada');
    return f;
  }

  /** Entidad del registro de origen; 404 si no es de la empresa. */
  private async entidadOrigen(
    tx: Tx,
    companyId: string,
    tipo: 'poliza' | 'leasing' | 'avales',
    id: string,
  ): Promise<string | null> {
    const noEsta = () =>
      noEncontrado(E.ORIGEN, 'La póliza, leasing o línea de avales no existe');
    if (tipo === 'poliza') {
      const [l] = await tx
        .select({ entidad: creditLines.entity })
        .from(creditLines)
        .where(
          and(eq(creditLines.companyId, companyId), eq(creditLines.id, id)),
        );
      if (!l) throw noEsta();
      return l.entidad;
    }
    if (tipo === 'avales') {
      const [l] = await tx
        .select({ entidad: bankGuaranteeLines.issuer })
        .from(bankGuaranteeLines)
        .where(
          and(
            eq(bankGuaranteeLines.companyId, companyId),
            eq(bankGuaranteeLines.id, id),
          ),
        );
      if (!l) throw noEsta();
      return l.entidad;
    }
    const [l] = await tx
      .select({ entidad: contacts.legalName })
      .from(equipmentLeases)
      .leftJoin(
        contacts,
        and(
          eq(contacts.companyId, equipmentLeases.companyId),
          eq(contacts.id, equipmentLeases.contactId),
        ),
      )
      .where(
        and(
          eq(equipmentLeases.companyId, companyId),
          eq(equipmentLeases.id, id),
        ),
      );
    if (!l) throw noEsta();
    return l.entidad;
  }

  crearPosicion(d: PosicionBancariaInput, clave?: string) {
    return this.escribir(
      {
        entidad: 'bank_facility',
        ruta: 'bancos/posiciones',
        cuerpo: d,
        clave,
        cerrojo: 'posiciones',
      },
      async (tx, companyId, userId) => {
        const [ya] = await tx
          .select({ id: bankFacilities.id })
          .from(bankFacilities)
          .where(
            and(
              eq(bankFacilities.companyId, companyId),
              eq(bankFacilities.reference, d.referencia),
            ),
          );
        if (ya)
          throw conflicto(
            E.REFERENCIA,
            `Ya hay una posición con la referencia ${d.referencia}`,
          );
        const comunes = {
          companyId,
          createdBy: userId,
          kind: d.tipo,
          reference: d.referencia,
          entityCode: d.codigoEntidad ?? null,
          openingFeeBp: d.comisionAperturaPb ?? 0,
          studyFeeCents: BigInt(d.gastosEstudioCentimos ?? '0'),
        };
        const insertar = async (v: typeof bankFacilities.$inferInsert) =>
          (await tx.insert(bankFacilities).values(v).returning())[0]!;
        let f: Facilidad;
        if (d.tipo === 'prestamo') {
          const k = regla71(() =>
            cuadroPrestamo({
              principal: BigInt(d.principalCentimos),
              tipoPb: d.tipoInteresPb,
              plazoMeses: d.plazoMeses,
              fechaPrimeraCuota: d.fechaPrimeraCuota,
            }),
          );
          f = await insertar({
            ...comunes,
            entity: d.entidad,
            limitCents: BigInt(d.principalCentimos),
            rateBp: d.tipoInteresPb,
            startDate: d.fechaInicio,
            maturityDate: k.filas.at(-1)!.fecha,
            termMonths: d.plazoMeses,
            installmentCents: k.cuota,
          });
          await tx.insert(loanSchedules).values(
            k.filas.map((x) => ({
              companyId,
              facilityId: f.id,
              number: x.numero,
              dueDate: x.fecha,
              amountCents: x.importe,
              interestCents: x.intereses,
              principalCents: x.capital,
              outstandingCents: x.pendiente,
            })),
          );
        } else if ('origenId' in d) {
          const origen = await this.entidadOrigen(
            tx,
            companyId,
            d.tipo,
            d.origenId,
          );
          if (origen && d.entidad && d.entidad !== origen)
            throw noValido(
              E.POSICION_CAMPO,
              `La entidad la fija el registro de origen: ${origen}`,
            );
          const entidad = origen ?? d.entidad;
          if (!entidad)
            throw noValido(
              E.DATOS,
              'El leasing no tiene entidad financiera: indícala',
            );
          const enlace = {
            poliza: 'creditLineId',
            leasing: 'leaseId',
            avales: 'guaranteeLineId',
          }[d.tipo] as 'creditLineId' | 'leaseId' | 'guaranteeLineId';
          const [enlazada] = await tx
            .select({ reference: bankFacilities.reference })
            .from(bankFacilities)
            .where(
              and(
                eq(bankFacilities.companyId, companyId),
                eq(bankFacilities[enlace], d.origenId),
                eq(bankFacilities.status, 'activa'),
              ),
            );
          if (enlazada)
            throw conflicto(
              E.ORIGEN_ENLAZADO,
              `Ya está en el pool con la referencia ${enlazada.reference}`,
            );
          f = await insertar({
            ...comunes,
            entity: entidad,
            [enlace]: d.origenId,
            unusedFeeBp: d.comisionNoDisposicionPb ?? 0,
          });
        } else {
          exigirNoFutura(d.fechaDispuesto);
          f = await insertar({
            ...comunes,
            entity: d.entidad,
            unusedFeeBp: d.comisionNoDisposicionPb ?? 0,
            limitCents: BigInt(d.limiteCentimos),
            drawnCents: BigInt(d.dispuestoCentimos),
            drawnOn: d.fechaDispuesto,
            rateBp: d.tipoInteresPb,
            startDate: d.fechaInicio,
            maturityDate: d.fechaVencimiento,
          });
          await this.anotarDispuesto(tx, f);
        }
        return { respuesta: dtoFacilidad(f), entidadId: f.id };
      },
    );
  }

  actualizarPosicion(
    id: string,
    d: ActualizarPosicionInput,
    ifMatch?: string,
    clave?: string,
  ) {
    const version = exigirIfMatchPositivo(ifMatch, 'la posición bancaria');
    return this.escribir(
      {
        entidad: 'bank_facility',
        ruta: `bancos/posiciones/${id}`,
        metodo: 'PUT',
        cuerpo: d,
        clave,
        version,
        cerrojo: 'posiciones',
      },
      async (tx, companyId) => {
        const f = await this.paraCambiar(tx, companyId, id, version);
        const informada = f.drawnCents !== null;
        const deLinea = [
          d.limiteCentimos,
          d.dispuestoCentimos,
          d.tipoInteresPb,
          d.fechaVencimiento,
        ].some((x) => x !== undefined);
        if (deLinea && !informada)
          throw noValido(
            E.POSICION_CAMPO,
            'Límite, dispuesto, tipo y vencimiento salen del registro de origen o del cuadro',
          );
        if (d.comisionNoDisposicionPb && f.kind === 'prestamo')
          throw noValido(
            E.POSICION_CAMPO,
            'Un préstamo no tiene comisión de no disposición',
          );
        if (d.fechaDispuesto) {
          exigirNoFutura(d.fechaDispuesto);
          if (d.fechaDispuesto < f.drawnOn!)
            throw noValido(
              E.FECHA,
              `El dispuesto ya está informado a ${f.drawnOn}`,
            );
        }
        const limite = d.limiteCentimos
          ? BigInt(d.limiteCentimos)
          : f.limitCents;
        const dispuesto =
          d.dispuestoCentimos === undefined
            ? f.drawnCents
            : BigInt(d.dispuestoCentimos);
        if (informada && dispuesto! > limite!)
          throw noValido(E.DATOS, 'El dispuesto no puede superar el límite');
        const vence = d.fechaVencimiento ?? f.maturityDate;
        if (informada && vence! <= f.startDate!)
          throw noValido(E.DATOS, 'El vencimiento es posterior al inicio');
        const [n] = await tx
          .update(bankFacilities)
          .set({
            entityCode: d.codigoEntidad ?? f.entityCode,
            openingFeeBp: d.comisionAperturaPb ?? f.openingFeeBp,
            studyFeeCents:
              d.gastosEstudioCentimos === undefined
                ? f.studyFeeCents
                : BigInt(d.gastosEstudioCentimos),
            unusedFeeBp: d.comisionNoDisposicionPb ?? f.unusedFeeBp,
            limitCents: limite,
            drawnCents: dispuesto,
            drawnOn: d.fechaDispuesto ?? f.drawnOn,
            rateBp: d.tipoInteresPb ?? f.rateBp,
            maturityDate: vence,
            version: f.version + 1,
          })
          .where(
            and(
              eq(bankFacilities.companyId, companyId),
              eq(bankFacilities.id, id),
            ),
          )
          .returning();
        if (d.dispuestoCentimos !== undefined)
          await this.anotarDispuesto(tx, n!);
        return {
          respuesta: dtoFacilidad(n!),
          entidadId: id,
          anterior: dtoFacilidad(f),
        };
      },
    );
  }

  private async anotarDispuesto(tx: Tx, f: Facilidad) {
    await tx.insert(bankFacilityBalances).values({
      companyId: f.companyId,
      facilityId: f.id,
      balanceDate: f.drawnOn!,
      limitCents: f.limitCents!,
      drawnCents: f.drawnCents!,
    });
  }

  private async paraCambiar(
    tx: Tx,
    companyId: string,
    id: string,
    version: number,
  ) {
    const f = await this.buscarPosicion(tx, companyId, id, true);
    if (f.version !== version) throw conflictoVersion(f.version);
    if (f.status !== 'activa')
      throw conflicto(E.POSICION_CERRADA, 'La posición está cancelada');
    return f;
  }

  cancelarPosicion(
    id: string,
    d: CancelarPosicionInput,
    ifMatch?: string,
    clave?: string,
  ) {
    const version = exigirIfMatchPositivo(ifMatch, 'la posición bancaria');
    return this.escribir(
      {
        entidad: 'bank_facility',
        ruta: `bancos/posiciones/${id}/cancelar`,
        cuerpo: d,
        clave,
        version,
        cerrojo: 'posiciones',
      },
      async (tx, companyId) => {
        exigirNoFutura(d.fecha);
        const f = await this.paraCambiar(tx, companyId, id, version);
        if (f.startDate && d.fecha < f.startDate)
          throw noValido(E.FECHA, 'La cancelación es anterior al inicio');
        if (f.drawnCents)
          throw noValido(
            E.DATOS,
            'Con dispuesto no se cancela: informa antes un dispuesto de cero',
          );
        const n = await cambiarEstado(
          tx,
          bankFacilities,
          'bank_facility',
          id,
          'activa',
          'cancelada',
          { cancelledOn: d.fecha, cancelReason: d.motivo },
          version,
        );
        return {
          respuesta: dtoFacilidad(n),
          entidadId: id,
          anterior: dtoFacilidad(f),
        };
      },
    );
  }

  /* ─────────────────────────── CIRBE ─────────────────────────── */

  importarCirbe(d: ImportarCirbeInput, clave?: string) {
    return this.escribir(
      {
        entidad: 'cirbe_import',
        ruta: 'bancos/cirbe/importar',
        cuerpo: d,
        clave,
        cerrojo: 'cirbe',
      },
      async (tx, companyId, userId) => {
        exigirNoFutura(d.fecha);
        const [i] = await tx
          .insert(cirbeImports)
          .values({
            companyId,
            createdBy: userId,
            sequence: sql`(select coalesce(max(c.sequence), 0) + 1 from cirbe_imports c
              where c.company_id = ${companyId})`,
            reportDate: d.fecha,
            fileName: d.fichero ?? null,
            toleranceCents: BigInt(d.toleranciaCentimos ?? '0'),
            lines: d.lineas,
          })
          .returning();
        return {
          respuesta: await this.conciliacion(tx, companyId, i!),
          entidadId: i!.id,
        };
      },
    );
  }

  informesCirbe() {
    return leer71(this.dbs, async (tx, companyId) => {
      const filas = await tx
        .select()
        .from(cirbeImports)
        .where(eq(cirbeImports.companyId, companyId))
        .orderBy(desc(cirbeImports.reportDate), desc(cirbeImports.sequence));
      return filas.map((i) => ({
        id: i.id,
        fecha: i.reportDate,
        fichero: i.fileName,
        lineas: (i.lines as LineaCirbe[]).length,
        importadoPor: i.createdBy,
        importadoEn: i.createdAt,
      }));
    });
  }

  informeCirbe(id: string) {
    return leer71(this.dbs, async (tx, companyId) => {
      const [i] = await tx
        .select()
        .from(cirbeImports)
        .where(
          and(eq(cirbeImports.companyId, companyId), eq(cirbeImports.id, id)),
        );
      if (!i) throw noEncontrado(E.CIRBE, 'Informe CIRBE no encontrado');
      return this.conciliacion(tx, companyId, i);
    });
  }

  /** Informe frente al pool a su fecha, tal y como está el pool ahora. */
  private async conciliacion(
    tx: Tx,
    companyId: string,
    i: Informe,
    posiciones?: readonly Posicion[],
  ) {
    const cirbe = (i.lines as LineaCirbe[]).map((l): RiesgoEntidad => ({
      entidad: l.entidad,
      codigoEntidad: l.codigoEntidad ?? null,
      clase: l.clase,
      dispuesto: BigInt(l.dispuestoCentimos),
      disponible: BigInt(l.disponibleCentimos),
    }));
    const c = conciliarCirbe(
      riesgosDelPool(
        posiciones ?? (await leerPosiciones(tx, companyId, i.reportDate)),
      ),
      cirbe,
      i.toleranceCents,
    );
    return {
      id: i.id,
      fecha: i.reportDate,
      fichero: i.fileName,
      toleranciaCentimos: i.toleranceCents,
      importadoPor: i.createdBy,
      importadoEn: i.createdAt,
      cuadra: c.cuadra,
      lineas: c.lineas.map((l) => ({
        entidad: l.entidad,
        codigoEntidad: l.codigoEntidad,
        clase: l.clase,
        dispuestoPoolCentimos: l.dispuestoPool,
        dispuestoCirbeCentimos: l.dispuestoCirbe,
        diferenciaDispuestoCentimos: l.diferenciaDispuesto,
        disponiblePoolCentimos: l.disponiblePool,
        disponibleCirbeCentimos: l.disponibleCirbe,
        diferenciaDisponibleCentimos: l.diferenciaDisponible,
        cuadra: l.cuadra,
      })),
    };
  }

  private async ultimaCirbe(tx: Tx, companyId: string, fecha: string) {
    const [i] = await tx
      .select()
      .from(cirbeImports)
      .where(
        and(
          eq(cirbeImports.companyId, companyId),
          sql`${cirbeImports.reportDate} <= ${fecha}`,
        ),
      )
      .orderBy(desc(cirbeImports.reportDate), desc(cirbeImports.sequence))
      .limit(1);
    return i ? this.conciliacion(tx, companyId, i) : null;
  }

  /* ─────────────────────────── cierre financiero ─────────────────────────── */

  /** Vista previa del asiento de cierre: no contabiliza. */
  previsionCierre(d: CierreFinancieroInput) {
    return leer71(this.dbs, async (tx, companyId) => {
      const c = await this.calcularCierre(tx, companyId, d);
      return this.dtoCierre(c, null);
    });
  }

  private dtoCierre(
    c: Awaited<ReturnType<BancosService['calcularCierre']>>,
    asientoId: string | null,
  ) {
    return {
      fecha: c.fecha,
      grupos: c.grupos,
      devengo: c.devengo,
      apuntes: c.apuntes.map(([cuenta, debe, haber]) => ({
        cuenta,
        debeCentimos: debe,
        haberCentimos: haber,
      })),
      asientoId,
    };
  }

  /**
   * Lo que falta por contabilizar a fin de mes: traspaso entre largo y corto
   * plazo (170/520 y 174/524) e intereses devengados y no vencidos de la deuda
   * (6623/5270) y de las colocaciones (5470/7690). Es la diferencia entre el
   * objetivo y lo ya contabilizado: repetirlo no duplica nada, y el devengo de
   * un mes se deshace en el siguiente cierre cuando la cuota ya se ha pagado.
   */
  private async calcularCierre(
    tx: Tx,
    companyId: string,
    { fecha, grupos }: CierreFinancieroInput,
  ) {
    const deuda = await leerDeudaConCuadro(tx, companyId, fecha);
    const mayor = await leerMayor(tx, companyId, fecha);
    const datos: Record<
      GrupoCierreFinanciero,
      {
        filas: Parameters<typeof repartoPlazos>[0][];
        largo: string;
        corto: string;
      }
    > = {
      prestamos: {
        filas: deuda.prestamos.map((p) => p.filas),
        largo: '1700',
        corto: '5200',
      },
      leasing: {
        filas: deuda.leasings.map((l) => l.filas),
        largo: '1740',
        corto: '5240',
      },
    };
    const apuntes: Apunte[] = [];
    const salida = (grupos ?? GRUPOS_CIERRE_FINANCIERO).map((grupo) => {
      const g = datos[grupo];
      const cuadro = { corto: 0n, largo: 0n };
      for (const filas of g.filas) {
        const r = repartoPlazos(filas, fecha);
        cuadro.corto += r.corto;
        cuadro.largo += r.largo;
      }
      const enMayor = {
        // 1700/1740 y sus hermanas; el corto, solo la cuenta del grupo.
        largo: mayor(g.largo.slice(0, 3)),
        corto: mayor(grupo === 'leasing' ? '524' : g.corto),
      };
      const r = reclasificacionCortoPlazo(cuadro, enMayor);
      if (r.traspaso !== 0n)
        apuntes.push(apunte(g.largo, r.traspaso), apunte(g.corto, -r.traspaso));
      return {
        grupo,
        cortoCuadroCentimos: cuadro.corto,
        largoCuadroCentimos: cuadro.largo,
        cortoMayorCentimos: enMayor.corto,
        largoMayorCentimos: enMayor.largo,
        diferenciaCentimos: r.diferencia,
        cuadra: r.cuadra,
        traspasoCentimos: r.traspaso,
      };
    });

    const deudaDevengada =
      deuda.prestamos.reduce(
        (s, { f, filas }) =>
          s + interesesDevengadosCuadro(filas, fecha, f.startDate!),
        0n,
      ) +
      deuda.leasings.reduce(
        (s, { filas }) => s + interesesDevengadosCuadro(filas, fecha),
        0n,
      );
    const colocado = (await leerColocaciones(tx, companyId, fecha)).reduce(
      (s, c) =>
        s +
        rendimientoColocacion(
          {
            principal: c.principalCents,
            tipoPb: c.rateBp,
            inicio: c.startDate,
            vencimiento: c.maturityDate,
          },
          fecha,
        ).devengado,
      0n,
    );
    // Solo lo que ha contabilizado este cierre: 5270 también la usan las
    // pólizas, con su propio devengo y su contra-asiento.
    const { rows } = await tx.execute<{ codigo: string; neto: string }>(sql`
      select la.code as codigo, sum(l.credit - l.debit)::text as neto
      from journal_entries je
      join journal_entry_lines l on l.company_id = je.company_id and l.entry_id = je.id
      join ledger_accounts la on la.company_id = l.company_id and la.id = l.account_id
      left join journal_entries o on o.company_id = je.company_id and o.id = je.reverses_id
      where je.company_id = ${companyId} and je.entry_date <= ${fecha}
        and coalesce(o.source, je.source) = 'financiacion' and la.code in ('5270', '5470')
      group by la.code`);
    const propio = (cuenta: string) =>
      toCents(rows.find((r) => r.codigo === cuenta)?.neto ?? '0');
    const ajusteDeuda = deudaDevengada - propio('5270');
    const ajusteColocaciones = colocado + propio('5470');
    if (ajusteDeuda !== 0n)
      apuntes.push(apunte('6623', ajusteDeuda), apunte('5270', -ajusteDeuda));
    if (ajusteColocaciones !== 0n)
      apuntes.push(
        apunte('5470', ajusteColocaciones),
        apunte('7690', -ajusteColocaciones),
      );
    return {
      fecha,
      grupos: salida,
      devengo: {
        interesesDeudaCentimos: deudaDevengada,
        ajusteDeudaCentimos: ajusteDeuda,
        interesesColocacionesCentimos: colocado,
        ajusteColocacionesCentimos: ajusteColocaciones,
      },
      apuntes,
    };
  }

  cierre(d: CierreFinancieroInput, clave?: string) {
    return this.escribir(
      {
        entidad: 'financing_close',
        ruta: 'bancos/cierre',
        cuerpo: d,
        clave,
        cerrojo: 'cierre',
      },
      async (tx, companyId) => {
        exigirNoFutura(d.fecha);
        // El mes, bloqueado antes de leer el mayor: ningún asiento entra
        // entre el cálculo y el asiento de cierre.
        await this.contabilidad.exigirPeriodoAbiertoEnTx(
          tx,
          companyId,
          d.fecha,
        );
        // Cada cierre parte de lo contabilizado hasta su fecha: uno anterior
        // a otro ya hecho duplicaría el traspaso y el devengo del posterior.
        const { rows: posteriores } = await tx.execute<{ fecha: string }>(sql`
          select je.entry_date::text as fecha from journal_entries je
          where je.company_id = ${companyId} and je.source = 'financiacion'
            and je.status = 'contabilizado' and je.entry_date > ${d.fecha}
            and not exists (select 1 from cash_investments ci
              where ci.company_id = je.company_id and je.id in (ci.entry_id, ci.settlement_entry_id))
          order by je.entry_date limit 1`);
        if (posteriores[0])
          throw conflicto(
            E.CIERRE_POSTERIOR,
            `Ya hay un cierre financiero del ${posteriores[0].fecha}: anula antes su asiento`,
          );
        const c = await this.calcularCierre(tx, companyId, d);
        const mal = c.grupos.filter((g) => !g.cuadra);
        if (mal.length > 0)
          throw conflicto(
            E.DESCUADRE,
            `El mayor no cuadra con los cuadros: ${mal
              .map(
                (g) => `${g.grupo} ${centsToNumeric(g.diferenciaCentimos)} €`,
              )
              .join(', ')}. Corrígelo o cierra solo los grupos que cuadran`,
          );
        if (c.apuntes.length === 0)
          return { respuesta: this.dtoCierre(c, null) };
        const asientoId = await this.contabilizar(
          tx,
          companyId,
          d.fecha,
          `Cierre financiero ${d.fecha}: corto plazo e intereses devengados`,
          randomUUID(),
          c.apuntes,
        );
        return {
          respuesta: this.dtoCierre(c, asientoId),
          entidadId: asientoId,
        };
      },
    );
  }

  private async contabilizar(
    tx: Tx,
    companyId: string,
    fecha: string,
    concepto: string,
    origenId: string,
    apuntes: readonly Apunte[],
  ) {
    await tx
      .insert(ledgerAccounts)
      .values(
        CUENTAS_FASE71.map(([code, name, type]) => ({
          companyId,
          code,
          name,
          type,
          postable: code.length >= 4,
        })),
      )
      .onConflictDoNothing();
    const a = await this.contabilidad.contabilizarEnTx(tx, {
      companyId,
      fecha,
      concepto,
      origen: 'financiacion',
      origenId,
      lineas: apuntes
        .filter(([, debe, haber]) => debe !== haber)
        .map(([cuenta, debe, haber]) => ({
          cuenta,
          debe: centsToNumeric(debe),
          haber: centsToNumeric(haber),
          concepto,
          projectId: null,
        })),
    });
    return a.id;
  }

  /* ─────────────────────────── excedentes ─────────────────────────── */

  colocaciones(q: ColocacionesQuery) {
    return leer71(this.dbs, async (tx, companyId) => {
      const filas = await tx
        .select()
        .from(cashInvestments)
        .where(
          and(
            eq(cashInvestments.companyId, companyId),
            q.estado ? eq(cashInvestments.status, q.estado) : undefined,
          ),
        )
        .orderBy(
          desc(cashInvestments.startDate),
          asc(cashInvestments.reference),
        );
      return filas.map((c) => dtoColocacion(c));
    });
  }

  proponerColocacion(d: ColocacionInput, clave?: string) {
    return this.escribir(
      {
        entidad: 'cash_investment',
        ruta: 'bancos/colocaciones',
        cuerpo: d,
        clave,
        cerrojo: 'colocaciones',
      },
      async (tx, companyId, userId) => {
        const [ya] = await tx
          .select({ id: cashInvestments.id })
          .from(cashInvestments)
          .where(
            and(
              eq(cashInvestments.companyId, companyId),
              eq(cashInvestments.reference, d.referencia),
            ),
          );
        if (ya)
          throw conflicto(
            E.REFERENCIA,
            `Ya hay una colocación con la referencia ${d.referencia}`,
          );
        const [c] = await tx
          .insert(cashInvestments)
          .values({
            companyId,
            createdBy: userId,
            reference: d.referencia,
            kind: d.tipo,
            entity: d.entidad,
            principalCents: BigInt(d.principalCentimos),
            rateBp: d.tipoInteresPb,
            startDate: d.fechaInicio,
            maturityDate: d.fechaVencimiento,
            notes: d.notas ?? null,
          })
          .returning();
        return { respuesta: dtoColocacion(c!), entidadId: c!.id };
      },
    );
  }

  /** Cambio de estado de una colocación: versión, cerrojo de fila y auditoría. */
  private cambiarColocacion(
    id: string,
    accion: 'aprobar' | 'rechazar' | 'liquidar' | 'anular',
    cuerpo: object,
    ifMatch: string | undefined,
    clave: string | undefined,
    aplicar: (
      tx: Tx,
      c: Colocacion,
      userId: string,
    ) => Promise<{
      estado: 'vigente' | 'rechazada' | 'liquidada' | 'anulada';
      campos: Record<string, unknown>;
    }>,
  ) {
    const version = exigirIfMatchPositivo(ifMatch, 'la colocación');
    const de =
      accion === 'aprobar' || accion === 'rechazar' ? 'propuesta' : 'vigente';
    return this.escribir(
      {
        entidad: 'cash_investment',
        ruta: `bancos/colocaciones/${id}/${accion}`,
        cuerpo,
        clave,
        version,
        cerrojo: 'colocaciones',
      },
      async (tx, companyId, userId) => {
        const [c] = await tx
          .select()
          .from(cashInvestments)
          .where(
            and(
              eq(cashInvestments.companyId, companyId),
              eq(cashInvestments.id, id),
            ),
          )
          .for('no key update');
        if (!c) throw noEncontrado(E.COLOCACION, 'Colocación no encontrada');
        if (c.version !== version) throw conflictoVersion(c.version);
        if (c.status !== de)
          throw conflicto(
            E.COLOCACION_ESTADO,
            `La colocación está ${c.status}: hace falta que esté ${de}`,
          );
        const { estado, campos } = await aplicar(tx, c, userId);
        const n = await cambiarEstado(
          tx,
          cashInvestments,
          'cash_investment',
          id,
          de,
          estado,
          campos,
          version,
        );
        return {
          respuesta: dtoColocacion(n),
          entidadId: id,
          anterior: dtoColocacion(c),
        };
      },
    );
  }

  private exigirOtraPersona(c: Colocacion, userId: string) {
    if (c.createdBy === userId)
      throw sodConflicto(
        'Quien propone una colocación no puede decidir sobre ella',
      );
  }

  /** Aprobar contabiliza la salida de caja (54x a 5720) en su fecha. */
  aprobarColocacion(id: string, ifMatch?: string, clave?: string) {
    return this.cambiarColocacion(
      id,
      'aprobar',
      {},
      ifMatch,
      clave,
      async (tx, c, userId) => {
        this.exigirOtraPersona(c, userId);
        exigirNoFutura(c.startDate);
        await this.contabilidad.exigirPeriodoAbiertoEnTx(
          tx,
          c.companyId,
          c.startDate,
        );
        // Desde su fecha hasta el último apunte: con fecha atrasada, la caja
        // de entonces puede estar ya gastada.
        const caja = await cajaMinimaDesde(tx, c.companyId, c.startDate);
        if (caja < c.principalCents)
          throw conflicto(
            E.CAJA,
            `Los bancos bajan a ${centsToNumeric(caja)} € en el mayor desde ${c.startDate}: no cubren la colocación`,
          );
        return {
          estado: 'vigente',
          campos: {
            reviewedBy: userId,
            reviewedAt: new Date(),
            entryId: await this.contabilizar(
              tx,
              c.companyId,
              c.startDate,
              `Colocación de excedentes ${c.reference} (${c.entity})`,
              c.id,
              [
                [
                  cuentaColocacion(c.kind as TipoColocacion),
                  c.principalCents,
                  0n,
                ],
                ['5720', 0n, c.principalCents],
              ],
            ),
          },
        };
      },
    );
  }

  rechazarColocacion(
    id: string,
    d: MotivoBancosInput,
    ifMatch?: string,
    clave?: string,
  ) {
    return this.cambiarColocacion(
      id,
      'rechazar',
      d,
      ifMatch,
      clave,
      async (_tx, c, userId) => {
        this.exigirOtraPersona(c, userId);
        return {
          estado: 'rechazada',
          campos: {
            reviewedBy: userId,
            reviewedAt: new Date(),
            reviewReason: d.motivo,
          },
        };
      },
    );
  }

  /** Vuelta a caja con sus intereses (7690) menos la retención (4730). */
  liquidarColocacion(
    id: string,
    d: LiquidarColocacionInput,
    ifMatch?: string,
    clave?: string,
  ) {
    return this.cambiarColocacion(
      id,
      'liquidar',
      d,
      ifMatch,
      clave,
      async (tx, c) => {
        exigirNoFutura(d.fecha);
        if (d.fecha < c.startDate)
          throw noValido(E.FECHA, 'La liquidación es anterior a la colocación');
        const intereses = BigInt(d.interesesCentimos);
        const retencion = BigInt(d.retencionCentimos);
        return {
          estado: 'liquidada',
          campos: {
            settledOn: d.fecha,
            interestCents: intereses,
            withholdingCents: retencion,
            settlementEntryId: await this.contabilizar(
              tx,
              c.companyId,
              d.fecha,
              `Liquidación de la colocación ${c.reference} (${c.entity})`,
              randomUUID(),
              [
                ['5720', c.principalCents + intereses - retencion, 0n],
                ['4730', retencion, 0n],
                [
                  cuentaColocacion(c.kind as TipoColocacion),
                  0n,
                  c.principalCents,
                ],
                ['7690', 0n, intereses],
              ],
            ),
          },
        };
      },
    );
  }

  /** Aprobada por error: contra-asiento en la fecha de la colocación. */
  anularColocacion(
    id: string,
    d: MotivoBancosInput,
    ifMatch?: string,
    clave?: string,
  ) {
    return this.cambiarColocacion(
      id,
      'anular',
      d,
      ifMatch,
      clave,
      async (tx, c) => {
        await this.contabilidad.anularEnTx(
          tx,
          c.companyId,
          c.entryId!,
          d.motivo,
          undefined,
        );
        return { estado: 'anulada', campos: { cancelReason: d.motivo } };
      },
    );
  }

  /**
   * Caja ociosa (bancos menos el colchón) y en qué rinde más: las colocaciones
   * vivas frente a los descuentos por pronto pago propuestos (Fase 55).
   */
  excedentes(q: ExcedentesQuery) {
    const fecha = q.fecha ?? hoyMadrid();
    return leer71(this.dbs, async (tx, companyId) => {
      const caja = -(await leerMayor(tx, companyId, fecha))('572');
      const colchon = BigInt(q.colchonCentimos ?? '0');
      const vivas = await leerColocaciones(tx, companyId, fecha);
      const principal = vivas.reduce((s, c) => s + c.principalCents, 0n);
      const ofertas = await listarOfertas(
        tx,
        { companyId, moneda: '', restringido: false },
        { estado: 'propuesta' },
      );
      return {
        fecha,
        cajaCentimos: caja,
        colchonCentimos: colchon,
        excedenteCentimos: caja > colchon ? caja - colchon : 0n,
        colocadoCentimos: principal,
        rendimientoMedioPb:
          principal > 0n
            ? vivas.reduce(
                (s, c) => s + c.principalCents * BigInt(c.rateBp),
                0n,
              ) / principal
            : null,
        colocaciones: vivas.map((c) => dtoColocacion(c, fecha)),
        prontoPago: ofertas
          .map((o) => ({
            ofertaId: o.id,
            tercero: o.terceroNombre,
            factura: o.facturaNumero,
            nominalCentimos: o.nominalCentimos,
            rentabilidadAnualPb: o.simulacion.rentabilidadAnualBps,
          }))
          .sort((a, b) =>
            Number(b.rentabilidadAnualPb - a.rentabilidadAnualPb),
          ),
      };
    });
  }

  /* ─────────────────────────── alertas ─────────────────────────── */

  alertas(fecha = hoyMadrid()) {
    return leer71(this.dbs, async (tx, companyId) => ({
      fecha,
      alertas: await this.calcularAlertas(
        tx,
        companyId,
        fecha,
        await leerPosiciones(tx, companyId, fecha),
      ),
    }));
  }

  private async calcularAlertas(
    tx: Tx,
    companyId: string,
    fecha: string,
    posiciones: readonly Posicion[],
  ) {
    const alertas: {
      tipo:
        | 'covenant_en_riesgo'
        | 'covenant_sin_evaluar'
        | 'linea_vence'
        | 'cirbe_descuadrada';
      prioridad: 'alta' | 'media';
      referenciaId: string | null;
      mensaje: string;
    }[] = [];
    for (const c of await this.covenantsSvc.situacion(tx, companyId, fecha)) {
      if (c.estado !== 'vigente') continue;
      const r = c.ultimaPrueba?.resultado;
      if (r === 'incumplido' || r === 'en_riesgo')
        alertas.push({
          tipo: 'covenant_en_riesgo',
          prioridad: 'alta',
          referenciaId: c.id,
          mensaje: `${c.nombre} (${c.entidad}): ${r === 'incumplido' ? 'incumplido' : 'holgura inferior al 10 %'} a ${c.ultimaPrueba!.fecha}`,
        });
      if (c.mesesSinEvaluar.length > 0 || r === 'sin_datos')
        alertas.push({
          tipo: 'covenant_sin_evaluar',
          prioridad: 'media',
          referenciaId: c.id,
          mensaje: `${c.nombre} (${c.entidad}): ${c.mesesSinEvaluar.length > 0 ? `sin prueba al cierre de ${c.mesesSinEvaluar.join(', ')}` : c.ultimaPrueba!.motivo}`,
        });
    }
    // Préstamos y leasing se amortizan solos: lo que caduca son las líneas.
    const limite = addDays(fecha, DIAS_AVISO_VENCIMIENTO);
    for (const p of posiciones) {
      if (
        !p.vencimiento ||
        p.vencimiento > limite ||
        p.tipo === 'prestamo' ||
        p.tipo === 'leasing' ||
        (p.vencimiento < fecha && p.dispuesto === 0n)
      )
        continue;
      alertas.push({
        tipo: 'linea_vence',
        prioridad: 'media',
        referenciaId: p.posicionId ?? p.origenId,
        mensaje: `${p.referencia} (${p.entidad}) ${p.vencimiento < fecha ? 'venció' : 'vence'} el ${p.vencimiento}`,
      });
    }
    const cirbe = await this.ultimaCirbe(tx, companyId, fecha);
    if (cirbe && !cirbe.cuadra)
      alertas.push({
        tipo: 'cirbe_descuadrada',
        prioridad: 'media',
        referenciaId: cirbe.id,
        mensaje: `CIRBE de ${cirbe.fecha}: ${cirbe.lineas.filter((l) => !l.cuadra).length} riesgo(s) no cuadran con el pool`,
      });
    return alertas;
  }

  /* ─────────────────────────── pack bancario ─────────────────────────── */

  /**
   * Datos del informe para bancos en una sola foto: balance y ratios de la 55,
   * pool, covenants, CIRBE y cartera de obra. El documento lo montará la 73.
   */
  pack(fecha = hoyMadrid()) {
    return leer71(this.dbs, async (tx, companyId) => {
      const [empresa] = await tx
        .select({
          nombre: companies.name,
          nif: companies.taxId,
          moneda: companies.functionalCurrency,
        })
        .from(companies)
        .where(eq(companies.id, companyId));
      const r = await leerRatios(
        tx,
        { companyId, moneda: empresa!.moneda, restringido: false },
        Number(fecha.slice(0, 4)),
        fecha,
      );
      const { rows: obras } = await tx.execute<{
        id: string;
        codigo: string;
        nombre: string;
        contratado: string;
        facturado: string;
      }>(sql`
        select p.id, p.code as codigo, p.name as nombre,
          (select coalesce(sum(c.importe), 0) from contratos_obra c
            where c.company_id = p.company_id and c.project_id = p.id
              and c.tipo = 'cliente' and c.deleted_at is null)::text as contratado,
          (select coalesce(sum(il.base_amount), 0) from invoice_lines il
            join invoices i on i.id = il.invoice_id
            where i.company_id = p.company_id and il.project_id = p.id and i.kind = 'venta'
              and i.status in ('aprobada', 'pagada', 'rectificada') and i.deleted_at is null
              and i.issue_date <= ${fecha})::text as facturado
        from projects p
        where p.company_id = ${companyId} and p.status = 'en_curso' and p.deleted_at is null
        order by p.code`);
      const cartera = obras.map((o) => {
        const contratado = toCents(o.contratado);
        const facturado = toCents(o.facturado);
        return {
          obraId: o.id,
          codigo: o.codigo,
          nombre: o.nombre,
          contratadoCentimos: contratado,
          facturadoCentimos: facturado,
          pendienteCentimos:
            contratado > facturado ? contratado - facturado : 0n,
        };
      });
      const pool = await this.leerPool(tx, companyId, fecha);
      return {
        empresa,
        fecha,
        estados: {
          cobertura: r.cobertura,
          aperturaPendiente: r.aperturaPendiente,
          masas: r.masas,
          resultadosEjercicio: r.flujos,
          liquidez: r.liquidez,
          solvencia: r.solvencia,
        },
        pool,
        covenants: (
          await this.covenantsSvc.situacion(tx, companyId, fecha)
        ).filter((c) => c.estado === 'vigente'),
        cirbe: await this.ultimaCirbe(tx, companyId, fecha),
        cartera: {
          pendienteCentimos: cartera.reduce(
            (s, o) => s + o.pendienteCentimos,
            0n,
          ),
          obras: cartera,
        },
      };
    });
  }
}
