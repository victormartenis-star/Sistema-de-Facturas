import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import {
  comparativaYoYDtoSchema,
  comparativaYoYQuerySchema,
  type ComparativaYoYDto,
} from '@erp/shared';
import { z } from 'zod';
import { ErrorApi, pedir, query } from '../api';
import { ejecutarConSalida, salidaConProblema } from '../comun';

// El SDK descarta por defecto las claves desconocidas y sus errores de tipo
// carecen de errorCode. Conservamos las claves y pasamos los tipos erróneos
// como valores inválidos al contrato estricto dentro de ejecutarConSalida.
const texto = z.string().catch('').optional();
const periodo = z.union([z.number(), z.string()]).catch(0);
const entrada = z
  .object({
    ejercicio: periodo.describe(
      'Obligatorio. Ejercicio de 2000 a 2100. Se compara con N−1.',
    ),
    mes: periodo.describe(
      'Obligatorio. Mes de corte de 1 a 12. Incluye enero hasta el corte y el acumulado YTD.',
    ),
    agrupacion: texto.describe(
      'cuenta, grupo, subgrupo, epigrafe, 629 o centro.',
    ),
    cuenta: texto.describe('Código exacto de la cuenta, de 3 a 12 dígitos.'),
    grupo: texto.describe('Prefijo del PGC de 1 a 3 dígitos.'),
    obra: texto.describe('UUID de una obra accesible. Excluye centro.'),
    centro: texto.describe('UUID del centro de coste. Excluye obra.'),
    epigrafe: texto.describe(
      'Clave exacta de una serie de la agrupación epigrafe.',
    ),
    subcuenta: texto.describe(
      'Desglose 6291–6299, incluidos los auxiliares de la subcuenta.',
    ),
  })
  .passthrough();

const informes = [
  {
    nombre: 'comparativa_yoy',
    ruta: 'yoy',
    descripcion:
      'Compara saldos en su signo natural por cuenta. Por centro mide costes del grupo 6. El rol obra debe indicar obra o centro.',
  },
  {
    nombre: 'pyg_comparable',
    ruta: 'pyg',
    descripcion:
      'Compara la aportación al resultado de 6 y 7 (Haber menos Debe). Por defecto agrupa por epígrafe. Requiere lectura de administración.',
  },
] as const;

// El DTO valida el tipo de cada campo. No se entrega una tasa con base cero
// ni una variación que contradiga la cobertura declarada por la API.
function coberturaValida({ series }: ComparativaYoYDto) {
  return series.every(({ meses, ytd }) =>
    [...meses, ytd].every((p) => {
      if (p.estado !== 'comparable') {
        return p.variacionCentimos === null && p.variacionBps === null;
      }
      return (
        p.actualCentimos !== null &&
        p.anteriorCentimos !== null &&
        p.variacionCentimos !== null &&
        (BigInt(p.anteriorCentimos) === 0n) === (p.variacionBps === null)
      );
    }),
  );
}

export function registrarAnalisisFinanciero(server: McpServer) {
  for (const { nombre, ruta, descripcion } of informes) {
    server.registerTool(
      nombre,
      {
        description: `${descripcion} Devuelve meses e YTD sin extrapolar. Importes en céntimos y tasas en puntos básicos como texto. Solo comparable tiene variaciones. En sin_base_anterior y parcial son nulas. Una base cero deja la tasa nula.`,
        inputSchema: entrada,
        outputSchema: salidaConProblema(comparativaYoYDtoSchema),
        annotations: { readOnlyHint: true },
      },
      async ({ epigrafe, subcuenta, ...filtros }) =>
        ejecutarConSalida(async () => {
          // La API agrega primero, para no perder los auxiliares de la 629.
          const detalle =
            epigrafe !== undefined
              ? 'epigrafe'
              : subcuenta !== undefined
                ? '629'
                : undefined;
          if (
            (epigrafe !== undefined && subcuenta !== undefined) ||
            (detalle &&
              filtros.agrupacion !== undefined &&
              detalle !== filtros.agrupacion) ||
            (subcuenta !== undefined &&
              filtros.cuenta !== undefined &&
              !filtros.cuenta.startsWith(subcuenta))
          ) {
            throw new ErrorApi(
              400,
              { errorCode: 'VALIDATION_ERROR' },
              'La serie no corresponde a la agrupación o cuenta.',
            );
          }
          const clave =
            epigrafe !== undefined
              ? z.string().trim().min(1).parse(epigrafe)
              : z
                  .string()
                  .regex(/^629[1-9]$/)
                  .optional()
                  .parse(subcuenta);
          const q = comparativaYoYQuerySchema.parse({
            ...filtros,
            agrupacion: detalle ?? filtros.agrupacion,
          });
          const r = comparativaYoYDtoSchema.safeParse(
            await pedir(`/analisis-financiero/${ruta}${query(q)}`),
          );
          if (!r.success || !coberturaValida(r.data)) {
            throw new ErrorApi(
              502,
              { errorCode: 'INVALID_API_RESPONSE' },
              'La API devolvió una comparativa no válida.',
            );
          }
          return clave === undefined
            ? r.data
            : {
                ...r.data,
                series: r.data.series.filter((s) => s.clave === clave),
              };
        }),
    );
  }
}
