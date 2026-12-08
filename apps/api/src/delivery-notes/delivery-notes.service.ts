import {
  ConflictException,
  Injectable,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import {
  and,
  desc,
  eq,
  ilike,
  inArray,
  isNull,
  ne,
  or,
  SQL,
  sum,
} from 'drizzle-orm';
import {
  DeliveryNote,
  contacts,
  deliveryNotes,
  projects,
  purchaseOrders,
} from '@erp/db';
import {
  DeliveryNoteCreateInput,
  DeliveryNoteDto,
  DeliveryNoteStatus,
  DeliveryNoteUpdateInput,
  PurchaseOrderStatus,
  deliveryNoteBlockReason,
  deliveryNoteCreateSchema,
  deliveryNoteUpdateSchema,
} from '@erp/shared';
import { AuditService } from '../audit/audit.service';
import { DbOrTx, DbService } from '../db/db.service';
import { PurchaseOrdersService } from '../purchase-orders/purchase-orders.service';

const UNIQUE_VIOLATION = '23505';

type Row = {
  note: DeliveryNote;
  contactName: string;
  projectCode: string | null;
  orderNumber: string | null;
  orderStatus: string | null;
  orderAmount: string | null;
};

function toDto(row: Row, alreadyDelivered?: number | null): DeliveryNoteDto {
  const { note } = row;
  return {
    id: note.id,
    contactId: note.contactId,
    contactName: row.contactName,
    projectId: note.projectId,
    projectCode: row.projectCode,
    phaseId: note.phaseId,
    orderId: note.orderId,
    orderNumber: row.orderNumber,
    blockReason: deliveryNoteBlockReason({
      orderNumber: row.orderNumber,
      orderStatus: row.orderStatus as PurchaseOrderStatus | null,
      orderAmount: row.orderAmount != null ? Number(row.orderAmount) : null,
      alreadyDelivered: alreadyDelivered ?? null,
      noteAmount: Number(note.amount),
    }),
    noteNumber: note.noteNumber,
    noteDate: note.noteDate,
    description: note.description,
    amount: Number(note.amount),
    status: note.status as DeliveryNoteStatus,
    validatedAt: note.validatedAt?.toISOString() ?? null,
    invoiceId: note.invoiceId,
    createdAt: note.createdAt.toISOString(),
    updatedAt: note.updatedAt.toISOString(),
  };
}

@Injectable()
export class DeliveryNotesService {
  constructor(
    private readonly dbs: DbService,
    private readonly orders: PurchaseOrdersService,
    private readonly audit: AuditService,
  ) {}

  /**
   * Listado con filtros. `availableForContact` devuelve solo los albaranes
   * validados y sin factura de ese proveedor: los candidatos al punteado.
   */
  async list(options: {
    search?: string;
    status?: DeliveryNoteStatus;
    contactId?: string;
    availableForContact?: string;
  }): Promise<DeliveryNoteDto[]> {
    const companyId = this.dbs.getCompanyId();
    const allowed = await this.dbs.getObrasAccesibles();
    const filters: SQL[] = [
      eq(deliveryNotes.companyId, companyId),
      isNull(deliveryNotes.deletedAt),
    ];
    if (allowed !== null) {
      if (allowed.length === 0) return [];
      filters.push(inArray(deliveryNotes.projectId, allowed));
    }
    if (options.status) filters.push(eq(deliveryNotes.status, options.status));
    if (options.contactId) {
      filters.push(eq(deliveryNotes.contactId, options.contactId));
    }
    if (options.availableForContact) {
      filters.push(
        eq(deliveryNotes.contactId, options.availableForContact),
        eq(deliveryNotes.status, 'validado'),
        isNull(deliveryNotes.invoiceId),
      );
    }
    if (options.search?.trim()) {
      const term = `%${options.search.trim()}%`;
      filters.push(
        or(
          ilike(deliveryNotes.noteNumber, term),
          ilike(contacts.legalName, term),
        ) as SQL,
      );
    }
    const rows = await this.dbs.db
      .select({
        note: deliveryNotes,
        contactName: contacts.legalName,
        projectCode: projects.code,
        orderNumber: purchaseOrders.orderNumber,
        orderStatus: purchaseOrders.status,
        // En el listado no calculamos alreadyDelivered (costoso con N filas)
        orderAmount: purchaseOrders.amount,
      })
      .from(deliveryNotes)
      .innerJoin(contacts, eq(deliveryNotes.contactId, contacts.id))
      .leftJoin(projects, eq(deliveryNotes.projectId, projects.id))
      .leftJoin(purchaseOrders, eq(deliveryNotes.orderId, purchaseOrders.id))
      .where(and(...filters))
      .orderBy(desc(deliveryNotes.noteDate), desc(deliveryNotes.createdAt));
    return rows.map((r) => toDto(r));
  }

  async create(input: DeliveryNoteCreateInput): Promise<DeliveryNoteDto> {
    const companyId = await this.dbs.getCompanyId();
    const data = deliveryNoteCreateSchema.parse(input);
    try {
      const [row] = await this.dbs.db
        .insert(deliveryNotes)
        .values({
          companyId,
          contactId: data.contactId,
          projectId: data.projectId ?? null,
          phaseId: data.phaseId ?? null,
          orderId: data.orderId ?? null,
          noteNumber: data.noteNumber,
          noteDate: data.noteDate,
          description: data.description ?? null,
          amount: data.amount.toFixed(2),
        })
        .returning();
      if (row.orderId) await this.orders.refreshStatus(row.orderId);
      return this.get(row.id);
    } catch (err) {
      this.rethrowDuplicateNumber(err, data.noteNumber);
    }
  }

  async update(
    id: string,
    input: DeliveryNoteUpdateInput,
  ): Promise<DeliveryNoteDto> {
    const note = await this.find(id);
    if (note.status === 'facturado') {
      throw new ConflictException('No se puede editar un albarán ya facturado');
    }
    const data = deliveryNoteUpdateSchema.parse(input);
    try {
      await this.dbs.db
        .update(deliveryNotes)
        .set({
          ...(data.contactId !== undefined && { contactId: data.contactId }),
          ...(data.projectId !== undefined && {
            projectId: data.projectId ?? null,
          }),
          ...(data.phaseId !== undefined && { phaseId: data.phaseId ?? null }),
          ...(data.orderId !== undefined && { orderId: data.orderId ?? null }),
          ...(data.noteNumber !== undefined && {
            noteNumber: data.noteNumber,
          }),
          ...(data.noteDate !== undefined && { noteDate: data.noteDate }),
          ...(data.description !== undefined && {
            description: data.description ?? null,
          }),
          ...(data.amount !== undefined && {
            amount: data.amount.toFixed(2),
          }),
          updatedAt: new Date(),
        })
        .where(eq(deliveryNotes.id, id));
    } catch (err) {
      this.rethrowDuplicateNumber(err, data.noteNumber ?? '');
    }
    return this.get(id);
  }

  /**
   * El encargado da por bueno el albarán: pasa a "validado".
   *
   * Aquí se aplica la regla de oro del procedimiento de compras: sin número
   * de pedido no hay albarán validado. Es el único punto en el que todavía se
   * puede parar una compra no controlada —antes de que el material se dé por
   * bueno—, y no cuando la factura ya está registrada.
   */
  async validate(id: string): Promise<DeliveryNoteDto> {
    const note = await this.find(id);
    if (note.status !== 'pendiente') {
      throw new ConflictException('Solo se validan albaranes pendientes');
    }

    // Validar el albarán y recalcular el estado del pedido son una sola
    // operación. El pedido se bloquea primero: dos albaranes del mismo
    // pedido validados a la vez se serializan, y el segundo calcula lo ya
    // recibido contando el primero — antes ambos leían el mismo acumulado y
    // entre los dos podían superar el importe pedido sin que saltara el
    // bloqueo de sobre-recepción.
    await this.dbs.db.transaction(async (tx) => {
      if (note.orderId) {
        await tx
          .select({ id: purchaseOrders.id })
          .from(purchaseOrders)
          .where(eq(purchaseOrders.id, note.orderId))
          .for('update');
      }

      const dto = await this.get(id, tx);
      if (dto.blockReason) {
        // 422: la petición es correcta, la regla de negocio no se cumple.
        throw new UnprocessableEntityException(dto.blockReason);
      }

      const validated = await tx
        .update(deliveryNotes)
        .set({
          status: 'validado',
          validatedAt: new Date(),
          updatedAt: new Date(),
        })
        .where(
          and(
            eq(deliveryNotes.id, id),
            eq(deliveryNotes.status, 'pendiente'),
            isNull(deliveryNotes.deletedAt),
          ),
        )
        .returning({ id: deliveryNotes.id });
      if (validated.length === 0) {
        throw new ConflictException('Solo se validan albaranes pendientes');
      }
      if (note.orderId) await this.orders.refreshStatus(note.orderId, tx);
      await this.audit.log(
        {
          entityType: 'delivery_note',
          entityId: id,
          action: 'update',
          oldData: { status: 'pendiente' },
          newData: { status: 'validado', amount: note.amount },
        },
        tx,
      );
    });
    return this.get(id);
  }

  async remove(id: string): Promise<void> {
    const note = await this.find(id);
    if (note.status === 'facturado') {
      throw new ConflictException(
        'No se puede eliminar un albarán facturado: anula antes la factura',
      );
    }
    await this.dbs.db
      .update(deliveryNotes)
      .set({ deletedAt: new Date(), updatedAt: new Date() })
      .where(eq(deliveryNotes.id, id));
  }

  private async get(
    id: string,
    db: DbOrTx = this.dbs.db,
  ): Promise<DeliveryNoteDto> {
    const [row] = await db
      .select({
        note: deliveryNotes,
        contactName: contacts.legalName,
        projectCode: projects.code,
        orderNumber: purchaseOrders.orderNumber,
        orderStatus: purchaseOrders.status,
        orderAmount: purchaseOrders.amount,
      })
      .from(deliveryNotes)
      .innerJoin(contacts, eq(deliveryNotes.contactId, contacts.id))
      .leftJoin(projects, eq(deliveryNotes.projectId, projects.id))
      .leftJoin(purchaseOrders, eq(deliveryNotes.orderId, purchaseOrders.id))
      .where(and(eq(deliveryNotes.id, id), isNull(deliveryNotes.deletedAt)))
      .limit(1);
    if (!row) {
      throw new NotFoundException('Albarán no encontrado');
    }

    // 3-way match banda 1↔2: importe ya recibido en albaranes validados del pedido
    let alreadyDelivered: number | null = null;
    if (row.note.orderId) {
      const [agg] = await db
        .select({ total: sum(deliveryNotes.amount) })
        .from(deliveryNotes)
        .where(
          and(
            eq(deliveryNotes.orderId, row.note.orderId),
            eq(deliveryNotes.status, 'validado'),
            ne(deliveryNotes.id, id),
            isNull(deliveryNotes.deletedAt),
          ),
        );
      alreadyDelivered = Number(agg?.total ?? 0);
    }

    return toDto(row, alreadyDelivered);
  }

  private async find(id: string): Promise<DeliveryNote> {
    const companyId = await this.dbs.getCompanyId();
    const [row] = await this.dbs.db
      .select()
      .from(deliveryNotes)
      .where(
        and(
          eq(deliveryNotes.id, id),
          eq(deliveryNotes.companyId, companyId),
          isNull(deliveryNotes.deletedAt),
        ),
      )
      .limit(1);
    if (!row) {
      throw new NotFoundException('Albarán no encontrado');
    }
    return row;
  }

  private rethrowDuplicateNumber(err: unknown, num: string): never {
    if (
      err instanceof Error &&
      'code' in err &&
      (err as { code?: string }).code === UNIQUE_VIOLATION
    ) {
      throw new ConflictException(
        `Ya existe un albarán con el número "${num}" para ese proveedor`,
      );
    }
    throw err;
  }
}
