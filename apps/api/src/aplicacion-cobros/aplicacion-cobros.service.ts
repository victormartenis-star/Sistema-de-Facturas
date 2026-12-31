import {
  ConflictException,
  HttpException,
  Injectable,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { and, asc, desc, eq, inArray, isNull, sql } from 'drizzle-orm';
import {
  bankAccounts,
  bankTransactions,
  cashReceiptAllocations,
  cashReceipts,
  contacts,
  invoiceLines,
  invoices,
  paymentMilestones,
  sepaRemittanceItems,
  thirdPartyAdvances,
  type CashReceipt,
  type CashReceiptAllocation,
  type Tx,
} from '@erp/db';
import {
  CODIGOS_CONFLICTO_APLICACION_COBRO,
  CUENTAS_INTERFAZ,
  CUENTA_DIFERENCIAS_COBRO,
  ErrorAplicacionCobro,
  asientoAnticipo,
  centsToNumeric,
  cobroRecibidoDtoSchema,
  proponerAplicacionCobro,
  toCents,
  hoyMadrid,
  validarAplicacionCobro,
  type CobroRecibidoCreate,
  type CobroRecibidoDto,
  type PropuestaAplicacionDto,
  type PropuestaAplicacionQuery,
} from '@erp/shared';
import { AuditService } from '../audit/audit.service';
import { exigirObraAccesible } from '../common/acceso-obra';
import { cambiarEstado } from '../common/cambiar-estado';
import {
  completarIdempotenciaTx,
  reservarIdempotenciaTx,
} from '../common/idempotencia/idempotencia-transaccional';
import { getRequestContext } from '../common/request-context';
import { exigirIfMatchPositivo } from '../common/version';
import { ContabilidadService } from '../contabilidad/contabilidad.service';
import { DbService } from '../db/db.service';
import {
  anularLiquidacion,
  registrarLiquidacion,
  type Contexto,
} from '../treasury/liquidaciones';

const UNIQUE_VIOLATION = '23505';
const CONFLICTOS = new Set<string>(CODIGOS_CONFLICTO_APLICACION_COBRO);
const FACTURA_COBRABLE = ['aprobada', 'pagada', 'rectificada'] as const;

const precondicionFallida = (versionActual: number) =>
  new HttpException({ code: 'VERSION_CONFLICT', versionActual }, 412);

/** `ErrorAplicacionCobro` → RFC 7807 (404 / 409 / 422). */
function errorCobro(
  code: string,
  message: string,
  detalle?: Record<string, unknown>,
): HttpException {
  const cuerpo = { code, message, ...detalle };
  if (code.endsWith('_NOT_FOUND')) return new NotFoundException(cuerpo);
  return CONFLICTOS.has(code)
    ? new ConflictException(cuerpo)
    : new UnprocessableEntityException(cuerpo);
}

function regla<T>(fn: () => T): T {
  try {
    return fn();
  } catch (e) {
    if (e instanceof ErrorAplicacionCobro)
      throw errorCobro(e.code, e.message, e.detalle);
    throw e;
  }
}

const esUnica = (e: unknown) =>
  (e as { code?: string })?.code === UNIQUE_VIOLATION ||
  (e as { cause?: { code?: string } })?.cause?.code === UNIQUE_VIOLATION;

const pendienteDe = (m: { amount: string; settledAmount: string }) =>
  toCents(m.amount) - toCents(m.settledAmount);

interface VencimientoVivo {
  id: string;
  invoiceId: string;
  numeroFactura: string;
  contactId: string;
  direccion: string;
  estadoFactura: string;
  fechaVencimiento: string;
  pendiente: bigint;
  obras: (string | null)[];
  enRemesa: boolean;
}

/**
 * Opción 1 — Aplicación de cobros (cash application). Un cobro recibido se
 * registra en borrador con su reparto entre vencimientos de cobro del
 * cliente; al aplicarlo se crean, en una transacción, las liquidaciones
 * (origen `aplicacion_cobro`, bancos 5720 a 430), las de diferencia admitida
 * (6260 a 430), el anticipo del remanente (5720 a 438) y sus asientos. La
 * reversión anula todo lo anterior con contra-asientos a la fecha del día.
 */
@Injectable()
export class AplicacionCobrosService {
  constructor(
    private readonly dbs: DbService,
    private readonly audit: AuditService,
    private readonly contabilidad: ContabilidadService,
  ) {}

  private usuario(): string {
    return getRequestContext()!.userId;
  }

  private contexto(tx: Tx): Contexto {
    return {
      tx,
      audit: this.audit,
      companyId: this.dbs.getCompanyId(),
      userId: this.usuario(),
    };
  }

  /* ─────────────────────────── vencimientos ─────────────────────────── */

  /** Vencimientos de la empresa con su pendiente y obras (bloqueo opcional). */
  private async vencimientos(
    db: Tx | DbService['db'],
    filtro: { ids?: string[]; contactId?: string },
    bloquear = false,
  ): Promise<Map<string, VencimientoVivo>> {
    const companyId = this.dbs.getCompanyId();
    const condiciones = [
      eq(paymentMilestones.companyId, companyId),
      eq(invoices.companyId, companyId),
    ];
    if (filtro.ids) condiciones.push(inArray(paymentMilestones.id, filtro.ids));
    if (filtro.contactId)
      condiciones.push(eq(invoices.contactId, filtro.contactId));
    const consulta = db
      .select({ m: paymentMilestones, inv: invoices })
      .from(paymentMilestones)
      .innerJoin(invoices, eq(invoices.id, paymentMilestones.invoiceId))
      .where(and(...condiciones))
      .orderBy(asc(invoices.id), asc(paymentMilestones.id));
    // Mismo orden de bloqueo que las liquidaciones: factura → vencimiento.
    const filas = bloquear
      ? await consulta.for('update', { of: [invoices, paymentMilestones] })
      : await consulta;
    const mapa = new Map<string, VencimientoVivo>();
    if (filas.length === 0) return mapa;
    const facturaIds = [...new Set(filas.map((f) => f.inv.id))];
    const lineas = await db
      .select({ f: invoiceLines.invoiceId, p: invoiceLines.projectId })
      .from(invoiceLines)
      .where(inArray(invoiceLines.invoiceId, facturaIds));
    const enRemesa = new Set(
      (
        await db
          .select({ id: sepaRemittanceItems.milestoneId })
          .from(sepaRemittanceItems)
          .where(
            and(
              inArray(
                sepaRemittanceItems.milestoneId,
                filas.map((f) => f.m.id),
              ),
              eq(sepaRemittanceItems.status, 'incluida'),
            ),
          )
      ).map((r) => r.id),
    );
    for (const { m, inv } of filas) {
      mapa.set(m.id, {
        id: m.id,
        invoiceId: inv.id,
        numeroFactura: inv.invoiceNumber,
        contactId: inv.contactId,
        direccion: m.direction,
        estadoFactura: inv.status,
        fechaVencimiento: m.dueDate,
        pendiente: pendienteDe(m),
        obras: [
          ...new Set(lineas.filter((l) => l.f === inv.id).map((l) => l.p)),
        ],
        enRemesa: enRemesa.has(m.id),
      });
    }
    return mapa;
  }

  /** Vencimientos de cobro visibles (obras accesibles) y aplicables. */
  private visible(v: VencimientoVivo, allowed: string[] | null): boolean {
    return (
      allowed === null ||
      (v.obras.length > 0 && v.obras.every((o) => o && allowed.includes(o)))
    );
  }

  /**
   * Comprueba que cada vencimiento sea de cobro, del cliente, de una factura
   * cobrable, de obras accesibles (y de la obra del cobro, si la tiene) y que
   * no esté en una remesa SEPA viva. Devuelve los pendientes.
   */
  private async exigirVencimientos(
    tx: Tx,
    ids: string[],
    contactId: string,
    projectId: string | null,
    bloquear: boolean,
  ): Promise<Map<string, VencimientoVivo>> {
    const mapa = await this.vencimientos(tx, { ids }, bloquear);
    const allowed = await this.dbs.getObrasAccesibles(tx);
    for (const id of ids) {
      const v = mapa.get(id);
      if (!v || v.direccion !== 'cobro' || !this.visible(v, allowed))
        throw errorCobro('DUE_NOT_FOUND', 'Vencimiento no encontrado', {
          vencimientoId: id,
        });
      if (v.contactId !== contactId)
        throw errorCobro(
          'CASH_APP_DUE_OTHER_CONTACT',
          'El vencimiento es de otro cliente',
          { vencimientoId: id },
        );
      if (!(FACTURA_COBRABLE as readonly string[]).includes(v.estadoFactura))
        throw errorCobro(
          'CASH_APP_INVOICE_NOT_PAYABLE',
          'Solo se aplican cobros a facturas aprobadas',
          { vencimientoId: id },
        );
      if (projectId && v.obras.some((o) => o !== projectId))
        throw errorCobro(
          'CASH_APP_DUE_OTHER_PROJECT',
          'La factura del vencimiento imputa a otra obra',
          { vencimientoId: id },
        );
      if (v.enRemesa)
        throw errorCobro(
          'CASH_APP_DUE_IN_REMITTANCE',
          'El vencimiento está en una remesa SEPA viva',
          { vencimientoId: id },
        );
    }
    return mapa;
  }

  async propuesta(
    q: PropuestaAplicacionQuery,
  ): Promise<PropuestaAplicacionDto> {
    if (q.obraId) await exigirObraAccesible(this.dbs, q.obraId);
    const allowed = await this.dbs.getObrasAccesibles();
    const mapa = await this.vencimientos(this.dbs.db, {
      contactId: q.contactId,
    });
    const candidatos = [...mapa.values()].filter(
      (v) =>
        v.direccion === 'cobro' &&
        v.pendiente > 0n &&
        !v.enRemesa &&
        (FACTURA_COBRABLE as readonly string[]).includes(v.estadoFactura) &&
        this.visible(v, allowed) &&
        (!q.obraId || v.obras.every((o) => o === q.obraId)),
    );
    const importe = BigInt(q.importeCentimos);
    const r = regla(() =>
      proponerAplicacionCobro({
        importe,
        vencimientos: candidatos.map((v) => ({
          id: v.id,
          pendiente: v.pendiente,
          fechaVencimiento: v.fechaVencimiento,
          referencia: v.numeroFactura,
        })),
        referencias: q.referencias,
      }),
    );
    return {
      contactId: q.contactId,
      importeCentimos: importe.toString(),
      aplicadoCentimos: r.aplicado.toString(),
      remanenteCentimos: r.remanente.toString(),
      lineas: r.lineas.map((l) => {
        const v = mapa.get(l.vencimientoId)!;
        return {
          vencimientoId: v.id,
          facturaId: v.invoiceId,
          numeroFactura: v.numeroFactura,
          projectId: v.obras.length === 1 ? v.obras[0] : null,
          fechaVencimiento: v.fechaVencimiento,
          pendienteCentimos: v.pendiente.toString(),
          importeCentimos: l.importe.toString(),
          diferenciaCentimos: '0',
          pendienteRestanteCentimos: (v.pendiente - l.importe).toString(),
        };
      }),
    };
  }

  /* ───────────────────────────── lectura ───────────────────────────── */

  private async leer(
    db: Tx | DbService['db'],
    id: string,
    bloquear = false,
  ): Promise<CashReceipt> {
    const consulta = db
      .select()
      .from(cashReceipts)
      .where(
        and(
          eq(cashReceipts.id, id),
          eq(cashReceipts.companyId, this.dbs.getCompanyId()),
        ),
      );
    const [c] = bloquear ? await consulta.for('update') : await consulta;
    const noEncontrado = () =>
      errorCobro('CASH_APP_NOT_FOUND', 'Cobro no encontrado');
    if (!c) throw noEncontrado();
    const allowed = await this.dbs.getObrasAccesibles(
      bloquear ? (db as Tx) : undefined,
    );
    if (allowed !== null && !(await this.esVisible(db, c, allowed)))
      throw noEncontrado();
    return c;
  }

  /** Con obras restringidas: la obra del cobro o todas sus asignaciones. */
  private async esVisible(
    db: Tx | DbService['db'],
    c: CashReceipt,
    allowed: string[],
  ): Promise<boolean> {
    if (c.projectId) return allowed.includes(c.projectId);
    const asign = await db
      .select({ p: cashReceiptAllocations.projectId })
      .from(cashReceiptAllocations)
      .where(eq(cashReceiptAllocations.receiptId, c.id));
    return asign.length > 0 && asign.every((a) => a.p && allowed.includes(a.p));
  }

  async cobros(filtro: {
    estado?: string;
    obraId?: string;
  }): Promise<CobroRecibidoDto[]> {
    const companyId = this.dbs.getCompanyId();
    if (filtro.obraId) await exigirObraAccesible(this.dbs, filtro.obraId);
    const allowed = await this.dbs.getObrasAccesibles();
    const condiciones = [eq(cashReceipts.companyId, companyId)];
    if (filtro.estado) condiciones.push(eq(cashReceipts.status, filtro.estado));
    if (filtro.obraId)
      condiciones.push(eq(cashReceipts.projectId, filtro.obraId));
    const filas = await this.dbs.db
      .select()
      .from(cashReceipts)
      .where(and(...condiciones))
      .orderBy(desc(cashReceipts.receivedOn), desc(cashReceipts.createdAt))
      .limit(500);
    const out: CobroRecibidoDto[] = [];
    for (const c of filas) {
      if (allowed !== null && !(await this.esVisible(this.dbs.db, c, allowed)))
        continue;
      out.push(await this.dto(this.dbs.db, c));
    }
    return out;
  }

  async cobro(id: string): Promise<CobroRecibidoDto> {
    return this.dto(this.dbs.db, await this.leer(this.dbs.db, id));
  }

  private async asignaciones(
    db: Tx | DbService['db'],
    receiptId: string,
  ): Promise<CashReceiptAllocation[]> {
    return db
      .select()
      .from(cashReceiptAllocations)
      .where(eq(cashReceiptAllocations.receiptId, receiptId))
      .orderBy(asc(cashReceiptAllocations.position));
  }

  private async dto(
    db: Tx | DbService['db'],
    c: CashReceipt,
  ): Promise<CobroRecibidoDto> {
    const asign = await this.asignaciones(db, c.id);
    const mapa = asign.length
      ? await this.vencimientos(db, { ids: asign.map((a) => a.milestoneId) })
      : new Map<string, VencimientoVivo>();
    return cobroRecibidoDtoSchema.parse({
      id: c.id,
      contactId: c.contactId,
      projectId: c.projectId,
      bankAccountId: c.bankAccountId,
      bankTransactionId: c.bankTransactionId,
      fecha: c.receivedOn,
      estado: c.status,
      importeCentimos: c.amountCents.toString(),
      aplicadoCentimos: c.allocatedCents.toString(),
      diferenciaCentimos: c.differenceCents.toString(),
      remanenteCentimos: c.unappliedCents.toString(),
      anticipoId: c.advanceId,
      referencia: c.reference,
      notas: c.notes,
      asignaciones: asign.map((a) => {
        const v = mapa.get(a.milestoneId)!;
        // En borrador, el pendiente restante es el que quedará al aplicar.
        const restante =
          c.status === 'borrador'
            ? v.pendiente - a.amountCents - a.differenceCents
            : v.pendiente;
        return {
          id: a.id,
          posicion: a.position,
          vencimientoId: a.milestoneId,
          facturaId: a.invoiceId,
          numeroFactura: v.numeroFactura,
          projectId: a.projectId,
          fechaVencimiento: v.fechaVencimiento,
          pendienteCentimos: v.pendiente.toString(),
          importeCentimos: a.amountCents.toString(),
          diferenciaCentimos: a.differenceCents.toString(),
          pendienteRestanteCentimos: restante.toString(),
          liquidacionId: a.settlementId,
          liquidacionDiferenciaId: a.differenceSettlementId,
        };
      }),
      aplicadoEn: c.appliedAt?.toISOString() ?? null,
      revertidoEn: c.reversedAt?.toISOString() ?? null,
      motivoReversion: c.reversalReason,
      version: c.version,
    });
  }

  /* ─────────────────────────────── alta ─────────────────────────────── */

  async crear(
    d: CobroRecibidoCreate,
    clave?: string,
  ): Promise<CobroRecibidoDto> {
    const companyId = this.dbs.getCompanyId();
    if (d.fecha > hoyMadrid())
      throw errorCobro(
        'CASH_APP_DATE_IN_FUTURE',
        'La fecha del cobro no puede ser futura',
      );
    try {
      return await this.dbs.db.transaction(async (tx) => {
        const idem = await reservarIdempotenciaTx(tx, {
          companyId,
          userId: this.usuario(),
          clave,
          ruta: '/aplicacion-cobros',
          metodo: 'POST',
          cuerpo: d,
          contexto: {},
        });
        if (idem.repetida) return cobroRecibidoDtoSchema.parse(idem.respuesta);
        await this.exigirContacto(tx, companyId, d.contactId);
        if (d.projectId)
          await exigirObraAccesible(this.dbs, d.projectId, { tx });
        await this.exigirCuenta(tx, companyId, d.bankAccountId);
        const importe = BigInt(d.importeCentimos);
        if (d.bankTransactionId) await this.exigirMovimiento(tx, d, importe);
        const mapa = d.asignaciones.length
          ? await this.exigirVencimientos(
              tx,
              d.asignaciones.map((a) => a.vencimientoId),
              d.contactId,
              d.projectId ?? null,
              false,
            )
          : new Map<string, VencimientoVivo>();
        const r = regla(() =>
          validarAplicacionCobro({
            importe,
            pendientes: new Map(
              [...mapa.values()].map((v) => [v.id, v.pendiente]),
            ),
            lineas: d.asignaciones.map((a) => ({
              vencimientoId: a.vencimientoId,
              importe: BigInt(a.importeCentimos),
              diferencia: BigInt(a.diferenciaCentimos),
            })),
          }),
        );
        const [c] = await tx
          .insert(cashReceipts)
          .values({
            companyId,
            contactId: d.contactId,
            projectId: d.projectId ?? null,
            bankAccountId: d.bankAccountId,
            bankTransactionId: d.bankTransactionId ?? null,
            receivedOn: d.fecha,
            amountCents: importe,
            allocatedCents: r.aplicado,
            differenceCents: r.diferencias,
            unappliedCents: r.remanente,
            reference: d.referencia ?? null,
            notes: d.notas ?? null,
            createdBy: this.usuario(),
          })
          .returning();
        if (r.lineas.length)
          await tx.insert(cashReceiptAllocations).values(
            r.lineas.map((l, i) => {
              const v = mapa.get(l.vencimientoId)!;
              return {
                companyId,
                receiptId: c.id,
                position: i + 1,
                milestoneId: v.id,
                invoiceId: v.invoiceId,
                projectId: v.obras.length === 1 ? v.obras[0] : null,
                amountCents: l.importe,
                differenceCents: l.diferencia,
              };
            }),
          );
        const dto = await this.dto(tx, c);
        await completarIdempotenciaTx(tx, idem.id, 201, dto);
        await this.audit.registrar(tx, {
          entityType: 'cash_receipt',
          entityId: c.id,
          action: 'create',
          newData: dto,
          meta: { opcion: 1, accion: 'crear' },
        });
        return dto;
      });
    } catch (e) {
      if (esUnica(e))
        throw errorCobro(
          'CASH_APP_BANK_TX_IN_USE',
          'El movimiento bancario ya tiene un cobro vivo',
        );
      throw e;
    }
  }

  private async exigirContacto(tx: Tx, companyId: string, id: string) {
    const [c] = await tx
      .select({ id: contacts.id, nombre: contacts.legalName })
      .from(contacts)
      .where(
        and(
          eq(contacts.id, id),
          eq(contacts.companyId, companyId),
          isNull(contacts.deletedAt),
        ),
      );
    if (!c)
      throw new NotFoundException({
        code: 'CONTACT_NOT_FOUND',
        message: 'Contacto no encontrado',
      });
    return c;
  }

  private async exigirCuenta(tx: Tx, companyId: string, id: string) {
    const [b] = await tx
      .select({ id: bankAccounts.id })
      .from(bankAccounts)
      .where(
        and(
          eq(bankAccounts.id, id),
          eq(bankAccounts.companyId, companyId),
          eq(bankAccounts.isActive, true),
        ),
      );
    if (!b)
      throw new UnprocessableEntityException({
        code: 'ACCOUNT_NOT_FOUND',
        message: 'La cuenta bancaria no existe o está inactiva',
      });
  }

  /** Movimiento de la misma cuenta, abono por el importe exacto, sin conciliar. */
  private async exigirMovimiento(
    tx: Tx,
    d: { bankTransactionId?: string | null; bankAccountId: string },
    importe: bigint,
  ) {
    const [m] = await tx
      .select()
      .from(bankTransactions)
      .where(
        and(
          eq(bankTransactions.id, d.bankTransactionId!),
          eq(bankTransactions.companyId, this.dbs.getCompanyId()),
        ),
      )
      .for('update');
    if (!m)
      throw errorCobro(
        'BANK_TRANSACTION_NOT_FOUND',
        'Movimiento bancario no encontrado',
      );
    if (m.bankAccountId !== d.bankAccountId || toCents(m.amount) !== importe)
      throw errorCobro(
        'CASH_APP_BANK_TX_MISMATCH',
        'El movimiento no es un abono de esa cuenta por el importe del cobro',
      );
    if (m.reconciledAt || m.reconciliationKind)
      throw errorCobro(
        'CASH_APP_BANK_TX_IN_USE',
        'El movimiento bancario ya está conciliado',
      );
    return m;
  }

  /**
   * Norma 43: al aplicar, el abono queda conciliado como `cobro_aplicado` en
   * la misma transacción (la desconciliación manual lo rechaza: se revierte
   * el cobro). Revalida cuenta, importe y que nadie lo haya conciliado antes.
   */
  private async conciliarMovimiento(tx: Tx, c: CashReceipt): Promise<void> {
    const m = await this.exigirMovimiento(tx, c, c.amountCents);
    const [act] = await tx
      .update(bankTransactions)
      .set({
        reconciliationKind: 'cobro_aplicado',
        reconciledAt: new Date(),
        reconciledBy: this.usuario(),
        projectId: c.projectId ?? m.projectId,
        version: sql`${bankTransactions.version} + 1`,
      })
      .where(
        and(
          eq(bankTransactions.id, m.id),
          eq(bankTransactions.version, m.version),
        ),
      )
      .returning();
    await this.audit.registrar(tx, {
      entityType: 'bank_transaction',
      entityId: m.id,
      action: 'update',
      oldData: { reconciliationKind: null, version: m.version },
      newData: {
        reconciliationKind: act.reconciliationKind,
        version: act.version,
        cobroId: c.id,
      },
      meta: { opcion: 1, origen: 'aplicacion_cobro', accion: 'conciliar' },
    });
  }

  /** Reversión: el abono vuelve a quedar pendiente de conciliar. */
  private async desconciliarMovimiento(tx: Tx, c: CashReceipt): Promise<void> {
    const [m] = await tx
      .select()
      .from(bankTransactions)
      .where(
        and(
          eq(bankTransactions.id, c.bankTransactionId!),
          eq(bankTransactions.companyId, c.companyId),
        ),
      )
      .for('update');
    if (!m || m.reconciliationKind !== 'cobro_aplicado') return;
    const [act] = await tx
      .update(bankTransactions)
      .set({
        reconciliationKind: null,
        reconciledAt: null,
        reconciledBy: null,
        version: sql`${bankTransactions.version} + 1`,
      })
      .where(eq(bankTransactions.id, m.id))
      .returning();
    await this.audit.registrar(tx, {
      entityType: 'bank_transaction',
      entityId: m.id,
      action: 'update',
      oldData: { reconciliationKind: m.reconciliationKind, version: m.version },
      newData: {
        reconciliationKind: null,
        version: act.version,
        cobroId: c.id,
      },
      meta: { opcion: 1, origen: 'aplicacion_cobro', accion: 'desconciliar' },
    });
  }

  /* ───────────────────────────── acciones ───────────────────────────── */

  private async accion(
    id: string,
    ifMatch: string | undefined,
    clave: string | undefined,
    nombre: 'aplicar' | 'revertir' | 'anular',
    cuerpo: object,
    hacer: (tx: Tx, c: CashReceipt) => Promise<CashReceipt>,
  ): Promise<CobroRecibidoDto> {
    const version = exigirIfMatchPositivo(ifMatch, 'el cobro');
    const companyId = this.dbs.getCompanyId();
    return this.dbs.db.transaction(async (tx) => {
      const c = await this.leer(tx, id, true);
      const idem = await reservarIdempotenciaTx(tx, {
        companyId,
        userId: this.usuario(),
        clave,
        ruta: `/aplicacion-cobros/${id}/${nombre}`,
        metodo: 'POST',
        cuerpo,
        contexto: { version },
      });
      if (idem.repetida) return cobroRecibidoDtoSchema.parse(idem.respuesta);
      if (c.version !== version) throw precondicionFallida(c.version);
      const antes = await this.dto(tx, c);
      const act = await hacer(tx, c);
      const dto = await this.dto(tx, act);
      await completarIdempotenciaTx(tx, idem.id, 200, dto);
      await this.audit.registrar(tx, {
        entityType: 'cash_receipt',
        entityId: c.id,
        action: 'update',
        oldData: antes,
        newData: dto,
        meta: { opcion: 1, accion: nombre },
      });
      return dto;
    });
  }

  private async guardar(
    tx: Tx,
    c: CashReceipt,
    cambios: Partial<typeof cashReceipts.$inferInsert>,
  ): Promise<CashReceipt> {
    const [act] = await tx
      .update(cashReceipts)
      .set({
        ...cambios,
        version: sql`${cashReceipts.version} + 1`,
        updatedAt: new Date(),
      })
      .where(
        and(eq(cashReceipts.id, c.id), eq(cashReceipts.version, c.version)),
      )
      .returning();
    if (!act) throw precondicionFallida(c.version);
    return act;
  }

  /** Aplica el borrador: liquidaciones, diferencias, anticipo y asientos. */
  aplicar(id: string, ifMatch?: string, clave?: string) {
    return this.accion(id, ifMatch, clave, 'aplicar', {}, async (tx, c) => {
      if (c.status !== 'borrador')
        throw errorCobro('CASH_APP_NOT_DRAFT', 'El cobro no está en borrador');
      const companyId = c.companyId;
      const contacto = await this.exigirContacto(tx, companyId, c.contactId);
      await this.exigirCuenta(tx, companyId, c.bankAccountId);
      const asign = await this.asignaciones(tx, c.id);
      if (asign.length === 0 && c.unappliedCents === 0n)
        throw errorCobro(
          'CASH_APP_EMPTY',
          'El cobro no tiene nada que aplicar',
        );
      const mapa = asign.length
        ? await this.exigirVencimientos(
            tx,
            asign.map((a) => a.milestoneId),
            c.contactId,
            c.projectId,
            true,
          )
        : new Map<string, VencimientoVivo>();
      // Revalida con los pendientes vigentes (otro cobro pudo liquidarlos).
      regla(() =>
        validarAplicacionCobro({
          importe: c.amountCents,
          pendientes: new Map(
            [...mapa.values()].map((v) => [v.id, v.pendiente]),
          ),
          lineas: asign.map((a) => ({
            vencimientoId: a.milestoneId,
            importe: a.amountCents,
            diferencia: a.differenceCents,
          })),
        }),
      );
      const ctx = this.contexto(tx);
      const referencia = c.reference ?? `Cobro ${c.id.slice(0, 8)}`;
      for (const a of [...asign].sort(
        (x, y) =>
          x.invoiceId.localeCompare(y.invoiceId) ||
          x.milestoneId.localeCompare(y.milestoneId),
      )) {
        let settlementId: string | null = null;
        let differenceSettlementId: string | null = null;
        if (a.amountCents > 0n) {
          const l = await registrarLiquidacion(ctx, a.milestoneId, {
            cantidad: centsToNumeric(a.amountCents),
            fecha: c.receivedOn,
            bankAccountId: c.bankAccountId,
            referencia,
            notas: `Aplicación de cobro ${c.id}`,
            noMonetaria: {
              origen: 'aplicacion_cobro',
              contrapartida: CUENTAS_INTERFAZ.bancos,
            },
          });
          await this.contabilidad.contabilizarLiquidacionEnTx(
            tx,
            companyId,
            l.id,
          );
          settlementId = l.id;
        }
        if (a.differenceCents > 0n) {
          const l = await registrarLiquidacion(ctx, a.milestoneId, {
            cantidad: centsToNumeric(a.differenceCents),
            fecha: c.receivedOn,
            referencia,
            notas: `Diferencia admitida del cobro ${c.id}`,
            noMonetaria: {
              origen: 'aplicacion_cobro',
              contrapartida: CUENTA_DIFERENCIAS_COBRO,
            },
          });
          await this.contabilidad.contabilizarLiquidacionEnTx(
            tx,
            companyId,
            l.id,
          );
          differenceSettlementId = l.id;
        }
        await tx
          .update(cashReceiptAllocations)
          .set({ settlementId, differenceSettlementId })
          .where(eq(cashReceiptAllocations.id, a.id));
      }
      if (c.bankTransactionId) await this.conciliarMovimiento(tx, c);
      let advanceId: string | null = null;
      if (c.unappliedCents > 0n) {
        advanceId = await this.anticipoRemanente(tx, c, contacto.nombre);
      }
      return this.guardar(tx, c, {
        status: 'aplicado',
        advanceId,
        appliedAt: new Date(),
        appliedBy: this.usuario(),
      });
    });
  }

  /** El remanente queda como anticipo de cliente (5720 a 4380). */
  private async anticipoRemanente(
    tx: Tx,
    c: CashReceipt,
    nombre: string,
  ): Promise<string> {
    const importe = centsToNumeric(c.unappliedCents);
    const referencia = c.reference ?? `Remanente cobro ${c.id.slice(0, 8)}`;
    const [a] = await tx
      .insert(thirdPartyAdvances)
      .values({
        companyId: c.companyId,
        contactId: c.contactId,
        projectId: c.projectId,
        direction: 'cobro',
        amount: importe,
        receivedOn: c.receivedOn,
        bankAccountId: c.bankAccountId,
        reference: referencia.slice(0, 80),
        notes: `Remanente no aplicado del cobro ${c.id}`,
        createdBy: this.usuario(),
      })
      .returning();
    const asiento = await this.contabilidad.contabilizarEnTx(tx, {
      companyId: c.companyId,
      fecha: c.receivedOn,
      concepto: `Anticipo de cliente · ${nombre}`,
      origen: 'anticipo',
      origenId: a.id,
      contactId: c.contactId,
      lineas: asientoAnticipo({
        direccion: 'cobro',
        importe,
        contactName: nombre,
        referencia,
      }),
    });
    const [hecho] = await tx
      .update(thirdPartyAdvances)
      .set({ journalEntryId: asiento.id })
      .where(eq(thirdPartyAdvances.id, a.id))
      .returning();
    await this.audit.registrar(tx, {
      entityType: 'third_party_advance',
      entityId: a.id,
      action: 'create',
      newData: hecho,
      meta: { opcion: 1, origen: 'aplicacion_cobro', cobroId: c.id },
    });
    return a.id;
  }

  /** Revierte un cobro aplicado (contra-asientos a la fecha del día). */
  revertir(id: string, motivo: string, ifMatch?: string, clave?: string) {
    return this.accion(
      id,
      ifMatch,
      clave,
      'revertir',
      { motivo },
      async (tx, c) => {
        if (c.status !== 'aplicado')
          throw errorCobro(
            'CASH_APP_NOT_APPLIED',
            'Solo se revierte un cobro aplicado',
          );
        const companyId = c.companyId;
        // Día UTC, como `reversed_at` en la conciliación de cierre: con el de
        // Madrid, el mayor y el auxiliar diferirían a fin de mes de madrugada.
        const hoy = new Date().toISOString().slice(0, 10);
        const fecha = hoy < c.receivedOn ? c.receivedOn : hoy;
        const texto = `Reversión de cobro: ${motivo}`.slice(0, 240);
        if (c.advanceId) await this.anularAnticipo(tx, c, texto, fecha);
        if (c.bankTransactionId) await this.desconciliarMovimiento(tx, c);
        const ctx = this.contexto(tx);
        const asign = await this.asignaciones(tx, c.id);
        for (const a of [...asign].sort(
          (x, y) =>
            x.invoiceId.localeCompare(y.invoiceId) ||
            x.milestoneId.localeCompare(y.milestoneId),
        )) {
          for (const s of [a.settlementId, a.differenceSettlementId]) {
            if (!s) continue;
            await anularLiquidacion(ctx, s, texto, undefined, true);
            await this.contabilidad.anularDeOrigenEnTx(
              tx,
              companyId,
              ['cobro'],
              s,
              texto,
              fecha,
            );
          }
        }
        return this.guardar(tx, c, {
          status: 'revertido',
          reversedAt: new Date(),
          reversedBy: this.usuario(),
          reversalReason: motivo,
        });
      },
    );
  }

  private async anularAnticipo(
    tx: Tx,
    c: CashReceipt,
    motivo: string,
    fecha: string,
  ) {
    const [a] = await tx
      .select()
      .from(thirdPartyAdvances)
      .where(
        and(
          eq(thirdPartyAdvances.id, c.advanceId!),
          eq(thirdPartyAdvances.companyId, c.companyId),
        ),
      )
      .for('update');
    if (a.status !== 'vigente') return;
    if (toCents(a.appliedAmount) !== 0n)
      throw errorCobro(
        'CASH_APP_ADVANCE_APPLIED',
        'El anticipo del remanente ya se ha aplicado: desaplícalo antes de revertir el cobro',
        { anticipoId: a.id },
      );
    let contraId: string | null = null;
    if (a.journalEntryId) {
      const contra = await this.contabilidad.anularEnTx(
        tx,
        c.companyId,
        a.journalEntryId,
        motivo,
        fecha,
      );
      contraId = contra.id;
    }
    const hecho = await cambiarEstado(
      tx,
      thirdPartyAdvances,
      'third_party_advance',
      a.id,
      'vigente',
      'anulado',
      { cancelReason: motivo, reversalEntryId: contraId },
      a.version,
    );
    await this.audit.registrar(tx, {
      entityType: 'third_party_advance',
      entityId: a.id,
      action: 'update',
      oldData: { status: a.status, version: a.version },
      newData: { status: hecho.status, version: hecho.version, contraId },
      meta: { opcion: 1, origen: 'aplicacion_cobro', cobroId: c.id },
    });
  }

  /** Anula un borrador (no tiene efectos contables). */
  anular(id: string, ifMatch?: string, clave?: string) {
    return this.accion(id, ifMatch, clave, 'anular', {}, async (tx, c) => {
      if (c.status !== 'borrador')
        throw errorCobro(
          'CASH_APP_NOT_DRAFT',
          'Un cobro aplicado no se anula: se revierte',
        );
      return this.guardar(tx, c, { status: 'anulado' });
    });
  }
}
