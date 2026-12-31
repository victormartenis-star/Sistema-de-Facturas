import { BadRequestException } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import type { Tx } from '@erp/db';
import {
  CODIGOS_ERROR_FASE65,
  addMonths,
  mesDeFechaIso,
  periodoEconomiaSchema,
  hoyMadrid,
  type AuditEntityType,
} from '@erp/shared';
import type { AuditService } from '../audit/audit.service';
import {
  completarIdempotenciaTx,
  reservarIdempotenciaTx,
} from '../common/idempotencia/idempotencia-transaccional';
import type { DbService } from '../db/db.service';
import { exigirObraAccesible } from '../common/acceso-obra';
import { dto55 } from '../fase55/ambito';
import { noValido } from '../fase64/comun';

/** Estados de obra que ya no producen. */
export const OBRA_TERMINADA = ['finalizada', 'garantia', 'cerrada'] as const;
/** Obras que pasan por el comité: las que se ejecutan o acaban de terminar. */
export const OBRA_EN_COMITE = [
  'adjudicada',
  'en_curso',
  'pausada',
  'finalizada',
] as const;

export interface Corte {
  periodo: string;
  /** Último día del mes, u hoy si es el mes en curso. */
  fecha: string;
}

/** Mes pedido (o el actual) y su fecha de corte; un mes futuro es 400. */
export function corteDe(periodo?: string): Corte {
  const hoy = hoyMadrid();
  const actual = mesDeFechaIso(hoy);
  const p = periodo ?? actual;
  if (!periodoEconomiaSchema.safeParse(p).success)
    throw noValido('VALIDATION_ERROR', 'Mes esperado: AAAA-MM');
  if (p > actual)
    throw new BadRequestException({
      code: CODIGOS_ERROR_FASE65.PERIODO_FUTURO,
      message: `El mes ${p} es posterior al mes en curso (${actual})`,
    });
  if (p === actual) return { periodo: p, fecha: hoy };
  return { periodo: p, fecha: ultimoDia(p) };
}

/** Último día del mes: el día anterior al 1 del mes siguiente. */
export function ultimoDia(periodo: string): string {
  const d = new Date(`${addMonths(`${periodo}-01`, 1)}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() - 1);
  return d.toISOString().slice(0, 10);
}

/** Mismo mes doce meses antes, en su último día. */
export const haceUnAnio = (corte: Corte) =>
  ultimoDia(addMonths(`${corte.periodo}-01`, -12).slice(0, 7));

interface Cambio<T> {
  respuesta: T;
  /** Sin entidad no hay evento: no cambió nada. */
  entidadId?: string;
  entidad?: AuditEntityType;
  anterior?: unknown;
  meta?: Record<string, unknown>;
}

/**
 * Escritura de la Fase 65: idempotencia obligatoria y auditoría en la misma
 * transacción. A diferencia de las fases fiscales, un jefe de obra puede
 * escribir: el perímetro de obras lo comprueba cada operación.
 */
export function escribir65<T>(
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
    /** Obra que debe seguir siendo accesible, también al repetir. */
    obra?: string;
    /** Otra comprobación de acceso que también vale para las repeticiones. */
    acceso?: (tx: Tx) => Promise<void>;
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
    // El mismo cerrojo para todo lo que toca un mes de comité o una obra.
    await tx.execute(
      sql`select pg_advisory_xact_lock(hashtext(${`economia-obra:${companyId}:${o.cerrojo}`}))`,
    );
    if (o.obra) await exigirObraAccesible(dbs, o.obra, { tx });
    if (o.acceso) await o.acceso(tx);
    const idem = await reservarIdempotenciaTx(tx, {
      companyId,
      userId,
      clave: o.clave,
      ruta: `/obras/${o.ruta}`,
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
        meta: { fase: 65, ...c.meta },
      });
    return dto;
  });
}
