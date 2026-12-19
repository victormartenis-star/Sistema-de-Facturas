import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { nominaSchema } from '@erp/shared';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { registrarPersonal } from './personal';

// Cifras sintéticas.
const id = 'a1111111-1111-4111-8111-111111111111';
const otro = 'b2222222-2222-4222-8222-222222222222';
const instante = '2026-12-10T12:00:00.000Z';
const grupo = [{ clave: 'H', ftePb: '10000' }];
const plantilla = {
  periodo: '2026-04',
  calculada: true,
  personas: 1,
  ftePb: '10000',
  altas: 0,
  bajas: 0,
  porCategoria: grupo,
  porSexo: grupo,
  porContrato: grupo,
  porCentro: grupo,
  sinFechaAlta: 0,
};
const nomina = {
  id,
  periodo: '2026-04',
  fecha: '2026-04-30',
  referencia: 'NOM-2026-04',
  estado: 'registrada',
  trabajadores: 1,
  devengadoCentimos: '200000',
  ssEmpresaCentimos: '64000',
  otrosCentimos: '0',
  ssTrabajadorCentimos: '12700',
  irpfCentimos: '30000',
  netoCentimos: '157300',
  costeCentimos: '264000',
  horasPagadasCentesimas: '16000',
  horasAusenciaCentesimas: '0',
  asientoId: otro,
  retencionId: otro,
  anuladaEn: null,
  asientoAnulacionId: null,
  version: 1,
  creadaPor: otro,
  creadaEn: instante,
};
const linea = {
  trabajadorId: otro,
  devengadoCentimos: '200000',
  ssEmpresaCentimos: '64000',
  otrosCentimos: '0',
  ssTrabajadorCentimos: '12700',
  irpfCentimos: '30000',
  netoCentimos: '157300',
  horasPagadasCentesimas: '16000',
  horasAusenciaCentesimas: '0',
};
const anual = {
  mesesComputados: 1,
  fteMedioPb: '10000',
  costeCentimos: '264000',
  costeMedioFteCentimos: '264000',
  ventasCentimos: '1000000',
  ventasPorFteCentimos: '1000000',
  resultadoPorFteCentimos: '736000',
  ratioSsSueldosPb: '3200',
  costeHoraRealCentimos: '1650',
  absentismoPb: '0',
  coberturaHorasObraPb: null,
  gastoPersonalMayorCentimos: '264000',
  diferenciaMayorCentimos: '0',
  plantillaMediaPorCategoria: [{ clave: null, ftePb: '10000' }],
};

const consultas: [string, string, Record<string, unknown>, unknown][] = [
  [
    'plantilla_personal',
    '/personal/plantilla?periodo=2026-04',
    { periodo: '2026-04' },
    plantilla,
  ],
  [
    'nominas',
    '/personal/nominas?ejercicio=2026&estado=registrada',
    { ejercicio: 2026, estado: 'registrada' },
    { items: [nomina] },
  ],
  [
    'nomina',
    `/personal/nominas/${id}`,
    { nominaId: id },
    { ...nomina, notas: null, motivoAnulacion: null, lineas: [linea] },
  ],
  [
    'indicadores_personal',
    '/personal/indicadores?ejercicio=2026',
    { ejercicio: 2026 },
    {
      ejercicio: 2026,
      meses: [
        {
          periodo: '2026-04',
          plantillaCalculada: true,
          ftePb: '10000',
          nominas: 1,
          sueldosCentimos: '200000',
          ssEmpresaCentimos: '64000',
          costeCentimos: '264000',
          horasPagadasCentesimas: '16000',
          horasAusenciaCentesimas: '0',
          horasImputadasCentesimas: '0',
          ventasCentimos: '1000000',
          resultadoCentimos: '736000',
          gastoPersonalMayorCentimos: '264000',
        },
      ],
      anual,
      anterior: {
        ...anual,
        mesesComputados: 0,
        fteMedioPb: '0',
        costeMedioFteCentimos: null,
      },
      variacion: {
        ftePb: null,
        costeCentimos: null,
        costeMedioFteCentimos: null,
        ventasPorFteCentimos: null,
      },
    },
  ],
];

const nominaEntrada = {
  periodo: '2026-04',
  referencia: 'NOM-2026-04',
  lineas: [{ ...linea, trabajadorId: otro }],
};
const escrituras: [string, string, string, Record<string, unknown>, unknown][] =
  [
    [
      'calcular_plantilla',
      'POST',
      '/personal/plantilla/calcular',
      { periodo: '2026-04' },
      { periodo: '2026-04' },
    ],
    [
      'registrar_nomina',
      'POST',
      '/personal/nominas',
      nominaEntrada,
      nominaSchema.parse(nominaEntrada),
    ],
    [
      'anular_nomina',
      'POST',
      `/personal/nominas/${id}/anular`,
      { nominaId: id, version: 1, motivo: 'Importación con error de prueba' },
      { motivo: 'Importación con error de prueba' },
    ],
  ];
const RESPUESTAS: Record<string, unknown> = {
  '/personal/plantilla/calcular': plantilla,
  '/personal/nominas': nomina,
  [`/personal/nominas/${id}/anular`]: {
    ...nomina,
    estado: 'anulada',
    anuladaEn: instante,
    asientoAnulacionId: otro,
    version: 2,
  },
};
const http = vi.fn(async (url: string, _init?: RequestInit) => {
  const { pathname } = new URL(url);
  return Response.json(RESPUESTAS[pathname]);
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
const INVALIDO = problema(400, 'VALIDATION_ERROR');

beforeEach(async () => {
  http.mockClear();
  vi.stubGlobal('fetch', http);
  servidor = new McpServer({ name: 'personal', version: '1' });
  registrarPersonal(servidor);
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

it('publica cuatro consultas y tres escrituras', async () => {
  const { tools } = await cliente.listTools();
  const nombres = (lectura: boolean) =>
    tools
      .filter((t) => t.annotations?.readOnlyHint === lectura)
      .map((t) => t.name);
  expect(tools).toHaveLength(7);
  expect(nombres(true)).toEqual(consultas.map((c) => c[0]));
  expect(nombres(false)).toEqual(escrituras.map((e) => e[0]));
});

it.each(consultas)(
  '%s consulta la URL y devuelve el DTO',
  async (nombre, ruta, entrada, respuesta) => {
    http.mockResolvedValueOnce(Response.json(respuesta));
    const r = await llamar(nombre, entrada);
    expect(r.isError, JSON.stringify(r.structuredContent)).toBeFalsy();
    expect(r.structuredContent).toEqual({ resultado: respuesta });
    expect(http).toHaveBeenCalledTimes(1);
    const url = new URL(http.mock.calls[0][0]);
    expect(url.pathname + url.search).toBe(ruta);
  },
);

it('la plantilla del lector no trae detalle por trabajador y el de administración sí', async () => {
  http.mockResolvedValueOnce(Response.json(plantilla));
  const r = await llamar('plantilla_personal', { periodo: '2026-04' });
  expect(
    (r.structuredContent as { resultado: object }).resultado,
  ).not.toHaveProperty('trabajadores');
  const detalle = {
    ...plantilla,
    trabajadores: [
      {
        trabajadorId: otro,
        nombre: 'Trabajador sintético',
        categoria: null,
        sexo: 'H',
        contrato: 'indefinido',
        centro: null,
        dias: 30,
        jornadaPb: 10000,
        ftePb: 10000,
        alta: false,
        baja: false,
      },
    ],
  };
  http.mockResolvedValueOnce(Response.json(detalle));
  const d = await llamar('plantilla_personal', { periodo: '2026-04' });
  expect(d.structuredContent).toEqual({ resultado: detalle });
});

it.each<[string, Record<string, unknown>]>([
  ['plantilla_personal', { periodo: '2026-13' }],
  ['plantilla_personal', { periodo: '2026-04', companyId: otro }],
  ['nominas', { estado: 'pagada' }],
  ['nomina', { nominaId: 'mal' }],
  ['indicadores_personal', { ejercicio: 1990 }],
  ['calcular_plantilla', { periodo: '04/2026' }],
  ['registrar_nomina', { ...nominaEntrada, lineas: [] }],
  [
    'registrar_nomina',
    { ...nominaEntrada, lineas: [{ ...linea, irpfCentimos: 1.5 }] },
  ],
  ['registrar_nomina', { ...nominaEntrada, lineas: [linea, linea] }],
  ['registrar_nomina', { ...nominaEntrada, fecha: '2026-05-01' }],
  ['anular_nomina', { nominaId: id, version: 1, motivo: 'corto' }],
])(
  '%s rechaza la entrada inválida antes de llamar a la API (caso %#)',
  async (nombre, entrada) => {
    expect(await llamar(nombre, entrada)).toMatchObject(INVALIDO);
    expect(http).not.toHaveBeenCalled();
  },
);

it.each(escrituras)(
  '%s envía método, ruta, cuerpo y cabeceras',
  async (nombre, metodo, ruta, entrada, cuerpo) => {
    const r = await llamar(nombre, { ...entrada, clave: 'clave-sintetica' });
    expect(r.isError, JSON.stringify(r.structuredContent)).toBeFalsy();
    expect(r.structuredContent).toMatchObject({ resultado: {} });
    expect(http).toHaveBeenCalledTimes(1);
    const [url, init] = http.mock.calls[0];
    expect(new URL(url).pathname + new URL(url).search).toBe(ruta);
    expect(init!.method).toBe(metodo);
    expect(JSON.parse(init!.body as string)).toEqual(cuerpo);
    expect(cabeceras()['Idempotency-Key']).toBe('clave-sintetica');
    if ('version' in entrada) expect(cabeceras()['If-Match']).toBe('"1"');
    else expect(cabeceras()).not.toHaveProperty('If-Match');
  },
);

it('anular_nomina exige la versión leída', async () => {
  expect(
    await llamar('anular_nomina', {
      nominaId: id,
      motivo: 'Importación con error de prueba',
    }),
  ).toMatchObject({ isError: true });
  expect(http).not.toHaveBeenCalled();
});

it('anular_nomina propaga el problema RFC 7807 de segregación', async () => {
  http.mockResolvedValueOnce(
    Response.json(
      {
        type: 'about:blank',
        title: 'Forbidden',
        status: 403,
        errorCode: 'SOD_CONFLICT',
        detail: 'Quien registró la nómina no puede anularla',
      },
      { status: 403, headers: { 'Content-Type': 'application/problem+json' } },
    ),
  );
  expect(
    await llamar('anular_nomina', {
      nominaId: id,
      version: 1,
      motivo: 'Importación con error de prueba',
    }),
  ).toMatchObject(problema(403, 'SOD_CONFLICT'));
  expect(http).toHaveBeenCalledTimes(1);
});

it('nomina propaga el 403 del lector sin inventar datos', async () => {
  http.mockResolvedValueOnce(
    Response.json(
      {
        type: 'about:blank',
        title: 'Forbidden',
        status: 403,
        errorCode: 'PERMISSION_DENIED',
        detail: 'No tienes permiso',
      },
      { status: 403, headers: { 'Content-Type': 'application/problem+json' } },
    ),
  );
  expect(await llamar('nomina', { nominaId: id })).toMatchObject(
    problema(403, 'PERMISSION_DENIED'),
  );
});
