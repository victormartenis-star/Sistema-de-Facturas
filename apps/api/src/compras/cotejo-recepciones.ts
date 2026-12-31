import { NotFoundException } from '@nestjs/common';
import { and, asc, eq, inArray, isNull, ne, sql } from 'drizzle-orm';
import {
  goodsReceiptLines,
  goodsReceipts,
  invoiceLines,
  invoices,
  purchaseOrderLines,
  purchaseOrders,
  purchaseReceiptMatches,
  type DbOrTx,
  type Invoice,
} from '@erp/db';
import {
  cotejarRecepciones,
  toCents,
  toScaled,
  valorarTramo,
  type CotejoRecepcionesDto,
  type CuadreFacturaDto,
} from '@erp/shared';

type LineaCotejo = CotejoRecepcionesDto['lineas'][number];

export async function cotejoPorRecepcion(
  ex: DbOrTx,
  factura: Pick<Invoice, 'id' | 'companyId' | 'version' | 'status'>,
  obras: string[] | null,
  cuadre: CuadreFacturaDto | null = null,
): Promise<CotejoRecepcionesDto> {
  const { id, companyId } = factura;
  const lineas = await ex
    .select({
      id: invoiceLines.id,
      cantidad: invoiceLines.quantity,
      importe: invoiceLines.baseAmount,
      precioFactura: invoiceLines.unitPrice,
      lineaPedidoId: purchaseOrderLines.id,
      cantidadPedida: purchaseOrderLines.quantity,
      precioPedido: purchaseOrderLines.unitPrice,
      obraId: purchaseOrders.projectId,
    })
    .from(invoiceLines)
    .innerJoin(
      purchaseOrderLines,
      eq(purchaseOrderLines.id, invoiceLines.purchaseOrderLineId),
    )
    .innerJoin(
      purchaseOrders,
      eq(purchaseOrders.id, purchaseOrderLines.orderId),
    )
    .where(
      and(
        eq(invoiceLines.invoiceId, id),
        eq(purchaseOrderLines.companyId, companyId),
        eq(purchaseOrders.companyId, companyId),
      ),
    )
    .orderBy(asc(invoiceLines.sortOrder), asc(invoiceLines.id));
  if (obras !== null && lineas.some((l) => !obras.includes(l.obraId))) {
    throw new NotFoundException({
      code: 'INVOICE_NOT_FOUND',
      message: 'Factura no encontrada',
    });
  }
  const resultado: CotejoRecepcionesDto = {
    facturaId: id,
    version: factura.version,
    bloqueada: cuadre?.bloqueada ?? false,
    aplicado: false,
    motivos:
      cuadre?.lineas.flatMap((l) =>
        l.motivos.map((m) => ({
          ...m,
          lineaPedidoId: l.lineaPedidoId,
        })),
      ) ?? [],
    lineas: [],
  };
  if (lineas.length === 0) return resultado;

  const pedidos = [...new Set(lineas.map((l) => l.lineaPedidoId))];
  if (factura.status !== 'borrador') {
    const registros = await ex
      .select({
        asignacion: purchaseReceiptMatches,
        movimiento: goodsReceiptLines.stockMovementId,
      })
      .from(purchaseReceiptMatches)
      .innerJoin(
        goodsReceiptLines,
        eq(goodsReceiptLines.id, purchaseReceiptMatches.receiptLineId),
      )
      .innerJoin(
        goodsReceipts,
        eq(goodsReceipts.id, goodsReceiptLines.receiptId),
      )
      .where(
        and(
          eq(purchaseReceiptMatches.companyId, companyId),
          inArray(
            purchaseReceiptMatches.invoiceLineId,
            lineas.map((l) => l.id),
          ),
        ),
      )
      .orderBy(
        goodsReceipts.receiptDate,
        goodsReceipts.createdAt,
        goodsReceiptLines.id,
      );
    for (const l of lineas) {
      const asignaciones = registros.filter(
        (r) => r.asignacion.invoiceLineId === l.id,
      );
      if (asignaciones.length === 0) continue;
      resultado.lineas.push(
        detalleLinea(
          l,
          asignaciones.map(({ asignacion: a, movimiento }) => ({
            id: a.receiptLineId,
            cantidad: a.quantityMilli,
            valor: a.receivedCents,
            factura: a.invoiceCents,
            enStock: movimiento !== null,
          })),
        ),
      );
    }
    resultado.aplicado =
      resultado.lineas.length > 0 &&
      ['aprobada', 'pagada'].includes(factura.status);
    return resultado;
  }

  const recepciones = await ex
    .select({
      id: goodsReceiptLines.id,
      linea: goodsReceiptLines.orderLineId,
      cantidad: goodsReceiptLines.quantity,
      valor: goodsReceiptLines.amount,
      movimiento: goodsReceiptLines.stockMovementId,
      exacta: goodsReceipts.exactValuation,
      estado: goodsReceipts.status,
    })
    .from(goodsReceiptLines)
    .innerJoin(goodsReceipts, eq(goodsReceipts.id, goodsReceiptLines.receiptId))
    .where(
      and(
        eq(goodsReceiptLines.companyId, companyId),
        eq(goodsReceipts.companyId, companyId),
        inArray(goodsReceiptLines.orderLineId, pedidos),
      ),
    )
    .orderBy(
      goodsReceipts.receiptDate,
      goodsReceipts.createdAt,
      goodsReceiptLines.id,
    );
  const exactas = new Set(
    recepciones.filter((r) => r.exacta).map((r) => r.linea),
  );
  if (exactas.size === 0) return resultado;

  const consumos = await ex
    .select({
      recibidaId: purchaseReceiptMatches.receiptLineId,
      linea: invoiceLines.purchaseOrderLineId,
      cantidad: sql<string>`sum(${purchaseReceiptMatches.quantityMilli})::text`,
      valor: sql<string>`sum(${purchaseReceiptMatches.receivedCents})::text`,
    })
    .from(purchaseReceiptMatches)
    .innerJoin(
      invoiceLines,
      eq(invoiceLines.id, purchaseReceiptMatches.invoiceLineId),
    )
    .innerJoin(invoices, eq(invoices.id, invoiceLines.invoiceId))
    .where(
      and(
        eq(purchaseReceiptMatches.companyId, companyId),
        eq(invoices.companyId, companyId),
        inArray(invoiceLines.purchaseOrderLineId, [...exactas]),
        inArray(invoices.status, ['aprobada', 'pagada']),
        isNull(invoices.deletedAt),
      ),
    )
    .groupBy(
      purchaseReceiptMatches.receiptLineId,
      invoiceLines.purchaseOrderLineId,
    );
  const historico = await ex
    .select({
      linea: invoiceLines.purchaseOrderLineId,
      cantidad: sql<string>`sum(${invoiceLines.quantity})::text`,
    })
    .from(invoiceLines)
    .innerJoin(invoices, eq(invoices.id, invoiceLines.invoiceId))
    .where(
      and(
        eq(invoices.companyId, companyId),
        inArray(invoiceLines.purchaseOrderLineId, [...exactas]),
        ne(invoices.id, id),
        inArray(invoices.status, ['aprobada', 'pagada']),
        isNull(invoices.deletedAt),
        sql`not exists (select 1 from ${purchaseReceiptMatches}
        where ${purchaseReceiptMatches.invoiceLineId} = ${invoiceLines.id}
        and ${purchaseReceiptMatches.companyId} = ${invoices.companyId})`,
      ),
    )
    .groupBy(invoiceLines.purchaseOrderLineId);
  const pendientesHistoricas = new Map(
    historico.map((h) => [h.linea, toScaled(h.cantidad, 3)]),
  );
  const porRecepcion = new Map(consumos.map((c) => [c.recibidaId, c]));
  const saldos = recepciones
    .filter((r) => r.estado === 'registrada')
    .map((r) => {
      const previo = porRecepcion.get(r.id);
      const cantidad =
        toScaled(r.cantidad, 3) - BigInt(previo?.cantidad ?? '0');
      const valor = toCents(r.valor) - BigInt(previo?.valor ?? '0');
      const anterior = pendientesHistoricas.get(r.linea) ?? 0n;
      const retirar = anterior < cantidad ? anterior : cantidad;
      pendientesHistoricas.set(r.linea, anterior - retirar);
      return {
        id: r.id,
        linea: r.linea,
        cantidad: cantidad - retirar,
        valor:
          retirar === 0n
            ? valor
            : valor - valorarTramo(valor, cantidad, 0n, retirar),
        enStock: r.movimiento !== null,
      };
    });
  const porId = new Map(saldos.map((s) => [s.id, s]));
  for (const l of lineas) {
    if (!exactas.has(l.lineaPedidoId)) continue;
    const r = cotejarRecepciones(
      toScaled(l.cantidad ?? '0', 3),
      toCents(l.importe),
      saldos.filter((s) => s.linea === l.lineaPedidoId),
    );
    for (const a of r.imputaciones) {
      const saldo = porId.get(a.id)!;
      saldo.cantidad -= a.cantidad;
      saldo.valor -= a.valor;
    }
    resultado.lineas.push(detalleLinea(l, r.imputaciones));
    if (r.sinRecepcion > 0n) {
      resultado.bloqueada = true;
      resultado.motivos.push({
        lineaPedidoId: l.lineaPedidoId,
        codigo: 'P2P_MATCH_INSUFFICIENT_RECEIPT',
        detalle:
          'La cantidad facturada supera el saldo físico de las recepciones',
      });
    }
  }
  return resultado;
}

function detalleLinea(
  l: {
    id: string;
    lineaPedidoId: string;
    cantidad: string | null;
    importe: string;
    cantidadPedida: string;
    precioPedido: string;
    precioFactura: string | null;
  },
  imputaciones: ReturnType<typeof cotejarRecepciones>['imputaciones'],
): LineaCotejo {
  const factura = toCents(l.importe);
  const cantidad = toScaled(l.cantidad ?? '0', 3);
  const recibido = imputaciones.reduce((total, a) => total + a.valor, 0n);
  const valorStock = imputaciones.reduce(
    (total, a) => total + (a.enStock ? a.valor : 0n),
    0n,
  );
  const asignada = imputaciones.reduce((total, a) => total + a.cantidad, 0n);
  return {
    lineaFacturaId: l.id,
    lineaPedidoId: l.lineaPedidoId,
    cantidadPedidaMilesimas: toScaled(l.cantidadPedida, 3).toString(),
    precioUnitarioPedido: l.precioPedido,
    precioUnitarioFacturado: l.precioFactura ?? '0.0000',
    cantidadFacturadaMilesimas: cantidad.toString(),
    sinRecepcionMilesimas: (cantidad - asignada).toString(),
    facturaCentimos: factura.toString(),
    recibidoCentimos: recibido.toString(),
    diferenciaCentimos: (factura - recibido).toString(),
    costeDirectoCentimos: (factura - valorStock).toString(),
    valorStockCentimos: valorStock.toString(),
    imputaciones: imputaciones.map((a) => ({
      lineaRecepcionId: a.id,
      cantidadMilesimas: a.cantidad.toString(),
      recibidoCentimos: a.valor.toString(),
      facturaCentimos: a.factura.toString(),
      enStock: a.enStock,
    })),
  };
}

export async function guardarCotejoRecepciones(
  ex: DbOrTx,
  companyId: string,
  dto: CotejoRecepcionesDto,
) {
  const filas = dto.lineas.flatMap((l) =>
    l.imputaciones.map((a) => ({
      companyId,
      invoiceLineId: l.lineaFacturaId,
      receiptLineId: a.lineaRecepcionId,
      quantityMilli: BigInt(a.cantidadMilesimas),
      receivedCents: BigInt(a.recibidoCentimos),
      invoiceCents: BigInt(a.facturaCentimos),
    })),
  );
  if (filas.length > 0) await ex.insert(purchaseReceiptMatches).values(filas);
}
