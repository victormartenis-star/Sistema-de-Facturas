import { z, ZodError } from 'zod';
import { ErrorApi, errorDeDominio, type ErrorDeDominio } from './api';

const problema = z.object({
  status: z.number(),
  errorCode: z.string().optional(),
  detail: z.string(),
  correlationId: z.string().optional(),
});

export const salidaConProblema = <T extends z.ZodTypeAny>(datos: T) => ({
  resultado: z.union([datos, problema]),
});

/** Algunos clientes MCP validan structuredContent también cuando isError es true. */
export async function ejecutarConSalida<T>(fn: () => Promise<T>) {
  const { structuredContent, ...resto } = await ejecutar(fn);
  return {
    ...resto,
    ...(structuredContent && {
      structuredContent: { resultado: structuredContent },
    }),
  };
}

/**
 * Resultado de herramienta: el objeto serializado como texto (para modelos
 * que solo leen `content`) y, además, en `structuredContent` para que el
 * agente lea campos sin parsear JSON. La especificación MCP exige que
 * `structuredContent` sea un objeto: las listas van en `{ items }` y los
 * escalares en `{ resultado }`.
 */
export function ok(datos: unknown) {
  const estructurado =
    datos === undefined || datos === null
      ? undefined
      : Array.isArray(datos)
        ? { items: datos }
        : typeof datos === 'object'
          ? (datos as Record<string, unknown>)
          : { resultado: datos };
  return {
    content: [
      { type: 'text' as const, text: JSON.stringify(datos ?? null, null, 2) },
    ],
    ...(estructurado ? { structuredContent: estructurado } : {}),
  };
}

/**
 * Resultado de error. isError deja que el modelo reaccione en vez de cortar.
 * `datos` (si lo hay) va en `structuredContent`: el agente ramifica por
 * `errorCode` sin parsear el texto.
 */
export function fallo(mensaje: string, datos?: ErrorDeDominio) {
  return {
    content: [{ type: 'text' as const, text: mensaje }],
    isError: true,
    ...(datos ? { structuredContent: { ...datos } } : {}),
  };
}

/**
 * Envuelve el cuerpo de una herramienta y traduce los errores de la API.
 *
 * Los 4xx del ERP llevan informacion util (por ejemplo el 422 de un albaran sin
 * pedido, o el bloqueo por incumplimiento de PRL), asi que se devuelven tal
 * cual en vez de aplastarlos en un "error interno".
 */
export async function ejecutar<T>(fn: () => Promise<T>) {
  try {
    return ok(await fn());
  } catch (e) {
    if (e instanceof ErrorApi) {
      const datos = errorDeDominio(e);
      datos.errorCode ??= e.estado ? `HTTP_${e.estado}` : 'API_UNAVAILABLE';
      const codigo = `\ncódigo: ${datos.errorCode}`;
      return fallo(
        (e.estado ? `[${e.estado}] ${e.message}` : e.message) + codigo,
        datos,
      );
    }
    // @erp/shared carga Zod desde CommonJS y el SDK puede usar otra instancia ESM.
    if (
      e instanceof ZodError ||
      (e instanceof Error &&
        e.name === 'ZodError' &&
        'issues' in e &&
        Array.isArray(e.issues))
    ) {
      const detail = 'Datos no válidos';
      return fallo(detail, {
        status: 400,
        errorCode: 'VALIDATION_ERROR',
        detail,
      });
    }
    const detail = 'Error inesperado de la herramienta';
    return fallo(detail, {
      status: 500,
      errorCode: 'MCP_INTERNAL_ERROR',
      detail,
    });
  }
}
