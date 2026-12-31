import { randomUUID } from 'node:crypto';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import {
  alertaDesviacionDtoSchema,
  controlObraDtoSchema,
  evaluacionControlObraDtoSchema,
  fotoControlObraDtoSchema,
  lineaModificacionSchema,
  modificacionPresupuestoCreateSchema,
  modificacionPresupuestoDtoSchema,
  reconocerAlertaSchema,
  umbralesObraDtoSchema,
} from '@erp/shared';
import { z } from 'zod';
import { pedir, pedirVersionado } from '../api';
import { ejecutarConSalida, salidaConProblema } from '../comun';

/**
 * Opción 2 · Tramo 2 — Control presupuestario por obra: vigente (activo +
 * modificaciones aprobadas), comprometido, real y periodificado, desviación
 * en céntimos y pb, umbrales, fotos mensuales y alertas de desviación.
 */
export function registrarControlPresupuestarioObra(server: McpServer) {
  const clave = z.string().trim().min(1).max(255).optional();
  const uuid = z.string().uuid();
  const version = z.number().int();
  const ejercicio = z.number().int().min(2000).max(2100);
  const mes = z.number().int().min(1).max(12);
  const base = '/control-presupuestario';
  const modificaciones = z.array(modificacionPresupuestoDtoSchema);
  const fotos = z.array(fotoControlObraDtoSchema);
  const alertas = z.array(alertaDesviacionDtoSchema);

  server.registerTool(
    'control_presupuestario_obra',
    {
      description:
        'Control presupuestario de una obra: original, modificaciones, vigente, comprometido, coste real, periodificado, total, disponible y desviación en céntimos (texto) y puntos básicos, nivel por umbrales, vigente por capítulo y alerta viva. Sin ejercicio/mes, en vivo a hoy; con ellos, a fin de ese mes con su periodificación.',
      inputSchema: {
        projectId: uuid,
        ejercicio: ejercicio.optional(),
        mes: mes.optional(),
      },
      outputSchema: salidaConProblema(controlObraDtoSchema),
      annotations: { readOnlyHint: true },
    },
    async ({ projectId, ejercicio, mes }) =>
      ejecutarConSalida(async () => {
        const q =
          ejercicio !== undefined && mes !== undefined
            ? `?ejercicio=${ejercicio}&mes=${mes}`
            : '';
        return controlObraDtoSchema.parse(
          await pedir(`${base}/obras/${projectId}${q}`),
        );
      }),
  );

  server.registerTool(
    'umbrales_presupuesto_obra',
    {
      description:
        'Umbrales de consumo de la obra en puntos básicos (aviso y crítico) y su versión; versión 0 = umbrales por defecto (90 % y 100 %).',
      inputSchema: { projectId: uuid },
      outputSchema: salidaConProblema(umbralesObraDtoSchema),
      annotations: { readOnlyHint: true },
    },
    async ({ projectId }) =>
      ejecutarConSalida(async () =>
        umbralesObraDtoSchema.parse(
          await pedir(`${base}/obras/${projectId}/umbrales`),
        ),
      ),
  );

  server.registerTool(
    'fijar_umbrales_presupuesto_obra',
    {
      description:
        'Fija los umbrales de consumo (avisoBps < criticoBps, máx. 100000). Solo admin o gerente. Con umbrales propios usa su versión vigente; sin ellos (versión 0) los crea.',
      inputSchema: {
        projectId: uuid,
        avisoBps: z.number().int().min(1).max(100_000),
        criticoBps: z.number().int().min(1).max(100_000),
        version: z.number().int().min(0),
      },
      outputSchema: salidaConProblema(umbralesObraDtoSchema),
      annotations: { readOnlyHint: false },
    },
    async ({ projectId, avisoBps, criticoBps, version }) =>
      ejecutarConSalida(async () => {
        const init = {
          method: 'PUT',
          body: JSON.stringify({ avisoBps, criticoBps }),
        };
        const ruta = `${base}/obras/${projectId}/umbrales`;
        return umbralesObraDtoSchema.parse(
          version === 0
            ? await pedir(ruta, init)
            : await pedirVersionado(
                ruta,
                init,
                async () => version,
                'los umbrales',
              ),
        );
      }),
  );

  server.registerTool(
    'listar_modificaciones_presupuesto',
    {
      description:
        'Modificaciones presupuestarias de la obra (borrador, aprobada, rechazada o anulada) con sus líneas por capítulo en céntimos con signo y su versión.',
      inputSchema: { projectId: uuid },
      outputSchema: salidaConProblema(z.object({ items: modificaciones })),
      annotations: { readOnlyHint: true },
    },
    async ({ projectId }) =>
      ejecutarConSalida(async () =>
        modificaciones.parse(
          await pedir(`${base}/obras/${projectId}/modificaciones`),
        ),
      ),
  );

  server.registerTool(
    'consultar_modificacion_presupuesto',
    {
      description: 'Detalle de una modificación presupuestaria por id.',
      inputSchema: { modificacionId: uuid },
      outputSchema: salidaConProblema(modificacionPresupuestoDtoSchema),
      annotations: { readOnlyHint: true },
    },
    async ({ modificacionId }) =>
      ejecutarConSalida(async () =>
        modificacionPresupuestoDtoSchema.parse(
          await pedir(`${base}/modificaciones/${modificacionId}`),
        ),
      ),
  );

  server.registerTool(
    'preparar_modificacion_presupuesto',
    {
      description:
        'Prepara en borrador una modificación del presupuesto vigente por capítulos (importes en céntimos con signo, distintos de cero). Ningún capítulo puede quedar negativo (BUDGET_MOD_NEGATIVE). Quien la prepara no podrá aprobarla.',
      inputSchema: {
        projectId: uuid,
        motivo: modificacionPresupuestoCreateSchema.shape.motivo,
        lineas: z.array(lineaModificacionSchema).min(1).max(200),
        clave,
      },
      outputSchema: salidaConProblema(modificacionPresupuestoDtoSchema),
      annotations: { readOnlyHint: false },
    },
    async ({ projectId, motivo, lineas, clave }) =>
      ejecutarConSalida(async () =>
        modificacionPresupuestoDtoSchema.parse(
          await pedir(`${base}/obras/${projectId}/modificaciones`, {
            method: 'POST',
            body: JSON.stringify({ motivo, lineas }),
            headers: { 'Idempotency-Key': clave ?? randomUUID() },
          }),
        ),
      ),
  );

  const decision = (
    accion: 'aprobar' | 'rechazar' | 'anular',
    description: string,
    motivoObligatorio: boolean,
  ) => {
    const motivo = z.string().trim().min(5).max(500);
    server.registerTool(
      `${accion}_modificacion_presupuesto`,
      {
        description,
        inputSchema: {
          modificacionId: uuid,
          version,
          motivo: motivoObligatorio ? motivo : motivo.optional(),
          clave,
        },
        outputSchema: salidaConProblema(modificacionPresupuestoDtoSchema),
        annotations: { readOnlyHint: false },
      },
      async ({ modificacionId, version, motivo, clave }) =>
        ejecutarConSalida(async () =>
          modificacionPresupuestoDtoSchema.parse(
            await pedirVersionado(
              `${base}/modificaciones/${modificacionId}/${accion}`,
              {
                method: 'POST',
                body: JSON.stringify(motivo ? { motivo } : {}),
                headers: { 'Idempotency-Key': clave ?? randomUUID() },
              },
              async () => version,
              'la modificación presupuestaria',
            ),
          ),
        ),
    );
  };
  decision(
    'aprobar',
    'Aprueba una modificación en borrador: pasa a sumar al presupuesto vigente (y al control de disponibilidad de pedidos). Solo admin o gerente distinto de quien la preparó (SOD_CONFLICT). Usa la versión vigente.',
    false,
  );
  decision(
    'rechazar',
    'Rechaza una modificación en borrador con motivo. Solo admin o gerente distinto de quien la preparó. Usa la versión vigente.',
    true,
  );
  decision(
    'anular',
    'Anula una modificación en borrador con motivo (también quien la preparó). Usa la versión vigente.',
    true,
  );

  server.registerTool(
    'evaluar_control_presupuestario_obra',
    {
      description:
        'Registra la foto del control de la obra a fin de mes (una por mes, BUDGET_SNAPSHOT_EXISTS si ya existe) y abre, escala, actualiza o resuelve la alerta de desviación según los umbrales.',
      inputSchema: { projectId: uuid, ejercicio, mes, clave },
      outputSchema: salidaConProblema(evaluacionControlObraDtoSchema),
      annotations: { readOnlyHint: false },
    },
    async ({ projectId, ejercicio, mes, clave }) =>
      ejecutarConSalida(async () =>
        evaluacionControlObraDtoSchema.parse(
          await pedir(`${base}/obras/${projectId}/evaluar`, {
            method: 'POST',
            body: JSON.stringify({ ejercicio, mes }),
            headers: { 'Idempotency-Key': clave ?? randomUUID() },
          }),
        ),
      ),
  );

  server.registerTool(
    'listar_fotos_control_obra',
    {
      description:
        'Fotos mensuales del control presupuestario de la obra (inmutables), de la más reciente a la más antigua.',
      inputSchema: { projectId: uuid },
      outputSchema: salidaConProblema(z.object({ items: fotos })),
      annotations: { readOnlyHint: true },
    },
    async ({ projectId }) =>
      ejecutarConSalida(async () =>
        fotos.parse(await pedir(`${base}/obras/${projectId}/fotos`)),
      ),
  );

  server.registerTool(
    'listar_alertas_desviacion',
    {
      description:
        'Alertas de desviación presupuestaria de la obra (aviso o crítico; abierta, reconocida o resuelta) con el consumo observado y el umbral.',
      inputSchema: { projectId: uuid },
      outputSchema: salidaConProblema(z.object({ items: alertas })),
      annotations: { readOnlyHint: true },
    },
    async ({ projectId }) =>
      ejecutarConSalida(async () =>
        alertas.parse(await pedir(`${base}/obras/${projectId}/alertas`)),
      ),
  );

  server.registerTool(
    'reconocer_alerta_desviacion',
    {
      description:
        'Reconoce una alerta abierta con una nota (sigue viva hasta que el consumo vuelva bajo el aviso). Usa la versión vigente.',
      inputSchema: {
        alertaId: uuid,
        version,
        nota: reconocerAlertaSchema.shape.nota,
        clave,
      },
      outputSchema: salidaConProblema(alertaDesviacionDtoSchema),
      annotations: { readOnlyHint: false },
    },
    async ({ alertaId, version, nota, clave }) =>
      ejecutarConSalida(async () =>
        alertaDesviacionDtoSchema.parse(
          await pedirVersionado(
            `${base}/alertas/${alertaId}/reconocer`,
            {
              method: 'POST',
              body: JSON.stringify({ nota }),
              headers: { 'Idempotency-Key': clave ?? randomUUID() },
            },
            async () => version,
            'la alerta',
          ),
        ),
      ),
  );
}
