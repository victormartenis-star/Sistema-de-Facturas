import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { registrarRevisionPrecios } from './revision-precios';

const id = 'a1111111-1111-4111-8111-111111111111';
const otro = 'b2222222-2222-4222-8222-222222222222';
const fecha = '2025-01-31';
const instante = '2025-01-31T12:00:00.000Z';
const motivo = 'Motivo sintético de prueba';
const base = `/contratos/${id}/revision-precios`;
const formulaEntrada = {
  tipo: 'oficial',
  referencia: 'Fórmula sintética',
  terminos: [
    { indice: 'IND-A', coeficientePb: 3000 },
    { indice: 'IND-B', coeficientePb: 5500 },
  ],
  fijoPb: 1500,
  periodoBase: '2024-01',
  fechaFormalizacion: '2024-01-15',
  mesesMinimos: 24,
  minimoEjecutadoPb: 2000,
  franquiciaPb: 0,
  decimalesKt: 3,
  periodosExcluidos: [],
  notas: 'Fórmula sintética',
};
const formula = {
  id,
  version: 1,
  contratoObraId: id,
  contratoSubcontrataId: null,
  parentFormulaId: null,
  transferBps: null,
  projectId: id,
  kind: 'oficial',
  reference: 'Fórmula sintética',
  terms: [
    { indice: 'IND-A', coeficientePb: 3000, baseMicro: null },
    { indice: 'IND-B', coeficientePb: 5500, baseMicro: null },
  ],
  fixedBps: 1500,
  basePeriod: '2024-01',
  startDate: '2024-01-15',
  minMonths: 24,
  minExecutedBps: 2000,
  franchiseBps: 0,
  ktDecimals: 3,
  excludedPeriods: [],
  status: 'borrador',
  createdBy: id,
  updatedBy: id,
  activatedBy: null,
  activatedAt: null,
  cancelledBy: null,
  cancelledAt: null,
  cancelReason: null,
  notes: 'Fórmula sintética',
};
const revision = {
  id,
  version: 1,
  formulaId: id,
  projectId: id,
  certificationId: id,
  certSubcontrataId: null,
  period: '2026-03',
  previousCents: '0',
  cumulativeCents: '15000000',
  revisableCents: '15000000',
  excludedCents: '0',
  ktMicro: '1035000',
  amountCents: '525000',
  applies: true,
  reason: null,
  indices: [
    {
      indice: 'IND-A',
      coeficientePb: 3000,
      baseMicro: '1000000',
      actualMicro: '1050000',
      revision: 1,
      definitivo: false,
    },
  ],
  provisional: true,
  status: 'calculada',
  invoiceId: null,
  journalEntryId: null,
  createdBy: id,
  invoicedBy: null,
  invoicedAt: null,
  cancelledBy: null,
  cancelledAt: null,
  cancelReason: null,
};
const indice = {
  id,
  code: 'IND-A',
  period: '2026-03',
  revision: 1,
  valueMicro: '1050000',
  definitive: false,
  source: 'Fuente sintética',
  createdAt: instante,
};
const clasificacion = {
  id,
  version: 1,
  groupCode: 'C',
  subgroup: 2,
  category: 3,
  resolutionDate: '2025-01-01',
  expiryDate: '2028-01-01',
  reference: null,
};
const reclamacion = {
  id,
  version: 1,
  contratoObraId: id,
  projectId: id,
  invoiceId: otro,
  principalCents: '10000000',
  certificationDate: '2025-01-01',
  dueDate: '2025-03-02',
  paymentDate: '2025-05-31',
  rateBps: 1215,
  days: 90,
  amountCents: '299589',
  status: 'reclamada',
  createdBy: id,
  collectedBy: null,
  collectedAt: null,
  collectionDate: null,
  journalEntryId: null,
  notes: null,
};
const consultas: [string, string, Record<string, unknown>, unknown][] = [
  [
    'revision_precios_contrato',
    base,
    { contratoId: id },
    {
      contrato: {
        id,
        projectId: id,
        contactId: otro,
        tipo: 'principal',
        importe: '100000.00',
      },
      formulas: [formula],
      revisiones: [revision],
      pendientes: [
        { id: otro, seq: 2, certDate: fecha, periodAmount: '1000.00' },
      ],
    },
  ],
  [
    'garantias_contrato',
    `/contratos/${id}/garantias`,
    { contratoId: id },
    {
      avales: [
        {
          id,
          reference: 'AV-1',
          type: 'garantia_definitiva',
          issuer: 'Banco sintético',
          status: 'vigente',
          amount: '5000.00',
          outstandingAmount: '5000.00',
          commissionsAmount: '10.00',
          accruedCommission: '0.00',
          issueDate: fecha,
          expiryDate: null,
        },
      ],
      definitivaExigible: '5000.00',
      definitivaCubierta: '5000.00',
      faltaDefinitiva: '0.00',
      costeAvales: '10.00',
    },
  ],
  [
    'intereses_demora_contrato',
    `/contratos/${id}/intereses-demora`,
    { contratoId: id },
    [reclamacion],
  ],
  [
    'indices_oficiales',
    '/indices?codigo=IND-A&desde=2026-01',
    { codigo: 'IND-A', desde: '2026-01' },
    [indice],
  ],
  [
    'clasificacion_contratista',
    '/clasificacion-contratista',
    {},
    [{ ...clasificacion, estado: 'vigente' }],
  ],
  [
    'requisito_clasificacion',
    '/clasificacion-contratista/requisito?grupo=C&subgrupo=2&valorEstimadoCentimos=100000000&plazoMeses=12',
    {
      grupo: 'C',
      subgrupo: 2,
      valorEstimadoCentimos: '100000000',
      plazoMeses: 12,
    },
    {
      exigible: true,
      anualidadCentimos: '100000000',
      categoriaExigida: 3,
      categoriaPropia: 3,
      estado: 'vigente',
      cumple: true,
    },
  ],
];
const facturar = { invoiceNumber: 'REV-1', issueDate: fecha, isp: false };
const importar = {
  fuente: 'Fuente sintética',
  indices: [
    { codigo: 'IND-A', periodo: '2026-03', valor: '1.05', definitivo: false },
  ],
};
const clasificacionEntrada = {
  grupo: 'C',
  subgrupo: 2,
  categoria: 3,
  fechaResolucion: '2025-01-01',
  caducidad: '2028-01-01',
  referencia: 'REF-1',
};
const reclamar = {
  invoiceId: otro,
  fechaCertificacion: '2025-01-01',
  fechaPago: '2025-05-31',
  tipoPb: 1215,
};
const escrituras: [
  string,
  string,
  string,
  Record<string, unknown>,
  Record<string, unknown>,
][] = [
  [
    'crear_formula_revision',
    'POST',
    base,
    { contratoId: id, ...formulaEntrada },
    formulaEntrada,
  ],
  [
    'editar_formula_revision',
    'PUT',
    `${base}/${otro}`,
    { contratoId: id, formulaId: otro, version: 1, ...formulaEntrada },
    formulaEntrada,
  ],
  [
    'activar_formula_revision',
    'POST',
    `${base}/${otro}/activar`,
    { contratoId: id, formulaId: otro, version: 1 },
    {},
  ],
  [
    'anular_formula_revision',
    'POST',
    `${base}/${otro}/anular`,
    { contratoId: id, formulaId: otro, version: 1, motivo },
    { motivo },
  ],
  [
    'trasladar_revision_subcontrata',
    'POST',
    `${base}/${otro}/traslados`,
    {
      contratoId: id,
      formulaId: otro,
      contratoSubcontrataId: id,
      trasladoPb: 10000,
    },
    { contratoSubcontrataId: id, trasladoPb: 10000 },
  ],
  [
    'calcular_revision_precios',
    'POST',
    `${base}/calcular`,
    { contratoId: id, certificationId: otro },
    { certificationId: otro },
  ],
  [
    'facturar_revision_precios',
    'POST',
    `${base}/revisiones/${otro}/facturar`,
    { contratoId: id, revisionId: otro, version: 1, ...facturar },
    facturar,
  ],
  [
    'anular_revision_precios',
    'POST',
    `${base}/revisiones/${otro}/anular`,
    { contratoId: id, revisionId: otro, version: 1, motivo },
    { motivo },
  ],
  [
    'importar_indices_oficiales',
    'POST',
    '/indices/importar',
    importar,
    importar,
  ],
  [
    'registrar_clasificacion_contratista',
    'POST',
    '/clasificacion-contratista',
    clasificacionEntrada,
    clasificacionEntrada,
  ],
  [
    'reclamar_intereses_demora',
    'POST',
    `/contratos/${id}/intereses-demora`,
    { contratoId: id, ...reclamar },
    reclamar,
  ],
  [
    'cobrar_intereses_demora',
    'POST',
    `/contratos/${id}/intereses-demora/${otro}/cobrar`,
    { contratoId: id, reclamacionId: otro, version: 1, fechaCobro: fecha },
    { fechaCobro: fecha },
  ],
];
const RESPUESTAS: Record<string, unknown> = {
  [base]: formula,
  [`${base}/${otro}`]: { ...formula, version: 2 },
  [`${base}/${otro}/activar`]: {
    ...formula,
    status: 'vigente',
    activatedBy: otro,
    activatedAt: instante,
    version: 2,
  },
  [`${base}/${otro}/anular`]: {
    ...formula,
    status: 'anulada',
    cancelledBy: otro,
    cancelledAt: instante,
    cancelReason: motivo,
    version: 2,
  },
  [`${base}/${otro}/traslados`]: {
    ...formula,
    contratoSubcontrataId: id,
    parentFormulaId: otro,
    transferBps: 10000,
  },
  [`${base}/calcular`]: revision,
  [`${base}/revisiones/${otro}/facturar`]: {
    ...revision,
    status: 'facturada',
    invoiceId: otro,
    journalEntryId: otro,
    invoicedBy: otro,
    invoicedAt: instante,
    version: 2,
  },
  [`${base}/revisiones/${otro}/anular`]: {
    ...revision,
    status: 'anulada',
    cancelledBy: otro,
    cancelledAt: instante,
    cancelReason: motivo,
    version: 2,
  },
  '/indices/importar': { importados: 1, sinCambios: 0, indices: [indice] },
  '/clasificacion-contratista': clasificacion,
  [`/contratos/${id}/intereses-demora`]: reclamacion,
  [`/contratos/${id}/intereses-demora/${otro}/cobrar`]: {
    ...reclamacion,
    status: 'cobrada',
    collectedBy: otro,
    collectedAt: instante,
    collectionDate: fecha,
    journalEntryId: otro,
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
  servidor = new McpServer({ name: 'revision-precios', version: '1' });
  registrarRevisionPrecios(servidor);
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

it('publica seis consultas y doce escrituras', async () => {
  const { tools } = await cliente.listTools();
  const nombres = (lectura: boolean) =>
    tools
      .filter((t) => t.annotations?.readOnlyHint === lectura)
      .map((t) => t.name);
  expect(tools).toHaveLength(18);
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
  ['revision_precios_contrato', { contratoId: 'mal' }],
  ['revision_precios_contrato', { contratoId: id, companyId: id }],
  ['garantias_contrato', { contratoId: 'mal' }],
  ['indices_oficiales', { desde: '2026-13' }],
  ['clasificacion_contratista', { companyId: id }],
  ['requisito_clasificacion', { grupo: 'Z', subgrupo: 1, plazoMeses: 12 }],
  [
    'crear_formula_revision',
    { contratoId: id, ...formulaEntrada, fijoPb: 'x' },
  ],
  [
    'crear_formula_revision',
    { contratoId: id, ...formulaEntrada, fijoPb: 1000 },
  ],
  ['calcular_revision_precios', { contratoId: id }],
  [
    'calcular_revision_precios',
    { contratoId: id, certificationId: otro, certSubcontrataId: otro },
  ],
  [
    'facturar_revision_precios',
    { contratoId: id, revisionId: 'mal', version: 1, ...facturar },
  ],
  [
    'importar_indices_oficiales',
    {
      ...importar,
      indices: [{ codigo: 'IND-A', periodo: '2026-03', valor: '1,05' }],
    },
  ],
  [
    'registrar_clasificacion_contratista',
    { ...clasificacionEntrada, categoria: 7 },
  ],
  [
    'reclamar_intereses_demora',
    { contratoId: id, ...reclamar, desconocida: true },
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

it('activar_formula_revision propaga el problema RFC 7807 de segregación', async () => {
  http.mockResolvedValueOnce(
    Response.json(
      {
        type: 'about:blank',
        title: 'Forbidden',
        status: 403,
        errorCode: 'SOD_CONFLICT',
        detail: 'Quien preparó la fórmula no puede activarla.',
      },
      { status: 403, headers: { 'Content-Type': 'application/problem+json' } },
    ),
  );
  expect(
    await llamar('activar_formula_revision', {
      contratoId: id,
      formulaId: otro,
      version: 1,
    }),
  ).toMatchObject(problema(403, 'SOD_CONFLICT'));
  expect(http).toHaveBeenCalledTimes(1);
});
