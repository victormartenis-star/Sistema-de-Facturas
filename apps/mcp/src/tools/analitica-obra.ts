import { randomUUID } from 'node:crypto';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import {
  cierreCopaDtoSchema,
  complementariaAnularSchema,
  complementariaCreateSchema,
  complementariaDtoSchema,
  copaDtoSchema,
  desgloseCapitulosDtoSchema,
  propuestaComplementariaDtoSchema,
} from '@erp/shared';
import { z } from 'zod';
import { pedir, pedirVersionado } from '../api';
import { ejecutarConSalida, salidaConProblema } from '../comun';

/**
 * Opción 2 · Tramo 3 — Periodificación complementaria (obra ejecutada no
 * certificada 4309/7050 y servicios de subcontrata sin factura 6070/4009,
 * con reversión el día 1), desglose por capítulo y CO-PA ejecutivo por obra.
 */
export function registrarAnaliticaObra(server: McpServer) {
  const clave = z.string().trim().min(1).max(255).optional();
  const uuid = z.string().uuid();
  const version = z.number().int();
  const ejercicio = z.number().int().min(2000).max(2100);
  const mes = z.number().int().min(1).max(12);
  const complementarias = z.array(complementariaDtoSchema);
  const cierres = cierreCopaDtoSchema.shape.cierres;
  const mesRuta = (e: number, m: number) => `/cierre-mensual/${e}/${m}`;
  const idem = (c?: string) => ({ 'Idempotency-Key': c ?? randomUUID() });

  server.registerTool(
    'propuesta_periodificacion_complementaria',
    {
      description:
        'Propuesta de periodificación complementaria del mes: obras con presupuesto activo (vigente y certificado a origen al corte, para declarar el ejecutado a origen) y certificaciones de subcontrata aprobadas sin factura (servicios devengados). Importes en céntimos como texto.',
      inputSchema: { ejercicio, mes },
      outputSchema: salidaConProblema(propuestaComplementariaDtoSchema),
      annotations: { readOnlyHint: true },
    },
    async ({ ejercicio, mes }) =>
      ejecutarConSalida(async () =>
        propuestaComplementariaDtoSchema.parse(
          await pedir(`${mesRuta(ejercicio, mes)}/complementaria/propuesta`),
        ),
      ),
  );

  server.registerTool(
    'listar_periodificaciones_complementarias',
    {
      description:
        'Periodificaciones complementarias del mes (borrador, aprobada o anulada) con sus líneas, asiento y reversión.',
      inputSchema: { ejercicio, mes },
      outputSchema: salidaConProblema(z.object({ items: complementarias })),
      annotations: { readOnlyHint: true },
    },
    async ({ ejercicio, mes }) =>
      ejecutarConSalida(async () =>
        complementarias.parse(
          await pedir(`${mesRuta(ejercicio, mes)}/complementarias`),
        ),
      ),
  );

  server.registerTool(
    'consultar_periodificacion_complementaria',
    {
      description: 'Detalle de una periodificación complementaria por id.',
      inputSchema: { periodificacionId: uuid },
      outputSchema: salidaConProblema(complementariaDtoSchema),
      annotations: { readOnlyHint: true },
    },
    async ({ periodificacionId }) =>
      ejecutarConSalida(async () =>
        complementariaDtoSchema.parse(
          await pedir(`/cierre-mensual/complementarias/${periodificacionId}`),
        ),
      ),
  );

  server.registerTool(
    'preparar_periodificacion_complementaria',
    {
      description:
        'Prepara en borrador la periodificación complementaria del mes: producción declarada por obra (ejecutado a origen en céntimos; se periodifica lo que exceda de lo certificado, sin superar el vigente) y, si se pide, los servicios de subcontrata devengados sin factura. Una viva por mes (COMPLEMENTARY_EXISTS). Quien la prepara no podrá aprobarla.',
      inputSchema: {
        ejercicio,
        mes,
        produccion: complementariaCreateSchema.shape.produccion,
        incluirServicios: z.boolean().optional(),
        clave,
      },
      outputSchema: salidaConProblema(complementariaDtoSchema),
      annotations: { readOnlyHint: false },
    },
    async ({ ejercicio, mes, produccion, incluirServicios, clave }) =>
      ejecutarConSalida(async () =>
        complementariaDtoSchema.parse(
          await pedir(`${mesRuta(ejercicio, mes)}/complementaria`, {
            method: 'POST',
            body: JSON.stringify({
              produccion,
              ...(incluirServicios === undefined ? {} : { incluirServicios }),
            }),
            headers: idem(clave),
          }),
        ),
      ),
  );

  const versionada = (
    accion: 'recalcular' | 'aprobar' | 'anular',
    description: string,
  ) =>
    server.registerTool(
      `${accion}_periodificacion_complementaria`,
      {
        description,
        inputSchema: {
          periodificacionId: uuid,
          version,
          ...(accion === 'anular'
            ? { motivo: complementariaAnularSchema.shape.motivo }
            : {}),
          clave,
        },
        outputSchema: salidaConProblema(complementariaDtoSchema),
        annotations: { readOnlyHint: false },
      },
      async (args: {
        periodificacionId: string;
        version: number;
        motivo?: string;
        clave?: string;
      }) =>
        ejecutarConSalida(async () =>
          complementariaDtoSchema.parse(
            await pedirVersionado(
              `/cierre-mensual/complementarias/${args.periodificacionId}/${accion}`,
              {
                method: 'POST',
                body: JSON.stringify(
                  args.motivo ? { motivo: args.motivo } : {},
                ),
                headers: idem(args.clave),
              },
              async () => args.version,
              'la periodificación complementaria',
            ),
          ),
        ),
    );
  versionada(
    'recalcular',
    'Recalcula un borrador con lo certificado y los servicios devengados actuales (conserva la producción declarada). Quien recalcula pasa a ser el preparador. Usa la versión vigente.',
  );
  versionada(
    'aprobar',
    'Aprueba y contabiliza a fin de mes (4309/7050 y 6070/4009 por obra) con contra-asiento el día 1 del mes siguiente. Solo admin o gerente distinto del preparador (SOD_CONFLICT); COMPLEMENTARY_STALE si cambiaron los datos. Usa la versión vigente.',
  );
  versionada(
    'anular',
    'Anula un borrador con motivo (una aprobada se corrige con asientos). Usa la versión vigente.',
  );

  server.registerTool(
    'desglose_capitulos_obra',
    {
      description:
        'Desglose del control presupuestario de una obra por capítulo: vigente, comprometido, coste real, periodificado, total, disponible y desviación en céntimos y pb, con fila «sin capítulo» (capitulo null: sin fase o subcontratas) y totales que cuadran con el control de la obra. Sin ejercicio/mes, en vivo.',
      inputSchema: {
        projectId: uuid,
        ejercicio: ejercicio.optional(),
        mes: mes.optional(),
      },
      outputSchema: salidaConProblema(desgloseCapitulosDtoSchema),
      annotations: { readOnlyHint: true },
    },
    async ({ projectId, ejercicio, mes }) =>
      ejecutarConSalida(async () => {
        const q =
          ejercicio !== undefined && mes !== undefined
            ? `?ejercicio=${ejercicio}&mes=${mes}`
            : '';
        return desgloseCapitulosDtoSchema.parse(
          await pedir(
            `/control-presupuestario/obras/${projectId}/capitulos${q}`,
          ),
        );
      }),
  );

  server.registerTool(
    'cuadro_copa_obras',
    {
      description:
        'Cuadro ejecutivo CO-PA a fin de mes por obra y consolidado: ingresos devengados (certificado + producción no certificada), costes devengados (real + periodificado), margen devengado (céntimos y pb), margen en caja (cobrado − pagado) y desviación frente al vigente.',
      inputSchema: { ejercicio, mes },
      outputSchema: salidaConProblema(copaDtoSchema),
      annotations: { readOnlyHint: true },
    },
    async ({ ejercicio, mes }) =>
      ejecutarConSalida(async () =>
        copaDtoSchema.parse(
          await pedir(
            `/control-presupuestario/copa?ejercicio=${ejercicio}&mes=${mes}`,
          ),
        ),
      ),
  );

  server.registerTool(
    'listar_cierres_copa',
    {
      description:
        'Cierres ejecutivos CO-PA (inmutables) del mes por obra visible para el usuario.',
      inputSchema: { ejercicio, mes },
      outputSchema: salidaConProblema(z.object({ items: cierres })),
      annotations: { readOnlyHint: true },
    },
    async ({ ejercicio, mes }) =>
      ejecutarConSalida(
        async () =>
          cierreCopaDtoSchema.parse(
            await pedir(
              `/control-presupuestario/copa/cierres?ejercicio=${ejercicio}&mes=${mes}`,
            ),
          ).cierres,
      ),
  );

  server.registerTool(
    'cerrar_copa_mes',
    {
      description:
        'Congela el CO-PA del mes de todas las obras de la empresa (una vez por mes: COPA_CLOSE_EXISTS). Admin, gerente o administración.',
      inputSchema: { ejercicio, mes, clave },
      outputSchema: salidaConProblema(cierreCopaDtoSchema),
      annotations: { readOnlyHint: false },
    },
    async ({ ejercicio, mes, clave }) =>
      ejecutarConSalida(async () =>
        cierreCopaDtoSchema.parse(
          await pedir('/control-presupuestario/copa/cierres', {
            method: 'POST',
            body: JSON.stringify({ ejercicio, mes }),
            headers: idem(clave),
          }),
        ),
      ),
  );
}
