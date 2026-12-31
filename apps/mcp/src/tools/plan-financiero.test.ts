import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import {
  escenarioPlanSchema,
  planFinancieroSchema,
  simularPlanSchema,
} from '@erp/shared';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { registrarPlanFinanciero } from './plan-financiero';

// Cifras sintéticas.
const id = 'a1111111-1111-4111-8111-111111111111';
const otro = 'b2222222-2222-4222-8222-222222222222';
const instante = '2026-12-10T12:00:00.000Z';
const doce = (v: string) => Array.from({ length: 12 }, () => v);
const apertura = {
  caja: '29000000',
  clientes: '10000000',
  inmovilizado: '0',
  otrosActivos: '0',
  proveedores: '6000000',
  deuda: '0',
  impuestoPendiente: '0',
  otrosPasivos: '0',
  patrimonioNeto: '33000000',
};
const plan = {
  id,
  version: 1,
  code: 'P-2026',
  name: 'Presupuesto sintético',
  kind: 'presupuesto',
  scenario: 'base',
  basePlanId: null,
  startMonth: '2026-04',
  months: 12,
  status: 'borrador',
  opening: apertura,
  openingSource: 'mayor',
  notes: null,
  createdBy: id,
  createdAt: instante,
  updatedBy: id,
  updatedAt: instante,
  approvedBy: null,
  approvedAt: null,
  approvedRunId: null,
  supersededBy: null,
  supersededAt: null,
};
/** La API también manda la empresa; el DTO no la publica. */
const planApi = { ...plan, companyId: otro };
const proyeccion = {
  meses: 12,
  ventas: '120000000',
  ebitda: '24000000',
  resultado: '18000000',
  cajaFinal: '40000000',
  cajaMinima: { periodo: '2026-04', caja: '28000000' },
  descuadreMaximo: '0',
};
const cajaOk = { meses: 12, rotura: null, aguantaTodo: true };
const resumen = {
  ...proyeccion,
  mesesDeCaja: cajaOk,
  cajaMinimaExigida: '5000000',
};
const palancas = {
  ventas: doce('10000000'),
  ventasExtra: doce('0'),
  costeVentasExtra: doce('0'),
  costeVentasPb: 6000,
  personalMensualCentimos: '1500000',
  personalExtra: doce('0'),
  estructuraMensualCentimos: '500000',
  amortizacionMensualCentimos: '0',
  pmcDias: 30,
  pmpDias: 30,
  tipoInteresPb: 0,
  amortizacionDeudaMensualCentimos: '0',
  tipoImpuestoPb: 2500,
  vidaInversionesMeses: 60,
  inversiones: doce('0'),
  dividendos: doce('0'),
  nuevaDeuda: doce('0'),
  cajaMinimaCentimos: '5000000',
};
const corto = {
  ventas: '10000000',
  margenBruto: '4000000',
  ebitda: '2000000',
  resultado: '1500000',
};

const consultas: [string, string, Record<string, unknown>, unknown][] = [
  [
    'planes_financieros',
    '/plan-financiero?tipo=presupuesto&estado=borrador',
    { tipo: 'presupuesto', estado: 'borrador' },
    [{ ...plan, resumen }],
  ],
  [
    'plan_financiero',
    `/plan-financiero/${id}`,
    { planId: id },
    {
      plan,
      palancas,
      ajustes: null,
      calculo: {
        id: otro,
        planVersion: 1,
        actualizado: true,
        resumen,
        meses: [
          {
            periodo: '2026-04',
            origen: 'plan',
            pyg: { ventas: '10000000' },
            balance: { caja: '28000000', descuadre: '0' },
            tesoreria: { cajaFinal: '28000000' },
          },
        ],
      },
      ultimaReestimacion: null,
      escenarios: [
        {
          id: otro,
          codigo: 'P-2026-PES',
          escenario: 'pesimista',
          estado: 'borrador',
          resumen,
        },
      ],
    },
  ],
  [
    'comparativa_plan_financiero',
    `/plan-financiero/${id}/comparativa?real=0`,
    { planId: id, real: '0' },
    {
      planId: id,
      presupuestoRunId: otro,
      forecastRunId: null,
      cierreForecast: null,
      ultimoMesCerrado: null,
      reestimacionPendiente: false,
      meses: [
        {
          periodo: '2026-04',
          presupuesto: { ...corto, caja: '28000000' },
          forecast: { ...corto, caja: '28000000', origen: 'plan' },
          real: null,
          desviacionReal: null,
        },
      ],
      totales: {
        presupuesto: {
          ventas: '10000000',
          ebitda: '2000000',
          resultado: '1500000',
        },
        forecast: {
          ventas: '10000000',
          ebitda: '2000000',
          resultado: '1500000',
        },
      },
    },
  ],
  [
    'fuentes_plan_financiero',
    '/plan-financiero/fuentes?inicio=2026-04&meses=12',
    { inicio: '2026-04', meses: 12 },
    {
      inicio: '2026-04',
      meses: 12,
      apertura,
      aperturaCuadra: true,
      origen: {
        ventasCartera: doce('0'),
        ventasEmbudoPonderado: doce('0'),
        carteraTotal: '0',
        ventasDoceMeses: '10000000',
      },
      palancas: {
        ventas: doce('0'),
        costeVentasPb: 6000,
        personalMensualCentimos: '0',
        estructuraMensualCentimos: '0',
        amortizacionMensualCentimos: '0',
        pmcDias: 60,
        pmpDias: 60,
        tipoInteresPb: 0,
        amortizacionDeudaMensualCentimos: '0',
      },
    },
  ],
];

const planEntrada = {
  codigo: 'P-2026',
  nombre: 'Presupuesto sintético',
  tipo: 'presupuesto',
  inicio: '2026-04',
  meses: 12,
  palancas: {
    ventas: doce('10000000'),
    costeVentasPb: 6000,
    personalMensualCentimos: '1500000',
    estructuraMensualCentimos: '500000',
    amortizacionMensualCentimos: '0',
    pmcDias: 30,
    pmpDias: 30,
    tipoInteresPb: 0,
    amortizacionDeudaMensualCentimos: '0',
  },
};
const escenarioEntrada = { escenario: 'pesimista', codigo: 'P-2026-PES' };
const simulacionEntrada = {
  decisiones: [
    { tipo: 'dividendo', importeCentimos: '1000000', periodo: '2026-07' },
  ],
  tensiones: [{ tipo: 'caida_ventas', pb: 2000 }],
};
const P = `/plan-financiero/${id}`;
const escrituras: [string, string, string, Record<string, unknown>, unknown][] =
  [
    [
      'crear_plan_financiero',
      'POST',
      '/plan-financiero',
      planEntrada,
      planFinancieroSchema.parse(planEntrada),
    ],
    [
      'editar_plan_financiero',
      'PUT',
      P,
      { planId: id, version: 1, ...planEntrada },
      planFinancieroSchema.parse(planEntrada),
    ],
    [
      'crear_escenario_plan',
      'POST',
      `${P}/escenarios`,
      { planId: id, ...escenarioEntrada },
      escenarioPlanSchema.parse(escenarioEntrada),
    ],
    [
      'aprobar_plan_financiero',
      'POST',
      `${P}/aprobar`,
      { planId: id, version: 1 },
      {},
    ],
    [
      'reestimar_plan_financiero',
      'POST',
      `${P}/reestimar`,
      { planId: id, cierre: '2026-05' },
      { cierre: '2026-05' },
    ],
    [
      'simular_plan_financiero',
      'POST',
      `${P}/simular`,
      { planId: id, ...simulacionEntrada },
      simularPlanSchema.parse(simulacionEntrada),
    ],
  ];
const calculado = { ...planApi, calculoId: otro, resumen };
const RESPUESTAS: Record<string, unknown> = {
  '/plan-financiero': calculado,
  [P]: { ...calculado, version: 2 },
  [`${P}/escenarios`]: {
    ...calculado,
    id: otro,
    scenario: 'pesimista',
    basePlanId: id,
    code: 'P-2026-PES',
  },
  [`${P}/aprobar`]: {
    ...planApi,
    status: 'aprobado',
    approvedBy: otro,
    approvedAt: instante,
    approvedRunId: otro,
    version: 2,
  },
  [`${P}/reestimar`]: {
    id: otro,
    planId: id,
    cierre: '2026-05',
    resumen,
    mesesReales: 2,
  },
  [`${P}/simular`]: {
    planId: id,
    base: { resumen: proyeccion, mesesDeCaja: cajaOk },
    decisiones: {
      resumen: proyeccion,
      mesesDeCaja: cajaOk,
      efecto: {
        cajaFinal: '-1000000',
        cajaMinima: '0',
        resultado: '0',
        ventas: '0',
      },
      meses: [{ periodo: '2026-04', caja: '28000000', resultado: '1500000' }],
    },
    tensiones: [
      {
        tension: { tipo: 'caida_ventas', pb: 2000 },
        resumen: proyeccion,
        mesesDeCaja: { meses: 7, rotura: '2026-11', aguantaTodo: false },
        efectoCajaFinal: '-9000000',
        efectoCajaMinima: '-3000000',
      },
    ],
    dividendo: null,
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
  servidor = new McpServer({ name: 'plan-financiero', version: '1' });
  registrarPlanFinanciero(servidor);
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

it('publica cuatro consultas y seis escrituras', async () => {
  const { tools } = await cliente.listTools();
  const nombres = (lectura: boolean) =>
    tools
      .filter((t) => t.annotations?.readOnlyHint === lectura)
      .map((t) => t.name);
  expect(tools).toHaveLength(10);
  expect(nombres(true)).toEqual(consultas.map((c) => c[0]));
  expect(nombres(false)).toEqual(escrituras.map((e) => e[0]));
});

it.each(consultas)(
  '%s consulta la URL y devuelve el DTO',
  async (nombre, ruta, entrada, respuesta) => {
    http.mockResolvedValueOnce(Response.json(respuesta));
    const r = await llamar(nombre, entrada);
    expect(r.isError, JSON.stringify(r.structuredContent)).toBeFalsy();
    expect(r.structuredContent).toEqual({
      resultado: Array.isArray(respuesta) ? { items: respuesta } : respuesta,
    });
    expect(http).toHaveBeenCalledTimes(1);
    const url = new URL(http.mock.calls[0][0]);
    expect(url.pathname + url.search).toBe(ruta);
  },
);

it('la salida no expone la empresa del plan', async () => {
  http.mockResolvedValueOnce(Response.json([{ ...planApi, resumen: null }]));
  const r = await llamar('planes_financieros');
  const items = (r.structuredContent as { resultado: { items: object[] } })
    .resultado.items;
  expect(items[0]).not.toHaveProperty('companyId');
});

it.each<[string, Record<string, unknown>]>([
  ['planes_financieros', { estado: 'cerrado' }],
  ['plan_financiero', { planId: 'mal' }],
  ['plan_financiero', { planId: id, companyId: otro }],
  ['comparativa_plan_financiero', { planId: id, real: 'si' }],
  ['fuentes_plan_financiero', { inicio: '2026-13', meses: 12 }],
  ['fuentes_plan_financiero', { inicio: '2026-04', meses: 48 }],
  ['crear_plan_financiero', { ...planEntrada, meses: 11 }],
  [
    'crear_plan_financiero',
    { ...planEntrada, palancas: { ...planEntrada.palancas, ventas: ['1'] } },
  ],
  [
    'crear_plan_financiero',
    { ...planEntrada, apertura: { ...apertura, caja: '1' } },
  ],
  ['crear_plan_financiero', { ...planEntrada, palancas: { ventas: 1.5 } }],
  ['crear_escenario_plan', { planId: id, escenario: 'base', codigo: 'X' }],
  ['reestimar_plan_financiero', { planId: id, cierre: '05/2026' }],
  ['simular_plan_financiero', { planId: id }],
  [
    'simular_plan_financiero',
    { planId: id, decisiones: [{ tipo: 'dividendo', importeCentimos: 1.5 }] },
  ],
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

it('editar_plan_financiero exige la versión leída', async () => {
  expect(
    await llamar('editar_plan_financiero', { planId: id, ...planEntrada }),
  ).toMatchObject({ isError: true });
  expect(http).not.toHaveBeenCalled();
});

it('aprobar_plan_financiero propaga el problema RFC 7807 de segregación', async () => {
  http.mockResolvedValueOnce(
    Response.json(
      {
        type: 'about:blank',
        title: 'Forbidden',
        status: 403,
        errorCode: 'SOD_CONFLICT',
        detail: 'El presupuesto lo aprueba quien no lo preparó',
      },
      { status: 403, headers: { 'Content-Type': 'application/problem+json' } },
    ),
  );
  expect(
    await llamar('aprobar_plan_financiero', { planId: id, version: 1 }),
  ).toMatchObject(problema(403, 'SOD_CONFLICT'));
  expect(http).toHaveBeenCalledTimes(1);
});
