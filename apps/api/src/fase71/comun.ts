import { ForbiddenException } from '@nestjs/common';
import type { Tx } from '@erp/db';
import {
  CODIGOS_ERROR_FASE71 as E,
  ErrorFase42,
  ErrorFase71,
  hoyMadrid,
} from '@erp/shared';
import type { DbService } from '../db/db.service';
import { dto55 } from '../fase55/ambito';
import { noValido } from '../fase64/comun';

/** La financiación, los covenants y los excedentes son de toda la empresa. */
export async function ambitoEmpresa71(dbs: DbService, tx?: Tx) {
  if ((await dbs.getObrasAccesibles(tx)) !== null)
    throw new ForbiddenException({
      code: E.ALCANCE,
      message:
        'La financiación bancaria abarca toda la empresa y tu acceso está limitado a algunas obras',
    });
}

/** Lectura con una sola foto de la base. */
export function leer71<T>(
  dbs: DbService,
  fn: (tx: Tx, companyId: string) => Promise<T>,
) {
  return dbs.db.transaction(
    async (tx) => {
      await ambitoEmpresa71(dbs, tx);
      return dto55(await fn(tx, dbs.getCompanyId()));
    },
    { isolationLevel: 'repeatable read', accessMode: 'read only' },
  );
}

/** Rechazo de una regla pura → 422 con su código. */
export function regla71<T>(fn: () => T): T {
  try {
    return fn();
  } catch (e) {
    if (e instanceof ErrorFase71 || e instanceof ErrorFase42)
      throw noValido(E.DATOS, e.message);
    throw e;
  }
}

export function exigirNoFutura(fecha: string) {
  if (fecha > hoyMadrid())
    throw noValido(E.FECHA, 'La fecha no puede ser futura');
}
