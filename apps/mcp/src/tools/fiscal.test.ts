import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { borrador303, casillas303, libroRegistroIva } from '@erp/shared';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { registrarFiscal } from './fiscal';

const id = 'a1111111-1111-4111-8111-111111111111';
const otra = 'a2222222-2222-4222-8222-222222222222';
const motivo = 'Motivo sintético de prueba';
const huella = 'a'.repeat(64);
const json = (d: unknown) =>
  JSON.parse(
    JSON.stringify(d, (_k, v: unknown) =>
      typeof v === 'bigint' ? v.toString() : v,
    ),
  );
const rango = {
  periodo: '2026-T1',
  desde: '2026-01-01',
  hasta: '2026-03-31',
};
const libro = libroRegistroIva(
  [
    {
      facturaId: id,
      numero: 'S-1',
      clase: 'venta',
      terceroId: id,
      nif: 'B00000000',
      nombre: 'Tercero sintético',
      fechaExpedicion: '2026-02-10',
      fechaOperacion: null,
      fechaRegistro: null,
      tratamiento: null,
      isp: false,
      rectificativa: false,
      bienInversion: false,
      // Por encima de 2^53: no puede pasar por number.
      baseCentimos: 900719925474099300n,
      cuotaCentimos: 189151184349560853n,
      garantiaCentimos: 0n,
      irpfCentimos: 0n,
      lineas: [{ baseCentimos: 900719925474099300n, tipoBps: 2100n }],
    },
  ],
  rango,
);
const b303 = borrador303({
  libro,
  prorrataBps: 10_000n,
  pendienteCentimos: 0n,
  solicitaDevolucion: false,
});
const borrador = json({
  modelo: '303',
  ...rango,
  regimen: {
    version: 1,
    regimen: 'pyme',
    sii: false,
    prorrataBps: '10000',
    norma: 'Norma sintética',
  },
  avisos: [],
  datos: { ...b303, casillas: casillas303(b303) },
});
const declaracion = {
  id,
  modelo: '303',
  ...rango,
  secuencia: 1,
  rectificaId: null,
  estado: 'revisado',
  huella,
  importeCentimos: '100',
  motivoReapertura: null,
  motivoDescuadre: null,
  cerradoPor: id,
  cerradoEn: '2026-04-01T00:00:00.000Z',
  asientoLiquidacionId: id,
  presentadoPor: null,
  fechaPresentacion: null,
  justificante: null,
  asientoPagoId: null,
  version: 1,
};
const regimenEntrada = {
  regimen: 'pyme',
  sii: false,
  devolucionMensual: false,
  prorrataBps: 10_000,
  prorrataDefinitivaBps: null,
  compensacionInicialCentimos: '0',
  umbralGranEmpresaCentimos: '1',
  volumenAnteriorCentimos: null,
  umbral347Centimos: '1',
  siiDiasHabiles: 4,
  siiDiaTope: 15,
  festivos: [],
  calendario: [{ modelo: '303', periodo: '2026-T1', limite: '2026-04-20' }],
  norma: 'Norma sintética',
};
const regimen = {
  id,
  ejercicio: 2026,
  ...regimenEntrada,
  periodicidadIva: 'trimestral',
  periodicidadRetenciones: 'trimestral',
  regimenPorVolumen: null,
  actualizadoPor: id,
  actualizadoEn: '2026-01-01T00:00:00.000Z',
  version: 1,
};
const facturaFiscal = {
  facturaId: id,
  numero: 'S-1',
  clase: 'venta',
  declarado: false,
  tratamiento: 'sujeto',
  fechaOperacion: null,
  fechaRegistro: null,
  bienInversion: false,
  fechaIva: '2026-02-10',
  incoherencia: null,
  version: null,
};
const retencionEntrada = {
  modelo: '111',
  clave: 'profesional',
  fecha: '2026-02-10',
  facturaId: null,
  terceroId: id,
  perceptores: 1,
  baseCentimos: '10000',
  retencionCentimos: '1500',
  referencia: 'Recibo sintético',
};
const retencion = {
  id,
  ...retencionEntrada,
  estado: 'activa',
  motivoAnulacion: null,
  version: 1,
};
const par = {
  libro: { baseCentimos: '0', cuotaCentimos: '0' },
  sii: { baseCentimos: '0', cuotaCentimos: '0' },
};
const totales = {
  facturas: 0,
  baseCentimos: '0',
  cuotaCentimos: '0',
  autoliquidadaCentimos: '0',
};

type Caso = [string, string, Record<string, unknown>, unknown];
const consultas: Caso[] = [
  [
    'alertas_fiscales',
    '/fiscal/alertas',
    { ejercicio: 2026 },
    {
      ejercicio: 2026,
      alertas: [
        {
          codigo: 'iva_no_cuadra',
          severidad: 'aviso',
          detalle: 'Detalle',
          referencias: ['2026-T1'],
        },
      ],
    },
  ],
  [
    'calendario_fiscal',
    '/fiscal/calendario/2026',
    { ejercicio: 2026 },
    {
      ejercicio: 2026,
      vencimientos: [
        {
          modelo: '303',
          periodo: '2026-T1',
          limite: null,
          estado: 'sin_preparar',
          rectificativa: false,
          diasRestantes: null,
          vencido: false,
        },
      ],
    },
  ],
  ['regimen_fiscal', '/fiscal/regimen/2026', { ejercicio: 2026 }, regimen],
  [
    'libros_iva',
    '/fiscal/iva/libros',
    { periodo: '2026-T1' },
    {
      ...rango,
      totales: { expedidas: totales, recibidas: totales },
      anotaciones: json(libro),
    },
  ],
  [
    'modelo_fiscal',
    '/fiscal/modelos/303/2026-T1',
    { modelo: '303', periodo: '2026-T1' },
    { huella, borrador, declaraciones: [declaracion] },
  ],
  [
    'estado_sii',
    '/fiscal/sii/estado',
    { periodo: '2026-M01' },
    {
      periodo: '2026-M01',
      aplica: false,
      resumen: {},
      fueraDePlazo: 0,
      cuadre: { emitidas: par, recibidas: par, cuadra: true },
      facturas: [],
    },
  ],
  [
    'conciliacion_fiscal',
    '/fiscal/conciliacion',
    { periodo: '2026-T1' },
    {
      ...rango,
      filas: [
        {
          cuenta: '477',
          fiscalCentimos: '-9007199254740993',
          contableCentimos: '0',
          diferenciaCentimos: '9007199254740993',
        },
      ],
      cuadra: false,
    },
  ],
  [
    'retenciones_irpf',
    '/fiscal/retenciones',
    { ejercicio: 2026 },
    { ejercicio: 2026, retenciones: [retencion] },
  ],
  ['datos_fiscales_factura', `/fiscal/facturas/${id}`, { id }, facturaFiscal],
];
const http = vi.fn(async (url: string, init?: RequestInit) => {
  const { pathname } = new URL(url);
  if (!init?.method || init.method === 'GET')
    return Response.json(consultas.find((c) => c[1] === pathname)?.[3]);
  if (pathname.includes('/modelos/')) return Response.json(declaracion);
  if (pathname.includes('/regimen/')) return Response.json(regimen);
  return Response.json(
    pathname.includes('/facturas/') ? facturaFiscal : retencion,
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
  servidor = new McpServer({ name: 'fiscal', version: '1' });
  registrarFiscal(servidor);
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

it('publica dieciocho herramientas y solo ocho escriben', async () => {
  const { tools } = await cliente.listTools();
  expect(tools).toHaveLength(18);
  expect(
    tools.filter((t) => !t.annotations?.readOnlyHint).map((t) => t.name),
  ).toEqual([
    'fijar_regimen_fiscal',
    'guardar_datos_fiscales_factura',
    'registrar_retencion_irpf',
    'anular_retencion_irpf',
    'cerrar_modelo_fiscal',
    'presentar_modelo_fiscal',
    'reabrir_modelo_fiscal',
    'pagar_modelo_fiscal',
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
    const invalidas = Object.keys(entrada).map((k) => ({ [k]: '../x' }));
    for (const extra of [...invalidas, { companyId: id }])
      expect(await llamar(nombre, { ...entrada, ...extra })).toMatchObject(
        problema(400, 'VALIDATION_ERROR'),
      );
    expect(http).toHaveBeenCalledTimes(1);
  },
);

it('el borrador no arrastra el libro y la devolución viaja en la consulta', async () => {
  http.mockResolvedValueOnce(
    Response.json({
      huella,
      borrador: { ...borrador, datos: { ...borrador.datos, libro: [1] } },
      declaraciones: [],
    }),
  );
  const r = await llamar('modelo_fiscal', {
    modelo: '303',
    periodo: '2026-T4',
    devolucion: true,
  });
  expect(new URL(http.mock.calls[0][0]).search).toBe('?devolucion=true');
  expect(r.structuredContent).toEqual({
    resultado: { huella, borrador, declaraciones: [] },
  });
});

it('lee el contenido congelado y rechaza respuestas contradictorias', async () => {
  http.mockResolvedValueOnce(
    Response.json({ ...declaracion, contenido: JSON.stringify(borrador) }),
  );
  expect(
    (await llamar('declaracion_fiscal', { id })).structuredContent,
  ).toEqual({ resultado: { ...declaracion, borrador } });
  for (const malo of [
    { ...declaracion, contenido: '{' },
    { ...declaracion, contenido: '{}' },
    { ...declaracion, estado: 'presentado', contenido: null },
  ]) {
    http.mockResolvedValueOnce(Response.json(malo));
    expect(await llamar('declaracion_fiscal', { id })).toMatchObject(
      problema(502, 'INVALID_API_RESPONSE'),
    );
  }
});

it('fija el régimen: sin versión la primera vez y con If-Match después', async () => {
  const alta = { ejercicio: 2026, ...regimenEntrada, clave: 'k' };
  expect((await llamar('fijar_regimen_fiscal', alta)).isError).toBeFalsy();
  expect(http.mock.calls[0][1]).toMatchObject({ method: 'PUT' });
  expect(cabeceras(0)).toMatchObject({ 'Idempotency-Key': 'k' });
  expect(cabeceras(0)).not.toHaveProperty('If-Match');
  expect(JSON.parse(http.mock.calls[0][1]!.body as string)).toEqual(
    regimenEntrada,
  );
  await llamar('fijar_regimen_fiscal', { ...alta, version: 1 });
  expect(cabeceras(1)['If-Match']).toBe('"1"');
  expect(
    await llamar('fijar_regimen_fiscal', { ...alta, version: 0 }),
  ).toMatchObject(problema(428, 'PRECONDITION_REQUIRED'));
  for (const extra of [
    { norma: '' },
    { umbral347Centimos: 1 },
    { prorrataBps: 1.5 },
    { devolucionMensual: true },
    { companyId: otra },
  ])
    expect(
      await llamar('fijar_regimen_fiscal', { ...alta, ...extra }),
    ).toMatchObject(problema(400, 'VALIDATION_ERROR'));
  expect(http).toHaveBeenCalledTimes(2);
});

it('registra y anula retenciones, y guarda los datos de una factura', async () => {
  await llamar('registrar_retencion_irpf', {
    ...retencionEntrada,
    claveIdempotencia: 'k',
  });
  expect(JSON.parse(http.mock.calls[0][1]!.body as string)).toEqual(
    retencionEntrada,
  );
  expect(cabeceras(0)['Idempotency-Key']).toBe('k');
  await llamar('anular_retencion_irpf', { id, version: 1, motivo });
  expect(http.mock.calls[1][1]).toMatchObject({ method: 'PATCH' });
  expect(cabeceras(1)['If-Match']).toBe('"1"');
  await llamar('guardar_datos_fiscales_factura', { id, tratamiento: 'exento' });
  expect(http.mock.calls[2][1]).toMatchObject({ method: 'PUT' });
  expect(cabeceras(2)).not.toHaveProperty('If-Match');
  for (const [nombre, datos] of [
    ['registrar_retencion_irpf', { ...retencionEntrada, clave: 'alquiler' }],
    ['registrar_retencion_irpf', { ...retencionEntrada, baseCentimos: 1 }],
    ['anular_retencion_irpf', { id, version: 1, motivo: 'x' }],
    ['guardar_datos_fiscales_factura', { id, tratamiento: 'otro' }],
    ['guardar_datos_fiscales_factura', { id: '../x', tratamiento: 'isp' }],
  ] as const)
    expect(await llamar(nombre, datos)).toMatchObject(
      problema(400, 'VALIDATION_ERROR'),
    );
  expect(http).toHaveBeenCalledTimes(3);
});

it('cierra con la huella leída y sin If-Match', async () => {
  const datos = { modelo: '303', periodo: '2026-T1', huella };
  expect((await llamar('cerrar_modelo_fiscal', datos)).isError).toBeFalsy();
  expect(new URL(http.mock.calls[0][0]).pathname).toBe(
    '/fiscal/modelos/303/2026-T1/cerrar',
  );
  expect(cabeceras(0)).not.toHaveProperty('If-Match');
  expect(cabeceras(0)['Idempotency-Key']).toMatch(/^[0-9a-f-]{36}$/);
  for (const extra of [
    { huella: undefined },
    { huella: 'x' },
    { periodo: '2026-T5' },
    { modelo: '200' },
    { modelo: '../../users' },
    { version: 1 },
  ])
    expect(
      await llamar('cerrar_modelo_fiscal', { ...datos, ...extra }),
    ).toMatchObject(problema(400, 'VALIDATION_ERROR'));
  expect(http).toHaveBeenCalledTimes(1);
});

it.each([
  [
    'presentar_modelo_fiscal',
    'presentado',
    { justificante: 'JUST-1', fecha: '2026-04-02' },
  ],
  ['reabrir_modelo_fiscal', 'reabrir', { motivo }],
  ['pagar_modelo_fiscal', 'pago', { fecha: '2026-04-20', cuenta: '5720' }],
])(
  '%s envía If-Match solo con versión entera positiva',
  async (nombre, accion, cuerpo) => {
    const datos = {
      modelo: '303',
      periodo: '2026-T1',
      version: 1,
      clave: 'k',
      ...cuerpo,
    };
    expect((await llamar(nombre, datos)).isError).toBeFalsy();
    expect(new URL(http.mock.calls[0][0]).pathname).toBe(
      `/fiscal/modelos/303/2026-T1/${accion}`,
    );
    expect(JSON.parse(http.mock.calls[0][1]!.body as string)).toEqual(cuerpo);
    expect(cabeceras()).toMatchObject({
      'If-Match': '"1"',
      'Idempotency-Key': 'k',
    });
    for (const version of [0, -1, 1.5, '1', null, undefined])
      expect(await llamar(nombre, { ...datos, version })).toMatchObject(
        problema(428, 'PRECONDITION_REQUIRED'),
      );
    for (const k of Object.keys(cuerpo))
      expect(await llamar(nombre, { ...datos, [k]: '' })).toMatchObject(
        problema(400, 'VALIDATION_ERROR'),
      );
    expect(http).toHaveBeenCalledTimes(1);
  },
);

it.each([
  [403, 'SOD_CONFLICT'],
  [409, 'VERSION_CONFLICT'],
  [409, 'TAX_DRAFT_STALE'],
  [409, 'TAX_LEDGER_MISMATCH'],
])('propaga %i %s con la referencia de la API', async (status, errorCode) => {
  http.mockResolvedValueOnce(
    Response.json(
      { detail: 'Rechazo', errorCode },
      { status, headers: { 'X-Request-Id': id } },
    ),
  );
  expect(
    await llamar('cerrar_modelo_fiscal', {
      modelo: '303',
      periodo: '2026-T1',
      huella,
    }),
  ).toMatchObject({
    isError: true,
    structuredContent: { resultado: { status, errorCode, correlationId: id } },
  });
});
