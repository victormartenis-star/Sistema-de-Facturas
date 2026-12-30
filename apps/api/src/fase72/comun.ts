import { ForbiddenException } from '@nestjs/common';
import { and, eq, isNull } from 'drizzle-orm';
import { users, type Tx } from '@erp/db';
import {
  CODIGOS_ERROR_FASE72 as E,
  ROLES_EXTERNOS,
  tieneRol,
  hoyMadrid,
} from '@erp/shared';
import type { DbService } from '../db/db.service';
import { dto55 } from '../fase55/ambito';
import { noValido } from '../fase64/comun';

/**
 * Lectura con una sola foto de la base. `obras` es `null` si el usuario ve
 * toda la empresa, o la lista de sus obras.
 */
export function leer72<T>(
  dbs: DbService,
  fn: (tx: Tx, companyId: string, obras: string[] | null) => Promise<T>,
) {
  return dbs.db.transaction(
    async (tx) =>
      dto55(await fn(tx, dbs.getCompanyId(), await dbs.getObrasAccesibles(tx))),
    { isolationLevel: 'repeatable read', accessMode: 'read only' },
  );
}

/** Seguros, continuidad e informes abarcan toda la empresa. */
export function exigirEmpresa72(obras: string[] | null) {
  if (obras !== null)
    throw new ForbiddenException({
      code: E.ALCANCE,
      message:
        'Este registro abarca toda la empresa y tu acceso está limitado a algunas obras',
    });
}

export function exigirNoFutura72(fecha: string) {
  if (fecha > hoyMadrid())
    throw noValido(E.FECHA, 'La fecha no puede ser futura');
}

/** El responsable es una persona activa de la empresa, no un usuario externo. */
export async function exigirResponsable(
  tx: Tx,
  companyId: string,
  id: string,
): Promise<void> {
  const [u] = await tx
    .select({ role: users.role })
    .from(users)
    .where(
      and(
        eq(users.companyId, companyId),
        eq(users.id, id),
        eq(users.isActive, true),
        isNull(users.deletedAt),
      ),
    );
  if (!u || tieneRol(u.role, ROLES_EXTERNOS))
    throw noValido(
      E.RESPONSABLE,
      'El responsable debe ser un usuario interno y activo de tu empresa',
    );
}

/** Agrupa por clave conservando el orden. */
export function agrupar<T>(filas: readonly T[], clave: (f: T) => string) {
  const m = new Map<string, T[]>();
  for (const f of filas) {
    const g = m.get(clave(f));
    if (g) g.push(f);
    else m.set(clave(f), [f]);
  }
  return m;
}
