/**
 * Constantes de la base de datos de pruebas de integración. Un fichero
 * aparte (sin importar nada de Nest/Drizzle) para que tanto el
 * `globalSetup` de Jest (proceso separado, fuera de los workers) como el
 * `setupFiles` de cada worker y los propios specs vean exactamente los
 * mismos valores.
 *
 * `erp_test` es una base de datos propia, distinta de `erp_dev` (la de
 * desarrollo) — nunca se leen ni se escriben los datos de desarrollo desde
 * estos tests. Mismo usuario `erp`/`erp` que documenta `CLAUDE.md` para
 * Postgres nativo (con privilegio `CREATEDB`, ver `infra/bd.ps1`).
 */
export const TEST_DATABASE_URL =
  process.env.TEST_DATABASE_URL ?? 'postgres://erp:erp@localhost:5432/erp_test';

/** Base de datos de mantenimiento contra la que se comprueba/crea la de pruebas. */
export const TEST_DATABASE_ADMIN_URL =
  process.env.TEST_DATABASE_ADMIN_URL ??
  'postgres://erp:erp@localhost:5432/postgres';

/**
 * Nombre de la base de pruebas, derivado de `TEST_DATABASE_URL`: así cada
 * sesión o worktree puede usar la suya (`erp_<slug>_test`) sin pisar la
 * compartida `erp_test`. Se valida porque `globalSetup` lo interpola en un
 * `CREATE DATABASE` (no admite parámetros) y porque los guards de auditoría
 * solo permiten `TRUNCATE` de cadena en bases `*_test`: una URL que apunte a
 * `erp_dev` u otra base real se rechaza antes de tocar nada.
 */
export function nombreBaseDePruebas(url: string): string {
  const nombre = decodeURIComponent(new URL(url).pathname.replace(/^\//, ''));
  if (!/^erp_[a-z0-9_]*test$/.test(nombre) || nombre.length > 63) {
    throw new Error(
      `TEST_DATABASE_URL apunta a "${nombre}": la base de pruebas debe llamarse ` +
        '`erp_test` o `erp_<slug>_test` (solo a-z, 0-9 y _; máx. 63).',
    );
  }
  return nombre;
}

export const TEST_DATABASE_NAME = nombreBaseDePruebas(TEST_DATABASE_URL);

/** Secreto de JWT de pruebas — 32+ caracteres, nunca el de producción. */
export const TEST_JWT_SECRET =
  'secreto-de-pruebas-de-integracion-no-usar-en-produccion-1234';
