import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { defineConfig } from 'drizzle-kit';

// drizzle-kit no carga .env por sí solo: leemos el de la raíz del monorepo
const envPath = resolve(__dirname, '../../.env');
if (!process.env.DATABASE_URL && existsSync(envPath)) {
  for (const line of readFileSync(envPath, 'utf8').split('\n')) {
    const match = line.match(/^\s*([A-Z_][A-Z0-9_]*)\s*=\s*(.*)\s*$/);
    if (match && !process.env[match[1]]) {
      process.env[match[1]] = match[2];
    }
  }
}

export default defineConfig({
  dialect: 'postgresql',
  schema: [
    './src/schema.ts',
    './src/schema-co-pa.ts',
    './src/schema-planificacion.ts',
    './src/schema-edt-subcontrata.ts',
    './src/schema-cotejo-recepciones.ts',
    './src/schema-b2b-transporte.ts',
    './src/schema-aplicacion-cobros.ts',
    './src/schema-propuestas-pago.ts',
    './src/schema-cumplimiento-pagos.ts',
    './src/schema-cierre-mensual.ts',
    './src/schema-control-presupuestario-obra.ts',
    './src/schema-analitica-obra.ts',
    './src/schema-revaloracion-divisas.ts',
    './src/schema-devengo-intereses-polizas.ts',
    './src/schema-plan-costes.ts',
    './src/schema-libro-mayor.ts',
    './src/schema-fase53.ts',
    './src/schema-fase55.ts',
    './src/schema-fase56.ts',
    './src/schema-fase62.ts',
    './src/schema-fase57.ts',
    './src/schema-fase63.ts',
    './src/schema-fase64.ts',
    './src/schema-fase60.ts',
    './src/schema-fase65.ts',
    './src/schema-fase66.ts',
    './src/schema-fase67.ts',
    './src/schema-fase68.ts',
    './src/schema-fase69.ts',
    './src/schema-fase58.ts',
    './src/schema-fase59.ts',
    './src/schema-fase42.ts',
    './src/schema-fase70.ts',
    './src/schema-fase71.ts',
    './src/schema-fase72.ts',
  ],
  out: './drizzle',
  dbCredentials: {
    url:
      process.env.DATABASE_URL ?? 'postgres://erp:erp@localhost:5432/erp_dev',
  },
});
