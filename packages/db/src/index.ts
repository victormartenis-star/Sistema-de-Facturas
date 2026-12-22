import { drizzle, NodePgDatabase } from 'drizzle-orm/node-postgres';
import { Pool } from 'pg';
import * as base from './schema';
import * as coPa from './schema-co-pa';
import * as planificacion from './schema-planificacion';
import * as edtSubcontrata from './schema-edt-subcontrata';
import * as cotejoRecepciones from './schema-cotejo-recepciones';
import * as b2bTransporte from './schema-b2b-transporte';
import * as aplicacionCobros from './schema-aplicacion-cobros';
import * as propuestasPago from './schema-propuestas-pago';
import * as cumplimientoPagos from './schema-cumplimiento-pagos';
import * as cierreMensual from './schema-cierre-mensual';
import * as controlObra from './schema-control-presupuestario-obra';
import * as analiticaObra from './schema-analitica-obra';
import * as revaloracionDivisas from './schema-revaloracion-divisas';
import * as devengoInteresesPolizas from './schema-devengo-intereses-polizas';
import * as planCostes from './schema-plan-costes';
import * as libroMayor from './schema-libro-mayor';
import * as fase53 from './schema-fase53';
import * as fase55 from './schema-fase55';
import * as fase56 from './schema-fase56';
import * as fase62 from './schema-fase62';
import * as fase57 from './schema-fase57';
import * as fase63 from './schema-fase63';
import * as fase64 from './schema-fase64';
import * as fase60 from './schema-fase60';
import * as fase65 from './schema-fase65';
import * as fase66 from './schema-fase66';
import * as fase67 from './schema-fase67';
import * as fase68 from './schema-fase68';
import * as fase69 from './schema-fase69';
import * as fase58 from './schema-fase58';
import * as fase59 from './schema-fase59';
import * as fase42 from './schema-fase42';
import * as fase70 from './schema-fase70';
import * as fase71 from './schema-fase71';
import * as fase72 from './schema-fase72';

export * from './schema';
export * from './schema-co-pa';
export * from './schema-planificacion';
export * from './schema-edt-subcontrata';
export * from './schema-cotejo-recepciones';
export * from './schema-b2b-transporte';
export * from './schema-aplicacion-cobros';
export * from './schema-propuestas-pago';
export * from './schema-cumplimiento-pagos';
export * from './schema-cierre-mensual';
export * from './schema-control-presupuestario-obra';
export * from './schema-analitica-obra';
export * from './schema-revaloracion-divisas';
export * from './schema-devengo-intereses-polizas';
export * from './schema-plan-costes';
export * from './schema-libro-mayor';
export * from './schema-fase53';
export * from './schema-fase55';
export * from './schema-fase56';
export * from './schema-fase62';
export * from './schema-fase57';
export * from './schema-fase63';
export * from './schema-fase64';
export * from './schema-fase60';
export * from './schema-fase65';
export * from './schema-fase66';
export * from './schema-fase67';
export * from './schema-fase68';
export * from './schema-fase69';
export * from './schema-fase58';
export * from './schema-fase59';
export * from './schema-fase42';
export * from './schema-fase70';
export * from './schema-fase71';
export * from './schema-fase72';
export const schema: typeof base &
  typeof coPa &
  typeof planificacion &
  typeof edtSubcontrata &
  typeof cotejoRecepciones &
  typeof b2bTransporte &
  typeof aplicacionCobros &
  typeof propuestasPago &
  typeof cumplimientoPagos &
  typeof cierreMensual &
  typeof controlObra &
  typeof analiticaObra &
  typeof revaloracionDivisas &
  typeof devengoInteresesPolizas &
  typeof planCostes &
  typeof libroMayor &
  typeof fase53 &
  typeof fase55 &
  typeof fase56 &
  typeof fase62 &
  typeof fase57 &
  typeof fase63 &
  typeof fase64 &
  typeof fase60 &
  typeof fase65 &
  typeof fase66 &
  typeof fase67 &
  typeof fase68 &
  typeof fase69 &
  typeof fase58 &
  typeof fase59 &
  typeof fase42 &
  typeof fase70 &
  typeof fase71 &
  typeof fase72 = {
  ...base,
  ...coPa,
  ...planificacion,
  ...edtSubcontrata,
  ...cotejoRecepciones,
  ...b2bTransporte,
  ...aplicacionCobros,
  ...propuestasPago,
  ...cumplimientoPagos,
  ...cierreMensual,
  ...controlObra,
  ...analiticaObra,
  ...revaloracionDivisas,
  ...devengoInteresesPolizas,
  ...planCostes,
  ...libroMayor,
  ...fase53,
  ...fase55,
  ...fase56,
  ...fase62,
  ...fase57,
  ...fase63,
  ...fase64,
  ...fase60,
  ...fase65,
  ...fase66,
  ...fase67,
  ...fase68,
  ...fase69,
  ...fase58,
  ...fase59,
  ...fase42,
  ...fase70,
  ...fase71,
  ...fase72,
};

export type Db = NodePgDatabase<typeof schema>;

let pool: Pool | undefined;
let db: Db | undefined;

/**
 * Observador opcional de duración de consultas SQL. Lo registra
 * `apps/api/src/metrics/db-metrics.service.ts` para alimentar el
 * histograma `db_queries_duration_seconds` (Fase 8); si nadie lo registra
 * (tests, scripts, MCP), `getDb()` no añade ningún coste extra.
 */
type QueryObserver = (durationMs: number, sql: string) => void;
let queryObserver: QueryObserver | undefined;

export function setQueryObserver(observer: QueryObserver | undefined): void {
  queryObserver = observer;
}

/**
 * Envuelve `pool.query` para cronometrar cada consulta sin cambiar su
 * comportamiento ni su tipo público (`pg.Pool#query` tiene ~8 sobrecargas,
 * incluida una basada en callback; solo instrumentamos la forma basada en
 * promesa porque es la única que usa el driver `node-postgres` de Drizzle
 * por debajo — confirmado leyendo `drizzle-orm/node-postgres/session.js`).
 */
function instrumentPool(target: Pool): void {
  const originalQuery = target.query.bind(target) as (
    ...args: unknown[]
  ) => unknown;
  target.query = ((...args: unknown[]) => {
    if (!queryObserver) return originalQuery(...args);
    const start = process.hrtime.bigint();
    const first = args[0];
    const sql =
      typeof first === 'string'
        ? first
        : ((first as { text?: string } | undefined)?.text ?? '');
    const result = originalQuery(...args);
    if (result instanceof Promise) {
      return result.finally(() => {
        queryObserver?.(Number(process.hrtime.bigint() - start) / 1e6, sql);
      });
    }
    return result;
  }) as Pool['query'];
}

/**
 * Entero positivo desde el entorno; si falta o no es válido, el valor por
 * defecto. Evita que un `DB_POOL_MAX=abc` deje el pool sin límite.
 */
function entero(variable: string, porDefecto: number): number {
  const valor = Number(process.env[variable]);
  return Number.isInteger(valor) && valor > 0 ? valor : porDefecto;
}

export function getDb(): Db {
  if (!db) {
    const url = process.env.DATABASE_URL;
    if (!url) {
      throw new Error('DATABASE_URL no está definida');
    }
    pool = new Pool({
      connectionString: url,
      max: entero('DB_POOL_MAX', 10),
      // Libera conexiones ociosas tras 30 s: el pool no retiene conexiones
      // de más tras picos y Postgres no acumula sesiones muertas.
      idleTimeoutMillis: entero('DB_POOL_IDLE_TIMEOUT_MS', 30_000),
      connectionTimeoutMillis: entero('DB_POOL_CONNECTION_TIMEOUT_MS', 5000),
      lock_timeout: entero('DB_LOCK_TIMEOUT_MS', 5000),
      statement_timeout: entero('DB_STATEMENT_TIMEOUT_MS', 60_000),
    });
    // Un error en un cliente inactivo (reinicio de Postgres, corte de red)
    // se emite en el Pool; sin manejador Node lo trata como excepción no
    // capturada y tumba el proceso. El pool descarta ese cliente y abre otro.
    pool.on('error', (err) => {
      console.error('[db] error en un cliente inactivo del pool:', err.message);
    });
    instrumentPool(pool);
    db = drizzle(pool, { schema });
  }
  return db;
}

export async function closeDb(): Promise<void> {
  await pool?.end();
  pool = undefined;
  db = undefined;
}

/** Cliente de transacción de drizzle (el argumento del callback de `db.transaction`). */
export type Tx = Parameters<Parameters<Db['transaction']>[0]>[0];

/**
 * Ejecutor de consultas: la conexión normal o una transacción. Los helpers
 * que deban poder usarse dentro de una transacción reciben un `DbOrTx` y lo
 * usan para TODAS sus lecturas y escrituras (el pool no ve filas sin confirmar).
 */
export type DbOrTx = Db | Tx;

/** Estado del pool de `pg` (para `/health/ready`); `null` si aún no se creó. */
export function getPoolStats(): {
  totalCount: number;
  idleCount: number;
  waitingCount: number;
  max: number;
} | null {
  if (!pool) return null;
  return {
    totalCount: pool.totalCount,
    idleCount: pool.idleCount,
    waitingCount: pool.waitingCount,
    max: pool.options.max ?? 10,
  };
}
