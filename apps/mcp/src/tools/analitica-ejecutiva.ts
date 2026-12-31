import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import {
  ESTADOS_ESCENARIO_WHAT_IF,
  escenarioWhatIfCreateSchema,
  escenarioWhatIfUpdateSchema,
  parametrosWhatIfSchema,
  type CuadroEjecutivoDto,
  type EscenarioWhatIfDto,
  type EvmObraDto,
  type VerificacionWhatIfDto,
} from '@erp/shared';
import { ErrorApi, pedir, pedirVersionado, query } from '../api';
import { ejecutar } from '../comun';

const uuid = z.string().uuid();
const idem = () => ({ 'Idempotency-Key': randomUUID() });
const ESCENARIO_NO_ENCONTRADO = 'WHAT_IF_ESCENARIO_NO_ENCONTRADO';

/** Versión entera positiva del escenario antes de mandarla en `If-Match`. */
const versionEscenario = (id: string) => async () => {
  const v = (
    await pedir<{ version?: number }>(`/analitica-ejecutiva/escenarios/${id}`)
  ).version;
  if (typeof v !== 'number' || !Number.isInteger(v) || v < 1) {
    const detail = 'Escenario sin versión válida';
    throw new ErrorApi(
      404,
      { status: 404, errorCode: ESCENARIO_NO_ENCONTRADO, detail },
      detail,
    );
  }
  return v;
};

/**
 * Fase 29 — analítica ejecutiva: EVM por obra y periodo, cuadro ejecutivo
 * multiempresa (solo obras del perímetro del usuario) y escenarios what-if
 * que nunca tocan datos reales. Las mutaciones envían `Idempotency-Key` e
 * `If-Match`; los errores llegan con `errorCode` (EVM_PERIODO_INVALIDO,
 * WHAT_IF_ESCENARIO_DUPLICADO, WHAT_IF_OBRA_NO_ACCESIBLE,
 * WHAT_IF_SIN_CALCULAR, VERSION_CONFLICT…) en `structuredContent`.
 */
export function registrarAnaliticaEjecutiva(server: McpServer) {
  server.registerTool(
    'evm_obra',
    {
      title: 'EVM de una obra por periodo',
      description:
        'Earned Value de la obra hasta un periodo AAAA-MM (por defecto el mes en curso): PV, EV, ' +
        'AC (solo partes aprobados), CV, SV, CPI, SPI (4 decimales), EAC (manual, por CPI o ' +
        'lineal), ETC, VAC y semáforo, más la serie mensual. Con AC = 0 o sin plan los índices ' +
        'son null y `motivos` lo explica (AC_CERO, PV_CERO, SIN_PLAN…).',
      inputSchema: {
        projectId: uuid,
        periodo: z
          .string()
          .regex(/^\d{4}-(0[1-9]|1[0-2])$/)
          .optional(),
      },
      annotations: { readOnlyHint: true },
    },
    async ({ projectId, periodo }) =>
      ejecutar(() =>
        pedir<EvmObraDto>(`/projects/${projectId}/evm${query({ periodo })}`),
      ),
  );

  server.registerTool(
    'cuadro_ejecutivo',
    {
      title: 'Cuadro ejecutivo de la cartera (multiempresa)',
      description:
        'Por sociedad: márgenes real y proyectado, desviación frente a presupuesto, EVM, ' +
        'semáforo y alertas accionables por obra (CPI_BAJO, SPI_BAJO, MARGEN_PROYECTADO_NEGATIVO, ' +
        'PRESUPUESTO_EXCEDIDO, CONCENTRACION_PROVEEDOR…), concentraciones por proveedor y familia ' +
        'de coste, y total del grupo si comparten moneda. sociedades=todas incluye las ' +
        'sociedades con permiso de consolidación. Nunca muestra obras fuera del perímetro.',
      inputSchema: {
        hasta: z
          .string()
          .regex(/^\d{4}-\d{2}-\d{2}$/)
          .optional(),
        sociedades: z.enum(['propia', 'todas']).optional(),
        q: z.string().max(80).optional(),
        soloAlertas: z.boolean().optional(),
      },
      annotations: { readOnlyHint: true },
    },
    async ({ soloAlertas, ...resto }) =>
      ejecutar(() =>
        pedir<CuadroEjecutivoDto>(
          `/analitica-ejecutiva/cuadro${query({
            ...resto,
            soloAlertas:
              soloAlertas === undefined ? undefined : String(soloAlertas),
          })}`,
        ),
      ),
  );

  server.registerTool(
    'escenarios_what_if',
    {
      title: 'Escenarios what-if',
      description:
        'Lista los escenarios de simulación (borrador o calculado) con parámetros, foto de ' +
        'partida, resultado y huella SHA-256.',
      inputSchema: {
        estado: z.enum(ESTADOS_ESCENARIO_WHAT_IF).optional(),
        limite: z.number().int().min(1).max(200).optional(),
      },
      annotations: { readOnlyHint: true },
    },
    async (args) =>
      ejecutar(() =>
        pedir<EscenarioWhatIfDto[]>(
          `/analitica-ejecutiva/escenarios${query(args)}`,
        ),
      ),
  );

  server.registerTool(
    'crear_escenario_what_if',
    {
      title: 'Crear un escenario what-if',
      description:
        'Escenario sobre una obra o una cartera: variaciones en % o importe de materiales, mano ' +
        'de obra, maquinaria e indirectos; ritmo de certificación, días de cobro y pago, ' +
        'variación de plazo y coste financiero anual. No toca datos reales. Idempotency-Key.',
      inputSchema: escenarioWhatIfCreateSchema.shape,
      annotations: { readOnlyHint: false, idempotentHint: true },
    },
    async (body) =>
      ejecutar(() =>
        pedir<EscenarioWhatIfDto>('/analitica-ejecutiva/escenarios', {
          method: 'POST',
          body: JSON.stringify(escenarioWhatIfCreateSchema.parse(body)),
          headers: idem(),
        }),
      ),
  );

  server.registerTool(
    'actualizar_escenario_what_if',
    {
      title: 'Actualizar un escenario what-if',
      description:
        'Cambia nombre, descripción, obras o parámetros (If-Match con la versión actual). ' +
        'Cambiar obras o parámetros lo devuelve a borrador.',
      inputSchema: {
        escenarioId: uuid,
        nombre: z.string().min(1).max(120).optional(),
        descripcion: z.string().max(500).nullable().optional(),
        projectIds: z.array(uuid).min(1).max(50).optional(),
        parametros: parametrosWhatIfSchema.optional(),
      },
      annotations: { readOnlyHint: false, idempotentHint: true },
    },
    async ({ escenarioId, ...body }) =>
      ejecutar(() =>
        pedirVersionado<EscenarioWhatIfDto>(
          `/analitica-ejecutiva/escenarios/${escenarioId}`,
          {
            method: 'PATCH',
            body: JSON.stringify(escenarioWhatIfUpdateSchema.parse(body)),
            headers: idem(),
          },
          versionEscenario(escenarioId),
          'escenario what-if',
        ),
      ),
  );

  server.registerTool(
    'calcular_escenario_what_if',
    {
      title: 'Calcular un escenario what-if',
      description:
        'Toma la foto actual de las obras (solo lectura), simula y guarda la instantánea ' +
        'reproducible: EAC y margen base/simulado por obra, flujos mensuales de caja con coste ' +
        'financiero y huella. If-Match e Idempotency-Key.',
      inputSchema: { escenarioId: uuid },
      annotations: { readOnlyHint: false, idempotentHint: true },
    },
    async ({ escenarioId }) =>
      ejecutar(() =>
        pedirVersionado<EscenarioWhatIfDto>(
          `/analitica-ejecutiva/escenarios/${escenarioId}/calcular`,
          { method: 'POST', body: '{}', headers: idem() },
          versionEscenario(escenarioId),
          'escenario what-if',
        ),
      ),
  );

  server.registerTool(
    'verificar_escenario_what_if',
    {
      title: 'Verificar la reproducibilidad de un escenario',
      description:
        'Recalcula desde la instantánea guardada y compara huella y resultado. ' +
        'WHAT_IF_SIN_CALCULAR si aún no se ha calculado.',
      inputSchema: { escenarioId: uuid },
      annotations: { readOnlyHint: true },
    },
    async ({ escenarioId }) =>
      ejecutar(() =>
        pedir<VerificacionWhatIfDto>(
          `/analitica-ejecutiva/escenarios/${escenarioId}/verificar`,
        ),
      ),
  );

  server.registerTool(
    'eliminar_escenario_what_if',
    {
      title: 'Eliminar un escenario what-if',
      description:
        'Borra el escenario (If-Match con la versión actual); queda en la auditoría.',
      inputSchema: { escenarioId: uuid },
      annotations: { readOnlyHint: false, destructiveHint: true },
    },
    async ({ escenarioId }) =>
      ejecutar(async () => {
        await pedirVersionado<void>(
          `/analitica-ejecutiva/escenarios/${escenarioId}`,
          { method: 'DELETE', headers: idem() },
          versionEscenario(escenarioId),
          'escenario what-if',
        );
        return { eliminado: true, id: escenarioId };
      }),
  );
}
