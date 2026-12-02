import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import {
  INCIDENCIA_PRL_ESTADOS,
  incidenciaPRLCreateSchema,
  incidenciaPRLUpdateSchema,
  type ActaRecepcionDto,
  type ContratoObraDto,
  type IncidenciaPRLDto,
} from '@erp/shared';
import { ErrorApi, pedir, pedirVersionado, query } from '../api';
import { ejecutar } from '../comun';

const idem = () => ({ 'Idempotency-Key': randomUUID() });
const uuid = z.string().uuid();

/** Versión entera positiva o error con código (nunca un If-Match inventado). */
function versionValida(v: unknown, codigo: string, mensaje: string): number {
  if (typeof v !== 'number' || !Number.isInteger(v) || v < 1) {
    throw new ErrorApi(
      404,
      { status: 404, errorCode: codigo, detail: mensaje },
      mensaje,
    );
  }
  return v;
}

/**
 * Entidades documentales de obra (Fase 21): incidencias PRL, actas de
 * recepción y contratos de obra, con visibilidad por obra, auditoría y
 * concurrencia optimista (If-Match leído de la propia API).
 */
export function registrarObraDocumental(server: McpServer) {
  server.registerTool(
    'incidencias_prl',
    {
      title: 'Incidencias de seguridad en obra',
      description:
        'Incidencias PRL (andamios, acopios, EPIs…) de las obras accesibles, con estado, plazo de subsanación, `fueraDePlazo` y `version`.',
      inputSchema: {
        projectId: uuid.optional(),
        estado: z.enum(INCIDENCIA_PRL_ESTADOS).optional(),
      },
      annotations: { readOnlyHint: true },
    },
    async (q) =>
      ejecutar(() => pedir<IncidenciaPRLDto[]>(`/incidencias-prl${query(q)}`)),
  );

  server.registerTool(
    'registrar_incidencia_prl',
    {
      title: 'Registrar una incidencia de seguridad en obra',
      description:
        'Admin, gerente, administración u obra (en sus obras). Error PROJECT_NOT_FOUND si la obra no es accesible.',
      inputSchema: incidenciaPRLCreateSchema.shape,
      annotations: { readOnlyHint: false, idempotentHint: true },
    },
    async (args) =>
      ejecutar(() =>
        pedir<IncidenciaPRLDto>('/incidencias-prl', {
          method: 'POST',
          body: JSON.stringify(incidenciaPRLCreateSchema.parse(args)),
          headers: idem(),
        }),
      ),
  );

  server.registerTool(
    'actualizar_incidencia_prl',
    {
      title: 'Actualizar o cerrar una incidencia PRL',
      description:
        'Cambia estado (abierta, en_subsanacion, cerrada), plazo, responsable… Lee la versión y envía If-Match; si otro la cambió responde VERSION_CONFLICT.',
      inputSchema: { id: uuid, ...incidenciaPRLUpdateSchema.shape },
      annotations: { readOnlyHint: false, idempotentHint: true },
    },
    async ({ id, ...body }) =>
      ejecutar(() =>
        pedirVersionado<IncidenciaPRLDto>(
          `/incidencias-prl/${id}`,
          {
            method: 'PATCH',
            body: JSON.stringify(incidenciaPRLUpdateSchema.parse(body)),
          },
          async () =>
            versionValida(
              (await pedir<IncidenciaPRLDto>(`/incidencias-prl/${id}`)).version,
              'INCIDENT_NOT_FOUND',
              'Incidencia no encontrada',
            ),
          'incidencia PRL',
        ),
      ),
  );

  server.registerTool(
    'firmar_acta_recepcion',
    {
      title: 'Firmar un acta de recepción',
      description:
        'Admin o gerente. Sin reservas si no quedan repasos pendientes; con reservas en caso contrario. Lee la versión del acta y envía If-Match.',
      inputSchema: { id: uuid },
      annotations: { readOnlyHint: false, idempotentHint: true },
    },
    async ({ id }) =>
      ejecutar(() =>
        pedirVersionado<ActaRecepcionDto>(
          `/actas-recepcion/${id}/firmar`,
          { method: 'POST', headers: idem() },
          async () =>
            versionValida(
              (await pedir<ActaRecepcionDto>(`/actas-recepcion/${id}`)).version,
              'RECEPTION_ACT_NOT_FOUND',
              'Acta de recepción no encontrada',
            ),
          'acta de recepción',
        ),
      ),
  );

  server.registerTool(
    'contratos_obra',
    {
      title: 'Contratos de obra',
      description:
        'Contratos con clientes y subcontratas de las obras accesibles: importe, retención, estado de firma y `version`.',
      inputSchema: { projectId: uuid.optional() },
      annotations: { readOnlyHint: true },
    },
    async (q) =>
      ejecutar(() => pedir<ContratoObraDto[]>(`/contratos-obra${query(q)}`)),
  );
}
