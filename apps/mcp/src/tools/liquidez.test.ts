import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import {
  periodosMediosSaldos,
  periodosMediosTransaccional,
  pmpIcac,
  ratiosPgc,
  simularProntoPago,
} from '@erp/shared';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { registrarLiquidez } from './liquidez';

const id = 'a1111111-1111-4111-8111-111111111111';
const fecha = '2026-03-31';
const condiciones = {
  fechaPago: '2026-01-30',
  descuentoBps: 200,
  costeFinanciacionBps: 500,
};
const json = (d: unknown) =>
  JSON.parse(
    JSON.stringify(d, (_k, v: unknown) =>
      typeof v === 'bigint' ? v.toString() : v,
    ),
  );
const simulacion = json(
  simularProntoPago({
    nominalCentimos: 9007199254740993n,
    fechaPago: condiciones.fechaPago,
    fechaVencimiento: '2026-03-01',
    descuentoBps: 200n,
    costeFinanciacionBps: 500n,
  }),
);
const oferta = {
  id,
  moneda: 'EUR',
  version: 1,
  estado: 'propuesta',
  terceroId: id,
  facturaId: id,
  vencimientoId: id,
  creadaPor: id,
  revisadaPor: null,
  fechaRevision: null,
  nominalCentimos: '9007199254740993',
  fechaVencimiento: '2026-03-01',
  ...condiciones,
  simulacion,
};
const corte = { moneda: 'EUR', ejercicio: 2026, fecha };
const ratios = json({
  ...corte,
  analitico: false,
  aperturaPendiente: false,
  coberturaDoceMeses: 'sin_base',
  cuentas: [],
  ...ratiosPgc([
    { codigo: '5720', tipo: 'activo', netoDeudorCentimos: 300n },
    { codigo: '4000', tipo: 'pasivo', netoDeudorCentimos: -200n },
    { codigo: '1000', tipo: 'patrimonio', netoDeudorCentimos: -100n },
  ]),
});
const cartera = periodosMediosTransaccional([], {
  desde: '2026-01-01',
  corte: fecha,
});
const pagina = { pagina: 1, limite: 100, total: 0, datos: [] };
const { operaciones: _o, ...transaccional } = cartera;
const periodos = json({
  ...corte,
  desde: '2026-01-01',
  metodo: 'transaccional',
  pmcDias: null,
  pmpDias: null,
  transaccional,
  saldos: periodosMediosSaldos(cartera),
  pmpIcac: pmpIcac(cartera),
  detalle: pagina,
});
const tramos = {
  no_vencido: '0',
  d0_30: '0',
  d31_60: '0',
  d61_90: '0',
  mas_90: '12100',
};
const respuestas: Record<string, unknown> = {
  '/analisis-financiero/ratios': ratios,
  '/analisis-financiero/periodos-medios': periodos,
  '/analisis-financiero/ciclo-caja': {
    ...periodos,
    coberturaMayor: 'parcial',
    ciclo: null,
    nofCentimos: null,
  },
  '/analisis-financiero/morosidad': {
    ...corte,
    desde: '2026-01-01',
    cobertura: 'completa',
    excluidas: [],
    tramos,
    proveedores: [],
    subcontratas: [],
    detalle: pagina,
    pmpIcac: periodos.pmpIcac,
  },
  '/pronto-pago/simular': { moneda: 'EUR', ...simulacion },
};
const http = vi.fn(async (url: string, init?: RequestInit) => {
  const { pathname } = new URL(url);
  return Response.json(
    respuestas[pathname] ?? (init?.method ? oferta : [oferta]),
  );
});
let servidor: McpServer;
let cliente: Client;
const llamar = (name: string, args: Record<string, unknown> = {}) =>
  cliente.callTool({ name, arguments: args });
const cabeceras = (i = 0) =>
  http.mock.calls[i][1]?.headers as Record<string, string>;
const problema = (status: number, errorCode: string) => ({
  isError: true,
  structuredContent: { resultado: { status, errorCode } },
});

beforeEach(async () => {
  http.mockClear();
  vi.stubGlobal('fetch', http);
  servidor = new McpServer({ name: 'liquidez', version: '1' });
  registrarLiquidez(servidor);
  cliente = new Client({ name: 'prueba', version: '1' });
  const [a, b] = InMemoryTransport.createLinkedPair();
  await servidor.connect(b);
  await cliente.connect(a);
  await cliente.listTools();
});
afterEach(async () => {
  await cliente.close();
  await servidor.close();
  vi.unstubAllGlobals();
});

it('publica ocho herramientas y solo marca como escritura crear y decidir', async () => {
  const { tools } = await cliente.listTools();
  expect(
    tools.filter((t) => !t.annotations?.readOnlyHint).map((t) => t.name),
  ).toEqual(['crear_oferta_pronto_pago', 'decidir_oferta_pronto_pago']);
  expect(tools).toHaveLength(8);
});

it.each([
  ['ratios_liquidez', 'ratios'],
  ['periodos_medios_pago', 'periodos-medios'],
  ['ciclo_caja', 'ciclo-caja'],
  ['morosidad_proveedores', 'morosidad'],
])(
  '%s consulta con filtros normalizados y sin cabeceras de escritura',
  async (nombre, ruta) => {
    const r = await llamar(nombre, {
      fecha,
      obra: id.toUpperCase(),
      terceroId: id,
    });
    expect(r.isError).toBeFalsy();
    const p = `/analisis-financiero/${ruta}`;
    expect(r.structuredContent).toEqual({ resultado: respuestas[p] });
    const url = new URL(http.mock.calls[0][0]);
    expect(url.pathname).toBe(p);
    expect(url.searchParams.has('desde')).toBe(ruta !== 'ratios');
    expect(url.searchParams.get('obra')).toBe(id);
    expect(url.searchParams.get('fecha')).toBe(fecha);
    expect(cabeceras()).toHaveProperty('X-Request-Id');
    expect(cabeceras()).not.toHaveProperty('If-Match');
    expect(cabeceras()).not.toHaveProperty('Idempotency-Key');
    http.mockClear();
    for (const extra of [
      { fecha: undefined },
      { fecha: '31/03/2026' },
      { fecha: 20260331 },
      { ejercicio: 2025 },
      { ejercicio: 'x' },
      { obra: id, centro: id },
      { terceroId: 'x' },
      { companyId: id },
    ])
      expect(
        await llamar(nombre, { fecha, ...extra }),
        JSON.stringify(extra),
      ).toMatchObject(problema(400, 'VALIDATION_ERROR'));
    expect(http).not.toHaveBeenCalled();
  },
);

it('no entrega ratios ni PMP legal que contradigan la cobertura', async () => {
  http.mockResolvedValueOnce(
    Response.json({ ...ratios, cobertura: 'parcial' }),
  );
  expect(await llamar('ratios_liquidez', { fecha })).toMatchObject(
    problema(502, 'INVALID_API_RESPONSE'),
  );
  http.mockResolvedValueOnce(
    Response.json({
      ...periodos,
      pmpIcac: { ...periodos.pmpIcac, cobertura: 'parcial', pmpDias: '12' },
    }),
  );
  expect(await llamar('periodos_medios_pago', { fecha })).toMatchObject(
    problema(502, 'INVALID_API_RESPONSE'),
  );
});

it('simula con céntimos por encima de la precisión de number y sin clave', async () => {
  const datos = {
    ...condiciones,
    nominalCentimos: '9007199254740993',
    fechaVencimiento: '2026-03-01',
  };
  const r = await llamar('simular_pronto_pago', datos);
  expect(r.structuredContent).toEqual({
    resultado: { moneda: 'EUR', ...simulacion },
  });
  expect(JSON.parse(http.mock.calls[0][1]!.body as string)).toEqual(datos);
  expect(cabeceras()).not.toHaveProperty('Idempotency-Key');
  for (const extra of [
    { nominalCentimos: 100 },
    { nominalCentimos: '1.5' },
    { descuentoBps: 2.5 },
    { fechaPago: '2026-03-01' },
  ])
    expect(
      await llamar('simular_pronto_pago', { ...datos, ...extra }),
    ).toMatchObject(problema(400, 'VALIDATION_ERROR'));
  expect(http).toHaveBeenCalledTimes(1);
});

it('lista en items y crea con la clave recibida o una nueva', async () => {
  expect(
    (await llamar('listar_ofertas_pronto_pago', { estado: 'propuesta' }))
      .structuredContent,
  ).toEqual({ resultado: { items: [oferta] } });
  expect(http.mock.calls[0][0]).toContain(
    '/pronto-pago/ofertas?estado=propuesta',
  );
  const datos = { vencimientoId: id, ...condiciones };
  await llamar('crear_oferta_pronto_pago', { ...datos, clave: 'intento-1' });
  await llamar('crear_oferta_pronto_pago', datos);
  expect(cabeceras(1)['Idempotency-Key']).toBe('intento-1');
  expect(cabeceras(2)['Idempotency-Key']).toMatch(/^[0-9a-f-]{36}$/);
  expect(JSON.parse(http.mock.calls[1][1]!.body as string)).toEqual(datos);
  expect(cabeceras(1)).not.toHaveProperty('If-Match');
  for (const extra of [{ clave: ' ' }, { clave: 3 }, { nominalCentimos: '1' }])
    expect(
      await llamar('crear_oferta_pronto_pago', { ...datos, ...extra }),
    ).toMatchObject(problema(400, 'VALIDATION_ERROR'));
  expect(http).toHaveBeenCalledTimes(3);
});

it('decide con If-Match solo si la versión es un entero positivo', async () => {
  const datos = { ofertaId: id, estado: 'aceptada', version: 1, clave: 'k' };
  await llamar('decidir_oferta_pronto_pago', datos);
  expect(http.mock.calls[0][1]).toMatchObject({ method: 'PATCH' });
  expect(cabeceras()).toMatchObject({
    'If-Match': '"1"',
    'Idempotency-Key': 'k',
  });
  expect(JSON.parse(http.mock.calls[0][1]!.body as string)).toEqual({
    estado: 'aceptada',
  });
  for (const version of [0, -1, 1.5, '1', null, undefined])
    expect(
      await llamar('decidir_oferta_pronto_pago', { ...datos, version }),
      String(version),
    ).toMatchObject(problema(428, 'PRECONDITION_REQUIRED'));
  for (const extra of [
    { ofertaId: '../pactos' },
    { estado: 'propuesta' },
    { companyId: id },
  ])
    expect(
      await llamar('decidir_oferta_pronto_pago', { ...datos, ...extra }),
    ).toMatchObject(problema(400, 'VALIDATION_ERROR'));
  expect(http).toHaveBeenCalledTimes(1);
});

it.each([
  [403, 'SOD_CONFLICT'],
  [409, 'VERSION_CONFLICT'],
  [409, 'IDEMPOTENCY_KEY_REUSED'],
])('propaga %i %s con la referencia de la API', async (status, errorCode) => {
  http.mockResolvedValueOnce(
    Response.json(
      { detail: 'Rechazo', errorCode },
      { status, headers: { 'X-Request-Id': id } },
    ),
  );
  expect(
    await llamar('decidir_oferta_pronto_pago', {
      ofertaId: id,
      estado: 'aceptada',
      version: 1,
    }),
  ).toMatchObject({
    isError: true,
    structuredContent: {
      resultado: { status, errorCode, correlationId: id },
    },
  });
});
