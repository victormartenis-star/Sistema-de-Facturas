import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import {
  ACCIONES_CONTROL_PRL_CAE,
  ESTADOS_ALERTA_PRL_CAE,
  alertaPrlCaeRevisarSchema,
  configPrlCaeUpdateSchema,
  type ActividadLaboralCertDto,
  type AlertaPrlCaeDto,
  type ConfiguracionPrlCaeDto,
  type ImputacionLaboralObraDto,
} from '@erp/shared';
import { ErrorApi, pedir, pedirVersionado, query } from '../api';
import { ejecutar } from '../comun';

const uuid = z.string().uuid();
const fechaIso = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'AAAA-MM-DD');

/**
 * Fase 27 — imputación laboral de obra, enlace de partes con certificaciones
 * de subcontrata y control PRL/CAE configurable con alertas trazables.
 * Errores con `errorCode` (CERT_SUBCONTRATA_PRL_CAE_NO_CONFORME,
 * PRL_CAE_ALERTA_YA_REVISADA, VERSION_CONFLICT…) en `structuredContent`.
 */
export function registrarLaboralSubcontratas(server: McpServer) {
  server.registerTool(
    'imputacion_laboral_obra',
    {
      title: 'Imputación laboral de una obra (horas y coste)',
      description:
        'Partes de personal de la obra en un período: aprobado vs pendiente, propio vs ' +
        'subcontrata, coste imputable a la obra (solo aprobado y de obra), coste cubierto por ' +
        'certificaciones de subcontrata (informativo, nunca se suma) y desglose por partida y ' +
        'por subcontrata (horas aprobadas, pendientes y ya certificadas).',
      inputSchema: {
        projectId: uuid,
        desde: fechaIso.optional(),
        hasta: fechaIso.optional(),
      },
      annotations: { readOnlyHint: true },
    },
    async ({ projectId, desde, hasta }) =>
      ejecutar(() =>
        pedir<ImputacionLaboralObraDto>(
          `/laboral/obras/${projectId}/imputacion${query({ desde, hasta })}`,
        ),
      ),
  );

  server.registerTool(
    'actividad_laboral_certificacion',
    {
      title: 'Actividad laboral de una certificación de subcontrata',
      description:
        'Horas del personal de la subcontrata en el período certificado: vinculadas (si la ' +
        'certificación está aprobada) o candidatas (borrador), partes pendientes, coste ' +
        'informativo, precio hora implícito, estado PRL/CAE en las fechas de control y avisos ' +
        '(CERT_SIN_ACTIVIDAD_LABORAL, CERT_PARTES_PENDIENTES, CERT_COSTE_PARTES_SUPERA_IMPORTE).',
      inputSchema: { certificacionId: uuid },
      annotations: { readOnlyHint: true },
    },
    async ({ certificacionId }) =>
      ejecutar(() =>
        pedir<ActividadLaboralCertDto>(
          `/subcontratas/certificaciones/${certificacionId}/actividad-laboral`,
        ),
      ),
  );

  server.registerTool(
    'configuracion_prl_cae',
    {
      title: 'Configuración del control PRL/CAE',
      description:
        'Modo por acción (partes, asignaciones, certificaciones): obra = bloquea solo si la ' +
        'obra tiene el control activo; aviso = nunca bloquea y deja alerta; bloqueo = bloquea ' +
        'siempre. También si se exigen TC1/TC2 y los días de preaviso. version 0 = por defecto.',
      inputSchema: {},
      annotations: { readOnlyHint: true },
    },
    async () =>
      ejecutar(() => pedir<ConfiguracionPrlCaeDto>('/laboral/configuracion')),
  );

  server.registerTool(
    'configurar_prl_cae',
    {
      title: 'Cambiar la configuración del control PRL/CAE',
      description:
        'Admin o gerente. Lee la versión actual y envía If-Match solo si ya existe ' +
        '(versión entera positiva). Auditado antes/después.',
      inputSchema: configPrlCaeUpdateSchema.innerType().shape,
      annotations: { readOnlyHint: false, idempotentHint: true },
    },
    async (args) =>
      ejecutar(async () => {
        const body = JSON.stringify(configPrlCaeUpdateSchema.parse(args));
        const actual = await pedir<ConfiguracionPrlCaeDto>(
          '/laboral/configuracion',
        );
        const v = actual.version;
        if (Number.isInteger(v) && v > 0) {
          return pedirVersionado<ConfiguracionPrlCaeDto>(
            '/laboral/configuracion',
            { method: 'PATCH', body },
            async () => v,
            'configuración PRL/CAE',
          );
        }
        return pedir<ConfiguracionPrlCaeDto>('/laboral/configuracion', {
          method: 'PATCH',
          body,
        });
      }),
  );

  server.registerTool(
    'alertas_prl_cae',
    {
      title: 'Alertas PRL/CAE',
      description:
        'Intentos bloqueados y operaciones permitidas con aviso por documentación PRL/CAE no ' +
        'conforme, con sus incidencias. Filtra por obra, estado (abierta/revisada), acción y ' +
        'fechas. Solo obras accesibles para el usuario.',
      inputSchema: {
        projectId: uuid.optional(),
        estado: z.enum(ESTADOS_ALERTA_PRL_CAE).optional(),
        accion: z.enum(ACCIONES_CONTROL_PRL_CAE).optional(),
        desde: fechaIso.optional(),
        hasta: fechaIso.optional(),
        limite: z.number().int().min(1).max(500).optional(),
      },
      annotations: { readOnlyHint: true },
    },
    async (args) =>
      ejecutar(() =>
        pedir<AlertaPrlCaeDto[]>(`/laboral/alertas${query(args)}`),
      ),
  );

  server.registerTool(
    'revisar_alerta_prl_cae',
    {
      title: 'Marcar una alerta PRL/CAE como revisada',
      description:
        'Admin o gerente. Nota obligatoria. Lee la versión de la alerta, envía If-Match e ' +
        'Idempotency-Key. PRL_CAE_ALERTA_YA_REVISADA si ya estaba revisada.',
      inputSchema: {
        alertaId: uuid,
        ...alertaPrlCaeRevisarSchema.shape,
      },
      annotations: { readOnlyHint: false, idempotentHint: true },
    },
    async ({ alertaId, ...body }) =>
      ejecutar(() =>
        pedirVersionado<AlertaPrlCaeDto>(
          `/laboral/alertas/${alertaId}/revisar`,
          {
            method: 'POST',
            body: JSON.stringify(alertaPrlCaeRevisarSchema.parse(body)),
            headers: { 'Idempotency-Key': randomUUID() },
          },
          async () => {
            const lista = await pedir<AlertaPrlCaeDto[]>(
              `/laboral/alertas${query({ limite: 500 })}`,
            );
            const v = lista.find((a) => a.id === alertaId)?.version;
            if (typeof v !== 'number' || !Number.isInteger(v) || v < 1) {
              const detail = 'Alerta PRL/CAE no encontrada';
              throw new ErrorApi(
                404,
                {
                  status: 404,
                  errorCode: 'PRL_CAE_ALERTA_NO_ENCONTRADA',
                  detail,
                },
                detail,
              );
            }
            return v;
          },
          'alerta PRL/CAE',
        ),
      ),
  );
}
