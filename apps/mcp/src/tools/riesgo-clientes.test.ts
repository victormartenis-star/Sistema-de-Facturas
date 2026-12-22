import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { registrarRiesgoClientes } from './riesgo-clientes';

// Datos sintéticos.
const id = 'a1111111-1111-4111-8111-111111111111';
const instante = '2026-09-30T12:00:00.000Z';
const exposicion = {
  pendienteCobro: '9007199254740993',
  retenciones: '0',
  produccionSinFacturar: '0',
  avales: '0',
  abonosPendientes: '0',
  ofertasPonderadas: '0',
  total: '9007199254740993',
};
const evaluacion = {
  estado: 'superado',
  bloquea: true,
  exposicion: '9007199254740993',
  limite: '100000',
  disponible: '0',
  exceso: '9007199254640993',
  usoPb: 99999,
};
const propuesta = {
  importeCentimos: '100000',
  modo: 'bloqueo',
  fechaRevision: '2027-06-30',
  motivo: 'Límite sintético de prueba',
};
const limite = {
  id,
  contactId: id,
  version: 1,
  importe: '100000',
  modo: 'bloqueo',
  fechaRevision: '2027-06-30',
  motivo: 'Límite sintético de prueba',
  estado: 'propuesto',
  creadoPor: id,
  creadoEn: instante,
  revisadoPor: null,
  revisadoEn: null,
  motivoRevision: null,
  sustituidoEn: null,
};
const reclamacion = {
  id,
  fecha: '2026-02-15',
  origen: 'manual',
  tipoDemoraPb: 1015,
  cartas: 1,
  pendiente: '121000',
  intereses: '1211',
  candidatosDudoso: 0,
  creadoPor: id,
  creadoEn: instante,
  detalle: [
    {
      id,
      contactId: id,
      cliente: 'Cliente sintético',
      invoiceId: id,
      milestoneId: id,
      nivel: 2,
      plantilla: 'reclamacion',
      vencimiento: '2026-01-10',
      diasVencido: 36,
      pendiente: '121000',
      intereses: '1211',
      indemnizacion: '4000',
      texto: 'Carta sintética',
    },
  ],
};
const seguro = {
  aseguradora: 'Aseguradora sintética',
  poliza: 'SC70-1',
  coberturaPb: 9000,
  desde: '2026-01-01',
  hasta: '2026-12-31',
  plazoAvisoDias: 60,
};
type Caso = [string, string, Record<string, unknown>, unknown];
const consultas: Caso[] = [
  [
    'riesgo_clientes',
    '/clientes/riesgo?fecha=2026-03-01',
    { fecha: '2026-03-01' },
    [
      {
        contactId: id,
        nombre: 'Cliente sintético',
        nif: null,
        exposicion,
        vencido: '0',
        evaluacion,
        limitePropuesto: limite,
        puntos: 85,
        clase: 'A',
      },
    ],
  ],
  [
    'riesgo_cliente',
    `/clientes/${id}/riesgo?fecha=2026-03-01&importe=5000`,
    { clienteId: id, fecha: '2026-03-01', importe: '5000' },
    {
      cliente: { id, nombre: 'Cliente sintético', nif: null },
      fecha: '2026-03-01',
      exposicion,
      limite: null,
      limitePropuesto: null,
      revisionVencida: false,
      evaluacion,
      scoring: {
        puntos: 85,
        clase: 'A',
        factores: [{ factor: 'retraso', puntos: 0 }],
        anterior: null,
      },
      historial: {
        retrasoMedioDias: 0,
        vencidoPb: 0,
        antiguedadMeses: 1,
        incidencias: 0,
        volumen12m: '121000',
      },
      tipoDemoraPb: null,
      vencimientos: [],
      seguro: null,
      cartas: [],
    },
  ],
  [
    'limites_riesgo_clientes',
    '/clientes/limites?estado=propuesto',
    { estado: 'propuesto' },
    [{ ...limite, cliente: 'Cliente sintético' }],
  ],
  [
    'reclamaciones_cobro',
    '/cobros/reclamaciones?desde=2026-01-01&hasta=2026-03-01',
    { desde: '2026-01-01', hasta: '2026-03-01' },
    [reclamacion],
  ],
  [
    'prevision_cobros_clientes',
    '/cobros/prevision?fecha=2026-03-01&meses=6',
    { fecha: '2026-03-01', meses: 6 },
    {
      fecha: '2026-03-01',
      meses: 6,
      pendiente: '121000',
      esperado: '78650',
      porMes: [{ mes: '2026-03', pendiente: '121000', esperado: '78650' }],
      posterior: { pendiente: '0', esperado: '0' },
      porCliente: [],
    },
  ],
  [
    'alertas_cobros',
    '/cobros/alertas',
    {},
    [
      {
        tipo: 'limite_superado',
        contactId: id,
        cliente: 'Cliente sintético',
        detalle: 'Detalle',
        importe: '1',
      },
    ],
  ],
  [
    'seguros_credito',
    '/cobros/seguros-credito?fecha=2026-06-30',
    { fecha: '2026-06-30' },
    [
      {
        id,
        contactId: id,
        cliente: 'Cliente sintético',
        cobertura: '50000',
        ...seguro,
      },
    ],
  ],
];
const escrituras: Caso[] = [
  [
    'proponer_limite_riesgo',
    `/clientes/${id}/limite`,
    { clienteId: id, ...propuesta },
    limite,
  ],
  [
    'aprobar_limite_riesgo',
    `/clientes/limites/${id}/aprobar`,
    { limiteId: id, version: 1 },
    { ...limite, estado: 'aprobado', version: 2 },
  ],
  [
    'rechazar_limite_riesgo',
    `/clientes/limites/${id}/rechazar`,
    { limiteId: id, version: 1, motivo: 'Falta el informe comercial' },
    { ...limite, estado: 'rechazado', version: 2 },
  ],
  [
    'ejecutar_reclamaciones_cobro',
    '/cobros/reclamaciones/ejecutar',
    { fecha: '2026-02-15', tipoDemoraPb: 1015 },
    { ...reclamacion, candidatosDudosoFacturas: [], scorings: 1 },
  ],
  [
    'registrar_seguro_credito',
    '/cobros/seguros-credito',
    { contactId: id, coberturaCentimos: '50000', ...seguro },
    { id, contactId: id, cobertura: '50000', ...seguro },
  ],
];
const casos = [...consultas, ...escrituras];
const http = vi.fn<typeof fetch>();
let servidor: McpServer;
let cliente: Client;
beforeEach(async () => {
  http.mockReset();
  vi.stubGlobal('fetch', http);
  servidor = new McpServer({ name: 'riesgo', version: '1' });
  registrarRiesgoClientes(servidor);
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
it.each(casos)(
  '%s mantiene URL, respuesta y cabeceras',
  async (name, ruta, args, respuesta) => {
    http.mockResolvedValueOnce(Response.json(respuesta));
    const escritura = escrituras.some((c) => c[0] === name);
    const r = await cliente.callTool({
      name,
      arguments: {
        ...args,
        ...(escritura ? { clave: 'peticion-sintetica' } : {}),
      },
    });
    expect(r.isError, JSON.stringify(r)).toBeFalsy();
    expect(r.structuredContent).toEqual({
      resultado: Array.isArray(respuesta) ? { items: respuesta } : respuesta,
    });
    const [url, init] = http.mock.calls[0]!;
    const u = new URL(String(url));
    expect(u.pathname + u.search).toBe(ruta);
    if (escritura) {
      expect(init?.method).toBe(
        name === 'proponer_limite_riesgo' ? 'PUT' : 'POST',
      );
      expect(init?.headers).toMatchObject({
        'Idempotency-Key': 'peticion-sintetica',
      });
    }
    if ('version' in args)
      expect(init?.headers).toMatchObject({ 'If-Match': '"1"' });
  },
);
it.each(casos)('%s conserva errores RFC 7807', async (name, _ruta, args) => {
  http.mockResolvedValueOnce(
    Response.json(
      { status: 403, errorCode: 'SOD_CONFLICT', detail: 'Decide otra persona' },
      { status: 403 },
    ),
  );
  expect(await cliente.callTool({ name, arguments: args })).toMatchObject({
    isError: true,
    structuredContent: {
      resultado: { status: 403, errorCode: 'SOD_CONFLICT' },
    },
  });
});
it.each([0, -1, 1.5])('no envía una versión inválida %s', async (version) => {
  expect(
    await cliente.callTool({
      name: 'aprobar_limite_riesgo',
      arguments: { limiteId: id, version },
    }),
  ).toMatchObject({ isError: true });
  expect(http).not.toHaveBeenCalled();
});
it('rechaza empresa inyectada y céntimos decimales antes de HTTP', async () => {
  for (const extra of [{ companyId: id }, { importeCentimos: '1.5' }]) {
    expect(
      await cliente.callTool({
        name: 'proponer_limite_riesgo',
        arguments: { clienteId: id, ...propuesta, ...extra },
      }),
    ).toMatchObject({ isError: true });
  }
  expect(http).not.toHaveBeenCalled();
});
