import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { pedir, pedirVersionado } from '../api';
import { ejecutarConSalida, salidaConProblema } from '../comun';
import { idempotencia, leer } from './fiscal';

// Los tipos erróneos y las claves desconocidas llegan al contrato estricto de
// @erp/shared para responder con errorCode.
const texto = z.string().catch('').optional();
const numero = z.number().catch(-1);

export interface Consulta {
  nombre: string;
  entrada: z.ZodRawShape;
  ruta: (q: unknown) => string;
  dto: z.ZodTypeAny;
  adaptar?: (d: unknown) => unknown;
  descripcion: string;
}
export interface Escritura {
  nombre: string;
  metodo: 'POST' | 'PUT' | 'PATCH';
  /** Datos que van en la ruta y no en el cuerpo. */
  enRuta: string[];
  ruta: (v: Record<string, unknown>) => string;
  entrada: z.ZodRawShape;
  cuerpo: z.ZodTypeAny;
  dto: z.ZodTypeAny;
  /** De qué es la versión; sin él, es un alta. */
  versionDe?: string;
  /** La misma ruta crea (sin versión) y corrige (con ella). */
  sinVersionAlCrear?: boolean;
  descripcion: string;
}

/** Registra consultas y escrituras con un mismo contrato de entrada y salida. */
export function registrarTabla(
  server: McpServer,
  /** Cómo se leen las cifras; va detrás de la descripción de las consultas. */
  unidades: string,
  consultas: readonly Consulta[],
  escrituras: readonly Escritura[],
) {
  for (const c of consultas)
    server.registerTool(
      c.nombre,
      {
        description: `${c.descripcion} ${unidades}`,
        inputSchema: z.object(c.entrada).passthrough(),
        outputSchema: salidaConProblema(c.dto),
        annotations: { readOnlyHint: true },
      },
      async (filtros) =>
        ejecutarConSalida(async () => {
          const datos = await pedir(c.ruta(filtros));
          return leer(
            (d) => c.dto.parse(c.adaptar ? c.adaptar(d) : d) as unknown,
            datos,
          );
        }),
    );

  for (const e of escrituras)
    server.registerTool(
      e.nombre,
      {
        description: e.descripcion,
        inputSchema: z
          .object({
            ...e.entrada,
            ...(e.versionDe && {
              version: e.sinVersionAlCrear
                ? numero
                    .optional()
                    .describe('Versión leída. Solo se omite la primera vez.')
                : numero.describe('Versión leída, entero positivo.'),
            }),
            clave: texto.describe(
              'Idempotency-Key. Repetir la misma en los reintentos de una petición; caduca a las 24 horas.',
            ),
          })
          .passthrough(),
        outputSchema: salidaConProblema(e.dto),
        annotations: { readOnlyHint: false },
      },
      async ({ clave, ...args }) =>
        ejecutarConSalida(async () => {
          const ruta = e.ruta(args);
          const { version, ...resto } = args as Record<string, unknown>;
          const datos = Object.fromEntries(
            Object.entries(e.versionDe ? resto : args).filter(
              ([k]) => !e.enRuta.includes(k),
            ),
          );
          const init = {
            method: e.metodo,
            body: JSON.stringify(e.cuerpo.parse(datos)),
            headers: idempotencia(clave),
          };
          return leer(
            (d) => e.dto.parse(d) as unknown,
            e.versionDe && !(e.sinVersionAlCrear && version === undefined)
              ? await pedirVersionado(
                  ruta,
                  init,
                  async () => version as number,
                  e.versionDe,
                )
              : await pedir(ruta, init),
          );
        }),
    );
}
