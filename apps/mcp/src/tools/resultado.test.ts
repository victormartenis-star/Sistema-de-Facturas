import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { calidadResultado, ebitdaRecurrente } from '@erp/shared';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { registrarResultado } from './resultado';

const id = 'a1111111-1111-4111-8111-111111111111';
const periodo = { ejercicio: 2026, mes: 3 };
const motivo = 'Motivo sintético de prueba';
const json = (d: unknown) =>
  JSON.parse(
    JSON.stringify(d, (_k, v: unknown) =>
      typeof v === 'bigint' ? v.toString() : v,
    ),
  );
const r = ebitdaRecurrente(
  [
    {
      codigo: '7050',
      netoDeudorCentimos: -9007199254740993n,
      recurrente: true,
    },
  ],
  [],
);
const ventana = json({
  ...r,
  calidad: calidadResultado({
    resultadoCentimos: r.resultadoCentimos,
    ebitdaRecurrenteCentimos: r.ebitdaRecurrenteCentimos,
    cajaGeneradaCentimos: 0n,
  }),
});
const ebitda = {
  moneda: 'EUR',
  ...periodo,
  delMes: ventana,
  acumulado: ventana,
  devengo: {
    estado: 'resultado_no_devengado',
    periodoCerrado: false,
    pendientes: [],
    faltanParametros: ['impuesto'],
    resultadoAjustadoEstimadoCentimos: null,
  },
};
const umbral = {
  moneda: 'EUR',
  ...periodo,
  cobertura: 'parcial',
  sinClasificar: ['6250'],
  ventasCentimos: '100',
  costesFijosCentimos: '0',
  costesVariablesCentimos: '0',
  margenContribucionCentimos: null,
  margenContribucionBps: null,
  umbralCentimos: null,
  margenSeguridadBps: null,
};
const ajuste = {
  id,
  version: 1,
  estado: 'propuesta',
  asientoId: id,
  asientoNumero: 1,
  asientoAnulado: false,
  fecha: '2026-03-10',
  apunteId: id,
  cuenta: '6250',
  concepto: null,
  importeCentimos: '9007199254740993',
  efectoCentimos: '9007199254740993',
  motivo,
  referencia: 'Expediente',
  propuestaPor: id,
  revisadaPor: null,
  fechaRevision: null,
  motivoRevision: null,
};
const documento = {
  id,
  ...periodo,
  estado: 'borrador',
  preparadoPor: id,
  revisadoPor: null,
  fechaRevision: null,
  motivoRevision: null,
  version: 1,
  lineas: [],
};
const preparacion = {
  ...periodo,
  amortizacion: { hasta: '2026-03', cuotas: 0, importe: 0, omitidos: [] },
  faltanParametros: [],
  documento,
};
const consultas: [string, string, Record<string, unknown>, unknown][] = [
  ['ebitda_recurrente', '/analisis-financiero/ebitda', periodo, ebitda],
  ['umbral_rentabilidad', '/analisis-financiero/umbral', periodo, umbral],
  [
    'listar_ajustes_ebitda',
    '/analisis-financiero/ajustes-ebitda',
    periodo,
    { moneda: 'EUR', ejercicio: 2026, ajustes: [ajuste] },
  ],
  [
    'devengos_mes',
    '/cierre-mensual/2026/3/devengos',
    periodo,
    {
      ...periodo,
      pendiente: { lineas: [], faltanParametros: [] },
      documentos: [documento],
    },
  ],
  [
    'parametros_devengo',
    '/cierre-mensual/parametros-devengo/2026',
    { ejercicio: 2026 },
    {
      id,
      ejercicio: 2026,
      tipoImpuestoBps: 1,
      pagasAnualCentimos: '0',
      norma: 'Norma sintética',
      actualizadoPor: id,
      actualizadoEn: '2026-01-01T00:00:00.000Z',
      version: 1,
    },
  ],
  [
    'metricas_cierre',
    '/cierre-mensual/metricas/2026',
    { ejercicio: 2026 },
    {
      moneda: 'EUR',
      ejercicio: 2026,
      meses: [{ mes: 1, estado: 'cerrado', diasLaborables: 4, reaperturas: 1 }],
    },
  ],
  [
    'alertas_cierre',
    '/cierre-mensual/alertas',
    periodo,
    {
      moneda: 'EUR',
      ...periodo,
      alertas: [
        {
          codigo: 'excepcion_firmada',
          severidad: 'info',
          detalle: 'Excepción',
          tareas: ['impuesto_devengado'],
        },
      ],
    },
  ],
];
const http = vi.fn(async (url: string, init?: RequestInit) => {
  const { pathname } = new URL(url);
  if (init?.method === 'PATCH')
    return Response.json(pathname.includes('devengos') ? documento : ajuste);
  if (init?.method === 'POST')
    return Response.json(pathname.includes('devengos') ? preparacion : ajuste);
  return Response.json(consultas.find((c) => c[1] === pathname)?.[3]);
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
  servidor = new McpServer({ name: 'resultado', version: '1' });
  registrarResultado(servidor);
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

it('publica once herramientas y solo cuatro escriben', async () => {
  const { tools } = await cliente.listTools();
  expect(tools).toHaveLength(11);
  expect(
    tools.filter((t) => !t.annotations?.readOnlyHint).map((t) => t.name),
  ).toEqual([
    'proponer_ajuste_ebitda',
    'preparar_devengos_mes',
    'decidir_ajuste_ebitda',
    'decidir_devengos_mes',
  ]);
});

it.each(consultas)(
  '%s valida antes de llamar y conserva los céntimos exactos',
  async (nombre, ruta, entrada, esperado) => {
    const r = await llamar(nombre, entrada);
    expect(r.isError).toBeFalsy();
    expect(r.structuredContent).toEqual({ resultado: esperado });
    expect(new URL(http.mock.calls[0][0]).pathname).toBe(ruta);
    expect(cabeceras()).not.toHaveProperty('If-Match');
    expect(cabeceras()).not.toHaveProperty('Idempotency-Key');
    for (const extra of [
      { ejercicio: 1999 },
      { ejercicio: '../x' },
      { companyId: id },
    ])
      expect(await llamar(nombre, { ...entrada, ...extra })).toMatchObject(
        problema(400, 'VALIDATION_ERROR'),
      );
    expect(http).toHaveBeenCalledTimes(1);
  },
);

it('no entrega un devengo ni un umbral contradictorios', async () => {
  http.mockResolvedValueOnce(
    Response.json({
      ...ebitda,
      devengo: { ...ebitda.devengo, estado: 'devengado' },
    }),
  );
  expect(await llamar('ebitda_recurrente', periodo)).toMatchObject(
    problema(502, 'INVALID_API_RESPONSE'),
  );
  http.mockResolvedValueOnce(Response.json({ ...umbral, umbralCentimos: '1' }));
  expect(await llamar('umbral_rentabilidad', periodo)).toMatchObject(
    problema(502, 'INVALID_API_RESPONSE'),
  );
});

it('propone y prepara con la clave recibida o una nueva, sin If-Match', async () => {
  const datos = {
    apunteId: id,
    importeCentimos: '100',
    motivo,
    referencia: 'Expediente',
  };
  await llamar('proponer_ajuste_ebitda', { ...datos, clave: 'k-1' });
  await llamar('preparar_devengos_mes', periodo);
  expect(cabeceras(0)['Idempotency-Key']).toBe('k-1');
  expect(cabeceras(1)['Idempotency-Key']).toMatch(/^[0-9a-f-]{36}$/);
  expect(cabeceras(0)).not.toHaveProperty('If-Match');
  expect(JSON.parse(http.mock.calls[0][1]!.body as string)).toEqual(datos);
  for (const extra of [
    { importeCentimos: 100 },
    { importeCentimos: '1.5' },
    { motivo: 'corto' },
    { clave: ' ' },
    { projectId: id },
  ])
    expect(
      await llamar('proponer_ajuste_ebitda', { ...datos, ...extra }),
    ).toMatchObject(problema(400, 'VALIDATION_ERROR'));
  expect(
    await llamar('preparar_devengos_mes', { ...periodo, mes: 13 }),
  ).toMatchObject(problema(400, 'VALIDATION_ERROR'));
  expect(http).toHaveBeenCalledTimes(2);
});

it.each(['decidir_ajuste_ebitda', 'decidir_devengos_mes'])(
  '%s envía If-Match solo con versión entera positiva',
  async (nombre) => {
    const datos = { id, estado: 'aprobada', version: 1, clave: 'k' };
    expect((await llamar(nombre, datos)).isError).toBeFalsy();
    expect(http.mock.calls[0][1]).toMatchObject({ method: 'PATCH' });
    expect(cabeceras()).toMatchObject({
      'If-Match': '"1"',
      'Idempotency-Key': 'k',
    });
    for (const version of [0, -1, 1.5, '1', null, undefined])
      expect(await llamar(nombre, { ...datos, version })).toMatchObject(
        problema(428, 'PRECONDITION_REQUIRED'),
      );
    for (const extra of [
      { id: '../x' },
      { estado: 'borrador' },
      { estado: 'anulada' },
      { estado: 'rechazada' },
    ])
      expect(await llamar(nombre, { ...datos, ...extra })).toMatchObject(
        problema(400, 'VALIDATION_ERROR'),
      );
    expect(http).toHaveBeenCalledTimes(1);
  },
);

it.each([
  [403, 'SOD_CONFLICT'],
  [409, 'VERSION_CONFLICT'],
  [409, 'MONTHLY_ACCRUAL_STALE'],
  [409, 'IDEMPOTENCY_KEY_REUSED'],
])('propaga %i %s con la referencia de la API', async (status, errorCode) => {
  http.mockResolvedValueOnce(
    Response.json(
      { detail: 'Rechazo', errorCode },
      { status, headers: { 'X-Request-Id': id } },
    ),
  );
  expect(
    await llamar('decidir_devengos_mes', {
      id,
      estado: 'aprobada',
      version: 1,
    }),
  ).toMatchObject({
    isError: true,
    structuredContent: { resultado: { status, errorCode, correlationId: id } },
  });
});
