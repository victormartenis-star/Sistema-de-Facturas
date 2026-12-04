/**
 * Quién está escribiendo en la base de datos ahora mismo.
 *
 * Las columnas `created_by` / `updated_by` de las tablas financieras se
 * rellenan solas (`$defaultFn` al insertar, `$onUpdateFn` al actualizar)
 * llamando a `currentActorId()`. Este paquete no sabe nada de Nest ni de
 * peticiones HTTP: la API registra al arrancar un resolvedor que lee el
 * usuario del `AsyncLocalStorage` de la petición en curso
 * (`apps/api/src/common/request-context.ts`). Sin resolvedor (seed,
 * scripts, worker de OCR, MCP) el actor es `null`: "lo hizo el sistema".
 */
type ActorResolver = () => string | null | undefined;

let resolver: ActorResolver = () => null;

export function setActorResolver(fn: ActorResolver): void {
  resolver = fn;
}

export function currentActorId(): string | null {
  return resolver() ?? null;
}
