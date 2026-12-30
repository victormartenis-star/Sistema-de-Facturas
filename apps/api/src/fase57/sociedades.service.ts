import { randomUUID } from 'node:crypto';
import {
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { and, asc, between, eq, inArray, sql } from 'drizzle-orm';
import {
  corporateTaxReturns as modelos,
  taxAdjustments as ajustes,
  taxParameters as parametros,
  taxReserveMovements,
  taxReserves as saldos,
  type Tx,
} from '@erp/db';
import {
  AVISOS_BLOQUEANTES_IS,
  MES_FRACCIONADO,
  PERIODOS_FRACCIONADO,
  alertasSociedades,
  asientoPagoSociedades,
  calendarioReversionNivelacion,
  centsToNumeric,
  daysBetween,
  limitesPeriodo,
  provisionImpuesto,
  hoyMadrid,
  type AjusteFiscalInput,
  type ApunteIs,
  type Cerrar200Input,
  type Cerrar202Input,
  type DecidirAjusteFiscalInput,
  type DecisionesSociedades,
  type EstadoModeloIs,
  type LineaPropuesta,
  type Motivo62Input,
  type PagoModeloInput,
  type ParametrosSociedadesInput,
  type PeriodoFraccionado,
  type PresentarModeloInput,
  type SaldoFiscalInput,
  type SimuladorSociedadesInput,
} from '@erp/shared';
import { AuditService } from '../audit/audit.service';
import { cambiarEstado } from '../common/cambiar-estado';
import { conflictoVersion, exigirIfMatchPositivo } from '../common/version';
import {
  ContabilidadService,
  claveBloqueoEjercicio,
} from '../contabilidad/contabilidad.service';
import { DbService } from '../db/db.service';
import { ambito55, dto55 } from '../fase55/ambito';
import { escribir56 } from '../fase56/escritura';
import {
  aDecisiones,
  buscarParametros,
  calcular200,
  calcular202,
  calcularLiquidacion,
  contenido200,
  desfasado200,
  leerSaldos,
  modelosVivos,
  type Modelo57,
  type Parametros57,
} from './lectura';

type Modelo = '200' | '202';
interface Clave {
  modelo: Modelo;
  ejercicio: number;
  /** `AAAA` en el 200; `1P`, `2P` o `3P` en el 202. */
  periodo: string;
}

const dtoParametros = (p: Parametros57) => ({
  id: p.id,
  ejercicio: p.year,
  tramos: p.brackets,
  tipoDiferidoBps: p.deferredRateBps,
  binLimiteBps: p.lossLimitBps,
  binMinimoCentimos: p.lossMinimumCents,
  deduccionesLimiteBps: p.deductionLimitBps,
  capitalizacionBps: p.capitalizationBps,
  capitalizacionLimiteBps: p.capitalizationLimitBps,
  capitalizacionAniosMantenimiento: p.capitalizationHoldYears,
  capitalizacionAniosPendiente: p.capitalizationCarryYears,
  nivelacionBps: p.levelingBps,
  nivelacionMaximoCentimos: p.levelingCapCents,
  nivelacionAnios: p.levelingYears,
  umbralReducidaDimensionCentimos: p.smallCompanyThresholdCents,
  cifraNegociosAnteriorCentimos: p.priorTurnoverCents,
  umbralFraccionadoBaseCentimos: p.installmentThresholdCents,
  fraccionadoOpcionBase: p.installmentBaseElected,
  fraccionadoCuotaBps: p.installmentQuotaBps,
  fraccionadoBaseBps: p.installmentBaseBps,
  umbralFraccionadoMinimoCentimos: p.installmentMinimumThresholdCents,
  fraccionadoMinimoBps: p.installmentMinimumBps,
  cuotaReferencia1PCentimos: p.quotaBaseFirstCents,
  cuotaReferenciaRestoCentimos: p.quotaBaseRestCents,
  calendario: p.calendar,
  norma: p.legalBasis,
  actualizadoPor: p.updatedBy,
  actualizadoEn: p.updatedAt,
  version: p.version,
});
const dtoAjuste = (a: typeof ajustes.$inferSelect) => ({
  id: a.id,
  fecha: a.accrualDate,
  clase: a.kind,
  importeCentimos: a.amountCents,
  saldoId: a.reserveId,
  motivo: a.reason,
  referencia: a.reference,
  estado: a.status,
  creadoPor: a.createdBy,
  decididoPor: a.reviewedBy,
  motivoDecision: a.reviewReason,
  version: a.version,
});
const dtoSaldo = (s: typeof saldos.$inferSelect) => ({
  id: s.id,
  clase: s.kind,
  ejercicioOrigen: s.originYear,
  ejercicioLimite: s.limitYear,
  importeCentimos: s.amountCents,
  diferidoCentimos: s.deferredCents,
  descripcion: s.description,
  modeloId: s.returnId,
  estado: s.status,
  motivoAnulacion: s.reviewReason,
  version: s.version,
});
const dtoModelo = (m: Modelo57) => ({
  id: m.id,
  modelo: m.model,
  ejercicio: m.year,
  periodo: m.period,
  estado: m.status,
  huella: m.sha256,
  importeCentimos: m.dueCents,
  asientoId: m.entryId,
  cerradoPor: m.createdBy,
  cerradoEn: m.createdAt,
  presentadoPor: m.filedBy,
  fechaPresentacion: m.filedDate,
  justificante: m.receipt,
  asientoPagoId: m.paymentEntryId,
  motivoAnulacion: m.voidReason,
  version: m.version,
});

const conflicto = (code: string, message: string, extra: object = {}) =>
  new ConflictException({ code, message, ...extra });
const noValido = (code: string, message: string, extra: object = {}) =>
  new UnprocessableEntityException({ code, message, ...extra });
const noEncontrado = (code: string, message: string) =>
  new NotFoundException({ code, message });
const nombre = (c: Clave) =>
  c.modelo === '200'
    ? `El 200 de ${c.ejercicio}`
    : `El 202 ${c.periodo} de ${c.ejercicio}`;
const posterior = (m: Modelo57) =>
  conflicto(
    'TAX_LATER_PERIOD_CLOSED',
    `${nombre({ modelo: m.model as Modelo, ejercicio: m.year, periodo: m.period })} ya está cerrado y depende de este dato: reábrelo antes`,
  );
/** Último día que abarca el modelo. */
const finDe = (c: Clave) =>
  limitesPeriodo(
    c.ejercicio,
    c.modelo === '200' ? 12 : MES_FRACCIONADO[c.periodo as PeriodoFraccionado],
  ).hasta;

const aLineas = (
  apuntes: readonly ApunteIs[],
  concepto: string,
): LineaPropuesta[] =>
  apuntes.map(({ cuenta, importeCentimos: i }) => ({
    cuenta,
    debe: centsToNumeric(i > 0n ? i : 0n),
    haber: centsToNumeric(i < 0n ? -i : 0n),
    projectId: null,
    concepto,
  }));

/** Parámetros, ajustes, saldos, modelos 200 y 202 y simulación del impuesto. */
@Injectable()
export class SociedadesService {
  constructor(
    private readonly dbs: DbService,
    private readonly audit: AuditService,
    private readonly contabilidad: ContabilidadService,
  ) {}

  private leer<T>(fn: (tx: Tx, companyId: string) => Promise<T>) {
    return this.dbs.db.transaction(
      async (tx) =>
        dto55(await fn(tx, (await ambito55(this.dbs, tx)).companyId)),
      { isolationLevel: 'repeatable read', accessMode: 'read only' },
    );
  }

  private escribir<T>(
    o: {
      entidad: string;
      ruta: string;
      metodo: 'POST' | 'PUT' | 'PATCH';
      cuerpo: unknown;
      clave: string | undefined;
      version?: number;
    },
    fn: (
      tx: Tx,
      companyId: string,
      userId: string,
    ) => Promise<{ respuesta: T; entidadId?: string; anterior?: unknown }>,
  ) {
    return escribir56(this.dbs, this.audit, { ...o, fase: 57 }, fn);
  }

  /** Serializa todo lo que entra en una liquidación de la empresa. */
  private bloquearImpuesto(tx: Tx, companyId: string) {
    return tx.execute(
      sql`select pg_advisory_xact_lock(hashtext(${`is:${companyId}`}))`,
    );
  }

  /** Primero el ejercicio, como cualquier asiento; después el impuesto. */
  private async bloquearConAsiento(
    tx: Tx,
    companyId: string,
    ejercicio: number,
  ) {
    await tx.execute(
      sql`select pg_advisory_xact_lock(hashtext(${claveBloqueoEjercicio(companyId, ejercicio)}))`,
    );
    await this.bloquearImpuesto(tx, companyId);
  }

  /** Un 200 cerrado congela sus datos y los de los ejercicios anteriores. */
  private async exigirSin200(tx: Tx, companyId: string, desde: number) {
    const m = (await modelosVivos(tx, companyId, '200')).find(
      (x) => x.year >= desde,
    );
    if (m)
      throw conflicto(
        'TAX_PERIOD_CLOSED',
        `El 200 de ${m.year} está cerrado: reábrelo antes de cambiar sus datos`,
      );
  }

  /* ───────────────────────────── parámetros ───────────────────────────── */

  parametros(ejercicio: number) {
    return this.leer(async (tx, companyId) => {
      const p = await buscarParametros(tx, companyId, ejercicio);
      if (!p)
        throw noEncontrado(
          'TAX_PARAMETERS_NOT_FOUND',
          `El ejercicio ${ejercicio} no tiene parámetros del Impuesto sobre Sociedades`,
        );
      return dtoParametros(p);
    });
  }

  /** La primera vez crea; después exige la versión leída. */
  fijarParametros(
    ejercicio: number,
    d: ParametrosSociedadesInput,
    ifMatch?: string,
    clave?: string,
  ) {
    const version =
      ifMatch === undefined
        ? undefined
        : exigirIfMatchPositivo(ifMatch, 'los parámetros');
    if (
      d.calendario.some(
        (c) => c.modelo === '200' && c.periodo !== String(ejercicio),
      )
    )
      throw noValido(
        'TAX_PERIOD_INVALID',
        `El plazo del 200 debe ser el del ejercicio ${ejercicio}`,
      );
    const importe = (v: string | null) => (v === null ? null : BigInt(v));
    return this.escribir(
      {
        entidad: 'tax_parameters',
        ruta: `/fiscal/parametros/${ejercicio}`,
        metodo: 'PUT',
        cuerpo: d,
        clave,
        version,
      },
      async (tx, companyId, userId) => {
        await this.bloquearImpuesto(tx, companyId);
        const valores = {
          brackets: d.tramos,
          deferredRateBps: d.tipoDiferidoBps,
          lossLimitBps: d.binLimiteBps,
          lossMinimumCents: BigInt(d.binMinimoCentimos),
          deductionLimitBps: d.deduccionesLimiteBps,
          capitalizationBps: d.capitalizacionBps,
          capitalizationLimitBps: d.capitalizacionLimiteBps,
          capitalizationHoldYears: d.capitalizacionAniosMantenimiento,
          capitalizationCarryYears: d.capitalizacionAniosPendiente,
          levelingBps: d.nivelacionBps,
          levelingCapCents: BigInt(d.nivelacionMaximoCentimos),
          levelingYears: d.nivelacionAnios,
          smallCompanyThresholdCents: BigInt(d.umbralReducidaDimensionCentimos),
          priorTurnoverCents: importe(d.cifraNegociosAnteriorCentimos),
          installmentThresholdCents: BigInt(d.umbralFraccionadoBaseCentimos),
          installmentBaseElected: d.fraccionadoOpcionBase,
          installmentQuotaBps: d.fraccionadoCuotaBps,
          installmentBaseBps: d.fraccionadoBaseBps,
          installmentMinimumThresholdCents: BigInt(
            d.umbralFraccionadoMinimoCentimos,
          ),
          installmentMinimumBps: d.fraccionadoMinimoBps,
          quotaBaseFirstCents: importe(d.cuotaReferencia1PCentimos),
          quotaBaseRestCents: importe(d.cuotaReferenciaRestoCentimos),
          calendar: d.calendario,
          legalBasis: d.norma,
          updatedBy: userId,
          updatedAt: new Date(),
        };
        const actual = await buscarParametros(tx, companyId, ejercicio);
        if (!actual) {
          if (version !== undefined) throw conflictoVersion(0);
          const [nuevo] = await tx
            .insert(parametros)
            .values({
              companyId,
              year: ejercicio,
              createdBy: userId,
              ...valores,
            })
            .returning();
          return { respuesta: dtoParametros(nuevo), entidadId: nuevo.id };
        }
        // Ya existían: sin If-Match es una precondición ausente (428).
        if (actual.version !== exigirIfMatchPositivo(ifMatch, 'los parámetros'))
          throw conflictoVersion(actual.version);
        if ((await modelosVivos(tx, companyId, '200', ejercicio)).length > 0)
          throw conflicto(
            'TAX_PARAMETERS_IN_USE',
            `El 200 de ${ejercicio} ya se cerró con estos parámetros`,
          );
        const [nuevo] = await tx
          .update(parametros)
          .set({ ...valores, version: actual.version + 1 })
          .where(
            and(
              eq(parametros.companyId, companyId),
              eq(parametros.id, actual.id),
              eq(parametros.version, actual.version),
            ),
          )
          .returning();
        if (!nuevo) throw conflictoVersion(actual.version);
        return {
          respuesta: dtoParametros(nuevo),
          entidadId: nuevo.id,
          anterior: dtoParametros(actual),
        };
      },
    );
  }

  /* ──────────────────────── ajustes extracontables ──────────────────────── */

  listarAjustes(ejercicio: number) {
    return this.leer(async (tx, companyId) => ({
      ejercicio,
      ajustes: (
        await tx
          .select()
          .from(ajustes)
          .where(
            and(
              eq(ajustes.companyId, companyId),
              between(
                ajustes.accrualDate,
                `${ejercicio}-01-01`,
                `${ejercicio}-12-31`,
              ),
            ),
          )
          .orderBy(asc(ajustes.accrualDate), asc(ajustes.id))
      ).map(dtoAjuste),
    }));
  }

  /** Una reversión va contra el signo de su saldo y no pasa de lo pendiente. */
  private async exigirReversion(
    tx: Tx,
    companyId: string,
    a: { id?: string; fecha: string; saldoId: string; importe: bigint },
  ) {
    const ejercicio = Number(a.fecha.slice(0, 4));
    const s = (await leerSaldos(tx, companyId, ejercicio)).find(
      (x) => x.saldo.id === a.saldoId,
    )?.saldo;
    if (!s)
      throw noEncontrado(
        'TAX_RESERVE_NOT_FOUND',
        'Saldo fiscal no encontrado en ese ejercicio',
      );
    const [otros] = await tx
      .select({
        total: sql<bigint>`coalesce(sum(${ajustes.amountCents}), 0)`.mapWith(
          BigInt,
        ),
      })
      .from(ajustes)
      .where(
        and(
          eq(ajustes.companyId, companyId),
          eq(ajustes.reserveId, a.saldoId),
          eq(ajustes.status, 'aprobada'),
          between(
            ajustes.accrualDate,
            `${ejercicio}-01-01`,
            `${ejercicio}-12-31`,
          ),
          a.id === undefined ? undefined : sql`${ajustes.id} <> ${a.id}`,
        ),
      );
    const signo =
      s.clase === 'temporaria_deducible'
        ? -1n
        : s.clase === 'temporaria_imponible'
          ? 1n
          : 0n;
    if (
      a.importe * signo <= 0n ||
      s.ejercicioOrigen >= ejercicio ||
      (otros.total + a.importe) * signo > s.pendienteCentimos
    )
      throw noValido(
        'TAX_REVERSAL_INVALID',
        'La reversión no corresponde a una diferencia temporaria anterior pendiente',
      );
  }

  crearAjuste(d: AjusteFiscalInput, clave?: string) {
    return this.escribir(
      {
        entidad: 'tax_adjustment',
        ruta: '/fiscal/ajustes',
        metodo: 'POST',
        cuerpo: d,
        clave,
      },
      async (tx, companyId, userId) => {
        await this.bloquearImpuesto(tx, companyId);
        await this.exigirSin200(tx, companyId, Number(d.fecha.slice(0, 4)));
        const amountCents = BigInt(d.importeCentimos);
        if (d.saldoId !== null)
          await this.exigirReversion(tx, companyId, {
            fecha: d.fecha,
            saldoId: d.saldoId,
            importe: amountCents,
          });
        const [a] = await tx
          .insert(ajustes)
          .values({
            companyId,
            createdBy: userId,
            accrualDate: d.fecha,
            kind: d.clase,
            amountCents,
            reserveId: d.saldoId,
            reason: d.motivo,
            reference: d.referencia,
          })
          .returning();
        return { respuesta: dtoAjuste(a), entidadId: a.id };
      },
    );
  }

  decidirAjuste(
    id: string,
    d: DecidirAjusteFiscalInput,
    ifMatch?: string,
    clave?: string,
  ) {
    const version = exigirIfMatchPositivo(ifMatch, 'el ajuste');
    return this.escribir(
      {
        entidad: 'tax_adjustment',
        ruta: `/fiscal/ajustes/${id}`,
        metodo: 'PATCH',
        cuerpo: d,
        clave,
        version,
      },
      async (tx, companyId, userId) => {
        await this.bloquearImpuesto(tx, companyId);
        const [a] = await tx
          .select()
          .from(ajustes)
          .where(and(eq(ajustes.companyId, companyId), eq(ajustes.id, id)))
          .for('no key update');
        if (!a)
          throw noEncontrado(
            'TAX_ADJUSTMENT_NOT_FOUND',
            'Ajuste fiscal no encontrado',
          );
        if (a.version !== version) throw conflictoVersion(a.version);
        await this.exigirSin200(
          tx,
          companyId,
          Number(a.accrualDate.slice(0, 4)),
        );
        if (d.estado === 'aprobada') {
          if (a.createdBy === userId)
            throw new ForbiddenException({
              code: 'SOD_CONFLICT',
              message: 'Quien propone el ajuste no puede aprobarlo',
            });
          if (a.reserveId)
            await this.exigirReversion(tx, companyId, {
              id,
              fecha: a.accrualDate,
              saldoId: a.reserveId,
              importe: a.amountCents,
            });
        }
        const nuevo = await cambiarEstado(
          tx,
          ajustes,
          'tax_adjustment',
          id,
          a.status as 'propuesta',
          d.estado,
          {
            reviewedBy: userId,
            reviewedAt: new Date(),
            reviewReason: d.motivo ?? null,
          },
          version,
        );
        return {
          respuesta: dtoAjuste(nuevo),
          entidadId: id,
          anterior: dtoAjuste(a),
        };
      },
    );
  }

  /* ────────────────────────── saldos fiscales ────────────────────────── */

  /** Bases negativas, deducciones, reservas y diferencias, con lo pendiente. */
  listarSaldos() {
    return this.leer(async (tx, companyId) => {
      // Un ejercicio más allá del último posible: cuentan todas las liquidaciones.
      const filas = await leerSaldos(tx, companyId, 2100);
      return {
        saldos: filas.map(({ fila, saldo }) => ({
          ...dtoSaldo(fila),
          pendienteCentimos: saldo.pendienteCentimos,
          diferidoPendienteCentimos: saldo.diferidoCentimos,
        })),
        reversionNivelacion: calendarioReversionNivelacion(
          filas.map((f) => f.saldo),
        ),
      };
    });
  }

  /** Saldo inicial o deducción generada en un ejercicio sin liquidar. */
  crearSaldo(d: SaldoFiscalInput, clave?: string) {
    return this.escribir(
      {
        entidad: 'tax_reserve',
        ruta: '/fiscal/reservas',
        metodo: 'POST',
        cuerpo: d,
        clave,
      },
      async (tx, companyId, userId) => {
        await this.bloquearImpuesto(tx, companyId);
        await this.exigirSin200(tx, companyId, d.ejercicioOrigen);
        const [s] = await tx
          .insert(saldos)
          .values({
            companyId,
            createdBy: userId,
            kind: d.clase,
            originYear: d.ejercicioOrigen,
            limitYear: d.ejercicioLimite,
            amountCents: BigInt(d.importeCentimos),
            deferredCents: BigInt(d.diferidoCentimos),
            description: d.descripcion,
          })
          .returning();
        return { respuesta: dtoSaldo(s), entidadId: s.id };
      },
    );
  }

  anularSaldo(id: string, d: Motivo62Input, ifMatch?: string, clave?: string) {
    const version = exigirIfMatchPositivo(ifMatch, 'el saldo fiscal');
    return this.escribir(
      {
        entidad: 'tax_reserve',
        ruta: `/fiscal/reservas/${id}`,
        metodo: 'PATCH',
        cuerpo: d,
        clave,
        version,
      },
      async (tx, companyId, userId) => {
        await this.bloquearImpuesto(tx, companyId);
        const [s] = await tx
          .select()
          .from(saldos)
          .where(and(eq(saldos.companyId, companyId), eq(saldos.id, id)))
          .for('no key update');
        if (!s)
          throw noEncontrado(
            'TAX_RESERVE_NOT_FOUND',
            'Saldo fiscal no encontrado',
          );
        if (s.version !== version) throw conflictoVersion(s.version);
        if (s.returnId)
          throw conflicto(
            'TAX_RESERVE_FROM_RETURN',
            'El saldo nació de una liquidación: reabre su 200',
          );
        await this.exigirSin200(tx, companyId, s.originYear);
        const [usado] = await tx
          .select({ id: ajustes.id })
          .from(ajustes)
          .where(
            and(
              eq(ajustes.companyId, companyId),
              eq(ajustes.reserveId, id),
              inArray(ajustes.status, ['propuesta', 'aprobada']),
            ),
          )
          .limit(1);
        if (usado)
          throw conflicto(
            'TAX_RESERVE_IN_USE',
            'Hay ajustes que revierten este saldo: anúlalos antes',
          );
        const nuevo = await cambiarEstado(
          tx,
          saldos,
          'tax_reserve',
          id,
          s.status as 'activa',
          'anulada',
          {
            reviewedBy: userId,
            reviewedAt: new Date(),
            reviewReason: d.motivo,
          },
          version,
        );
        return {
          respuesta: dtoSaldo(nuevo),
          entidadId: id,
          anterior: dtoSaldo(s),
        };
      },
    );
  }

  /* ────────────────────────────── consultas ────────────────────────────── */

  /** Resultado → base → cuota hasta un mes, frente a lo devengado en 6300. */
  conciliacion(ejercicio: number, mes: number) {
    return this.leer(async (tx, companyId) => {
      const [m] =
        mes === 12
          ? await modelosVivos(tx, companyId, '200', ejercicio)
          : [undefined];
      const { parametros: p, ...c } = await calcularLiquidacion(
        tx,
        companyId,
        ejercicio,
        mes,
        m && aDecisiones(contenido200(m).decisiones),
      );
      const provision = provisionImpuesto(
        c.liquidacion.resultadoAntesImpuestosCentimos,
        c.liquidacion.permanentesCentimos,
        p.brackets.map((t) => ({
          hastaCentimos:
            t.hastaCentimos === null ? null : BigInt(t.hastaCentimos),
          tipoBps: BigInt(t.tipoBps),
        })),
      );
      return {
        ejercicio,
        mes,
        norma: p.legalBasis,
        liquidacion: c.liquidacion,
        ajustesSinDecidir: c.sinDecidir,
        /** Sin el asiento anual, si el 200 ya está cerrado. */
        devengo: {
          provisionCentimos: provision,
          contabilizadoCentimos: c.mayor.devengadoCentimos,
          pendienteCentimos: provision - c.mayor.devengadoCentimos,
        },
      };
    });
  }

  modelo200(ejercicio: number, d: DecisionesSociedades) {
    return this.leer(async (tx, companyId) => {
      const [m] = await modelosVivos(tx, companyId, '200', ejercicio);
      const c = await calcular200(
        tx,
        companyId,
        ejercicio,
        aDecisiones(m ? contenido200(m).decisiones : d),
      );
      return {
        // Ya cerrado se enseña lo congelado; el asiento, con los datos de hoy.
        huella: m?.sha256 ?? c.huella,
        borrador: m ? (JSON.parse(m.content) as unknown) : c.borrador,
        asiento: c.apuntes,
        declaracion: m
          ? { ...dtoModelo(m), desfasada: c.huella !== m.sha256 }
          : null,
      };
    });
  }

  fraccionados(ejercicio: number) {
    return this.leer(async (tx, companyId) => {
      const vivos = await modelosVivos(tx, companyId, '202', ejercicio);
      const periodos = [];
      for (const periodo of PERIODOS_FRACCIONADO) {
        const c = await calcular202(tx, companyId, ejercicio, periodo);
        const m = vivos.find((x) => x.period === periodo);
        periodos.push({
          periodo,
          terminado: finDe({ modelo: '202', ejercicio, periodo }) < hoyMadrid(),
          huella: m?.sha256 ?? c.huella,
          borrador: m ? (JSON.parse(m.content) as unknown) : c.borrador,
          declaracion: m
            ? { ...dtoModelo(m), desfasada: c.huella !== m.sha256 }
            : null,
          /** Lo que faltaría si el pago se calculase hoy. */
          insuficienteCentimos:
            m && c.importe > m.dueCents ? c.importe - m.dueCents : 0n,
        });
      }
      return { ejercicio, periodos };
    });
  }

  /** Los tres 202 y el 200 de un ejercicio, con sus plazos y alertas. */
  estado(ejercicio: number, diasAviso: number) {
    return this.leer(async (tx, companyId) => {
      const p = await buscarParametros(tx, companyId, ejercicio);
      const lista: EstadoModeloIs[] = [];
      if (p) {
        const hoy = hoyMadrid();
        const vivos = [
          ...(await modelosVivos(tx, companyId, '202', ejercicio)),
          ...(await modelosVivos(tx, companyId, '200', ejercicio)),
        ];
        const claves: Clave[] = [
          ...PERIODOS_FRACCIONADO.map((periodo) => ({
            modelo: '202' as const,
            ejercicio,
            periodo,
          })),
          { modelo: '200', ejercicio, periodo: String(ejercicio) },
        ];
        for (const c of claves) {
          const m = vivos.find(
            (x) => x.model === c.modelo && x.period === c.periodo,
          );
          const ahora =
            m && c.modelo === '202'
              ? await calcular202(
                  tx,
                  companyId,
                  ejercicio,
                  c.periodo as PeriodoFraccionado,
                )
              : undefined;
          const limite =
            p.calendar.find(
              (x) => x.modelo === c.modelo && x.periodo === c.periodo,
            )?.limite ?? null;
          lista.push({
            modelo: c.modelo,
            periodo: c.periodo,
            terminado: finDe(c) < hoy,
            limite,
            diasRestantes: limite ? daysBetween(hoy, limite) : null,
            estado: (m?.status as 'revisado' | undefined) ?? 'sin_preparar',
            importeCentimos: m?.dueCents ?? null,
            pagado: Boolean(m?.paymentEntryId),
            desfasado: m
              ? ahora
                ? ahora.huella !== m.sha256
                : await desfasado200(tx, m)
              : false,
            insuficienteCentimos:
              m && ahora && ahora.importe > m.dueCents
                ? ahora.importe - m.dueCents
                : 0n,
          });
        }
      }
      const [propuestos] = await tx
        .select({ n: sql<number>`count(*)::int` })
        .from(ajustes)
        .where(
          and(
            eq(ajustes.companyId, companyId),
            eq(ajustes.status, 'propuesta'),
            between(
              ajustes.accrualDate,
              `${ejercicio}-01-01`,
              `${ejercicio}-12-31`,
            ),
          ),
        );
      return {
        ejercicio,
        modelos: lista,
        alertas: alertasSociedades({
          conParametros: Boolean(p),
          diasAviso,
          modelos: lista,
          ajustesSinDecidir: propuestos.n,
        }),
      };
    });
  }

  /** Compara las decisiones con no tomar ninguna. No guarda nada. */
  simular(d: SimuladorSociedadesInput) {
    return this.leer(async (tx, companyId) => {
      const resultado =
        d.resultadoAntesImpuestosCentimos === undefined
          ? undefined
          : BigInt(d.resultadoAntesImpuestosCentimos);
      const calcular = async (decisiones?: ReturnType<typeof aDecisiones>) =>
        (
          await calcularLiquidacion(
            tx,
            companyId,
            d.ejercicio,
            12,
            decisiones,
            resultado,
          )
        ).liquidacion;
      const referencia = await calcular();
      const simulacion = await calcular(aDecisiones(d));
      return {
        ejercicio: d.ejercicio,
        referencia,
        simulacion,
        ahorroCuotaCentimos:
          referencia.cuotaLiquidaCentimos - simulacion.cuotaLiquidaCentimos,
      };
    });
  }

  /* ──────────────────────── ciclo de los modelos ──────────────────────── */

  private ruta(c: Clave, accion: string) {
    return c.modelo === '200'
      ? `/fiscal/${c.ejercicio}/modelo-200/${accion}`
      : `/fiscal/${c.ejercicio}/pagos-fraccionados/${c.periodo}/${accion}`;
  }

  private async vivo(tx: Tx, companyId: string, c: Clave) {
    return (await modelosVivos(tx, companyId, c.modelo, c.ejercicio)).find(
      (m) => m.period === c.periodo,
    );
  }

  private async exigirVivo(
    tx: Tx,
    companyId: string,
    c: Clave,
    version: number,
  ) {
    const m = await this.vivo(tx, companyId, c);
    if (!m)
      throw conflicto('TAX_PERIOD_NOT_CLOSED', `${nombre(c)} no está cerrado`);
    if (m.version !== version) throw conflictoVersion(m.version);
    return m;
  }

  private exigirCierre(
    c: { huella: string; avisos: string[] },
    huella: string,
  ) {
    if (c.huella !== huella)
      throw conflicto(
        'TAX_DRAFT_STALE',
        'El borrador ha cambiado desde que lo revisaste: vuelve a consultarlo',
        { huellaActual: c.huella },
      );
    const graves = c.avisos.filter((a) => AVISOS_BLOQUEANTES_IS.includes(a));
    if (graves.length)
      throw noValido(
        'TAX_DRAFT_INVALID',
        `El borrador tiene avisos que impiden cerrarlo: ${graves.join(', ')}`,
        { avisos: graves },
      );
  }

  private exigirTerminado(c: Clave) {
    if (finDe(c) >= hoyMadrid())
      throw noValido(
        'TAX_PERIOD_NOT_ENDED',
        `El periodo de ${nombre(c).replace('El', 'el')} todavía no ha terminado`,
      );
  }

  /** Congela el 200, contabiliza el impuesto y mueve los saldos fiscales. */
  cerrar200(ejercicio: number, d: Cerrar200Input, clave?: string) {
    const c: Clave = { modelo: '200', ejercicio, periodo: String(ejercicio) };
    this.exigirTerminado(c);
    return this.escribir(
      {
        entidad: 'corporate_tax_return',
        ruta: this.ruta(c, 'cerrar'),
        metodo: 'POST',
        cuerpo: d,
        clave,
      },
      async (tx, companyId, userId) => {
        await this.bloquearConAsiento(tx, companyId, ejercicio);
        if (await this.vivo(tx, companyId, c))
          throw conflicto(
            'TAX_RETURN_ALREADY_CLOSED',
            `${nombre(c)} ya está cerrado`,
          );
        const todos = await modelosVivos(tx, companyId, '200');
        const siguiente = todos.find((m) => m.year > ejercicio);
        if (siguiente) throw posterior(siguiente);
        // Los saldos pasan de un año a otro: no se salta un ejercicio.
        if (
          !todos.some((m) => m.year === ejercicio - 1) &&
          (await buscarParametros(tx, companyId, ejercicio - 1))
        )
          throw conflicto(
            'TAX_PERIOD_NOT_CLOSED',
            `Cierra antes el 200 de ${ejercicio - 1}`,
          );
        const b = await calcular200(tx, companyId, ejercicio, aDecisiones(d));
        this.exigirCierre(b, d.huella);

        const id = randomUUID();
        const concepto = `Impuesto sobre Sociedades ${ejercicio}`;
        const asiento = b.apuntes.length
          ? await this.contabilidad.contabilizarEnTx(tx, {
              companyId,
              fecha: finDe(c),
              concepto,
              origen: 'liquidacion_sociedades',
              origenId: id,
              lineas: aLineas(b.apuntes, concepto),
            })
          : null;
        const [m] = await tx
          .insert(modelos)
          .values({
            id,
            companyId,
            createdBy: userId,
            model: '200',
            year: ejercicio,
            period: c.periodo,
            content: b.contenido,
            sha256: b.huella,
            dueCents: b.importe,
            entryId: asiento?.id ?? null,
          })
          .returning();
        const { movimientos, nuevosSaldos } = b.liquidacion;
        if (movimientos.length)
          await tx.insert(taxReserveMovements).values(
            movimientos.map((x) => ({
              companyId,
              returnId: id,
              reserveId: x.saldoId,
              amountCents: x.importeCentimos,
              deferredCents: x.diferidoCentimos,
            })),
          );
        if (nuevosSaldos.length)
          await tx.insert(saldos).values(
            nuevosSaldos.map((x) => ({
              companyId,
              createdBy: userId,
              returnId: id,
              kind: x.clase,
              originYear: ejercicio,
              limitYear: x.ejercicioLimite,
              amountCents: x.importeCentimos,
              deferredCents: x.diferidoCentimos,
              description: x.descripcion,
            })),
          );
        return { respuesta: dtoModelo(m), entidadId: id };
      },
    );
  }

  cerrar202(
    ejercicio: number,
    periodo: PeriodoFraccionado,
    d: Cerrar202Input,
    clave?: string,
  ) {
    const c: Clave = { modelo: '202', ejercicio, periodo };
    this.exigirTerminado(c);
    return this.escribir(
      {
        entidad: 'corporate_tax_return',
        ruta: this.ruta(c, 'cerrar'),
        metodo: 'POST',
        cuerpo: d,
        clave,
      },
      async (tx, companyId, userId) => {
        await this.bloquearImpuesto(tx, companyId);
        await this.exigirSin200(tx, companyId, ejercicio);
        const vivos = await modelosVivos(tx, companyId, '202', ejercicio);
        if (vivos.some((m) => m.period === periodo))
          throw conflicto(
            'TAX_RETURN_ALREADY_CLOSED',
            `${nombre(c)} ya está cerrado`,
          );
        const siguiente = vivos.find((m) => m.period > periodo);
        if (siguiente) throw posterior(siguiente);
        const b = await calcular202(tx, companyId, ejercicio, periodo);
        if (b.faltaAnterior)
          throw conflicto(
            'TAX_PERIOD_NOT_CLOSED',
            `Cierra antes el 202 ${b.faltaAnterior} de ${ejercicio}`,
          );
        this.exigirCierre(b, d.huella);
        const [m] = await tx
          .insert(modelos)
          .values({
            companyId,
            createdBy: userId,
            model: '202',
            year: ejercicio,
            period: periodo,
            content: b.contenido,
            sha256: b.huella,
            dueCents: b.importe,
          })
          .returning();
        return { respuesta: dtoModelo(m), entidadId: m.id };
      },
    );
  }

  presentar(
    c: Clave,
    d: PresentarModeloInput,
    ifMatch?: string,
    clave?: string,
  ) {
    const version = exigirIfMatchPositivo(ifMatch, 'el modelo');
    if (d.fecha <= finDe(c) || d.fecha > hoyMadrid())
      throw noValido(
        'TAX_FILING_DATE_INVALID',
        'La presentación es posterior al periodo y no puede ser futura',
      );
    return this.escribir(
      {
        entidad: 'corporate_tax_return',
        ruta: this.ruta(c, 'presentado'),
        metodo: 'POST',
        cuerpo: d,
        clave,
        version,
      },
      async (tx, companyId, userId) => {
        // Exclusivo también aquí: la comprobación lee el mayor del ejercicio.
        await this.bloquearConAsiento(tx, companyId, c.ejercicio);
        const m = await this.exigirVivo(tx, companyId, c, version);
        if (m.status === 'presentado')
          throw conflicto(
            'TAX_RETURN_ALREADY_FILED',
            `${nombre(c)} ya está presentado`,
          );
        if (m.createdBy === userId)
          throw new ForbiddenException({
            code: 'SOD_CONFLICT',
            message: 'Quien cierra el modelo no puede presentarlo',
          });
        // Un 202 descuenta los anteriores: han de estar presentados.
        const pendiente =
          c.modelo === '202' &&
          (await modelosVivos(tx, companyId, '202', c.ejercicio)).find(
            (x) => x.period < c.periodo && x.status !== 'presentado',
          );
        if (pendiente)
          throw conflicto(
            'TAX_PERIOD_NOT_FILED',
            `Presenta antes el 202 ${pendiente.period} de ${c.ejercicio}`,
          );
        const cambiado =
          c.modelo === '200'
            ? await desfasado200(tx, m)
            : (
                await calcular202(
                  tx,
                  companyId,
                  c.ejercicio,
                  c.periodo as PeriodoFraccionado,
                )
              ).huella !== m.sha256;
        if (cambiado)
          throw conflicto(
            'TAX_DRAFT_STALE',
            'El mayor o los ajustes han cambiado desde el cierre: reabre el modelo y ciérralo de nuevo',
          );
        const nuevo = await cambiarEstado(
          tx,
          modelos,
          'corporate_tax_return',
          m.id,
          'revisado',
          'presentado',
          { filedBy: userId, filedDate: d.fecha, receipt: d.justificante },
          version,
        );
        return {
          respuesta: dtoModelo(nuevo),
          entidadId: m.id,
          anterior: dtoModelo(m),
        };
      },
    );
  }

  /** Anula un modelo sin presentar y revierte su asiento y sus saldos. */
  reabrir(c: Clave, d: Motivo62Input, ifMatch?: string, clave?: string) {
    const version = exigirIfMatchPositivo(ifMatch, 'el modelo');
    return this.escribir(
      {
        entidad: 'corporate_tax_return',
        ruta: this.ruta(c, 'reabrir'),
        metodo: 'POST',
        cuerpo: d,
        clave,
        version,
      },
      async (tx, companyId, userId) => {
        await this.bloquearConAsiento(tx, companyId, c.ejercicio);
        const m = await this.exigirVivo(tx, companyId, c, version);
        if (m.status === 'presentado')
          throw conflicto(
            'TAX_RETURN_ALREADY_FILED',
            `${nombre(c)} está presentado: no se reabre`,
          );
        const siguiente =
          c.modelo === '200'
            ? (await modelosVivos(tx, companyId, '200')).find(
                (x) => x.year > c.ejercicio,
              )
            : ((await modelosVivos(tx, companyId, '202', c.ejercicio)).find(
                (x) => x.period > c.periodo,
              ) ??
              (await modelosVivos(tx, companyId, '200')).find(
                (x) => x.year >= c.ejercicio,
              ));
        if (siguiente) throw posterior(siguiente);
        // Los saldos que nacieron aquí desaparecen: nadie debe revertirlos ya.
        const [usado] = await tx
          .select({ id: ajustes.id })
          .from(ajustes)
          .innerJoin(
            saldos,
            and(
              eq(saldos.companyId, ajustes.companyId),
              eq(saldos.id, ajustes.reserveId),
            ),
          )
          .where(
            and(
              eq(ajustes.companyId, companyId),
              eq(saldos.returnId, m.id),
              inArray(ajustes.status, ['propuesta', 'aprobada']),
            ),
          )
          .limit(1);
        if (usado)
          throw conflicto(
            'TAX_RESERVE_IN_USE',
            'Hay ajustes que revierten diferencias de esta liquidación: anúlalos antes',
          );
        if (m.entryId)
          await this.contabilidad.anularEnTx(
            tx,
            companyId,
            m.entryId,
            d.motivo,
            undefined,
          );
        const nuevo = await cambiarEstado(
          tx,
          modelos,
          'corporate_tax_return',
          m.id,
          'revisado',
          'anulado',
          { voidedBy: userId, voidedAt: new Date(), voidReason: d.motivo },
          version,
        );
        return {
          respuesta: dtoModelo(nuevo),
          entidadId: m.id,
          anterior: dtoModelo(m),
        };
      },
    );
  }

  /** Ingreso o devolución de un modelo presentado. */
  pagar(c: Clave, d: PagoModeloInput, ifMatch?: string, clave?: string) {
    const version = exigirIfMatchPositivo(ifMatch, 'el modelo');
    if (d.fecha <= finDe(c) || d.fecha > hoyMadrid())
      throw noValido(
        'TAX_ENTRY_DATE_INVALID',
        'El pago es posterior al periodo y no puede ser futuro',
      );
    // El pago a cuenta se salda en la 473 de su ejercicio.
    if (c.modelo === '202' && d.fecha > `${c.ejercicio}-12-31`)
      throw noValido(
        'TAX_ENTRY_DATE_INVALID',
        'Un pago fraccionado se contabiliza dentro de su ejercicio',
      );
    return this.escribir(
      {
        entidad: 'corporate_tax_return',
        ruta: this.ruta(c, 'pago'),
        metodo: 'POST',
        cuerpo: d,
        clave,
        version,
      },
      async (tx, companyId) => {
        await this.bloquearConAsiento(
          tx,
          companyId,
          Number(d.fecha.slice(0, 4)),
        );
        const m = await this.exigirVivo(tx, companyId, c, version);
        if (m.status !== 'presentado')
          throw conflicto(
            'TAX_RETURN_NOT_FILED',
            `${nombre(c)} todavía no está presentado`,
          );
        if (m.paymentEntryId)
          throw conflicto(
            'TAX_RETURN_ALREADY_PAID',
            `${nombre(c)} ya tiene su pago contabilizado`,
          );
        if (m.dueCents === 0n)
          throw noValido(
            'TAX_NOTHING_DUE',
            'El modelo no tiene importe que pagar ni cobrar',
          );
        if (c.modelo === '202')
          await this.exigirSin200(tx, companyId, c.ejercicio);
        const concepto = `${m.dueCents < 0n ? 'Devolución' : 'Pago'} del modelo ${c.modelo} ${c.modelo === '202' ? `${c.periodo} ` : ''}${c.ejercicio}`;
        const asiento = await this.contabilidad.contabilizarEnTx(tx, {
          companyId,
          fecha: d.fecha,
          concepto,
          origen: 'pago_impuesto',
          origenId: m.id,
          lineas: aLineas(
            asientoPagoSociedades(c.modelo, m.dueCents, d.cuenta),
            concepto,
          ),
        });
        const [nuevo] = await tx
          .update(modelos)
          .set({ paymentEntryId: asiento.id, version: m.version + 1 })
          .where(and(eq(modelos.companyId, companyId), eq(modelos.id, m.id)))
          .returning();
        return {
          respuesta: dtoModelo(nuevo),
          entidadId: m.id,
          anterior: dtoModelo(m),
        };
      },
    );
  }
}
