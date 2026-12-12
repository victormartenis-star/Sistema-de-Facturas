import { randomUUID } from 'node:crypto';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import {
  LIBROS_OFICIALES,
  libroOficialEstadoSchema,
  libroOficialGenerarSchema,
  libroOficialListQuerySchema,
  saldosMensualesQuerySchema,
  saldosVerificarSchema,
  type CorrelatividadDto,
  type IntegridadLibroDto,
  type LibroOficialDto,
  type SaldoMensualDto,
  type VerificacionSaldosDto,
} from '@erp/shared';
import {
  ErrorApi,
  pedir,
  pedirExportacion,
  pedirVersionado,
  query,
} from '../api';
import { ejecutar } from '../comun';

const uuid = z.string().uuid();
const ejercicio = z.number().int().min(2000).max(2100);
const clave = z.string().trim().min(1).max(255).optional();
const base = '/contabilidad';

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
  throw new ErrorApi(400, { errorCode: 'VALIDATION_ERROR', detail }, detail);
}

export function registrarLibrosOficiales(server: McpServer) {
  server.registerTool(
    'saldos_mensuales',
    {
      description:
        'Saldos materializados por cuenta y mes; importes como texto en céntimos.',
      inputSchema: {
        ejercicio,
        mes: z.number().int().min(0).max(13).optional(),
      },
      annotations: { readOnlyHint: true },
    },
    async (f) =>
      ejecutar(() =>
        pedir<SaldoMensualDto[]>(
          `${base}/saldos${query(validar(saldosMensualesQuerySchema, f))}`,
        ),
      ),
  );

  server.registerTool(
    'verificar_saldos_mensuales',
    {
      description:
        'Reconstruye los saldos desde el mayor y audita la comparación.',
      inputSchema: { ejercicio, clave },
      annotations: { readOnlyHint: false, idempotentHint: true },
    },
    async ({ clave: k, ...f }) =>
      ejecutar(() =>
        pedir<VerificacionSaldosDto>(`${base}/saldos/verificar`, {
          method: 'POST',
          headers: { 'Idempotency-Key': k ?? randomUUID() },
          body: JSON.stringify(validar(saldosVerificarSchema, f)),
        }),
      ),
  );

  server.registerTool(
    'verificar_correlatividad',
    {
      description:
        'Comprueba números correlativos de asientos y reserva de apertura.',
      inputSchema: { ejercicio },
      annotations: { readOnlyHint: true },
    },
    async ({ ejercicio: year }) =>
      ejecutar(() =>
        pedir<CorrelatividadDto>(
          `${base}/correlatividad${query({ ejercicio: year })}`,
        ),
      ),
  );

  server.registerTool(
    'listar_libros_oficiales',
    {
      description:
        'Ediciones de libros oficiales de la empresa y sus hashes SHA-256.',
      inputSchema: {
        ejercicio: ejercicio.optional(),
        libro: z.enum(LIBROS_OFICIALES).optional(),
      },
      annotations: { readOnlyHint: true },
    },
    async (f) =>
      ejecutar(() =>
        pedir<LibroOficialDto[]>(
          `${base}/libros${query(validar(libroOficialListQuerySchema, f))}`,
        ),
      ),
  );

  server.registerTool(
    'obtener_libro_oficial',
    {
      description: 'Metadatos y huella de una edición del libro.',
      inputSchema: { id: uuid },
      annotations: { readOnlyHint: true },
    },
    async ({ id }) =>
      ejecutar(() => pedir<LibroOficialDto>(`${base}/libros/${id}`)),
  );

  server.registerTool(
    'generar_libro_oficial',
    {
      description:
        'Genera Diario, Mayor o Sumas y Saldos tras verificar mayor y saldos.',
      inputSchema: {
        ejercicio,
        libro: z.enum(LIBROS_OFICIALES),
        oficial: z.boolean().optional(),
        clave,
      },
      annotations: { readOnlyHint: false, idempotentHint: true },
    },
    async ({ clave: k, ...f }) =>
      ejecutar(() =>
        pedir<LibroOficialDto>(`${base}/libros`, {
          method: 'POST',
          headers: { 'Idempotency-Key': k ?? randomUUID() },
          body: JSON.stringify(validar(libroOficialGenerarSchema, f)),
        }),
      ),
  );

  server.registerTool(
    'comprobar_integridad_libro',
    {
      description: 'Recalcula el hash del libro desde el mayor.',
      inputSchema: { id: uuid },
      annotations: { readOnlyHint: true },
    },
    async ({ id }) =>
      ejecutar(() =>
        pedir<IntegridadLibroDto>(`${base}/libros/${id}/integridad`),
      ),
  );

  server.registerTool(
    'cambiar_estado_libro',
    {
      description:
        'Presenta, legaliza o rechaza una edición con versión e idempotencia.',
      inputSchema: {
        id: uuid,
        estado: z.enum(['presentado', 'legalizado', 'rechazado']),
        referenciaRegistro: z.string().trim().min(1).max(80).optional(),
        motivo: z.string().trim().min(1).max(240).optional(),
        clave,
      },
      annotations: { readOnlyHint: false, idempotentHint: true },
    },
    async ({ id, clave: k, ...f }) =>
      ejecutar(() => {
        const body = validar(libroOficialEstadoSchema, f);
        return pedirVersionado<LibroOficialDto>(
          `${base}/libros/${id}/estado`,
          {
            method: 'POST',
            headers: { 'Idempotency-Key': k ?? randomUUID() },
            body: JSON.stringify(body),
          },
          async () =>
            (await pedir<LibroOficialDto>(`${base}/libros/${id}`)).version,
          'el libro oficial',
        );
      }),
  );

  server.registerTool(
    'exportar_datos_libro',
    {
      description:
        'Obtiene el fichero estructurado y su huella SHA-256. Para PDF use la descarga HTTP autenticada.',
      inputSchema: { id: uuid },
      annotations: { readOnlyHint: true },
    },
    async ({ id }) =>
      ejecutar(() =>
        pedirExportacion(`${base}/libros/${id}/exportar?formato=txt`),
      ),
  );
}
