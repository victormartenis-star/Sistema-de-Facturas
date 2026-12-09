import { NotFoundException } from '@nestjs/common';
import { and, eq, inArray, isNull, type SQL } from 'drizzle-orm';
import type { PgColumn } from 'drizzle-orm/pg-core';
import { projects, type Tx } from '@erp/db';
import type { DbService } from '../db/db.service';

/**
 * Visibilidad por obra (`getObrasAccesibles`) para los módulos satélite que
 * guardan `project_id` (auditoría transversal de las 20 fases): mismo
 * criterio que el núcleo — los roles restringidos (`obra`, `cliente`) solo
 * ven y tocan sus obras, y una obra ajena o de otra empresa responde 404
 * `PROJECT_NOT_FOUND`, sin revelar que existe.
 */

export function obraNoEncontrada(): NotFoundException {
  return new NotFoundException({
    code: 'PROJECT_NOT_FOUND',
    message: 'Obra no encontrada',
  });
}

/**
 * Exige que la obra exista en la empresa del usuario, no esté borrada y sea
 * accesible para su rol. Evita colgar registros de una obra de otra empresa
 * (la FK de `project_id` solo comprueba que la obra exista).
 */
export async function exigirObraAccesible(
  dbs: DbService,
  projectId: string,
  opciones?: { tx: Tx; bloquear?: boolean },
): Promise<void> {
  const allowed = await dbs.getObrasAccesibles(opciones?.tx);
  if (allowed !== null && !allowed.includes(projectId)) {
    throw obraNoEncontrada();
  }
  const consulta = (opciones?.tx ?? dbs.db)
    .select({ id: projects.id })
    .from(projects)
    .where(
      and(
        eq(projects.id, projectId),
        eq(projects.companyId, dbs.getCompanyId()),
        isNull(projects.deletedAt),
      ),
    )
    .limit(1);
  // `NO KEY UPDATE` serializa igual frente a otros bloqueos de la obra, pero
  // no frena el `KEY SHARE` de las FK: un alta aislada que referencie la obra
  // (p. ej. la alerta PRL/CAE de un intento bloqueado) no espera a esta tx.
  const [row] = await (opciones?.bloquear
    ? consulta.for('no key update')
    : consulta);
  if (!row) throw obraNoEncontrada();
}

/**
 * Filtro de listado por obras accesibles. Devuelve `null` si el usuario no
 * puede ver nada (lista vacía sin consultar), `undefined` si no hay
 * restricción, o la condición `project_id IN (...)`. Si se filtra por una
 * obra concreta no accesible, también `null`.
 */
export async function filtroObrasAccesibles(
  dbs: DbService,
  columna: PgColumn,
  projectId?: string | null,
): Promise<SQL | undefined | null> {
  const allowed = await dbs.getObrasAccesibles();
  if (allowed === null) return undefined;
  if (allowed.length === 0) return null;
  if (projectId && !allowed.includes(projectId)) return null;
  return inArray(columna, allowed);
}

/** Tras leer una fila por id: 404 si su obra no es accesible para el rol. */
export async function exigirFilaVisible(
  dbs: DbService,
  projectId: string | null,
  noEncontrado: () => Error,
): Promise<void> {
  const allowed = await dbs.getObrasAccesibles();
  if (allowed === null) return;
  if (!projectId || !allowed.includes(projectId)) throw noEncontrado();
}
