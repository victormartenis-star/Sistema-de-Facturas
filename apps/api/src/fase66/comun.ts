import { BadRequestException } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import type { Tx } from '@erp/db';
import {
  CODIGOS_ERROR_FASE66,
  mesDeFechaIso,
  periodoComprasSchema,
  hoyMadrid,
  type AuditEntityType,
} from '@erp/shared';
import type { AuditService } from '../audit/audit.service';
import {
  completarIdempotenciaTx,
  reservarIdempotenciaTx,
} from '../common/idempotencia/idempotencia-transaccional';
import { exigirIfMatchPositivo } from '../common/version';
import type { DbService } from '../db/db.service';
import { dto55 } from '../fase55/ambito';
import { noValido } from '../fase64/comun';
import { ultimoDia } from '../fase65/comun';

export { ultimoDia };

/** Facturas de compra que cuentan como gasto: aprobadas o pagadas. */
export const FACTURA_COMPRA_FIRME = sql`kind = 'compra' AND status IN ('aprobada', 'pagada') AND deleted_at IS NULL`;

/** Mes pedido (o el actual), su primer y último día; un mes futuro es 400. */
export function mesDe(periodo?: string) {
  const hoy = hoyMadrid();
  const actual = mesDeFechaIso(hoy);
  const p = periodo ?? actual;
  if (!periodoComprasSchema.safeParse(p).success)
    throw noValido('VALIDATION_ERROR', 'Mes esperado: AAAA-MM');
  if (p > actual)
    throw new BadRequestException({
      code: 'PROCUREMENT_PERIOD_IN_FUTURE',
      message: `El mes ${p} es posterior al mes en curso (${actual})`,
    });
  return {
    periodo: p,
    desde: `${p}-01`,
    hasta: p === actual ? hoy : ultimoDia(p),
    enCurso: p === actual,
  };
}

/** Un mes sin cerrar todavía no se puede congelar. */
export function exigirMesCerrado(periodo: string) {
  if (mesDe(periodo).enCurso)
    throw new BadRequestException({
      code: CODIGOS_ERROR_FASE66.PERIODO_ABIERTO,
      message: `El mes ${periodo} aún no ha terminado`,
    });
}

export const versionOpcional = (
  ifMatch: string | undefined,
  recurso: string,
) =>
  ifMatch === undefined ? undefined : exigirIfMatchPositivo(ifMatch, recurso);

interface Cambio<T> {
  respuesta: T;
  /** Sin entidad no hay evento: no cambió nada. */
  entidadId?: string;
  entidad?: AuditEntityType;
  anterior?: unknown;
  meta?: Record<string, unknown>;
}

/**
 * Escritura de la Fase 66: idempotencia obligatoria, cerrojo por empresa y
 * auditoría en la misma transacción.
 */
export function escribir66<T>(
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
    aislamiento?: 'repeatable read';
  },
  ejecutar: (tx: Tx, companyId: string, userId: string) => Promise<Cambio<T>>,
) {
  if (!o.clave?.trim())
    throw new BadRequestException({
      code: 'IDEMPOTENCY_KEY_REQUIRED',
      message: 'Falta Idempotency-Key',
    });
  const { userId, companyId } = dbs.getContext();
  return dbs.db.transaction(
    async (tx) => {
      await tx.execute(
        sql`select pg_advisory_xact_lock(hashtext(${`compras:${companyId}:${o.cerrojo}`}))`,
      );
      const idem = await reservarIdempotenciaTx(tx, {
        companyId,
        userId,
        clave: o.clave,
        ruta: `/compras/${o.ruta}`,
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
          meta: { fase: 66, ...c.meta },
        });
      return dto;
    },
    o.aislamiento ? { isolationLevel: o.aislamiento } : undefined,
  );
}
