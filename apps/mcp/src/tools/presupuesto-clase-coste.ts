import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import {
  presupuestoClaseCreateSchema,
  presupuestoClasesQuerySchema,
  presupuestoClaseUpdateSchema,
  type PresupuestoClaseDto,
  type PresupuestoClasesRealDto,
} from '@erp/shared';
import { ErrorApi, pedir, pedirVersionado, query } from '../api';
import { ejecutar } from '../comun';

const uuid = z.string().uuid();

/**
 * Presupuesto por centro y clase de coste (Fase 24): desglose del
 * presupuesto del centro por grupo de cuenta de gasto (prefijo 6…) y su
 * control frente al real del mayor analítico.
 */
export function registrarPresupuestoClaseCoste(server: McpServer) {
  server.registerTool(
    'presupuestos_clase_coste',
    {
      title: 'Presupuestos por centro y clase de coste de un ejercicio',
      description:
        'Importes cargados por centro y clase de coste (prefijo de cuenta 6…): mes 0 = anual ' +
        '(se reparte entre los meses sin importe propio) y 1–12 = del mes, con su versión.',
      inputSchema: {
        ejercicio: z.number().int().min(2000).max(2100),
        centroId: uuid.optional(),
      },
      annotations: { readOnlyHint: true },
    },
    async ({ ejercicio, centroId }) =>
      ejecutar(async () => ({
        presupuestos: await pedir<PresupuestoClaseDto[]>(
          `/control-analitico/presupuestos-clase${query({ ejercicio, centroId })}`,
        ),
      })),
  );

  server.registerTool(
    'registrar_presupuesto_clase',
    {
      title:
        'Registrar o corregir el presupuesto de un centro por clase de coste',
      description:
        'Admin o gerente. Si ya hay importe para ese centro, clase, ejercicio y mes lo corrige ' +
        'con If-Match (versión entera positiva); si no, lo crea con Idempotency-Key. Mes 0 = ' +
        'anual. Errores: COST_CENTER_NOT_FOUND, COST_CENTER_CLASS_BUDGET_DUPLICATE, ' +
        'VERSION_CONFLICT.',
      inputSchema: presupuestoClaseCreateSchema.shape,
      annotations: { readOnlyHint: false, idempotentHint: true },
    },
    async (body) =>
      ejecutar(async () => {
        const d = presupuestoClaseCreateSchema.parse(body);
        const existente = (
          await pedir<PresupuestoClaseDto[]>(
            `/control-analitico/presupuestos-clase${query({ ejercicio: d.ejercicio, centroId: d.centroId })}`,
          )
        ).find((p) => p.clase === d.clase && p.mes === d.mes);
        if (existente) {
          return pedirVersionado<PresupuestoClaseDto>(
            `/control-analitico/presupuestos-clase/${existente.id}`,
            {
              method: 'PATCH',
              body: JSON.stringify(
                presupuestoClaseUpdateSchema.parse({
                  importe: d.importe,
                  notas: d.notas,
                }),
              ),
            },
            async () => {
              const v = existente.version;
              if (!Number.isInteger(v) || v < 1) {
                throw new ErrorApi(
                  404,
                  {
                    status: 404,
                    errorCode: 'COST_CENTER_CLASS_BUDGET_NOT_FOUND',
                    detail: 'Presupuesto por clase no encontrado',
                  },
                  'Presupuesto por clase no encontrado',
                );
              }
              return v;
            },
            'presupuesto',
          );
        }
        return pedir<PresupuestoClaseDto>(
          '/control-analitico/presupuestos-clase',
          {
            method: 'POST',
            body: JSON.stringify(d),
            headers: { 'Idempotency-Key': randomUUID() },
          },
        );
      }),
  );

  server.registerTool(
    'presupuesto_clases_vs_real',
    {
      title: 'Real frente a presupuesto por centro y clase de coste',
      description:
        'De enero a mesHasta, por centro: presupuesto, real (primario + recibido por repartos), ' +
        'desviación y semáforo por clase de coste (cada cuenta en su prefijo más largo, sin ' +
        'contar dos veces), real sin clase y diferencia con el presupuesto general del centro.',
      inputSchema: {
        ejercicio: z.number().int().min(2000).max(2100),
        mesHasta: z.number().int().min(1).max(12).optional(),
        centroId: uuid.optional(),
        umbralAlertaPct: z.number().min(1).max(100).optional(),
      },
      annotations: { readOnlyHint: true },
    },
    async (q) =>
      ejecutar(() =>
        pedir<PresupuestoClasesRealDto>(
          `/control-analitico/presupuestos-clase/control${query(presupuestoClasesQuerySchema.parse(q))}`,
        ),
      ),
  );
}
