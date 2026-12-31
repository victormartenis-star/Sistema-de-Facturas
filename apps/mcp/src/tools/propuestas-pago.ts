import { randomUUID } from 'node:crypto';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import {
  ESTADOS_PROPUESTA_PAGO,
  bloqueoPagoCreateSchema,
  bloqueoPagoDtoSchema,
  bloqueoPagoLevantarSchema,
  propuestaPagoAnularSchema,
  propuestaPagoCreateSchema,
  propuestaPagoDtoSchema,
  propuestaPagoRevisarSchema,
} from '@erp/shared';
import { z } from 'zod';
import { pedir, pedirVersionado } from '../api';
import { ejecutarConSalida, salidaConProblema } from '../comun';

/** Opción 1: propuestas y remesas de pagos automatizadas a proveedores por obra. */
export function registrarPropuestasPago(server: McpServer) {
  const clave = z.string().trim().min(1).max(255).optional();
  const uuid = z.string().uuid();
  const version = propuestaPagoDtoSchema.shape.version;
  const base = '/propuestas-pago';
  const alta = (ruta: string, datos: unknown, k?: string) =>
    pedir(ruta, {
      method: 'POST',
      body: JSON.stringify(datos),
      headers: { 'Idempotency-Key': k ?? randomUUID() },
    });
  const versionado = (
    ruta: string,
    v: number,
    entidad: string,
    k?: string,
    datos?: unknown,
  ) =>
    pedirVersionado(
      ruta,
      {
        method: 'POST',
        ...(datos !== undefined && { body: JSON.stringify(datos) }),
        headers: { 'Idempotency-Key': k ?? randomUUID() },
      },
      async () => v,
      entidad,
    );
  const consulta = (ruta: string, q: Record<string, string | undefined>) => {
    const p = new URLSearchParams();
    for (const [k, v] of Object.entries(q)) if (v) p.set(k, v);
    const s = p.toString();
    return s ? `${ruta}?${s}` : ruta;
  };

  /* ───────────── propuestas ───────────── */

  server.registerTool(
    'listar_propuestas_pago',
    {
      description:
        'Lista las propuestas de pago a proveedores por obra (borrador, aprobada, remesada, anulada) con total seleccionado en céntimos, líneas incluidas/excluidas con motivo y versión.',
      inputSchema: {
        obraId: uuid.optional(),
        estado: z.enum(ESTADOS_PROPUESTA_PAGO).optional(),
      },
      outputSchema: salidaConProblema(
        z.object({ items: z.array(propuestaPagoDtoSchema) }),
      ),
      annotations: { readOnlyHint: true },
    },
    async ({ obraId, estado }) =>
      ejecutarConSalida(async () =>
        z
          .array(propuestaPagoDtoSchema)
          .parse(await pedir(consulta(base, { obraId, estado }))),
      ),
  );

  server.registerTool(
    'consultar_propuesta_pago',
    {
      description:
        'Consulta una propuesta de pago: vencimientos evaluados (incluidos o excluidos por remesado, en_propuesta, bloqueado, sin_iban, obra_compartida, sin_saldo o manual), límite, remesa y versión.',
      inputSchema: { propuestaId: uuid },
      outputSchema: salidaConProblema(propuestaPagoDtoSchema),
      annotations: { readOnlyHint: true },
    },
    async ({ propuestaId }) =>
      ejecutarConSalida(async () =>
        propuestaPagoDtoSchema.parse(await pedir(`${base}/${propuestaId}`)),
      ),
  );

  server.registerTool(
    'generar_propuesta_pago',
    {
      description:
        'Genera una propuesta de pagos de una obra: vencimientos de compras aprobadas hasta la fecha de corte, priorizados por criterio (vencimiento, menor_importe, mayor_importe) y acotados por un límite de tesorería en céntimos (texto). Excluye remesados, bloqueados, sin IBAN y facturas repartidas entre obras.',
      inputSchema: { datos: propuestaPagoCreateSchema, clave },
      outputSchema: salidaConProblema(propuestaPagoDtoSchema),
      annotations: { readOnlyHint: false },
    },
    async ({ datos, clave }) =>
      ejecutarConSalida(async () =>
        propuestaPagoDtoSchema.parse(await alta(base, datos, clave)),
      ),
  );

  server.registerTool(
    'revisar_propuesta_pago',
    {
      description:
        'Incluye o excluye a mano vencimientos de una propuesta en borrador (solo los excluidos sin_saldo o manual); nunca supera el límite. Usa la versión vigente.',
      inputSchema: {
        propuestaId: uuid,
        version,
        datos: propuestaPagoRevisarSchema,
        clave,
      },
      outputSchema: salidaConProblema(propuestaPagoDtoSchema),
      annotations: { readOnlyHint: false },
    },
    async ({ propuestaId, version, datos, clave }) =>
      ejecutarConSalida(async () =>
        propuestaPagoDtoSchema.parse(
          await versionado(
            `${base}/${propuestaId}/revisar`,
            version,
            'la propuesta de pago',
            clave,
            datos,
          ),
        ),
      ),
  );

  for (const [nombre, accion, descripcion] of [
    [
      'aprobar_propuesta_pago',
      'aprobar',
      'Aprueba una propuesta en borrador. Segregación: no puede aprobarla quien la generó (403 SOD_CONFLICT). Usa la versión vigente.',
    ],
    [
      'remesar_propuesta_pago',
      'remesar',
      'Materializa una propuesta aprobada en la remesa de pagos SEPA de la obra tras revalidar cada vencimiento (409 PAY_PROP_STALE si algo cambió). Usa la versión vigente.',
    ],
  ] as const) {
    server.registerTool(
      nombre,
      {
        description: descripcion,
        inputSchema: { propuestaId: uuid, version, clave },
        outputSchema: salidaConProblema(propuestaPagoDtoSchema),
        annotations: { readOnlyHint: false },
      },
      async ({ propuestaId, version, clave }) =>
        ejecutarConSalida(async () =>
          propuestaPagoDtoSchema.parse(
            await versionado(
              `${base}/${propuestaId}/${accion}`,
              version,
              'la propuesta de pago',
              clave,
            ),
          ),
        ),
    );
  }

  server.registerTool(
    'anular_propuesta_pago',
    {
      description:
        'Anula una propuesta en borrador o aprobada con un motivo. Una remesada no se anula: se gestiona su remesa. Usa la versión vigente.',
      inputSchema: {
        propuestaId: uuid,
        version,
        datos: propuestaPagoAnularSchema,
        clave,
      },
      outputSchema: salidaConProblema(propuestaPagoDtoSchema),
      annotations: { readOnlyHint: false },
    },
    async ({ propuestaId, version, datos, clave }) =>
      ejecutarConSalida(async () =>
        propuestaPagoDtoSchema.parse(
          await versionado(
            `${base}/${propuestaId}/anular`,
            version,
            'la propuesta de pago',
            clave,
            datos,
          ),
        ),
      ),
  );

  /* ───────────── bloqueos de pago ───────────── */

  server.registerTool(
    'listar_bloqueos_pago',
    {
      description:
        'Lista los bloqueos de pago a proveedores (globales, de obra o de factura) por cumplimiento, discrepancia, embargo o decisión manual.',
      inputSchema: {
        contactId: uuid.optional(),
        estado: z.enum(['activo', 'levantado']).optional(),
      },
      outputSchema: salidaConProblema(
        z.object({ items: z.array(bloqueoPagoDtoSchema) }),
      ),
      annotations: { readOnlyHint: true },
    },
    async ({ contactId, estado }) =>
      ejecutarConSalida(async () =>
        z
          .array(bloqueoPagoDtoSchema)
          .parse(
            await pedir(consulta(`${base}/bloqueos`, { contactId, estado })),
          ),
      ),
  );

  server.registerTool(
    'bloquear_pago_proveedor',
    {
      description:
        'Bloquea los pagos a un proveedor (opcionalmente solo en una obra o una factura). Sus vencimientos quedan fuera de las propuestas y no se remesan.',
      inputSchema: { datos: bloqueoPagoCreateSchema, clave },
      outputSchema: salidaConProblema(bloqueoPagoDtoSchema),
      annotations: { readOnlyHint: false },
    },
    async ({ datos, clave }) =>
      ejecutarConSalida(async () =>
        bloqueoPagoDtoSchema.parse(
          await alta(`${base}/bloqueos`, datos, clave),
        ),
      ),
  );

  server.registerTool(
    'levantar_bloqueo_pago',
    {
      description:
        'Levanta un bloqueo de pago activo con un motivo. Usa la versión vigente del bloqueo.',
      inputSchema: {
        bloqueoId: uuid,
        version,
        datos: bloqueoPagoLevantarSchema,
        clave,
      },
      outputSchema: salidaConProblema(bloqueoPagoDtoSchema),
      annotations: { readOnlyHint: false },
    },
    async ({ bloqueoId, version, datos, clave }) =>
      ejecutarConSalida(async () =>
        bloqueoPagoDtoSchema.parse(
          await versionado(
            `${base}/bloqueos/${bloqueoId}/levantar`,
            version,
            'el bloqueo de pago',
            clave,
            datos,
          ),
        ),
      ),
  );
}
