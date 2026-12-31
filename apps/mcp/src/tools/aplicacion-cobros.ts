import { randomUUID } from 'node:crypto';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import {
  ESTADOS_COBRO_RECIBIDO,
  cobroRecibidoCreateSchema,
  cobroRecibidoDtoSchema,
  cobroRecibidoRevertirSchema,
  propuestaAplicacionDtoSchema,
} from '@erp/shared';
import { z } from 'zod';
import { pedir, pedirVersionado } from '../api';
import { ejecutarConSalida, salidaConProblema } from '../comun';

/** Opción 1: aplicación de cobros (cash application) a vencimientos por obra. */
export function registrarAplicacionCobros(server: McpServer) {
  const clave = z.string().trim().min(1).max(255).optional();
  const uuid = z.string().uuid();
  const version = cobroRecibidoDtoSchema.shape.version;
  const base = '/aplicacion-cobros';
  const versionado = (ruta: string, v: number, k?: string, datos?: unknown) =>
    pedirVersionado(
      ruta,
      {
        method: 'POST',
        ...(datos !== undefined && { body: JSON.stringify(datos) }),
        headers: { 'Idempotency-Key': k ?? randomUUID() },
      },
      async () => v,
      'el cobro',
    );

  server.registerTool(
    'listar_cobros_recibidos',
    {
      description:
        'Lista los cobros recibidos de clientes (borrador, aplicado, revertido o anulado) con importes en céntimos, asignaciones a vencimientos y versión. Filtra por estado u obra.',
      inputSchema: {
        estado: z.enum(ESTADOS_COBRO_RECIBIDO).optional(),
        obraId: uuid.optional(),
      },
      outputSchema: salidaConProblema(
        z.object({ items: z.array(cobroRecibidoDtoSchema) }),
      ),
      annotations: { readOnlyHint: true },
    },
    async ({ estado, obraId }) =>
      ejecutarConSalida(async () => {
        const q = new URLSearchParams();
        if (estado) q.set('estado', estado);
        if (obraId) q.set('obraId', obraId);
        const s = q.toString();
        return z
          .array(cobroRecibidoDtoSchema)
          .parse(await pedir(s ? `${base}?${s}` : base));
      }),
  );

  server.registerTool(
    'consultar_cobro_recibido',
    {
      description:
        'Consulta un cobro recibido: importe, aplicado, diferencias, remanente (anticipo), asignaciones con pendiente restante, liquidaciones y versión.',
      inputSchema: { cobroId: uuid },
      outputSchema: salidaConProblema(cobroRecibidoDtoSchema),
      annotations: { readOnlyHint: true },
    },
    async ({ cobroId }) =>
      ejecutarConSalida(async () =>
        cobroRecibidoDtoSchema.parse(await pedir(`${base}/${cobroId}`)),
      ),
  );

  server.registerTool(
    'proponer_aplicacion_cobro',
    {
      description:
        'Propone el reparto determinista de un cobro (céntimos en texto) entre los vencimientos pendientes del cliente: primero las facturas citadas en referencias (números separados por comas), después por fecha de vencimiento. No guarda nada.',
      inputSchema: {
        contactId: uuid,
        importeCentimos: z.string().regex(/^[1-9]\d{0,14}$/),
        obraId: uuid.optional(),
        referencias: z.string().max(500).optional(),
      },
      outputSchema: salidaConProblema(propuestaAplicacionDtoSchema),
      annotations: { readOnlyHint: true },
    },
    async ({ contactId, importeCentimos, obraId, referencias }) =>
      ejecutarConSalida(async () => {
        const q = new URLSearchParams({ contactId, importeCentimos });
        if (obraId) q.set('obraId', obraId);
        if (referencias) q.set('referencias', referencias);
        return propuestaAplicacionDtoSchema.parse(
          await pedir(`${base}/propuesta?${q}`),
        );
      }),
  );

  server.registerTool(
    'registrar_cobro_recibido',
    {
      description:
        'Registra un cobro recibido en borrador con su reparto entre vencimientos (importe y diferencia admitida en céntimos). Lo no asignado será anticipo del cliente al aplicar. Opcionalmente enlaza el abono Norma 43.',
      inputSchema: { datos: cobroRecibidoCreateSchema, clave },
      outputSchema: salidaConProblema(cobroRecibidoDtoSchema),
      annotations: { readOnlyHint: false },
    },
    async ({ datos, clave }) =>
      ejecutarConSalida(async () =>
        cobroRecibidoDtoSchema.parse(
          await pedir(base, {
            method: 'POST',
            body: JSON.stringify(datos),
            headers: { 'Idempotency-Key': clave ?? randomUUID() },
          }),
        ),
      ),
  );

  for (const [nombre, accion, descripcion] of [
    [
      'aplicar_cobro_recibido',
      'aplicar',
      'Aplica un cobro en borrador: liquida los vencimientos, contabiliza (5720/6260 a 4300), deja el remanente como anticipo (5720 a 4380) y concilia el abono Norma 43 enlazado. Usa la versión vigente.',
    ],
    [
      'anular_cobro_recibido',
      'anular',
      'Anula un cobro en borrador (sin efectos contables). Uno aplicado no se anula: se revierte.',
    ],
  ] as const) {
    server.registerTool(
      nombre,
      {
        description: descripcion,
        inputSchema: { cobroId: uuid, version, clave },
        outputSchema: salidaConProblema(cobroRecibidoDtoSchema),
        annotations: { readOnlyHint: false },
      },
      async ({ cobroId, version, clave }) =>
        ejecutarConSalida(async () =>
          cobroRecibidoDtoSchema.parse(
            await versionado(`${base}/${cobroId}/${accion}`, version, clave),
          ),
        ),
    );
  }

  server.registerTool(
    'revertir_cobro_recibido',
    {
      description:
        'Revierte un cobro aplicado: anula sus liquidaciones con contra-asientos, el anticipo del remanente (si no se ha usado) y libera el abono Norma 43. Usa la versión vigente.',
      inputSchema: {
        cobroId: uuid,
        version,
        datos: cobroRecibidoRevertirSchema,
        clave,
      },
      outputSchema: salidaConProblema(cobroRecibidoDtoSchema),
      annotations: { readOnlyHint: false },
    },
    async ({ cobroId, version, datos, clave }) =>
      ejecutarConSalida(async () =>
        cobroRecibidoDtoSchema.parse(
          await versionado(
            `${base}/${cobroId}/revertir`,
            version,
            clave,
            datos,
          ),
        ),
      ),
  );
}
