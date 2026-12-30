import {
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { and, asc, desc, eq, inArray, isNull } from 'drizzle-orm';
import {
  Contact,
  ContactComplianceDoc,
  ComplianceWaiver,
  complianceWaivers,
  contactComplianceDocs,
  contacts,
  deliveryNotes,
  purchaseOrders,
} from '@erp/db';
import {
  BLOCKING_COMPLIANCE_DOC_TYPES,
  COMPLIANCE_DOC_TYPE_LABELS,
  ComplianceBlockInput,
  ComplianceDocCreateInput,
  ComplianceDocDto,
  ComplianceDocType,
  ComplianceDocUpdateInput,
  ComplianceStatus,
  ComplianceSummaryDto,
  ComplianceWaiverDto,
  ComplianceWaiverInput,
  complianceBlockSchema,
  complianceDocCreateSchema,
  complianceDocStatus,
  complianceDocUpdateSchema,
  complianceWaiverSchema,
  daysBetween,
  hasAllowedProject,
  hoyMadrid,
} from '@erp/shared';
import { DbService } from '../db/db.service';

/** Días naturales entre hoy y una fecha ISO (negativo si ya pasó). */
function daysUntil(iso: string): number {
  return daysBetween(hoyMadrid(), iso);
}

function toDocDto(doc: ContactComplianceDoc): ComplianceDocDto {
  return {
    id: doc.id,
    contactId: doc.contactId,
    docType: doc.docType as ComplianceDocType,
    documentId: doc.documentId,
    issuedAt: doc.issuedAt,
    expiresAt: doc.expiresAt,
    status: complianceDocStatus(doc, hoyMadrid()),
    daysToExpiry: doc.expiresAt ? daysUntil(doc.expiresAt) : null,
    blocking: BLOCKING_COMPLIANCE_DOC_TYPES.includes(
      doc.docType as ComplianceDocType,
    ),
    notes: doc.notes,
    createdAt: doc.createdAt.toISOString(),
  };
}

function toWaiverDto(waiver: ComplianceWaiver): ComplianceWaiverDto {
  return {
    id: waiver.id,
    contactId: waiver.contactId,
    reason: waiver.reason,
    validUntil: waiver.validUntil,
    active: waiver.revokedAt === null && daysUntil(waiver.validUntil) >= 0,
    createdAt: waiver.createdAt.toISOString(),
  };
}

@Injectable()
export class ComplianceService {
  constructor(private readonly dbs: DbService) {}

  /** Ficha de homologación de todas las subcontratas sujetas a control. */
  async list(onlyRequired = true): Promise<ComplianceSummaryDto[]> {
    const companyId = await this.dbs.getCompanyId();
    const allowed = await this.dbs.getObrasAccesibles();
    if (allowed !== null && allowed.length === 0) return [];

    const rows = await this.dbs.db
      .select()
      .from(contacts)
      .where(and(eq(contacts.companyId, companyId), isNull(contacts.deletedAt)))
      .orderBy(asc(contacts.legalName));

    // Rol obra: un contacto solo es visible si tiene algún pedido o albarán
    // en una de sus obras — los contactos no cuelgan de una obra directa.
    const visibleIds =
      allowed !== null ? await this.contactIdsTouchingProjects(allowed) : null;

    const summaries: ComplianceSummaryDto[] = [];
    for (const contact of rows) {
      if (onlyRequired && !contact.requiresCompliance) continue;
      if (visibleIds !== null && !visibleIds.has(contact.id)) continue;
      summaries.push(await this.summaryFor(contact));
    }
    return summaries;
  }

  async summary(contactId: string): Promise<ComplianceSummaryDto> {
    const contact = await this.findContact(contactId);
    await this.assertVisible(contact.id);
    return this.summaryFor(contact);
  }

  /**
   * Regla de negocio central: lanza 409 si no se puede operar con el contacto.
   * La llaman la aprobación de facturas y la liquidación de vencimientos.
   */
  async assertCanTransact(contactId: string, action: string): Promise<void> {
    const summary = await this.summaryFor(await this.findContact(contactId));
    if (!summary.blocked) return;
    throw new ConflictException({
      code: 'CONTACT_BLOCKED_FOR_TRANSACTION',
      message:
        `No se puede ${action}: ${summary.legalName} está bloqueado. ` +
        `${summary.reasons.join('; ')}. Aporta la documentación o concede una exención justificada.`,
    });
  }

  async addDoc(
    contactId: string,
    input: ComplianceDocCreateInput,
  ): Promise<ComplianceDocDto> {
    const companyId = await this.dbs.getCompanyId();
    await this.findContact(contactId);
    await this.assertVisible(contactId);
    const data = complianceDocCreateSchema.parse(input);
    const [row] = await this.dbs.db
      .insert(contactComplianceDocs)
      .values({
        companyId,
        contactId,
        docType: data.docType,
        documentId: data.documentId ?? null,
        issuedAt: data.issuedAt ?? null,
        expiresAt: data.expiresAt ?? null,
        notes: data.notes ?? null,
      })
      .returning();
    return toDocDto(row);
  }

  async updateDoc(
    id: string,
    input: ComplianceDocUpdateInput,
  ): Promise<ComplianceDocDto> {
    await this.findDoc(id);
    const data = complianceDocUpdateSchema.parse(input);
    const [row] = await this.dbs.db
      .update(contactComplianceDocs)
      .set({
        ...(data.docType !== undefined && { docType: data.docType }),
        ...(data.documentId !== undefined && {
          documentId: data.documentId ?? null,
        }),
        ...(data.issuedAt !== undefined && { issuedAt: data.issuedAt ?? null }),
        ...(data.expiresAt !== undefined && {
          expiresAt: data.expiresAt ?? null,
        }),
        ...(data.rejected !== undefined && { rejected: data.rejected }),
        ...(data.notes !== undefined && { notes: data.notes ?? null }),
        updatedAt: new Date(),
      })
      .where(eq(contactComplianceDocs.id, id))
      .returning();
    return toDocDto(row);
  }

  async removeDoc(id: string): Promise<void> {
    await this.findDoc(id);
    await this.dbs.db
      .update(contactComplianceDocs)
      .set({ deletedAt: new Date(), updatedAt: new Date() })
      .where(eq(contactComplianceDocs.id, id));
  }

  /** Marca (o desmarca) un contacto como sujeto a homologación. */
  async setRequired(
    contactId: string,
    required: boolean,
  ): Promise<ComplianceSummaryDto> {
    await this.findContact(contactId);
    await this.assertVisible(contactId);
    await this.dbs.db
      .update(contacts)
      .set({ requiresCompliance: required, updatedAt: new Date() })
      .where(eq(contacts.id, contactId));
    return this.summary(contactId);
  }

  async block(
    contactId: string,
    input: ComplianceBlockInput,
  ): Promise<ComplianceSummaryDto> {
    await this.findContact(contactId);
    await this.assertVisible(contactId);
    const data = complianceBlockSchema.parse(input);
    await this.dbs.db
      .update(contacts)
      .set({
        blockedAt: new Date(),
        blockedReason: data.reason,
        updatedAt: new Date(),
      })
      .where(eq(contacts.id, contactId));
    return this.summary(contactId);
  }

  async unblock(contactId: string): Promise<ComplianceSummaryDto> {
    await this.findContact(contactId);
    await this.assertVisible(contactId);
    await this.dbs.db
      .update(contacts)
      .set({ blockedAt: null, blockedReason: null, updatedAt: new Date() })
      .where(eq(contacts.id, contactId));
    return this.summary(contactId);
  }

  /**
   * Exención temporal: permite seguir operando pese al bloqueo, bajo la
   * responsabilidad de quien la concede. Queda registrada con motivo y plazo.
   */
  async grantWaiver(
    contactId: string,
    input: ComplianceWaiverInput,
  ): Promise<ComplianceWaiverDto> {
    const companyId = await this.dbs.getCompanyId();
    await this.findContact(contactId);
    await this.assertVisible(contactId);
    const data = complianceWaiverSchema.parse(input);
    if (daysUntil(data.validUntil) < 0) {
      throw new ConflictException({
        code: 'COMPLIANCE_EXEMPTION_EXPIRY_INVALID',
        message: 'La exención debe tener una fecha de caducidad futura',
      });
    }
    // Solo una exención activa por contacto: la nueva revoca la anterior
    await this.dbs.db
      .update(complianceWaivers)
      .set({ revokedAt: new Date() })
      .where(
        and(
          eq(complianceWaivers.contactId, contactId),
          isNull(complianceWaivers.revokedAt),
        ),
      );
    const [row] = await this.dbs.db
      .insert(complianceWaivers)
      .values({
        companyId,
        contactId,
        reason: data.reason,
        validUntil: data.validUntil,
      })
      .returning();
    return toWaiverDto(row);
  }

  async revokeWaiver(contactId: string): Promise<void> {
    await this.findContact(contactId);
    await this.assertVisible(contactId);
    await this.dbs.db
      .update(complianceWaivers)
      .set({ revokedAt: new Date() })
      .where(
        and(
          eq(complianceWaivers.contactId, contactId),
          isNull(complianceWaivers.revokedAt),
        ),
      );
  }

  /* ────────────────────────── privados ────────────────────────── */

  /**
   * Calcula el estado de un contacto. El orden importa: el bloqueo manual
   * pesa más que la documentación, y la exención levanta el bloqueo pero
   * deja constancia de que se está operando con ella.
   */
  private async summaryFor(contact: Contact): Promise<ComplianceSummaryDto> {
    const docs = await this.docsOf(contact.id);
    const waiver = await this.activeWaiver(contact.id);
    const reasons: string[] = [];

    let status: ComplianceStatus;
    let blocked: boolean;

    if (contact.blockedAt) {
      status = 'bloqueado_manual';
      blocked = true;
      reasons.push(
        `Bloqueado manualmente: ${contact.blockedReason ?? 'sin motivo indicado'}`,
      );
    } else if (!contact.requiresCompliance) {
      status = 'no_aplica';
      blocked = false;
    } else {
      const missing: string[] = [];
      const expired: string[] = [];
      const warning: string[] = [];

      for (const type of BLOCKING_COMPLIANCE_DOC_TYPES) {
        const best = docs.find((d) => d.docType === type);
        const label = COMPLIANCE_DOC_TYPE_LABELS[type];
        if (!best || best.status === 'rechazado') {
          missing.push(label);
        } else if (best.status === 'vencido') {
          expired.push(`${label} (venció el ${best.expiresAt})`);
        } else if (best.status === 'proximo_vencimiento') {
          warning.push(`${label} vence en ${best.daysToExpiry} días`);
        }
      }

      if (missing.length > 0) {
        reasons.push(`Falta documentación: ${missing.join(', ')}`);
      }
      if (expired.length > 0) {
        reasons.push(`Documentación vencida: ${expired.join(', ')}`);
      }
      if (warning.length > 0) {
        reasons.push(warning.join('; '));
      }

      if (missing.length > 0 || expired.length > 0) {
        status = 'bloqueado';
        blocked = true;
      } else if (warning.length > 0) {
        status = 'con_avisos';
        blocked = false;
      } else {
        status = 'homologado';
        blocked = false;
      }
    }

    if (blocked && waiver) {
      blocked = false;
      status = 'exento';
      reasons.push(
        `Exención vigente hasta el ${waiver.validUntil}: ${waiver.reason}`,
      );
    }

    return {
      contactId: contact.id,
      legalName: contact.legalName,
      taxId: contact.taxId,
      requiresCompliance: contact.requiresCompliance,
      status,
      blocked,
      reasons,
      docs,
      waiver,
    };
  }

  /**
   * Documentos vigentes del contacto, el más reciente primero. Si hay varias
   * copias del mismo tipo (una renovación, por ejemplo) gana la que caduca
   * más tarde, que es la que de verdad determina el estado.
   */
  private async docsOf(contactId: string): Promise<ComplianceDocDto[]> {
    const rows = await this.dbs.db
      .select()
      .from(contactComplianceDocs)
      .where(
        and(
          eq(contactComplianceDocs.contactId, contactId),
          isNull(contactComplianceDocs.deletedAt),
        ),
      )
      .orderBy(desc(contactComplianceDocs.createdAt));

    return rows.map(toDocDto).sort((a, b) => {
      if (a.docType !== b.docType) return a.docType.localeCompare(b.docType);
      // Sin caducidad (permanente) manda sobre cualquier fecha
      if (a.expiresAt === null) return -1;
      if (b.expiresAt === null) return 1;
      return b.expiresAt.localeCompare(a.expiresAt);
    });
  }

  private async activeWaiver(
    contactId: string,
  ): Promise<ComplianceWaiverDto | null> {
    const [row] = await this.dbs.db
      .select()
      .from(complianceWaivers)
      .where(
        and(
          eq(complianceWaivers.contactId, contactId),
          isNull(complianceWaivers.revokedAt),
        ),
      )
      .orderBy(desc(complianceWaivers.createdAt))
      .limit(1);
    if (!row) return null;
    const dto = toWaiverDto(row);
    return dto.active ? dto : null;
  }

  private async findContact(id: string): Promise<Contact> {
    const companyId = await this.dbs.getCompanyId();
    const [row] = await this.dbs.db
      .select()
      .from(contacts)
      .where(
        and(
          eq(contacts.id, id),
          eq(contacts.companyId, companyId),
          isNull(contacts.deletedAt),
        ),
      )
      .limit(1);
    if (!row) {
      throw new NotFoundException({
        code: 'CONTACT_NOT_FOUND',
        message: 'Contacto no encontrado',
      });
    }
    return row;
  }

  /**
   * Devuelve todos los contactos que tienen al menos un documento bloqueante
   * que ya caducó o caduca en los próximos `days` días naturales.
   * Incluye contactos bloqueados manualmente solo si tienen docs próximos.
   */
  async alertas(
    days = 30,
  ): Promise<import('@erp/shared').ComplianceAlertDto[]> {
    const companyId = await this.dbs.getCompanyId();
    const allowed = await this.dbs.getObrasAccesibles();
    if (allowed !== null && allowed.length === 0) return [];

    // Traemos todos los contactos sujetos a compliance
    const rows = await this.dbs.db
      .select()
      .from(contacts)
      .where(
        and(
          eq(contacts.companyId, companyId),
          eq(contacts.requiresCompliance, true),
          isNull(contacts.deletedAt),
        ),
      )
      .orderBy(asc(contacts.legalName));

    const visibleIds =
      allowed !== null ? await this.contactIdsTouchingProjects(allowed) : null;

    const result: import('@erp/shared').ComplianceAlertDto[] = [];

    for (const contact of rows) {
      if (visibleIds !== null && !visibleIds.has(contact.id)) continue;
      const docs = await this.docsOf(contact.id);
      const summary = await this.summaryFor(contact);

      // Un doc de tipo bloqueante cuya fecha de caducidad esté dentro del
      // horizonte (negativo ya venció, positivo caduca en N días)
      const alertItems: import('@erp/shared').ComplianceAlertItem[] = [];
      for (const type of BLOCKING_COMPLIANCE_DOC_TYPES) {
        const best = docs.find((d) => d.docType === type);
        if (!best || best.expiresAt === null) continue;
        const d = daysUntil(best.expiresAt);
        if (d <= days) {
          alertItems.push({
            docType: type,
            docTypeLabel: COMPLIANCE_DOC_TYPE_LABELS[type],
            expiresAt: best.expiresAt,
            daysToExpiry: d,
            expired: d < 0,
          });
        }
      }

      if (alertItems.length > 0) {
        result.push({
          contactId: contact.id,
          legalName: contact.legalName,
          taxId: contact.taxId,
          status: summary.status,
          alerts: alertItems.sort((a, b) => a.daysToExpiry - b.daysToExpiry),
        });
      }
    }

    // Primero los ya vencidos, luego por días
    return result.sort(
      (a, b) =>
        Math.min(...a.alerts.map((x) => x.daysToExpiry)) -
        Math.min(...b.alerts.map((x) => x.daysToExpiry)),
    );
  }

  private async findDoc(id: string): Promise<ContactComplianceDoc> {
    const companyId = await this.dbs.getCompanyId();
    const [row] = await this.dbs.db
      .select()
      .from(contactComplianceDocs)
      .where(
        and(
          eq(contactComplianceDocs.id, id),
          eq(contactComplianceDocs.companyId, companyId),
          isNull(contactComplianceDocs.deletedAt),
        ),
      )
      .limit(1);
    if (!row) {
      throw new NotFoundException({
        code: 'COMPLIANCE_DOCUMENT_NOT_FOUND',
        message: 'Documento de homologación no encontrado',
      });
    }
    await this.assertVisible(row.contactId);
    return row;
  }

  /**
   * Lanza 404 si el rol `obra` no tiene acceso a ninguna obra en la que el
   * contacto tenga pedidos o albaranes. Los demás roles no tienen restricción
   * (`getObrasAccesibles()` devuelve `null`). No la usa `assertCanTransact`:
   * esa es una regla de negocio que debe aplicarse siempre, sin importar la
   * obra desde la que se dispare (aprobar factura, liquidar un pago…).
   */
  private async assertVisible(contactId: string): Promise<void> {
    const allowed = await this.dbs.getObrasAccesibles();
    if (allowed === null) return;
    if (
      allowed.length === 0 ||
      !(await this.touchesProjects(contactId, allowed))
    ) {
      throw new NotFoundException({
        code: 'CONTACT_NOT_FOUND',
        message: 'Contacto no encontrado',
      });
    }
  }

  /** true si el contacto tiene algún pedido o albarán en una de las obras dadas. */
  private async touchesProjects(
    contactId: string,
    projectIds: string[],
  ): Promise<boolean> {
    const [poRows, dnRows] = await Promise.all([
      this.dbs.db
        .select({ projectId: purchaseOrders.projectId })
        .from(purchaseOrders)
        .where(
          and(
            eq(purchaseOrders.contactId, contactId),
            isNull(purchaseOrders.deletedAt),
          ),
        ),
      this.dbs.db
        .select({ projectId: deliveryNotes.projectId })
        .from(deliveryNotes)
        .where(
          and(
            eq(deliveryNotes.contactId, contactId),
            isNull(deliveryNotes.deletedAt),
          ),
        ),
    ]);
    return hasAllowedProject(projectIds, [
      ...poRows.map((r) => r.projectId),
      ...dnRows.map((r) => r.projectId),
    ]);
  }

  /** Todos los contactId con pedidos o albaranes en alguna de las obras dadas. */
  private async contactIdsTouchingProjects(
    projectIds: string[],
  ): Promise<Set<string>> {
    const [poRows, dnRows] = await Promise.all([
      this.dbs.db
        .selectDistinct({ contactId: purchaseOrders.contactId })
        .from(purchaseOrders)
        .where(
          and(
            inArray(purchaseOrders.projectId, projectIds),
            isNull(purchaseOrders.deletedAt),
          ),
        ),
      this.dbs.db
        .selectDistinct({ contactId: deliveryNotes.contactId })
        .from(deliveryNotes)
        .where(
          and(
            inArray(deliveryNotes.projectId, projectIds),
            isNull(deliveryNotes.deletedAt),
          ),
        ),
    ]);
    return new Set([
      ...poRows.map((r) => r.contactId),
      ...dnRows.map((r) => r.contactId),
    ]);
  }
}
