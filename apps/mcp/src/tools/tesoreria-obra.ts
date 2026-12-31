import { randomUUID } from 'node:crypto';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import {
  conciliacionNorma43DtoSchema,
  extractoNorma43DtoSchema,
  importarNorma43Schema,
  previsionTesoreriaObraDtoSchema,
  remesaObraCreateSchema,
  remesaObraDtoSchema,
} from '@erp/shared';
import { z } from 'zod';
import { pedir, pedirVersionado } from '../api';
import { ejecutarConSalida, salidaConProblema } from '../comun';

/** Fase 36: tesorería por obra, remesas pain.001 de obra y Norma 43. */
export function registrarTesoreriaObra(server: McpServer) {
  const clave = z.string().trim().min(1).max(255).optional();
  const uuid = z.string().uuid();
  const fecha = previsionTesoreriaObraDtoSchema.shape.desde;
  const version = remesaObraDtoSchema.shape.version;

  server.registerTool(
    'consultar_prevision_tesoreria_obra',
    {
      description:
        'Previsión semanal de tesorería de una obra en céntimos: cobros de certificaciones, pagos a proveedores y subcontratas, retenciones, neto y acumulado.',
      inputSchema: { obraId: uuid, desde: fecha, hasta: fecha },
      outputSchema: salidaConProblema(previsionTesoreriaObraDtoSchema),
      annotations: { readOnlyHint: true },
    },
    async ({ obraId, desde, hasta }) =>
      ejecutarConSalida(async () =>
        previsionTesoreriaObraDtoSchema.parse(
          await pedir(
            `/tesoreria/obras/${obraId}/prevision?${new URLSearchParams({ desde, hasta })}`,
          ),
        ),
      ),
  );

  server.registerTool(
    'crear_remesa_obra',
    {
      description:
        'Prepara una remesa SEPA de transferencias (pain.001) con pagos aprobados que imputan solo a la obra. Un vencimiento ya remesado se rechaza.',
      inputSchema: { obraId: uuid, datos: remesaObraCreateSchema, clave },
      outputSchema: salidaConProblema(remesaObraDtoSchema),
      annotations: { readOnlyHint: false },
    },
    async ({ obraId, datos, clave }) =>
      ejecutarConSalida(async () =>
        remesaObraDtoSchema.parse(
          await pedir(`/tesoreria/obras/${obraId}/remesas`, {
            method: 'POST',
            body: JSON.stringify(datos),
            headers: { 'Idempotency-Key': clave ?? randomUUID() },
          }),
        ),
      ),
  );

  server.registerTool(
    'listar_remesas_obra',
    {
      description:
        'Lista las últimas remesas SEPA de una obra con su estado, versión y aprobación.',
      inputSchema: { obraId: uuid },
      outputSchema: salidaConProblema(
        z.object({ items: z.array(remesaObraDtoSchema) }),
      ),
      annotations: { readOnlyHint: true },
    },
    async ({ obraId }) =>
      ejecutarConSalida(async () =>
        z
          .array(remesaObraDtoSchema)
          .parse(await pedir(`/tesoreria/obras/${obraId}/remesas`)),
      ),
  );

  server.registerTool(
    'consultar_remesa_obra',
    {
      description:
        'Consulta una remesa de obra con su versión, aprobación, hash del fichero y partidas.',
      inputSchema: { remesaId: uuid },
      outputSchema: salidaConProblema(remesaObraDtoSchema),
      annotations: { readOnlyHint: true },
    },
    async ({ remesaId }) =>
      ejecutarConSalida(async () =>
        remesaObraDtoSchema.parse(
          await pedir(`/tesoreria/remesas-obra/${remesaId}`),
        ),
      ),
  );

  for (const [nombre, accion, descripcion] of [
    [
      'aprobar_remesa_obra',
      'aprobar',
      'Aprueba una remesa de obra en borrador. Quien la preparó no puede aprobarla. Usa la versión de consultar_remesa_obra.',
    ],
    [
      'emitir_remesa_obra',
      'emitir',
      'Emite el fichero pain.001 de una remesa de obra aprobada y comprueba CtrlSum al céntimo. Usa la versión vigente.',
    ],
  ] as const) {
    server.registerTool(
      nombre,
      {
        description: descripcion,
        inputSchema: { remesaId: uuid, version, clave },
        outputSchema: salidaConProblema(remesaObraDtoSchema),
        annotations: { readOnlyHint: false },
      },
      async ({ remesaId, version, clave }) =>
        ejecutarConSalida(async () =>
          remesaObraDtoSchema.parse(
            await pedirVersionado(
              `/tesoreria/remesas-obra/${remesaId}/${accion}`,
              {
                method: 'POST',
                headers: { 'Idempotency-Key': clave ?? randomUUID() },
              },
              async () => version,
              'la remesa',
            ),
          ),
        ),
    );
  }

  server.registerTool(
    'importar_extracto_norma43',
    {
      description:
        'Importa un extracto Norma 43 de la cuenta indicada tras cuadrar saldos, totales y número de registros.',
      inputSchema: { datos: importarNorma43Schema, clave },
      outputSchema: salidaConProblema(extractoNorma43DtoSchema),
      annotations: { readOnlyHint: false },
    },
    async ({ datos, clave }) =>
      ejecutarConSalida(async () =>
        extractoNorma43DtoSchema.parse(
          await pedir('/tesoreria/extractos-norma43', {
            method: 'POST',
            body: JSON.stringify(datos),
            headers: { 'Idempotency-Key': clave ?? randomUUID() },
          }),
        ),
      ),
  );

  server.registerTool(
    'conciliar_extracto_norma43',
    {
      description:
        'Concilia un extracto Norma 43 contra remesas remitidas y vencimientos. Solo aplica coincidencias exactas; devuelve diferencias y ambigüedades sin aplicar.',
      inputSchema: {
        extractoId: uuid,
        version: extractoNorma43DtoSchema.shape.version,
        clave,
      },
      outputSchema: salidaConProblema(conciliacionNorma43DtoSchema),
      annotations: { readOnlyHint: false },
    },
    async ({ extractoId, version, clave }) =>
      ejecutarConSalida(async () =>
        conciliacionNorma43DtoSchema.parse(
          await pedirVersionado(
            `/tesoreria/extractos-norma43/${extractoId}/conciliar`,
            {
              method: 'POST',
              headers: { 'Idempotency-Key': clave ?? randomUUID() },
            },
            async () => version,
            'el extracto',
          ),
        ),
      ),
  );
}
