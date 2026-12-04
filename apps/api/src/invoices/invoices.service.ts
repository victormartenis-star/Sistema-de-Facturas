import {
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  and,
  asc,
  desc,
  eq,
  gte,
  lte,
  ilike,
  inArray,
  isNull,
  or,
  SQL,
  sql,
} from 'drizzle-orm';
import {
  Contact,
  Invoice,
  certifications,
  contacts,
  deliveryNotes,
  invoiceLines,
  invoiceSeries,
  invoices,
  paymentMilestones,
  projectPhases,
  projects,
} from '@erp/db';
import {
  InvoiceCreateInput,
  InvoiceDto,
  InvoiceKind,
  InvoiceLineDto,
  InvoiceStatus,
  amountsMatch,
  computeInvoiceAmounts,
  hasAllowedProject,
  invoiceCreateSchema,
  invoiceUpdateSchema,
  InvoiceUpdateInput,
  InvoiceRectifyInput,
  ResumenFiscalDto,
  ResumenFiscalQuery,
  computeResumenFiscal,
  PREFIJO_PROVISIONAL,
  SERIES_FACTURA,
  SerieFactura,
  assertTransicionFactura,
  ejercicioDe,
  formatearNumeroFactura,
  invoiceRectifySchema,
  puedeRectificar,
  payableAmount,
  planMilestones,
  sumAmounts,
  todayIso,
} from '@erp/shared';
import { randomUUID } from 'node:crypto';
import { ComplianceService } from '../compliance/compliance.service';
import { ProveedoresService } from '../modules/proveedores/proveedores.service';
import { AuditService } from '../audit/audit.service';
import { DbOrTx, DbService, Tx } from '../db/db.service';

const UNIQUE_VIOLATION = '23505';

/** Número temporal de un borrador de venta, hasta que la serie le asigne el suyo. */
function numeroProvisional(): string {
  return `${PREFIJO_PROVISIONAL}${randomUUID().slice(0, 8)}`;
}

@Injectable()
export class InvoicesService {
  constructor(
    private readonly dbs: DbService,
    private readonly compliance: ComplianceService,
    private readonly proveedores: ProveedoresService,
    private readonly audit: AuditService,
  ) {}

  async list(
    kind?: InvoiceKind,
    status?: InvoiceStatus,
    search?: string,
  ): Promise<InvoiceDto[]> {
    const companyId = await this.dbs.getCompanyId();
    const allowed = await this.dbs.getObrasAccesibles();
    const filters: SQL[] = [
      eq(invoices.companyId, companyId),
      isNull(invoices.deletedAt),
    ];
    if (allowed !== null) {
      // Rol obra: solo facturas con alguna línea imputada a sus obras. Las
      // facturas sin ninguna línea de obra (gasto general de empresa) quedan
      // fuera, igual que en `hasAllowedProject`.
      if (allowed.length === 0) return [];
      const invoiceIds = await this.invoiceIdsForProjects(allowed);
      if (invoiceIds.length === 0) return [];
      filters.push(inArray(invoices.id, invoiceIds));
    }
    if (kind) filters.push(eq(invoices.kind, kind));
    if (status) filters.push(eq(invoices.status, status));
    if (search?.trim()) {
      const term = `%${search.trim()}%`;
      filters.push(
        or(
          ilike(invoices.invoiceNumber, term),
          ilike(contacts.legalName, term),
        ) as SQL,
      );
    }
    const rows = await this.dbs.db
      .select({ invoice: invoices, contactName: contacts.legalName })
      .from(invoices)
      .innerJoin(contacts, eq(invoices.contactId, contacts.id))
      .where(and(...filters))
      .orderBy(desc(invoices.issueDate), desc(invoices.createdAt));
    return this.toDtos(rows);
  }

  async get(id: string): Promise<InvoiceDto> {
    const row = await this.findWithContact(id);
    const [dto] = await this.toDtos([row]);
    return dto;
  }

  async create(input: InvoiceCreateInput): Promise<InvoiceDto> {
    const invoiceId = await this.dbs.db.transaction((tx) =>
      this.createInTx(tx, input),
    );
    return this.get(invoiceId);
  }

  /**
   * Alta de factura dentro de una transacción ajena. La usa
   * `CertificationsService.invoice()` para que crear la factura, aprobarla y
   * marcar la certificación sean una sola operación atómica.
   */
  async createInTx(tx: Tx, input: InvoiceCreateInput): Promise<string> {
    const companyId = await this.dbs.getCompanyId();
    const data = invoiceCreateSchema.parse(input);
    await this.findContact(data.contactId);
    const allowed = await this.dbs.getObrasAccesibles();
    if (
      allowed !== null &&
      !hasAllowedProject(
        allowed,
        data.lines.map((l) => l.projectId ?? null),
      )
    ) {
      // Mismo criterio que `findWithContact`: sin esto, la factura se crea
      // igual (companyId es válido) pero queda huérfana — invisible para el
      // propio usuario `obra` que la creó, porque ninguna de sus líneas
      // pertenece a una obra a la que tiene acceso.
      throw new NotFoundException('Obra no encontrada');
    }
    const amounts = computeInvoiceAmounts(
      data.lines,
      data.isp,
      data.retentionPct,
    );

    let row: Invoice;
    try {
      [row] = await tx
        .insert(invoices)
        .values({
          companyId,
          kind: data.kind,
          contactId: data.contactId,
          invoiceNumber: data.invoiceNumber ?? numeroProvisional(),
          // Venta sin número: lo asigna la serie al emitir (`approveInTx`)
          numeracionAutomatica: data.kind === 'venta' && !data.invoiceNumber,
          issueDate: data.issueDate,
          dueDate: data.dueDate ?? null,
          baseAmount: amounts.baseAmount.toFixed(2),
          vatAmount: amounts.vatAmount.toFixed(2),
          totalAmount: amounts.totalAmount.toFixed(2),
          isp: data.isp,
          retentionPct: data.retentionPct.toFixed(2),
          retentionAmount: amounts.retentionAmount.toFixed(2),
          retentionReleaseDate: data.retentionReleaseDate ?? null,
          notes: data.notes ?? null,
        })
        .returning();
    } catch (err) {
      this.rethrowDuplicateNumber(err, data.invoiceNumber ?? '');
    }
    await tx.insert(invoiceLines).values(
      data.lines.map((l, i) => ({
        invoiceId: row.id,
        description: l.description,
        baseAmount: l.baseAmount.toFixed(2),
        vatPct: l.vatPct.toFixed(2),
        projectId: l.projectId ?? null,
        phaseId: l.phaseId ?? null,
        categoryId: l.categoryId ?? null,
        sortOrder: i,
      })),
    );
    if (data.kind === 'compra' && data.deliveryNoteIds.length > 0) {
      await this.linkDeliveryNotes(
        tx,
        row.id,
        data.contactId,
        data.deliveryNoteIds,
      );
    }
    await this.audit.log(
      {
        entityType: 'invoice',
        entityId: row.id,
        action: 'create',
        newData: {
          invoiceId: row.id,
          kind: row.kind,
          status: row.status,
          invoiceNumber: row.invoiceNumber,
          totalAmount: row.totalAmount,
        },
      },
      tx,
    );
    return row.id;
  }

  /** Solo se puede editar una factura en borrador. */
  async update(id: string, input: InvoiceUpdateInput): Promise<InvoiceDto> {
    const { invoice } = await this.findWithContact(id);
    if (invoice.status !== 'borrador') {
      throw new ConflictException(
        'Solo se pueden editar facturas en borrador; anúlala si necesitas corregirla',
      );
    }
    const data = invoiceUpdateSchema.parse(input);

    const lines =
      data.lines ??
      (await this.loadLines([id])).map((l) => ({
        description: l.description,
        baseAmount: l.baseAmount,
        vatPct: l.vatPct,
        projectId: l.projectId,
        phaseId: l.phaseId,
        categoryId: l.categoryId,
      }));
    const isp = data.isp ?? invoice.isp;
    const retentionPct = data.retentionPct ?? Number(invoice.retentionPct);
    const amounts = computeInvoiceAmounts(
      lines.map((l) => ({
        baseAmount: l.baseAmount,
        vatPct: l.vatPct ?? 21,
      })),
      isp,
      retentionPct,
    );

    await this.dbs.db.transaction(async (tx) => {
      let updated: { id: string }[] = [];
      try {
        updated = await tx
          .update(invoices)
          .set({
            ...(data.contactId !== undefined && { contactId: data.contactId }),
            ...(data.invoiceNumber !== undefined && {
              invoiceNumber: data.invoiceNumber,
              numeracionAutomatica: false,
            }),
            ...(data.issueDate !== undefined && { issueDate: data.issueDate }),
            ...(data.dueDate !== undefined && {
              dueDate: data.dueDate ?? null,
            }),
            ...(data.retentionReleaseDate !== undefined && {
              retentionReleaseDate: data.retentionReleaseDate ?? null,
            }),
            ...(data.notes !== undefined && { notes: data.notes ?? null }),
            isp,
            retentionPct: retentionPct.toFixed(2),
            baseAmount: amounts.baseAmount.toFixed(2),
            vatAmount: amounts.vatAmount.toFixed(2),
            totalAmount: amounts.totalAmount.toFixed(2),
            retentionAmount: amounts.retentionAmount.toFixed(2),
            updatedAt: new Date(),
          })
          // La comprobación de arriba es solo para dar un error claro
          // pronto; la que cuenta es esta, atómica: si entre medias otra
          // petición la aprobó, no se edita una factura ya aprobada.
          .where(and(eq(invoices.id, id), eq(invoices.status, 'borrador')))
          .returning({ id: invoices.id });
      } catch (err) {
        this.rethrowDuplicateNumber(err, data.invoiceNumber ?? '');
      }
      if (updated.length === 0) {
        throw new ConflictException(
          'La factura ha dejado de estar en borrador; recárgala antes de editar',
        );
      }
      if (data.lines) {
        await tx.delete(invoiceLines).where(eq(invoiceLines.invoiceId, id));
        await tx.insert(invoiceLines).values(
          data.lines.map((l, i) => ({
            invoiceId: id,
            description: l.description,
            baseAmount: l.baseAmount.toFixed(2),
            vatPct: (l.vatPct ?? 21).toFixed(2),
            projectId: l.projectId ?? null,
            phaseId: l.phaseId ?? null,
            categoryId: l.categoryId ?? null,
            sortOrder: i,
          })),
        );
      }
      if (data.deliveryNoteIds) {
        // Relink completo: soltar los actuales y vincular los nuevos
        await tx
          .update(deliveryNotes)
          .set({ invoiceId: null, updatedAt: new Date() })
          .where(eq(deliveryNotes.invoiceId, id));
        if (data.deliveryNoteIds.length > 0) {
          await this.linkDeliveryNotes(
            tx,
            id,
            data.contactId ?? invoice.contactId,
            data.deliveryNoteIds,
          );
        }
      }
    });
    return this.get(id);
  }

  /**
   * Aprobar una factura:
   * - Compra: exige albaranes validados cuyo total cuadre con la base
   *   (punteado / matching a 3 bandas simplificado).
   * - Genera los vencimientos: ordinario (total - retención) y, si hay
   *   retención de garantía, uno diferido a la fecha de liberación.
   */
  async approve(id: string): Promise<InvoiceDto> {
    await this.dbs.db.transaction((tx) => this.approveInTx(tx, id));
    return this.get(id);
  }

  /**
   * Aprobación dentro de una transacción ajena (ver `createInTx`). Todo lo
   * que escribe —estado, albaranes facturados, vencimientos y auditoría—
   * queda dentro de `tx`: o se aprueba entera o no cambia nada.
   */
  async approveInTx(tx: Tx, id: string): Promise<void> {
    const { invoice } = await this.findWithContact(id, tx);
    if (invoice.status !== 'borrador') {
      throw new ConflictException('Solo se aprueban facturas en borrador');
    }
    const contact = await this.findContact(invoice.contactId);

    // Homologación PRL: no se aprueba gasto a una subcontrata sin la
    // documentación al día (responsabilidad solidaria del contratista).
    if (invoice.kind === 'compra') {
      await this.compliance.assertCanTransact(
        invoice.contactId,
        'aprobar la factura',
      );
      // Guard adicional (Fase 11): si el contacto tiene ficha extendida de
      // proveedor/subcontrata, sus documentos PRL específicos (plan de
      // seguridad, EPI, itinerario formativo...) también deben estar al
      // día — homologación general (`contacts`) y PRL de obra
      // (`proveedores`) son controles independientes, los dos aplican.
      await this.proveedores.assertAptoParaPago(
        invoice.contactId,
        'aprobar la factura',
      );
    }

    // Primero el cambio de estado: bloquea la fila hasta el final de la
    // transacción, así una segunda aprobación simultánea espera, encuentra
    // la factura ya aprobada y no genera vencimientos por duplicado.
    let approved = await this.transition(tx, id, ['borrador'], 'aprobada');

    // Emisión de una venta de la serie: el número se asigna ahora, dentro de
    // la misma transacción (si la aprobación falla, el número se devuelve).
    if (approved.kind === 'venta' && approved.numeracionAutomatica) {
      const numero = await this.siguienteNumero(
        tx,
        approved.companyId,
        SERIES_FACTURA.ordinaria,
        approved.issueDate,
      );
      const [numerada] = await tx
        .update(invoices)
        .set({ invoiceNumber: numero })
        .where(eq(invoices.id, id))
        .returning();
      approved = { ...numerada, previousStatus: approved.previousStatus };
    }

    if (approved.kind === 'compra') {
      const notes = await tx
        .select()
        .from(deliveryNotes)
        .where(
          and(eq(deliveryNotes.invoiceId, id), isNull(deliveryNotes.deletedAt)),
        );
      if (notes.length === 0) {
        throw new ConflictException(
          'No se puede aprobar: la factura de compra no tiene albaranes asociados. Vincula los albaranes validados del proveedor.',
        );
      }
      const notesTotal = sumAmounts(notes.map((n) => Number(n.amount)));
      const base = Number(approved.baseAmount);
      if (!amountsMatch(notesTotal, base)) {
        throw new ConflictException(
          `No se puede aprobar: la base de la factura (${base.toFixed(2)} €) no cuadra con la suma de los albaranes (${notesTotal.toFixed(2)} €)`,
        );
      }
      await tx
        .update(deliveryNotes)
        .set({ status: 'facturado', updatedAt: new Date() })
        .where(eq(deliveryNotes.invoiceId, id));
    }

    await this.insertMilestones(tx, approved, contact);
    await this.audit.log(
      {
        entityType: 'invoice',
        entityId: id,
        action: 'update',
        oldData: { status: invoice.status },
        newData: { status: 'aprobada' },
      },
      tx,
    );
  }

  /** Marca la factura como pagada/cobrada y liquida sus vencimientos. */
  async markPaid(id: string): Promise<InvoiceDto> {
    const { invoice } = await this.findWithContact(id);
    if (invoice.status !== 'aprobada') {
      throw new ConflictException('Solo se pueden liquidar facturas aprobadas');
    }
    await this.dbs.db.transaction(async (tx) => {
      await this.transition(tx, id, ['aprobada'], 'pagada');
      await tx
        .update(paymentMilestones)
        .set({ status: 'pagado', paidAt: todayIso(), updatedAt: new Date() })
        .where(
          and(
            eq(paymentMilestones.invoiceId, id),
            eq(paymentMilestones.status, 'previsto'),
          ),
        );
      await this.audit.log(
        {
          entityType: 'invoice',
          entityId: id,
          action: 'update',
          oldData: { status: 'aprobada' },
          newData: { status: 'pagada' },
        },
        tx,
      );
    });
    return this.get(id);
  }

  /**
   * Anula la factura: libera albaranes, elimina vencimientos previstos y,
   * si la factura salió de una certificación, devuelve esa certificación a
   * borrador (antes se quedaba "facturada" apuntando a una factura anulada,
   * sin forma de corregirla ni de volver a facturarla).
   */
  async cancel(id: string): Promise<InvoiceDto> {
    const { invoice } = await this.findWithContact(id);
    if (invoice.status === 'anulada') {
      return this.get(id);
    }
    await this.dbs.db.transaction(async (tx) => {
      const previous = await this.transition(
        tx,
        id,
        ['borrador', 'aprobada', 'pagada'],
        'anulada',
      );
      // Dentro de la transacción y con la factura ya bloqueada: un pago
      // registrado en paralelo no puede colarse entre la comprobación y el
      // borrado de vencimientos.
      const paid = await tx
        .select({ id: paymentMilestones.id })
        .from(paymentMilestones)
        .where(
          and(
            eq(paymentMilestones.invoiceId, id),
            eq(paymentMilestones.status, 'pagado'),
          ),
        )
        .limit(1);
      if (paid.length > 0) {
        throw new ConflictException(
          'No se puede anular: tiene vencimientos ya liquidados',
        );
      }
      await tx
        .delete(paymentMilestones)
        .where(
          and(
            eq(paymentMilestones.invoiceId, id),
            eq(paymentMilestones.status, 'previsto'),
          ),
        );
      await tx
        .update(deliveryNotes)
        .set({ invoiceId: null, status: 'validado', updatedAt: new Date() })
        .where(eq(deliveryNotes.invoiceId, id));
      const certs = await tx
        .update(certifications)
        .set({ status: 'borrador', invoiceId: null, updatedAt: new Date() })
        .where(
          and(
            eq(certifications.invoiceId, id),
            isNull(certifications.deletedAt),
          ),
        )
        .returning({ id: certifications.id });
      await this.audit.log(
        {
          entityType: 'invoice',
          entityId: id,
          action: 'update',
          oldData: { status: previous.previousStatus },
          newData: {
            status: 'anulada',
            certificacionesDevueltasABorrador: certs.map((c) => c.id),
          },
        },
        tx,
      );
    });
    return this.get(id);
  }

  /** Borrado lógico; solo borradores (lo demás se anula, no se borra). */
  async remove(id: string): Promise<void> {
    const { invoice } = await this.findWithContact(id);
    if (invoice.status !== 'borrador') {
      throw new ConflictException('Solo se pueden eliminar borradores');
    }
    await this.dbs.db.transaction(async (tx) => {
      const deleted = await tx
        .update(invoices)
        .set({ deletedAt: new Date(), updatedAt: new Date() })
        .where(
          and(
            eq(invoices.id, id),
            eq(invoices.status, 'borrador'),
            isNull(invoices.deletedAt),
          ),
        )
        .returning({ id: invoices.id });
      if (deleted.length === 0) {
        throw new ConflictException('Solo se pueden eliminar borradores');
      }
      await tx
        .update(deliveryNotes)
        .set({ invoiceId: null, updatedAt: new Date() })
        .where(eq(deliveryNotes.invoiceId, id));
      await this.audit.log(
        {
          entityType: 'invoice',
          entityId: id,
          action: 'delete',
          oldData: invoice,
        },
        tx,
      );
    });
  }

  /**
   * Rectificativa **total** de una venta emitida (art. 15 RD 1619/2012):
   * una factura nueva de la serie R, con las mismas líneas en negativo, que
   * deja la original viva (no se anula ni se borra: ya está en el libro
   * registro y en la cadena VeriFactu) y la compensa a cero.
   *
   * En la misma transacción: elimina los vencimientos previstos de la
   * original (ya no se va a cobrar) y devuelve a borrador la certificación
   * de la que salió, para poder corregirla y volver a facturarla.
   *
   * No se admite si la original ya tiene algún cobro registrado: devolver
   * dinero al cliente exige un vencimiento de pago que aún no se modela.
   */
  async rectify(id: string, input: InvoiceRectifyInput): Promise<InvoiceDto> {
    const data = invoiceRectifySchema.parse(input);
    await this.findWithContact(id);

    const rectId = await this.dbs.db.transaction(async (tx) => {
      const [orig] = await tx
        .select()
        .from(invoices)
        .where(and(eq(invoices.id, id), isNull(invoices.deletedAt)))
        .for('update');
      const [yaRectificada] = await tx
        .select({ id: invoices.id, invoiceNumber: invoices.invoiceNumber })
        .from(invoices)
        .where(
          and(eq(invoices.rectifiesInvoiceId, id), isNull(invoices.deletedAt)),
        )
        .limit(1);
      if (
        !puedeRectificar({
          kind: orig.kind,
          status: orig.status,
          esRectificativa: orig.rectifiesInvoiceId !== null,
          rectificada: Boolean(yaRectificada),
        })
      ) {
        throw new ConflictException(
          yaRectificada
            ? `La factura ya está rectificada por la ${yaRectificada.invoiceNumber}`
            : 'Solo se rectifica una factura de venta emitida (aprobada) que no sea a su vez una rectificativa',
        );
      }
      const [cobrado] = await tx
        .select({ id: paymentMilestones.id })
        .from(paymentMilestones)
        .where(
          and(
            eq(paymentMilestones.invoiceId, id),
            eq(paymentMilestones.status, 'pagado'),
          ),
        )
        .limit(1);
      if (cobrado) {
        throw new ConflictException(
          'La factura tiene cobros registrados: reábrelos en tesorería antes de rectificarla',
        );
      }

      const lineasOrig = await tx
        .select()
        .from(invoiceLines)
        .where(eq(invoiceLines.invoiceId, id))
        .orderBy(asc(invoiceLines.sortOrder));
      const lineas = lineasOrig.map((l) => ({
        ...l,
        baseAmount: -Number(l.baseAmount),
        vatPct: Number(l.vatPct),
      }));
      const retentionPct = Number(orig.retentionPct);
      const amounts = computeInvoiceAmounts(lineas, orig.isp, retentionPct);
      const issueDate = data.issueDate ?? todayIso();
      const numero = await this.siguienteNumero(
        tx,
        orig.companyId,
        SERIES_FACTURA.rectificativa,
        issueDate,
      );

      const [rect] = await tx
        .insert(invoices)
        .values({
          companyId: orig.companyId,
          kind: 'venta',
          // Emitida al crearse: una rectificativa total no pasa por borrador
          status: 'aprobada',
          contactId: orig.contactId,
          invoiceNumber: numero,
          numeracionAutomatica: true,
          issueDate,
          dueDate: null,
          baseAmount: amounts.baseAmount.toFixed(2),
          vatAmount: amounts.vatAmount.toFixed(2),
          totalAmount: amounts.totalAmount.toFixed(2),
          isp: orig.isp,
          retentionPct: retentionPct.toFixed(2),
          retentionAmount: amounts.retentionAmount.toFixed(2),
          rectifiesInvoiceId: id,
          rectificationReason: data.motivo,
          notes: `Rectifica la factura ${orig.invoiceNumber} de ${orig.issueDate}. Motivo: ${data.motivo}`,
        })
        .returning();
      await tx.insert(invoiceLines).values(
        lineas.map((l, i) => ({
          invoiceId: rect.id,
          description: l.description,
          baseAmount: l.baseAmount.toFixed(2),
          vatPct: l.vatPct.toFixed(2),
          projectId: l.projectId,
          phaseId: l.phaseId,
          categoryId: l.categoryId,
          sortOrder: i,
        })),
      );

      await tx
        .delete(paymentMilestones)
        .where(
          and(
            eq(paymentMilestones.invoiceId, id),
            eq(paymentMilestones.status, 'previsto'),
          ),
        );
      const certs = await tx
        .update(certifications)
        .set({ status: 'borrador', invoiceId: null, updatedAt: new Date() })
        .where(
          and(
            eq(certifications.invoiceId, id),
            isNull(certifications.deletedAt),
          ),
        )
        .returning({ id: certifications.id });

      await this.audit.log(
        {
          entityType: 'invoice',
          entityId: rect.id,
          action: 'create',
          newData: {
            rectificativa: true,
            invoiceNumber: numero,
            rectifies: id,
            motivo: data.motivo,
            totalAmount: rect.totalAmount,
          },
        },
        tx,
      );
      await this.audit.log(
        {
          entityType: 'invoice',
          entityId: id,
          action: 'update',
          newData: {
            rectificadaPor: rect.id,
            certificacionesDevueltasABorrador: certs.map((c) => c.id),
          },
        },
        tx,
      );
      return rect.id;
    });
    return this.get(rectId);
  }

  /** Desglose fiscal del periodo (ver `computeResumenFiscal` en `@erp/shared`). */
  async resumenFiscal(query: ResumenFiscalQuery): Promise<ResumenFiscalDto> {
    const companyId = this.dbs.getCompanyId();
    const rows = await this.dbs.db
      .select()
      .from(invoices)
      .where(
        and(
          eq(invoices.companyId, companyId),
          inArray(invoices.status, ['aprobada', 'pagada']),
          isNull(invoices.deletedAt),
          gte(invoices.issueDate, query.desde),
          lte(invoices.issueDate, query.hasta),
        ),
      );
    const lines = await this.loadLines(rows.map((r) => r.id));
    return computeResumenFiscal(
      rows.map((f) => ({
        kind: f.kind,
        isp: f.isp,
        retentionAmount: Number(f.retentionAmount),
        lines: lines.filter((l) => l.invoiceId === f.id),
      })),
    );
  }

  /* ────────────────────────── privados ────────────────────────── */

  /**
   * Siguiente número de una serie de facturación emitida, dentro de `tx`.
   * El `INSERT … ON CONFLICT DO UPDATE` incrementa el contador y bloquea su
   * fila hasta el commit: dos emisiones simultáneas se serializan y, si la
   * transacción falla, el número vuelve (la serie no tiene huecos).
   *
   * Además exige orden cronológico dentro de la serie: una factura no puede
   * llevar fecha anterior a la última ya emitida en la misma serie, o la
   * numeración correlativa dejaría de corresponderse con las fechas.
   */
  private async siguienteNumero(
    tx: Tx,
    companyId: string,
    serie: SerieFactura,
    issueDate: string,
  ): Promise<string> {
    const ejercicio = ejercicioDe(issueDate);
    const [contador] = await tx
      .insert(invoiceSeries)
      .values({ companyId, serie, ejercicio, ultimoNumero: 1 })
      .onConflictDoUpdate({
        target: [
          invoiceSeries.companyId,
          invoiceSeries.serie,
          invoiceSeries.ejercicio,
        ],
        set: {
          ultimoNumero: sql`${invoiceSeries.ultimoNumero} + 1`,
          updatedAt: new Date(),
        },
      })
      .returning({ n: invoiceSeries.ultimoNumero });

    const [ultima] = await tx
      .select({ fecha: sql<string | null>`max(${invoices.issueDate})` })
      .from(invoices)
      .where(
        and(
          eq(invoices.companyId, companyId),
          eq(invoices.kind, 'venta'),
          eq(invoices.numeracionAutomatica, true),
          ilike(invoices.invoiceNumber, `${serie}${ejercicio}-%`),
          isNull(invoices.deletedAt),
        ),
      );
    if (ultima?.fecha && issueDate < ultima.fecha) {
      throw new ConflictException(
        `La fecha ${issueDate} es anterior a la última factura emitida en la serie ${serie} (${ultima.fecha}): la numeración tiene que seguir el orden de las fechas`,
      );
    }
    return formatearNumeroFactura(serie, ejercicio, contador.n);
  }

  /**
   * Cambio de estado atómico (compare-and-set): `UPDATE … WHERE status IN
   * (from)`. Si otra transacción cambió antes el estado, no hay fila que
   * actualizar y se responde 409 en lugar de pisar su cambio. El `UPDATE`
   * deja la fila bloqueada hasta el final de `tx`, que es lo que serializa
   * dos aprobaciones/anulaciones simultáneas de la misma factura.
   */
  private async transition(
    tx: Tx,
    id: string,
    from: InvoiceStatus[],
    to: InvoiceStatus,
  ): Promise<Invoice & { previousStatus: InvoiceStatus }> {
    const [before] = await tx
      .select({ status: invoices.status, kind: invoices.kind })
      .from(invoices)
      .where(eq(invoices.id, id))
      .for('update');
    // Primero, ¿sigue en el estado que esperaba quien llama? Si no, otra
    // petición se le adelantó: 409 "recárgala", no un error de reglas.
    if (before && !from.includes(before.status)) {
      throw new ConflictException(
        `La factura ya no está en estado ${from.join(' / ')} (ahora: ${before.status}); recárgala`,
      );
    }
    // Después, la tabla de transiciones (`@erp/shared` → `estados.ts`): p. ej.
    // una venta emitida no se anula, se rectifica.
    if (before) assertTransicionFactura(before.kind, before.status, to);
    const [row] = await tx
      .update(invoices)
      .set({ status: to, updatedAt: new Date() })
      .where(
        and(
          eq(invoices.id, id),
          inArray(invoices.status, from),
          isNull(invoices.deletedAt),
        ),
      )
      .returning();
    if (!row) {
      throw new ConflictException(
        `La factura ya no está en estado ${from.join(' / ')} (ahora: ${before?.status ?? 'eliminada'}); recárgala`,
      );
    }
    return { ...row, previousStatus: before.status };
  }

  private async insertMilestones(
    tx: Tx,
    invoice: Invoice,
    contact: Contact,
  ): Promise<void> {
    // El reparto (ordinario + retención diferida) vive en @erp/shared para
    // poder comprobarlo con tests sin base de datos.
    const plan = planMilestones({
      kind: invoice.kind as 'compra' | 'venta',
      issueDate: invoice.issueDate,
      dueDate: invoice.dueDate,
      totalAmount: Number(invoice.totalAmount),
      retentionAmount: Number(invoice.retentionAmount),
      retentionReleaseDate: invoice.retentionReleaseDate,
      paymentTermsDays: contact.paymentTermsDays,
    });
    if (plan.length > 0) {
      await tx.insert(paymentMilestones).values(
        plan.map((m) => ({
          companyId: invoice.companyId,
          invoiceId: invoice.id,
          direction: m.direction,
          kind: m.kind,
          dueDate: m.dueDate,
          amount: m.amount.toFixed(2),
        })),
      );
    }
  }

  private async linkDeliveryNotes(
    tx: Tx,
    invoiceId: string,
    contactId: string,
    noteIds: string[],
  ): Promise<void> {
    const notes = await tx
      .select()
      .from(deliveryNotes)
      .where(
        and(
          inArray(deliveryNotes.id, noteIds),
          isNull(deliveryNotes.deletedAt),
        ),
      );
    if (notes.length !== noteIds.length) {
      throw new NotFoundException('Algún albarán seleccionado no existe');
    }
    for (const note of notes) {
      if (note.contactId !== contactId) {
        throw new ConflictException(
          `El albarán ${note.noteNumber} pertenece a otro proveedor`,
        );
      }
      if (note.status !== 'validado' || note.invoiceId !== null) {
        throw new ConflictException(
          `El albarán ${note.noteNumber} no está validado y libre: no se puede puntear`,
        );
      }
    }
    // Condición repetida en el UPDATE: si otra factura punteó alguno de
    // estos albaranes entre la lectura y aquí, no se le roba.
    const linked = await tx
      .update(deliveryNotes)
      .set({ invoiceId, updatedAt: new Date() })
      .where(
        and(
          inArray(deliveryNotes.id, noteIds),
          eq(deliveryNotes.status, 'validado'),
          isNull(deliveryNotes.invoiceId),
          isNull(deliveryNotes.deletedAt),
        ),
      )
      .returning({ id: deliveryNotes.id });
    if (linked.length !== noteIds.length) {
      throw new ConflictException(
        'Algún albarán acaba de puntearse en otra factura; recarga y vuelve a intentarlo',
      );
    }
  }

  private async loadLines(
    invoiceIds: string[],
  ): Promise<(InvoiceLineDto & { invoiceId: string })[]> {
    if (invoiceIds.length === 0) return [];
    const rows = await this.dbs.db
      .select({
        line: invoiceLines,
        projectCode: projects.code,
        phaseCode: projectPhases.code,
      })
      .from(invoiceLines)
      .leftJoin(projects, eq(invoiceLines.projectId, projects.id))
      .leftJoin(projectPhases, eq(invoiceLines.phaseId, projectPhases.id))
      .where(inArray(invoiceLines.invoiceId, invoiceIds))
      .orderBy(asc(invoiceLines.sortOrder));
    return rows.map(({ line, projectCode, phaseCode }) => ({
      invoiceId: line.invoiceId,
      id: line.id,
      description: line.description,
      baseAmount: Number(line.baseAmount),
      vatPct: Number(line.vatPct),
      projectId: line.projectId,
      projectCode,
      phaseId: line.phaseId,
      phaseCode,
      categoryId: line.categoryId,
    }));
  }

  private async toDtos(
    rows: { invoice: Invoice; contactName: string }[],
  ): Promise<InvoiceDto[]> {
    const ids = rows.map((r) => r.invoice.id);
    const lines = await this.loadLines(ids);

    const noteRows =
      ids.length === 0
        ? []
        : await this.dbs.db
            .select({
              id: deliveryNotes.id,
              noteNumber: deliveryNotes.noteNumber,
              amount: deliveryNotes.amount,
              invoiceId: deliveryNotes.invoiceId,
            })
            .from(deliveryNotes)
            .where(
              and(
                inArray(deliveryNotes.invoiceId, ids),
                isNull(deliveryNotes.deletedAt),
              ),
            );

    const certRows =
      ids.length === 0
        ? []
        : await this.dbs.db
            .select({
              id: certifications.id,
              invoiceId: certifications.invoiceId,
            })
            .from(certifications)
            .where(
              and(
                inArray(certifications.invoiceId, ids),
                isNull(certifications.deletedAt),
              ),
            );
    const certByInvoice = new Map(certRows.map((c) => [c.invoiceId, c.id]));

    const rectRows =
      ids.length === 0
        ? []
        : await this.dbs.db
            .select({
              id: invoices.id,
              rectifiesInvoiceId: invoices.rectifiesInvoiceId,
            })
            .from(invoices)
            .where(
              and(
                inArray(invoices.rectifiesInvoiceId, ids),
                isNull(invoices.deletedAt),
              ),
            );
    const rectifiedBy = new Map(
      rectRows.map((r) => [r.rectifiesInvoiceId, r.id]),
    );

    return rows.map(({ invoice, contactName }) => {
      const total = Number(invoice.totalAmount);
      const retention = Number(invoice.retentionAmount);
      return {
        id: invoice.id,
        kind: invoice.kind as InvoiceDto['kind'],
        status: invoice.status as InvoiceDto['status'],
        contactId: invoice.contactId,
        contactName,
        invoiceNumber: invoice.invoiceNumber,
        issueDate: invoice.issueDate,
        dueDate: invoice.dueDate,
        baseAmount: Number(invoice.baseAmount),
        vatAmount: Number(invoice.vatAmount),
        totalAmount: total,
        isp: invoice.isp,
        retentionPct: Number(invoice.retentionPct),
        retentionAmount: retention,
        payableAmount: payableAmount(total, retention),
        retentionReleaseDate: invoice.retentionReleaseDate,
        certificationId: certByInvoice.get(invoice.id) ?? null,
        notes: invoice.notes,
        lines: lines
          .filter((l) => l.invoiceId === invoice.id)
          .map(({ invoiceId: _invoiceId, ...rest }) => rest),
        deliveryNotes: noteRows
          .filter((n) => n.invoiceId === invoice.id)
          .map((n) => ({
            id: n.id,
            noteNumber: n.noteNumber,
            amount: Number(n.amount),
          })),
        numeracionAutomatica: invoice.numeracionAutomatica,
        rectifiesInvoiceId: invoice.rectifiesInvoiceId,
        rectificationReason: invoice.rectificationReason,
        rectifiedByInvoiceId: rectifiedBy.get(invoice.id) ?? null,
        verifactuStatus:
          invoice.verifactuStatus as InvoiceDto['verifactuStatus'],
        createdAt: invoice.createdAt.toISOString(),
        updatedAt: invoice.updatedAt.toISOString(),
      };
    });
  }

  /**
   * `db` permite leer dentro de una transacción en curso: una factura recién
   * creada en `tx` aún no es visible desde otra conexión del pool.
   */
  private async findWithContact(
    id: string,
    db: DbOrTx = this.dbs.db,
  ): Promise<{ invoice: Invoice; contactName: string }> {
    const companyId = await this.dbs.getCompanyId();
    const [row] = await db
      .select({ invoice: invoices, contactName: contacts.legalName })
      .from(invoices)
      .innerJoin(contacts, eq(invoices.contactId, contacts.id))
      .where(
        and(
          eq(invoices.id, id),
          eq(invoices.companyId, companyId),
          isNull(invoices.deletedAt),
        ),
      )
      .limit(1);
    if (!row) {
      throw new NotFoundException('Factura no encontrada');
    }
    const allowed = await this.dbs.getObrasAccesibles();
    if (allowed !== null) {
      const lines = await db
        .select({ projectId: invoiceLines.projectId })
        .from(invoiceLines)
        .where(eq(invoiceLines.invoiceId, id));
      if (
        !hasAllowedProject(
          allowed,
          lines.map((l) => l.projectId),
        )
      ) {
        throw new NotFoundException('Factura no encontrada');
      }
    }
    return row;
  }

  /** IDs de factura con al menos una línea imputada a una de las obras dadas. */
  private async invoiceIdsForProjects(projectIds: string[]): Promise<string[]> {
    const rows = await this.dbs.db
      .selectDistinct({ invoiceId: invoiceLines.invoiceId })
      .from(invoiceLines)
      .where(inArray(invoiceLines.projectId, projectIds));
    return rows.map((r) => r.invoiceId);
  }

  private async findContact(contactId: string): Promise<Contact> {
    const companyId = await this.dbs.getCompanyId();
    const [row] = await this.dbs.db
      .select()
      .from(contacts)
      .where(
        and(
          eq(contacts.id, contactId),
          eq(contacts.companyId, companyId),
          isNull(contacts.deletedAt),
        ),
      )
      .limit(1);
    if (!row) {
      throw new NotFoundException('Contacto no encontrado');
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
        `Ya existe una factura con el número "${num}" para ese contacto`,
      );
    }
    throw err;
  }
}
