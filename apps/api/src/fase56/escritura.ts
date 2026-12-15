import { BadRequestException, ConflictException } from '@nestjs/common';
import { and, eq } from 'drizzle-orm';
import { fiscalPeriods, type Tx } from '@erp/db';
import type { AuditService } from '../audit/audit.service';
import {
  completarIdempotenciaTx,
  reservarIdempotenciaTx,
} from '../common/idempotencia/idempotencia-transaccional';
import type { ContabilidadService } from '../contabilidad/contabilidad.service';
import type { DbService } from '../db/db.service';
import { ambito55, dto55 } from '../fase55/ambito';

interface Cambio<T> {
  respuesta: T;
  /** Sin entidad no hay evento propio: ya lo registró la operación interna. */
  entidadId?: string;
  anterior?: unknown;
}

/** Mutación con empresa completa, idempotencia obligatoria y auditoría atómica. */
export function escribir56<T>(
  dbs: DbService,
  audit: AuditService,
  o: {
    entidad: string;
    ruta: string;
    metodo: 'POST' | 'PUT' | 'PATCH';
    cuerpo: unknown;
    clave: string | undefined;
    version?: number;
    fase?: number;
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
    // Estos datos son de toda la empresa: un usuario limitado a obras no entra.
    await ambito55(dbs, tx);
    const idem = await reservarIdempotenciaTx(tx, {
      companyId,
      userId,
      clave: o.clave,
      ruta: o.ruta,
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
        entityType: o.entidad,
        entityId: c.entidadId,
        action: c.anterior ? 'update' : 'create',
        oldData: c.anterior ? dto55(c.anterior) : undefined,
        newData: dto,
        meta: { fase: o.fase ?? 56 },
      });
    return dto;
  });
}

/** Bloquea el periodo, como hace cualquier asiento, y exige que siga abierto. */
export async function exigirMesAbierto56(
  tx: Tx,
  contabilidad: ContabilidadService,
  companyId: string,
  ejercicio: number,
  mes: number,
) {
  await contabilidad.bloquearPeriodoEnTx(tx, companyId, ejercicio, mes);
  const [p] = await tx
    .select({ status: fiscalPeriods.status })
    .from(fiscalPeriods)
    .where(
      and(
        eq(fiscalPeriods.companyId, companyId),
        eq(fiscalPeriods.year, ejercicio),
        eq(fiscalPeriods.month, mes),
      ),
    );
  if (p?.status === 'cerrado')
    throw new ConflictException({
      code: 'CLOSE_PERIOD_CLOSED',
      message: `El periodo ${mes}/${ejercicio} está cerrado: reábrelo para cambiarlo`,
    });
}
