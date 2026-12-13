import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { compararYoY, serieYoYDto } from '@erp/shared';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { registrarAnalisisFinanciero } from './analisis-financiero';

const corte = { ejercicio: 2026, mes: 2 };
const id = 'a1111111-1111-4111-8111-111111111111';
const serie = (clave: string) =>
  serieYoYDto(
    clave,
    clave,
    compararYoY(2026, 2, [
      { ejercicio: 2025, mes: 1, importeCentimos: 0n },
      { ejercicio: 2026, mes: 1, importeCentimos: 9007199254740993n },
      { ejercicio: 2026, mes: 2, importeCentimos: -1n },
    ]),
  );
const http = vi.fn(async (url: string, _init?: RequestInit) => {
  const { pathname, searchParams } = new URL(url);
  const pyg = pathname.endsWith('/pyg');
  const agrupacion =
    searchParams.get('agrupacion') ?? (pyg ? 'epigrafe' : 'cuenta');
  const claves =
    agrupacion === 'epigrafe'
      ? ['personal', 'otrosGastosExplotacion']
      : ['6291', '6299'];
  return Response.json({
    ...corte,
    ejercicioAnterior: 2025,
    agrupacion,
    criterio: pyg ? 'pyg' : 'natural',
    series: claves.map(serie),
  });
});
let servidor: McpServer;
let cliente: Client;
const llamar = (args: Record<string, unknown>, name = 'comparativa_yoy') =>
  cliente.callTool({ name, arguments: args });

beforeEach(async () => {
  http.mockClear();
  vi.stubGlobal('fetch', http);
  servidor = new McpServer({ name: 'analisis', version: '1' });
  registrarAnalisisFinanciero(servidor);
  cliente = new Client({ name: 'prueba', version: '1' });
  const [ladoCliente, ladoServidor] = InMemoryTransport.createLinkedPair();
  await servidor.connect(ladoServidor);
  await cliente.connect(ladoCliente);
  await cliente.listTools();
});

afterEach(async () => {
  await cliente.close();
  await servidor.close();
  vi.unstubAllGlobals();
});

it('publica dos lecturas con salida tipada y los tres estados de cobertura', async () => {
  const { tools } = await cliente.listTools();
  expect(tools.map((t) => t.name)).toEqual([
    'comparativa_yoy',
    'pyg_comparable',
  ]);
  for (const t of tools) {
    expect(t.annotations?.readOnlyHint).toBe(true);
    expect(JSON.stringify(t.outputSchema)).toContain('sin_base_anterior');
  }
  const r = await llamar({
    ...corte,
    cuenta: '6291',
    grupo: '62',
    obra: id.toUpperCase(),
  });
  expect(r.structuredContent).toEqual({
    resultado: {
      ...corte,
      ejercicioAnterior: 2025,
      agrupacion: 'cuenta',
      criterio: 'natural',
      series: [serie('6291'), serie('6299')],
    },
  });
  expect(http.mock.calls[0][0]).toContain(
    `/analisis-financiero/yoy?ejercicio=2026&mes=2&cuenta=6291&grupo=62&obra=${id}`,
  );
  const s = serie('6291');
  expect(s.meses[0]).toMatchObject({
    estado: 'comparable',
    variacionCentimos: '9007199254740993',
    variacionBps: null,
  });
  expect(s.meses[1]).toMatchObject({
    estado: 'sin_base_anterior',
    variacionCentimos: null,
    variacionBps: null,
  });
  expect(s.ytd).toMatchObject({
    estado: 'parcial',
    mesesSinBaseAnterior: [2],
    variacionCentimos: null,
    variacionBps: null,
  });
});

it('filtra la clave tras agregar y no envía parámetros de cliente ni cabeceras de escritura', async () => {
  const r = await llamar({
    ejercicio: '2026',
    mes: '02',
    subcuenta: '6299',
    centro: id,
  });
  expect(r.structuredContent).toMatchObject({
    resultado: { series: [serie('6299')] },
  });
  expect(http.mock.calls[0][0]).toContain(
    `/yoy?ejercicio=2026&mes=2&agrupacion=629&centro=${id}`,
  );
  const pyg = await llamar(
    { ...corte, epigrafe: 'personal', grupo: '6' },
    'pyg_comparable',
  );
  expect(pyg.structuredContent).toMatchObject({
    resultado: { criterio: 'pyg', series: [serie('personal')] },
  });
  expect(http.mock.calls[1][0]).toContain(
    '/pyg?ejercicio=2026&mes=2&agrupacion=epigrafe&grupo=6',
  );
  expect(
    (await llamar({ ...corte, epigrafe: 'sinDatos' })).structuredContent,
  ).toMatchObject({ resultado: { series: [] } });
  for (const [, init] of http.mock.calls) {
    expect(init?.method ?? 'GET').toBe('GET');
    expect(init?.headers).toHaveProperty('X-Request-Id');
    expect(init?.headers).not.toHaveProperty('If-Match');
    expect(init?.headers).not.toHaveProperty('Idempotency-Key');
  }
});

it.each(['comparativa_yoy', 'pyg_comparable'])(
  'valida %s antes de HTTP y conserva errorCode incluso con tipos JSON incorrectos',
  async (nombre) => {
    for (const extra of [
      { ejercicio: undefined },
      { ejercicio: 1999 },
      { mes: 0 },
      { mes: 13 },
      { mes: 1.5 },
      { mes: true },
      { cuenta: 6291 },
      { grupo: '6%' },
      { centro: 'x' },
      { obra: id, centro: id },
      { cuenta: '7050', grupo: '6' },
      { agrupacion: '629', grupo: '63' },
      { epigrafe: ' ' },
      { epigrafe: 'personal', subcuenta: '6291' },
      { subcuenta: '6290' },
      { agrupacion: 'centro', subcuenta: '6291' },
      { cuenta: '6292', subcuenta: '6291' },
      { agrupacion: 'extrapolada' },
      { companyId: id },
      { company_id: id },
      { version: 1 },
    ]) {
      expect(
        await llamar({ ...corte, ...extra }, nombre),
        JSON.stringify(extra),
      ).toMatchObject({
        isError: true,
        structuredContent: {
          resultado: { errorCode: 'VALIDATION_ERROR', status: 400 },
        },
      });
    }
    expect(http).not.toHaveBeenCalled();
  },
);

it.each(['comparativa_yoy', 'pyg_comparable'])(
  'propaga en %s el problema RFC 7807 y la referencia de la API',
  async (nombre) => {
    http.mockResolvedValueOnce(
      Response.json(
        { detail: 'Sin permiso', errorCode: 'PERMISSION_DENIED' },
        {
          status: 403,
          headers: {
            'X-Request-Id': id,
            'Content-Type': 'application/problem+json',
          },
        },
      ),
    );
    expect(await llamar(corte, nombre)).toMatchObject({
      isError: true,
      structuredContent: {
        resultado: {
          status: 403,
          errorCode: 'PERMISSION_DENIED',
          correlationId: id,
        },
      },
    });
  },
);

it('rechaza una respuesta incompleta en vez de comunicar un saldo falso', async () => {
  http.mockResolvedValueOnce(Response.json({ ...corte, series: [{ ytd: 0 }] }));
  expect(await llamar(corte)).toMatchObject({
    isError: true,
    structuredContent: {
      resultado: { status: 502, errorCode: 'INVALID_API_RESPONSE' },
    },
  });
});

it('rechaza tasas con base cero y variaciones sin cobertura aunque el tipo sea válido', async () => {
  for (const periodo of ['baseCero', 'sinBase', 'parcial']) {
    const s = serie('6291');
    if (periodo === 'baseCero') s.meses[0].variacionBps = '0';
    if (periodo === 'sinBase') s.meses[1].variacionCentimos = '-1';
    if (periodo === 'parcial') s.ytd.variacionBps = '100';
    http.mockResolvedValueOnce(
      Response.json({
        ...corte,
        ejercicioAnterior: 2025,
        agrupacion: 'cuenta',
        criterio: 'natural',
        series: [s],
      }),
    );
    expect(await llamar(corte)).toMatchObject({
      isError: true,
      structuredContent: {
        resultado: { status: 502, errorCode: 'INVALID_API_RESPONSE' },
      },
    });
  }
});
