import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { SIN_DECISIONES, casillas200, liquidarSociedades } from '@erp/shared';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { registrarSociedades } from './sociedades';

const id = 'a1111111-1111-4111-8111-111111111111';
const motivo = 'Motivo sintético de prueba';
const huella = 'a'.repeat(64);
const json = (d: unknown) =>
  JSON.parse(
    JSON.stringify(d, (_k, v: unknown) =>
      typeof v === 'bigint' ? v.toString() : v,
    ),
  );
const parametrosEntrada = {
  tramos: [{ hastaCentimos: null, tipoBps: 2500 }],
  tipoDiferidoBps: 2500,
  binLimiteBps: 7000,
  binMinimoCentimos: '1',
  deduccionesLimiteBps: 2500,
  capitalizacionBps: 2000,
  capitalizacionLimiteBps: 2000,
  capitalizacionAniosMantenimiento: 3,
  capitalizacionAniosPendiente: 2,
  nivelacionBps: 1000,
  nivelacionMaximoCentimos: '1',
  nivelacionAnios: 5,
  umbralReducidaDimensionCentimos: '1',
  cifraNegociosAnteriorCentimos: null,
  umbralFraccionadoBaseCentimos: '1',
  fraccionadoOpcionBase: false,
  fraccionadoCuotaBps: 1800,
  fraccionadoBaseBps: 1700,
  umbralFraccionadoMinimoCentimos: '1',
  fraccionadoMinimoBps: 2300,
  cuotaReferencia1PCentimos: null,
  cuotaReferenciaRestoCentimos: null,
  calendario: [{ modelo: '202', periodo: '1P', limite: '2025-04-20' }],
  norma: 'Norma sintética',
};
const parametros = {
  id,
  ejercicio: 2025,
  ...parametrosEntrada,
  actualizadoPor: id,
  actualizadoEn: '2025-01-01T00:00:00.000Z',
  version: 1,
};
// Por encima de 2^53: no puede pasar por number.
const l = liquidarSociedades({
  ejercicio: 2025,
  resultadoAntesImpuestosCentimos: 900719925474099300n,
  ajustes: [],
  saldos: [],
  parametros: {
    tramos: [{ hastaCentimos: null, tipoBps: 2500n }],
    tipoDiferidoBps: 2500n,
    binLimiteBps: 7000n,
    binMinimoCentimos: 1n,
    deduccionesLimiteBps: 2500n,
    capitalizacionBps: 2000n,
    capitalizacionLimiteBps: 2000n,
    capitalizacionAniosMantenimiento: 3,
    capitalizacionAniosPendiente: 2,
    nivelacionBps: 1000n,
    nivelacionMaximoCentimos: 1n,
    nivelacionAnios: 5,
    umbralReducidaDimensionCentimos: 1n,
    cifraNegociosAnteriorCentimos: null,
  },
  decisiones: SIN_DECISIONES,
  retencionesCentimos: 0n,
  fraccionadosCentimos: 0n,
});
const liquidacion = json(l);
const modelo = {
  id,
  modelo: '200',
  ejercicio: 2025,
  periodo: '2025',
  estado: 'revisado',
  huella,
  importeCentimos: '100',
  asientoId: id,
  cerradoPor: id,
  cerradoEn: '2026-01-10T00:00:00.000Z',
  presentadoPor: null,
  fechaPresentacion: null,
  justificante: null,
  asientoPagoId: null,
  motivoAnulacion: null,
  version: 1,
};
const ajusteEntrada = {
  fecha: '2025-12-31',
  clase: 'permanente',
  importeCentimos: '-100',
  saldoId: null,
  motivo,
  referencia: 'Documento sintético',
};
const ajuste = {
  id,
  ...ajusteEntrada,
  estado: 'propuesta',
  creadoPor: id,
  decididoPor: null,
  motivoDecision: null,
  version: 1,
};
const saldoEntrada = {
  clase: 'base_negativa',
  ejercicioOrigen: 2023,
  ejercicioLimite: null,
  importeCentimos: '1000',
  diferidoCentimos: '0',
  descripcion: 'Saldo sintético',
};
const saldo = {
  id,
  ...saldoEntrada,
  modeloId: null,
  estado: 'activa',
  motivoAnulacion: null,
  version: 1,
};
const m200 = {
  huella,
  borrador: {
    modelo: '200',
    ejercicio: 2025,
    norma: 'Norma sintética',
    tramos: parametros.tramos,
    decisiones: json(SIN_DECISIONES),
    liquidacion,
    casillas: json(casillas200(l, {})),
    contabilidad: { devengadoCentimos: '0', pagosACuenta: [] },
    avisos: [],
  },
  asiento: [{ cuenta: '4752', importeCentimos: '-9007199254740993' }],
  declaracion: { ...modelo, desfasada: false },
};

type Caso = [string, string, Record<string, unknown>, unknown];
const consultas: Caso[] = [
  [
    'estado_sociedades',
    '/fiscal/2025/sociedades',
    { ejercicio: 2025 },
    {
      ejercicio: 2025,
      modelos: [
        {
          modelo: '202',
          periodo: '1P',
          terminado: true,
          limite: null,
          diasRestantes: null,
          estado: 'sin_preparar',
          importeCentimos: null,
          pagado: false,
          desfasado: false,
          insuficienteCentimos: '0',
        },
      ],
      alertas: [
        {
          codigo: 'sin_fecha_limite',
          severidad: 'info',
          detalle: 'Detalle',
          referencias: ['202 · 1P'],
        },
      ],
    },
  ],
  [
    'parametros_sociedades',
    '/fiscal/parametros/2025',
    { ejercicio: 2025 },
    parametros,
  ],
  [
    'ajustes_sociedades',
    '/fiscal/ajustes',
    { ejercicio: 2025 },
    { ejercicio: 2025, ajustes: [ajuste] },
  ],
  [
    'reservas_sociedades',
    '/fiscal/reservas',
    {},
    {
      saldos: [
        { ...saldo, pendienteCentimos: '1000', diferidoPendienteCentimos: '0' },
      ],
      reversionNivelacion: [{ ejercicio: 2028, importeCentimos: '1' }],
    },
  ],
  [
    'conciliacion_sociedades',
    '/fiscal/2025/conciliacion',
    { ejercicio: 2025, mes: 3 },
    {
      ejercicio: 2025,
      mes: 3,
      norma: 'Norma sintética',
      liquidacion,
      ajustesSinDecidir: 0,
      devengo: {
        provisionCentimos: '9007199254740993',
        contabilizadoCentimos: '0',
        pendienteCentimos: '9007199254740993',
      },
    },
  ],
  [
    'modelo_200',
    '/fiscal/2025/modelo-200',
    { ejercicio: 2025, nivelacionCentimos: '5', activarCreditos: true },
    m200,
  ],
  [
    'pagos_fraccionados_202',
    '/fiscal/2025/pagos-fraccionados',
    { ejercicio: 2025 },
    {
      ejercicio: 2025,
      periodos: [
        {
          periodo: '1P',
          terminado: true,
          huella,
          borrador: {
            modelo: '202',
            ejercicio: 2025,
            periodo: '1P',
            hastaMes: 3,
            norma: 'Norma sintética',
            modalidad: 'cuota',
            anteriores: [],
            importeCentimos: '0',
            avisos: [],
          },
          declaracion: null,
          insuficienteCentimos: '0',
        },
      ],
    },
  ],
];
const simulacion = {
  ejercicio: 2025,
  referencia: liquidacion,
  simulacion: liquidacion,
  ahorroCuotaCentimos: '0',
};
const http = vi.fn(async (url: string, init?: RequestInit) => {
  const { pathname } = new URL(url);
  if (!init?.method || init.method === 'GET')
    return Response.json(consultas.find((c) => c[1] === pathname)?.[3]);
  if (pathname.endsWith('/simulador')) return Response.json(simulacion);
  if (pathname.includes('/parametros/')) return Response.json(parametros);
  if (pathname.includes('/ajustes')) return Response.json(ajuste);
  return Response.json(pathname.includes('/reservas') ? saldo : modelo);
});
let servidor: McpServer;
let cliente: Client;
const llamar = (name: string, args: Record<string, unknown> = {}) =>
  cliente.callTool({ name, arguments: args });
const cabeceras = (i = 0) =>
  http.mock.calls[i][1]?.headers as Record<string, string>;
const cuerpo = (i = 0) => JSON.parse(http.mock.calls[i][1]!.body as string);
const rutas = () => http.mock.calls.map((c) => new URL(c[0]).pathname);
const problema = (status: number, errorCode: string) => ({
  isError: true,
  structuredContent: { resultado: { status, errorCode } },
});
const INVALIDO = problema(400, 'VALIDATION_ERROR');
const SIN_VERSION = problema(428, 'PRECONDITION_REQUIRED');

beforeEach(async () => {
  http.mockClear();
  vi.stubGlobal('fetch', http);
  servidor = new McpServer({ name: 'sociedades', version: '1' });
  registrarSociedades(servidor);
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

it('publica dieciocho herramientas y solo diez escriben', async () => {
  const { tools } = await cliente.listTools();
  expect(tools).toHaveLength(18);
  expect(
    tools.filter((t) => !t.annotations?.readOnlyHint).map((t) => t.name),
  ).toEqual([
    'fijar_parametros_sociedades',
    'proponer_ajuste_sociedades',
    'registrar_reserva_sociedades',
    'cerrar_modelo_200',
    'cerrar_pago_fraccionado_202',
    'decidir_ajuste_sociedades',
    'anular_reserva_sociedades',
    'presentar_modelo_sociedades',
    'reabrir_modelo_sociedades',
    'pagar_modelo_sociedades',
  ]);
});

it.each(consultas)(
  '%s valida antes de llamar y conserva los céntimos exactos',
  async (nombre, ruta, entrada, esperado) => {
    const r = await llamar(nombre, entrada);
    expect(r.isError).toBeFalsy();
    expect(r.structuredContent).toEqual({ resultado: esperado });
    expect(rutas()).toEqual([ruta]);
    expect(cabeceras()).not.toHaveProperty('Idempotency-Key');
    const invalidas = Object.keys(entrada).map((k) => ({ [k]: '../x' }));
    for (const extra of [...invalidas, { companyId: id }])
      expect(await llamar(nombre, { ...entrada, ...extra })).toMatchObject(
        INVALIDO,
      );
    expect(http).toHaveBeenCalledTimes(1);
  },
);

it('las decisiones del 200 viajan en la consulta y rechaza una respuesta incoherente', async () => {
  await llamar('modelo_200', {
    ejercicio: 2025,
    nivelacionCentimos: '5',
    activarCreditos: true,
  });
  expect(
    Object.fromEntries(new URL(http.mock.calls[0][0]).searchParams),
  ).toEqual({
    incrementoFondosPropiosCentimos: '0',
    nivelacionCentimos: '5',
    bonificacionesCentimos: '0',
    activarCreditos: 'true',
  });
  http.mockResolvedValueOnce(
    Response.json({
      ...m200,
      declaracion: { ...m200.declaracion, estado: 'presentado' },
    }),
  );
  expect(await llamar('modelo_200', { ejercicio: 2025 })).toMatchObject(
    problema(502, 'INVALID_API_RESPONSE'),
  );
});

it('simula sin clave de idempotencia', async () => {
  const entrada = { ejercicio: 2025, nivelacionCentimos: '5' };
  const r = await llamar('simular_sociedades', entrada);
  expect(r.structuredContent).toEqual({ resultado: simulacion });
  expect(cabeceras()).not.toHaveProperty('Idempotency-Key');
  expect(
    await llamar('simular_sociedades', {
      ...entrada,
      nivelacionCentimos: '1.5',
    }),
  ).toMatchObject(INVALIDO);
});

it('fija parámetros: sin versión la primera vez y con If-Match después', async () => {
  const nombre = 'fijar_parametros_sociedades';
  const alta = { ejercicio: 2025, ...parametrosEntrada, clave: 'k' };
  expect((await llamar(nombre, alta)).isError).toBeFalsy();
  expect(http.mock.calls[0][1]).toMatchObject({ method: 'PUT' });
  expect(cabeceras(0)).toMatchObject({ 'Idempotency-Key': 'k' });
  expect(cabeceras(0)).not.toHaveProperty('If-Match');
  expect(cuerpo(0)).toEqual(parametrosEntrada);
  await llamar(nombre, { ...alta, version: 1 });
  expect(cabeceras(1)['If-Match']).toBe('"1"');
  expect(await llamar(nombre, { ...alta, version: 0 })).toMatchObject(
    SIN_VERSION,
  );
  for (const extra of [
    { norma: '' },
    { tramos: [] },
    { tipoDiferidoBps: 25.5 },
    { companyId: id },
  ])
    expect(await llamar(nombre, { ...alta, ...extra })).toMatchObject(INVALIDO);
  expect(http).toHaveBeenCalledTimes(2);
});

it('propone, registra, decide y anula con su clave y su versión', async () => {
  await llamar('proponer_ajuste_sociedades', { ...ajusteEntrada, clave: 'k' });
  expect(cuerpo(0)).toEqual(ajusteEntrada);
  expect(cabeceras(0)['Idempotency-Key']).toBe('k');
  await llamar('registrar_reserva_sociedades', saldoEntrada);
  expect(cuerpo(1)).toEqual(saldoEntrada);
  expect(cabeceras(1)['Idempotency-Key']).toMatch(/^[0-9a-f-]{36}$/);
  for (const [nombre, datos] of [
    ['decidir_ajuste_sociedades', { estado: 'aprobada' }],
    ['anular_reserva_sociedades', { motivo }],
  ] as const) {
    http.mockClear();
    const entrada = { id, version: 3, ...datos };
    expect((await llamar(nombre, entrada)).isError).toBeFalsy();
    expect(http.mock.calls[0][1]).toMatchObject({ method: 'PATCH' });
    expect(cabeceras(0)['If-Match']).toBe('"3"');
    expect(cuerpo(0)).toEqual(datos);
    expect(await llamar(nombre, { ...entrada, id: '../x' })).toMatchObject(
      INVALIDO,
    );
    expect(await llamar(nombre, { ...entrada, version: 0 })).toMatchObject(
      SIN_VERSION,
    );
  }
  expect(
    await llamar('decidir_ajuste_sociedades', {
      id,
      version: 1,
      estado: 'rechazada',
    }),
  ).toMatchObject(INVALIDO);
});

it('cierra el 200 y un 202 con su huella', async () => {
  await llamar('cerrar_modelo_200', { ejercicio: 2025, huella });
  const pago = { ejercicio: 2025, periodo: '2P', huella };
  await llamar('cerrar_pago_fraccionado_202', pago);
  expect(rutas()).toEqual([
    '/fiscal/2025/modelo-200/cerrar',
    '/fiscal/2025/pagos-fraccionados/2P/cerrar',
  ]);
  expect(cuerpo(0)).toMatchObject({ huella, nivelacionCentimos: '0' });
  expect(cuerpo(1)).toEqual({ huella });
  for (const mal of [{ huella: 'x' }, { periodo: '4P' }, { otro: 1 }])
    expect(
      await llamar('cerrar_pago_fraccionado_202', { ...pago, ...mal }),
    ).toMatchObject(INVALIDO);
});

it.each([
  [
    'presentar_modelo_sociedades',
    'presentado',
    { justificante: 'JUST', fecha: '2026-07-20' },
  ],
  ['reabrir_modelo_sociedades', 'reabrir', { motivo }],
  ['pagar_modelo_sociedades', 'pago', { fecha: '2026-07-20', cuenta: '5720' }],
] as const)(
  '%s elige la ruta del modelo y exige versión',
  async (nombre, paso, datos) => {
    const e200 = { ejercicio: 2025, modelo: '200', version: 2, ...datos };
    const e202 = { ...e200, modelo: '202', periodo: '1P' };
    expect((await llamar(nombre, e200)).isError).toBeFalsy();
    expect((await llamar(nombre, e202)).isError).toBeFalsy();
    expect(rutas()).toEqual([
      `/fiscal/2025/modelo-200/${paso}`,
      `/fiscal/2025/pagos-fraccionados/1P/${paso}`,
    ]);
    expect(cabeceras(0)['If-Match']).toBe('"2"');
    expect(cuerpo(0)).toEqual(datos);
    for (const mal of [
      { ...e202, periodo: undefined },
      { ...e200, periodo: '1P' },
      { ...e200, modelo: '303' },
    ])
      expect(await llamar(nombre, mal)).toMatchObject(INVALIDO);
    expect(await llamar(nombre, { ...e200, version: 0 })).toMatchObject(
      SIN_VERSION,
    );
    expect(http).toHaveBeenCalledTimes(2);
  },
);
