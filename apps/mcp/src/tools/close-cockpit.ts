import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import {
  CODIGOS_TAREA_CIERRE,
  ESTADOS_FIRMA_CIERRE,
  firmaTareaCierreSchema,
  type CockpitCierreDto,
  type ResumenCierreEjercicioDto,
} from '@erp/shared';
import { pedir } from '../api';
import { ejecutar } from '../comun';

const idem = () => ({ 'Idempotency-Key': randomUUID() });

/** If-Match solo con versión entera positiva (una tarea nunca firmada es 0). */
const siVersion = (v: unknown): Record<string, string> =>
  typeof v === 'number' && Number.isInteger(v) && v > 0
    ? { 'If-Match': `"${v}"` }
    : {};

const ejercicio = z.number().int().min(2000).max(2100);
const mes = z.number().int().min(1).max(12);

/**
 * Financial Close Cockpit: checklist de cierre mensual con controles de
 * integridad, firmas con evidencia, verificación de la cadena de auditoría y
 * cierre del periodo solo sin bloqueos. (El cierre del ejercicio está en
 * `cierre.ts`.)
 */
export function registrarCloseCockpit(server: McpServer) {
  server.registerTool(
    'cockpit_cierre',
    {
      title: 'Close Cockpit del mes',
      description:
        'Checklist de cierre de un mes: estado global (listo, bloqueado, cerrado), ' +
        'progreso, bloqueos y avisos, y por tarea el control automático (interfaz ' +
        'contable, asientos cuadrados, amortización, auxiliares ↔ mayor, extractos, ' +
        'remesas, stock negativo, repartos CO, cadena de auditoría), la firma y su ' +
        'versión. Sin mes, el resumen de los 12 meses del ejercicio.',
      inputSchema: { ejercicio, mes: mes.optional() },
      annotations: { readOnlyHint: true },
    },
    async ({ ejercicio: e, mes: m }) =>
      ejecutar((): Promise<CockpitCierreDto | ResumenCierreEjercicioDto> =>
        m
          ? pedir<CockpitCierreDto>(`/cierre/${e}/${m}`)
          : pedir<ResumenCierreEjercicioDto>(`/cierre/${e}`),
      ),
  );

  server.registerTool(
    'firmar_tarea_cierre',
    {
      title: 'Firmar una tarea de cierre',
      description:
        'Firma (completada o no_aplica) con evidencia, o retira la firma (pendiente). ' +
        'En controles automáticos que fallan es una excepción justificada; los de ' +
        'integridad no la admiten (CLOSE_TASK_NOT_SIGNABLE). El visto bueno de dirección ' +
        'es de admin o gerente (CLOSE_TASK_FORBIDDEN). Lee la versión y envía If-Match.',
      inputSchema: {
        ejercicio,
        mes,
        codigo: z.enum(CODIGOS_TAREA_CIERRE as [string, ...string[]]),
        estado: z.enum(ESTADOS_FIRMA_CIERRE),
        evidencia: z.string().max(1000).optional(),
        referencia: z.string().max(240).optional(),
      },
      annotations: { readOnlyHint: false, idempotentHint: true },
    },
    async ({ ejercicio: e, mes: m, codigo, ...firma }) =>
      ejecutar(async () => {
        const body = firmaTareaCierreSchema.parse(firma);
        const actual = await pedir<CockpitCierreDto>(`/cierre/${e}/${m}`);
        const version = actual.tareas.find((t) => t.codigo === codigo)?.version;
        return pedir<CockpitCierreDto>(`/cierre/${e}/${m}/tareas/${codigo}`, {
          method: 'PUT',
          body: JSON.stringify(body),
          headers: siVersion(version),
        });
      }),
  );

  server.registerTool(
    'verificar_cierre',
    {
      title: 'Verificar integridad para el cierre',
      description:
        'Solo admin. Recorre la cadena de auditoría (resultado en la tarea ' +
        'cadena_auditoria) y registra la conciliación auxiliares ↔ mayor como evidencia.',
      inputSchema: { ejercicio, mes },
      annotations: { readOnlyHint: false, idempotentHint: true },
    },
    async ({ ejercicio: e, mes: m }) =>
      ejecutar(() =>
        pedir<CockpitCierreDto>(`/cierre/${e}/${m}/verificar`, {
          method: 'POST',
          body: '{}',
          headers: idem(),
        }),
      ),
  );

  server.registerTool(
    'cerrar_periodo_cockpit',
    {
      title: 'Cerrar el periodo desde el cockpit',
      description:
        'Admin o gerente. Cierra el mes solo si no quedan tareas obligatorias ' +
        'pendientes: si las hay, CLOSE_BLOCKED con la lista `bloqueos`. ' +
        'CLOSE_PERIOD_CLOSED si ya estaba cerrado.',
      inputSchema: { ejercicio, mes },
      annotations: { readOnlyHint: false, idempotentHint: false },
    },
    async ({ ejercicio: e, mes: m }) =>
      ejecutar(() =>
        pedir<CockpitCierreDto>(`/cierre/${e}/${m}/cerrar`, {
          method: 'POST',
          body: '{}',
          headers: idem(),
        }),
      ),
  );
}
