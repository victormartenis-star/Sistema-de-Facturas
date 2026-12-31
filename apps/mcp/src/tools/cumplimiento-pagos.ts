import { randomUUID } from 'node:crypto';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import {
  ESTADOS_BLOQUEO_CUMPLIMIENTO,
  bloqueoCumplimientoDtoSchema,
  evaluacionCumplimientoPagoDtoSchema,
  sincronizacionCumplimientoDtoSchema,
  sincronizarCumplimientoSchema,
} from '@erp/shared';
import { z } from 'zod';
import { pedir, pedirVersionado } from '../api';
import { ejecutarConSalida, salidaConProblema } from '../comun';

/** Opción 1: bloqueo automático de pagos por documentación PRL/CAE caducada. */
export function registrarCumplimientoPagos(server: McpServer) {
  const clave = z.string().trim().min(1).max(255).optional();
  const uuid = z.string().uuid();
  const version = bloqueoCumplimientoDtoSchema.shape.version;
  const base = '/cumplimiento-pagos';
  const consulta = (ruta: string, q: Record<string, string | undefined>) => {
    const p = new URLSearchParams();
    for (const [k, v] of Object.entries(q)) if (v) p.set(k, v);
    const s = p.toString();
    return s ? `${ruta}?${s}` : ruta;
  };

  server.registerTool(
    'listar_bloqueos_cumplimiento_pago',
    {
      description:
        'Lista los bloqueos automáticos de pago por PRL/CAE: ámbito documentacion (todas las obras del proveedor) o cae_obra (una obra), estado activo o resuelto, motivos (doc_falta, doc_rechazado, doc_vencido, cae_suspendida, cae_caducada), resolución y versión.',
      inputSchema: {
        contactId: uuid.optional(),
        estado: z.enum(ESTADOS_BLOQUEO_CUMPLIMIENTO).optional(),
      },
      outputSchema: salidaConProblema(
        z.object({ items: z.array(bloqueoCumplimientoDtoSchema) }),
      ),
      annotations: { readOnlyHint: true },
    },
    async ({ contactId, estado }) =>
      ejecutarConSalida(async () =>
        z
          .array(bloqueoCumplimientoDtoSchema)
          .parse(
            await pedir(consulta(`${base}/bloqueos`, { contactId, estado })),
          ),
      ),
  );

  server.registerTool(
    'evaluar_cumplimiento_pago',
    {
      description:
        'Semáforo de cumplimiento PRL/CAE por proveedor (o de uno): si requiere homologación, si está exento, ámbitos incumplidos con sus motivos, bloqueos activos, vencimientos retenidos e importe retenido en céntimos (texto).',
      inputSchema: { contactId: uuid.optional() },
      outputSchema: salidaConProblema(
        z.object({ items: z.array(evaluacionCumplimientoPagoDtoSchema) }),
      ),
      annotations: { readOnlyHint: true },
    },
    async ({ contactId }) =>
      ejecutarConSalida(async () =>
        z
          .array(evaluacionCumplimientoPagoDtoSchema)
          .parse(await pedir(consulta(`${base}/evaluacion`, { contactId }))),
      ),
  );

  server.registerTool(
    'sincronizar_cumplimiento_pago',
    {
      description:
        'Recalcula los bloqueos de pago por PRL/CAE de la empresa (o de un proveedor): activa los ámbitos que incumplen, resuelve los que ya cumplen y actualiza motivos. Devuelve contadores, cambios e importe retenido en céntimos.',
      inputSchema: { datos: sincronizarCumplimientoSchema, clave },
      outputSchema: salidaConProblema(sincronizacionCumplimientoDtoSchema),
      annotations: { readOnlyHint: false },
    },
    async ({ datos, clave }) =>
      ejecutarConSalida(async () =>
        sincronizacionCumplimientoDtoSchema.parse(
          await pedir(`${base}/sincronizar`, {
            method: 'POST',
            body: JSON.stringify(datos),
            headers: { 'Idempotency-Key': clave ?? randomUUID() },
          }),
        ),
      ),
  );

  server.registerTool(
    'revisar_bloqueo_cumplimiento_pago',
    {
      description:
        'Revisa un bloqueo automático PRL/CAE: lo reevalúa y lo resuelve si la documentación ya cumple (regularizada, exencion o no_aplica). No se levanta a mano. Usa la versión vigente.',
      inputSchema: { bloqueoId: uuid, version, clave },
      outputSchema: salidaConProblema(bloqueoCumplimientoDtoSchema),
      annotations: { readOnlyHint: false },
    },
    async ({ bloqueoId, version, clave }) =>
      ejecutarConSalida(async () =>
        bloqueoCumplimientoDtoSchema.parse(
          await pedirVersionado(
            `${base}/bloqueos/${bloqueoId}/revisar`,
            {
              method: 'POST',
              headers: { 'Idempotency-Key': clave ?? randomUUID() },
            },
            async () => version,
            'el bloqueo de cumplimiento',
          ),
        ),
      ),
  );
}
