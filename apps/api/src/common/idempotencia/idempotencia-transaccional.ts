import { BadRequestException, ConflictException } from '@nestjs/common';
import { idempotencyKeys, type Tx } from '@erp/db';
import { and, eq, lt, sql } from 'drizzle-orm';
import {
  CODIGO_CLAVE_REUTILIZADA,
  CODIGO_EN_CURSO,
  hashCuerpo,
} from './idempotencia.interceptor';

export async function reservarIdempotenciaTx(
  tx: Tx,
  opciones: {
    companyId: string;
    userId: string;
    clave?: string;
    ruta: string;
    metodo: 'POST' | 'PUT' | 'PATCH';
    cuerpo: unknown;
    contexto: unknown;
  },
): Promise<
  { repetida: true; respuesta: unknown } | { repetida: false; id?: string }
> {
  const clave = opciones.clave?.trim();
  if (clave === undefined) return { repetida: false };
  if (!clave || clave.length > 255 || /\p{Cc}/u.test(clave)) {
    throw new BadRequestException({
      code: 'IDEMPOTENCY_KEY_INVALID',
      message: 'Idempotency-Key debe tener entre 1 y 255 caracteres válidos',
    });
  }
  const { companyId, userId, metodo, ruta, cuerpo, contexto } = opciones;
  const reserva = {
    userId,
    method: metodo,
    path: ruta,
    requestHash: hashCuerpo(cuerpo),
    requestContextHash: hashCuerpo(contexto),
    status: 'procesando',
    expiresAt: sql`now() + interval '24 hours'`,
    responseStatus: null,
    responseBody: null,
    lockedUntil: null,
  };
  const [registro] = await tx
    .insert(idempotencyKeys)
    .values({ ...reserva, companyId, key: clave })
    .onConflictDoUpdate({
      target: [idempotencyKeys.companyId, idempotencyKeys.key],
      set: reserva,
      setWhere: lt(idempotencyKeys.expiresAt, sql`now()`),
    })
    .returning({ id: idempotencyKeys.id });
  if (registro) return { repetida: false, id: registro.id };
  const [existente] = await tx
    .select()
    .from(idempotencyKeys)
    .where(
      and(
        eq(idempotencyKeys.companyId, companyId),
        eq(idempotencyKeys.key, clave),
      ),
    );
  if (
    existente.userId !== userId ||
    existente.method !== metodo ||
    existente.path !== ruta ||
    existente.requestHash !== reserva.requestHash ||
    existente.requestContextHash !== reserva.requestContextHash
  ) {
    throw new ConflictException({
      code: CODIGO_CLAVE_REUTILIZADA,
      message: 'La Idempotency-Key ya se usó con otra petición',
    });
  }
  if (existente.status !== 'completada') {
    throw new ConflictException({
      code: CODIGO_EN_CURSO,
      message: 'La petición con esta Idempotency-Key está en curso',
    });
  }
  return { repetida: true, respuesta: existente.responseBody };
}

/** Guarda la respuesta antes de auditar, dentro de la transacción de negocio. */
export async function completarIdempotenciaTx(
  tx: Tx,
  id: string | undefined,
  responseStatus: number,
  responseBody: unknown,
) {
  if (!id) return;
  const completada = { status: 'completada', responseStatus, responseBody };
  await tx
    .update(idempotencyKeys)
    .set(completada)
    .where(eq(idempotencyKeys.id, id));
}
