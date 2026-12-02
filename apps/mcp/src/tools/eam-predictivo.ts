import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import {
  alertaCerrarSchema,
  costeOperativoAnularSchema,
  costeOperativoCreateSchema,
  costesOperativosQuerySchema,
  devolucionRepuestosSchema,
  evaluarPreventivoSchema,
  liberarReservaSchema,
  reservaRepuestosSchema,
  telemetriaIngestSchema,
  type CosteOperativoDto,
  type EvaluacionPreventivoDto,
  type IngestaIotDto,
  type IotAlertaDto,
  type OrdenTrabajoDto,
} from '@erp/shared';
import { ErrorApi, pedir, pedirVersionado, query } from '../api';
import { ejecutar } from '../comun';

const id = z.string().uuid();
const idem = () => ({ 'Idempotency-Key': randomUUID() });
const versionOrden = (oid: string) => async () =>
  (await pedir<OrdenTrabajoDto>(`/eam/ordenes/${oid}`)).version;
const versionAlerta = (aid: string) => async () => {
  const alertas = await pedir<IotAlertaDto[]>('/fleet-iot/alertas');
  const a = alertas.find((x) => x.id === aid);
  if (!a) {
    const detail = `Alerta ${aid} no encontrada`;
    throw new ErrorApi(
      404,
      { status: 404, errorCode: 'ALERT_NOT_FOUND', detail },
      detail,
    );
  }
  return a.version;
};

/** POST versionado a una orden de trabajo (If-Match + Idempotency-Key). */
const accionOrden = (oid: string, ruta: string, body: unknown) =>
  pedirVersionado<OrdenTrabajoDto>(
    `/eam/ordenes/${oid}/${ruta}`,
    { method: 'POST', body: JSON.stringify(body), headers: idem() },
    versionOrden(oid),
    'orden de trabajo',
  );

/**
 * EAM predictivo (Fase 26): telemetría IoT conectada a los contadores del
 * equipo, alertas con If-Match, evaluación del preventivo automático,
 * reservas y devoluciones de repuestos y costes operativos del TCO. Siempre
 * por la API (plausibilidad, stock, asientos, versión y auditoría los aplica
 * el ERP).
 */
export function registrarEamPredictivo(server: McpServer) {
  server.registerTool(
    'ingestar_telemetria_iot',
    {
      title: 'Enviar una lectura IoT de un equipo',
      description:
        'Lectura del dispositivo (horas, km, ciclos, combustible, temperatura, GPS). Los contadores pasan la plausibilidad 24 h × (días + 1) (km y ciclos proporcionales): los aceptados actualizan el maestro EAM y pueden generar la orden preventiva automática; los implausibles crean una alerta anomalia_telemetria. Con «referencia» (id del mensaje) un reenvío devuelve la misma lectura con duplicada=true. Errores: IOT_READING_FUTURE, EAM_EQUIPMENT_NOT_FOUND, PROJECT_ACCESS_DENIED.',
      inputSchema: telemetriaIngestSchema.shape,
      annotations: { readOnlyHint: false, idempotentHint: true },
    },
    async (args) =>
      ejecutar(() =>
        pedir<IngestaIotDto>('/fleet-iot/telemetria', {
          method: 'POST',
          body: JSON.stringify(telemetriaIngestSchema.parse(args)),
          headers: idem(),
        }),
      ),
  );

  server.registerTool(
    'listar_alertas_iot',
    {
      title: 'Alertas IoT de la flota',
      description:
        'Alertas (umbral de temperatura, combustible bajo, anomalía de telemetría…) de los equipos visibles para el usuario, filtrables por estado y equipo.',
      inputSchema: {
        estado: z.enum(['abierta', 'reconocida', 'cerrada']).optional(),
        equipoId: id.optional(),
      },
      annotations: { readOnlyHint: true },
    },
    async (f) =>
      ejecutar(async () => ({
        alertas: await pedir<IotAlertaDto[]>(`/fleet-iot/alertas${query(f)}`),
      })),
  );

  server.registerTool(
    'gestionar_alerta_iot',
    {
      title: 'Reconocer o cerrar una alerta IoT',
      description:
        'Reconoce (abierta → reconocida) o cierra con notas una alerta. Lee la versión y envía If-Match; queda auditado con valores antes/después. Errores: ALERT_NOT_FOUND, VERSION_CONFLICT.',
      inputSchema: {
        id: id.describe('Id de la alerta'),
        accion: z.enum(['reconocer', 'cerrar']),
        ...alertaCerrarSchema.shape,
      },
      annotations: { readOnlyHint: false, idempotentHint: false },
    },
    async ({ id: aid, accion, ...body }) =>
      ejecutar(() =>
        pedirVersionado<IotAlertaDto>(
          `/fleet-iot/alertas/${aid}/${accion}`,
          {
            method: 'PATCH',
            body: JSON.stringify(
              accion === 'cerrar' ? alertaCerrarSchema.parse(body) : {},
            ),
          },
          versionAlerta(aid),
          'alerta',
        ),
      ),
  );

  server.registerTool(
    'evaluar_preventivo',
    {
      title: 'Evaluar el preventivo y generar órdenes',
      description:
        'Recorre los planes activos (solo los automáticos por defecto) y genera la orden preventiva de los vencidos o en aviso por contador o calendario, sin duplicar nunca una orden viva del mismo plan (también en concurrencia). Con simular=true solo informa. Devuelve cada plan con su motivo (GENERAR, ORDEN_VIVA, AL_DIA…). Solo admin, gerente y administración. Errores: EAM_WO_DATES_INVALID.',
      inputSchema: evaluarPreventivoSchema.shape,
      annotations: { readOnlyHint: false, idempotentHint: true },
    },
    async (args) =>
      ejecutar(() =>
        pedir<EvaluacionPreventivoDto>('/eam/preventivo/evaluar', {
          method: 'POST',
          body: JSON.stringify(evaluarPreventivoSchema.parse(args)),
          headers: idem(),
        }),
      ),
  );

  server.registerTool(
    'reservar_repuestos_orden',
    {
      title: 'Reservar repuestos del almacén para una orden',
      description:
        'Aparta stock libre para la orden (no mueve existencias ni contabiliza). El consumo posterior suelta la reserva; cerrar o cancelar la orden libera lo pendiente. Lee la versión de la orden y envía If-Match. Errores: INSUFFICIENT_STOCK, EAM_WO_NOT_CONSUMABLE, WAREHOUSE_PROJECT_MISMATCH.',
      inputSchema: {
        id: id.describe('Id de la orden de trabajo'),
        ...reservaRepuestosSchema.shape,
      },
      annotations: { readOnlyHint: false, idempotentHint: false },
    },
    async ({ id: oid, ...body }) =>
      ejecutar(() =>
        accionOrden(oid, 'reservas', reservaRepuestosSchema.parse(body)),
      ),
  );

  server.registerTool(
    'liberar_reserva_repuestos',
    {
      title: 'Liberar una reserva de repuestos',
      description:
        'Devuelve a stock libre la cantidad indicada (o todo lo pendiente) de una reserva de la orden. If-Match con la versión de la orden.',
      inputSchema: {
        id: id.describe('Id de la orden de trabajo'),
        ...liberarReservaSchema.shape,
      },
      annotations: { readOnlyHint: false, idempotentHint: false },
    },
    async ({ id: oid, ...body }) =>
      ejecutar(() =>
        accionOrden(oid, 'reservas/liberar', liberarReservaSchema.parse(body)),
      ),
  );

  server.registerTool(
    'devolver_repuestos_orden',
    {
      title: 'Devolver al almacén repuestos consumidos en una orden',
      description:
        'Reingresa lo no usado al coste al que se consumió (lotes incluidos) y revierte 6220 contra existencias; nunca más de lo consumido neto. Solo en órdenes vivas y con periodo abierto. If-Match con la versión de la orden. Errores: EAM_PARTS_RETURN_EXCEEDS, EAM_WO_NOT_CONSUMABLE, FISCAL_PERIOD_CLOSED.',
      inputSchema: {
        id: id.describe('Id de la orden de trabajo'),
        ...devolucionRepuestosSchema.shape,
      },
      annotations: { readOnlyHint: false, idempotentHint: false },
    },
    async ({ id: oid, ...body }) =>
      ejecutar(() =>
        accionOrden(
          oid,
          'repuestos/devolucion',
          devolucionRepuestosSchema.parse(body),
        ),
      ),
  );

  server.registerTool(
    'costes_operativos_equipo',
    {
      title: 'Costes operativos de un equipo',
      description:
        'Combustible, seguro y otros costes analíticos del equipo (entran en el TCO y la tarifa sugerida; no generan asientos ni coste de obra).',
      inputSchema: {
        id: id.describe('Id del equipo'),
        ...costesOperativosQuerySchema.shape,
      },
      annotations: { readOnlyHint: true },
    },
    async ({ id: eid, ...q }) =>
      ejecutar(async () => ({
        costes: await pedir<CosteOperativoDto[]>(
          `/eam/equipos/${eid}/costes-operativos${query(q)}`,
        ),
      })),
  );

  server.registerTool(
    'registrar_coste_operativo',
    {
      title: 'Registrar un coste operativo del equipo',
      description:
        'Combustible (con litros), seguro (con cobertura desde/hasta, se prorratea por días) u otro. Una factura de compra se enlaza una sola vez por equipo y concepto. Errores: EAM_COST_INVOICE_INVALID, EAM_COST_INVOICE_LINKED, EAM_COST_INVALID.',
      inputSchema: {
        id: id.describe('Id del equipo'),
        ...costeOperativoCreateSchema.innerType().shape,
      },
      annotations: { readOnlyHint: false, idempotentHint: false },
    },
    async ({ id: eid, ...body }) =>
      ejecutar(() =>
        pedir<CosteOperativoDto>(`/eam/equipos/${eid}/costes-operativos`, {
          method: 'POST',
          body: JSON.stringify(costeOperativoCreateSchema.parse(body)),
          headers: idem(),
        }),
      ),
  );

  server.registerTool(
    'anular_coste_operativo',
    {
      title: 'Anular un coste operativo',
      description:
        'Deja de contar en el TCO (no se borra). Pide la versión actual (If-Match). Errores: EAM_COST_NOT_FOUND, EAM_COST_CANCELLED, VERSION_CONFLICT.',
      inputSchema: {
        id: id.describe('Id del coste operativo'),
        version: z.number().int().positive(),
        ...costeOperativoAnularSchema.shape,
      },
      annotations: { readOnlyHint: false, destructiveHint: true },
    },
    async ({ id: cid, version, ...body }) =>
      ejecutar(() =>
        pedir<CosteOperativoDto>(`/eam/costes-operativos/${cid}/anular`, {
          method: 'POST',
          body: JSON.stringify(costeOperativoAnularSchema.parse(body)),
          headers: { ...idem(), 'If-Match': `"${version}"` },
        }),
      ),
  );
}
