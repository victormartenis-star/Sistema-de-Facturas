import { createHash } from 'node:crypto';
import {
  ConflictException,
  ForbiddenException,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { and, eq, gte, isNull, sql } from 'drizzle-orm';
import {
  auditorYearAccess as accesos,
  documents,
  fiscalYearClosings,
  type DbOrTx,
  type Tx,
} from '@erp/db';
import { hoyMadrid, todayIso } from '@erp/shared';
import type { AuditService } from '../audit/audit.service';
import { claveBloqueoEjercicio } from '../contabilidad/contabilidad.service';
import type { DbService } from '../db/db.service';
import { ambito55, dto55 } from '../fase55/ambito';
import { escribir56 } from '../fase56/escritura';

export const conflicto = (code: string, message: string) =>
  new ConflictException({ code, message });
export const noValido = (code: string, message: string) =>
  new UnprocessableEntityException({ code, message });
export const noEncontrado = (code: string, message: string) =>
  new NotFoundException({ code, message });
export const sodConflicto = (message: string) =>
  new ForbiddenException({ code: 'SOD_CONFLICT', message });

export const sha256 = (texto: string) =>
  createHash('sha256').update(texto, 'utf8').digest('hex');

export const esAuditor = (dbs: DbService) =>
  dbs.getContext().role === 'auditor';

/** El auditor externo solo ve los ejercicios que tiene concedidos y vigentes. */
export async function exigirEjercicio(
  dbs: DbService,
  ex: DbOrTx,
  ejercicio: number,
) {
  if (!esAuditor(dbs)) return;
  const { companyId, userId } = dbs.getContext();
  const [a] = await ex
    .select({ id: accesos.id })
    .from(accesos)
    .where(
      and(
        eq(accesos.companyId, companyId),
        eq(accesos.userId, userId),
        eq(accesos.year, ejercicio),
        isNull(accesos.revokedAt),
        gte(accesos.validUntil, hoyMadrid()),
      ),
    );
  if (!a)
    throw new ForbiddenException({
      code: 'AUDIT_YEAR_FORBIDDEN',
      message: `No tienes acceso al ejercicio ${ejercicio}`,
    });
}

export function leer64<T>(
  dbs: DbService,
  fn: (tx: Tx, companyId: string) => Promise<T>,
) {
  return dbs.db.transaction(
    async (tx) => dto55(await fn(tx, (await ambito55(dbs, tx)).companyId)),
    { isolationLevel: 'repeatable read', accessMode: 'read only' },
  );
}

/** Una escritura cada vez por empresa, con idempotencia y auditoría. */
export function escribir64<T>(
  dbs: DbService,
  audit: AuditService,
  o: Omit<Parameters<typeof escribir56>[2], 'fase'>,
  fn: (
    tx: Tx,
    companyId: string,
    userId: string,
  ) => Promise<{ respuesta: T; entidadId?: string; anterior?: unknown }>,
) {
  return escribir56(
    dbs,
    audit,
    { ...o, fase: 64 },
    async (tx, companyId, userId) => {
      await tx.execute(
        sql`select pg_advisory_xact_lock(hashtext(${`cuentas-anuales:${companyId}`}))`,
      );
      return fn(tx, companyId, userId);
    },
  );
}

/** Impide que el cierre del ejercicio se revierta mientras dura la escritura. */
export const bloquearEjercicio = (
  tx: Tx,
  companyId: string,
  ejercicio: number,
) =>
  tx.execute(
    sql`select pg_advisory_xact_lock_shared(hashtext(${claveBloqueoEjercicio(companyId, ejercicio)}))`,
  );

export async function cierreVigente(
  ex: DbOrTx,
  companyId: string,
  ejercicio: number,
) {
  const [c] = await ex
    .select({
      id: fiscalYearClosings.id,
      aperturaId: fiscalYearClosings.openingEntryId,
    })
    .from(fiscalYearClosings)
    .where(
      and(
        eq(fiscalYearClosings.companyId, companyId),
        eq(fiscalYearClosings.year, ejercicio),
        eq(fiscalYearClosings.status, 'cerrado'),
      ),
    );
  return c;
}

/** Documento de la empresa que sirve de prueba; devuelve su huella. */
export async function exigirDocumento(tx: Tx, companyId: string, id: string) {
  const [doc] = await tx
    .select({ sha256: documents.fileSha256 })
    .from(documents)
    .where(
      and(
        eq(documents.companyId, companyId),
        eq(documents.id, id),
        isNull(documents.deletedAt),
      ),
    )
    .for('key share');
  if (!doc?.sha256)
    throw noValido(
      'EVIDENCE_DOCUMENT_INVALID',
      'El documento indicado no existe en tu empresa',
    );
  return doc.sha256;
}

export function exigirFecha(fecha: string, minima: string, message: string) {
  if (fecha < minima || fecha > todayIso())
    throw noValido('ANNUAL_DATE_INVALID', message);
}

/** Corte de las cifras de un ejercicio: su cierre, o hoy si sigue abierto. */
export function corteDe(ejercicio: number) {
  const hoy = todayIso();
  if (`${ejercicio}-01-01` > hoy)
    throw noValido(
      'ANNUAL_YEAR_NOT_STARTED',
      `El ejercicio ${ejercicio} no ha empezado`,
    );
  const cierre = `${ejercicio}-12-31`;
  return cierre < hoy ? cierre : hoy;
}

export function exigirTerminado(ejercicio: number) {
  if (`${ejercicio}-12-31` > todayIso())
    throw noValido(
      'ANNUAL_YEAR_NOT_ENDED',
      `El ejercicio ${ejercicio} no ha terminado`,
    );
}
