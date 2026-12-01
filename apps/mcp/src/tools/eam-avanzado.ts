import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import {
  aplicarTarifaSchema,
  consumoRepuestosSchema,
  ingestaTelemetriaSchema,
  tarifaSugeridaQuerySchema,
  type EquipoEamDto,
  type IngestaTelemetriaDto,
  type OrdenTrabajoDto,
  type RegistroTelemetriaDto,
  type TarifaSugeridaDto,
} from '@erp/shared';
import { pedir, pedirVersionado, query } from '../api';
import { ejecutar } from '../comun';

const id = z.string().uuid();
const idem = () => ({ 'Idempotency-Key': randomUUID() });
const versionEquipo = (eid: string) => async () =>
  (await pedir<EquipoEamDto>(`/eam/equipos/${eid}`)).version;

/**
 * EAM avanzado (Fase 16): repuestos de almacén en órdenes de trabajo,
 * ingesta de telemetría de contadores con plausibilidad y tarifa interna
 * sugerida desde el TCO. Siempre por la API (stock, contabilidad, versión y
 * auditoría los aplica el ERP).
 */
export function registrarEamAvanzado(server: McpServer) {
  server.registerTool(
    'consumir_repuestos_orden',
    {
      title: 'Consumir repuestos del almacén en una orden de trabajo',
      description:
        'Saca los artículos del almacén (FEFO o lotes indicados, sin superar lo disponible) valorados al PMP y los contabiliza a reparaciones (6220) sin obra: no se cargan a ninguna obra. Solo en órdenes abiertas, planificadas o en curso; al cerrar entran en el coste de repuestos. Lee la versión de la orden y envía If-Match. Errores: INSUFFICIENT_STOCK, EAM_WO_NOT_CONSUMABLE, FISCAL_PERIOD_CLOSED, WAREHOUSE_PROJECT_MISMATCH.',
      inputSchema: {
        id: id.describe('Id de la orden de trabajo'),
        ...consumoRepuestosSchema.shape,
      },
      annotations: { readOnlyHint: false, idempotentHint: false },
    },
    async ({ id: oid, ...body }) =>
      ejecutar(() =>
        pedirVersionado<OrdenTrabajoDto>(
          `/eam/ordenes/${oid}/repuestos`,
          {
            method: 'POST',
            body: JSON.stringify(consumoRepuestosSchema.parse(body)),
            headers: idem(),
          },
          async () =>
            (await pedir<OrdenTrabajoDto>(`/eam/ordenes/${oid}`)).version,
          'orden de trabajo',
        ),
      ),
  );

  server.registerTool(
    'ingestar_telemetria_contador',
    {
      title: 'Ingerir lecturas de contador desde telemetría',
      description:
        'Lote de lecturas (horas o km) de un dispositivo. Cada una se valida con la plausibilidad 24 h × (días + 1) (en km, 24 × 120 km/h × (días + 1)): las aceptadas actualizan el contador; las implausibles, regresivas, futuras o anteriores a la última se rechazan con su código y las repetidas se marcan duplicadas, todas trazadas. Lee la versión del equipo y envía If-Match.',
      inputSchema: {
        id: id.describe('Id del equipo'),
        ...ingestaTelemetriaSchema.shape,
      },
      annotations: { readOnlyHint: false, idempotentHint: true },
    },
    async ({ id: eid, ...body }) =>
      ejecutar(() =>
        pedirVersionado<IngestaTelemetriaDto>(
          `/eam/equipos/${eid}/telemetria`,
          {
            method: 'POST',
            body: JSON.stringify(ingestaTelemetriaSchema.parse(body)),
            headers: idem(),
          },
          versionEquipo(eid),
          'equipo',
        ),
      ),
  );

  server.registerTool(
    'registro_telemetria_contador',
    {
      title: 'Registro de ingesta de telemetría de un equipo',
      description:
        'Cada lectura recibida con su resultado (aceptada, rechazada o duplicada), código y motivo del rechazo, fuente y referencia.',
      inputSchema: { id: id.describe('Id del equipo') },
      annotations: { readOnlyHint: true },
    },
    async ({ id: eid }) =>
      ejecutar(async () => ({
        registros: await pedir<RegistroTelemetriaDto[]>(
          `/eam/equipos/${eid}/telemetria`,
        ),
      })),
  );

  server.registerTool(
    'tarifa_sugerida_equipo',
    {
      title: 'Tarifa interna sugerida desde el TCO',
      description:
        'TCO real del periodo (amortización contabilizada + mantenimiento, repuestos incluidos) entre las horas de los partes, más el margen; frente a la tarifa vigente y a la media de los partes. Solo lectura: no cambia ninguna tarifa.',
      inputSchema: {
        id: id.describe('Id del equipo'),
        ...tarifaSugeridaQuerySchema.shape,
      },
      annotations: { readOnlyHint: true },
    },
    async ({ id: eid, ...q }) =>
      ejecutar(() =>
        pedir<TarifaSugeridaDto>(
          `/eam/equipos/${eid}/tarifa-sugerida${query(q)}`,
        ),
      ),
  );

  server.registerTool(
    'aplicar_tarifa_interna',
    {
      title: 'Fijar la tarifa interna vigente de un equipo',
      description:
        'Acción explícita (la sugerida nunca se aplica sola): €/h, fecha desde (no futura) y motivo, con If-Match. Solo admin y gerente. Errores: EAM_RATE_INVALID, VERSION_CONFLICT.',
      inputSchema: {
        id: id.describe('Id del equipo'),
        ...aplicarTarifaSchema.shape,
      },
      annotations: { readOnlyHint: false, destructiveHint: false },
    },
    async ({ id: eid, ...body }) =>
      ejecutar(() =>
        pedirVersionado<EquipoEamDto>(
          `/eam/equipos/${eid}/tarifa`,
          {
            method: 'POST',
            body: JSON.stringify(aplicarTarifaSchema.parse(body)),
            headers: idem(),
          },
          versionEquipo(eid),
          'equipo',
        ),
      ),
  );
}
