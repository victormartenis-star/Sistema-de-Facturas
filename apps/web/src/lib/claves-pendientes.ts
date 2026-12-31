import { ApiError, nuevoUuid } from './api-error';

export interface Escritura {
  usuario?: string;
  metodo: string;
  ruta: string;
  /** Cabecera `If-Match`: con otra versión es otra operación. */
  version?: string;
  cuerpo?: BodyInit | null;
}

/** Ha terminado bien la repetición de un envío que quedó sin confirmar. */
export const EVENTO_REPETIDA = 'erp:operacion-repetida';

/** Contraseñas de un cuerpo JSON: no se retienen; el servidor las distingue. */
const CONTRASENAS = /("\w*password":)"(?:[^"\\]|\\.)*"/gi;

const contenido = (cuerpo: Escritura['cuerpo']): unknown =>
  cuerpo instanceof FormData
    ? [...cuerpo].map(([k, v]) => [
        k,
        typeof v === 'string' ? v : [v.name, v.size, v.type, v.lastModified],
      ])
    : typeof cuerpo === 'string'
      ? cuerpo.replace(CONTRASENAS, '$1null')
      : (cuerpo ?? null);

/** Respuestas que no aclaran si la operación llegó a guardarse. */
const EN_DUDA = ['IDEMPOTENCY_IN_PROGRESS', 'IDEMPOTENCY_OUTCOME_UNKNOWN'];

/**
 * Claves de idempotencia de las escrituras sin éxito confirmado. Viven fuera
 * de los formularios: repetir la misma operación (usuario, método, ruta,
 * versión y contenido) tras un corte reutiliza la clave aunque la pantalla se
 * haya cerrado y traiga otra. Se pierden al recargar la página.
 */
export function crearClavesPendientes() {
  const pendientes = new Map<string, { clave: string; hecha: boolean }>();
  return {
    iniciar(e: Escritura, propia: string) {
      const huella = JSON.stringify([
        e.usuario,
        e.metodo,
        e.ruta,
        e.version,
        contenido(e.cuerpo),
      ]);
      const previa = pendientes.get(huella);
      // Una pantalla puede seguir abierta con la clave de otra operación.
      const ajena = [...pendientes.values()].some((p) => p.clave === propia);
      const pendiente = previa ?? {
        clave: ajena ? nuevoUuid() : propia,
        hecha: false,
      };
      pendientes.set(huella, pendiente);
      return {
        clave: pendiente.clave,
        repetida: !!previa,
        completar() {
          pendiente.hecha = true;
          pendientes.delete(huella);
        },
        fallar(error: unknown) {
          // Un envío simultáneo ya la confirmó: no se resucita.
          if (pendiente.hecha) return;
          const rechazada =
            error instanceof ApiError &&
            error.status >= 400 &&
            error.status < 500 &&
            !EN_DUDA.includes(error.code ?? '');
          // Un rechazo no aclara qué pasó con un intento anterior.
          if (rechazada && !previa) pendientes.delete(huella);
          else pendientes.set(huella, pendiente);
        },
      };
    },
  };
}
