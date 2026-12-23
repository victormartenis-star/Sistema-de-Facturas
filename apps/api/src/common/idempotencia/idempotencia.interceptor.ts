import {
  BadRequestException,
  CallHandler,
  ConflictException,
  ExecutionContext,
  ForbiddenException,
  HttpException,
  Injectable,
  Logger,
  NestInterceptor,
} from '@nestjs/common';
import { and, eq, isNull, lt, sql } from 'drizzle-orm';
import { createHash, scrypt } from 'node:crypto';
import { promisify } from 'node:util';
import type { Request, Response } from 'express';
import { catchError, from, mergeMap, Observable, of, throwError } from 'rxjs';
import { getDb, idempotencyKeys } from '@erp/db';
import { jsonCanonico } from '@erp/shared';
import type { AuthenticatedRequest } from '../../auth/jwt-auth.guard';
import { DbService } from '../../db/db.service';
import { parsearIfMatch } from '../version';

/** SHA-256 hex (64 caracteres) del JSON canónico del cuerpo. */
export function hashCuerpo(cuerpo: unknown): string {
  return createHash('sha256').update(jsonCanonico(cuerpo)).digest('hex');
}

const derivar = promisify<string, string, number, Buffer>(scrypt);

/**
 * Lo que identifica la petición. El fichero cuenta por su contenido, y las
 * contraseñas pasan por `scrypt`: su huella rápida no debe quedar guardada.
 */
async function contenidoDe(
  cuerpo: unknown,
  clave: string,
  fichero?: { originalname: string; mimetype: string; buffer: Buffer },
): Promise<unknown> {
  let contenido = cuerpo;
  if (cuerpo && typeof cuerpo === 'object' && !Array.isArray(cuerpo)) {
    const copia: Record<string, unknown> = { ...cuerpo };
    for (const [campo, valor] of Object.entries(copia)) {
      if (/password/i.test(campo) && typeof valor === 'string') {
        copia[campo] = (await derivar(valor, clave, 32)).toString('hex');
      }
    }
    contenido = copia;
  }
  if (!fichero) return contenido;
  return {
    cuerpo: contenido,
    fichero: [
      fichero.originalname,
      fichero.mimetype,
      createHash('sha256').update(fichero.buffer).digest('hex'),
    ],
  };
}

export const CODIGO_CLAVE_REUTILIZADA = 'IDEMPOTENCY_KEY_REUSED';
export const CODIGO_EN_CURSO = 'IDEMPOTENCY_IN_PROGRESS';
export const CODIGO_RESULTADO_INCIERTO = 'IDEMPOTENCY_OUTCOME_UNKNOWN';

const MAX_LONGITUD_CLAVE = 255;
/** Tiempo que una petición "procesando" se considera viva. */
const BLOQUEO_SEGUNDOS = 60;
/** Vigencia de una clave. */
const VIGENCIA_HORAS = 24;

type Adquisicion =
  { id: string } | { replay: { status: number; body: unknown } };

/**
 * Idempotencia por cabecera `Idempotency-Key` (se aplica con `@Idempotente()`).
 *
 * La respuesta se puede repetir durante 24 h para el mismo actor y la misma
 * petición, incluida la precondición If-Match. Si falla con un 4xx se libera
 * la clave. Tras 60 s sin resultado se informa de un desenlace incierto
 * hasta que termine el handler o expire la clave. La fila y el negocio se
 * confirman por separado, así que repetir en ese intervalo podría duplicar
 * una operación ya confirmada. La purga periódica retira filas vencidas.
 */
@Injectable()
export class IdempotenciaInterceptor implements NestInterceptor {
  private readonly logger = new Logger(IdempotenciaInterceptor.name);

  constructor(private readonly dbs: DbService) {}

  async intercept(
    context: ExecutionContext,
    next: CallHandler,
  ): Promise<Observable<unknown>> {
    const http = context.switchToHttp();
    const req = http.getRequest<AuthenticatedRequest & Request>();
    const res = http.getResponse<Response>();

    const cabecera = req.headers['idempotency-key'];
    const clave = (Array.isArray(cabecera) ? cabecera[0] : cabecera)?.trim();
    if (!clave) return next.handle();
    if (clave.length > MAX_LONGITUD_CLAVE) {
      throw new BadRequestException({
        code: 'IDEMPOTENCY_KEY_TOO_LONG',
        message: `Idempotency-Key supera ${MAX_LONGITUD_CLAVE} caracteres`,
      });
    }
    // Sin identidad (ruta pública) no hay ámbito de empresa: sin cambios.
    const companyId = req.user?.companyId;
    if (!companyId) return next.handle();

    const metodo = req.method.toUpperCase();
    const ruta = (req.originalUrl ?? req.url).split('?')[0];
    const version = parsearIfMatch(req.headers['if-match']);
    const consulta = req.query;
    const contexto = hashCuerpo({ version: version ?? null, consulta });
    const contextoVacio =
      version === undefined && Object.keys(consulta).length === 0;
    const hash = hashCuerpo(await contenidoDe(req.body, clave, req.file));
    const db = getDb();

    const adq = await this.adquirir(
      companyId,
      req.user?.sub ?? null,
      clave,
      metodo,
      ruta,
      hash,
      contexto,
      contextoVacio,
      res,
    );
    if ('replay' in adq) {
      await this.exigirObraAccesible(adq.replay.body);
      res.setHeader('Idempotent-Replayed', 'true');
      res.status(adq.replay.status);
      return of(adq.replay.body);
    }
    const id = adq.id;
    const codigoOk = res.statusCode;

    return next.handle().pipe(
      mergeMap((cuerpo: unknown) =>
        from(
          (async () => {
            try {
              // Round-trip JSON: lo guardado es lo que el cliente recibió.
              const guardado: unknown = JSON.parse(
                JSON.stringify(cuerpo ?? null),
              );
              // Estado propio de la fila de idempotencia (no es el de un
              // documento de negocio): se construye aparte para no confundir
              // al test de arquitectura de `cambiar-estado.ts`.
              const completada: Partial<typeof idempotencyKeys.$inferInsert> = {
                status: 'completada',
                responseStatus: codigoOk,
                responseBody: guardado,
                lockedUntil: null,
              };
              await db
                .update(idempotencyKeys)
                .set(completada)
                .where(eq(idempotencyKeys.id, id));
            } catch {
              // El negocio ya hizo commit: no se falla la respuesta por esto.
              this.logger.error('No se pudo guardar la respuesta idempotente');
            }
            return cuerpo;
          })(),
        ),
      ),
      catchError((err: unknown) => {
        // Un fallo inesperado puede haber ocurrido después del commit.
        const rechazado =
          err instanceof HttpException
            ? err.getStatus() >= 400 && err.getStatus() < 500
            : err instanceof Error && err.name === 'ZodError';
        if (!rechazado) return throwError(() => err);
        return from(
          db
            .delete(idempotencyKeys)
            .where(eq(idempotencyKeys.id, id))
            .catch(() =>
              this.logger.error('No se pudo liberar la clave idempotente'),
            ),
        ).pipe(mergeMap(() => throwError(() => err)));
      }),
    );
  }

  /** Lo guardado no se repite a quien ha perdido el acceso a su obra. */
  private async exigirObraAccesible(respuesta: unknown): Promise<void> {
    const obra = (respuesta as { projectId?: unknown } | null)?.projectId;
    if (typeof obra !== 'string') return;
    const accesibles = await this.dbs.getObrasAccesibles();
    if (accesibles !== null && !accesibles.includes(obra)) {
      throw new ForbiddenException({
        code: 'PROJECT_ACCESS_DENIED',
        message: 'No tienes acceso a esa obra',
      });
    }
  }

  /** Id de la fila de la que esta petición es dueña, o la respuesta a repetir. */
  private async adquirir(
    companyId: string,
    userId: string | null,
    clave: string,
    metodo: string,
    ruta: string,
    hash: string,
    contexto: string,
    contextoVacio: boolean,
    res: Response,
  ): Promise<Adquisicion> {
    const db = getDb();
    const bloqueo = sql`now() + ${BLOQUEO_SEGUNDOS} * interval '1 second'`;
    for (let intento = 0; intento < 3; intento++) {
      const [propia] = await db
        .insert(idempotencyKeys)
        .values({
          companyId,
          userId,
          key: clave,
          method: metodo,
          path: ruta,
          requestHash: hash,
          requestContextHash: contexto,
          status: 'procesando',
          lockedUntil: bloqueo,
          expiresAt: sql`now() + ${VIGENCIA_HORAS} * interval '1 hour'`,
        })
        .onConflictDoNothing({
          target: [idempotencyKeys.companyId, idempotencyKeys.key],
        })
        .returning({ id: idempotencyKeys.id });
      if (propia) return { id: propia.id };

      const [existente] = await db
        .select({
          id: idempotencyKeys.id,
          method: idempotencyKeys.method,
          path: idempotencyKeys.path,
          requestHash: idempotencyKeys.requestHash,
          requestContextHash: idempotencyKeys.requestContextHash,
          userId: idempotencyKeys.userId,
          status: idempotencyKeys.status,
          responseStatus: idempotencyKeys.responseStatus,
          responseBody: idempotencyKeys.responseBody,
          caducada: sql<boolean>`${idempotencyKeys.expiresAt} < now()`,
          bloqueoVigente: sql<boolean>`coalesce(${idempotencyKeys.lockedUntil} > now(), false)`,
        })
        .from(idempotencyKeys)
        .where(
          and(
            eq(idempotencyKeys.companyId, companyId),
            eq(idempotencyKeys.key, clave),
          ),
        )
        .limit(1);
      if (!existente) continue; // borrada entre el INSERT y el SELECT

      if (existente.caducada) {
        await db
          .delete(idempotencyKeys)
          .where(
            and(
              eq(idempotencyKeys.id, existente.id),
              lt(idempotencyKeys.expiresAt, sql`now()`),
            ),
          );
        continue;
      }
      if (
        existente.method !== metodo ||
        existente.path !== ruta ||
        existente.requestHash !== hash ||
        (existente.userId !== null && existente.userId !== userId) ||
        (existente.requestContextHash === null
          ? !contextoVacio
          : existente.requestContextHash !== contexto)
      ) {
        throw new ConflictException({
          code: CODIGO_CLAVE_REUTILIZADA,
          message: 'La Idempotency-Key ya se usó con otra petición',
        });
      }
      if (existente.status === 'completada') {
        if (existente.userId !== userId) {
          throw new ConflictException({
            code: CODIGO_CLAVE_REUTILIZADA,
            message: 'La Idempotency-Key ya se usó con otra petición',
          });
        }
        return {
          replay: {
            status: existente.responseStatus ?? 200,
            body: existente.responseBody,
          },
        };
      }
      if (!existente.bloqueoVigente && existente.requestContextHash !== null) {
        throw new ConflictException({
          code: CODIGO_RESULTADO_INCIERTO,
          message:
            'Compruebe el resultado de la operación antes de volver a enviarla',
        });
      }
      if (!existente.bloqueoVigente) {
        const [tomada] = await db
          .update(idempotencyKeys)
          .set({ lockedUntil: bloqueo, requestContextHash: contexto, userId })
          .where(
            and(
              eq(idempotencyKeys.id, existente.id),
              eq(idempotencyKeys.status, 'procesando'),
              isNull(idempotencyKeys.requestContextHash),
              lt(idempotencyKeys.lockedUntil, sql`now()`),
            ),
          )
          .returning({ id: idempotencyKeys.id });
        if (tomada) return { id: tomada.id };
      }
      res.setHeader('Retry-After', '1');
      throw new ConflictException({
        code: CODIGO_EN_CURSO,
        message: 'Hay una petición con esta Idempotency-Key en curso',
      });
    }
    res.setHeader('Retry-After', '1');
    throw new ConflictException({
      code: CODIGO_EN_CURSO,
      message: 'No se pudo adquirir la Idempotency-Key, reintente',
    });
  }
}
