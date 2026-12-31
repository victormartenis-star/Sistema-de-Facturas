import { createHash } from 'node:crypto';
import {
  ConflictException,
  Injectable,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { and, asc, desc, eq, inArray, ne, type SQL } from 'drizzle-orm';
import {
  bankAccounts,
  checkbooks,
  checks,
  contacts,
  invoices,
  paymentMilestones,
  paymentSettlements,
  type Check,
  type Checkbook,
  type DbOrTx,
  type Tx,
} from '@erp/db';
import {
  CUENTA_TALONES_TRANSITO,
  CUENTAS_INTERFAZ,
  ESTADOS_TALON_IMPRIMIBLES,
  ErrorTalon,
  centsToNumeric,
  diferenciasAuditoria,
  efectosTransicionTalon,
  fromCents,
  importeTalon,
  numeroTalon,
  planTalonVencimientos,
  siguienteTalon,
  soporteImpresionTalones,
  talonAccionSchema,
  talonCreateSchema,
  talonarioCreateSchema,
  hoyMadrid,
  toCents,
  validarFechaTalon,
  validarTalonario,
  type EstadoTalon,
  type EstadoTalonario,
  type SoporteTalonesDto,
  type SoporteTalonesQuery,
  type TalonAccionInput,
  type TalonCreateInput,
  type TalonDto,
  type TalonSoporteEntrada,
  type TalonVencimientoDto,
  type TalonarioCreateInput,
  type TalonarioDto,
  type TalonesQuery,
  SOPORTE_TALON_LABELS,
  marcarImpresionTalonesSchema,
  type MarcaImpresionTalonesDto,
  type MarcarImpresionTalonesInput,
  type SoporteTalon,
} from '@erp/shared';
import { AuditService } from '../audit/audit.service';
import { cambiarEstado } from '../common/cambiar-estado';
import {
  getRequestContext,
  usuarioPersistible,
} from '../common/request-context';
import { verificarVersion } from '../common/version';
import { ContabilidadService } from '../contabilidad/contabilidad.service';
import { DbService } from '../db/db.service';
import {
  anularLiquidacion,
  registrarLiquidacion,
  type Contexto,
} from '../treasury/liquidaciones';

/** Rechazo de una regla pura de talones → RFC 7807. */
function regla<T>(fn: () => T): T {
  try {
    return fn();
  } catch (e) {
    if (e instanceof ErrorTalon) {
      const cuerpo = { code: e.codigo, message: e.message };
      if (
        e.codigo === 'CHECK_INVALID_TRANSITION' ||
        e.codigo === 'CHECK_BOOK_EXHAUSTED' ||
        e.codigo === 'CHECK_BOOK_INACTIVE'
      ) {
        throw new ConflictException(cuerpo);
      }
      throw new UnprocessableEntityException(cuerpo);
    }
    throw e;
  }
}

const DESTINO: Record<TalonAccionInput['accion'], EstadoTalon> = {
  entregar: 'entregado',
  cobrar: 'cobrado',
  anular: 'anulado',
  detener: 'detenido',
  devolver: 'devuelto',
};

/**
 * Talones y cheques bancarios (SAP Check Management / Oracle Payments):
 * talonarios por cuenta, emisión de talones a proveedores y subcontratas y
 * registro de cheques recibidos de clientes, contra vencimientos de
 * tesorería. Contabilidad sin duplicidades:
 *  - al emitir o recibir: la liquidación del vencimiento con contrapartida
 *    5729 (talones en tránsito), contabilizada al momento (período cerrado →
 *    FISCAL_PERIOD_CLOSED);
 *  - al compensarse: 5729 ↔ 5720;
 *  - al anular, detener o devolver: se anula la liquidación (la deuda vuelve
 *    a quedar viva) y, si estaba compensado, también la compensación, todo a
 *    la fecha de la operación.
 * Solo admin, gerente y administración.
 */
@Injectable()
export class TalonesService {
  constructor(
    private readonly dbs: DbService,
    private readonly audit: AuditService,
    private readonly contabilidad: ContabilidadService,
  ) {}

  private contexto(tx: Tx): Contexto {
    return {
      tx,
      audit: this.audit,
      companyId: this.dbs.getCompanyId(),
      userId: getRequestContext()?.userId ?? null,
    };
  }

  private async cuenta(ex: DbOrTx, id: string) {
    const [c] = await ex
      .select()
      .from(bankAccounts)
      .where(
        and(
          eq(bankAccounts.id, id),
          eq(bankAccounts.companyId, this.dbs.getCompanyId()),
          eq(bankAccounts.isActive, true),
        ),
      );
    if (!c) {
      throw new UnprocessableEntityException({
        code: 'ACCOUNT_NOT_FOUND',
        message: 'La cuenta bancaria no existe o está inactiva',
      });
    }
    return c;
  }

  /* ─────────────────────────── talonarios ─────────────────────────── */

  private talonarioDto(t: Checkbook, cuenta: string): TalonarioDto {
    return {
      id: t.id,
      bankAccountId: t.bankAccountId,
      bankAccountName: cuenta,
      prefijo: t.prefix,
      primero: t.firstNumber,
      ultimo: t.lastNumber,
      siguiente: t.nextNumber,
      disponibles: t.status === 'activo' ? t.lastNumber - t.nextNumber + 1 : 0,
      estado: t.status as EstadoTalonario,
      version: t.version,
    };
  }

  async talonarios(): Promise<TalonarioDto[]> {
    const filas = await this.dbs.db
      .select({ t: checkbooks, cuenta: bankAccounts.name })
      .from(checkbooks)
      .innerJoin(bankAccounts, eq(bankAccounts.id, checkbooks.bankAccountId))
      .where(eq(checkbooks.companyId, this.dbs.getCompanyId()))
      .orderBy(asc(bankAccounts.name), asc(checkbooks.firstNumber));
    return filas.map(({ t, cuenta }) => this.talonarioDto(t, cuenta));
  }

  async crearTalonario(input: TalonarioCreateInput): Promise<TalonarioDto> {
    const d = talonarioCreateSchema.parse(input);
    const companyId = this.dbs.getCompanyId();
    const t = await this.dbs.db.transaction(async (tx) => {
      const cuenta = await this.cuenta(tx, d.bankAccountId);
      // Rangos de la cuenta bajo bloqueo de la propia cuenta (sin altas cruzadas).
      await tx
        .select({ id: bankAccounts.id })
        .from(bankAccounts)
        .where(eq(bankAccounts.id, cuenta.id))
        .for('update');
      const existentes = await tx
        .select({
          primero: checkbooks.firstNumber,
          ultimo: checkbooks.lastNumber,
        })
        .from(checkbooks)
        .where(
          and(
            eq(checkbooks.bankAccountId, cuenta.id),
            ne(checkbooks.status, 'anulado'),
          ),
        );
      regla(() =>
        validarTalonario({ primero: d.primero, ultimo: d.ultimo }, existentes),
      );
      const [fila] = await tx
        .insert(checkbooks)
        .values({
          companyId,
          bankAccountId: cuenta.id,
          prefix: d.prefijo.toUpperCase(),
          firstNumber: d.primero,
          lastNumber: d.ultimo,
          nextNumber: d.primero,
          createdBy: usuarioPersistible(),
        })
        .returning();
      await this.audit.registrar(tx, {
        entityType: 'checkbook',
        entityId: fila.id,
        action: 'create',
        newData: fila,
      });
      return { fila, cuenta: cuenta.name };
    });
    return this.talonarioDto(t.fila, t.cuenta);
  }

  async anularTalonario(
    id: string,
    version: number | undefined,
  ): Promise<TalonarioDto> {
    const r = await this.dbs.db.transaction(async (tx) => {
      const [t] = await tx
        .select()
        .from(checkbooks)
        .where(
          and(
            eq(checkbooks.id, id),
            eq(checkbooks.companyId, this.dbs.getCompanyId()),
          ),
        )
        .for('update');
      if (!t)
        throw new NotFoundException({
          code: 'CHECK_BOOK_NOT_FOUND',
          message: 'Talonario no encontrado',
        });
      verificarVersion(t.version, version);
      const nuevo = await cambiarEstado(
        tx,
        checkbooks,
        'checkbook',
        id,
        t.status as EstadoTalonario,
        'anulado',
        {},
        t.version,
      );
      await this.audit.registrar(tx, {
        entityType: 'checkbook',
        entityId: id,
        action: 'update',
        oldData: { status: t.status },
        newData: { status: 'anulado' },
      });
      const cuenta = await this.cuenta(tx, t.bankAccountId);
      return { fila: nuevo, cuenta: cuenta.name };
    });
    return this.talonarioDto(r.fila, r.cuenta);
  }

  /* ───────────────────────────── talones ───────────────────────────── */

  /** Vencimientos que liquida el talón (sus liquidaciones, vigentes o anuladas). */
  private async vencimientosDe(
    ex: DbOrTx,
    checkId: string,
  ): Promise<TalonVencimientoDto[]> {
    const filas = await ex
      .select({
        liq: paymentSettlements.id,
        estado: paymentSettlements.status,
        importe: paymentSettlements.amount,
        vencimientoId: paymentMilestones.id,
        vencimiento: paymentMilestones.dueDate,
        factura: invoices.invoiceNumber,
      })
      .from(paymentSettlements)
      .innerJoin(
        paymentMilestones,
        eq(paymentMilestones.id, paymentSettlements.milestoneId),
      )
      .innerJoin(invoices, eq(invoices.id, paymentMilestones.invoiceId))
      .where(eq(paymentSettlements.checkId, checkId))
      .orderBy(
        asc(paymentMilestones.dueDate),
        asc(invoices.invoiceNumber),
        asc(paymentSettlements.createdAt),
      );
    return filas.map((f) => ({
      vencimientoId: f.vencimientoId,
      invoiceNumber: f.factura,
      vencimiento: f.vencimiento,
      importe: fromCents(toCents(f.importe)),
      liquidacionId: f.liq,
      estadoLiquidacion: f.estado as TalonVencimientoDto['estadoLiquidacion'],
    }));
  }

  private async talonDto(ex: DbOrTx, c: Check): Promise<TalonDto> {
    const [extra] = await ex
      .select({ nombre: contacts.legalName, factura: invoices.invoiceNumber })
      .from(paymentMilestones)
      .innerJoin(invoices, eq(invoices.id, paymentMilestones.invoiceId))
      .innerJoin(contacts, eq(contacts.id, invoices.contactId))
      .where(eq(paymentMilestones.id, c.milestoneId));
    const [liq] = await ex
      .select({ id: paymentSettlements.id })
      .from(paymentSettlements)
      .where(eq(paymentSettlements.checkId, c.id))
      .orderBy(desc(paymentSettlements.createdAt))
      .limit(1);
    const vencimientos = await this.vencimientosDe(ex, c.id);
    return {
      id: c.id,
      direccion: c.direction as TalonDto['direccion'],
      numero: c.number,
      talonarioId: c.checkbookId,
      bankAccountId: c.bankAccountId,
      contactId: c.contactId,
      contactName: extra?.nombre ?? '',
      vencimientoId: c.milestoneId,
      invoiceNumber: extra?.factura ?? '',
      importe: fromCents(toCents(c.amount)),
      fechaEmision: c.issueDate,
      fechaVencimiento: c.dueDate,
      fechaEntrega: c.deliveredOn,
      fechaCobro: c.clearedOn,
      fechaBaja: c.voidedOn,
      estado: c.status as EstadoTalon,
      motivo: c.reason,
      concepto: c.memo,
      liquidacionId: liq?.id ?? null,
      asientoCompensacionId: c.clearingEntryId,
      vencimientos,
      version: c.version,
      impresoEl: c.printedAt?.toISOString() ?? null,
      impresiones: c.printCount,
      soporteImpresion: (c.printSupport as SoporteTalon | null) ?? null,
      referenciaSoporte: c.printReference,
    };
  }

  async talones(q: TalonesQuery): Promise<TalonDto[]> {
    const f: SQL[] = [eq(checks.companyId, this.dbs.getCompanyId())];
    if (q.direccion) f.push(eq(checks.direction, q.direccion));
    if (q.estado) f.push(eq(checks.status, q.estado));
    if (q.bankAccountId) f.push(eq(checks.bankAccountId, q.bankAccountId));
    if (q.contactId) f.push(eq(checks.contactId, q.contactId));
    const filas = await this.dbs.db
      .select()
      .from(checks)
      .where(and(...f))
      .orderBy(desc(checks.issueDate), desc(checks.createdAt))
      .limit(300);
    const out: TalonDto[] = [];
    for (const c of filas) out.push(await this.talonDto(this.dbs.db, c));
    return out;
  }

  async talon(id: string): Promise<TalonDto> {
    const [c] = await this.dbs.db
      .select()
      .from(checks)
      .where(
        and(eq(checks.id, id), eq(checks.companyId, this.dbs.getCompanyId())),
      );
    if (!c)
      throw new NotFoundException({
        code: 'CHECK_NOT_FOUND',
        message: 'Talón no encontrado',
      });
    return this.talonDto(this.dbs.db, c);
  }

  /**
   * Emite un talón (pago a proveedor o subcontrata, del talonario) o registra
   * un cheque recibido de un cliente, contra un vencimiento del mismo
   * tercero: liquida el vencimiento y lo contabiliza contra 5729.
   */
  async emitir(input: TalonCreateInput): Promise<TalonDto> {
    const d = talonCreateSchema.parse(input);
    const companyId = this.dbs.getCompanyId();
    regla(() =>
      validarFechaTalon({
        hoy: hoyMadrid(),
        emision: d.fechaEmision,
        fecha: d.fechaEmision,
        operacion: 'emitir',
      }),
    );
    const importe = regla(() => importeTalon(d.importe));
    // Uno o varios vencimientos (Fase 14): el reparto cuadra con el importe.
    const pedidos = d.vencimientos ?? [
      { vencimientoId: d.vencimientoId!, importe: d.importe },
    ];
    const id = await this.dbs.db.transaction(async (tx) => {
      const ids = [...new Set(pedidos.map((p) => p.vencimientoId))].sort();
      const vs = await tx
        .select({ m: paymentMilestones, contactId: invoices.contactId })
        .from(paymentMilestones)
        .innerJoin(invoices, eq(invoices.id, paymentMilestones.invoiceId))
        .where(
          and(
            inArray(paymentMilestones.id, ids),
            eq(paymentMilestones.companyId, companyId),
          ),
        )
        .orderBy(asc(paymentMilestones.id));
      if (vs.length !== ids.length)
        throw new NotFoundException({
          code: 'DUE_NOT_FOUND',
          message: 'Vencimiento no encontrado',
        });
      const esperado = d.direccion === 'emitido' ? 'pago' : 'cobro';
      if (vs.some((v) => v.m.direction !== esperado)) {
        throw new UnprocessableEntityException({
          code: 'CHECK_DIRECTION_MISMATCH',
          message:
            d.direccion === 'emitido'
              ? 'Un talón emitido paga un vencimiento de pago'
              : 'Un cheque recibido cobra un vencimiento de cobro',
        });
      }
      if (vs.some((v) => v.contactId !== vs[0].contactId)) {
        throw new UnprocessableEntityException({
          code: 'CHECK_DUE_MIXED_CONTACT',
          message: 'Un talón solo liquida vencimientos de un mismo tercero',
        });
      }
      // Vencimiento principal del talón: el de fecha más temprana.
      const v = [...vs].sort((a, b) =>
        a.m.dueDate === b.m.dueDate
          ? a.m.id < b.m.id
            ? -1
            : 1
          : a.m.dueDate < b.m.dueDate
            ? -1
            : 1,
      )[0];
      let numero: string;
      let bankAccountId: string;
      let checkbookId: string | null = null;
      let secuencia: number | null = null;
      if (d.direccion === 'emitido') {
        const [t] = await tx
          .select()
          .from(checkbooks)
          .where(
            and(
              eq(checkbooks.id, d.talonarioId!),
              eq(checkbooks.companyId, companyId),
            ),
          )
          .for('update');
        if (!t)
          throw new NotFoundException({
            code: 'CHECK_BOOK_NOT_FOUND',
            message: 'Talonario no encontrado',
          });
        const s = regla(() =>
          siguienteTalon({
            estado: t.status as EstadoTalonario,
            siguiente: t.nextNumber,
            ultimo: t.lastNumber,
          }),
        );
        secuencia = s.secuencia;
        numero = numeroTalon(t.prefix, s.secuencia);
        bankAccountId = t.bankAccountId;
        checkbookId = t.id;
        if (s.agotadoTras) {
          await cambiarEstado(
            tx,
            checkbooks,
            'checkbook',
            t.id,
            'activo',
            'agotado',
            { nextNumber: t.nextNumber + 1 },
            t.version,
          );
        } else {
          await tx
            .update(checkbooks)
            .set({
              nextNumber: t.nextNumber + 1,
              version: t.version + 1,
              updatedAt: new Date(),
            })
            .where(eq(checkbooks.id, t.id));
        }
      } else {
        bankAccountId = (await this.cuenta(tx, d.bankAccountId!)).id;
        numero = d.numero!;
      }
      let talon: Check;
      try {
        [talon] = await tx
          .insert(checks)
          .values({
            companyId,
            direction: d.direccion,
            checkbookId,
            sequence: secuencia,
            number: numero,
            bankAccountId,
            contactId: v.contactId,
            milestoneId: v.m.id,
            amount: centsToNumeric(importe),
            issueDate: d.fechaEmision,
            dueDate: d.fechaVencimiento ?? null,
            memo: d.concepto ?? null,
            createdBy: usuarioPersistible(),
          })
          .returning();
      } catch (e) {
        if ((e as { code?: string }).code === '23505') {
          throw new ConflictException({
            code: 'CHECK_NUMBER_DUPLICATE',
            message: `El talón ${numero} ya está registrado en esta cuenta`,
          });
        }
        throw e;
      }
      // Reparto entre varios vencimientos: cuadre exacto y sin superar el
      // pendiente de ninguno. Se valida tras el talonario y el número (mismo
      // orden de errores que el talón de un vencimiento); un rechazo deshace
      // la transacción entera. Con un solo vencimiento, como siempre:
      // registrarLiquidacion valida el pendiente con sus propios códigos.
      const plan = d.vencimientos
        ? regla(() =>
            planTalonVencimientos({
              importe: d.importe,
              vencimientos: pedidos.map((p) => {
                const x = vs.find((y) => y.m.id === p.vencimientoId)!;
                return {
                  id: p.vencimientoId,
                  pendiente: centsToNumeric(
                    toCents(x.m.amount) - toCents(x.m.settledAmount),
                  ),
                  importe: p.importe,
                };
              }),
            }),
          )
        : { lineas: [{ id: v.m.id, importe: d.importe }] };
      // Una liquidación por vencimiento (en orden de id: bloqueos estables),
      // todas contra 5729 y contabilizadas al momento (período cerrado →
      // FISCAL_PERIOD_CLOSED y no queda nada a medias).
      const liquidaciones: { vencimientoId: string; liquidacionId: string }[] =
        [];
      for (const l of [...plan.lineas].sort((a, b) => (a.id < b.id ? -1 : 1))) {
        const liq = await registrarLiquidacion(this.contexto(tx), l.id, {
          cantidad: l.importe,
          fecha: d.fechaEmision,
          bankAccountId,
          paymentInstrument: 'talon',
          referencia: `Talón ${numero}`,
          talonId: talon.id,
        });
        await this.contabilidad.contabilizarLiquidacionEnTx(
          tx,
          companyId,
          liq.id,
        );
        liquidaciones.push({ vencimientoId: l.id, liquidacionId: liq.id });
      }
      await this.audit.registrar(tx, {
        entityType: 'check',
        entityId: talon.id,
        action: 'create',
        newData: {
          ...talon,
          liquidacionId: liquidaciones[0].liquidacionId,
          vencimientos: plan.lineas,
          liquidaciones,
        },
      });
      return talon.id;
    });
    return this.talon(id);
  }

  /**
   * Entregar, cobrar (compensar), anular, detener o devolver un talón. No se
   * anula dos veces ni se compensa lo anulado (máquina de estados); cada
   * efecto contable va a la fecha de la operación.
   */
  async accion(
    id: string,
    input: TalonAccionInput,
    version: number | undefined,
  ): Promise<TalonDto> {
    const d = talonAccionSchema.parse(input);
    await this.dbs.db.transaction((tx) => this.accionEnTx(tx, id, d, version));
    return this.talon(id);
  }

  /**
   * La acción dentro de la transacción del llamador (la conciliación
   * bancaria compensa el talón con el movimiento del extracto).
   */
  async accionEnTx(
    tx: Tx,
    id: string,
    d: { accion: TalonAccionInput['accion']; fecha: string; motivo?: string },
    version: number | undefined,
  ): Promise<void> {
    const companyId = this.dbs.getCompanyId();
    {
      const [c] = await tx
        .select()
        .from(checks)
        .where(and(eq(checks.id, id), eq(checks.companyId, companyId)))
        .for('update');
      if (!c)
        throw new NotFoundException({
          code: 'CHECK_NOT_FOUND',
          message: 'Talón no encontrado',
        });
      verificarVersion(c.version, version);
      const de = c.status as EstadoTalon;
      const a = DESTINO[d.accion];
      const efectos = regla(() => efectosTransicionTalon(de, a));
      regla(() =>
        validarFechaTalon({
          hoy: hoyMadrid(),
          emision: c.issueDate,
          vencimiento: c.dueDate,
          fecha: d.fecha,
          operacion:
            d.accion === 'entregar'
              ? 'entregar'
              : d.accion === 'cobrar'
                ? 'cobrar'
                : 'anular',
        }),
      );
      if (efectos.anularLiquidacion && !d.motivo) {
        throw new UnprocessableEntityException({
          code: 'CHECK_REASON_REQUIRED',
          message: 'Indica el motivo',
        });
      }
      const extra: Record<string, unknown> = {};
      const concepto = `Talón ${c.number}`;
      if (efectos.compensar) {
        const imp = centsToNumeric(toCents(c.amount));
        const emitido = c.direction === 'emitido';
        const lineas = [
          {
            cuenta: emitido ? CUENTA_TALONES_TRANSITO : CUENTAS_INTERFAZ.bancos,
            debe: imp,
            haber: '0.00',
            projectId: null,
            concepto,
          },
          {
            cuenta: emitido ? CUENTAS_INTERFAZ.bancos : CUENTA_TALONES_TRANSITO,
            debe: '0.00',
            haber: imp,
            projectId: null,
            concepto,
          },
        ];
        const asiento = await this.contabilidad.contabilizarEnTx(tx, {
          companyId,
          fecha: d.fecha,
          concepto: `Compensación del talón ${c.number}`,
          origen: 'talon',
          origenId: c.id,
          lineas,
        });
        extra.clearingEntryId = asiento.id;
        extra.clearedOn = d.fecha;
      }
      if (efectos.revertirCompensacion && c.clearingEntryId) {
        await this.contabilidad.anularEnTx(
          tx,
          companyId,
          c.clearingEntryId,
          `Talón ${c.number} devuelto: ${d.motivo}`,
          d.fecha,
        );
      }
      if (efectos.anularLiquidacion) {
        const vigentes = await tx
          .select({ id: paymentSettlements.id })
          .from(paymentSettlements)
          .where(
            and(
              eq(paymentSettlements.checkId, c.id),
              eq(paymentSettlements.status, 'vigente'),
            ),
          );
        for (const l of vigentes) {
          await anularLiquidacion(
            this.contexto(tx),
            l.id,
            `Talón ${c.number} ${a}: ${d.motivo}`,
            undefined,
            true,
          );
          await this.contabilidad.anularDeOrigenEnTx(
            tx,
            companyId,
            ['cobro', 'pago'],
            l.id,
            `Talón ${c.number} ${a}: ${d.motivo}`,
            d.fecha,
          );
        }
        extra.voidedOn = d.fecha;
        extra.reason = d.motivo;
      }
      if (a === 'entregado') extra.deliveredOn = d.fecha;
      await cambiarEstado(tx, checks, 'check', c.id, de, a, extra, c.version);
      await this.audit.registrar(tx, {
        entityType: 'check',
        entityId: c.id,
        action: 'update',
        oldData: { status: de },
        newData: diferenciasAuditoria(
          { status: de, clearedOn: c.clearedOn, voidedOn: c.voidedOn },
          {
            status: a,
            clearedOn: (extra.clearedOn as string) ?? c.clearedOn,
            voidedOn: (extra.voidedOn as string) ?? c.voidedOn,
          },
        ),
        meta: { accion: d.accion, fecha: d.fecha, motivo: d.motivo ?? null },
      });
    }
  }

  /* ──────────────── soporte de impresión / remesa (Fase 14) ──────────────── */

  /**
   * Soporte estructurado y determinista para imprimir talones emitidos o
   * remitirlos al banco (remesa interna): talones emitidos vivos (emitido o
   * entregado) de una misma cuenta, con beneficiario, importe en cifra y en
   * letra y desglose de vencimientos. Solo lectura: no toca el ciclo
   * contable (5729 → 5720 sigue al compensar). La huella es el SHA-256 del
   * CSV: los mismos talones dan el mismo soporte.
   */
  async soporte(q: SoporteTalonesQuery): Promise<SoporteTalonesDto> {
    const companyId = this.dbs.getCompanyId();
    const ids = [...new Set(q.ids)];
    const filas = await this.dbs.db
      .select({ c: checks, nombre: contacts.legalName, nif: contacts.taxId })
      .from(checks)
      .innerJoin(contacts, eq(contacts.id, checks.contactId))
      .where(and(inArray(checks.id, ids), eq(checks.companyId, companyId)));
    if (filas.length !== ids.length) {
      throw new NotFoundException({
        code: 'CHECK_NOT_FOUND',
        message: 'Algún talón no existe',
      });
    }
    const noImprimible = filas.find(
      (f) =>
        f.c.direction !== 'emitido' ||
        !ESTADOS_TALON_IMPRIMIBLES.includes(f.c.status as EstadoTalon),
    );
    if (noImprimible) {
      throw new UnprocessableEntityException({
        code: 'CHECK_PRINT_INVALID',
        message: `El talón ${noImprimible.c.number} no es imprimible: solo talones emitidos vivos (emitido o entregado)`,
      });
    }
    const cuentaId = filas[0].c.bankAccountId;
    if (filas.some((f) => f.c.bankAccountId !== cuentaId)) {
      throw new UnprocessableEntityException({
        code: 'CHECK_PRINT_INVALID',
        message: 'Un soporte agrupa talones de una misma cuenta bancaria',
      });
    }
    const [cuenta] = await this.dbs.db
      .select({ nombre: bankAccounts.name, iban: bankAccounts.iban })
      .from(bankAccounts)
      .where(eq(bankAccounts.id, cuentaId));
    const entrada: TalonSoporteEntrada[] = [];
    for (const f of filas) {
      const vs = (await this.vencimientosDe(this.dbs.db, f.c.id)).filter(
        (v) => v.estadoLiquidacion === 'vigente',
      );
      entrada.push({
        numero: f.c.number,
        fechaEmision: f.c.issueDate,
        fechaPago: f.c.dueDate,
        beneficiario: f.nombre,
        nif: f.nif ?? null,
        importe: f.c.amount,
        concepto: f.c.memo,
        vencimientos: vs.map((v) => ({
          invoiceNumber: v.invoiceNumber,
          vencimiento: v.vencimiento,
          importe: v.importe,
        })),
      });
    }
    const contenido = regla(() =>
      soporteImpresionTalones({
        cuenta: { nombre: cuenta.nombre, iban: cuenta.iban ?? null },
        talones: entrada,
      }),
    );
    return {
      ...contenido,
      bankAccountId: cuentaId,
      huella: createHash('sha256').update(contenido.csv, 'utf8').digest('hex'),
    };
  }

  /**
   * Marca de impresión o de entrega al banco en soporte (Fase 25): los
   * talones del soporte (mismas validaciones y huella que
   * `GET /tesoreria/soporte-talones`) quedan con fecha, usuario, número de
   * impresiones, tipo de soporte, referencia y huella. No toca su estado ni
   * la contabilidad (5729 → 5720 sigue al compensar). Volver a marcar uno ya
   * impreso exige `reimpresion` con motivo (409 CHECK_ALREADY_PRINTED).
   * Control optimista con la versión de cada talón.
   */
  async marcarImpresion(
    input: MarcarImpresionTalonesInput,
  ): Promise<MarcaImpresionTalonesDto> {
    const d = marcarImpresionTalonesSchema.parse(input);
    const ids = d.talones.map((t) => t.id);
    const { huella, bankAccountId } = await this.soporte({ ids });
    const companyId = this.dbs.getCompanyId();
    const ahora = new Date();
    const filas = await this.dbs.db.transaction(async (tx) => {
      const actuales = await tx
        .select()
        .from(checks)
        .where(and(inArray(checks.id, ids), eq(checks.companyId, companyId)))
        .orderBy(asc(checks.number))
        .for('update');
      const salida: Check[] = [];
      for (const c of actuales) {
        verificarVersion(
          c.version,
          d.talones.find((t) => t.id === c.id)?.version,
        );
        if (
          c.direction !== 'emitido' ||
          !ESTADOS_TALON_IMPRIMIBLES.includes(c.status as EstadoTalon)
        ) {
          throw new UnprocessableEntityException({
            code: 'CHECK_PRINT_INVALID',
            message: `El talón ${c.number} ya no es imprimible`,
          });
        }
        if (c.printCount > 0 && !d.reimpresion) {
          throw new ConflictException({
            code: 'CHECK_ALREADY_PRINTED',
            message: `El talón ${c.number} ya está ${SOPORTE_TALON_LABELS[(c.printSupport as SoporteTalon) ?? 'impresion'].toLowerCase()}: marca la reimpresión con su motivo`,
          });
        }
        const antes = {
          printedAt: c.printedAt?.toISOString() ?? null,
          printCount: c.printCount,
          printSupport: c.printSupport,
          printReference: c.printReference,
          printHash: c.printHash,
        };
        const [nuevo] = await tx
          .update(checks)
          .set({
            printedAt: ahora,
            printedBy: usuarioPersistible(),
            printCount: c.printCount + 1,
            printSupport: d.soporte,
            printReference: d.referencia ?? null,
            printHash: huella,
            version: c.version + 1,
            updatedAt: ahora,
          })
          .where(and(eq(checks.id, c.id), eq(checks.version, c.version)))
          .returning();
        if (!nuevo) {
          throw new ConflictException({
            code: 'VERSION_CONFLICT',
            message: `El talón ${c.number} ha cambiado: recarga e inténtalo de nuevo`,
          });
        }
        await this.audit.registrar(tx, {
          entityType: 'check',
          entityId: c.id,
          action: 'update',
          oldData: antes,
          newData: diferenciasAuditoria(antes, {
            printedAt: ahora.toISOString(),
            printCount: nuevo.printCount,
            printSupport: nuevo.printSupport,
            printReference: nuevo.printReference,
            printHash: nuevo.printHash,
          }),
          meta: {
            marcaImpresion: true,
            reimpresion: d.reimpresion,
            motivo: d.motivo ?? null,
          },
        });
        salida.push(nuevo);
      }
      return salida;
    });
    return {
      bankAccountId,
      soporte: d.soporte,
      huella,
      talones: filas.map((c) => ({
        id: c.id,
        numero: c.number,
        impresoEl: c.printedAt!.toISOString(),
        impresiones: c.printCount,
        soporte: c.printSupport as SoporteTalon,
        referencia: c.printReference,
        version: c.version,
      })),
    };
  }
}
