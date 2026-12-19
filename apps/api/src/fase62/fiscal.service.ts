import { randomUUID } from 'node:crypto';
import {
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { and, asc, eq, isNull, sql } from 'drizzle-orm';
import {
  contacts,
  invoiceTaxData as datosFactura,
  invoices,
  journalEntries,
  payrollImports,
  taxRegimes as regimenes,
  taxReturns,
  taxWithholdings as retenciones,
  type Tx,
} from '@erp/db';
import {
  PERIODICO_DE_ANUAL,
  alertasFiscales,
  asientoLiquidacionIva,
  asientoPagoIva,
  asientoPagoRetenciones,
  borrador303,
  centsToNumeric,
  daysBetween,
  fechaIva,
  incoherenciaTratamiento,
  periodicidadIva,
  periodicidadModelo,
  periodoFiscal,
  periodosDelEjercicio,
  plazoSii,
  regimenPorVolumen,
  toCents,
  todayIso,
  type AlertasFiscalesQuery,
  type ApunteFiscal,
  type AsientoLibroIva,
  type Borrador303,
  type BorradorRetenciones,
  type CerrarModeloInput,
  type DatosFiscalesFacturaInput,
  type LibroIvaQuery,
  type LineaPropuesta,
  type ModeloFiscal,
  type Motivo62Input,
  type PagoModeloInput,
  type PresentarModeloInput,
  type RegimenFiscalInput,
  type RetencionIrpfInput,
  type TratamientoIva,
} from '@erp/shared';
import { AuditService } from '../audit/audit.service';
import { conflictoVersion, exigirIfMatchPositivo } from '../common/version';
import {
  ContabilidadService,
  claveBloqueoEjercicio,
} from '../contabilidad/contabilidad.service';
import { DbService } from '../db/db.service';
import { ambito55, dto55, terceroNoEncontrado } from '../fase55/ambito';
import { escribir56 } from '../fase56/escritura';
import {
  AVISOS_BLOQUEANTES,
  AVISOS_DE_ORDEN,
  buscarRegimen,
  calcularModelo,
  conciliarCuotas,
  conciliarPeriodo,
  datosDe,
  declaraciones,
  exigirRegimen,
  leerLibro,
  modeloCerradoEn,
  periodicidades,
  rectificada,
  registrosSii,
  ultimaDeclaracion,
  vigentes,
  type Declaracion,
  type Regimen,
} from './lectura';

const EFECTIVAS = ['aprobada', 'pagada', 'rectificada'];
const RETENCION = ['111', '115', '123'];

const dtoRegimen = (r: Regimen) => ({
  id: r.id,
  ejercicio: r.year,
  regimen: r.regime,
  sii: r.sii,
  devolucionMensual: r.monthlyRefund,
  periodicidadIva: periodicidadIva(periodicidades(r)),
  periodicidadRetenciones: periodicidadModelo('111', periodicidades(r)),
  /** Solo orienta: el régimen lo confirma una persona. */
  regimenPorVolumen: regimenPorVolumen(
    r.priorVolumeCents,
    r.largeCompanyThresholdCents,
  ),
  prorrataBps: r.prorataBps,
  prorrataDefinitivaBps: r.finalProrataBps,
  compensacionInicialCentimos: r.openingCreditCents,
  umbralGranEmpresaCentimos: r.largeCompanyThresholdCents,
  volumenAnteriorCentimos: r.priorVolumeCents,
  umbral347Centimos: r.m347ThresholdCents,
  siiDiasHabiles: r.siiBusinessDays,
  siiDiaTope: r.siiCapDay,
  festivos: r.holidays,
  calendario: r.calendar,
  norma: r.legalBasis,
  actualizadoPor: r.updatedBy,
  actualizadoEn: r.updatedAt,
  version: r.version,
});
const dtoDeclaracion = (d: Declaracion) => ({
  id: d.id,
  modelo: d.model,
  periodo: d.period,
  desde: d.startDate,
  hasta: d.endDate,
  secuencia: d.sequence,
  rectificaId: d.rectifiesId,
  estado: d.status,
  huella: d.sha256,
  importeCentimos: d.dueCents,
  motivoReapertura: d.reopenReason,
  motivoDescuadre: d.mismatchReason,
  cerradoPor: d.closedBy,
  cerradoEn: d.closedAt,
  asientoLiquidacionId: d.settlementEntryId,
  presentadoPor: d.filedBy,
  fechaPresentacion: d.filedDate,
  justificante: d.receipt,
  asientoPagoId: d.paymentEntryId,
  version: d.version,
});
const dtoRetencion = (r: typeof retenciones.$inferSelect) => ({
  id: r.id,
  modelo: r.model,
  clave: r.perceptionKey,
  fecha: r.accrualDate,
  facturaId: r.invoiceId,
  terceroId: r.contactId,
  perceptores: r.recipients,
  baseCentimos: r.baseCents,
  retencionCentimos: r.withheldCents,
  referencia: r.reference,
  estado: r.status,
  motivoAnulacion: r.cancelReason,
  version: r.version,
});

const conflicto = (code: string, message: string, extra: object = {}) =>
  new ConflictException({ code, message, ...extra });
const noValido = (code: string, message: string, extra: object = {}) =>
  new UnprocessableEntityException({ code, message, ...extra });
const periodoCerrado = (d: Declaracion) =>
  conflicto(
    'TAX_PERIOD_CLOSED',
    `El ${d.model} de ${d.period} está cerrado: rectifícalo antes de cambiar sus datos`,
  );
const sinCerrar = (modelo: string, periodo: string) =>
  conflicto(
    'TAX_PERIOD_NOT_CLOSED',
    `El modelo ${modelo} de ${periodo} no está cerrado`,
  );

const aLineas = (
  apuntes: readonly ApunteFiscal[],
  concepto: string,
): LineaPropuesta[] =>
  apuntes.map(({ cuenta, importeCentimos: i }) => ({
    cuenta,
    debe: centsToNumeric(i > 0n ? i : 0n),
    haber: centsToNumeric(i < 0n ? -i : 0n),
    projectId: null,
    concepto,
  }));

/** Régimen, libros de IVA, modelos, retenciones, SII y conciliación. */
@Injectable()
export class FiscalService {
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
    return escribir56(this.dbs, this.audit, { ...o, fase: 62 }, fn);
  }

  /** Serializa con el cierre de modelos (el mismo bloqueo que el trigger). */
  private bloquearIva(tx: Tx, companyId: string) {
    return tx.execute(
      sql`select pg_advisory_xact_lock(hashtext(${`iva:${companyId}`}))`,
    );
  }

  /**
   * Bloqueos de las operaciones con asiento: primero el ejercicio contable y
   * después el IVA sin esperar, porque quien aprueba una factura los toma en
   * el orden contrario.
   */
  private async bloquearCierre(tx: Tx, companyId: string, fecha: string) {
    await tx.execute(
      sql`select pg_advisory_xact_lock(hashtext(${claveBloqueoEjercicio(companyId, Number(fecha.slice(0, 4)))}))`,
    );
    const r = await tx.execute(
      sql`select pg_try_advisory_xact_lock(hashtext(${`iva:${companyId}`})) as ok`,
    );
    if (!(r.rows[0] as { ok: boolean }).ok)
      throw conflicto(
        'TAX_PERIOD_BUSY',
        'Hay facturas registrándose en este momento: repite la operación',
      );
  }

  /* ───────────────────────────── régimen ───────────────────────────── */

  regimen(ejercicio: number) {
    return this.leer(async (tx, companyId) => {
      const r = await buscarRegimen(tx, companyId, ejercicio);
      if (!r)
        throw new NotFoundException({
          code: 'TAX_REGIME_NOT_FOUND',
          message: `El ejercicio ${ejercicio} no tiene régimen fiscal confirmado`,
        });
      return dtoRegimen(r);
    });
  }

  /** La primera vez crea; después exige la versión leída. */
  fijarRegimen(
    ejercicio: number,
    d: RegimenFiscalInput,
    ifMatch?: string,
    clave?: string,
  ) {
    const version =
      ifMatch === undefined
        ? undefined
        : exigirIfMatchPositivo(ifMatch, 'el régimen');
    const otro = d.calendario.find(
      (c) => periodoFiscal(c.periodo).ejercicio !== ejercicio,
    );
    if (otro)
      throw noValido(
        'TAX_PERIOD_INVALID',
        `El plazo de ${otro.periodo} no es del ejercicio ${ejercicio}`,
      );
    return this.escribir(
      {
        entidad: 'tax_regime',
        ruta: `/fiscal/regimen/${ejercicio}`,
        metodo: 'PUT',
        cuerpo: d,
        clave,
        version,
      },
      async (tx, companyId, userId) => {
        await this.bloquearIva(tx, companyId);
        const valores = {
          regime: d.regimen,
          sii: d.sii,
          monthlyRefund: d.devolucionMensual,
          prorataBps: d.prorrataBps,
          finalProrataBps: d.prorrataDefinitivaBps,
          openingCreditCents: BigInt(d.compensacionInicialCentimos),
          largeCompanyThresholdCents: BigInt(d.umbralGranEmpresaCentimos),
          priorVolumeCents:
            d.volumenAnteriorCentimos === null
              ? null
              : BigInt(d.volumenAnteriorCentimos),
          m347ThresholdCents: BigInt(d.umbral347Centimos),
          siiBusinessDays: d.siiDiasHabiles,
          siiCapDay: d.siiDiaTope,
          holidays: d.festivos,
          calendar: d.calendario,
          legalBasis: d.norma,
          updatedBy: userId,
          updatedAt: new Date(),
        };
        const actual = await buscarRegimen(tx, companyId, ejercicio);
        if (!actual) {
          if (version !== undefined) throw conflictoVersion(0);
          const [nuevo] = await tx
            .insert(regimenes)
            .values({
              companyId,
              year: ejercicio,
              createdBy: userId,
              ...valores,
            })
            .returning();
          return { respuesta: dtoRegimen(nuevo), entidadId: nuevo.id };
        }
        // Ya existía: sin If-Match es una precondición ausente (428).
        if (actual.version !== exigirIfMatchPositivo(ifMatch, 'el régimen'))
          throw conflictoVersion(actual.version);
        const cambia = (
          [
            'regime',
            'sii',
            'monthlyRefund',
            'prorataBps',
            'openingCreditCents',
          ] as const
        ).some((c) => actual[c] !== valores[c]);
        if (cambia) {
          const [usado] = await tx
            .select({ modelo: taxReturns.model, periodo: taxReturns.period })
            .from(taxReturns)
            .where(
              and(
                eq(taxReturns.companyId, companyId),
                sql`${taxReturns.startDate} between ${`${ejercicio}-01-01`} and ${`${ejercicio}-12-31`}`,
              ),
            )
            .limit(1);
          if (usado)
            throw conflicto(
              'TAX_REGIME_IN_USE',
              `El ${usado.modelo} de ${usado.periodo} ya usó este régimen: no se cambia a mitad de ejercicio`,
            );
        }
        const [nuevo] = await tx
          .update(regimenes)
          .set({ ...valores, version: actual.version + 1 })
          .where(
            and(
              eq(regimenes.companyId, companyId),
              eq(regimenes.id, actual.id),
              eq(regimenes.version, actual.version),
            ),
          )
          .returning();
        if (!nuevo) throw conflictoVersion(actual.version);
        return {
          respuesta: dtoRegimen(nuevo),
          entidadId: nuevo.id,
          anterior: dtoRegimen(actual),
        };
      },
    );
  }

  /* ─────────────────────── libros y datos de IVA ─────────────────────── */

  libros(q: LibroIvaQuery) {
    const p = periodoFiscal(q.periodo);
    return this.leer(async (tx, companyId) => {
      const anotaciones = (await leerLibro(tx, companyId, p)).filter((f) =>
        q.libro === 'expedidas'
          ? f.clase === 'venta'
          : q.libro === 'recibidas'
            ? f.clase === 'compra'
            : q.libro === 'bienes_inversion'
              ? f.clase === 'compra' && f.bienInversion
              : true,
      );
      const suma = (clase: string) => {
        const t = {
          facturas: 0,
          baseCentimos: 0n,
          cuotaCentimos: 0n,
          autoliquidadaCentimos: 0n,
        };
        for (const f of anotaciones.filter((x) => x.clase === clase)) {
          t.facturas += 1;
          t.baseCentimos += f.baseCentimos;
          t.cuotaCentimos += f.cuotaCentimos;
          for (const g of f.desglose)
            t.autoliquidadaCentimos += g.autoliquidadaCentimos;
        }
        return t;
      };
      return {
        periodo: p.codigo,
        desde: p.desde,
        hasta: p.hasta,
        totales: { expedidas: suma('venta'), recibidas: suma('compra') },
        anotaciones,
      };
    });
  }

  private async factura(
    tx: Tx,
    companyId: string,
    id: string,
    bloquear = false,
  ) {
    const consulta = tx
      .select()
      .from(invoices)
      .where(
        and(
          eq(invoices.companyId, companyId),
          eq(invoices.id, id),
          isNull(invoices.deletedAt),
        ),
      );
    const [f] = await (bloquear ? consulta.for('no key update') : consulta);
    if (!f)
      throw new NotFoundException({
        code: 'INVOICE_NOT_FOUND',
        message: 'Factura no encontrada',
      });
    const [datos] = await tx
      .select()
      .from(datosFactura)
      .where(
        and(
          eq(datosFactura.companyId, companyId),
          eq(datosFactura.invoiceId, id),
        ),
      );
    return { f, datos };
  }

  private dtoFactura({
    f,
    datos,
  }: Awaited<ReturnType<FiscalService['factura']>>) {
    const tratamiento = (datos?.treatment ??
      (f.isp ? 'isp' : 'sujeto')) as TratamientoIva;
    const fechaOperacion = datos?.operationDate ?? null;
    const fechaRegistro = datos?.registrationDate ?? null;
    return {
      facturaId: f.id,
      numero: f.invoiceNumber,
      clase: f.kind,
      declarado: datos !== undefined,
      tratamiento,
      fechaOperacion,
      fechaRegistro,
      bienInversion: datos?.investmentGood ?? false,
      fechaIva: fechaIva({
        clase: f.kind,
        isp: f.isp,
        fechaExpedicion: f.issueDate,
        fechaOperacion,
        fechaRegistro,
      }),
      incoherencia: incoherenciaTratamiento({
        clase: f.kind,
        isp: f.isp,
        cuotaCentimos: toCents(f.vatAmount),
        tratamiento,
      }),
      /** Nula mientras nadie haya guardado sus datos: el primer PUT va sin If-Match. */
      version: datos?.version ?? null,
    };
  }

  datosDeFactura(id: string) {
    return this.leer(async (tx, companyId) =>
      this.dtoFactura(await this.factura(tx, companyId, id)),
    );
  }

  guardarDatosFactura(
    id: string,
    d: DatosFiscalesFacturaInput,
    ifMatch?: string,
    clave?: string,
  ) {
    const version =
      ifMatch === undefined
        ? undefined
        : exigirIfMatchPositivo(ifMatch, 'los datos fiscales');
    return this.escribir(
      {
        entidad: 'invoice_tax_data',
        ruta: `/fiscal/facturas/${id}`,
        metodo: 'PUT',
        cuerpo: d,
        clave,
        version,
      },
      async (tx, companyId, userId) => {
        const antes = await this.factura(tx, companyId, id, true);
        await this.bloquearIva(tx, companyId);
        const { f, datos } = antes;
        if (
          datos &&
          datos.version !== exigirIfMatchPositivo(ifMatch, 'los datos fiscales')
        )
          throw conflictoVersion(datos.version);
        if (!datos && version !== undefined) throw conflictoVersion(0);
        const error = incoherenciaTratamiento({
          clase: f.kind,
          isp: f.isp,
          cuotaCentimos: toCents(f.vatAmount),
          tratamiento: d.tratamiento,
        });
        if (error) throw noValido('TAX_TREATMENT_INVALID', error);
        if (d.bienInversion && f.kind !== 'compra')
          throw noValido(
            'TAX_TREATMENT_INVALID',
            'Solo una factura recibida es de bienes de inversión',
          );
        if (EFECTIVAS.includes(f.status)) {
          // El 347 y el 349 salen del mismo libro que el 303.
          const cerrado = await modeloCerradoEn(
            tx,
            companyId,
            ['303', '347', '349'],
            [
              this.dtoFactura(antes).fechaIva,
              fechaIva({
                clase: f.kind,
                isp: f.isp,
                fechaExpedicion: f.issueDate,
                fechaOperacion: d.fechaOperacion,
                fechaRegistro: d.fechaRegistro,
              }),
            ],
          );
          if (cerrado) throw periodoCerrado(cerrado);
        }
        const valores = {
          treatment: d.tratamiento,
          operationDate: d.fechaOperacion,
          registrationDate: d.fechaRegistro,
          investmentGood: d.bienInversion,
          updatedBy: userId,
          updatedAt: new Date(),
        };
        const [nuevo] = datos
          ? await tx
              .update(datosFactura)
              .set({ ...valores, version: datos.version + 1 })
              .where(
                and(
                  eq(datosFactura.companyId, companyId),
                  eq(datosFactura.id, datos.id),
                ),
              )
              .returning()
          : await tx
              .insert(datosFactura)
              .values({
                companyId,
                contactId: f.contactId,
                invoiceId: f.id,
                createdBy: userId,
                ...valores,
              })
              .returning();
        return {
          respuesta: this.dtoFactura({ f, datos: nuevo }),
          entidadId: nuevo.id,
          anterior: datos ? this.dtoFactura(antes) : undefined,
        };
      },
    );
  }

  /* ─────────────────────────── retenciones ─────────────────────────── */

  listarRetenciones(ejercicio: number) {
    return this.leer(async (tx, companyId) => ({
      ejercicio,
      retenciones: (
        await tx
          .select()
          .from(retenciones)
          .where(
            and(
              eq(retenciones.companyId, companyId),
              sql`${retenciones.accrualDate} between ${`${ejercicio}-01-01`} and ${`${ejercicio}-12-31`}`,
            ),
          )
          .orderBy(asc(retenciones.accrualDate), asc(retenciones.createdAt))
      ).map(dtoRetencion),
    }));
  }

  private async exigirRetencionAbierta(
    tx: Tx,
    companyId: string,
    modelo: string,
    fecha: string,
    facturaId: string | null,
  ) {
    const cerrado =
      (await modeloCerradoEn(
        tx,
        companyId,
        [modelo, this.anualDe(modelo)!],
        [fecha],
      )) ??
      // Con retención, la factura deja de contar en el 347 de su año.
      (facturaId
        ? await modeloCerradoEn(
            tx,
            companyId,
            ['347'],
            [
              this.dtoFactura(await this.factura(tx, companyId, facturaId))
                .fechaIva,
            ],
          )
        : undefined);
    if (cerrado) throw periodoCerrado(cerrado);
  }

  crearRetencion(d: RetencionIrpfInput, clave?: string) {
    return this.escribir(
      {
        entidad: 'tax_withholding',
        ruta: '/fiscal/retenciones',
        metodo: 'POST',
        cuerpo: d,
        clave,
      },
      async (tx, companyId, userId) => {
        const factura = d.facturaId
          ? (await this.factura(tx, companyId, d.facturaId, true)).f
          : null;
        await this.bloquearIva(tx, companyId);
        if (d.terceroId) {
          const [t] = await tx
            .select({ id: contacts.id })
            .from(contacts)
            .where(
              and(
                eq(contacts.companyId, companyId),
                eq(contacts.id, d.terceroId),
                isNull(contacts.deletedAt),
              ),
            );
          if (!t) throw terceroNoEncontrado();
        }
        const baseCents = BigInt(d.baseCentimos);
        if (factura) {
          const base = toCents(factura.baseAmount);
          const cabe =
            base >= 0n
              ? baseCents > 0n && baseCents <= base
              : baseCents < 0n && baseCents >= base;
          if (
            factura.kind !== 'compra' ||
            !EFECTIVAS.includes(factura.status) ||
            factura.contactId !== d.terceroId ||
            !cabe
          )
            throw noValido(
              'TAX_WITHHOLDING_INVALID',
              'La retención debe ser de una factura recibida y aprobada del mismo tercero, sin superar su base',
            );
          const [viva] = await tx
            .select({ id: retenciones.id })
            .from(retenciones)
            .where(
              and(
                eq(retenciones.companyId, companyId),
                eq(retenciones.invoiceId, factura.id),
                eq(retenciones.status, 'activa'),
              ),
            );
          if (viva)
            throw conflicto(
              'TAX_WITHHOLDING_EXISTS',
              'La factura ya tiene una retención activa',
            );
        }
        await this.exigirRetencionAbierta(
          tx,
          companyId,
          d.modelo,
          d.fecha,
          d.facturaId,
        );
        const [r] = await tx
          .insert(retenciones)
          .values({
            companyId,
            createdBy: userId,
            model: d.modelo,
            perceptionKey: d.clave,
            accrualDate: d.fecha,
            contactId: d.terceroId,
            invoiceId: d.facturaId,
            recipients: d.perceptores,
            baseCents,
            withheldCents: BigInt(d.retencionCentimos),
            reference: d.referencia,
          })
          .returning();
        return { respuesta: dtoRetencion(r), entidadId: r.id };
      },
    );
  }

  anularRetencion(
    id: string,
    d: Motivo62Input,
    ifMatch?: string,
    clave?: string,
  ) {
    const version = exigirIfMatchPositivo(ifMatch, 'la retención');
    return this.escribir(
      {
        entidad: 'tax_withholding',
        ruta: `/fiscal/retenciones/${id}`,
        metodo: 'PATCH',
        cuerpo: d,
        clave,
        version,
      },
      async (tx, companyId, userId) => {
        await this.bloquearIva(tx, companyId);
        const [r] = await tx
          .select()
          .from(retenciones)
          .where(
            and(eq(retenciones.companyId, companyId), eq(retenciones.id, id)),
          )
          .for('no key update');
        if (!r)
          throw new NotFoundException({
            code: 'TAX_WITHHOLDING_NOT_FOUND',
            message: 'Retención no encontrada',
          });
        if (r.version !== version) throw conflictoVersion(r.version);
        if (r.status !== 'activa')
          throw conflicto(
            'TAX_WITHHOLDING_CANCELLED',
            'La retención ya está anulada',
          );
        // La retención de una nómina (Fase 58) se anula con la nómina.
        const [nomina] = await tx
          .select({ id: payrollImports.id })
          .from(payrollImports)
          .where(
            and(
              eq(payrollImports.companyId, companyId),
              eq(payrollImports.withholdingId, id),
              eq(payrollImports.status, 'registrada'),
            ),
          );
        if (nomina)
          throw conflicto(
            'PAYROLL_REVERSE_FROM_IMPORT',
            'La retención de una nómina se anula desde la propia nómina',
          );
        await this.exigirRetencionAbierta(
          tx,
          companyId,
          r.model,
          r.accrualDate,
          r.invoiceId,
        );
        const [nueva] = await tx
          .update(retenciones)
          .set({
            status: 'anulada',
            cancelledBy: userId,
            cancelledAt: new Date(),
            cancelReason: d.motivo,
            version: r.version + 1,
          })
          .where(
            and(eq(retenciones.companyId, companyId), eq(retenciones.id, id)),
          )
          .returning();
        return {
          respuesta: dtoRetencion(nueva),
          entidadId: id,
          anterior: dtoRetencion(r),
        };
      },
    );
  }

  /* ───────────────────────────── modelos ───────────────────────────── */

  modelo(modelo: ModeloFiscal, periodo: string, devolucion: boolean) {
    const p = periodoFiscal(periodo);
    return this.leer(async (tx, companyId) => {
      const { borrador, huella } = await calcularModelo(
        tx,
        companyId,
        modelo,
        p,
        devolucion,
      );
      return {
        huella,
        borrador,
        declaraciones: (await declaraciones(tx, companyId, modelo))
          .filter((d) => d.period === periodo)
          .map(dtoDeclaracion),
      };
    });
  }

  /** Contenido congelado de una declaración, byte a byte como se firmó. */
  declaracion(id: string) {
    return this.leer(async (tx, companyId) => {
      const [d] = await tx
        .select()
        .from(taxReturns)
        .where(and(eq(taxReturns.companyId, companyId), eq(taxReturns.id, id)));
      if (!d) throw this.sinDeclaracion();
      return { ...dtoDeclaracion(d), contenido: d.content };
    });
  }

  private sinDeclaracion() {
    return new NotFoundException({
      code: 'TAX_RETURN_NOT_FOUND',
      message: 'Declaración no encontrada',
    });
  }

  cerrar(
    modelo: ModeloFiscal,
    periodo: string,
    d: CerrarModeloInput,
    clave?: string,
  ) {
    const p = periodoFiscal(periodo);
    if (p.hasta >= todayIso())
      throw noValido(
        'TAX_PERIOD_NOT_ENDED',
        `El periodo ${periodo} todavía no ha terminado`,
      );
    const fecha = d.fechaAsiento ?? p.hasta;
    if (fecha < p.hasta || fecha > todayIso())
      throw noValido(
        'TAX_ENTRY_DATE_INVALID',
        'El asiento se fecha entre el fin del periodo y hoy',
      );
    return this.escribir(
      {
        entidad: 'tax_return',
        ruta: `/fiscal/modelos/${modelo}/${periodo}/cerrar`,
        metodo: 'POST',
        cuerpo: d,
        clave,
      },
      async (tx, companyId, userId) => {
        await this.bloquearCierre(tx, companyId, fecha);
        const actual = await ultimaDeclaracion(tx, companyId, modelo, periodo);
        if (actual?.status === 'presentado')
          throw conflicto(
            'TAX_RETURN_ALREADY_FILED',
            `El ${modelo} de ${periodo} ya está presentado: abre una rectificativa`,
          );
        if (actual?.status === 'revisado')
          throw conflicto(
            'TAX_RETURN_ALREADY_CLOSED',
            `El ${modelo} de ${periodo} ya está cerrado`,
          );
        const filas = await declaraciones(tx, companyId, modelo);
        // Un 303 arrastra compensaciones: no se intercala uno olvidado.
        const posterior =
          modelo === '303' &&
          !actual &&
          filas.find((x) => x.startDate > p.hasta);
        if (posterior) throw this.posterior(posterior);
        const c = await calcularModelo(tx, companyId, modelo, p, d.devolucion);
        if (c.huella !== d.huella)
          throw conflicto(
            'TAX_DRAFT_STALE',
            'El borrador ha cambiado desde que lo revisaste: vuelve a consultarlo',
            { huellaActual: c.huella },
          );
        const orden = c.avisos.filter((a) => AVISOS_DE_ORDEN.includes(a));
        if (orden.length)
          throw conflicto(
            'TAX_PERIOD_NOT_CLOSED',
            'Cierra antes los periodos anteriores de este modelo',
            { avisos: orden },
          );
        const graves = c.avisos.filter((a) => AVISOS_BLOQUEANTES.includes(a));
        if (graves.length)
          throw noValido(
            'TAX_BOOK_INCONSISTENT',
            `El borrador tiene errores que impiden cerrarlo: ${graves.join(', ')}`,
            { avisos: graves },
          );

        const id = actual?.id ?? randomUUID();
        const previa = rectificada(filas, actual);
        if (previa)
          await this.exigirPosterioresAbiertos(tx, companyId, previa, c);
        let mismatchReason: string | null = null;
        let settlementEntryId: string | null = null;
        if (modelo === '303') {
          const b = c.datos as Borrador303;
          const cuadre = await conciliarCuotas(tx, companyId, p, b.contable);
          if (!cuadre.cuadra) {
            if (!d.motivoDescuadre)
              throw conflicto(
                'TAX_LEDGER_MISMATCH',
                'Los libros de IVA no cuadran con las cuentas 472 y 477: corrígelo o explica la diferencia',
                { filas: dto55(cuadre.filas) },
              );
            mismatchReason = d.motivoDescuadre;
          }
          const apuntes = asientoLiquidacionIva(
            b,
            previa && datosDe<Borrador303>(previa),
          );
          if (apuntes.length) {
            const concepto = `Liquidación de IVA ${periodo}${previa ? ' (rectificativa)' : ''}`;
            settlementEntryId = (
              await this.contabilidad.contabilizarEnTx(tx, {
                companyId,
                fecha,
                concepto,
                origen: 'liquidacion_iva',
                origenId: id,
                lineas: aLineas(apuntes, concepto),
              })
            ).id;
          }
        }
        const anterior = previa ? this.importe(previa) : 0n;
        const valores = {
          status: 'revisado',
          content: c.contenido,
          sha256: c.huella,
          dueCents: c.importe - anterior,
          mismatchReason,
          closedBy: userId,
          closedAt: new Date(),
          settlementEntryId,
        };
        const [nueva] = actual
          ? await tx
              .update(taxReturns)
              .set({ ...valores, version: actual.version + 1 })
              .where(
                and(
                  eq(taxReturns.companyId, companyId),
                  eq(taxReturns.id, actual.id),
                ),
              )
              .returning()
          : await tx
              .insert(taxReturns)
              .values({
                id,
                companyId,
                createdBy: userId,
                model: modelo,
                period: periodo,
                startDate: p.desde,
                endDate: p.hasta,
                ...valores,
              })
              .returning();
        return {
          respuesta: dtoDeclaracion(nueva),
          entidadId: id,
          anterior: actual && dtoDeclaracion(actual),
        };
      },
    );
  }

  /** Importe total declarado (no el de la diferencia) de una declaración. */
  private importe(d: Declaracion): bigint {
    if (d.model === '303') {
      const { resultado: r } = datosDe<Borrador303>(d);
      return r.ingresarCentimos - r.devolverCentimos;
    }
    return RETENCION.includes(d.model)
      ? datosDe<BorradorRetenciones>(d).ingresarCentimos
      : 0n;
  }

  /**
   * Una rectificativa que cambia lo que otros modelos ya usaron (el saldo a
   * compensar, la prorrata del año o el resumen anual) exige abrir antes la
   * rectificativa de esos modelos.
   */
  private async exigirPosterioresAbiertos(
    tx: Tx,
    companyId: string,
    previa: Declaracion,
    c: Awaited<ReturnType<typeof calcularModelo>>,
  ) {
    if (c.huella === previa.sha256) return;
    const anual = this.anualDe(previa.model);
    const resumen =
      anual &&
      (await modeloCerradoEn(tx, companyId, [anual], [previa.endDate]));
    if (resumen) throw this.posterior(resumen);
    if (previa.model !== '303') return;
    const r = await exigirRegimen(
      tx,
      companyId,
      Number(previa.startDate.slice(0, 4)),
    );
    const arrastra =
      datosDe<Borrador303>(previa).compensacion.siguienteCentimos !==
        (c.datos as Borrador303).compensacion.siguienteCentimos ||
      r.prorataBps < 10_000 ||
      r.finalProrataBps !== null;
    const siguiente =
      arrastra &&
      vigentes(await declaraciones(tx, companyId, '303')).find(
        (x) => x.status !== 'borrador' && x.startDate > previa.endDate,
      );
    if (siguiente) throw this.posterior(siguiente);
  }

  private anualDe(modelo: string) {
    return Object.entries(PERIODICO_DE_ANUAL).find(
      ([, m]) => m === modelo,
    )?.[0];
  }

  private posterior(d: Declaracion) {
    return conflicto(
      'TAX_LATER_PERIOD_CLOSED',
      `El ${d.model} de ${d.period} ya está cerrado y depende de este: reábrelo antes`,
    );
  }

  private async exigirDeclaracion(
    tx: Tx,
    companyId: string,
    modelo: string,
    periodo: string,
    version: number,
  ) {
    const d = await ultimaDeclaracion(tx, companyId, modelo, periodo);
    if (!d) throw sinCerrar(modelo, periodo);
    if (d.version !== version) throw conflictoVersion(d.version);
    return d;
  }

  presentar(
    modelo: ModeloFiscal,
    periodo: string,
    d: PresentarModeloInput,
    ifMatch?: string,
    clave?: string,
  ) {
    const version = exigirIfMatchPositivo(ifMatch, 'la declaración');
    const p = periodoFiscal(periodo);
    if (d.fecha <= p.hasta || d.fecha > todayIso())
      throw noValido(
        'TAX_FILING_DATE_INVALID',
        'La presentación es posterior al periodo y no puede ser futura',
      );
    return this.escribir(
      {
        entidad: 'tax_return',
        ruta: `/fiscal/modelos/${modelo}/${periodo}/presentado`,
        metodo: 'POST',
        cuerpo: d,
        clave,
        version,
      },
      async (tx, companyId, userId) => {
        await this.bloquearIva(tx, companyId);
        const actual = await this.exigirDeclaracion(
          tx,
          companyId,
          modelo,
          periodo,
          version,
        );
        if (actual.status === 'presentado')
          throw conflicto(
            'TAX_RETURN_ALREADY_FILED',
            `El ${modelo} de ${periodo} ya está presentado`,
          );
        if (actual.status !== 'revisado') throw sinCerrar(modelo, periodo);
        if (actual.closedBy === userId)
          throw new ForbiddenException({
            code: 'SOD_CONFLICT',
            message: 'Quien cierra el modelo no puede presentarlo',
          });
        // Cerrar un 347 o un 349 no bloquea facturas: solo lo hace el 303.
        if (modelo === '347' || modelo === '349') {
          const c = await calcularModelo(tx, companyId, modelo, p, false);
          // Solo lo declarado: cambiar un plazo del régimen no obliga a reabrir.
          const declarado = (x: string) =>
            JSON.stringify((JSON.parse(x) as { datos: unknown }).datos);
          if (declarado(c.contenido) !== declarado(actual.content!))
            throw conflicto(
              'TAX_DRAFT_STALE',
              'Las facturas o los terceros han cambiado desde el cierre: reabre el modelo y ciérralo de nuevo',
              { huellaActual: c.huella },
            );
        }
        const [nueva] = await tx
          .update(taxReturns)
          .set({
            status: 'presentado',
            filedBy: userId,
            filedDate: d.fecha,
            receipt: d.justificante,
            version: actual.version + 1,
          })
          .where(
            and(
              eq(taxReturns.companyId, companyId),
              eq(taxReturns.id, actual.id),
            ),
          )
          .returning();
        return {
          respuesta: dtoDeclaracion(nueva),
          entidadId: nueva.id,
          anterior: dtoDeclaracion(actual),
        };
      },
    );
  }

  /**
   * Reabre el periodo: un modelo solo revisado vuelve a borrador y revierte su
   * asiento; uno presentado no se toca y nace una rectificativa.
   */
  reabrir(
    modelo: ModeloFiscal,
    periodo: string,
    d: Motivo62Input,
    ifMatch?: string,
    clave?: string,
  ) {
    const version = exigirIfMatchPositivo(ifMatch, 'la declaración');
    const p = periodoFiscal(periodo);
    return this.escribir(
      {
        entidad: 'tax_return',
        ruta: `/fiscal/modelos/${modelo}/${periodo}/reabrir`,
        metodo: 'POST',
        cuerpo: d,
        clave,
        version,
      },
      async (tx, companyId, userId) => {
        const [asiento] = await tx
          .select({ fecha: journalEntries.entryDate })
          .from(taxReturns)
          .innerJoin(
            journalEntries,
            and(
              eq(journalEntries.companyId, taxReturns.companyId),
              eq(journalEntries.id, taxReturns.settlementEntryId),
            ),
          )
          .where(
            and(
              eq(taxReturns.companyId, companyId),
              eq(taxReturns.model, modelo),
              eq(taxReturns.period, periodo),
              eq(taxReturns.status, 'revisado'),
            ),
          );
        await this.bloquearCierre(tx, companyId, asiento?.fecha ?? p.hasta);
        const actual = await this.exigirDeclaracion(
          tx,
          companyId,
          modelo,
          periodo,
          version,
        );
        if (actual.status === 'borrador') throw sinCerrar(modelo, periodo);
        if (actual.status === 'presentado') {
          const [nueva] = await tx
            .insert(taxReturns)
            .values({
              companyId,
              createdBy: userId,
              model: modelo,
              period: periodo,
              startDate: actual.startDate,
              endDate: actual.endDate,
              sequence: actual.sequence + 1,
              rectifiesId: actual.id,
              status: 'borrador',
              reopenReason: d.motivo,
            })
            .returning();
          return { respuesta: dtoDeclaracion(nueva), entidadId: nueva.id };
        }
        // Lo que se calculó a partir de este modelo se reabre primero.
        const anual = this.anualDe(modelo);
        const dependiente =
          (modelo === '303'
            ? vigentes(await declaraciones(tx, companyId, '303')).find(
                (x) => x.status !== 'borrador' && x.startDate > p.hasta,
              )
            : undefined) ??
          (anual
            ? await modeloCerradoEn(tx, companyId, [anual], [p.hasta])
            : undefined);
        if (dependiente) throw this.posterior(dependiente);
        if (actual.settlementEntryId)
          await this.contabilidad.anularEnTx(
            tx,
            companyId,
            actual.settlementEntryId,
            d.motivo,
            undefined,
          );
        const [nueva] = await tx
          .update(taxReturns)
          .set({
            status: 'borrador',
            reopenReason: d.motivo,
            content: null,
            sha256: null,
            dueCents: null,
            mismatchReason: null,
            closedBy: null,
            closedAt: null,
            settlementEntryId: null,
            version: actual.version + 1,
          })
          .where(
            and(
              eq(taxReturns.companyId, companyId),
              eq(taxReturns.id, actual.id),
            ),
          )
          .returning();
        return {
          respuesta: dtoDeclaracion(nueva),
          entidadId: nueva.id,
          anterior: dtoDeclaracion(actual),
        };
      },
    );
  }

  /** Ingreso en Hacienda o cobro de la devolución de un modelo presentado. */
  pagar(
    modelo: ModeloFiscal,
    periodo: string,
    d: PagoModeloInput,
    ifMatch?: string,
    clave?: string,
  ) {
    const version = exigirIfMatchPositivo(ifMatch, 'la declaración');
    if (d.fecha <= periodoFiscal(periodo).hasta || d.fecha > todayIso())
      throw noValido(
        'TAX_ENTRY_DATE_INVALID',
        'El pago es posterior al periodo y no puede ser futuro',
      );
    return this.escribir(
      {
        entidad: 'tax_return',
        ruta: `/fiscal/modelos/${modelo}/${periodo}/pago`,
        metodo: 'POST',
        cuerpo: d,
        clave,
        version,
      },
      async (tx, companyId) => {
        await this.bloquearCierre(tx, companyId, d.fecha);
        // Cada declaración paga lo suyo: la original sigue pendiente aunque ya
        // haya una rectificativa abierta, que solo liquida su diferencia.
        const filas = await declaraciones(tx, companyId, modelo);
        const presentadas = filas.filter(
          (x) => x.period === periodo && x.status === 'presentado',
        );
        if (!presentadas.length) throw sinCerrar(modelo, periodo);
        const actual = presentadas.find(
          (x) => !x.paymentEntryId && x.dueCents !== 0n,
        );
        if (!actual) {
          if (presentadas.some((x) => x.paymentEntryId))
            throw conflicto(
              'TAX_RETURN_ALREADY_PAID',
              'La declaración ya tiene su pago contabilizado',
            );
          throw noValido(
            'TAX_NOTHING_DUE',
            'La declaración no tiene importe que pagar ni cobrar',
          );
        }
        if (actual.version !== version) throw conflictoVersion(actual.version);
        const previa = rectificada(filas, actual);
        const apuntes =
          modelo === '303'
            ? asientoPagoIva(
                datosDe<Borrador303>(actual),
                d.cuenta,
                previa && datosDe<Borrador303>(previa),
              )
            : RETENCION.includes(modelo)
              ? asientoPagoRetenciones(
                  datosDe<BorradorRetenciones>(actual),
                  d.cuenta,
                  previa && datosDe<BorradorRetenciones>(previa),
                )
              : [];
        const concepto = `${actual.dueCents! < 0n ? 'Devolución' : 'Pago'} del modelo ${modelo} ${periodo}`;
        const asiento = await this.contabilidad.contabilizarEnTx(tx, {
          companyId,
          fecha: d.fecha,
          concepto,
          origen: 'pago_impuesto',
          origenId: actual.id,
          lineas: aLineas(apuntes, concepto),
        });
        const [nueva] = await tx
          .update(taxReturns)
          .set({ paymentEntryId: asiento.id, version: actual.version + 1 })
          .where(
            and(
              eq(taxReturns.companyId, companyId),
              eq(taxReturns.id, actual.id),
            ),
          )
          .returning();
        return {
          respuesta: dtoDeclaracion(nueva),
          entidadId: nueva.id,
          anterior: dtoDeclaracion(actual),
        };
      },
    );
  }

  /* ─────────────────── SII, conciliación y calendario ─────────────────── */

  sii(periodo: string) {
    const p = periodoFiscal(periodo);
    return this.leer(async (tx, companyId) => {
      const r = await exigirRegimen(tx, companyId, p.ejercicio);
      const libro = r.sii ? await leerLibro(tx, companyId, p) : [];
      const { cuadre, facturas } = await this.estadoSii(
        tx,
        companyId,
        r,
        libro,
      );
      const resumen: Record<string, number> = {};
      for (const f of facturas)
        resumen[f.estado] = (resumen[f.estado] ?? 0) + 1;
      return {
        periodo,
        aplica: r.sii,
        resumen,
        fueraDePlazo: facturas.filter((f) => f.incidencia).length,
        cuadre,
        facturas,
      };
    });
  }

  private async estadoSii(
    tx: Tx,
    companyId: string,
    r: Regimen,
    libro: readonly AsientoLibroIva[],
  ) {
    const registros = await registrosSii(
      tx,
      companyId,
      libro.map((f) => f.facturaId),
    );
    const hoy = todayIso();
    const par = () => ({
      libro: { baseCentimos: 0n, cuotaCentimos: 0n },
      sii: { baseCentimos: 0n, cuotaCentimos: 0n },
    });
    const cuadre = { emitidas: par(), recibidas: par(), cuadra: true };
    const facturas = libro.map((f) => {
      const s = registros.get(f.facturaId);
      const limite = plazoSii({
        fecha:
          f.clase === 'compra'
            ? (f.fechaRegistro ?? f.fechaExpedicion)
            : f.fechaExpedicion,
        fechaIva: f.fechaIva,
        diasHabiles: r.siiBusinessDays,
        diaTope: r.siiCapDay,
        festivos: r.holidays,
      });
      const c = f.clase === 'venta' ? cuadre.emitidas : cuadre.recibidas;
      c.libro.baseCentimos += f.baseCentimos;
      c.libro.cuotaCentimos += f.cuotaCentimos;
      // Solo lo aceptado está realmente informado.
      const aceptado =
        s && ['aceptado', 'aceptado_con_errores'].includes(s.estado) ? s : null;
      if (aceptado) {
        c.sii.baseCentimos += BigInt(aceptado.base);
        c.sii.cuotaCentimos += BigInt(aceptado.cuota);
      }
      // Factura a factura: dos faltas no se compensan entre sí.
      if (
        aceptado?.base !== f.baseCentimos.toString() ||
        aceptado.cuota !== f.cuotaCentimos.toString()
      )
        cuadre.cuadra = false;
      return {
        facturaId: f.facturaId,
        numero: f.numero,
        libro: f.clase === 'venta' ? 'emitidas' : 'recibidas',
        fechaIva: f.fechaIva,
        limite,
        estado: s?.estado ?? 'sin_registrar',
        intentos: s?.intentos ?? 0,
        remitidoEl: s?.remitido ?? null,
        csv: s?.csv ?? null,
        respuesta: s?.respuesta ?? null,
        /** Remitida tarde, o pendiente con el plazo ya vencido. */
        incidencia:
          (s?.remitido ?? hoy) > limite ? 'SII_DEADLINE_EXCEEDED' : null,
      };
    });
    return { cuadre, facturas };
  }

  conciliacion(periodo: string) {
    const p = periodoFiscal(periodo);
    return this.leer(async (tx, companyId) => ({
      periodo,
      desde: p.desde,
      hasta: p.hasta,
      ...(await conciliarPeriodo(tx, companyId, p)),
    }));
  }

  calendario(ejercicio: number) {
    return this.leer(async (tx, companyId) => ({
      ejercicio,
      vencimientos: await this.vencimientos(
        tx,
        companyId,
        await exigirRegimen(tx, companyId, ejercicio),
      ),
    }));
  }

  /** Vencimientos, descuadres e incidencias del SII de un ejercicio. */
  alertas(q: AlertasFiscalesQuery) {
    return this.leer(async (tx, companyId) => {
      const { ejercicio, diasAviso } = q;
      const r = await buscarRegimen(tx, companyId, ejercicio);
      if (!r)
        return {
          ejercicio,
          alertas: alertasFiscales({
            conRegimen: false,
            diasAviso,
            vencimientos: [],
            descuadres: [],
            siiFueraDePlazo: [],
            siiRechazadas: [],
          }),
        };
      const libro = await leerLibro(
        tx,
        companyId,
        periodoFiscal(String(ejercicio)),
      );
      const { facturas } = await this.estadoSii(
        tx,
        companyId,
        r,
        r.sii ? libro : [],
      );
      const explicados = new Set(
        vigentes(await declaraciones(tx, companyId, '303'))
          .filter((d) => d.mismatchReason)
          .map((d) => d.period),
      );
      const descuadres: string[] = [];
      for (const codigo of periodosDelEjercicio(
        ejercicio,
        periodicidadIva(periodicidades(r)),
      )) {
        const p = periodoFiscal(codigo);
        if (p.hasta >= todayIso() || explicados.has(codigo)) continue;
        const { contable } = borrador303({
          libro: libro.filter(
            (f) => f.fechaIva >= p.desde && f.fechaIva <= p.hasta,
          ),
          prorrataBps: 10_000n,
          pendienteCentimos: 0n,
          solicitaDevolucion: false,
        });
        if (!(await conciliarCuotas(tx, companyId, p, contable)).cuadra)
          descuadres.push(codigo);
      }
      return {
        ejercicio,
        alertas: alertasFiscales({
          conRegimen: true,
          diasAviso,
          vencimientos: await this.vencimientos(tx, companyId, r),
          descuadres,
          siiFueraDePlazo: facturas
            .filter((f) => f.incidencia && !f.remitidoEl)
            .map((f) => f.numero),
          siiRechazadas: facturas
            .filter((f) => ['rechazado', 'error_envio'].includes(f.estado))
            .map((f) => f.numero),
        }),
      };
    });
  }

  private async vencimientos(tx: Tx, companyId: string, r: Regimen) {
    const ejercicio = r.year;
    const plazos = new Map(
      r.calendar.map((c) => [`${c.modelo}|${c.periodo}`, c.limite]),
    );
    // El 303 es obligatorio aunque nadie haya cargado su plazo.
    for (const c of periodosDelEjercicio(
      ejercicio,
      periodicidadIva(periodicidades(r)),
    ))
      if (!plazos.has(`303|${c}`)) plazos.set(`303|${c}`, '');
    const ultimas = new Map(
      (
        await tx
          .select()
          .from(taxReturns)
          .where(
            and(
              eq(taxReturns.companyId, companyId),
              sql`${taxReturns.startDate} between ${`${ejercicio}-01-01`} and ${`${ejercicio}-12-31`}`,
            ),
          )
          .orderBy(asc(taxReturns.sequence))
      ).map((d) => [`${d.model}|${d.period}`, d]),
    );
    // Lo ya preparado avisa aunque no tenga plazo cargado.
    for (const k of ultimas.keys()) if (!plazos.has(k)) plazos.set(k, '');
    const hoy = todayIso();
    return [...plazos]
      .map(([k, v]) => {
        const [modelo, periodo] = k.split('|');
        const ultima = ultimas.get(k);
        const estado = ultima?.status ?? 'sin_preparar';
        // La original ya se presentó: abrir una rectificativa no la vence.
        const rectificativa = Boolean(ultima?.rectifiesId);
        const limite = v || null;
        return {
          modelo,
          periodo,
          limite,
          estado,
          rectificativa,
          diasRestantes: limite ? daysBetween(hoy, limite) : null,
          vencido:
            limite !== null &&
            estado !== 'presentado' &&
            !rectificativa &&
            hoy > limite,
        };
      })
      .sort((a, b) =>
        `${a.limite ?? '9'}|${a.modelo}|${a.periodo}` <
        `${b.limite ?? '9'}|${b.modelo}|${b.periodo}`
          ? -1
          : 1,
      );
  }
}
