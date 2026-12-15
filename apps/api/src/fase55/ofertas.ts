import {
  ConflictException,
  ForbiddenException,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { and, desc, eq, isNull, sql } from 'drizzle-orm';
import {
  earlyPaymentOffers as ofertas,
  invoices,
  paymentMilestones,
  type Tx,
} from '@erp/db';
import {
  simularProntoPago,
  toCents,
  type DecisionOfertaInput,
  type OfertaProntoPagoInput,
  type OfertasProntoPagoQuery,
} from '@erp/shared';
import { conflictoVersion } from '../common/version';
import { fraccionesFactura, identificar, type Ambito55 } from './ambito';

type Oferta = typeof ofertas.$inferSelect;
function calcular(
  nominal: bigint,
  vencimiento: string,
  p: Omit<OfertaProntoPagoInput, 'vencimientoId'>,
) {
  try {
    return simularProntoPago({
      nominalCentimos: nominal,
      fechaPago: p.fechaPago,
      fechaVencimiento: vencimiento,
      descuentoBps: BigInt(p.descuentoBps),
      costeFinanciacionBps: BigInt(p.costeFinanciacionBps),
    });
  } catch (e) {
    if (!(e instanceof RangeError)) throw e;
    throw new UnprocessableEntityException({
      code: 'EARLY_PAYMENT_INVALID',
      message: e.message,
    });
  }
}
function dtoOferta(o: Oferta) {
  const condiciones = {
    fechaPago: o.paymentDate,
    descuentoBps: o.discountBps,
    costeFinanciacionBps: o.financingBps,
  };
  return {
    id: o.id,
    terceroId: o.contactId,
    facturaId: o.invoiceId,
    vencimientoId: o.milestoneId,
    version: o.version,
    estado: o.status,
    creadaPor: o.createdBy,
    revisadaPor: o.reviewedBy,
    fechaRevision: o.reviewedAt,
    nominalCentimos: o.nominalCents,
    fechaVencimiento: o.dueDate,
    ...condiciones,
    simulacion: calcular(o.nominalCents, o.dueDate, condiciones),
  };
}

export async function listarOfertas(
  tx: Tx,
  a: Ambito55,
  q: OfertasProntoPagoQuery,
) {
  const filas = await tx
    .select()
    .from(ofertas)
    .where(
      and(
        eq(ofertas.companyId, a.companyId),
        q.terceroId ? eq(ofertas.contactId, q.terceroId) : undefined,
        q.estado ? eq(ofertas.status, q.estado) : undefined,
        // La oferta es indivisible. No se muestra un nominal mixto a una sola obra.
        a.obra || a.centro
          ? sql`exists(select 1 from invoices i
      join lateral (${fraccionesFactura(a)}) f on true
      where i.company_id=${a.companyId} and i.id=${ofertas.invoiceId} and i.contact_id=${ofertas.contactId}
      group by i.id having bool_and(f.visible))`
          : undefined,
      ),
    )
    .orderBy(desc(ofertas.createdAt), ofertas.id);
  return identificar(
    tx,
    a.companyId,
    filas.map((fila) => ({ moneda: a.moneda, ...dtoOferta(fila) })),
  );
}

const noDisponible = () =>
  new ConflictException({
    code: 'EARLY_PAYMENT_UNAVAILABLE',
    message: 'El vencimiento no es pagable o su pendiente ha cambiado',
  });

// Mismo orden que tesorería. El nominal se obtiene bajo bloqueo y se vuelve
// a comprobar al aceptar. Esta operación nunca genera una liquidación.
async function deuda(tx: Tx, companyId: string, id: string) {
  const [factura] = await tx
    .select({
      id: invoices.id,
      contactId: invoices.contactId,
      kind: invoices.kind,
      status: invoices.status,
      issueDate: invoices.issueDate,
      rectifica: invoices.rectifiesInvoiceId,
    })
    .from(invoices)
    .innerJoin(
      paymentMilestones,
      and(
        eq(paymentMilestones.invoiceId, invoices.id),
        eq(paymentMilestones.companyId, invoices.companyId),
      ),
    )
    .where(
      and(
        eq(invoices.companyId, companyId),
        isNull(invoices.deletedAt),
        eq(paymentMilestones.id, id),
      ),
    )
    .for('no key update', { of: invoices });
  if (!factura)
    throw new NotFoundException({
      code: 'MILESTONE_NOT_FOUND',
      message: 'Vencimiento no encontrado',
    });
  const [v] = await tx
    .select()
    .from(paymentMilestones)
    .where(
      and(
        eq(paymentMilestones.companyId, companyId),
        eq(paymentMilestones.invoiceId, factura.id),
        eq(paymentMilestones.id, id),
      ),
    )
    .for('no key update');
  if (
    !v ||
    factura.kind !== 'compra' ||
    factura.status !== 'aprobada' ||
    factura.rectifica ||
    v.direction !== 'pago' ||
    v.kind !== 'ordinario' ||
    v.status !== 'previsto'
  )
    throw noDisponible();
  const nominal = toCents(v.amount) - toCents(v.settledAmount);
  if (nominal <= 0n) throw noDisponible();
  const { rows } = await tx.execute<{ bloqueado: boolean }>(sql`select
    (c.blocked_at is not null or exists(select 1 from supplier_payment_holds h
      where h.company_id=c.company_id and h.contact_id=c.id and h.status='activo'
        and (h.invoice_id is null or h.invoice_id=${factura.id})
        and (h.project_id is null or exists(select 1 from invoice_lines il
          where il.invoice_id=${factura.id} and il.project_id=h.project_id)))
      or exists(select 1 from sepa_remittance_items ri where ri.company_id=c.company_id
        and ri.milestone_id=${id} and ri.status='incluida')
      or exists(select 1 from payment_proposal_lines pl join payment_proposals p
        on p.company_id=pl.company_id and p.id=pl.proposal_id
        where pl.company_id=c.company_id and pl.milestone_id=${id} and pl.included
          and p.status in ('borrador','aprobada'))) as bloqueado
    from contacts c where c.company_id=${companyId} and c.id=${factura.contactId}
      and c.kind in ('proveedor','ambos') and c.deleted_at is null for no key update of c`);
  if (!rows[0] || rows[0].bloqueado) throw noDisponible();
  return { factura, nominal, vencimiento: v.dueDate };
}

export async function crearOferta(
  tx: Tx,
  companyId: string,
  userId: string,
  d: OfertaProntoPagoInput,
) {
  const { factura, nominal, vencimiento } = await deuda(
    tx,
    companyId,
    d.vencimientoId,
  );
  if (d.fechaPago < factura.issueDate)
    throw new UnprocessableEntityException({
      code: 'EARLY_PAYMENT_INVALID',
      message: 'El pago no puede preceder a la factura',
    });
  calcular(nominal, vencimiento, d);
  const [row] = await tx
    .insert(ofertas)
    .values({
      companyId,
      createdBy: userId,
      contactId: factura.contactId,
      invoiceId: factura.id,
      milestoneId: d.vencimientoId,
      nominalCents: nominal,
      dueDate: vencimiento,
      paymentDate: d.fechaPago,
      discountBps: d.descuentoBps,
      financingBps: d.costeFinanciacionBps,
    })
    .onConflictDoNothing()
    .returning();
  if (!row)
    throw new ConflictException({
      code: 'EARLY_PAYMENT_EXISTS',
      message: 'El vencimiento ya tiene una oferta activa',
    });
  return { respuesta: dtoOferta(row) };
}

export async function decidirOferta(
  tx: Tx,
  companyId: string,
  userId: string,
  id: string,
  version: number,
  d: DecisionOfertaInput,
) {
  const [o] = await tx
    .select()
    .from(ofertas)
    .where(and(eq(ofertas.companyId, companyId), eq(ofertas.id, id)))
    .for('no key update');
  if (!o)
    throw new NotFoundException({
      code: 'EARLY_PAYMENT_NOT_FOUND',
      message: 'Oferta no encontrada',
    });
  if (o.version !== version) throw conflictoVersion(o.version);
  if (
    o.status !== 'propuesta' &&
    !(o.status === 'aceptada' && d.estado === 'anulada')
  )
    throw new ConflictException({
      code: 'EARLY_PAYMENT_STATE',
      message: 'Estado de oferta incompatible con la decisión',
    });
  if (d.estado === 'aceptada') {
    if (o.createdBy === userId)
      throw new ForbiddenException({
        code: 'SOD_CONFLICT',
        message: 'Otra persona debe aceptar la oferta',
      });
    const actual = await deuda(tx, companyId, o.milestoneId);
    if (
      actual.nominal !== o.nominalCents ||
      actual.vencimiento !== o.dueDate ||
      actual.factura.id !== o.invoiceId ||
      actual.factura.contactId !== o.contactId
    )
      throw noDisponible();
  }
  const [nuevo] = await tx
    .update(ofertas)
    .set({
      status: d.estado,
      reviewedBy: userId,
      reviewedAt: new Date(),
      version: version + 1,
    })
    .where(
      and(
        eq(ofertas.companyId, companyId),
        eq(ofertas.id, id),
        eq(ofertas.version, version),
      ),
    )
    .returning();
  return { respuesta: dtoOferta(nuevo), anterior: dtoOferta(o) };
}
