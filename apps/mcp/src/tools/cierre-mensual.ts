import { randomUUID } from 'node:crypto';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import {
  periodificacionAnularSchema,
  periodificacionDtoSchema,
  propuestaPeriodificacionDtoSchema,
  reaperturaPeriodoDtoSchema,
  reaperturaPeriodoSchema,
} from '@erp/shared';
import { z } from 'zod';
import { pedir, pedirVersionado } from '../api';
import { ejecutarConSalida, salidaConProblema } from '../comun';

/**
 * Opción 2 · Cierre mensual asistido: periodificación de costes devengados
 * no facturados (6000/4009 con reversión el día 1) y reapertura justificada.
 * El cierre del mes se hace con `cerrar_periodo_cockpit`.
 */
export function registrarCierreMensual(server: McpServer) {
  const clave = z.string().trim().min(1).max(255).optional();
  const uuid = z.string().uuid();
  const version = z.number().int();
  const ejercicio = z.number().int().min(2000).max(2100);
  const mes = z.number().int().min(1).max(12);
  const base = '/cierre-mensual';
  const lista = z.array(periodificacionDtoSchema);

  server.registerTool(
    'propuesta_periodificacion',
    {
      description:
        'Propuesta en vivo de la periodificación del mes: albaranes validados hasta fin de mes sin factura aprobada (por obra y proveedor), total y cuadre debe/haber en céntimos (texto), y desviación por obra frente al presupuesto vigente (céntimos y puntos básicos).',
      inputSchema: { ejercicio, mes },
      outputSchema: salidaConProblema(propuestaPeriodificacionDtoSchema),
      annotations: { readOnlyHint: true },
    },
    async ({ ejercicio, mes }) =>
      ejecutarConSalida(async () =>
        propuestaPeriodificacionDtoSchema.parse(
          await pedir(`${base}/${ejercicio}/${mes}/periodificacion/propuesta`),
        ),
      ),
  );

  server.registerTool(
    'listar_periodificaciones',
    {
      description:
        'Periodificaciones del mes (borrador, aprobada o anulada) con líneas, asiento y reversión, quién preparó y aprobó, y versión.',
      inputSchema: { ejercicio, mes },
      outputSchema: salidaConProblema(z.object({ items: lista })),
      annotations: { readOnlyHint: true },
    },
    async ({ ejercicio, mes }) =>
      ejecutarConSalida(async () =>
        lista.parse(
          await pedir(`${base}/${ejercicio}/${mes}/periodificaciones`),
        ),
      ),
  );

  server.registerTool(
    'consultar_periodificacion',
    {
      description: 'Detalle de una periodificación por id (con su versión).',
      inputSchema: { periodificacionId: uuid },
      outputSchema: salidaConProblema(periodificacionDtoSchema),
      annotations: { readOnlyHint: true },
    },
    async ({ periodificacionId }) =>
      ejecutarConSalida(async () =>
        periodificacionDtoSchema.parse(
          await pedir(`${base}/periodificaciones/${periodificacionId}`),
        ),
      ),
  );

  server.registerTool(
    'preparar_periodificacion',
    {
      description:
        'Prepara en borrador la periodificación del mes con los albaranes devengados sin factura (una viva por mes). Quien la prepara no podrá aprobarla.',
      inputSchema: { ejercicio, mes, clave },
      outputSchema: salidaConProblema(periodificacionDtoSchema),
      annotations: { readOnlyHint: false },
    },
    async ({ ejercicio, mes, clave }) =>
      ejecutarConSalida(async () =>
        periodificacionDtoSchema.parse(
          await pedir(`${base}/${ejercicio}/${mes}/periodificacion`, {
            method: 'POST',
            headers: { 'Idempotency-Key': clave ?? randomUUID() },
          }),
        ),
      ),
  );

  const accion = (nombre: 'recalcular' | 'aprobar', description: string) =>
    server.registerTool(
      `${nombre}_periodificacion`,
      {
        description,
        inputSchema: { periodificacionId: uuid, version, clave },
        outputSchema: salidaConProblema(periodificacionDtoSchema),
        annotations: { readOnlyHint: false },
      },
      async ({ periodificacionId, version, clave }) =>
        ejecutarConSalida(async () =>
          periodificacionDtoSchema.parse(
            await pedirVersionado(
              `${base}/periodificaciones/${periodificacionId}/${nombre}`,
              {
                method: 'POST',
                headers: { 'Idempotency-Key': clave ?? randomUUID() },
              },
              async () => version,
              'la periodificación',
            ),
          ),
        ),
    );
  accion(
    'recalcular',
    'Recalcula un borrador con los albaranes vigentes (quien recalcula pasa a ser quien prepara). Usa la versión vigente.',
  );
  accion(
    'aprobar',
    'Aprueba y contabiliza: asiento 6000/4009 a fin de mes y reversión automática el día 1 del mes siguiente. Solo admin o gerente, distinto de quien preparó (SOD_CONFLICT). Usa la versión vigente.',
  );

  server.registerTool(
    'anular_periodificacion',
    {
      description:
        'Anula un borrador de periodificación con motivo (una aprobada se corrige con asientos). Usa la versión vigente.',
      inputSchema: {
        periodificacionId: uuid,
        version,
        motivo: periodificacionAnularSchema.shape.motivo,
        clave,
      },
      outputSchema: salidaConProblema(periodificacionDtoSchema),
      annotations: { readOnlyHint: false },
    },
    async ({ periodificacionId, version, motivo, clave }) =>
      ejecutarConSalida(async () =>
        periodificacionDtoSchema.parse(
          await pedirVersionado(
            `${base}/periodificaciones/${periodificacionId}/anular`,
            {
              method: 'POST',
              body: JSON.stringify({ motivo }),
              headers: { 'Idempotency-Key': clave ?? randomUUID() },
            },
            async () => version,
            'la periodificación',
          ),
        ),
      ),
  );

  server.registerTool(
    'reabrir_periodo',
    {
      description:
        'Reabre un mes cerrado con motivo (mínimo 10 caracteres) y la versión del periodo (cockpit_cierre → periodo.version). Solo admin o gerente distinto de quien cerró (SOD_CONFLICT); queda en el historial de reaperturas y en auditoría.',
      inputSchema: {
        ejercicio,
        mes,
        version,
        motivo: reaperturaPeriodoSchema.shape.motivo,
        clave,
      },
      outputSchema: salidaConProblema(reaperturaPeriodoDtoSchema),
      annotations: { readOnlyHint: false },
    },
    async ({ ejercicio, mes, version, motivo, clave }) =>
      ejecutarConSalida(async () =>
        reaperturaPeriodoDtoSchema.parse(
          await pedirVersionado(
            `${base}/${ejercicio}/${mes}/reabrir`,
            {
              method: 'POST',
              body: JSON.stringify({ motivo }),
              headers: { 'Idempotency-Key': clave ?? randomUUID() },
            },
            async () => version,
            'el periodo',
          ),
        ),
      ),
  );

  server.registerTool(
    'listar_reaperturas',
    {
      description:
        'Historial de reaperturas del mes: motivo, quién reabrió, quién y cuándo lo había cerrado.',
      inputSchema: { ejercicio, mes },
      outputSchema: salidaConProblema(
        z.object({ items: z.array(reaperturaPeriodoDtoSchema) }),
      ),
      annotations: { readOnlyHint: true },
    },
    async ({ ejercicio, mes }) =>
      ejecutarConSalida(async () =>
        z
          .array(reaperturaPeriodoDtoSchema)
          .parse(await pedir(`${base}/${ejercicio}/${mes}/reaperturas`)),
      ),
  );
}
