import { asc, desc, eq, inArray, type SQL } from 'drizzle-orm';
import {
  contacts,
  purchaseOrderLines,
  purchaseOrders,
  serviceEntrySheetLines,
  serviceEntrySheets,
  type DbOrTx,
} from '@erp/db';
import {
  fromCents,
  toCents,
  type EstadoHojaServicio,
  type HojaServicioDto,
} from '@erp/shared';

/**
 * DTO de las hojas de entrada de servicios que cumplen `filtro` (empresa,
 * obras visibles y criterios del llamador), con sus líneas, en una sola
 * pasada (sin N+1). Orden: más recientes primero.
 */
export async function hojasServicioDto(
  ex: DbOrTx,
  filtro: SQL | undefined,
  limite = 200,
): Promise<HojaServicioDto[]> {
  const filas = await ex
    .select({
      h: serviceEntrySheets,
      pedidoNumero: purchaseOrders.orderNumber,
      contactId: purchaseOrders.contactId,
      contactName: contacts.legalName,
    })
    .from(serviceEntrySheets)
    .innerJoin(
      purchaseOrders,
      eq(purchaseOrders.id, serviceEntrySheets.orderId),
    )
    .innerJoin(contacts, eq(contacts.id, purchaseOrders.contactId))
    .where(filtro)
    .orderBy(desc(serviceEntrySheets.createdAt), desc(serviceEntrySheets.seq))
    .limit(limite);
  if (filas.length === 0) return [];
  const lineas = await ex
    .select({
      sheetId: serviceEntrySheetLines.sheetId,
      lineaId: serviceEntrySheetLines.orderLineId,
      cantidad: serviceEntrySheetLines.quantity,
      importe: serviceEntrySheetLines.amount,
      descripcion: purchaseOrderLines.description,
      unidad: purchaseOrderLines.unit,
      precio: purchaseOrderLines.unitPrice,
      lineNo: purchaseOrderLines.lineNo,
    })
    .from(serviceEntrySheetLines)
    .innerJoin(
      purchaseOrderLines,
      eq(purchaseOrderLines.id, serviceEntrySheetLines.orderLineId),
    )
    .where(
      inArray(
        serviceEntrySheetLines.sheetId,
        filas.map((f) => f.h.id),
      ),
    )
    .orderBy(asc(purchaseOrderLines.lineNo));
  return filas.map(({ h, pedidoNumero, contactId, contactName }) => ({
    id: h.id,
    numero: h.number,
    pedidoId: h.orderId,
    pedidoNumero,
    projectId: h.projectId,
    contactId,
    contactName,
    fecha: h.entryDate,
    periodoDesde: h.periodFrom,
    periodoHasta: h.periodTo,
    descripcion: h.description,
    estado: h.status as EstadoHojaServicio,
    importe: fromCents(toCents(h.amount)),
    registradaPor: h.createdBy,
    aceptadaPor: h.acceptedBy,
    aceptadaEn: h.acceptedAt?.toISOString() ?? null,
    motivoRechazo: h.rejectionReason,
    lineas: lineas
      .filter((l) => l.sheetId === h.id)
      .map((l) => ({
        lineaId: l.lineaId,
        descripcion: l.descripcion,
        unidad: l.unidad,
        cantidad: l.cantidad,
        precioUnitario: Number(l.precio),
        importe: fromCents(toCents(l.importe)),
      })),
    version: h.version,
    creadaEn: h.createdAt.toISOString(),
  }));
}
