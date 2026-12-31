import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { registrarCalidadActivos } from './calidad-activos';

const id = 'a1111111-1111-4111-8111-111111111111';
const instante = '2026-09-30T12:00:00.000Z';
const expediente = {
  id,
  referencia: 'SINTETICO-59',
  tipo: 'existencias',
  cuenta: '3930',
  historico: false,
  projectId: id,
  invoiceId: null,
  contactId: null,
  fecha: '2026-09-01',
  motivo: 'Prueba de deterioro',
  valorContableCentimos: '9007199254740993',
  valorRecuperableCentimos: '10000',
  importeCentimos: '10000',
  reclasificadoCentimos: '0',
  revertidoCentimos: '0',
  recuperadoCentimos: '0',
  vigenteCentimos: '10000',
  documentos: [],
  deudorPublico: false,
  deudorVinculado: false,
  estado: 'propuesto',
  propuestoPor: id,
  propuestoEn: instante,
  revisadoPor: null,
  revisadoEn: null,
  motivoRevision: null,
  deducible: null,
  requisitosFiscales: null,
  ajusteFiscalId: null,
  asientoId: null,
  bajaEn: null,
  asientoBajaId: null,
  version: 1,
};
const checklist = {
  trimestre: '2026-T3',
  fecha: '2026-09-30',
  expedientesAbiertos: [],
  deterioroSinExpediente: [],
  dudososSinGestion: [],
  retencionesVencidas: { partidas: 0, centimos: '0' },
  alertas: 0,
};
const alta = {
  referencia: 'SINTETICO-59',
  tipo: 'existencias',
  cuenta: '3930',
  projectId: id,
  fecha: '2026-09-01',
  motivo: 'Prueba de deterioro',
  valorContableCentimos: '20000',
  valorRecuperableCentimos: '10000',
};
const casos: [string, string, Record<string, unknown>, unknown][] = [
  ['deterioros', '/deterioros', {}, { items: [expediente] }],
  [
    'deterioro',
    `/deterioros/${id}`,
    { expedienteId: id },
    { ...expediente, gestiones: [] },
  ],
  [
    'dudoso_cobro',
    '/dudoso-cobro?fecha=2026-09-30',
    { fecha: '2026-09-30' },
    {
      fecha: '2026-09-30',
      items: [],
      pendienteCentimos: '0',
      deterioroCentimos: '0',
      sinGestion: 0,
    },
  ],
  [
    'retenciones_calidad_activos',
    '/retenciones-obra',
    {},
    {
      fecha: '2026-09-30',
      items: [],
      totalCentimos: '0',
      vencidasCentimos: '0',
      tramos: [],
      previsionCobro: [],
    },
  ],
  [
    'revision_activos',
    '/deterioros/revision?trimestre=2026-T3',
    { trimestre: '2026-T3' },
    { ...checklist, firmada: null },
  ],
  ['proponer_deterioro', '/deterioros', alta, expediente],
  ...(['aprobar', 'rechazar', 'revertir', 'baja'] as const).map(
    (a) =>
      [
        `${a}_deterioro`,
        `/deterioros/${id}/${a}`,
        {
          expedienteId: id,
          version: 1,
          ...(a !== 'aprobar' ? { motivo: 'Decisión de prueba' } : {}),
          ...(['revertir', 'baja'].includes(a) ? { fecha: '2026-09-30' } : {}),
          ...(a === 'revertir' ? { importeCentimos: '10000' } : {}),
        },
        expediente,
      ] as [string, string, Record<string, unknown>, unknown],
  ),
  [
    'registrar_gestion_cobro',
    `/dudoso-cobro/${id}/gestiones`,
    {
      expedienteId: id,
      fecha: '2026-09-30',
      tipo: 'llamada',
      resultado: 'Sin respuesta',
    },
    {
      id,
      expedienteId: id,
      fecha: '2026-09-30',
      tipo: 'llamada',
      resultado: 'Sin respuesta',
      proximaAccion: null,
      proximaFecha: null,
      creadaPor: id,
      creadaEn: instante,
    },
  ],
  [
    'prevision_retencion',
    `/retenciones-obra/${id}/prevision`,
    {
      retencionId: id,
      version: 1,
      fechaPrevista: null,
      motivo: 'Volver al contrato',
    },
    { id, version: 2, fechaPrevista: null, motivo: 'Volver al contrato' },
  ],
  [
    'firmar_revision_activos',
    '/deterioros/revision',
    { trimestre: '2026-T3' },
    {
      id,
      trimestre: '2026-T3',
      checklist,
      notas: null,
      firmadaPor: id,
      firmadaEn: instante,
    },
  ],
];
const http = vi.fn<typeof fetch>();
let servidor: McpServer;
let cliente: Client;
beforeEach(async () => {
  http.mockReset();
  vi.stubGlobal('fetch', http);
  servidor = new McpServer({ name: 'activos', version: '1' });
  registrarCalidadActivos(servidor);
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
    const escritura = casos.findIndex((c) => c[0] === name) >= 5;
    const r = await cliente.callTool({
      name,
      arguments: {
        ...args,
        ...(escritura ? { clave: 'peticion-sintetica' } : {}),
      },
    });
    expect(r.isError, JSON.stringify(r)).toBeFalsy();
    expect(r.structuredContent).toEqual({ resultado: respuesta });
    const [url, init] = http.mock.calls[0]!;
    const u = new URL(String(url));
    expect(u.pathname + u.search).toBe(ruta);
    if (escritura) {
      expect(init?.method).toBe('POST');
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
      name: 'aprobar_deterioro',
      arguments: { expedienteId: id, version },
    }),
  ).toMatchObject({ isError: true });
  expect(http).not.toHaveBeenCalled();
});
it('rechaza empresa inyectada y céntimos decimales antes de HTTP', async () => {
  for (const extra of [
    { companyId: id },
    { valorRecuperableCentimos: '1.5' },
  ]) {
    expect(
      await cliente.callTool({
        name: 'proponer_deterioro',
        arguments: { ...alta, ...extra },
      }),
    ).toMatchObject({ isError: true });
  }
  expect(http).not.toHaveBeenCalled();
});
