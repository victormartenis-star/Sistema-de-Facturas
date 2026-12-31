import { randomUUID } from 'node:crypto';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import {
  cotejoRecepcionesDtoSchema,
  recepcionObraDtoSchema,
  recepcionObraSchema,
} from '@erp/shared';
import { z } from 'zod';
import { pedir, pedirVersionado } from '../api';
import { ejecutarConSalida, salidaConProblema } from '../comun';

export function registrarCotejoRecepciones(server: McpServer) {
  const clave = z.string().trim().min(1).max(255).optional();
  const facturaId = cotejoRecepcionesDtoSchema.shape.facturaId;

  server.registerTool(
    'registrar_recepcion_obra',
    {
      description:
        'Registra una recepción de material en el almacén de obra y devuelve el movimiento y saldo exacto del kárdex. Usa la versión vigente del pedido.',
      inputSchema: {
        pedidoId: recepcionObraDtoSchema.shape.pedidoId,
        version: recepcionObraDtoSchema.shape.versionPedido,
        datos: recepcionObraSchema,
        clave,
      },
      outputSchema: salidaConProblema(recepcionObraDtoSchema),
      annotations: { readOnlyHint: false },
    },
    async ({ pedidoId, version, datos, clave }) =>
      ejecutarConSalida(async () =>
        recepcionObraDtoSchema.parse(
          await pedirVersionado(
            `/compras/pedidos/${pedidoId}/recepciones-obra`,
            {
              method: 'POST',
              body: JSON.stringify(datos),
              headers: { 'Idempotency-Key': clave ?? randomUUID() },
            },
            async () => version,
            'el pedido',
          ),
        ),
      ),
  );

  server.registerTool(
    'consultar_cotejo_recepciones',
    {
      description:
        'Consulta la versión y el cotejo de pedido, recepción y factura, con discrepancias e impacto en el coste de obra.',
      inputSchema: { facturaId },
      outputSchema: salidaConProblema(cotejoRecepcionesDtoSchema),
      annotations: { readOnlyHint: true },
    },
    async ({ facturaId }) =>
      ejecutarConSalida(async () =>
        cotejoRecepcionesDtoSchema.parse(
          await pedir(`/invoices/${facturaId}/cotejo-recepciones`),
        ),
      ),
  );

  server.registerTool(
    'aprobar_cotejo_recepciones',
    {
      description:
        'Aprueba una factura cotejada con recepciones de obra. Usa la versión de consultar_cotejo_recepciones. Una discrepancia bloqueante mantiene la factura en borrador.',
      inputSchema: {
        facturaId,
        version: cotejoRecepcionesDtoSchema.shape.version,
        clave,
      },
      outputSchema: salidaConProblema(cotejoRecepcionesDtoSchema),
      annotations: { readOnlyHint: false },
    },
    async ({ facturaId, version, clave }) =>
      ejecutarConSalida(async () =>
        cotejoRecepcionesDtoSchema.parse(
          await pedirVersionado(
            `/invoices/${facturaId}/aprobar-cotejo-recepciones`,
            {
              method: 'POST',
              headers: { 'Idempotency-Key': clave ?? randomUUID() },
            },
            async () => version,
            'la factura',
          ),
        ),
      ),
  );
}
