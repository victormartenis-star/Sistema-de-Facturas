import { randomUUID } from 'node:crypto';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import {
  facturaB2bCreateSchema,
  facturaB2bDtoSchema,
  facturaB2bRectificarSchema,
  serieFacturacionCreateSchema,
  serieFacturacionDtoSchema,
  transporteAnularSchema,
  transporteCreateSchema,
  transporteDtoSchema,
  transporteEntregarSchema,
  transporteVincularSchema,
} from '@erp/shared';
import { z } from 'zod';
import { pedir, pedirVersionado } from '../api';
import { ejecutarConSalida, salidaConProblema } from '../comun';

/** Fase 37: facturación B2B (series, emisión, rectificativas) y transporte fiscal. */
export function registrarFacturacionB2b(server: McpServer) {
  const clave = z.string().trim().min(1).max(255).optional();
  const uuid = z.string().uuid();
  const version = facturaB2bDtoSchema.shape.version;
  const base = '/facturacion-b2b';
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

  /* ───────────── series ───────────── */

  server.registerTool(
    'listar_series_facturacion',
    {
      description:
        'Lista las series de facturación B2B (ordinarias y rectificativas) de la empresa.',
      inputSchema: {},
      outputSchema: salidaConProblema(
        z.object({ items: z.array(serieFacturacionDtoSchema) }),
      ),
      annotations: { readOnlyHint: true },
    },
    async () =>
      ejecutarConSalida(async () =>
        z.array(serieFacturacionDtoSchema).parse(await pedir(`${base}/series`)),
      ),
  );

  server.registerTool(
    'crear_serie_facturacion',
    {
      description:
        'Crea una serie de facturación B2B con su prefijo (el prefijo R está reservado). Marca rectificativa=true para la serie de rectificativas.',
      inputSchema: { datos: serieFacturacionCreateSchema, clave },
      outputSchema: salidaConProblema(serieFacturacionDtoSchema),
      annotations: { readOnlyHint: false },
    },
    async ({ datos, clave }) =>
      ejecutarConSalida(async () =>
        serieFacturacionDtoSchema.parse(
          await alta(`${base}/series`, datos, clave),
        ),
      ),
  );

  /* ───────────── facturas B2B ───────────── */

  server.registerTool(
    'listar_facturas_b2b',
    {
      description:
        'Lista las facturas B2B visibles con estado, número, importes en céntimos y versión.',
      inputSchema: {},
      outputSchema: salidaConProblema(
        z.object({ items: z.array(facturaB2bDtoSchema) }),
      ),
      annotations: { readOnlyHint: true },
    },
    async () =>
      ejecutarConSalida(async () =>
        z.array(facturaB2bDtoSchema).parse(await pedir(`${base}/facturas`)),
      ),
  );

  server.registerTool(
    'consultar_factura_b2b',
    {
      description:
        'Consulta una factura B2B con líneas, desglose de IVA, ISP, retención, rectificación y versión.',
      inputSchema: { facturaId: uuid },
      outputSchema: salidaConProblema(facturaB2bDtoSchema),
      annotations: { readOnlyHint: true },
    },
    async ({ facturaId }) =>
      ejecutarConSalida(async () =>
        facturaB2bDtoSchema.parse(await pedir(`${base}/facturas/${facturaId}`)),
      ),
  );

  server.registerTool(
    'crear_factura_b2b',
    {
      description:
        'Crea una factura B2B en borrador. Cantidades en milésimas, precios en diezmilésimas de euro (texto) e IVA en puntos básicos; cada línea se imputa a una obra.',
      inputSchema: { datos: facturaB2bCreateSchema, clave },
      outputSchema: salidaConProblema(facturaB2bDtoSchema),
      annotations: { readOnlyHint: false },
    },
    async ({ datos, clave }) =>
      ejecutarConSalida(async () =>
        facturaB2bDtoSchema.parse(await alta(`${base}/facturas`, datos, clave)),
      ),
  );

  for (const [nombre, accion, descripcion] of [
    [
      'emitir_factura_b2b',
      'emitir',
      'Emite una factura B2B en borrador: asigna número sin huecos de su serie, genera la venta, sus vencimientos y el asiento. Usa la versión vigente.',
    ],
    [
      'anular_factura_b2b',
      'anular',
      'Anula una factura B2B en borrador. Una emitida no se anula: se rectifica.',
    ],
  ] as const) {
    server.registerTool(
      nombre,
      {
        description: descripcion,
        inputSchema: { facturaId: uuid, version, clave },
        outputSchema: salidaConProblema(facturaB2bDtoSchema),
        annotations: { readOnlyHint: false },
      },
      async ({ facturaId, version, clave }) =>
        ejecutarConSalida(async () =>
          facturaB2bDtoSchema.parse(
            await versionado(
              `${base}/facturas/${facturaId}/${accion}`,
              version,
              'la factura B2B',
              clave,
            ),
          ),
        ),
    );
  }

  server.registerTool(
    'rectificar_factura_b2b',
    {
      description:
        'Crea la rectificativa (borrador) de una factura B2B emitida: total (deriva las líneas) o por diferencias (líneas con signo), con motivo R1-R4 y código Facturae. Usa la versión de la original.',
      inputSchema: {
        facturaId: uuid,
        version,
        datos: facturaB2bRectificarSchema,
        clave,
      },
      outputSchema: salidaConProblema(facturaB2bDtoSchema),
      annotations: { readOnlyHint: false },
    },
    async ({ facturaId, version, datos, clave }) =>
      ejecutarConSalida(async () =>
        facturaB2bDtoSchema.parse(
          await versionado(
            `${base}/facturas/${facturaId}/rectificar`,
            version,
            'la factura B2B',
            clave,
            datos,
          ),
        ),
      ),
  );

  /* ───────────── transporte fiscal ───────────── */

  server.registerTool(
    'listar_transportes_fiscales',
    {
      description:
        'Lista los transportes fiscales (cartas de porte) visibles, opcionalmente de una obra.',
      inputSchema: { obraId: uuid.optional() },
      outputSchema: salidaConProblema(
        z.object({ items: z.array(transporteDtoSchema) }),
      ),
      annotations: { readOnlyHint: true },
    },
    async ({ obraId }) =>
      ejecutarConSalida(async () =>
        z
          .array(transporteDtoSchema)
          .parse(
            await pedir(
              `${base}/transportes${obraId ? `?${new URLSearchParams({ obraId })}` : ''}`,
            ),
          ),
      ),
  );

  server.registerTool(
    'consultar_transporte_fiscal',
    {
      description:
        'Consulta un transporte fiscal con origen, destino, mercancía, estado operativo y fiscal y versión.',
      inputSchema: { transporteId: uuid },
      outputSchema: salidaConProblema(transporteDtoSchema),
      annotations: { readOnlyHint: true },
    },
    async ({ transporteId }) =>
      ejecutarConSalida(async () =>
        transporteDtoSchema.parse(
          await pedir(`${base}/transportes/${transporteId}`),
        ),
      ),
  );

  server.registerTool(
    'crear_transporte_fiscal',
    {
      description:
        'Registra un transporte fiscal en borrador de una obra: cargador, transportista con NIF, destinatario, matrícula, origen/destino y mercancía (peso en gramos, valor en céntimos).',
      inputSchema: { datos: transporteCreateSchema, clave },
      outputSchema: salidaConProblema(transporteDtoSchema),
      annotations: { readOnlyHint: false },
    },
    async ({ datos, clave }) =>
      ejecutarConSalida(async () =>
        transporteDtoSchema.parse(
          await alta(`${base}/transportes`, datos, clave),
        ),
      ),
  );

  const accionTransporte = (
    nombre: string,
    accion: string,
    descripcion: string,
    datos?: z.ZodTypeAny,
  ) => {
    const inputSchema: z.ZodRawShape = {
      transporteId: uuid,
      version: transporteDtoSchema.shape.version,
      ...(datos && { datos }),
      clave,
    };
    server.registerTool(
      nombre,
      {
        description: descripcion,
        inputSchema,
        outputSchema: salidaConProblema(transporteDtoSchema),
        annotations: { readOnlyHint: false },
      },
      async (entrada) => {
        const a = entrada as {
          transporteId: string;
          version: number;
          datos?: unknown;
          clave?: string;
        };
        return ejecutarConSalida(async () =>
          transporteDtoSchema.parse(
            await versionado(
              `${base}/transportes/${a.transporteId}/${accion}`,
              a.version,
              'el transporte',
              a.clave,
              datos ? a.datos : undefined,
            ),
          ),
        );
      },
    );
  };

  accionTransporte(
    'expedir_transporte_fiscal',
    'expedir',
    'Expide un transporte en borrador y le asigna el número de carta de porte CP-AAAA-NNNNNN.',
  );
  accionTransporte(
    'entregar_transporte_fiscal',
    'entregar',
    'Marca como entregado un transporte expedido (la entrega no puede ser anterior a la carga).',
    transporteEntregarSchema,
  );
  accionTransporte(
    'anular_transporte_fiscal',
    'anular',
    'Anula un transporte en borrador o expedido no facturado, con motivo.',
    transporteAnularSchema,
  );
  accionTransporte(
    'vincular_transporte_factura_b2b',
    'vincular-factura',
    'Vincula un transporte expedido o entregado a una factura B2B emitida del mismo destinatario y obra (estado fiscal facturado).',
    transporteVincularSchema,
  );
}
