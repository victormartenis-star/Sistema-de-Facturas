import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { registrarBancos } from './bancos';

// Datos sintéticos.
const id = 'a1111111-1111-4111-8111-111111111111';
const instante = '2026-01-31T12:00:00.000Z';
const grande = '9007199254740993';
const fecha = '2025-12-31';

const pool = {
  fecha,
  totales: {
    dispuestoCentimos: grande,
    avalesCentimos: '0',
    disponibleCentimos: '0',
    disponibleAvalesCentimos: '0',
    saldoCuentasCentimos: '-5',
  },
  entidades: [
    {
      entidad: 'Banco Uno',
      limiteCentimos: grande,
      dispuestoCentimos: grande,
      avalesCentimos: '0',
      disponibleCentimos: '0',
      costeAnualLineasCentimos: '0',
    },
  ],
  posiciones: [
    {
      posicionId: id,
      origenId: null,
      tipo: 'prestamo',
      entidad: 'Banco Uno',
      codigoEntidad: '9001',
      referencia: 'PR71',
      limiteCentimos: null,
      dispuestoCentimos: grande,
      disponibleCentimos: '0',
      cortoPlazoCentimos: '1',
      largoPlazoCentimos: '2',
      saldoCentimos: null,
      fechaInicio: '2025-01-10',
      fechaVencimiento: '2027-01-10',
      tipoInteresPb: 600,
      costeAnualCentimos: null,
      costeEfectivoPb: '600',
      fechaDispuesto: null,
      version: 1,
    },
  ],
  cuadre: [
    {
      grupo: 'prestamos',
      poolCentimos: grande,
      mayorCentimos: grande,
      diferenciaCentimos: '0',
    },
  ],
  cuadra: true,
};
const posicion = {
  id,
  tipo: 'prestamo',
  referencia: 'PR71',
  entidad: 'Banco Uno',
  codigoEntidad: null,
  origenId: null,
  limiteCentimos: '2400000',
  dispuestoCentimos: null,
  fechaDispuesto: null,
  tipoInteresPb: 0,
  fechaInicio: '2025-12-10',
  fechaVencimiento: '2027-12-10',
  plazoMeses: 24,
  cuotaCentimos: '100000',
  comisionAperturaPb: 0,
  gastosEstudioCentimos: '0',
  comisionNoDisposicionPb: 0,
  estado: 'activa',
  canceladaEn: null,
  motivoCancelacion: null,
  creadaPor: id,
  creadaEn: instante,
  version: 1,
};
const prueba = {
  id,
  covenantId: id,
  secuencia: 1,
  fecha,
  origen: 'cierre',
  umbral: '30000',
  numeradorCentimos: '-1',
  denominadorCentimos: '4800000',
  valor: '0',
  holguraPb: '10000',
  resultado: 'cumple',
  motivo: null,
  creadaEn: instante,
};
const covenant = {
  id,
  nombre: 'Deuda neta',
  entidad: 'Banco Uno',
  posicionId: null,
  metrica: 'dfn_ebitda',
  umbral: '30000',
  ebitdaRecurrente: false,
  fechaInicio: '2025-01-01',
  fechaFin: null,
  estado: 'vigente',
  motivoBaja: null,
  creadoPor: id,
  creadoEn: instante,
  version: 1,
};
const situacion = [{ ...covenant, ultimaPrueba: prueba, mesesSinEvaluar: [] }];
const cirbe = {
  id,
  fecha,
  fichero: null,
  toleranciaCentimos: '0',
  importadoPor: id,
  importadoEn: instante,
  cuadra: true,
  lineas: [
    {
      entidad: 'Banco Uno',
      codigoEntidad: null,
      clase: 'financiero',
      dispuestoPoolCentimos: '1',
      dispuestoCirbeCentimos: '1',
      diferenciaDispuestoCentimos: '0',
      disponiblePoolCentimos: '0',
      disponibleCirbeCentimos: '0',
      diferenciaDisponibleCentimos: '0',
      cuadra: true,
    },
  ],
};
const cierre = {
  fecha,
  grupos: [
    {
      grupo: 'prestamos',
      cortoCuadroCentimos: '1200000',
      largoCuadroCentimos: '1200000',
      cortoMayorCentimos: '0',
      largoMayorCentimos: '2400000',
      diferenciaCentimos: '0',
      cuadra: true,
      traspasoCentimos: '1200000',
    },
  ],
  devengo: {
    interesesDeudaCentimos: '0',
    ajusteDeudaCentimos: '0',
    interesesColocacionesCentimos: '0',
    ajusteColocacionesCentimos: '0',
  },
  apuntes: [
    { cuenta: '1700', debeCentimos: '1200000', haberCentimos: '0' },
    { cuenta: '5200', debeCentimos: '0', haberCentimos: '1200000' },
  ],
  asientoId: null,
};
const deposito = {
  referencia: 'DEP71',
  tipo: 'deposito',
  entidad: 'Banco Dos',
  principalCentimos: '4000000',
  tipoInteresPb: 250,
  fechaInicio: '2025-02-01',
  fechaVencimiento: '2025-08-01',
};
const colocacion = {
  id,
  ...deposito,
  notas: null,
  estado: 'propuesta',
  dias: 181,
  interesesEsperadosCentimos: '49589',
  interesesDevengadosCentimos: '0',
  propuestaPor: id,
  propuestaEn: instante,
  revisadaPor: null,
  revisadaEn: null,
  motivoRevision: null,
  asientoId: null,
  liquidadaEn: null,
  interesesCentimos: null,
  retencionCentimos: null,
  asientoLiquidacionId: null,
  motivoAnulacion: null,
  version: 1,
};

type Caso = [string, string, Record<string, unknown>, unknown];
const consultas: Caso[] = [
  ['pool_bancario', `/bancos/pool?fecha=${fecha}`, { fecha }, pool],
  [
    'posicion_bancaria',
    `/bancos/posiciones/${id}?fecha=${fecha}`,
    { posicionId: id, fecha },
    {
      ...posicion,
      prestamo: {
        fecha,
        capitalVivoCentimos: '2400000',
        cortoPlazoCentimos: '1200000',
        largoPlazoCentimos: '1200000',
        interesesDevengadosCentimos: '0',
        costeEfectivoPb: '0',
        cuadro: [
          {
            numero: 1,
            tipo: 'cuota',
            fecha: '2026-01-10',
            importe: '100000',
            intereses: '0',
            capital: '100000',
            pendiente: '2300000',
          },
        ],
      },
    },
  ],
  ['covenants_bancarios', '/bancos/covenants', {}, situacion],
  [
    'historial_covenant',
    `/bancos/covenants/${id}`,
    { covenantId: id },
    { ...covenant, pruebas: [prueba] },
  ],
  [
    'proyeccion_covenants',
    '/bancos/covenants/proyeccion',
    {},
    { plan: null, covenants: [] },
  ],
  [
    'informes_cirbe',
    '/bancos/cirbe',
    {},
    [
      {
        id,
        fecha,
        fichero: 'cirbe.pdf',
        lineas: 3,
        importadoPor: id,
        importadoEn: instante,
      },
    ],
  ],
  ['conciliacion_cirbe', `/bancos/cirbe/${id}`, { informeId: id }, cirbe],
  [
    'prevision_cierre_financiero',
    `/bancos/cierre?fecha=${fecha}`,
    { fecha },
    cierre,
  ],
  [
    'excedentes_tesoreria',
    `/bancos/excedentes?fecha=${fecha}&colchonCentimos=100`,
    { fecha, colchonCentimos: '100' },
    {
      fecha,
      cajaCentimos: '1000',
      colchonCentimos: '100',
      excedenteCentimos: '900',
      colocadoCentimos: '0',
      rendimientoMedioPb: null,
      colocaciones: [],
      prontoPago: [],
    },
  ],
  [
    'colocaciones_excedentes',
    '/bancos/colocaciones?estado=propuesta',
    { estado: 'propuesta' },
    [colocacion],
  ],
  [
    'alertas_bancos',
    '/bancos/alertas',
    {},
    {
      fecha,
      alertas: [
        {
          tipo: 'cirbe_descuadrada',
          prioridad: 'media',
          referenciaId: id,
          mensaje: 'Mensaje',
        },
      ],
    },
  ],
  [
    'pack_bancario',
    `/bancos/pack?fecha=${fecha}`,
    { fecha },
    {
      empresa: { nombre: 'Empresa sintética', nif: 'B00000000', moneda: 'EUR' },
      fecha,
      estados: {
        cobertura: 'sin_datos',
        aperturaPendiente: null,
        masas: {
          activoCorrienteCentimos: '0',
          pasivoCorrienteCentimos: '0',
          efectivoCentimos: '0',
          existenciasCentimos: '0',
          activoNoCorrienteCentimos: '0',
          pasivoNoCorrienteCentimos: '0',
          patrimonioNetoCentimos: '0',
          deudaFinancieraCentimos: '0',
          clientesCentimos: '0',
          proveedoresCentimos: '0',
        },
        resultadosEjercicio: null,
        liquidez: null,
        solvencia: null,
      },
      pool,
      covenants: situacion,
      cirbe: null,
      cartera: { pendienteCentimos: '0', obras: [] },
    },
  ],
];
const motivo = 'Motivo sintético de prueba';
const version = 1;
const lineaCirbe = {
  entidad: 'Banco Uno',
  clase: 'financiero',
  dispuestoCentimos: '1',
  disponibleCentimos: '0',
};
const escrituras: Caso[] = [
  [
    'registrar_posicion_bancaria',
    '/bancos/posiciones',
    {
      tipo: 'prestamo',
      referencia: 'PR71',
      entidad: 'Banco Uno',
      principalCentimos: '2400000',
      tipoInteresPb: 0,
      plazoMeses: 24,
      fechaInicio: '2025-12-10',
      fechaPrimeraCuota: '2026-01-10',
    },
    posicion,
  ],
  [
    'actualizar_posicion_bancaria',
    `/bancos/posiciones/${id}`,
    { posicionId: id, version, codigoEntidad: '9001' },
    { ...posicion, codigoEntidad: '9001', version: 2 },
  ],
  [
    'cancelar_posicion_bancaria',
    `/bancos/posiciones/${id}/cancelar`,
    { posicionId: id, version, fecha, motivo },
    { ...posicion, estado: 'cancelada', canceladaEn: fecha, version: 2 },
  ],
  [
    'registrar_covenant',
    '/bancos/covenants',
    {
      nombre: 'Deuda neta',
      entidad: 'Banco Uno',
      metrica: 'dfn_ebitda',
      umbral: '30000',
      fechaInicio: '2025-01-01',
    },
    covenant,
  ],
  [
    'evaluar_covenants',
    '/bancos/covenants/evaluar',
    { ejercicio: 2025, mes: 12 },
    { ejercicio: 2025, mes: 12, pruebas: [prueba] },
  ],
  [
    'dar_baja_covenant',
    `/bancos/covenants/${id}/baja`,
    { covenantId: id, version, motivo },
    { ...covenant, estado: 'baja', motivoBaja: motivo, version: 2 },
  ],
  [
    'importar_cirbe',
    '/bancos/cirbe/importar',
    { fecha, lineas: [lineaCirbe] },
    cirbe,
  ],
  [
    'contabilizar_cierre_financiero',
    '/bancos/cierre',
    { fecha, grupos: ['prestamos'] },
    { ...cierre, asientoId: id },
  ],
  ['proponer_colocacion', '/bancos/colocaciones', deposito, colocacion],
  [
    'aprobar_colocacion',
    `/bancos/colocaciones/${id}/aprobar`,
    { colocacionId: id, version },
    { ...colocacion, estado: 'vigente', version: 2 },
  ],
  [
    'rechazar_colocacion',
    `/bancos/colocaciones/${id}/rechazar`,
    { colocacionId: id, version, motivo },
    { ...colocacion, estado: 'rechazada', version: 2 },
  ],
  [
    'liquidar_colocacion',
    `/bancos/colocaciones/${id}/liquidar`,
    {
      colocacionId: id,
      version,
      fecha: '2025-08-01',
      interesesCentimos: '49589',
      retencionCentimos: '9422',
    },
    { ...colocacion, estado: 'liquidada', liquidadaEn: '2025-08-01' },
  ],
  [
    'anular_colocacion',
    `/bancos/colocaciones/${id}/anular`,
    { colocacionId: id, version, motivo },
    { ...colocacion, estado: 'anulada', motivoAnulacion: motivo },
  ],
];
const casos = [...consultas, ...escrituras];
const http = vi.fn<typeof fetch>();
let servidor: McpServer;
let cliente: Client;
beforeEach(async () => {
  http.mockReset();
  vi.stubGlobal('fetch', http);
  servidor = new McpServer({ name: 'bancos', version: '1' });
  registrarBancos(servidor);
  cliente = new Client({ name: 'prueba', version: '1' });
  const [a, b] = InMemoryTransport.createLinkedPair();
  await servidor.connect(b);
  await cliente.connect(a);
});
afterEach(async () => {
  await cliente.close();
  await servidor.close();
  vi.unstubAllGlobals();
});
it('todas las herramientas tienen caso y las lecturas van marcadas', async () => {
  const { tools } = await cliente.listTools();
  expect(tools.map((t) => t.name).sort()).toEqual(
    casos.map((c) => c[0]).sort(),
  );
  expect(
    tools.filter((t) => t.annotations?.readOnlyHint).map((t) => t.name),
  ).toEqual(consultas.map((c) => c[0]));
});
it.each(casos)(
  '%s mantiene URL, cuerpo, respuesta y cabeceras',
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
    if (!escritura) return;
    expect(init?.method).toBe(
      name === 'actualizar_posicion_bancaria' ? 'PUT' : 'POST',
    );
    expect(init?.headers).toMatchObject({
      'Idempotency-Key': 'peticion-sintetica',
      ...('version' in args && { 'If-Match': '"1"' }),
    });
    // Ni los identificadores de la ruta ni la versión van en el cuerpo.
    const cuerpo = Object.fromEntries(
      Object.entries(args).filter(
        ([k]) =>
          !['version', 'posicionId', 'covenantId', 'colocacionId'].includes(k),
      ),
    );
    expect(JSON.parse(String(init?.body))).toEqual(cuerpo);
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
it.each<[string, Record<string, unknown>]>([
  ['aprobar_colocacion', { colocacionId: id, version: 0 }],
  ['aprobar_colocacion', { colocacionId: id, version: 1.5 }],
  ['aprobar_colocacion', { colocacionId: id }],
  ['posicion_bancaria', { posicionId: '../pool' }],
  [
    'registrar_covenant',
    {
      nombre: 'Deuda neta',
      entidad: 'Banco Uno',
      metrica: 'dfn_ebitda',
      umbral: '30000',
      ebitdaRecurrente: 'true',
      fechaInicio: '2025-01-01',
    },
  ],
  ['proponer_colocacion', { ...deposito, companyId: id }],
  ['proponer_colocacion', { ...deposito, principalCentimos: '1.5' }],
  ['contabilizar_cierre_financiero', { fecha: '2025-12-30' }],
  ['contabilizar_cierre_financiero', { fecha, grupos: 'prestamos' }],
  ['importar_cirbe', { fecha, lineas: 'texto' }],
  ['importar_cirbe', { fecha, lineas: [{ ...lineaCirbe, clase: 'otra' }] }],
])('%s rechaza %j antes de HTTP', async (name, args) => {
  expect(await cliente.callTool({ name, arguments: args })).toMatchObject({
    isError: true,
  });
  expect(http).not.toHaveBeenCalled();
});
