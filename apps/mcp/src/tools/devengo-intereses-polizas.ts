import { randomUUID } from 'node:crypto';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import {
  devengoInteresesAnularSchema,
  devengoInteresesDtoSchema,
  previsionInteresesDtoSchema,
  propuestaDevengoInteresesDtoSchema,
} from '@erp/shared';
import { z } from 'zod';
import { pedir, pedirVersionado } from '../api';
import { ejecutarConSalida, salidaConProblema } from '../comun';

/**
 * Opción 3 · Fase 38.1: devengo a fin de mes de los intereses de pólizas de
 * crédito aún no liquidados por el banco (borrador → aprobado con asiento
 * 6623 ↔ 5270 a fin de mes y contra-asiento el día 1, o anulado) y previsión
 * de intereses futuros por póliza y mes. Hereda el RBAC de la API: el rol
 * `obra` recibe 403 y quien prepara o recalcula no puede aprobar
 * (SOD_CONFLICT).
 */
export function registrarDevengoInteresesPolizas(server: McpServer) {
  const clave = z.string().trim().min(1).max(255).optional();
  const uuid = z.string().uuid();
  const version = z.number().int();
  const ejercicio = z.number().int().min(2000).max(2100);
  const mes = z.number().int().min(1).max(12);
  const fecha = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
  const baseDias = z.union([z.literal(360), z.literal(365)]).optional();
  const base = '/devengo-intereses-polizas';
  const periodo = (e: number, m: number) => `${base}/periodos/${e}/${m}`;
  const lista = z.array(devengoInteresesDtoSchema);

  server.registerTool(
    'prevision_intereses_polizas',
    {
      description:
        'Previsión de intereses futuros de las pólizas activas por mes natural, con el dispuesto actual y su tipo pactado, cortada en el vencimiento. Importes en céntimos (texto). `desde` por defecto hoy; base 360 por defecto.',
      inputSchema: { desde: fecha.optional(), hasta: fecha, base: baseDias },
      outputSchema: salidaConProblema(previsionInteresesDtoSchema),
      annotations: { readOnlyHint: true },
    },
    async ({ desde, hasta, base: dias }) =>
      ejecutarConSalida(async () => {
        const q = new URLSearchParams({ hasta });
        if (desde) q.set('desde', desde);
        if (dias) q.set('base', String(dias));
        return previsionInteresesDtoSchema.parse(
          await pedir(`${base}/prevision?${q}`),
        );
      }),
  );

  server.registerTool(
    'propuesta_devengo_intereses_polizas',
    {
      description:
        'Propuesta en vivo del devengo de intereses del mes: por póliza, periodo desde la última liquidación hasta el corte, días, números, tipo, importe (6623 a 5270) en céntimos (texto) y liquidacionPrevista (fin del periodo pactado según la periodicidad de la póliza); pólizas sin tipo pactado y sin intereses.',
      inputSchema: { ejercicio, mes, base: baseDias },
      outputSchema: salidaConProblema(propuestaDevengoInteresesDtoSchema),
      annotations: { readOnlyHint: true },
    },
    async ({ ejercicio, mes, base: dias }) =>
      ejecutarConSalida(async () =>
        propuestaDevengoInteresesDtoSchema.parse(
          await pedir(
            `${periodo(ejercicio, mes)}/propuesta${dias ? `?base=${dias}` : ''}`,
          ),
        ),
      ),
  );

  server.registerTool(
    'listar_devengos_intereses_polizas',
    {
      description:
        'Devengos de intereses del mes (borrador, aprobado o anulado) con líneas, asiento y contra-asiento, quién preparó y aprobó, y versión.',
      inputSchema: { ejercicio, mes },
      outputSchema: salidaConProblema(z.object({ items: lista })),
      annotations: { readOnlyHint: true },
    },
    async ({ ejercicio, mes }) =>
      ejecutarConSalida(async () =>
        lista.parse(await pedir(`${periodo(ejercicio, mes)}/devengos`)),
      ),
  );

  server.registerTool(
    'consultar_devengo_intereses_polizas',
    {
      description:
        'Detalle de un devengo de intereses por id (con su versión).',
      inputSchema: { devengoId: uuid },
      outputSchema: salidaConProblema(devengoInteresesDtoSchema),
      annotations: { readOnlyHint: true },
    },
    async ({ devengoId }) =>
      ejecutarConSalida(async () =>
        devengoInteresesDtoSchema.parse(
          await pedir(`${base}/devengos/${devengoId}`),
        ),
      ),
  );

  server.registerTool(
    'preparar_devengo_intereses_polizas',
    {
      description:
        'Prepara en borrador el devengo de intereses del mes (uno vivo por mes; CREDIT_ACCRUAL_EMPTY si no hay intereses que devengar). Quien lo prepara no podrá aprobarlo.',
      inputSchema: { ejercicio, mes, base: baseDias, clave },
      outputSchema: salidaConProblema(devengoInteresesDtoSchema),
      annotations: { readOnlyHint: false },
    },
    async ({ ejercicio, mes, base: dias, clave }) =>
      ejecutarConSalida(async () =>
        devengoInteresesDtoSchema.parse(
          await pedir(`${periodo(ejercicio, mes)}/devengos`, {
            method: 'POST',
            body: JSON.stringify(dias ? { base: dias } : {}),
            headers: { 'Idempotency-Key': clave ?? randomUUID() },
          }),
        ),
      ),
  );

  const accion = (nombre: 'recalcular' | 'aprobar', description: string) =>
    server.registerTool(
      `${nombre}_devengo_intereses_polizas`,
      {
        description,
        inputSchema: { devengoId: uuid, version, clave },
        outputSchema: salidaConProblema(devengoInteresesDtoSchema),
        annotations: { readOnlyHint: false },
      },
      async ({ devengoId, version, clave }) =>
        ejecutarConSalida(async () =>
          devengoInteresesDtoSchema.parse(
            await pedirVersionado(
              `${base}/devengos/${devengoId}/${nombre}`,
              {
                method: 'POST',
                headers: { 'Idempotency-Key': clave ?? randomUUID() },
              },
              async () => version,
              'el devengo de intereses',
            ),
          ),
        ),
    );
  accion(
    'recalcular',
    'Recalcula un borrador con movimientos, liquidaciones y tipos vigentes (quien recalcula pasa a ser quien prepara). Usa la versión vigente.',
  );
  accion(
    'aprobar',
    'Aprueba y contabiliza: asiento 6623 ↔ 5270 a fin de mes y contra-asiento el día 1 del mes siguiente. Solo admin o gerente, distinto de quien preparó o recalculó (SOD_CONFLICT). CREDIT_ACCRUAL_STALE si cambiaron movimientos, liquidaciones o tipos. Usa la versión vigente.',
  );

  server.registerTool(
    'anular_devengo_intereses_polizas',
    {
      description:
        'Anula un borrador de devengo con motivo (mínimo 5 caracteres). Uno aprobado no se anula (CREDIT_ACCRUAL_NOT_DRAFT): ya se revierte con el contra-asiento del día 1. Usa la versión vigente.',
      inputSchema: {
        devengoId: uuid,
        version,
        motivo: devengoInteresesAnularSchema.shape.motivo,
        clave,
      },
      outputSchema: salidaConProblema(devengoInteresesDtoSchema),
      annotations: { readOnlyHint: false },
    },
    async ({ devengoId, version, motivo, clave }) =>
      ejecutarConSalida(async () =>
        devengoInteresesDtoSchema.parse(
          await pedirVersionado(
            `${base}/devengos/${devengoId}/anular`,
            {
              method: 'POST',
              body: JSON.stringify({ motivo }),
              headers: { 'Idempotency-Key': clave ?? randomUUID() },
            },
            async () => version,
            'el devengo de intereses',
          ),
        ),
      ),
  );
}
