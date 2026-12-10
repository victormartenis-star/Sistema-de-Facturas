import { randomUUID } from 'node:crypto';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import {
  monedaRevaloracionSchema,
  propuestaRevaloracionDtoSchema,
  revaloracionAnularSchema,
  revaloracionDtoSchema,
  tipoCierreDtoSchema,
  tipoCierreUpsertSchema,
} from '@erp/shared';
import { z } from 'zod';
import { pedir, pedirVersionado } from '../api';
import { ejecutarConSalida, salidaConProblema } from '../comun';

/**
 * Opción 3 · Tramo 1 (Fase 38): revaloración de los saldos bancarios en
 * divisa al cierre de mes. Tipos de cierre por moneda (divisa por 1 EUR),
 * propuesta en vivo, y revaloración en borrador → aprobada (asiento
 * 5720 ↔ 7680/6680 a fin de mes con contra-asiento el día 1) o anulada.
 * Hereda el RBAC de la API: el rol `obra` recibe 403 y quien prepara no
 * puede aprobar (SOD_CONFLICT).
 */
export function registrarRevaloracionDivisas(server: McpServer) {
  const clave = z.string().trim().min(1).max(255).optional();
  const uuid = z.string().uuid();
  const version = z.number().int();
  const ejercicio = z.number().int().min(2000).max(2100);
  const mes = z.number().int().min(1).max(12);
  const base = '/revaloracion-divisas';
  const periodo = (e: number, m: number) => `${base}/periodos/${e}/${m}`;
  const tipos = z.array(tipoCierreDtoSchema);
  const lista = z.array(revaloracionDtoSchema);

  server.registerTool(
    'listar_tipos_cierre_divisa',
    {
      description:
        'Tipos de cambio de cierre del mes por moneda (divisa por 1 EUR, hasta 6 decimales, como texto), con fuente, quién lo fijó y versión.',
      inputSchema: { ejercicio, mes },
      outputSchema: salidaConProblema(z.object({ items: tipos })),
      annotations: { readOnlyHint: true },
    },
    async ({ ejercicio, mes }) =>
      ejecutarConSalida(async () =>
        tipos.parse(await pedir(`${periodo(ejercicio, mes)}/tipos`)),
      ),
  );

  server.registerTool(
    'fijar_tipo_cierre_divisa',
    {
      description:
        'Fija o corrige el tipo de cierre de una moneda en el mes (divisa por 1 EUR, p. ej. "1.083450"). Alta: sin versión. Corrección: pasa la versión vigente del tipo. Bloqueado (FX_RATE_LOCKED) si ya hay una revaloración aprobada del mes.',
      inputSchema: {
        ejercicio,
        mes,
        moneda: monedaRevaloracionSchema.shape.moneda,
        tipo: tipoCierreUpsertSchema.shape.tipo,
        fuente: tipoCierreUpsertSchema.shape.fuente,
        version: version.positive().optional(),
        clave,
      },
      outputSchema: salidaConProblema(tipoCierreDtoSchema),
      annotations: { readOnlyHint: false },
    },
    async ({ ejercicio, mes, moneda, tipo, fuente, version, clave }) =>
      ejecutarConSalida(async () => {
        const ruta = `${periodo(ejercicio, mes)}/tipos/${moneda}`;
        const init: RequestInit = {
          method: 'PUT',
          body: JSON.stringify(
            fuente === undefined ? { tipo } : { tipo, fuente },
          ),
          headers: { 'Idempotency-Key': clave ?? randomUUID() },
        };
        return tipoCierreDtoSchema.parse(
          version === undefined
            ? await pedir(ruta, init)
            : await pedirVersionado(
                ruta,
                init,
                async () => version,
                'el tipo de cierre',
              ),
        );
      }),
  );

  server.registerTool(
    'propuesta_revaloracion_divisas',
    {
      description:
        'Propuesta en vivo de la revaloración del mes: saldo en divisa y contravalor histórico por cuenta bancaria, contravalor al tipo de cierre, diferencia (7680 positiva / 6680 negativa), ganancias, pérdidas y neto en céntimos (texto), y monedas sin tipo de cierre.',
      inputSchema: { ejercicio, mes },
      outputSchema: salidaConProblema(propuestaRevaloracionDtoSchema),
      annotations: { readOnlyHint: true },
    },
    async ({ ejercicio, mes }) =>
      ejecutarConSalida(async () =>
        propuestaRevaloracionDtoSchema.parse(
          await pedir(`${periodo(ejercicio, mes)}/propuesta`),
        ),
      ),
  );

  server.registerTool(
    'listar_revaloraciones_divisas',
    {
      description:
        'Revaloraciones del mes (borrador, aprobada o anulada) con líneas, asiento y contra-asiento, quién preparó y aprobó, y versión.',
      inputSchema: { ejercicio, mes },
      outputSchema: salidaConProblema(z.object({ items: lista })),
      annotations: { readOnlyHint: true },
    },
    async ({ ejercicio, mes }) =>
      ejecutarConSalida(async () =>
        lista.parse(await pedir(`${periodo(ejercicio, mes)}/revaloraciones`)),
      ),
  );

  server.registerTool(
    'consultar_revaloracion_divisas',
    {
      description: 'Detalle de una revaloración por id (con su versión).',
      inputSchema: { revaloracionId: uuid },
      outputSchema: salidaConProblema(revaloracionDtoSchema),
      annotations: { readOnlyHint: true },
    },
    async ({ revaloracionId }) =>
      ejecutarConSalida(async () =>
        revaloracionDtoSchema.parse(
          await pedir(`${base}/revaloraciones/${revaloracionId}`),
        ),
      ),
  );

  server.registerTool(
    'preparar_revaloracion_divisas',
    {
      description:
        'Prepara en borrador la revaloración del mes con los tipos de cierre fijados (una viva por mes; FX_RATE_MISSING si falta algún tipo). Quien la prepara no podrá aprobarla.',
      inputSchema: { ejercicio, mes, clave },
      outputSchema: salidaConProblema(revaloracionDtoSchema),
      annotations: { readOnlyHint: false },
    },
    async ({ ejercicio, mes, clave }) =>
      ejecutarConSalida(async () =>
        revaloracionDtoSchema.parse(
          await pedir(`${periodo(ejercicio, mes)}/revaloraciones`, {
            method: 'POST',
            body: JSON.stringify({}),
            headers: { 'Idempotency-Key': clave ?? randomUUID() },
          }),
        ),
      ),
  );

  const accion = (nombre: 'recalcular' | 'aprobar', description: string) =>
    server.registerTool(
      `${nombre}_revaloracion_divisas`,
      {
        description,
        inputSchema: { revaloracionId: uuid, version, clave },
        outputSchema: salidaConProblema(revaloracionDtoSchema),
        annotations: { readOnlyHint: false },
      },
      async ({ revaloracionId, version, clave }) =>
        ejecutarConSalida(async () =>
          revaloracionDtoSchema.parse(
            await pedirVersionado(
              `${base}/revaloraciones/${revaloracionId}/${nombre}`,
              {
                method: 'POST',
                headers: { 'Idempotency-Key': clave ?? randomUUID() },
              },
              async () => version,
              'la revaloración',
            ),
          ),
        ),
    );
  accion(
    'recalcular',
    'Recalcula un borrador con saldos y tipos vigentes (quien recalcula pasa a ser quien prepara). Usa la versión vigente.',
  );
  accion(
    'aprobar',
    'Aprueba y contabiliza: asiento 5720 ↔ 7680/6680 a fin de mes y contra-asiento el día 1 del mes siguiente; bloquea los tipos del mes. Solo admin o gerente, distinto de quien preparó (SOD_CONFLICT). FX_REVALUATION_STALE si cambiaron saldos o tipos. Usa la versión vigente.',
  );

  server.registerTool(
    'anular_revaloracion_divisas',
    {
      description:
        'Anula un borrador de revaloración con motivo (mínimo 5 caracteres). Una aprobada no se anula (FX_REVALUATION_NOT_DRAFT): ya se revierte con el contra-asiento del día 1. Usa la versión vigente.',
      inputSchema: {
        revaloracionId: uuid,
        version,
        motivo: revaloracionAnularSchema.shape.motivo,
        clave,
      },
      outputSchema: salidaConProblema(revaloracionDtoSchema),
      annotations: { readOnlyHint: false },
    },
    async ({ revaloracionId, version, motivo, clave }) =>
      ejecutarConSalida(async () =>
        revaloracionDtoSchema.parse(
          await pedirVersionado(
            `${base}/revaloraciones/${revaloracionId}/anular`,
            {
              method: 'POST',
              body: JSON.stringify({ motivo }),
              headers: { 'Idempotency-Key': clave ?? randomUUID() },
            },
            async () => version,
            'la revaloración',
          ),
        ),
      ),
  );
}
