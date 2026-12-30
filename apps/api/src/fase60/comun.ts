import { and, eq, isNull, sql } from 'drizzle-orm';
import {
  relatedParties as partes,
  relatedPartyAccounts as cuentas,
  type Tx,
} from '@erp/db';
import { hoyMadrid } from '@erp/shared';
import type { AuditService } from '../audit/audit.service';
import type { DbService } from '../db/db.service';
import { escribir56 } from '../fase56/escritura';
import { noEncontrado, noValido } from '../fase64/comun';

export type Parte = typeof partes.$inferSelect;

/** Una escritura de vinculadas cada vez por empresa, idempotente y auditada. */
export function escribir60<T>(
  dbs: DbService,
  audit: AuditService,
  o: Omit<Parameters<typeof escribir56>[2], 'fase'>,
  fn: Parameters<typeof escribir56<T>>[3],
) {
  return escribir56(
    dbs,
    audit,
    { ...o, ruta: `/vinculadas/${o.ruta}`, fase: 60 },
    async (tx, companyId, userId) => {
      await tx.execute(
        sql`select pg_advisory_xact_lock(hashtext(${`vinculadas:${companyId}`}))`,
      );
      return fn(tx, companyId, userId);
    },
  );
}

export const exigirPasada = (fecha: string) => {
  if (fecha > hoyMadrid())
    throw noValido('RELATED_DATE_INVALID', 'La fecha no puede ser futura');
};

export async function buscarParte(tx: Tx, companyId: string, id: string) {
  const [p] = await tx
    .select()
    .from(partes)
    .where(and(eq(partes.companyId, companyId), eq(partes.id, id)))
    .for('no key update');
  if (!p)
    throw noEncontrado(
      'RELATED_PARTY_NOT_FOUND',
      'Parte vinculada no encontrada',
    );
  return p;
}

/** Cuenta del mayor marcada y todavía en vigor. */
export async function buscarCuenta(tx: Tx, companyId: string, id: string) {
  const [c] = await tx
    .select()
    .from(cuentas)
    .where(
      and(
        eq(cuentas.companyId, companyId),
        eq(cuentas.id, id),
        isNull(cuentas.removedAt),
      ),
    )
    .for('no key update');
  if (!c)
    throw noEncontrado(
      'RELATED_ACCOUNT_NOT_FOUND',
      'Cuenta vinculada no encontrada',
    );
  return c;
}
