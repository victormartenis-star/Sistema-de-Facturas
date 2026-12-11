import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import {
  CODIGOS_TAREA_CIERRE,
  ESTADOS_FIRMA_CIERRE,
  MODOS_CIERRE_TECNICO,
  cierreTecnicoSchema,
  firmaTareaCierreSchema,
  politicaCierreSchema,
  type CockpitCierreDto,
  type PeriodoContableDto,
  type PoliticaCierreDto,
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
        'Checklist de cierre de un mes (20 tareas): estado global (listo, bloqueado, cerrado), ' +
        'progreso, bloqueos y avisos, y por tarea el control automático (interfaz ' +
        'contable, asientos cuadrados, amortización, auxiliares ↔ mayor, extractos, ' +
        'remesas, stock negativo, repartos CO, periodificación, revaloración de divisas ' +
        'y devengo de intereses de pólizas aprobados, periodificación complementaria aprobada, ' +
        'CO-PA del mes cerrado tras ella, cadena de auditoría), la firma y su ' +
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
        'Admin o gerente. Cierre atómico: evalúa el checklist y, en la misma ' +
        'transacción que cierra, vuelve a comprobar los controles volátiles bajo el ' +
        'bloqueo del periodo. CLOSE_BLOCKED (con `bloqueos`) si hay pendientes; ' +
        'CLOSE_BLOCKED_CONCURRENT (con `nuevosBloqueos` y `detalle`) si un cambio ' +
        'concurrente rompe un control; CLOSE_PERIOD_CLOSED si ya estaba cerrado.',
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

  server.registerTool(
    'politica_cierre',
    {
      title: 'Política del cierre técnico',
      description:
        'Modo de la empresa: compatible (el cierre técnico directo se permite y se ' +
        'audita) o estricto (solo cierra el cockpit; el directo es excepción de admin ' +
        'con motivo). Versión 0 = nunca cambiada.',
      inputSchema: {},
      annotations: { readOnlyHint: true },
    },
    async () => ejecutar(() => pedir<PoliticaCierreDto>('/cierre/politica')),
  );

  server.registerTool(
    'cambiar_politica_cierre',
    {
      title: 'Cambiar la política del cierre técnico',
      description:
        'Solo admin. Lee la versión y envía If-Match solo si ya existe (> 0).',
      inputSchema: { modo: z.enum(MODOS_CIERRE_TECNICO) },
      annotations: { readOnlyHint: false, idempotentHint: true },
    },
    async ({ modo }) =>
      ejecutar(async () => {
        const actual = await pedir<PoliticaCierreDto>('/cierre/politica');
        return pedir<PoliticaCierreDto>('/cierre/politica', {
          method: 'PUT',
          body: JSON.stringify(politicaCierreSchema.parse({ modo })),
          headers: siVersion(actual.version),
        });
      }),
  );

  server.registerTool(
    'cerrar_periodo_tecnico',
    {
      title: 'Cierre técnico directo de un mes',
      description:
        'Admin o gerente. Sin checklist; queda auditado con su vía. En modo estricto ' +
        'responde CLOSE_TECHNICAL_FORBIDDEN salvo admin con forzar=true y motivo ' +
        '(≥ 10 caracteres): CLOSE_BYPASS_FORBIDDEN / CLOSE_BYPASS_REASON_REQUIRED. ' +
        'Usa preferentemente cerrar_periodo_cockpit.',
      inputSchema: {
        ejercicio,
        mes,
        forzar: z.boolean().optional(),
        motivo: z.string().max(240).optional(),
      },
      annotations: { readOnlyHint: false, idempotentHint: true },
    },
    async ({ ejercicio: e, mes: m, ...cuerpo }) =>
      ejecutar(() =>
        pedir<PeriodoContableDto>(`/contabilidad/periodos/${e}/${m}/cerrar`, {
          method: 'POST',
          body: JSON.stringify(cierreTecnicoSchema.parse(cuerpo)),
        }),
      ),
  );
}
