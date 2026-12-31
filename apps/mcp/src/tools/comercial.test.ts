import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { registrarComercial } from './comercial';

// Cifras sintéticas.
const id = 'a1111111-1111-4111-8111-111111111111';
const otro = 'b2222222-2222-4222-8222-222222222222';
const fecha = '2026-12-10';
const instante = '2026-12-10T12:00:00.000Z';
const motivo = 'Motivo sintético de prueba';

const oportunidad = {
  id,
  version: 1,
  code: 'OP-1',
  title: 'Edificio sintético',
  clientId: null,
  typology: 'residencial',
  procurement: 'privada',
  tenderId: null,
  estimatedAmountCents: '15000000',
  probabilityBps: 4000,
  decisionDate: '2027-02-15',
  stage: 'prospecto',
  projectId: null,
  notes: null,
  createdBy: id,
  updatedBy: id,
  closedBy: null,
  closedAt: null,
  closeReason: null,
  winnerName: null,
  winnerAmountCents: null,
};
const linea = {
  codigo: '01',
  concepto: 'Línea sintética',
  unidad: 'm2',
  cantidadMilesimas: '1500',
  costeUnitarioCentimos: '1000',
  origen: 'manual',
};
const oferta = {
  id: otro,
  version: 1,
  opportunityId: id,
  number: 1,
  status: 'borrador',
  lines: [linea],
  costCents: '1500',
  unpricedLines: 0,
  targetMarginBps: 1000,
  saleCents: '1667',
  marginBps: 1002,
  validUntil: null,
  notes: null,
  createdBy: id,
  updatedBy: id,
  marginApprovedBy: null,
  marginApprovedAt: null,
  submittedBy: null,
  submittedAt: null,
  decidedBy: null,
  decidedAt: null,
  decisionDate: null,
  projectId: null,
  budgetId: null,
};
const competidor = {
  id,
  bidId: otro,
  name: 'Competidor sintético',
  amountCents: '1800',
  winner: false,
  notes: null,
  createdBy: id,
  createdAt: instante,
};
const licitacion = {
  id,
  version: 1,
  reference: 'EXP-1',
  organism: 'Organismo sintético',
  title: 'Licitación sintética',
  typology: 'obra_civil',
  estimatedValueCents: '60000000',
  durationMonths: 10,
  deadline: '2027-01-20',
  openingDate: null,
  requiredGroup: 'G',
  requiredSubgroup: 6,
  provisionalGuaranteeCents: null,
  solvency: null,
  notes: null,
  status: 'abierta',
  discardedBy: null,
  discardedAt: null,
  discardReason: null,
};
const tasa = {
  decididas: 1,
  adjudicadas: 1,
  importeDecidido: '1667',
  importeAdjudicado: '1667',
  tasaNumeroPb: 10000,
  tasaImportePb: 10000,
};
const mes = (periodo: string) => ({
  periodo,
  importeCentimos: '0',
  ponderadoCentimos: '0',
  oportunidades: 0,
});
const indicadores = {
  embudo: [
    {
      etapa: 'prospecto',
      oportunidades: 1,
      importeCentimos: '15000000',
      ponderadoCentimos: '6000000',
    },
  ],
  embudoPonderadoCentimos: '6000000',
  tasaExito: {
    desde: null,
    hasta: null,
    total: tasa,
    porTipologia: [{ ...tasa, clave: 'residencial' }],
    porCliente: [{ ...tasa, clave: 'sin_cliente', nombre: null }],
  },
  cargaEstudios: {
    enEstudio: 0,
    borradores: 0,
    costeEnEstudioCentimos: '0',
    porResponsable: [],
  },
  prevision: {
    meses: [mes('2026-12')],
    vencidas: mes('vencidas'),
    posteriores: mes('posteriores'),
    sinFecha: mes('sin_fecha'),
    totalPonderadoCentimos: '6000000',
  },
  margenOfertadoVsReal: {
    obras: [],
    total: { ofertadoPb: null, realPb: null, desviacionPb: null },
  },
  carteraContratada: { cartera: '0', obras: 0 },
};

const consultas: [string, string, Record<string, unknown>, unknown][] = [
  [
    'oportunidades_comerciales',
    `/comercial/oportunidades?etapa=estudio&clienteId=${otro}`,
    { etapa: 'estudio', clienteId: otro },
    [
      {
        ...oportunidad,
        clienteNombre: null,
        oferta: null,
        importeCentimos: '15000000',
        ponderadoCentimos: '6000000',
      },
    ],
  ],
  [
    'oportunidad_comercial',
    `/comercial/oportunidades/${id}`,
    { oportunidadId: id },
    {
      ...oportunidad,
      clienteNombre: null,
      licitacion: null,
      margenMinimoPb: 1000,
      ofertas: [
        { ...oferta, requiereAprobacionMargen: false, competidores: [] },
      ],
    },
  ],
  [
    'licitaciones_publicas',
    '/comercial/licitaciones',
    {},
    [{ ...licitacion, oportunidadId: null, resultado: null }],
  ],
  [
    'parametros_comerciales',
    '/comercial/parametros',
    {},
    { margenMinimoPb: 1000, porDefecto: true, version: null },
  ],
  [
    'indicadores_comerciales',
    '/comercial/indicadores?periodo=2026-12&meses=1',
    { periodo: '2026-12', meses: 1 },
    indicadores,
  ],
];

const oportunidadEntrada = {
  codigo: 'OP-1',
  titulo: 'Edificio sintético',
  tipologia: 'residencial',
  contratacion: 'privada',
  importeEstimadoCentimos: '15000000',
  probabilidadPb: 4000,
  fechaDecision: '2027-02-15',
};
const ofertaEntrada = { lineas: [linea], margenObjetivoPb: 1000 };
const adjudicar = { codigoObra: 'OB-1', fechaAdjudicacion: fecha };
const licitacionEntrada = {
  expediente: 'EXP-1',
  organismo: 'Organismo sintético',
  titulo: 'Licitación sintética',
  tipologia: 'obra_civil',
  valorEstimadoCentimos: '60000000',
  plazoMeses: 10,
  fechaLimite: '2027-01-20',
  grupo: 'G',
  subgrupo: 6,
};
const competidorEntrada = {
  nombre: 'Competidor sintético',
  importeCentimos: '1800',
  ganador: false,
};
const bc3 = { contenido: '~V|FIEBDC-3/2016|Sintético|', usarBanco: true };
const O = `/comercial/ofertas/${otro}`;
const P = `/comercial/oportunidades/${id}`;
const escrituras: [
  string,
  string,
  string,
  Record<string, unknown>,
  Record<string, unknown>,
][] = [
  [
    'crear_oportunidad',
    'POST',
    '/comercial/oportunidades',
    oportunidadEntrada,
    oportunidadEntrada,
  ],
  [
    'editar_oportunidad',
    'PUT',
    P,
    { oportunidadId: id, version: 1, ...oportunidadEntrada },
    oportunidadEntrada,
  ],
  [
    'descartar_oportunidad',
    'POST',
    `${P}/descartar`,
    { oportunidadId: id, version: 1, motivo },
    { motivo },
  ],
  [
    'perder_oportunidad',
    'POST',
    `${P}/perder`,
    { oportunidadId: id, version: 1, motivo, ganador: 'Ganadora sintética' },
    { motivo, ganador: 'Ganadora sintética' },
  ],
  [
    'crear_oferta',
    'POST',
    `${P}/ofertas`,
    { oportunidadId: id, ...ofertaEntrada },
    ofertaEntrada,
  ],
  [
    'editar_oferta',
    'PUT',
    O,
    { ofertaId: otro, version: 1, ...ofertaEntrada },
    ofertaEntrada,
  ],
  [
    'importar_bc3_oferta',
    'POST',
    `${O}/bc3`,
    { ofertaId: otro, version: 1, ...bc3 },
    bc3,
  ],
  [
    'aprobar_margen_oferta',
    'POST',
    `${O}/aprobar-margen`,
    { ofertaId: otro, version: 1 },
    {},
  ],
  [
    'presentar_oferta',
    'POST',
    `${O}/presentar`,
    { ofertaId: otro, version: 1 },
    {},
  ],
  [
    'registrar_competidor',
    'POST',
    `${O}/competidores`,
    { ofertaId: otro, ...competidorEntrada },
    competidorEntrada,
  ],
  [
    'adjudicar_oferta',
    'POST',
    `${O}/adjudicar`,
    { ofertaId: otro, version: 1, ...adjudicar },
    adjudicar,
  ],
  [
    'crear_licitacion',
    'POST',
    '/comercial/licitaciones',
    licitacionEntrada,
    licitacionEntrada,
  ],
  [
    'descartar_licitacion',
    'POST',
    `/comercial/licitaciones/${id}/descartar`,
    { licitacionId: id, version: 1, motivo },
    { motivo },
  ],
  [
    'guardar_parametros_comerciales',
    'PUT',
    '/comercial/parametros',
    { margenMinimoPb: 1500 },
    { margenMinimoPb: 1500 },
  ],
];
const presentada = {
  ...oferta,
  status: 'presentada',
  submittedBy: id,
  submittedAt: instante,
  version: 2,
};
const RESPUESTAS: Record<string, unknown> = {
  '/comercial/oportunidades': oportunidad,
  [P]: { ...oportunidad, version: 2 },
  [`${P}/descartar`]: {
    ...oportunidad,
    stage: 'descartada',
    closedBy: id,
    closedAt: instante,
    closeReason: motivo,
    version: 2,
  },
  [`${P}/perder`]: {
    ...oportunidad,
    stage: 'perdida',
    closedBy: id,
    closedAt: instante,
    closeReason: motivo,
    winnerName: 'Ganadora sintética',
    version: 2,
  },
  [`${P}/ofertas`]: oferta,
  [O]: { ...oferta, version: 2 },
  [`${O}/bc3`]: { ...oferta, version: 2 },
  [`${O}/aprobar-margen`]: {
    ...oferta,
    marginApprovedBy: otro,
    marginApprovedAt: instante,
    version: 2,
  },
  [`${O}/presentar`]: presentada,
  [`${O}/competidores`]: competidor,
  [`${O}/adjudicar`]: {
    ...presentada,
    status: 'adjudicada',
    decidedBy: otro,
    decidedAt: instante,
    decisionDate: fecha,
    projectId: id,
    budgetId: id,
    version: 3,
    obra: {
      id,
      code: 'OB-1',
      name: 'Edificio sintético',
      status: 'adjudicada',
      contractAmount: '16.67',
    },
    presupuestoId: id,
  },
  '/comercial/licitaciones': licitacion,
  [`/comercial/licitaciones/${id}/descartar`]: {
    ...licitacion,
    status: 'descartada',
    discardedBy: id,
    discardedAt: instante,
    discardReason: motivo,
    version: 2,
  },
  '/comercial/parametros': { id, version: 1, minMarginBps: 1500 },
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
  servidor = new McpServer({ name: 'comercial', version: '1' });
  registrarComercial(servidor);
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

it('publica cinco consultas y catorce escrituras', async () => {
  const { tools } = await cliente.listTools();
  const nombres = (lectura: boolean) =>
    tools
      .filter((t) => t.annotations?.readOnlyHint === lectura)
      .map((t) => t.name);
  expect(tools).toHaveLength(19);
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

it.each<[string, Record<string, unknown>]>([
  ['oportunidades_comerciales', { etapa: 'ganada' }],
  ['oportunidad_comercial', { oportunidadId: 'mal' }],
  ['oportunidad_comercial', { oportunidadId: id, companyId: id }],
  ['licitaciones_publicas', { companyId: id }],
  ['indicadores_comerciales', { periodo: '2026-13' }],
  ['crear_oportunidad', { ...oportunidadEntrada, probabilidadPb: 10_001 }],
  [
    'crear_oportunidad',
    { ...oportunidadEntrada, licitacionId: otro, contratacion: 'privada' },
  ],
  ['crear_oferta', { oportunidadId: id, lineas: [linea] }],
  [
    'crear_oferta',
    {
      oportunidadId: id,
      lineas: [{ ...linea, cantidadMilesimas: '1.5' }],
      ventaCentimos: '100',
    },
  ],
  ['adjudicar_oferta', { ofertaId: otro, version: 1, codigoObra: 'OB-1' }],
  ['crear_licitacion', { ...licitacionEntrada, valorEstimadoCentimos: '0' }],
  ['crear_licitacion', { ...licitacionEntrada, subgrupo: null }],
  ['guardar_parametros_comerciales', { margenMinimoPb: 'x' }],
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
    expect(r.structuredContent).toEqual({ resultado: RESPUESTAS[ruta] });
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

it('crear_oferta sustituye la viva con su versión en If-Match', async () => {
  const r = await llamar('crear_oferta', {
    oportunidadId: id,
    version: 3,
    ...ofertaEntrada,
  });
  expect(r.isError, JSON.stringify(r.structuredContent)).toBeFalsy();
  expect(cabeceras()['If-Match']).toBe('"3"');
});

it('aprobar_margen_oferta propaga el problema RFC 7807 de segregación', async () => {
  http.mockResolvedValueOnce(
    Response.json(
      {
        type: 'about:blank',
        title: 'Forbidden',
        status: 403,
        errorCode: 'SOD_CONFLICT',
        detail: 'El margen lo aprueba quien no preparó la oferta',
      },
      { status: 403, headers: { 'Content-Type': 'application/problem+json' } },
    ),
  );
  expect(
    await llamar('aprobar_margen_oferta', { ofertaId: otro, version: 1 }),
  ).toMatchObject(problema(403, 'SOD_CONFLICT'));
  expect(http).toHaveBeenCalledTimes(1);
});
