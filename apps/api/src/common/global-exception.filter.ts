import {
  ArgumentsHost,
  Catch,
  ExceptionFilter,
  HttpException,
  HttpStatus,
  Logger,
} from '@nestjs/common';
import type { Request, Response } from 'express';
import { ZodError } from 'zod';
import { TransicionNoPermitidaError } from '@erp/shared';
import type { RequestWithId } from './middleware/request-id.middleware';

/**
 * Código estable de cada error, para que el cliente no tenga que interpretar
 * el texto del mensaje (que es para personas y puede cambiar).
 */
export type CodigoError =
  | 'DATOS_NO_VALIDOS'
  | 'NO_AUTENTICADO'
  | 'PERMISO_DENEGADO'
  | 'NO_ENCONTRADO'
  | 'CONFLICTO'
  | 'REGISTRO_DUPLICADO'
  | 'REGISTRO_REFERENCIADO'
  | 'REGLA_DE_INTEGRIDAD'
  | 'CONFLICTO_CONCURRENCIA'
  | 'TRANSICION_NO_PERMITIDA'
  | 'DEMASIADAS_PETICIONES'
  | 'ERROR_INTERNO';

/** Lo que describe el error; el filtro le añade los datos de la petición. */
interface CuerpoError {
  code: CodigoError;
  /** Texto para mostrar al usuario. */
  message: string | string[];
  /** Nombre HTTP del estado (compatibilidad con el formato por defecto de Nest). */
  error: string;
  /** Errores por campo (validación). */
  errors?: { field: string; message: string }[];
  /** Detalle adicional (p. ej. `constraint`, `accion` y `nivel` en un 403). */
  [extra: string]: unknown;
}

/** Cuerpo de cualquier respuesta de error de la API. */
export type ErrorBody = CuerpoError & {
  statusCode: number;
  path: string;
  requestId?: string;
  timestamp: string;
};

const CODIGO_POR_ESTADO: Partial<Record<number, CodigoError>> = {
  [HttpStatus.BAD_REQUEST]: 'DATOS_NO_VALIDOS',
  [HttpStatus.UNAUTHORIZED]: 'NO_AUTENTICADO',
  [HttpStatus.FORBIDDEN]: 'PERMISO_DENEGADO',
  [HttpStatus.NOT_FOUND]: 'NO_ENCONTRADO',
  [HttpStatus.CONFLICT]: 'CONFLICTO',
  [HttpStatus.UNPROCESSABLE_ENTITY]: 'REGLA_DE_INTEGRIDAD',
  [HttpStatus.TOO_MANY_REQUESTS]: 'DEMASIADAS_PETICIONES',
};

/** Error de PostgreSQL tal como lo lanza `pg` (Drizzle 0.38 no lo envuelve). */
interface PgError {
  code: string;
  constraint?: string;
  detail?: string;
}

function isPgError(e: unknown): e is PgError {
  return (
    typeof e === 'object' &&
    e !== null &&
    typeof (e as { code?: unknown }).code === 'string' &&
    /^[0-9A-Z]{5}$/.test((e as { code: string }).code) &&
    'severity' in e
  );
}

type Normalizado = {
  status: number;
  body: CuerpoError;
};

/**
 * Filtro global: toda respuesta de error sale con el mismo formato
 * (`ErrorBody`) y con un `code` estable.
 *
 * Además traduce lo que antes salía como 500 sin serlo:
 * - `ZodError` lanzado desde un servicio (`schema.parse()`) → 400.
 * - Violaciones de restricciones de PostgreSQL → 409/422. Son la última
 *   línea de defensa (índices únicos, FK `restrict`, `CHECK` de importes):
 *   si un servicio no lo comprobó antes, la base de datos lo rechaza y el
 *   cliente recibe un error que puede entender, no "Internal server error".
 * - Conflicto de serialización / interbloqueo → 409 reintentable.
 */
@Catch()
export class GlobalExceptionFilter implements ExceptionFilter {
  private readonly logger = new Logger('Errores');

  catch(exception: unknown, host: ArgumentsHost): void {
    if (host.getType() !== 'http') throw exception;
    const http = host.switchToHttp();
    const req = http.getRequest<Request>();
    const res = http.getResponse<Response>();

    const { status, body } = this.normalizar(exception);
    if (status >= 500) {
      this.logger.error(
        `${req.method} ${req.originalUrl ?? req.url} → ${status}`,
        exception instanceof Error ? exception.stack : String(exception),
      );
    }

    const payload: ErrorBody = {
      statusCode: status,
      ...body,
      path: req.originalUrl ?? req.url,
      requestId: (req as RequestWithId).id,
      timestamp: new Date().toISOString(),
    };
    res.status(status).json(payload);
  }

  private normalizar(exception: unknown): Normalizado {
    if (exception instanceof HttpException) {
      const status = exception.getStatus();
      const raw = exception.getResponse();
      const obj =
        typeof raw === 'string'
          ? { message: raw }
          : (raw as Record<string, unknown>);
      return {
        status,
        body: {
          error: (obj.error as string) ?? exception.name,
          code:
            (obj.code as CodigoError) ??
            CODIGO_POR_ESTADO[status] ??
            (status >= 500 ? 'ERROR_INTERNO' : 'CONFLICTO'),
          ...obj,
          message: (obj.message as string | string[]) ?? exception.message,
        },
      };
    }

    // Máquinas de estado de `@erp/shared` (`estados.ts`)
    if (exception instanceof TransicionNoPermitidaError) {
      return {
        status: HttpStatus.CONFLICT,
        body: {
          error: 'Conflict',
          code: 'TRANSICION_NO_PERMITIDA',
          message: exception.message,
          documento: exception.documento,
          desde: exception.desde,
          hacia: exception.hacia,
        },
      };
    }

    if (exception instanceof ZodError) {
      return {
        status: HttpStatus.BAD_REQUEST,
        body: {
          error: 'Bad Request',
          code: 'DATOS_NO_VALIDOS',
          message: 'Datos no válidos',
          errors: exception.issues.map((i) => ({
            field: i.path.join('.'),
            message: i.message,
          })),
        },
      };
    }

    if (isPgError(exception)) {
      const pg = traducirErrorPostgres(exception);
      if (pg) return pg;
    }

    return {
      status: HttpStatus.INTERNAL_SERVER_ERROR,
      body: {
        error: 'Internal Server Error',
        code: 'ERROR_INTERNO',
        message: 'Error interno del servidor',
      },
    };
  }
}

/** Códigos SQLSTATE de PostgreSQL que tienen una lectura de negocio. */
function traducirErrorPostgres(e: PgError): Normalizado | null {
  const restriccion = e.constraint ? { constraint: e.constraint } : {};
  switch (e.code) {
    case '23505': // unique_violation
      return {
        status: HttpStatus.CONFLICT,
        body: {
          error: 'Conflict',
          code: 'REGISTRO_DUPLICADO',
          message: 'Ya existe un registro con esos datos',
          ...restriccion,
        },
      };
    case '23503': // foreign_key_violation
      return {
        status: HttpStatus.CONFLICT,
        body: {
          error: 'Conflict',
          code: 'REGISTRO_REFERENCIADO',
          message:
            'La operación rompería la integridad: el registro está en uso por otros datos o hace referencia a uno que no existe',
          ...restriccion,
        },
      };
    case '23514': // check_violation
    case '23502': // not_null_violation
      return {
        status: HttpStatus.UNPROCESSABLE_ENTITY,
        body: {
          error: 'Unprocessable Entity',
          code: 'REGLA_DE_INTEGRIDAD',
          message: 'Los datos no cumplen una regla de integridad del sistema',
          ...restriccion,
        },
      };
    case '22003': // numeric_value_out_of_range
      return {
        status: HttpStatus.BAD_REQUEST,
        body: {
          error: 'Bad Request',
          code: 'DATOS_NO_VALIDOS',
          message: 'Importe o cantidad fuera del rango admitido',
        },
      };
    case '40001': // serialization_failure
    case '40P01': // deadlock_detected
      return {
        status: HttpStatus.CONFLICT,
        body: {
          error: 'Conflict',
          code: 'CONFLICTO_CONCURRENCIA',
          message:
            'Otra operación ha modificado los mismos datos a la vez; vuelve a intentarlo',
        },
      };
    default:
      return null;
  }
}
