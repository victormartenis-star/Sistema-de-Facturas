import { randomUUID } from 'node:crypto';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import {
  asignarEdtSubcontrataSchema,
  avanceEdtSubcontrataSchema,
  certEdtParamsSchema,
  expedienteEdtSubcontrataSchema,
  obraEdtParamsSchema,
} from '@erp/shared';
import { z } from 'zod';
import { pedir, pedirVersionado } from '../api';
import { ejecutarConSalida, salidaConProblema } from '../comun';

export function registrarEdtSubcontrata(server: McpServer) {
  const ruta = (id: string) => `/subcontratas/certificaciones/${id}/edt`;

  server.registerTool(
    'asignar_edt_subcontrata',
    {
      description:
        'Sustituye las asignaciones EDT de un certificado. Usa la versión de consultar_edt_subcontrata y los identificadores de línea de detalle_medicion_subcontrata. Los históricos admiten cantidades documentadas de una partida activa.',
      inputSchema: {
        ...certEdtParamsSchema.shape,
        version: expedienteEdtSubcontrataSchema.shape.version,
        datos: asignarEdtSubcontrataSchema,
        clave: z.string().trim().min(1).max(255).optional(),
      },
      outputSchema: salidaConProblema(expedienteEdtSubcontrataSchema),
      annotations: { readOnlyHint: false },
    },
    async ({ certId, version, datos, clave }) =>
      ejecutarConSalida(async () =>
        expedienteEdtSubcontrataSchema.parse(
          await pedirVersionado(
            ruta(certId),
            {
              method: 'PUT',
              body: JSON.stringify(datos),
              headers: { 'Idempotency-Key': clave ?? randomUUID() },
            },
            async () => version,
            'la certificación de subcontrata',
          ),
        ),
      ),
  );

  server.registerTool(
    'consultar_edt_subcontrata',
    {
      description:
        'Consulta las asignaciones EDT del certificado, su versión y sus céntimos pendientes de imputar.',
      inputSchema: certEdtParamsSchema.shape,
      outputSchema: salidaConProblema(expedienteEdtSubcontrataSchema),
      annotations: { readOnlyHint: true },
    },
    async ({ certId }) =>
      ejecutarConSalida(async () =>
        expedienteEdtSubcontrataSchema.parse(await pedir(ruta(certId))),
      ),
  );

  server.registerTool(
    'consultar_avance_edt_subcontratas',
    {
      description:
        'Consulta por mes y actividad el avance de subcontratas de una obra, con coste certificado, obra medida, histórico, acopios y unidades.',
      inputSchema: obraEdtParamsSchema.shape,
      outputSchema: salidaConProblema(avanceEdtSubcontrataSchema),
      annotations: { readOnlyHint: true },
    },
    async ({ obraId }) =>
      ejecutarConSalida(async () =>
        avanceEdtSubcontrataSchema.parse(
          await pedir(`/projects/${obraId}/avance-edt-subcontratas`),
        ),
      ),
  );
}
