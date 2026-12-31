import { randomUUID } from 'node:crypto';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import {
  abcRevertirSchema,
  abcSimularSchema,
  coPaConciliacionSchema,
  coPaCuboQuerySchema,
  coPaPeriodoSchema,
  type AbcRunDto,
  type ConciliacionCoPaDto,
  type CuboCoPaDto,
} from '@erp/shared';
import { z } from 'zod';
import { pedir, pedirVersionado, query } from '../api';
import { ejecutar } from '../comun';

export function registrarCoPa(server: McpServer) {
  const uri = (id: string) => `/co-pa/abc/${id}`;
  const versionado = {
    id: z.string().uuid(),
    version: z.number().int().positive(),
  };
  const clave = z
    .string()
    .trim()
    .min(1)
    .max(255)
    .optional()
    .describe('Reutiliza esta clave si reintentas la misma operación');
  const post = (body: unknown, idempotencyKey?: string) => ({
    method: 'POST',
    body: JSON.stringify(body),
    headers: { 'Idempotency-Key': idempotencyKey ?? randomUUID() },
  });

  server.registerTool(
    'consultar_cubo_co_pa',
    {
      description:
        'Consulta márgenes previstos, en curso, realizados y de caja. Los importes son cadenas de céntimos.',
      inputSchema: {
        periodo: coPaPeriodoSchema,
        obraId: z.string().uuid().optional(),
        por: z
          .string()
          .optional()
          .describe('Dimensiones separadas por coma. Por defecto: obra'),
      },
      annotations: { readOnlyHint: true },
    },
    async (input) =>
      ejecutar(() => {
        const { periodo, obraId, por } = coPaCuboQuerySchema.parse(input);
        return pedir<CuboCoPaDto>(
          '/co-pa/cubo' + query({ periodo, obraId, por: por.join(',') }),
        );
      }),
  );

  server.registerTool(
    'consultar_reparto_abc',
    {
      description:
        'Consulta el estado, los destinos, el asiento, el contraasiento y la versión de un reparto ABC.',
      inputSchema: { id: versionado.id },
      annotations: { readOnlyHint: true },
    },
    async ({ id }) => ejecutar(() => pedir<AbcRunDto>(uri(id))),
  );

  server.registerTool(
    'simular_reparto_abc',
    {
      description:
        'Guarda el cálculo ABC de una línea de gasto por drivers y devuelve el reparto en céntimos sin contabilizar.',
      inputSchema: { datos: abcSimularSchema, clave },
      annotations: { readOnlyHint: false },
    },
    async ({ datos, clave }) =>
      ejecutar(() =>
        pedir<AbcRunDto>(
          '/co-pa/abc/simular',
          post(abcSimularSchema.parse(datos), clave),
        ),
      ),
  );

  server.registerTool(
    'contabilizar_reparto_abc',
    {
      description:
        'Contabiliza una simulación ABC con su versión leída. Requiere un período abierto.',
      inputSchema: { ...versionado, clave },
      annotations: { readOnlyHint: false },
    },
    async ({ id, version, clave }) =>
      ejecutar(() =>
        pedirVersionado<AbcRunDto>(
          uri(id) + '/contabilizar',
          post({}, clave),
          async () => version,
          'reparto ABC',
        ),
      ),
  );

  server.registerTool(
    'revertir_reparto_abc',
    {
      description:
        'Revierte un reparto ABC con un contraasiento en el mismo período y con la versión leída.',
      inputSchema: { ...versionado, ...abcRevertirSchema.shape, clave },
      annotations: { readOnlyHint: false, destructiveHint: true },
    },
    async ({ id, version, motivo, clave }) =>
      ejecutar(() =>
        pedirVersionado<AbcRunDto>(
          uri(id) + '/revertir',
          post(abcRevertirSchema.parse({ motivo }), clave),
          async () => version,
          'reparto ABC',
        ),
      ),
  );

  server.registerTool(
    'registrar_conciliacion_wip_pyg',
    {
      description:
        'Registra la conciliación CO-PA, WIP auxiliar y mayor con grupos 6 y 7 del período.',
      inputSchema: { ...coPaConciliacionSchema.shape, clave },
      annotations: { readOnlyHint: false },
    },
    async ({ periodo, clave }) =>
      ejecutar(() =>
        pedir<ConciliacionCoPaDto>(
          '/co-pa/conciliaciones',
          post(coPaConciliacionSchema.parse({ periodo }), clave),
        ),
      ),
  );
}
