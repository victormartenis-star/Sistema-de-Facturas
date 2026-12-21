import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { registrarFlotaLeasing } from './flota-leasing';

// Datos sintéticos.
const id = 'a1111111-1111-4111-8111-111111111111';
const instante = '2026-09-30T12:00:00.000Z';
const leasing = {
  id,
  referencia: 'SINTETICO-42',
  equipoId: id,
  contactId: null,
  fechaPrimeraCuota: '2026-01-15',
  plazoMeses: 48,
  principalCentimos: '9007199254740993',
  tipoInteresPb: 450,
  opcionCompraCentimos: '0',
  comisionCancelacionPb: 100,
  cuotaCentimos: '136824',
  estado: 'vigente',
  canceladoEn: null,
  costeCancelacionCentimos: null,
  estudioCancelacionId: null,
  notas: null,
  fecha: '2026-09-30',
  capitalVivoCentimos: '1000',
  cortoPlazoCentimos: '600',
  largoPlazoCentimos: '400',
  cuotasPendientes: 39,
  pagosPendientesCentimos: '1200',
  interesesPendientesCentimos: '200',
  proximaCuota: { fecha: '2026-10-15', importe: '136824' },
  creadoPor: id,
  creadoEn: instante,
  version: 1,
};
const estudio = {
  id,
  tipo: 'cancelacion',
  equipoId: id,
  leasingId: id,
  versionLeasing: 1,
  fecha: '2026-09-30',
  descripcion: 'Cancelación sintética',
  tasaDescuentoPb: 100,
  cajaDisponibleCentimos: '5000000',
  colchonCajaCentimos: '0',
  parametros: { comisionPb: 100 },
  resultado: { ahorro: '100' },
  recomendacion: 'cancelar',
  estado: 'propuesto',
  propuestoPor: id,
  propuestoEn: instante,
  revisadoPor: null,
  revisadoEn: null,
  motivoRevision: null,
  version: 1,
};
const poliza = {
  id,
  equipoId: id,
  numero: 'POL-SINTETICA',
  descripcion: 'Flota',
  inicio: '2026-01-01',
  fin: '2026-12-31',
  primaCentimos: '36500',
  primaPeriodoCentimos: '3100',
  version: 2,
};
const alta = {
  referencia: 'SINTETICO-42',
  equipoId: id,
  fechaPrimeraCuota: '2026-01-15',
  plazoMeses: 48,
  principalCentimos: '6000000',
  tipoInteresPb: 450,
};
const caja = {
  tasaDescuentoPb: 100,
  cajaDisponibleCentimos: '5000000',
};
type Caso = [string, string, Record<string, unknown>, unknown];
const consultas: Caso[] = [
  ['leasings', '/leasing?fecha=2026-09-30', { fecha: '2026-09-30' }, [leasing]],
  [
    'leasing_equipo',
    `/leasing/${id}?fecha=2026-09-30`,
    { leasingId: id, fecha: '2026-09-30' },
    { ...leasing, totalInteresesCentimos: '1', cuadro: [] },
  ],
  [
    'resumen_leasing',
    '/leasing/resumen',
    {},
    {
      fecha: '2026-09-30',
      contratosVigentes: 1,
      capitalVivoCentimos: '1000',
      cortoPlazoCentimos: '600',
      largoPlazoCentimos: '400',
      mayorLargoCentimos: '0',
      mayorCortoCentimos: '0',
      diferenciaCentimos: '-1000',
      reclasificacionPendienteCentimos: '600',
      interesesEjercicioCentimos: '50',
      mayorInteresesCentimos: '0',
    },
  ],
  [
    'estudios_leasing',
    '/leasing/estudios?estado=propuesto',
    { estado: 'propuesto' },
    [estudio],
  ],
  ['estudio_leasing', `/leasing/estudios/${id}`, { estudioId: id }, estudio],
  [
    'coste_total_equipo',
    `/flota/equipos/${id}/coste-total?desde=2026-01-01&hasta=2026-03-31&margenPb=1000`,
    { equipoId: id, desde: '2026-01-01', hasta: '2026-03-31', margenPb: 1000 },
    {
      equipoId: id,
      nombre: 'Pala sintética',
      desde: '2026-01-01',
      hasta: '2026-03-31',
      margenPb: 1000,
      horasTrabajadas: 150,
      imputadoObrasCentimos: '0',
      amortizacionCentimos: '500000',
      mantenimientoCentimos: '0',
      combustibleCentimos: '0',
      seguroCentimos: '0',
      otrosCentimos: '0',
      interesesLeasingCentimos: '250000',
      totalCentimos: '750000',
      costeHoraCentimos: '5000',
      tarifaConMargenCentimos: '5500',
      tarifaVigente: null,
      polizas: [poliza],
      avisos: [],
    },
  ],
  [
    'prevision_revisiones_equipo',
    `/flota/equipos/${id}/prevision`,
    { equipoId: id },
    {
      equipoId: id,
      nombre: 'Compresor sintético',
      fecha: '2026-10-11',
      ritmoDiaCentesimas: { horas: '1000', km: null, ciclos: null },
      planes: [
        {
          planId: id,
          nombre: 'Revisión 250 h',
          tipo: 'preventiva',
          criterios: [
            {
              criterio: 'horas',
              restante: '15000',
              fechaPrevista: '2026-10-26',
            },
          ],
          fechaPrevista: '2026-10-26',
          vencido: false,
        },
      ],
    },
  ],
  [
    'seguros_flota',
    '/flota/seguros?fecha=2026-06-30',
    { fecha: '2026-06-30' },
    {
      fecha: '2026-06-30',
      equipos: [
        {
          equipoId: id,
          nombre: 'Pala',
          codigo: null,
          cubierto: true,
          polizas: [poliza],
        },
      ],
      sinSeguro: 0,
    },
  ],
];
const escrituras: Caso[] = [
  ['alta_leasing', '/leasing', alta, leasing],
  [
    'proponer_compra_leasing',
    '/leasing/estudios',
    {
      fecha: '2026-11-02',
      descripcion: 'Contado o leasing',
      precioContadoCentimos: '6000000',
      plazoMeses: 48,
      tipoInteresPb: 450,
      fechaPrimeraCuota: '2026-12-02',
      ...caja,
    },
    {
      ...estudio,
      tipo: 'compra_leasing',
      leasingId: null,
      versionLeasing: null,
      recomendacion: 'comprar',
    },
  ],
  [
    'proponer_cancelacion_leasing',
    `/leasing/${id}/estudio-cancelacion`,
    { leasingId: id, fecha: '2026-09-30', ...caja },
    estudio,
  ],
  [
    'aprobar_estudio_leasing',
    `/leasing/estudios/${id}/aprobar`,
    { estudioId: id, version: 1 },
    { ...estudio, estado: 'aprobado', version: 2 },
  ],
  [
    'rechazar_estudio_leasing',
    `/leasing/estudios/${id}/rechazar`,
    { estudioId: id, version: 1, motivo: 'Se conserva la caja este trimestre' },
    { ...estudio, estado: 'rechazado', version: 2 },
  ],
  [
    'vincular_seguro_flota',
    `/flota/seguros/${id}/equipo`,
    { polizaId: id, version: 1, equipoId: null },
    { id, numero: 'POL-SINTETICA', equipoId: null, version: 2 },
  ],
];
const casos = [...consultas, ...escrituras];
const http = vi.fn<typeof fetch>();
let servidor: McpServer;
let cliente: Client;
beforeEach(async () => {
  http.mockReset();
  vi.stubGlobal('fetch', http);
  servidor = new McpServer({ name: 'flota', version: '1' });
  registrarFlotaLeasing(servidor);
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
      name: 'aprobar_estudio_leasing',
      arguments: { estudioId: id, version },
    }),
  ).toMatchObject({ isError: true });
  expect(http).not.toHaveBeenCalled();
});
it('rechaza empresa inyectada y céntimos decimales antes de HTTP', async () => {
  for (const extra of [{ companyId: id }, { principalCentimos: '1.5' }]) {
    expect(
      await cliente.callTool({
        name: 'alta_leasing',
        arguments: { ...alta, ...extra },
      }),
    ).toMatchObject({ isError: true });
  }
  expect(http).not.toHaveBeenCalled();
});
