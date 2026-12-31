import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { registrarEconomiaObra } from './economia-obra';

const id = 'a1111111-1111-4111-8111-111111111111';
const projectId = id;
const periodo = '2025-01';
const corte = '2025-01-31';
const instante = '2025-01-31T12:00:00Z';
const huella = 'a'.repeat(64);
const motivo = 'Motivo sintético de prueba';
const obra = {
  id,
  codigo: 'TEST',
  nombre: 'Obra sintética',
  estado: 'en_curso',
  finPrevisto: null,
};
const cartera = {
  pendiente: '100',
  margenPendiente: '20',
  calendario: [{ periodo: '2025-02', importe: '100' }],
};
const grupo = {
  obras: 1,
  contrato: '100',
  costeEac: '80',
  margen: '20',
  margenPb: 2000,
};
const resumen = {
  obras: 1,
  sinContrato: 0,
  contrato: '100',
  costeEac: '80',
  margenFinObra: '20',
  margenFinObraPb: 2000,
  ejecutada: '0',
  cartera: '100',
  margenCartera: '20',
  produccionDoceMeses: '0',
  mesesCartera: null,
  calendario: cartera.calendario,
};
const fila = {
  obra,
  contrato: '100',
  ejecutada: '0',
  cartera,
  margenFinObra: '20',
  produccionDoceMeses: '0',
};
const ficha = {
  obra,
  periodo,
  corte,
  perfil: null,
  magnitudes: {
    contrato: '100',
    presupuestoCoste: '80',
    costeReal: '0',
    costeEac: '80',
    ejecutada: '0',
    certificada: '0',
    facturada: '0',
    cobrada: '0',
    terminada: false,
  },
  cascada: [],
  margenFinObra: '20',
  curvas: [],
  cartera,
  produccionDoceMeses: '0',
  evm: { cpi: null, spi: null },
  provision: { necesaria: '0', anterior: '0', ajuste: '0' },
  retencionesPendientes: '0',
  avisos: [],
};
const riesgo = {
  id,
  projectId,
  codigo: obra.codigo,
  nombre: obra.nombre,
  tipo: 'cpi_bajo',
  severidad: 'media',
  valor: '9000',
  umbral: '9500',
  detalle: {},
  estado: 'abierta',
  detectadoEn: instante,
  vistoEn: instante,
  reconocidoPor: null,
  reconocidoEn: null,
  motivo: null,
  resueltoEn: null,
  version: 1,
};
const comentario = {
  id,
  projectId,
  codigo: obra.codigo,
  nombre: obra.nombre,
  comentario: null,
  comentarioPor: null,
  comentarioEn: null,
  version: 1,
};
const finales = {
  ventaFinal: '100',
  costeFinal: '80',
  retencionesPendientes: '0',
  avalesPendientes: '0',
};
const cifras = {
  ...finales,
  fecha: corte,
  margenFinal: '20',
  margenFinalPb: 2000,
  margenEstudio: null,
  margenEstudioPb: null,
  facturado: '100',
  cobrado: '100',
};
const cierre = {
  id,
  projectId,
  estado: 'borrador',
  lecciones: 'Lecciones sintéticas',
  cifras,
  ...finales,
  preparadoPor: id,
  aprobadoPor: null,
  aprobadoEn: null,
  version: 1,
};
const E = '/obras/economia';
const O = `/obras/${id}/economia`;
const consultas: [string, string, Record<string, unknown>, unknown][] = [
  [
    'ficha_economica_obra',
    `${O}?periodo=${periodo}`,
    { projectId, periodo },
    { ...ficha, modificadosAprobados: '0', notas: [] },
  ],
  [
    'cartera_obras',
    `${E}/cartera?periodo=${periodo}`,
    { periodo },
    { periodo, corte, obras: [fila], total: resumen },
  ],
  [
    'rentabilidad_obras',
    `${E}/rentabilidad?periodo=${periodo}`,
    { periodo },
    {
      periodo,
      corte,
      sinContrato: 0,
      porTipologia: [{ ...grupo, clave: 'otra' }],
      porCliente: [{ ...grupo, clave: id, nombre: 'Cliente sintético' }],
      total: { ...grupo, clave: 'total' },
    },
  ],
  [
    'riesgos_obras',
    `${E}/riesgos?estado=abierta&projectId=${id}`,
    { projectId, estado: 'abierta' },
    [riesgo],
  ],
  [
    'comite_obras',
    `${E}/comite/${periodo}`,
    { periodo },
    {
      periodo,
      congelado: true,
      corte,
      congeladoPor: id,
      congeladoEn: instante,
      huella,
      resumen,
      fichas: [{ ...comentario, ficha }],
    },
  ],
  [
    'comite_obras',
    `${E}/comite/${periodo}`,
    { periodo },
    { periodo, congelado: false, fichas: [{ ...comentario, ficha: null }] },
  ],
  ['cierre_obra', `${O}/cierre`, { projectId }, cierre],
  [
    'cierre_obra',
    `${O}/cierre`,
    { projectId },
    { projectId, estado: null, propuesta: cifras },
  ],
];
const escrituras = [
  'fijar_perfil_economico_obra',
  'evaluar_riesgos_obras',
  'reconocer_riesgo_obra',
  'comentar_comite_obra',
  'congelar_comite_obras',
  'guardar_cierre_obra',
  'aprobar_cierre_obra',
];
const RESPUESTAS: Record<string, unknown> = {
  [`${O}/perfil`]: {
    id,
    projectId,
    tipologia: 'otra',
    clienteId: null,
    ventaOfertaCentimos: null,
    costeEstudioCentimos: null,
    objetivoMargenPb: null,
    fuente: null,
    version: 1,
  },
  [`${E}/comite/${periodo}`]: { id, periodo, corte, huella, obras: 1, resumen },
  [`${E}/riesgos/${id}/reconocer`]: {
    ...riesgo,
    estado: 'reconocida',
    reconocidoPor: id,
    reconocidoEn: instante,
    motivo,
    version: 2,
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
  servidor = new McpServer({ name: 'economia-obra', version: '1' });
  registrarEconomiaObra(servidor);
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

it('publica seis consultas y siete escrituras', async () => {
  const { tools } = await cliente.listTools();
  const nombres = (lectura: boolean) =>
    tools
      .filter((t) => t.annotations?.readOnlyHint === lectura)
      .map((t) => t.name);
  expect(tools).toHaveLength(13);
  expect(nombres(true)).toEqual([...new Set(consultas.map((c) => c[0]))]);
  expect(nombres(false)).toEqual(escrituras);
});

it.each(consultas)(
  '%s consulta la URL y devuelve el DTO (caso %#)',
  async (nombre, ruta, entrada, respuesta) => {
    http.mockResolvedValueOnce(Response.json(respuesta));
    const r = await llamar(nombre, entrada);
    expect(r.isError, JSON.stringify(r.structuredContent)).toBeFalsy();
    expect(r.structuredContent).toEqual({
      resultado: nombre === 'riesgos_obras' ? { items: respuesta } : respuesta,
    });
    expect(http).toHaveBeenCalledTimes(1);
    const url = new URL(http.mock.calls[0][0]);
    expect(url.pathname + url.search).toBe(ruta);
  },
);

it('rechaza UUID, periodo o clave desconocida antes de llamar a la API', async () => {
  for (const entrada of [
    { projectId: 'mal' },
    { projectId, periodo: '2025-13' },
    { projectId, companyId: id },
  ])
    expect(await llamar('ficha_economica_obra', entrada)).toMatchObject(
      INVALIDO,
    );
  expect(http).not.toHaveBeenCalled();
});

it('fijar_perfil_economico_obra solo manda If-Match al corregir', async () => {
  const entrada = { projectId, tipologia: 'otra' };
  expect(
    (await llamar('fijar_perfil_economico_obra', entrada)).isError,
  ).toBeFalsy();
  expect(cabeceras()).not.toHaveProperty('If-Match');
  expect(
    (await llamar('fijar_perfil_economico_obra', { ...entrada, version: 3 }))
      .isError,
  ).toBeFalsy();
  expect(cabeceras(1)['If-Match']).toBe('"3"');
  for (const [url, init] of http.mock.calls) {
    expect(new URL(url).pathname).toBe(`${O}/perfil`);
    expect(init!.method).toBe('PUT');
    expect(JSON.parse(init!.body as string)).toEqual({ tipologia: 'otra' });
  }
});

it('reconocer_riesgo_obra exige la versión del aviso', async () => {
  expect((await llamar('reconocer_riesgo_obra', { id, motivo })).isError).toBe(
    true,
  );
  expect(http).not.toHaveBeenCalled();
  expect(
    (await llamar('reconocer_riesgo_obra', { id, motivo, version: 1 })).isError,
  ).toBeFalsy();
  expect(cabeceras()['If-Match']).toBe('"1"');
});

it('congelar_comite_obras manda su clave y un cuerpo vacío', async () => {
  expect(
    (await llamar('congelar_comite_obras', { periodo, clave: 'k' })).isError,
  ).toBeFalsy();
  const [url, init] = http.mock.calls[0];
  expect(new URL(url).pathname).toBe(`${E}/comite/${periodo}`);
  expect(init!.method).toBe('POST');
  expect(JSON.parse(init!.body as string)).toEqual({});
  expect(cabeceras()['Idempotency-Key']).toBe('k');
});

it('aprobar_cierre_obra propaga el problema RFC 7807 de segregación', async () => {
  http.mockResolvedValueOnce(
    Response.json(
      {
        type: 'about:blank',
        title: 'Forbidden',
        status: 403,
        errorCode: 'SOD_CONFLICT',
        detail: 'Quien preparó la ficha no puede aprobarla.',
      },
      { status: 403, headers: { 'Content-Type': 'application/problem+json' } },
    ),
  );
  expect(
    await llamar('aprobar_cierre_obra', { projectId, version: 1 }),
  ).toMatchObject(problema(403, 'SOD_CONFLICT'));
  expect(new URL(http.mock.calls[0][0]).pathname).toBe(`${O}/cierre/aprobar`);
});
