import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { registrarCompraEstrategica } from './compra-estrategica';

const id = 'a1111111-1111-4111-8111-111111111111';
const proveedorId = 'b2222222-2222-4222-8222-222222222222';
const periodo = '2025-01';
const fecha = '2025-01-31';
const instante = '2025-01-31T12:00:00Z';
const serie = 'ipc-obra';
const motivo = 'Motivo sintético de prueba';
const proveedor = { id: proveedorId, nombre: 'Proveedor sintético' };
const precioEntrada = {
  concepto: 'Hormigon sintético',
  unidad: 'm3',
  precioCentimos: '10000',
  fecha,
  familia: 'hormigon',
  zona: 'Zona sintética',
  proveedorId,
  projectId: id,
};
const precio = {
  ...precioEntrada,
  id,
  origen: 'manual',
  anulado: null,
  version: 1,
};
const indiceEntrada = { valorMilesimas: 104235, fuente: 'Fuente sintética' };
const indice = {
  ...indiceEntrada,
  id,
  serie,
  periodo,
  valorMilesimas: '104235',
  version: 1,
};
const evaluacionEntrada = {
  fecha,
  projectId: id,
  familia: 'hormigon',
  calidad: 80,
  plazo: 90,
  prl: 90,
  incidencias: 80,
  postventa: 80,
  facturacionProveedorCentimos: '100000',
  notas: 'Evaluación sintética',
};
const evaluacion = {
  id,
  proveedorId,
  projectId: id,
  familia: 'hormigon',
  fecha,
  notas: { calidad: 80, plazo: 90, prl: 90, incidencias: 80, postventa: 80 },
  facturacionProveedorCentimos: '100000',
  comprasCentimos: '10000',
  dependenciaPb: 1000,
  puntuacionPb: 8450,
  resultado: 'homologado',
  motivoVeto: null,
  observaciones: 'Evaluación sintética',
  evaluadoPor: id,
};
const acuerdoEntrada = {
  codigo: 'TEST-01',
  proveedorId,
  familia: 'hormigon',
  desde: '2025-01-01',
  hasta: '2025-12-31',
  plazoPagoDias: 30,
  tramos: [{ desdeCentimos: '10000', pb: 100 }],
  notas: 'Acuerdo sintético',
};
const acuerdo = {
  ...acuerdoEntrada,
  id,
  estado: 'borrador',
  creadoPor: id,
  modificadoPor: id,
  aprobadoPor: null,
  aprobadoEl: null,
  canceladoPor: null,
  canceladoEl: null,
  version: 1,
};
const acuerdoConRappel = {
  ...acuerdo,
  proveedor,
  vencido: false,
  rappel: {
    volumenCents: '5000',
    pb: 0,
    rappelCents: '0',
    siguiente: { desdeCents: '10000', pb: 100, faltaCents: '5000' },
  },
};
const excepcionEntrada = {
  lote: 'comparativo',
  loteId: id,
  tipo: 'pocas_ofertas',
  motivo,
};
const excepcion = {
  ...excepcionEntrada,
  id,
  estado: 'pendiente',
  pedidaPor: id,
  decididaPor: null,
  decididaEl: null,
  nota: null,
  version: 1,
};
const ahorro = {
  presupuestoCents: '12000',
  adjudicadoCents: '10000',
  ahorroCents: '2000',
  ahorroPb: 1667,
};
const cuadro = {
  periodo,
  desde: '2025-01-01',
  hasta: fecha,
  lotes: [
    {
      lote: 'comparativo',
      id,
      projectId: id,
      codigoObra: 'TEST',
      titulo: 'Lote sintético',
      fecha,
      compradorId: null,
      adjudicatarios: [proveedorId],
      ahorro,
      disciplina: {
        numeroOfertas: 2,
        masBaratoCents: '10000',
        noMasBarato: false,
        sinJustificar: ['pocas_ofertas'],
      },
      excepciones: [],
    },
  ],
  ahorro,
  porObra: [{ projectId: id, codigoObra: 'TEST', lotes: 1, ahorro }],
  porComprador: [{ compradorId: null, lotes: 1, ahorro }],
  disciplina: {
    lotes: 1,
    conPocasOfertas: 1,
    noMasBarato: 0,
    sinJustificar: 1,
  },
  concentracion: {
    desde: '2024-02-01',
    hasta: fecha,
    totalCents: '10000',
    proveedores: 1,
    top: [
      {
        contactId: proveedorId,
        importeCents: '10000',
        cuotaPb: 10000,
        acumuladoPb: 10000,
        nombre: proveedor.nombre,
        familia: 'hormigon',
        resultado: 'homologado',
        alternativas: 0,
      },
    ],
    top10Pb: 10000,
    hhi: 10000,
  },
  acuerdos: { vigentes: 0, rappelDevengadoCents: '0' },
  cerrado: false,
  huella: null,
};
const alertas = [
  {
    tipo: 'lote_sin_justificar',
    lote: 'comparativo',
    loteId: id,
    obra: { id, codigo: 'TEST' },
    titulo: 'Lote sintético',
    fecha,
    numeroOfertas: 2,
    incumple: ['pocas_ofertas'],
  },
  {
    tipo: 'precio_fuera_de_mercado',
    pedido: 'TEST-01',
    fecha,
    proveedorId,
    concepto: 'Hormigon sintético',
    unidad: 'm3',
    precioCentimos: '12000',
    referenciaCentimos: '10000',
    muestra: 3,
    desviacionPb: 2000,
  },
  {
    tipo: 'proveedor_mal_evaluado',
    pedido: 'TEST-02',
    fecha,
    proveedor,
    resultado: 'vetado',
    evaluadoEl: fecha,
  },
  {
    tipo: 'dependencia_alta',
    proveedorId,
    dependenciaPb: 4000,
    evaluadoEl: fecha,
  },
];
const consultas: [string, string, Record<string, unknown>, unknown][] = [
  [
    'banco_precios',
    '/compras/banco-precios?q=hormigon&unidad=m3&serie=ipc-obra',
    { q: 'hormigon', unidad: 'm3', serie },
    {
      items: [
        {
          id,
          origen: 'manual',
          concepto: precio.concepto,
          unidad: 'm3',
          familia: 'hormigon',
          zona: precio.zona,
          fecha,
          precioCentimos: '10000',
          precioActualizadoCentimos: '10424',
          cantidadMilesimas: null,
          proveedor,
          obra: { id, codigo: 'TEST' },
          version: 1,
        },
      ],
      recortado: false,
      serie: { serie, periodo, valorMilesimas: '104235' },
      sinIndice: 0,
      referencia: {
        n: 1,
        medianaCents: '10424',
        minimoCents: '10424',
        maximoCents: '10424',
      },
    },
  ],
  ['indices_precio', '/compras/indices/ipc-obra', { serie }, [indice]],
  [
    'cuadro_compras',
    '/compras/indicadores?periodo=2025-01',
    { periodo },
    cuadro,
  ],
  ['alertas_compras', '/compras/alertas', {}, alertas],
  [
    'evaluaciones_proveedor',
    `/compras/proveedores/${proveedorId}/evaluaciones`,
    { proveedorId },
    [evaluacion],
  ],
  [
    'acuerdos_marco',
    `/compras/acuerdos-marco?estado=borrador&proveedorId=${proveedorId}`,
    { estado: 'borrador', proveedorId },
    [acuerdoConRappel],
  ],
  ['acuerdo_marco', `/compras/acuerdos-marco/${id}`, { id }, acuerdoConRappel],
  [
    'excepciones_compra',
    '/compras/excepciones?estado=pendiente',
    { estado: 'pendiente' },
    [excepcion],
  ],
];
const escrituras: [
  string,
  string,
  string,
  Record<string, unknown>,
  Record<string, unknown>,
][] = [
  [
    'alta_precio_manual',
    'POST',
    '/compras/banco-precios',
    precioEntrada,
    precioEntrada,
  ],
  [
    'anular_precio',
    'POST',
    `/compras/banco-precios/${id}/anular`,
    { id, motivo, version: 1 },
    { motivo },
  ],
  [
    'sincronizar_banco_precios',
    'POST',
    '/compras/banco-precios/sincronizar',
    {},
    {},
  ],
  [
    'fijar_indice_precio',
    'PUT',
    '/compras/indices/ipc-obra/2025-01',
    { serie, periodo, ...indiceEntrada },
    indiceEntrada,
  ],
  [
    'evaluar_proveedor',
    'POST',
    `/compras/proveedores/${proveedorId}/evaluaciones`,
    { proveedorId, ...evaluacionEntrada },
    evaluacionEntrada,
  ],
  [
    'crear_acuerdo_marco',
    'POST',
    '/compras/acuerdos-marco',
    acuerdoEntrada,
    acuerdoEntrada,
  ],
  [
    'editar_acuerdo_marco',
    'PUT',
    `/compras/acuerdos-marco/${id}`,
    { id, version: 1, ...acuerdoEntrada },
    acuerdoEntrada,
  ],
  [
    'activar_acuerdo_marco',
    'POST',
    `/compras/acuerdos-marco/${id}/activar`,
    { id, version: 1 },
    {},
  ],
  [
    'cancelar_acuerdo_marco',
    'POST',
    `/compras/acuerdos-marco/${id}/cancelar`,
    { id, version: 1 },
    {},
  ],
  [
    'pedir_excepcion_compra',
    'POST',
    '/compras/excepciones',
    excepcionEntrada,
    excepcionEntrada,
  ],
  [
    'decidir_excepcion_compra',
    'POST',
    `/compras/excepciones/${id}/decidir`,
    { id, version: 1, aprobar: true, nota: motivo },
    { aprobar: true, nota: motivo },
  ],
  [
    'cerrar_cuadro_compras',
    'POST',
    '/compras/indicadores/2025-01/cerrar',
    { periodo },
    {},
  ],
];
const RESPUESTAS: Record<string, unknown> = {
  '/compras/banco-precios': precio,
  [`/compras/banco-precios/${id}/anular`]: {
    ...precio,
    anulado: { por: id, el: instante, motivo },
    version: 2,
  },
  '/compras/banco-precios/sincronizar': { incorporados: 1 },
  '/compras/indices/ipc-obra/2025-01': indice,
  [`/compras/proveedores/${proveedorId}/evaluaciones`]: evaluacion,
  '/compras/acuerdos-marco': acuerdo,
  [`/compras/acuerdos-marco/${id}`]: { ...acuerdo, version: 2 },
  [`/compras/acuerdos-marco/${id}/activar`]: {
    ...acuerdo,
    estado: 'vigente',
    aprobadoPor: proveedorId,
    aprobadoEl: instante,
    version: 2,
  },
  [`/compras/acuerdos-marco/${id}/cancelar`]: {
    ...acuerdo,
    estado: 'cancelado',
    canceladoPor: proveedorId,
    canceladoEl: instante,
    version: 2,
  },
  '/compras/excepciones': excepcion,
  [`/compras/excepciones/${id}/decidir`]: {
    ...excepcion,
    estado: 'aprobada',
    decididaPor: proveedorId,
    decididaEl: instante,
    nota: motivo,
    version: 2,
  },
  '/compras/indicadores/2025-01/cerrar': {
    ...cuadro,
    cerrado: true,
    huella: 'a'.repeat(64),
  },
};
const http = vi.fn(async (url: string, init?: RequestInit) => {
  const { pathname } = new URL(url);
  return Response.json(
    !init?.method || init.method === 'GET'
      ? consultas.find((c) => c[1].split('?')[0] === pathname)![3]
      : RESPUESTAS[pathname],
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
const INVALIDO = problema(400, 'VALIDATION_ERROR');

beforeEach(async () => {
  http.mockClear();
  vi.stubGlobal('fetch', http);
  servidor = new McpServer({ name: 'compra-estrategica', version: '1' });
  registrarCompraEstrategica(servidor);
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

it('publica ocho consultas y doce escrituras', async () => {
  const { tools } = await cliente.listTools();
  const nombres = (lectura: boolean) =>
    tools
      .filter((t) => t.annotations?.readOnlyHint === lectura)
      .map((t) => t.name);
  expect(tools).toHaveLength(20);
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
  ['evaluaciones_proveedor', { proveedorId: 'mal' }],
  ['acuerdo_marco', { id: 'mal' }],
  ['cuadro_compras', { periodo: '2025-13' }],
  ['banco_precios', { companyId: id }],
  ['alertas_compras', { companyId: id }],
  ['crear_acuerdo_marco', { ...acuerdoEntrada, plazoPagoDias: 'x' }],
  ['crear_acuerdo_marco', { ...acuerdoEntrada, tramos: 'mal' }],
  ['editar_acuerdo_marco', { id, version: 1, ...acuerdoEntrada, tramos: {} }],
  ['alta_precio_manual', { ...precioEntrada, desconocida: true }],
  ['anular_precio', { id: 'mal', version: 1, motivo }],
  ['fijar_indice_precio', { serie, periodo: '2025-13', ...indiceEntrada }],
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

it('fijar_indice_precio solo manda If-Match al corregir', async () => {
  const entrada = { serie, periodo, ...indiceEntrada };
  expect((await llamar('fijar_indice_precio', entrada)).isError).toBeFalsy();
  expect(cabeceras()).not.toHaveProperty('If-Match');
  expect(
    (await llamar('fijar_indice_precio', { ...entrada, version: 3 })).isError,
  ).toBeFalsy();
  expect(cabeceras(1)['If-Match']).toBe('"3"');
  expect(http).toHaveBeenCalledTimes(2);
  for (const [url, init] of http.mock.calls) {
    expect(new URL(url).pathname).toBe('/compras/indices/ipc-obra/2025-01');
    expect(init!.method).toBe('PUT');
    expect(JSON.parse(init!.body as string)).toEqual(indiceEntrada);
  }
});

it('deja pasar los nulos que admite el contrato', async () => {
  const r = await llamar('crear_acuerdo_marco', {
    ...acuerdoEntrada,
    notas: null,
  });
  expect(r.isError, JSON.stringify(r.structuredContent)).toBeFalsy();
  expect(JSON.parse(http.mock.calls[0][1]!.body as string)).toMatchObject({
    notas: null,
  });
});

it('activar_acuerdo_marco propaga el problema RFC 7807 de segregación', async () => {
  http.mockResolvedValueOnce(
    Response.json(
      {
        type: 'about:blank',
        title: 'Forbidden',
        status: 403,
        errorCode: 'SOD_CONFLICT',
        detail: 'Quien preparó el acuerdo no puede aprobarlo.',
      },
      { status: 403, headers: { 'Content-Type': 'application/problem+json' } },
    ),
  );
  expect(
    await llamar('activar_acuerdo_marco', { id, version: 1 }),
  ).toMatchObject(problema(403, 'SOD_CONFLICT'));
  expect(http).toHaveBeenCalledTimes(1);
  expect(new URL(http.mock.calls[0][0]).pathname).toBe(
    `/compras/acuerdos-marco/${id}/activar`,
  );
});
