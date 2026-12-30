import {
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { and, eq, inArray, isNull, sql, type SQL } from 'drizzle-orm';
import {
  deliveryNotes,
  goodsReceiptLines,
  goodsReceipts,
  invoiceLines,
  invoices,
  purchaseOrderLines,
  purchaseOrders,
  purchaseReceiptMatches,
  serviceEntrySheetLines,
  serviceEntrySheets,
  stockMovements,
  type DbOrTx,
  type ServiceEntrySheet,
  type Tx,
} from '@erp/db';
import {
  ErrorCompras,
  anulacionRecepcionSchema,
  centsToNumeric,
  hojaServicioCreateSchema,
  rechazoSchema,
  sumCents,
  hoyMadrid,
  validarAnulacionRecepcion,
  validarHojaServicioLinea,
  type AnulacionRecepcionInput,
  type HojaServicioCreateInput,
  type HojaServicioDto,
  type HojasServicioQuery,
  type PedidoCompraDetalleDto,
  type RechazoInput,
} from '@erp/shared';
import { AlmacenService } from '../almacen/almacen.service';
import { AprobacionesService } from '../aprobaciones/aprobaciones.service';
import { AuditService } from '../audit/audit.service';
import { cambiarEstado } from '../common/cambiar-estado';
import { usuarioPersistible } from '../common/request-context';
import { incrementarVersion, verificarVersion } from '../common/version';
import { ContabilidadService } from '../contabilidad/contabilidad.service';
import { DbService } from '../db/db.service';
import { PurchaseOrdersService } from '../purchase-orders/purchase-orders.service';
import { ComprasService } from './compras.service';
import { cantidadesPorLinea } from './cuadre';
import { hojasServicioDto } from './hojas-servicio';

/** Códigos de reglas puras que son conflicto de estado (409), no de datos. */
const CONFLICTOS = new Set(['P2P_RECEIPT_INVOICED']);

function regla<T>(fn: () => T): T {
  try {
    return fn();
  } catch (e) {
    if (e instanceof ErrorCompras) {
      const cuerpo = { code: e.codigo, message: e.message };
      throw CONFLICTOS.has(e.codigo)
        ? new ConflictException(cuerpo)
        : new UnprocessableEntityException(cuerpo);
    }
    throw e;
  }
}

const ESTADOS_PEDIDO_VIVO = ['emitido', 'servido_parcial', 'servido'];

/**
 * Compras avanzadas (Fase 13):
 *  - Hoja de entrada de servicios (SAP ML81N / Oracle service receipt): el
 *    jefe de obra registra lo ejecutado de las líneas de servicio o
 *    subcontrata con conformidad previa y administración la acepta o la
 *    rechaza (quien registra no acepta). Solo lo aceptado cuenta como
 *    recibido en el cuadre a tres bandas: la factura no puede superarlo.
 *    Las líneas sin conformidad siguen facturándose contra el pedido.
 *  - Anulación trazable de recepciones (SAP MBST / 102): revierte una
 *    recepción no facturada (almacén con sus lotes o series y contra-asiento
 *    de la entrada), retira su albarán de lo servido y recalcula el estado
 *    del pedido. El comprometido no cambia: solo lo mueve lo facturado.
 */
@Injectable()
export class ComprasAvanzadasService {
  constructor(
    private readonly dbs: DbService,
    private readonly audit: AuditService,
    private readonly compras: ComprasService,
    private readonly pedidos: PurchaseOrdersService,
    private readonly almacen: AlmacenService,
    private readonly contabilidad: ContabilidadService,
    private readonly aprobaciones: AprobacionesService,
  ) {}

  /* ─────────────────── hojas de entrada de servicios ─────────────────── */

  async hojas(q: HojasServicioQuery): Promise<HojaServicioDto[]> {
    const filtro = await this.compras.filtroObras(serviceEntrySheets.projectId);
    if (filtro === null) return [];
    const f: (SQL | undefined)[] = [
      eq(serviceEntrySheets.companyId, this.dbs.getCompanyId()),
      filtro,
    ];
    if (q.projectId) f.push(eq(serviceEntrySheets.projectId, q.projectId));
    if (q.pedidoId) f.push(eq(serviceEntrySheets.orderId, q.pedidoId));
    if (q.estado) f.push(eq(serviceEntrySheets.status, q.estado));
    return hojasServicioDto(this.dbs.db, and(...f));
  }

  async hoja(id: string): Promise<HojaServicioDto> {
    const h = await this.cargarHoja(this.dbs.db, id);
    const [dto] = await hojasServicioDto(
      this.dbs.db,
      eq(serviceEntrySheets.id, h.id),
    );
    return dto;
  }

  private async cargarHoja(
    ex: DbOrTx,
    id: string,
    bloquear = false,
  ): Promise<ServiceEntrySheet> {
    const q = ex
      .select()
      .from(serviceEntrySheets)
      .where(
        and(
          eq(serviceEntrySheets.id, id),
          eq(serviceEntrySheets.companyId, this.dbs.getCompanyId()),
        ),
      );
    const [h] = bloquear ? await q.for('update') : await q;
    if (!h) {
      throw new NotFoundException({
        code: 'P2P_SES_NOT_FOUND',
        message: 'Hoja de entrada de servicios no encontrada',
      });
    }
    // 404 (no 403) si la obra no es accesible: no se revela su existencia.
    try {
      await this.compras.obra(ex, h.projectId);
    } catch {
      throw new NotFoundException({
        code: 'P2P_SES_NOT_FOUND',
        message: 'Hoja de entrada de servicios no encontrada',
      });
    }
    return h;
  }

  /** Registra una hoja de servicios pendiente de conformidad. */
  async crearHoja(
    pedidoId: string,
    input: HojaServicioCreateInput,
  ): Promise<HojaServicioDto> {
    const d = hojaServicioCreateSchema.parse(input);
    if (d.fecha > hoyMadrid()) {
      throw new UnprocessableEntityException({
        code: 'P2P_SES_INVALID',
        message: 'La fecha de la hoja de servicios no puede ser futura',
      });
    }
    const companyId = this.dbs.getCompanyId();
    const id = await this.dbs.db.transaction(async (tx) => {
      await this.pedidos.bloquearPedidos(tx, [pedidoId]);
      const po = await this.compras.cargarPedido(tx, pedidoId);
      if (!ESTADOS_PEDIDO_VIVO.includes(po.status)) {
        throw new ConflictException({
          code: 'P2P_ORDER_NOT_RECEIVABLE',
          message: `El pedido ${po.orderNumber} está ${po.status}: no admite hojas de servicio`,
        });
      }
      const lineas = await tx
        .select()
        .from(purchaseOrderLines)
        .where(eq(purchaseOrderLines.orderId, po.id));
      const porId = new Map(lineas.map((l) => [l.id, l]));
      const cant = await cantidadesPorLinea(
        tx,
        lineas.map((l) => l.id),
      );
      const vistas = new Set<string>();
      const conformadas = d.lineas.map((x) => {
        const l = porId.get(x.lineaId);
        if (!l || vistas.has(x.lineaId)) {
          throw new UnprocessableEntityException({
            code: 'P2P_LINE_NOT_FOUND',
            message: 'Alguna línea no es del pedido o está repetida en la hoja',
          });
        }
        vistas.add(x.lineaId);
        if (!l.requiresServiceEntry) {
          throw new UnprocessableEntityException({
            code: 'P2P_LINE_NOT_SERVICE_ENTRY',
            message: `La línea ${l.lineNo} (${l.description}) no exige hoja de entrada de servicios`,
          });
        }
        const q = cant.get(l.id)!;
        const importe = regla(() =>
          validarHojaServicioLinea({
            cantidadPedida: l.quantity,
            aceptadaPrevia: q.conformada,
            pendientePrevia: q.conformidadPendiente,
            cantidad: x.cantidad,
            precioUnitario: l.unitPrice,
          }),
        );
        return { x, l, importe };
      });
      const [u] = await tx
        .select({
          seq: sql<number>`coalesce(max(${serviceEntrySheets.seq}), 0)`,
        })
        .from(serviceEntrySheets)
        .where(eq(serviceEntrySheets.orderId, po.id));
      const seq = Number(u?.seq ?? 0) + 1;
      const total = sumCents(conformadas.map((c) => c.importe));
      const [h] = await tx
        .insert(serviceEntrySheets)
        .values({
          companyId,
          orderId: po.id,
          projectId: po.projectId,
          seq,
          number: `${po.orderNumber}-HES-${String(seq).padStart(3, '0')}`,
          entryDate: d.fecha,
          periodFrom: d.periodoDesde ?? null,
          periodTo: d.periodoHasta ?? null,
          description: d.descripcion ?? null,
          amount: centsToNumeric(total),
          createdBy: usuarioPersistible(),
        })
        .returning();
      await tx.insert(serviceEntrySheetLines).values(
        conformadas.map((c) => ({
          companyId,
          sheetId: h.id,
          orderLineId: c.l.id,
          quantity: c.x.cantidad.toFixed(3),
          amount: centsToNumeric(c.importe),
        })),
      );
      await this.audit.registrar(tx, {
        entityType: 'service_entry_sheet',
        entityId: h.id,
        action: 'create',
        newData: {
          ...h,
          lineas: conformadas.map((c) => ({
            lineaId: c.l.id,
            cantidad: c.x.cantidad,
            importe: centsToNumeric(c.importe),
          })),
        },
      });
      // Fase 22: umbral P2P de la empresa para la conformidad de servicios.
      await this.aprobaciones.solicitarSiProcede(
        tx,
        'hoja_servicio',
        h.id,
        'Hoja de servicios registrada (umbral P2P)',
      );
      return h.id;
    });
    return this.hoja(id);
  }

  /** Bloqueo pedido → hoja (mismo orden que el alta) y comprobaciones comunes. */
  private async bloquearHoja(tx: Tx, id: string, version: number | undefined) {
    const previa = await this.cargarHoja(tx, id);
    await this.pedidos.bloquearPedidos(tx, [previa.orderId]);
    const h = await this.cargarHoja(tx, id, true);
    verificarVersion(h.version, version);
    if (h.status !== 'pendiente') {
      throw new ConflictException({
        code: 'P2P_SES_NOT_PENDING',
        message: `La hoja ${h.number} está ${h.status}: solo se conforma o rechaza una hoja pendiente`,
      });
    }
    return h;
  }

  /**
   * Acepta (conforma) la hoja: desde ahora su cantidad es facturable.
   * Segregación de funciones: quien la registró no la acepta. Se revalida
   * contra lo ya aceptado (lo pendiente de otras hojas no bloquea).
   */
  async aceptarHoja(
    id: string,
    version: number | undefined,
  ): Promise<HojaServicioDto> {
    const usuario = usuarioPersistible();
    await this.dbs.db.transaction(async (tx) => {
      const h = await this.bloquearHoja(tx, id, version);
      if (usuario && h.createdBy === usuario) {
        throw new ForbiddenException({
          code: 'P2P_SES_SOD_SELF_ACCEPTANCE',
          message:
            'Quien registra la hoja de servicios no puede aceptarla (segregación de funciones)',
        });
      }
      const lineas = await tx
        .select({ s: serviceEntrySheetLines, l: purchaseOrderLines })
        .from(serviceEntrySheetLines)
        .innerJoin(
          purchaseOrderLines,
          eq(purchaseOrderLines.id, serviceEntrySheetLines.orderLineId),
        )
        .where(eq(serviceEntrySheetLines.sheetId, h.id));
      const cant = await cantidadesPorLinea(
        tx,
        lineas.map((x) => x.l.id),
      );
      for (const { s, l } of lineas) {
        regla(() =>
          validarHojaServicioLinea({
            cantidadPedida: l.quantity,
            aceptadaPrevia: cant.get(l.id)!.conformada,
            pendientePrevia: 0,
            cantidad: s.quantity,
            precioUnitario: l.unitPrice,
          }),
        );
      }
      // Fase 22: si la hoja alcanza un umbral P2P, su aprobación es previa a
      // la conformidad (409 APPROVAL_REQUIRED / PENDING / REJECTED).
      await this.aprobaciones.exigir(tx, 'hoja_servicio', h.id);
      const extra = { acceptedBy: usuario, acceptedAt: new Date() };
      await cambiarEstado(
        tx,
        serviceEntrySheets,
        'service_entry_sheet',
        h.id,
        'pendiente',
        'aceptada',
        extra,
        h.version,
      );
      // Lo aceptado cuenta ya como servido: el estado del pedido lo refleja.
      await this.pedidos.refreshStatus(h.orderId, tx);
      await this.audit.registrar(tx, {
        entityType: 'service_entry_sheet',
        entityId: h.id,
        action: 'update',
        oldData: { status: 'pendiente', acceptedBy: null, acceptedAt: null },
        newData: { status: 'aceptada', ...extra },
        meta: { pedidoId: h.orderId, projectId: h.projectId },
      });
    });
    return this.hoja(id);
  }

  async rechazarHoja(
    id: string,
    input: RechazoInput,
    version: number | undefined,
  ): Promise<HojaServicioDto> {
    const { motivo } = rechazoSchema.parse(input);
    await this.dbs.db.transaction(async (tx) => {
      const h = await this.bloquearHoja(tx, id, version);
      await cambiarEstado(
        tx,
        serviceEntrySheets,
        'service_entry_sheet',
        h.id,
        'pendiente',
        'rechazada',
        { rejectionReason: motivo },
        h.version,
      );
      // Una aprobación por umbral viva deja de tener objeto (Fase 22).
      await this.aprobaciones.invalidarSiProcede(tx, {
        operacion: 'hoja_servicio',
        entidadId: h.id,
        importeNuevo: h.amount,
        motivo: `Hoja rechazada: ${motivo}`,
        forzar: true,
      });
      await this.audit.registrar(tx, {
        entityType: 'service_entry_sheet',
        entityId: h.id,
        action: 'update',
        oldData: { status: 'pendiente', rejectionReason: null },
        newData: { status: 'rechazada', rejectionReason: motivo },
      });
    });
    return this.hoja(id);
  }

  /* ─────────────────────── anulación de recepciones ─────────────────────── */

  /**
   * Anula una recepción no facturada: valida que lo facturado de cada línea
   * siga cubierto, revierte la entrada en almacén (lotes o series exactos y
   * contra-asiento a la fecha de anulación, con el período abierto), marca
   * la recepción como anulada (sin borrarla), retira su albarán de lo
   * servido y recalcula el estado del pedido. Todo en una transacción con el
   * pedido bloqueado. Con el albarán ya facturado: 409 P2P_RECEIPT_INVOICED
   * (abono o regularización antes).
   */
  async anularRecepcion(
    id: string,
    input: AnulacionRecepcionInput,
    version: number | undefined,
  ): Promise<PedidoCompraDetalleDto> {
    const d = anulacionRecepcionSchema.parse(input);
    const fecha = d.fecha ?? hoyMadrid();
    const companyId = this.dbs.getCompanyId();
    const noEncontrada = () =>
      new NotFoundException({
        code: 'P2P_RECEIPT_NOT_FOUND',
        message: 'Recepción no encontrada',
      });
    const [previa] = await this.dbs.db
      .select({ orderId: goodsReceipts.orderId })
      .from(goodsReceipts)
      .where(
        and(eq(goodsReceipts.id, id), eq(goodsReceipts.companyId, companyId)),
      );
    if (!previa) throw noEncontrada();
    try {
      await this.compras.cargarPedido(this.dbs.db, previa.orderId);
    } catch {
      throw noEncontrada();
    }
    await this.dbs.db.transaction(async (tx) => {
      await this.pedidos.bloquearPedidos(tx, [previa.orderId]);
      const po = await this.compras.cargarPedido(tx, previa.orderId);
      const [gr] = await tx
        .select()
        .from(goodsReceipts)
        .where(eq(goodsReceipts.id, id))
        .for('update');
      if (!gr || gr.orderId !== po.id) throw noEncontrada();
      verificarVersion(gr.version, version);
      if (!ESTADOS_PEDIDO_VIVO.includes(po.status)) {
        throw new ConflictException({
          code: 'P2P_ORDER_NOT_RECEIVABLE',
          message: `El pedido ${po.orderNumber} está ${po.status}: no admite cambios en sus recepciones`,
        });
      }
      if (gr.status !== 'registrada') {
        throw new ConflictException({
          code: 'P2P_RECEIPT_ALREADY_CANCELLED',
          message: 'La recepción ya está anulada',
        });
      }
      if (fecha < gr.receiptDate || fecha > hoyMadrid()) {
        throw new UnprocessableEntityException({
          code: 'P2P_RECEIPT_INVALID',
          message: `La fecha de anulación debe estar entre la de la recepción (${gr.receiptDate}) y hoy`,
        });
      }
      const [dn] = await tx
        .select()
        .from(deliveryNotes)
        .where(eq(deliveryNotes.id, gr.deliveryNoteId))
        .for('update');
      if (dn && (dn.invoiceId || dn.status === 'facturado')) {
        throw new ConflictException({
          code: 'P2P_RECEIPT_INVOICED',
          message: `El albarán ${dn.noteNumber} ya está facturado: registra antes un abono o una regularización`,
        });
      }
      const lineas = await tx
        .select({ g: goodsReceiptLines, l: purchaseOrderLines })
        .from(goodsReceiptLines)
        .innerJoin(
          purchaseOrderLines,
          eq(purchaseOrderLines.id, goodsReceiptLines.orderLineId),
        )
        .where(eq(goodsReceiptLines.receiptId, gr.id));
      const [cotejada] = await tx
        .select({ id: goodsReceiptLines.id })
        .from(goodsReceiptLines)
        .innerJoin(
          purchaseReceiptMatches,
          eq(purchaseReceiptMatches.receiptLineId, goodsReceiptLines.id),
        )
        .innerJoin(
          invoiceLines,
          eq(invoiceLines.id, purchaseReceiptMatches.invoiceLineId),
        )
        .innerJoin(invoices, eq(invoices.id, invoiceLines.invoiceId))
        .where(
          and(
            eq(goodsReceiptLines.receiptId, gr.id),
            eq(purchaseReceiptMatches.companyId, companyId),
            eq(invoices.companyId, companyId),
            inArray(invoices.status, ['aprobada', 'pagada']),
            isNull(invoices.deletedAt),
          ),
        )
        .limit(1);
      if (cotejada) {
        throw new ConflictException({
          code: 'P2P_RECEIPT_INVOICED',
          message:
            'La recepción respalda una factura vigente en el cotejo a tres bandas',
        });
      }
      const cant = await cantidadesPorLinea(
        tx,
        lineas.map((x) => x.l.id),
      );
      const tras = regla(() =>
        validarAnulacionRecepcion(
          lineas.map(({ g, l }) => ({
            lineaPedidoId: l.id,
            recibidaTotal: cant.get(l.id)!.recibida,
            cantidadAnulada: g.quantity,
            facturada: cant.get(l.id)!.facturada,
            exigeRecepcion: l.requiresReceipt,
          })),
        ),
      );
      // El período de la fecha de anulación debe estar abierto aunque no
      // haya material de stock (la reversión de almacén lo vuelve a exigir).
      await this.contabilidad.exigirPeriodoAbiertoEnTx(tx, companyId, fecha);
      const conStock = lineas.filter((x) => x.g.stockMovementId);
      const movimientos = conStock.length
        ? await tx
            .select({ id: stockMovements.id, art: stockMovements.articleId })
            .from(stockMovements)
            .where(
              inArray(
                stockMovements.id,
                conStock.map((x) => x.g.stockMovementId!),
              ),
            )
        : [];
      // Mismo orden de bloqueo de saldos que la entrada (por artículo).
      const inversos: { original: string; inverso: string }[] = [];
      for (const m of [...movimientos].sort((a, b) =>
        a.art.localeCompare(b.art),
      )) {
        inversos.push({
          original: m.id,
          inverso: await this.almacen.anularEntradaEnTx(tx, companyId, {
            movimientoId: m.id,
            fecha,
            motivo: `${po.orderNumber} · ${d.motivo}`,
          }),
        });
      }
      const extra = {
        cancelledAt: new Date(),
        cancelledBy: usuarioPersistible(),
        cancellationDate: fecha,
        cancellationReason: d.motivo,
      };
      await cambiarEstado(
        tx,
        goodsReceipts,
        'goods_receipt',
        gr.id,
        'registrada',
        'anulada',
        extra,
        gr.version,
      );
      await this.audit.registrar(tx, {
        entityType: 'goods_receipt',
        entityId: gr.id,
        action: 'update',
        oldData: { status: 'registrada' },
        newData: {
          status: 'anulada',
          ...extra,
          lineas: tras,
          movimientosInversos: inversos,
        },
      });
      if (dn && !dn.deletedAt) {
        await tx
          .update(deliveryNotes)
          .set({
            deletedAt: new Date(),
            updatedAt: new Date(),
            version: incrementarVersion(deliveryNotes),
          })
          .where(eq(deliveryNotes.id, dn.id));
        await this.audit.registrar(tx, {
          entityType: 'delivery_note',
          entityId: dn.id,
          action: 'delete',
          oldData: dn,
          meta: {
            accion: 'anulacion_recepcion',
            recepcionId: gr.id,
            motivo: d.motivo,
          },
        });
      }
      await this.pedidos.refreshStatus(po.id, tx);
      const [ahora] = await tx
        .select({
          status: purchaseOrders.status,
          version: purchaseOrders.version,
        })
        .from(purchaseOrders)
        .where(eq(purchaseOrders.id, po.id));
      if (ahora.version === po.version) {
        await tx
          .update(purchaseOrders)
          .set({
            version: incrementarVersion(purchaseOrders),
            updatedAt: new Date(),
          })
          .where(eq(purchaseOrders.id, po.id));
        ahora.version += 1;
      }
      await this.audit.registrar(tx, {
        entityType: 'purchase_order',
        entityId: po.id,
        action: 'update',
        oldData: { status: po.status, version: po.version },
        newData: ahora,
      });
    });
    return this.compras.pedido(previa.orderId);
  }
}
