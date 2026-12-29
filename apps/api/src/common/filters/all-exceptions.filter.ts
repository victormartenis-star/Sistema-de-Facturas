import {
  ArgumentsHost,
  Catch,
  ExceptionFilter,
  HttpException,
} from '@nestjs/common';
import type { Request, Response } from 'express';
import {
  CODIGO_POR_ESTADO,
  ErrorCampo,
  MENSAJE_CONFLICTO_VERSION,
  MENSAJE_ERROR_INTERNO,
  ProblemDetails,
  TITULO_POR_CODIGO,
  TransicionInvalidaError,
} from '@erp/shared';
import { logger } from '../logging/logger';
import { getCorrelationId } from '../request-context';

const RESERVADOS = new Set([
  'type',
  'title',
  'status',
  'detail',
  'instance',
  'errorCode',
  'correlationId',
  'timestamp',
]);

interface Normalizado {
  status: number;
  errorCode: string;
  detail: string;
  errors: ErrorCampo[];
  extras: Record<string, unknown>;
  interno: boolean;
}

function esZodError(
  e: unknown,
): e is { issues: { path: (string | number)[]; message: string }[] } {
  return (
    typeof e === 'object' &&
    e !== null &&
    (e as { name?: unknown }).name === 'ZodError' &&
    Array.isArray((e as { issues?: unknown }).issues)
  );
}

function codigoPostgres(exception: unknown): string | undefined {
  const codigos = new Set(['55P03', '57014', '40P01', '40001', '22003']);
  for (
    let causa = exception, nivel = 0;
    causa instanceof Error && nivel < 5;
    causa = causa.cause, nivel++
  ) {
    const codigo = (causa as Error & { code?: string }).code;
    if (codigo && codigos.has(codigo)) return codigo;
  }
  return undefined;
}

/** Trigger de la Fase 62: la factura cae en un periodo de IVA ya cerrado. */
function periodoIvaCerrado(exception: unknown): string | undefined {
  for (
    let causa = exception, nivel = 0;
    causa instanceof Error && nivel < 5;
    causa = causa.cause, nivel++
  )
    if (
      (causa as Error & { constraint?: string }).constraint ===
      'invoices_periodo_iva_cerrado'
    )
      return causa.message;
  return undefined;
}

function normalizar(exception: unknown): Normalizado {
  if (exception instanceof TransicionInvalidaError) {
    return {
      status: 409,
      errorCode: 'INVALID_TRANSITION',
      detail: exception.message,
      errors: [],
      extras: { error: 'Conflict' },
      interno: false,
    };
  }
  if (esZodError(exception)) {
    return {
      status: 400,
      errorCode: 'VALIDATION_ERROR',
      detail: 'Datos no válidos',
      errors: exception.issues.map((i) => ({
        field: i.path.join('.'),
        message: i.message,
      })),
      extras: {},
      interno: false,
    };
  }
  if (exception instanceof HttpException) {
    const status = exception.getStatus();
    const resp = exception.getResponse();
    const cuerpo: Record<string, unknown> =
      typeof resp === 'string'
        ? { message: resp }
        : { ...(resp as Record<string, unknown>) };
    const code =
      typeof cuerpo.code === 'string'
        ? cuerpo.code
        : (CODIGO_POR_ESTADO[status] ?? `HTTP_${status}`);
    let errors: ErrorCampo[] = Array.isArray(cuerpo.errors)
      ? (cuerpo.errors as ErrorCampo[])
      : [];
    let detail: string;
    let errorCode = code;
    if (Array.isArray(cuerpo.message)) {
      // class-validator: message: string[]
      const msgs = cuerpo.message.map(String);
      errors = msgs.map((message) => ({ field: '', message }));
      detail = msgs.join('; ');
      if (typeof cuerpo.code !== 'string' && status === 400) {
        errorCode = 'VALIDATION_ERROR';
      }
    } else if (typeof cuerpo.message === 'string') {
      detail = cuerpo.message;
    } else if (code === 'VERSION_CONFLICT') {
      detail = MENSAJE_CONFLICTO_VERSION;
    } else {
      detail = TITULO_POR_CODIGO[code] ?? exception.message;
    }
    if (
      typeof cuerpo.code !== 'string' &&
      status === 400 &&
      errors.length > 0
    ) {
      errorCode = 'VALIDATION_ERROR';
    }
    delete cuerpo.message;
    delete cuerpo.errors;
    return {
      status,
      errorCode,
      detail,
      errors,
      extras: cuerpo,
      interno: false,
    };
  }
  const ivaCerrado = periodoIvaCerrado(exception);
  if (ivaCerrado) {
    return {
      status: 409,
      errorCode: 'TAX_PERIOD_CLOSED',
      detail: ivaCerrado,
      errors: [],
      extras: {},
      interno: false,
    };
  }
  const dbCode = codigoPostgres(exception);
  // Un importe calculado (p. ej. base + IVA) no cabe en su columna `numeric`.
  if (dbCode === '22003') {
    return {
      status: 422,
      errorCode: 'AMOUNT_OUT_OF_RANGE',
      detail: 'Algún importe o cantidad supera el máximo admitido',
      errors: [],
      extras: {},
      interno: false,
    };
  }
  if (dbCode) {
    const espera = dbCode === '57014';
    return {
      status: 503,
      errorCode: espera ? 'DB_STATEMENT_TIMEOUT' : 'DB_TRANSACTION_BUSY',
      detail: espera
        ? 'La consulta super? el tiempo disponible'
        : 'La operaci?n encontr? contenci?n transaccional',
      errors: [],
      extras: {},
      interno: false,
    };
  }
  // Errores de middleware de Express (body-parser: 413, JSON mal formado).
  const e = exception as {
    status?: unknown;
    expose?: unknown;
    message?: unknown;
  };
  if (
    typeof e?.status === 'number' &&
    e.status >= 400 &&
    e.status < 500 &&
    e.expose === true
  ) {
    return {
      status: e.status,
      errorCode: CODIGO_POR_ESTADO[e.status] ?? `HTTP_${e.status}`,
      detail: String(e.message),
      errors: [],
      extras: {},
      interno: false,
    };
  }
  return {
    status: 500,
    errorCode: 'INTERNAL_ERROR',
    detail: MENSAJE_ERROR_INTERNO,
    errors: [],
    extras: {},
    interno: true,
  };
}

/**
 * ÚNICO filtro global. Todas las respuestas de error salen como
 * `application/problem+json` (RFC 7807) con `correlationId`, y conservan los
 * miembros de compatibilidad (`message`, `code`, `statusCode`, `errors`,
 * `versionActual`…) que consumen los clientes actuales.
 */
@Catch()
export class AllExceptionsFilter implements ExceptionFilter {
  catch(exception: unknown, host: ArgumentsHost): void {
    const http = host.switchToHttp();
    const req = http.getRequest<Request & { id?: string }>();
    const res = http.getResponse<Response>();
    const n = normalizar(exception);
    const correlationId =
      req.id ??
      (res.getHeader('x-request-id') as string | undefined) ??
      getCorrelationId();
    const instance = (req.originalUrl ?? req.url ?? '').split('?')[0];

    const log = {
      correlationId,
      status: n.status,
      errorCode: n.errorCode,
      method: req.method,
      instance,
    };
    if (
      n.errorCode === 'DB_TRANSACTION_BUSY' ||
      n.errorCode === 'DB_STATEMENT_TIMEOUT' ||
      n.errorCode === 'AUDIT_CHAIN_BUSY'
    ) {
      res.setHeader('Retry-After', '1');
    }
    if (n.interno) {
      logger.error({ ...log, err: exception }, 'http.error');
    } else {
      logger.warn(log, 'http.error');
    }

    if (res.headersSent) {
      // Streaming ya iniciado (SSE): no se puede reescribir la respuesta.
      res.end();
      return;
    }

    const extras = Object.fromEntries(
      Object.entries(n.extras).filter(([k]) => !RESERVADOS.has(k)),
    );
    const cuerpo: ProblemDetails = {
      ...extras,
      type: `https://erp-dintel/errores/${n.errorCode}`,
      title:
        TITULO_POR_CODIGO[n.errorCode] ??
        TITULO_POR_CODIGO[CODIGO_POR_ESTADO[n.status] ?? ''] ??
        'Error',
      status: n.status,
      detail: n.detail,
      instance,
      errorCode: n.errorCode,
      correlationId: correlationId ?? null,
      timestamp: new Date().toISOString(),
      errors: n.errors,
      message: n.detail,
      code: n.errorCode,
      statusCode: n.status,
    };
    res.setHeader('Content-Type', 'application/problem+json; charset=utf-8');
    res.status(n.status).send(JSON.stringify(cuerpo));
  }
}
