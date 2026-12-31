import { randomUUID } from 'node:crypto';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import {
  centimosPlanSchema,
  comparacionPlanesDtoSchema,
  controlPreventivoPlanDtoSchema,
  controlPreventivoPlanSchema,
  ESTADOS_PLAN_COSTE,
  NIVELES_CONTROL_PLAN,
  planCosteCreateSchema,
  planCosteDtoSchema,
  planCosteLineaInputSchema,
  planCosteLineasSchema,
  reglaControlPlanCreateSchema,
  reglaControlPlanDtoSchema,
  reglaControlPlanUpdateSchema,
  seguimientoPlanCosteDtoSchema,
  TIPOS_PLAN_COSTE,
  TIPOS_REGLA_CONTROL_PLAN,
} from '@erp/shared';
import { z } from 'zod';
import { ErrorApi, pedir, pedirVersionado, query } from '../api';
import { ejecutarConSalida, salidaConProblema } from '../comun';

/**
 * Opción 4 · Fase 41 — Plan de costes por centro y clase: versiones
 * (inicial, revisada, forecast) con aprobación, seguimiento centro × mes con
 * semáforo, comparativa de versiones, reglas de control (presupuesto, ratio
 * de compras, cuenta cajón) y la consulta previa «¿cuánto queda?». Importes
 * en céntimos como texto; las mutaciones llevan Idempotency-Key y las de una
 * entidad versionada, If-Match con su versión (entero positivo).
 */
/**
 * Validación previa con los contratos de `@erp/shared` (que traen su propia
 * copia de zod): el rechazo se devuelve como 400 VALIDATION_ERROR sin llamar
 * a la API.
 */
function validar<T>(
  esquema: {
    safeParse(
      d: unknown,
    ):
      | { success: true; data: T }
      | { success: false; error: { issues: { message: string }[] } };
  },
  datos: unknown,
): T {
  const r = esquema.safeParse(datos);
  if (r.success) return r.data;
  const detail = r.error.issues.map((i) => i.message).join('; ');
  throw new ErrorApi(
    400,
    { errorCode: 'VALIDATION_ERROR', detail },
    `Datos no válidos: ${detail}`,
  );
}

export function registrarPlanCostes(server: McpServer) {
  const clave = z.string().trim().min(1).max(255).optional();
  const uuid = z.string().uuid();
  const version = z.number().int();
  const base = '/planes-coste';
  const planes = z.array(planCosteDtoSchema);
  const reglas = z.array(reglaControlPlanDtoSchema);
  const conClave = (k?: string) => ({ 'Idempotency-Key': k ?? randomUUID() });

  server.registerTool(
    'listar_planes_coste',
    {
      description:
        'Planes de costes de la empresa (inicial, revisada, forecast; borrador, aprobado o sustituido) con su total en céntimos y versión. Un usuario de obra ve solo el total de sus centros.',
      inputSchema: {
        ejercicio: z.number().int().min(2000).max(2100).optional(),
        estado: z.enum(ESTADOS_PLAN_COSTE).optional(),
      },
      outputSchema: salidaConProblema(z.object({ items: planes })),
      annotations: { readOnlyHint: true },
    },
    async ({ ejercicio, estado }) =>
      ejecutarConSalida(async () =>
        planes.parse(await pedir(`${base}${query({ ejercicio, estado })}`)),
      ),
  );

  server.registerTool(
    'consultar_plan_coste',
    {
      description:
        'Detalle de un plan de costes con sus líneas centro × clase y el reparto de los 12 meses en céntimos.',
      inputSchema: { planId: uuid },
      outputSchema: salidaConProblema(planCosteDtoSchema),
      annotations: { readOnlyHint: true },
    },
    async ({ planId }) =>
      ejecutarConSalida(async () =>
        planCosteDtoSchema.parse(await pedir(`${base}/${planId}`)),
      ),
  );

  server.registerTool(
    'crear_plan_coste',
    {
      description:
        'Crea un plan de costes en borrador. Una versión revisada o forecast parte de un plan base del mismo ejercicio (copia sus líneas). Solo dirección.',
      inputSchema: {
        ejercicio: z.number().int().min(2000).max(2100),
        tipo: z.enum(TIPOS_PLAN_COSTE).optional(),
        nombre: z.string().trim().min(1).max(160),
        basePlanId: uuid.optional(),
        notas: z.string().trim().max(500).optional(),
        clave,
      },
      outputSchema: salidaConProblema(planCosteDtoSchema),
      annotations: { readOnlyHint: false },
    },
    async ({ clave, ...datos }) =>
      ejecutarConSalida(async () => {
        const cuerpo = validar(planCosteCreateSchema, datos);
        return planCosteDtoSchema.parse(
          await pedir(base, {
            method: 'POST',
            body: JSON.stringify(cuerpo),
            headers: conClave(clave),
          }),
        );
      }),
  );

  server.registerTool(
    'fijar_lineas_plan_coste',
    {
      description:
        'Sustituye las líneas de un plan en borrador (centro, clase 6…, método lineal | estacional con 12 pesos | manual con 12 meses en céntimos). El reparto mensual se hace en céntimos exactos. Usa la versión vigente del plan (If-Match).',
      inputSchema: {
        planId: uuid,
        version,
        lineas: z.array(planCosteLineaInputSchema).max(2000),
        clave,
      },
      outputSchema: salidaConProblema(planCosteDtoSchema),
      annotations: { readOnlyHint: false },
    },
    async ({ planId, version, lineas, clave }) =>
      ejecutarConSalida(async () => {
        const cuerpo = validar(planCosteLineasSchema, { lineas });
        return planCosteDtoSchema.parse(
          await pedirVersionado(
            `${base}/${planId}/lineas`,
            {
              method: 'PUT',
              body: JSON.stringify(cuerpo),
              headers: conClave(clave),
            },
            async () => version,
            'plan de costes',
          ),
        );
      }),
  );

  server.registerTool(
    'aprobar_plan_coste',
    {
      description:
        'Aprueba un plan en borrador (COST_PLAN_EMPTY si no tiene líneas); el aprobado anterior del mismo ámbito pasa a sustituido. Solo dirección. Usa la versión vigente.',
      inputSchema: { planId: uuid, version, clave },
      outputSchema: salidaConProblema(planCosteDtoSchema),
      annotations: { readOnlyHint: false },
    },
    async ({ planId, version, clave }) =>
      ejecutarConSalida(async () =>
        planCosteDtoSchema.parse(
          await pedirVersionado(
            `${base}/${planId}/aprobar`,
            { method: 'POST', body: '{}', headers: conClave(clave) },
            async () => version,
            'plan de costes',
          ),
        ),
      ),
  );

  server.registerTool(
    'seguimiento_plan_coste',
    {
      description:
        'Seguimiento de un plan aprobado hasta fin del mes indicado: por centro y clase, plan, real del mayor, comprometido de pedidos abiertos, disponible anual, desviación, consumo en pb y semáforo (verde, ámbar desde el umbral de aviso, rojo por encima del plan), más el ratio de compras sobre ventas por obra.',
      inputSchema: {
        planId: uuid,
        mes: z.number().int().min(1).max(12),
        umbralAvisoPct: z.number().int().min(1).max(100).optional(),
      },
      outputSchema: salidaConProblema(seguimientoPlanCosteDtoSchema),
      annotations: { readOnlyHint: true },
    },
    async ({ planId, mes, umbralAvisoPct }) =>
      ejecutarConSalida(async () =>
        seguimientoPlanCosteDtoSchema.parse(
          await pedir(
            `${base}/${planId}/seguimiento${query({ mes, umbralAvisoPct })}`,
          ),
        ),
      ),
  );

  server.registerTool(
    'comparar_planes_coste',
    {
      description:
        'Compara dos versiones de plan por centro y clase (importe A, importe B y diferencia en céntimos).',
      inputSchema: { planId: uuid, conPlanId: uuid },
      outputSchema: salidaConProblema(comparacionPlanesDtoSchema),
      annotations: { readOnlyHint: true },
    },
    async ({ planId, conPlanId }) =>
      ejecutarConSalida(async () =>
        comparacionPlanesDtoSchema.parse(
          await pedir(`${base}/${planId}/comparar${query({ con: conPlanId })}`),
        ),
      ),
  );

  server.registerTool(
    'disponible_plan_coste',
    {
      description:
        '«¿Cuánto queda?» de un centro (p. ej. estructura) o de la obra en el plan vigente a una fecha, y qué pasaría con un gasto: resultado (ok, informar, avisar, autorizado, bloquear), disponible antes y después, exceso, cuenta cajón y ratio de compras. Solo consulta: no registra nada. Sin importe, consulta el disponible.',
      inputSchema: {
        fecha: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
        importeCentimos: centimosPlanSchema.optional(),
        centroId: uuid.optional(),
        obraId: uuid.optional(),
        cuenta: z
          .string()
          .regex(/^6[0-9]{0,11}$/)
          .optional(),
      },
      outputSchema: salidaConProblema(controlPreventivoPlanDtoSchema),
      annotations: { readOnlyHint: true },
    },
    async ({ importeCentimos, ...resto }) =>
      ejecutarConSalida(async () => {
        const cuerpo = validar(controlPreventivoPlanSchema, {
          ...resto,
          importeCentimos: importeCentimos ?? '0',
        });
        return controlPreventivoPlanDtoSchema.parse(
          await pedir(`${base}/control-preventivo`, {
            method: 'POST',
            body: JSON.stringify(cuerpo),
          }),
        );
      }),
  );

  server.registerTool(
    'listar_reglas_control_plan',
    {
      description:
        'Reglas de control del plan: presupuesto por centro (tolerancia %), ratio de compras por obra (objetivo %) y cuenta cajón (prefijo y umbral en céntimos), con nivel informar | avisar | bloquear y versión.',
      inputSchema: {},
      outputSchema: salidaConProblema(z.object({ items: reglas })),
      annotations: { readOnlyHint: true },
    },
    async () =>
      ejecutarConSalida(async () =>
        reglas.parse(await pedir(`${base}/reglas`)),
      ),
  );

  server.registerTool(
    'crear_regla_control_plan',
    {
      description:
        'Crea una regla de control (una activa por ámbito, COST_CONTROL_RULE_DUPLICATE). presupuesto: centroId opcional y umbralPct; ratio_compras: obraId opcional y umbralPct (solo informar/avisar); cuenta_cajon: clase y umbralCentimos. Solo dirección.',
      inputSchema: {
        tipo: z.enum(TIPOS_REGLA_CONTROL_PLAN),
        nivel: z.enum(NIVELES_CONTROL_PLAN),
        centroId: uuid.optional(),
        obraId: uuid.optional(),
        clase: z.string().optional(),
        umbralPct: z.string().optional(),
        umbralCentimos: centimosPlanSchema.optional(),
        notas: z.string().trim().max(240).optional(),
        clave,
      },
      outputSchema: salidaConProblema(reglaControlPlanDtoSchema),
      annotations: { readOnlyHint: false },
    },
    async ({ clave, ...datos }) =>
      ejecutarConSalida(async () => {
        const cuerpo = validar(reglaControlPlanCreateSchema, datos);
        return reglaControlPlanDtoSchema.parse(
          await pedir(`${base}/reglas`, {
            method: 'POST',
            body: JSON.stringify(cuerpo),
            headers: conClave(clave),
          }),
        );
      }),
  );

  server.registerTool(
    'modificar_regla_control_plan',
    {
      description:
        'Cambia nivel, umbral, notas o la activa/desactiva una regla de control. Solo dirección. Usa la versión vigente (If-Match).',
      inputSchema: {
        reglaId: uuid,
        version,
        nivel: z.enum(NIVELES_CONTROL_PLAN).optional(),
        umbralPct: z.string().optional(),
        umbralCentimos: centimosPlanSchema.optional(),
        activa: z.boolean().optional(),
        notas: z.string().trim().max(240).optional(),
        clave,
      },
      outputSchema: salidaConProblema(reglaControlPlanDtoSchema),
      annotations: { readOnlyHint: false },
    },
    async ({ reglaId, version, clave, ...cambios }) =>
      ejecutarConSalida(async () => {
        const cuerpo = validar(reglaControlPlanUpdateSchema, cambios);
        return reglaControlPlanDtoSchema.parse(
          await pedirVersionado(
            `${base}/reglas/${reglaId}`,
            {
              method: 'PATCH',
              body: JSON.stringify(cuerpo),
              headers: conClave(clave),
            },
            async () => version,
            'regla de control',
          ),
        );
      }),
  );
}
