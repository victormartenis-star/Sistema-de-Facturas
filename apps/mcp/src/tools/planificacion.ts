import { randomUUID } from 'node:crypto';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import {
  curvaSSchema,
  lineaBaseParamsSchema,
  lineaBaseSchema,
  obraPlanificacionParamsSchema,
  resumenLineaBaseSchema,
  versionLineaBaseSchema,
} from '@erp/shared';
import { z } from 'zod';
import { pedir, pedirVersionado } from '../api';
import { ejecutar } from '../comun';

const listado = z.object({ items: z.array(resumenLineaBaseSchema) });
const problema = z.object({
  status: z.number(),
  errorCode: z.string().optional(),
  detail: z.string(),
  correlationId: z.string().optional(),
});
const salida = <T extends z.ZodTypeAny>(datos: T) => ({
  resultado: z.union([datos, problema]),
});

/** Algunos clientes MCP validan también structuredContent cuando isError es true. */
async function ejecutarPlanificacion<T>(fn: () => Promise<T>) {
  const { structuredContent, ...resto } = await ejecutar(fn);
  return {
    ...resto,
    ...(structuredContent && {
      structuredContent: { resultado: structuredContent },
    }),
  };
}
const clave = z
  .string()
  .trim()
  .min(1)
  .max(255)
  .optional()
  .describe('Reutiliza la misma clave para reintentar la operación');

export function registrarPlanificacion(server: McpServer) {
  const ruta = (obraId: string) => `/projects/${obraId}/lineas-base`;
  const post = (idempotencyKey?: string) => ({
    method: 'POST',
    headers: { 'Idempotency-Key': idempotencyKey ?? randomUUID() },
  });

  server.registerTool(
    'generar_linea_base',
    {
      description:
        'Guarda un borrador de línea base del presupuesto activo con su PV mensual y el importe sin programar.',
      inputSchema: { ...obraPlanificacionParamsSchema.shape, clave },
      outputSchema: salida(lineaBaseSchema),
      annotations: { readOnlyHint: false },
    },
    async ({ obraId, clave }) =>
      ejecutarPlanificacion(async () =>
        lineaBaseSchema.parse(await pedir(ruta(obraId), post(clave))),
      ),
  );

  server.registerTool(
    'aprobar_linea_base',
    {
      description:
        'Aprueba un borrador y congela su PV. Obtén primero su versión optimista con consultar_linea_base.',
      inputSchema: {
        ...lineaBaseParamsSchema.shape,
        version: versionLineaBaseSchema,
        clave,
      },
      outputSchema: salida(lineaBaseSchema),
      annotations: { readOnlyHint: false },
    },
    async ({ obraId, lineaBaseId, version, clave }) =>
      ejecutarPlanificacion(async () =>
        lineaBaseSchema.parse(
          await pedirVersionado(
            `${ruta(obraId)}/${lineaBaseId}/aprobar`,
            post(clave),
            async () => versionLineaBaseSchema.parse(version),
            'línea base',
          ),
        ),
      ),
  );

  server.registerTool(
    'listar_lineas_base',
    {
      description:
        'Lista las líneas base de la obra, con su estado y los importes programado y sin programar en céntimos.',
      inputSchema: obraPlanificacionParamsSchema.shape,
      outputSchema: salida(listado),
      annotations: { readOnlyHint: true },
    },
    async ({ obraId }) =>
      ejecutarPlanificacion(async () =>
        listado.parse({ items: await pedir(ruta(obraId)) }),
      ),
  );

  server.registerTool(
    'consultar_linea_base',
    {
      description:
        'Consulta una línea base de la obra y su desglose mensual de PV en céntimos.',
      inputSchema: lineaBaseParamsSchema.shape,
      outputSchema: salida(lineaBaseSchema),
      annotations: { readOnlyHint: true },
    },
    async ({ obraId, lineaBaseId }) =>
      ejecutarPlanificacion(async () =>
        lineaBaseSchema.parse(await pedir(`${ruta(obraId)}/${lineaBaseId}`)),
      ),
  );

  server.registerTool(
    'consultar_curva_s',
    {
      description:
        'Compara el PV de la línea base aprobada seleccionada, el plan vigente y la producción facturada. Serie mensual y acumulada en céntimos.',
      inputSchema: lineaBaseParamsSchema.shape,
      outputSchema: salida(curvaSSchema),
      annotations: { readOnlyHint: true },
    },
    async ({ obraId, lineaBaseId }) =>
      ejecutarPlanificacion(async () =>
        curvaSSchema.parse(
          await pedir(`${ruta(obraId)}/${lineaBaseId}/curva-s`),
        ),
      ),
  );
}
