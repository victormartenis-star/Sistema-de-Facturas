import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { registrarPgc } from './pgc';

const id = '11111111-1111-4111-8111-111111111111';
const huellaRevision = 'c'.repeat(64);
const mes = { ejercicio: 2024, mes: 2 };
const entrada = {
  ...mes,
  filas: [
    { cuentaExterna: '62910001', debe: '0.01', haber: '0.00' },
    { cuentaExterna: '57200001', debe: '0.00', haber: '0.01' },
  ],
};
const mapeo = { cuentaExterna: '62900002', cuentaInterna: '6299' };
const cuenta = {
  id,
  version: 3,
  name: 'Otros servicios',
  code: '6299',
  umbralDesgloseCentimos: '9007199254740993',
};
const http = vi.fn(async (url: string, init?: RequestInit) => {
  if (url.endsWith('/pgc'))
    return Response.json([cuenta, { ...cuenta, code: '6291' }]);
  if (url.endsWith('/historial')) return Response.json([{ cuenta }]);
  if (url.endsWith('/mapeos') && !init?.method) return Response.json([mapeo]);
  if (url.endsWith('/importaciones') && !init?.method)
    return Response.json([{ id, version: 1 }]);
  if (url.endsWith(`/importaciones/${id}`))
    return Response.json({
      id,
      huellaRevision,
      filas: entrada.filas,
      estado: 'borrador',
      version: 1,
    });
  if (url.endsWith('/conciliacion'))
    return Response.json({ diferencias: [], pendientes: [] });
  if (url.includes('/pgc/629?')) return Response.json({ peso6299Bps: '3333' });
  return Response.json({ id, version: 2 });
});
let servidor: McpServer;
let cliente: Client;
const llamar = (name: string, args: Record<string, unknown> = {}) =>
  cliente.callTool({ name, arguments: args });

beforeEach(async () => {
  http.mockClear();
  vi.stubGlobal('fetch', http);
  servidor = new McpServer({ name: 'pgc', version: '1' });
  registrarPgc(servidor);
  cliente = new Client({ name: 'prueba', version: '1' });
  const [ladoCliente, ladoServidor] = InMemoryTransport.createLinkedPair();
  await servidor.connect(ladoServidor);
  await cliente.connect(ladoCliente);
});

afterEach(async () => {
  await cliente.close();
  await servidor.close();
  vi.unstubAllGlobals();
});

it('consulta las cuentas y sus versiones, el desglose, los mapeos y los meses sin mutar', async () => {
  expect((await cliente.listTools()).tools).toHaveLength(14);
  expect(await llamar('catalogo_pgc', { buscar: '6299' })).toMatchObject({
    structuredContent: { total: 1, items: [cuenta] },
  });
  expect(await llamar('historial_cuenta_pgc', { id })).toMatchObject({
    structuredContent: { items: [{ cuenta }] },
  });
  expect(await llamar('desglose_629', mes)).toMatchObject({
    structuredContent: { peso6299Bps: '3333' },
  });
  expect(http.mock.calls[2][0]).toMatch(
    /\/contabilidad\/pgc\/629\?ejercicio=2024&mes=2$/,
  );
  expect(await llamar('listar_mapeos')).toMatchObject({
    structuredContent: { items: [mapeo] },
  });
  expect(await llamar('listar_importaciones')).toMatchObject({
    structuredContent: { items: [{ id }] },
  });
  expect(await llamar('estado_importacion', { id, limite: 1 })).toMatchObject({
    structuredContent: { huellaRevision, total: 2, items: [entrada.filas[0]] },
  });
  expect(await llamar('conciliar_importacion', { id })).toMatchObject({
    structuredContent: { diferencias: [] },
  });
  for (const [, init] of http.mock.calls) {
    expect(init?.headers).not.toHaveProperty('Idempotency-Key');
    expect(init?.headers).not.toHaveProperty('If-Match');
  }
});

it('separa la simulación del borrador y la confirmación, preservando la clave al reintentar', async () => {
  await llamar('previsualizar_importacion', { ...entrada, dryRun: false });
  expect(http.mock.calls[0][1]?.headers).not.toHaveProperty('Idempotency-Key');
  expect(JSON.parse(String(http.mock.calls[0][1]?.body))).toEqual({
    ...entrada,
    dryRun: true,
  });
  for (let i = 1; i <= 2; i++) {
    await llamar('preparar_importacion', { ...entrada, clave: 'borrador' });
    const init = http.mock.calls[i][1];
    expect(init?.headers).toMatchObject({ 'Idempotency-Key': 'borrador' });
    expect(init?.headers).not.toHaveProperty('If-Match');
    expect(JSON.parse(String(init?.body))).toEqual({
      ...entrada,
      dryRun: false,
    });
  }
  await llamar('confirmar_importacion', {
    id,
    huellaRevision,
    version: 1,
    clave: 'confirmar',
  });
  expect(http.mock.calls[3][0]).toContain(`/importaciones/${id}/confirmar`);
  expect(http.mock.calls[3][1]).toMatchObject({
    method: 'POST',
    headers: { 'If-Match': '"1"', 'Idempotency-Key': 'confirmar' },
    body: JSON.stringify({ huellaRevision }),
  });
});

it('inicializa sin versión y usa la versión leída para editar atributos y mapeos', async () => {
  await llamar('inicializar_pgc', { plantilla: 'pymes' });
  expect(http.mock.calls[0][1]?.headers).toMatchObject({
    'Idempotency-Key': expect.any(String),
  });
  expect(http.mock.calls[0][1]?.headers).not.toHaveProperty('If-Match');
  await llamar('crear_mapeo', mapeo);
  expect(http.mock.calls[1][1]).toMatchObject({
    method: 'POST',
    headers: { 'Idempotency-Key': expect.any(String) },
  });
  await llamar('actualizar_mapeo', { ...mapeo, id, version: 4, clave: 'k' });
  expect(http.mock.calls[2][1]).toMatchObject({
    method: 'PUT',
    headers: { 'If-Match': '"4"', 'Idempotency-Key': 'k' },
  });
  const atributos = {
    fechaEfecto: '2024-02-29',
    umbralDesgloseCentimos: cuenta.umbralDesgloseCentimos,
  };
  await llamar('actualizar_cuenta_pgc', {
    id,
    version: 3,
    atributos,
    clave: 'edicion',
  });
  expect(http.mock.calls[3][1]).toMatchObject({
    method: 'PATCH',
    headers: { 'If-Match': '"3"', 'Idempotency-Key': 'edicion' },
  });
  expect(JSON.parse(String(http.mock.calls[3][1]?.body))).toEqual(atributos);
});

it('valida antes de HTTP y devuelve errores de dominio estructurados', async () => {
  const invalidos: [string, Record<string, unknown>][] = [
    ['catalogo_pgc', { desde: -1 }],
    ['desglose_629', { ...mes, mes: 13 }],
    ['inicializar_pgc', { plantilla: 'otra' }],
    [
      'actualizar_cuenta_pgc',
      {
        id,
        version: 1,
        atributos: { fechaEfecto: '2025-02-29', bloqueada: true },
      },
    ],
    ['actualizar_mapeo', { id, ...mapeo, version: 0 }],
    ['crear_mapeo', { ...mapeo, cuentaInterna: 'XYZ' }],
    ['previsualizar_importacion', { ...entrada, ejercicio: 2023 }],
    ['previsualizar_importacion', { ...entrada, mes: '2' }],
    [
      'preparar_importacion',
      {
        ...entrada,
        filas: [{ ...entrada.filas[0], debe: 1 }, entrada.filas[1]],
      },
    ],
    ['preparar_importacion', { ...entrada, clave: '  ' }],
    [
      'preparar_importacion',
      {
        ...entrada,
        filas: [{ ...entrada.filas[0], debe: '1.001' }, entrada.filas[1]],
      },
    ],
    ['confirmar_importacion', { id, version: 1, huellaRevision: 'x' }],
    ['confirmar_importacion', { id, version: 1 }],
    ['estado_importacion', { id: 'sin-uuid' }],
  ];
  for (const version of [undefined, -1, 0, 1.5, '1', 2147483648])
    invalidos.push(['confirmar_importacion', { id, version, huellaRevision }]);
  for (const [nombre, args] of invalidos)
    expect(await llamar(nombre, args), nombre).toMatchObject({
      isError: true,
      structuredContent: { errorCode: 'VALIDATION_ERROR', status: 400 },
    });
  expect(http).not.toHaveBeenCalled();
});

it('propaga la denegación de la API sin devolver datos de otra empresa en ninguna herramienta', async () => {
  const casos: Record<string, Record<string, unknown>> = {
    catalogo_pgc: {},
    inicializar_pgc: { plantilla: 'normal' },
    historial_cuenta_pgc: { id },
    actualizar_cuenta_pgc: {
      id,
      version: 1,
      atributos: { recurrente: true, fechaEfecto: '2024-01-01' },
    },
    desglose_629: mes,
    listar_mapeos: {},
    crear_mapeo: mapeo,
    actualizar_mapeo: { ...mapeo, id, version: 1 },
    previsualizar_importacion: entrada,
    preparar_importacion: entrada,
    listar_importaciones: {},
    estado_importacion: { id },
    confirmar_importacion: { id, huellaRevision, version: 1 },
    conciliar_importacion: { id },
  };
  for (const herramienta of (await cliente.listTools()).tools) {
    http.mockResolvedValueOnce(
      Response.json(
        { errorCode: 'PERMISSION_DENIED', detail: 'Sin permiso' },
        { status: 403 },
      ),
    );
    expect(
      await llamar(herramienta.name, casos[herramienta.name]),
      herramienta.name,
    ).toMatchObject({
      isError: true,
      structuredContent: { status: 403, errorCode: 'PERMISSION_DENIED' },
    });
  }
});

it('identifica como fallo de conexión la ausencia de respuesta HTTP', async () => {
  http.mockRejectedValueOnce(new Error('Conexión cerrada'));
  expect(await llamar('catalogo_pgc')).toMatchObject({
    isError: true,
    structuredContent: { status: 0, errorCode: 'API_UNAVAILABLE' },
  });
});

it.each([
  [403, 'SOD_CONFLICT'],
  [409, 'VERSION_CONFLICT'],
  [409, 'IDEMPOTENCY_KEY_REUSED'],
  [409, 'OFFICIAL_BOOK_LOCKED'],
  [422, 'IMPORT_MAPPING_INCOMPLETE'],
] as const)(
  'conserva HTTP %i, %s y la referencia RFC 7807',
  async (status, errorCode) => {
    http.mockResolvedValueOnce(
      Response.json(
        { status, errorCode, detail: 'Revisar' },
        {
          status,
          headers: {
            'X-Request-Id': 'ref-prueba',
            'Content-Type': 'application/problem+json',
          },
        },
      ),
    );
    expect(
      await llamar('confirmar_importacion', { id, huellaRevision, version: 2 }),
    ).toMatchObject({
      isError: true,
      structuredContent: { status, errorCode, correlationId: 'ref-prueba' },
    });
  },
);
