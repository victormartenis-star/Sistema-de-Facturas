import { UnprocessableEntityException } from '@nestjs/common';
import { and, eq, isNull } from 'drizzle-orm';
import { contacts, documents } from '@erp/db';
import type { DbService } from '../db/db.service';

/**
 * Pertenencia a la empresa (Fase 21). Las FK de `contact_id` / `document_id`
 * solo comprueban que la fila exista, no que sea de la misma empresa: sin
 * esto un contrato podía enlazar el contacto o el PDF de otra sociedad.
 * Responde 422 con un `errorCode` semántico y sin revelar si existe fuera.
 */

export async function exigirContactoDeEmpresa(
  dbs: DbService,
  contactId: string,
  codigo = 'CONTRATO_OBRA_CONTACTO_AJENO',
): Promise<void> {
  const [row] = await dbs.db
    .select({ id: contacts.id })
    .from(contacts)
    .where(
      and(
        eq(contacts.id, contactId),
        eq(contacts.companyId, dbs.getCompanyId()),
        isNull(contacts.deletedAt),
      ),
    )
    .limit(1);
  if (!row) {
    throw new UnprocessableEntityException({
      code: codigo,
      message: 'El contacto indicado no existe en tu empresa',
    });
  }
}

export async function exigirDocumentoDeEmpresa(
  dbs: DbService,
  documentId: string | null | undefined,
  codigo = 'CONTRATO_OBRA_DOCUMENTO_AJENO',
): Promise<void> {
  if (!documentId) return;
  const [row] = await dbs.db
    .select({ id: documents.id })
    .from(documents)
    .where(
      and(
        eq(documents.id, documentId),
        eq(documents.companyId, dbs.getCompanyId()),
        isNull(documents.deletedAt),
      ),
    )
    .limit(1);
  if (!row) {
    throw new UnprocessableEntityException({
      code: codigo,
      message: 'El documento indicado no existe en tu empresa',
    });
  }
}
