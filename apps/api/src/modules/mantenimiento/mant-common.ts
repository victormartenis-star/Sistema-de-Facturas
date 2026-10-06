import { NotFoundException } from '@nestjs/common';
import { and, eq, isNull } from 'drizzle-orm';
import {
  Db,
  MantEdificio,
  contacts,
  mantEdificios,
  trabajadores,
} from '@erp/db';

/**
 * Búsquedas compartidas por los cinco módulos de mantenimiento. Todas
 * filtran por empresa y descartan borrados lógicos: un id de otra empresa
 * responde igual que uno inexistente (404), sin filtrar su existencia.
 */

export const toNum = (v: string | null): number | null =>
  v === null ? null : Number(v);

export async function findEdificioRow(
  db: Db,
  companyId: string,
  id: string,
): Promise<MantEdificio> {
  const [row] = await db
    .select()
    .from(mantEdificios)
    .where(
      and(
        eq(mantEdificios.id, id),
        eq(mantEdificios.companyId, companyId),
        isNull(mantEdificios.deletedAt),
      ),
    )
    .limit(1);
  if (!row) throw new NotFoundException('Edificio no encontrado');
  return row;
}

export async function findContactNombre(
  db: Db,
  companyId: string,
  id: string,
): Promise<string> {
  const [row] = await db
    .select({ legalName: contacts.legalName })
    .from(contacts)
    .where(
      and(
        eq(contacts.id, id),
        eq(contacts.companyId, companyId),
        isNull(contacts.deletedAt),
      ),
    )
    .limit(1);
  if (!row) throw new NotFoundException('Contacto no encontrado');
  return row.legalName;
}

export async function findTrabajadorRow(
  db: Db,
  companyId: string,
  id: string,
): Promise<{ nombre: string; ordinaryRateDefault: string | null }> {
  const [row] = await db
    .select({
      nombre: trabajadores.nombre,
      ordinaryRateDefault: trabajadores.ordinaryRateDefault,
    })
    .from(trabajadores)
    .where(
      and(
        eq(trabajadores.id, id),
        eq(trabajadores.companyId, companyId),
        isNull(trabajadores.deletedAt),
      ),
    )
    .limit(1);
  if (!row) throw new NotFoundException('Trabajador no encontrado');
  return row;
}
