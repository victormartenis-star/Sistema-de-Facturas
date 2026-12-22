import { BadRequestException } from '@nestjs/common';
import { and, eq, isNull, sql } from 'drizzle-orm';
import { contratosObra, type Tx } from '@erp/db';
import { CODIGOS_ERROR_FASE67, type AuditEntityType } from '@erp/shared';
import type { AuditService } from '../audit/audit.service';
import { exigirObraAccesible } from '../common/acceso-obra';
import {
  completarIdempotenciaTx,
  reservarIdempotenciaTx,
} from '../common/idempotencia/idempotencia-transaccional';
import type { DbService } from '../db/db.service';
import { dto55 } from '../fase55/ambito';
import { conflicto, noEncontrado } from '../fase64/comun';

interface Cambio<T> {
  respuesta: T;
  /** Sin entidad no hay evento (o el servicio ya los registró). */
  entidadId?: string;
  entidad?: AuditEntityType;
  anterior?: unknown;
  meta?: Record<string, unknown>;
}

/**
 * Escritura de la Fase 67 (y de la 68, con `fase`): idempotencia obligatoria
 * (24 h), cerrojo por empresa y auditoría en la misma transacción.
 */
export function escribir67<T>(
  dbs: DbService,
  audit: AuditService,
  o: {
    entidad: AuditEntityType;
    ruta: string;
    metodo: 'POST' | 'PUT';
    cuerpo: unknown;
    clave: string | undefined;
    version?: number;
    cerrojo: string;
    fase?: 42 | 58 | 59 | 67 | 68 | 69 | 70 | 71 | 72;
  },
  ejecutar: (tx: Tx, companyId: string, userId: string) => Promise<Cambio<T>>,
) {
  if (!o.clave?.trim())
    throw new BadRequestException({
      code: 'IDEMPOTENCY_KEY_REQUIRED',
      message: 'Falta Idempotency-Key',
    });
  const { userId, companyId } = dbs.getContext();
  return dbs.db.transaction(async (tx) => {
    await tx.execute(
      sql`select pg_advisory_xact_lock(hashtext(${`fase${o.fase ?? 67}:${companyId}:${o.cerrojo}`}))`,
    );
    const idem = await reservarIdempotenciaTx(tx, {
      companyId,
      userId,
      clave: o.clave!,
      ruta: `/${o.ruta}`,
      metodo: o.metodo,
      cuerpo: o.cuerpo,
      contexto: { version: o.version ?? null },
    });
    if (idem.repetida) return idem.respuesta as ReturnType<typeof dto55<T>>;
    const c = await ejecutar(tx, companyId, userId);
    const dto = dto55(c.respuesta);
    await completarIdempotenciaTx(
      tx,
      idem.id,
      o.metodo === 'POST' ? 201 : 200,
      dto,
    );
    if (c.entidadId)
      await audit.registrar(tx, {
        entityType: c.entidad ?? o.entidad,
        entityId: c.entidadId,
        action: c.anterior ? 'update' : 'create',
        oldData: c.anterior ? dto55(c.anterior) : undefined,
        newData: dto,
        meta: { fase: o.fase ?? 67, ...c.meta },
      });
    return dto;
  });
}

/**
 * Contrato de obra de la empresa, visible para el usuario. Con `cliente`,
 * además tiene que ser un contrato con el cliente.
 */
export async function exigirContrato(
  dbs: DbService,
  db: Tx | DbService['db'],
  id: string,
  o: { cliente?: boolean; tx?: Tx } = {},
) {
  const [c] = await db
    .select()
    .from(contratosObra)
    .where(
      and(
        eq(contratosObra.id, id),
        eq(contratosObra.companyId, dbs.getCompanyId()),
        isNull(contratosObra.deletedAt),
      ),
    )
    .limit(1);
  if (!c) throw noEncontrado('CONTRACT_NOT_FOUND', 'Contrato no encontrado');
  try {
    await exigirObraAccesible(
      dbs,
      c.projectId,
      o.tx ? { tx: o.tx } : undefined,
    );
  } catch {
    // Un contrato de una obra ajena no se revela.
    throw noEncontrado('CONTRACT_NOT_FOUND', 'Contrato no encontrado');
  }
  if (o.cliente && c.tipo !== 'cliente')
    throw conflicto(
      CODIGOS_ERROR_FASE67.CONTRATO_NO_CLIENTE,
      'La revisión de precios se pacta en el contrato con el cliente',
    );
  return c;
}
