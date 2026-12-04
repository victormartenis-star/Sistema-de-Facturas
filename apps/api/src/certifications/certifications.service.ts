import {
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { and, asc, desc, eq, inArray, isNull, SQL } from 'drizzle-orm';
import {
  Certification,
  budgetItems,
  certificationLines,
  changeOrders,
  certifications,
  companies,
  contacts,
  invoices,
  projects,
} from '@erp/db';
import {
  CertificationCreateInput,
  CertificationDto,
  CertificationInvoiceInput,
  certificationCreateSchema,
  certificationInvoiceSchema,
  computeCertification,
  sumAmounts,
  round2,
} from '@erp/shared';
import { AuditService } from '../audit/audit.service';
import { DbOrTx, DbService, Tx } from '../db/db.service';
import { generarPdfCertificacion } from './certificacion-pdf';
import { InvoicesService } from '../invoices/invoices.service';

function toDto(row: Certification): CertificationDto {
  const cumulative = Number(row.cumulativeAmount);
  const period = Number(row.periodAmount);
  return {
    id: row.id,
    projectId: row.projectId,
    seq: row.seq,
    certDate: row.certDate,
    cumulativePct: Number(row.cumulativePct),
    cumulativeAmount: cumulative,
    previousAmount: round2(cumulative - period),
    periodAmount: period,
    retentionPct: Number(row.retentionPct),
    retentionAmount: Number(row.retentionAmount),
    status: row.status as CertificationDto['status'],
    invoiceId: row.invoiceId,
    notes: row.notes,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

@Injectable()
export class CertificationsService {
  constructor(
    private readonly dbs: DbService,
    private readonly invoicesService: InvoicesService,
    private readonly audit: AuditService,
  ) {}

  async list(projectId?: string): Promise<CertificationDto[]> {
    const companyId = this.dbs.getCompanyId();
    const allowed = await this.dbs.getObrasAccesibles();
    const filters: SQL[] = [
      eq(certifications.companyId, companyId),
      isNull(certifications.deletedAt),
    ];
    if (allowed !== null) {
      if (allowed.length === 0) return [];
      filters.push(inArray(certifications.projectId, allowed));
    }
    if (projectId) filters.push(eq(certifications.projectId, projectId));
    const rows = await this.dbs.db
      .select()
      .from(certifications)
      .where(and(...filters))
      .orderBy(asc(certifications.projectId), asc(certifications.seq));
    return rows.map(toDto);
  }

  /**
   * Nueva certificación a origen: el importe del periodo es la diferencia
   * entre el acumulado actual (contrato × %) y lo certificado antes.
   *
   * Leer la última certificación y crear la siguiente va en una
   * transacción con la obra bloqueada (`FOR UPDATE`): dos altas simultáneas
   * en la misma obra ya no pueden leer el mismo "anterior", calcular los dos
   * el mismo periodo y chocar con el mismo `seq`; la segunda espera y
   * certifica sobre la primera.
   */
  async create(input: CertificationCreateInput): Promise<CertificationDto> {
    const companyId = await this.dbs.getCompanyId();
    const data = certificationCreateSchema.parse(input);
    await this.findProject(data.projectId);

    const row = await this.dbs.db.transaction(async (tx) => {
      const project = await this.lockProject(tx, data.projectId);
      if (project.contractAmount === null) {
        throw new ConflictException(
          'La obra no tiene importe de contrato: es necesario para certificar a origen',
        );
      }

      const [prev] = await tx
        .select()
        .from(certifications)
        .where(
          and(
            eq(certifications.projectId, data.projectId),
            isNull(certifications.deletedAt),
          ),
        )
        .orderBy(desc(certifications.seq))
        .limit(1);

      const prevPct = prev ? Number(prev.cumulativePct) : 0;
      const prevCumulative = prev ? Number(prev.cumulativeAmount) : 0;
      if (data.cumulativePct <= prevPct) {
        throw new ConflictException(
          `El % a origen debe superar el ${prevPct.toFixed(2)} % ya certificado`,
        );
      }

      const retentionPct = data.retentionPct ?? Number(project.retentionPct);
      const { cumulativeAmount, periodAmount, retentionAmount } =
        computeCertification(
          await this.contratoVigente(
            tx,
            project.id,
            Number(project.contractAmount),
          ),
          data.cumulativePct,
          prevCumulative,
          retentionPct,
        );

      const [inserted] = await tx
        .insert(certifications)
        .values({
          companyId,
          projectId: data.projectId,
          seq: prev ? prev.seq + 1 : 1,
          certDate: data.certDate,
          cumulativePct: data.cumulativePct.toFixed(2),
          cumulativeAmount: cumulativeAmount.toFixed(2),
          periodAmount: periodAmount.toFixed(2),
          retentionPct: retentionPct.toFixed(2),
          retentionAmount: retentionAmount.toFixed(2),
          notes: data.notes ?? null,
        })
        .returning();
      await this.audit.log(
        {
          entityType: 'certification',
          entityId: inserted.id,
          action: 'create',
          newData: inserted,
        },
        tx,
      );
      return inserted;
    });
    return toDto(row);
  }

  /**
   * Emite la factura de venta de la certificación: crea la factura con el
   * desglose a origen, la aprueba (generando vencimientos con la retención
   * de garantía diferida) y deja la certificación como facturada.
   *
   * Los tres pasos son **una sola transacción**. Antes eran tres llamadas
   * sueltas: si fallaba la aprobación o el último `UPDATE`, quedaba una
   * factura huérfana y la certificación seguía en borrador, lista para
   * facturarse otra vez.
   */
  async invoice(
    id: string,
    input: CertificationInvoiceInput,
  ): Promise<CertificationDto> {
    const cert = await this.find(id);
    if (cert.status !== 'borrador') {
      throw new ConflictException('La certificación ya está facturada');
    }
    const data = certificationInvoiceSchema.parse(input);
    const project = await this.findProject(cert.projectId);

    const pct = Number(cert.cumulativePct);
    const description =
      `Certificación nº ${cert.seq} — ${project.name} ` +
      `(${pct.toFixed(2)} % a origen; ` +
      `acumulado ${Number(cert.cumulativeAmount).toFixed(2)} €, ` +
      `anterior ${toDto(cert).previousAmount.toFixed(2)} €)`;

    const row = await this.dbs.db.transaction(async (tx) => {
      // Reclamar la certificación antes que nada: el UPDATE condicionado la
      // bloquea, y una segunda facturación simultánea no encuentra ya una
      // certificación en borrador (409) en vez de emitir otra factura.
      const [claimed] = await tx
        .update(certifications)
        .set({ status: 'facturada', updatedAt: new Date() })
        .where(
          and(
            eq(certifications.id, id),
            eq(certifications.status, 'borrador'),
            isNull(certifications.deletedAt),
          ),
        )
        .returning({ id: certifications.id });
      if (!claimed) {
        throw new ConflictException('La certificación ya está facturada');
      }

      const invoiceId = await this.invoicesService.createInTx(tx, {
        kind: 'venta',
        contactId: data.contactId,
        invoiceNumber: data.invoiceNumber,
        issueDate: data.issueDate,
        dueDate: data.dueDate ?? null,
        isp: data.isp,
        retentionPct: Number(cert.retentionPct),
        retentionReleaseDate: data.retentionReleaseDate ?? null,
        notes: `Generada desde la certificación nº ${cert.seq} de la obra ${project.code}`,
        lines: [
          {
            description,
            baseAmount: Number(cert.periodAmount),
            vatPct: data.vatPct,
            projectId: cert.projectId,
          },
        ],
        deliveryNoteIds: [],
      });
      await this.invoicesService.approveInTx(tx, invoiceId);

      const [updated] = await tx
        .update(certifications)
        .set({ invoiceId, updatedAt: new Date() })
        .where(eq(certifications.id, id))
        .returning();
      await this.audit.log(
        {
          entityType: 'certification',
          entityId: id,
          action: 'update',
          oldData: { status: 'borrador' },
          newData: { status: 'facturada', invoiceId },
        },
        tx,
      );
      return updated;
    });
    return toDto(row);
  }

  /** PDF de la certificación (ver `certificacion-pdf.ts`). */
  async pdf(id: string): Promise<{ nombre: string; pdf: Buffer }> {
    const cert = await this.find(id);
    const project = await this.findProject(cert.projectId);
    const db = this.dbs.db;
    const [empresa] = await db
      .select({ nombre: companies.name, nif: companies.taxId })
      .from(companies)
      .where(eq(companies.id, project.companyId));
    const lineas = await db
      .select({ linea: certificationLines, partida: budgetItems })
      .from(certificationLines)
      .innerJoin(
        budgetItems,
        eq(certificationLines.budgetItemId, budgetItems.id),
      )
      .where(eq(certificationLines.certificationId, id))
      .orderBy(asc(budgetItems.sortOrder), asc(budgetItems.code));
    const [factura] = cert.invoiceId
      ? await db
          .select({ f: invoices, cliente: contacts.legalName })
          .from(invoices)
          .innerJoin(contacts, eq(invoices.contactId, contacts.id))
          .where(eq(invoices.id, cert.invoiceId))
      : [];
    const dto = toDto(cert);

    const pdf = await generarPdfCertificacion({
      empresa,
      obra: { codigo: project.code, nombre: project.name },
      certificacion: {
        numero: cert.seq,
        fecha: cert.certDate,
        estado: cert.status,
        pctOrigen: dto.cumulativePct,
        contratoVigente: await this.contratoVigente(
          db,
          project.id,
          Number(project.contractAmount ?? 0),
        ),
        acumuladoOrigen: dto.cumulativeAmount,
        anterior: dto.previousAmount,
        periodo: dto.periodAmount,
        retencionPct: dto.retentionPct,
        retencion: dto.retentionAmount,
        notas: cert.notes,
      },
      lineas: lineas.map(({ linea, partida }) => ({
        codigo: partida.code,
        descripcion: partida.name,
        ud: partida.unit,
        importePresupuesto: Number(partida.totalAmount),
        pctOrigen: Number(linea.cumulativePct),
        importeOrigen: Number(linea.cumulativeAmount),
        periodo: Number(linea.periodAmount),
      })),
      factura: factura
        ? {
            numero: factura.f.invoiceNumber,
            cliente: factura.cliente,
            base: Number(factura.f.baseAmount),
            iva: Number(factura.f.vatAmount),
            total: Number(factura.f.totalAmount),
            isp: factura.f.isp,
          }
        : null,
    });
    return {
      nombre: `certificacion_${project.code}_${String(cert.seq).padStart(2, '0')}.pdf`,
      pdf,
    };
  }

  async remove(id: string): Promise<void> {
    const cert = await this.find(id);
    if (cert.status !== 'borrador') {
      throw new ConflictException(
        'No se puede eliminar una certificación facturada: rectifica antes su factura',
      );
    }
    await this.dbs.db.transaction(async (tx) => {
      // Misma serialización por obra que `create`: entre comprobar que es la
      // última y borrarla no puede colarse una certificación nueva.
      await this.lockProject(tx, cert.projectId);
      const [last] = await tx
        .select({ seq: certifications.seq })
        .from(certifications)
        .where(
          and(
            eq(certifications.projectId, cert.projectId),
            isNull(certifications.deletedAt),
          ),
        )
        .orderBy(desc(certifications.seq))
        .limit(1);
      if (last && last.seq !== cert.seq) {
        throw new ConflictException(
          'Solo se puede eliminar la última certificación de la obra',
        );
      }
      const deleted = await tx
        .update(certifications)
        .set({ deletedAt: new Date(), updatedAt: new Date() })
        .where(
          and(
            eq(certifications.id, id),
            eq(certifications.status, 'borrador'),
            isNull(certifications.deletedAt),
          ),
        )
        .returning({ id: certifications.id });
      if (deleted.length === 0) {
        throw new ConflictException(
          'No se puede eliminar una certificación facturada: rectifica antes su factura',
        );
      }
      await this.audit.log(
        {
          entityType: 'certification',
          entityId: id,
          action: 'delete',
          oldData: cert,
        },
        tx,
      );
    });
  }

  /**
   * Importe de contrato vigente: el original más los modificados y
   * contradictorios **aprobados** (su importe aprobado, o el estimado si se
   * aprobó sin fijarlo). La certificación a origen se mide contra esto:
   * certificar el 100 % de una obra con modificados aprobados tiene que
   * cobrar también los modificados, no solo el contrato original.
   */
  private async contratoVigente(
    tx: DbOrTx,
    projectId: string,
    contrato: number,
  ): Promise<number> {
    const filas = await tx
      .select({
        aprobado: changeOrders.importeAprobado,
        estimado: changeOrders.importeEstimado,
      })
      .from(changeOrders)
      .where(
        and(
          eq(changeOrders.projectId, projectId),
          eq(changeOrders.estado, 'aprobado'),
          isNull(changeOrders.deletedAt),
        ),
      );
    return sumAmounts([
      contrato,
      ...filas.map((f) => Number(f.aprobado ?? f.estimado)),
    ]);
  }

  /**
   * Bloquea la fila de la obra hasta el final de `tx`. Es el cerrojo que
   * serializa las operaciones que dependen de "la última certificación".
   */
  private async lockProject(tx: Tx, projectId: string) {
    const [row] = await tx
      .select()
      .from(projects)
      .where(eq(projects.id, projectId))
      .for('update');
    if (!row) throw new NotFoundException('Obra no encontrada');
    return row;
  }

  private async find(id: string): Promise<Certification> {
    const companyId = await this.dbs.getCompanyId();
    const [row] = await this.dbs.db
      .select()
      .from(certifications)
      .where(
        and(
          eq(certifications.id, id),
          eq(certifications.companyId, companyId),
          isNull(certifications.deletedAt),
        ),
      )
      .limit(1);
    if (!row) {
      throw new NotFoundException('Certificación no encontrada');
    }
    const allowed = await this.dbs.getObrasAccesibles();
    if (allowed !== null && !allowed.includes(row.projectId)) {
      throw new NotFoundException('Certificación no encontrada');
    }
    return row;
  }

  private async findProject(projectId: string) {
    const companyId = await this.dbs.getCompanyId();
    const allowed = await this.dbs.getObrasAccesibles();
    if (allowed !== null && !allowed.includes(projectId)) {
      throw new NotFoundException('Obra no encontrada');
    }
    const [row] = await this.dbs.db
      .select()
      .from(projects)
      .where(
        and(
          eq(projects.id, projectId),
          eq(projects.companyId, companyId),
          isNull(projects.deletedAt),
        ),
      )
      .limit(1);
    if (!row) {
      throw new NotFoundException('Obra no encontrada');
    }
    return row;
  }
}
