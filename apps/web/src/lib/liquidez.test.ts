import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, expect, it, vi } from 'vitest';
import {
  morosidad,
  periodosMediosSaldos,
  periodosMediosTransaccional,
  pmpIcac,
  ratiosPgc,
  type CicloCajaDto,
  type FacturaPlazos,
  type MorosidadDto,
  type RatiosLiquidezDto,
} from '@erp/shared';
import {
  PanelLiquidez,
  PanelMorosidad,
  PanelPlazos,
} from '../app/liquidez/paneles';
import { liquidezApi } from './api';
import {
  accesoLiquidez,
  candidatasProntoPago,
  clavesPorPeticion,
  consultaLiquidez,
  dias,
  importe,
  pctABps,
  puedeDecidir,
  veces,
  type FiltrosLiquidez,
} from './liquidez';

const id = '11111111-1111-4111-8111-111111111111';
const otro = '22222222-2222-4222-8222-222222222222';
const filtros: FiltrosLiquidez = {
  ejercicio: '2026',
  fecha: '2026-03-31',
  obra: '',
  centro: '',
  terceroId: '',
  metodo: 'transaccional',
};
const json = <T>(d: unknown) =>
  JSON.parse(
    JSON.stringify(d, (_k, v: unknown) =>
      typeof v === 'bigint' ? v.toString() : v,
    ),
  ) as T;
const corte = { moneda: 'EUR', ejercicio: 2026, fecha: '2026-03-31' };
const nombres = { facturaNumero: 'C-1', terceroNombre: 'Proveedor sintético' };

function factura(cambios: Partial<FacturaPlazos> = {}): FacturaPlazos {
  return {
    id,
    terceroId: id,
    tipo: 'compra',
    fechaFactura: '2026-01-01',
    fechaPrestacion: '2026-01-01',
    sujetaLeyMorosidad: true,
    baseCentimos: 10000n,
    ivaCentimos: 2100n,
    retencionCentimos: 0n,
    isp: false,
    vencimientos: [
      {
        id,
        tipo: 'ordinario',
        fechaVencimiento: '2026-03-01',
        importeCentimos: 12100n,
        liquidaciones: [],
      },
    ],
    ...cambios,
  };
}
function cartera(facturas: FacturaPlazos[]) {
  return periodosMediosTransaccional(facturas, {
    desde: '2026-01-01',
    corte: corte.fecha,
  });
}
function plazosDto(facturas: FacturaPlazos[]): CicloCajaDto {
  const { operaciones, ...transaccional } = cartera(facturas);
  const c = { operaciones, ...transaccional };
  return json({
    ...corte,
    desde: '2026-01-01',
    metodo: 'transaccional',
    pmcDias: c.pmc.dias,
    pmpDias: c.pmp.dias,
    transaccional,
    saldos: periodosMediosSaldos(c),
    pmpIcac: pmpIcac(c),
    detalle: {
      pagina: 1,
      limite: 100,
      total: operaciones.length,
      datos: operaciones.map((o) => ({ ...o, ...nombres })),
    },
    coberturaMayor: 'parcial',
    ciclo: null,
    nofCentimos: null,
  });
}
function morosidadDto(facturas: FacturaPlazos[]): MorosidadDto {
  const c = cartera(facturas);
  const m = morosidad(c);
  return json({
    ...corte,
    desde: '2026-01-01',
    cobertura: c.cobertura,
    excluidas: c.excluidas,
    tramos: m.tramos,
    proveedores: m.proveedores.map((p) => ({ ...p, ...nombres })),
    subcontratas: [],
    detalle: {
      pagina: 1,
      limite: 100,
      total: m.facturas.length,
      datos: m.facturas.map((f) => ({ ...f, ...nombres })),
    },
    pmpIcac: pmpIcac(c),
  });
}
function ratiosDto(
  saldos: Parameters<typeof ratiosPgc>[0],
  extra: object = {},
): RatiosLiquidezDto {
  return json({
    ...corte,
    analitico: false,
    aperturaPendiente: false,
    coberturaDoceMeses: 'sin_base',
    cuentas: [],
    ...ratiosPgc(saldos),
    ...extra,
  });
}
const nada = () => undefined;

afterEach(() => vi.unstubAllGlobals());

it('separa lectura de empresa, gestión de ofertas y ámbito de obra', () => {
  expect(accesoLiquidez('administracion')).toEqual({
    plazos: true,
    empresa: true,
    porObra: false,
  });
  expect(accesoLiquidez('lector')).toMatchObject({
    empresa: true,
  });
  expect(accesoLiquidez('obra')).toEqual({
    plazos: true,
    empresa: false,
    porObra: true,
  });
  expect(accesoLiquidez(undefined).plazos).toBe(false);
  expect(consultaLiquidez(filtros, accesoLiquidez('obra')).aviso).toMatch(
    /Selecciona una de tus obras/,
  );
});

it('normaliza filtros, prioriza centro sobre obra y rechaza cortes incoherentes', () => {
  const admin = accesoLiquidez('admin');
  expect(
    consultaLiquidez(
      { ...filtros, obra: id, centro: otro, terceroId: id },
      admin,
      3,
    ).q,
  ).toMatchObject({
    centro: otro,
    obra: undefined,
    terceroId: id,
    desde: '2026-01-01',
    pagina: 3,
  });
  expect(consultaLiquidez({ ...filtros, fecha: '' }, admin).q?.fecha).toBe(
    '2026-12-31',
  );
  for (const mal of [{ ejercicio: '2025' }, { ejercicio: '20' }])
    expect(consultaLiquidez({ ...filtros, ...mal }, admin).aviso).toMatch(
      /fecha de corte/,
    );
});

it('presenta enteros exactos y no convierte un nulo en cero', () => {
  expect(importe('900719925474099301', 'EUR')).toBe(
    '9.007.199.254.740.993,01 €',
  );
  expect(importe('-150', 'USD')).toBe('−1,50 USD');
  expect(importe(null, 'EUR')).toBe('—');
  expect([dias('1'), dias('0'), dias(null)]).toEqual([
    '1 día',
    '0 días',
    'Sin base',
  ]);
  expect([veces('10950'), veces('-12345'), veces('-1'), veces(null)]).toEqual([
    '1,10',
    '−1,23',
    '0,00',
    '—',
  ]);
  expect(['2', '2,5', '0.05', '1,234', '-1', ''].map(pctABps)).toEqual([
    200,
    250,
    5,
    null,
    null,
    null,
  ]);
});

it('solo propone vencimientos ordinarios de compra aún no vencidos', () => {
  const futura = factura({
    vencimientos: [
      {
        id,
        tipo: 'ordinario',
        fechaVencimiento: '2026-04-30',
        importeCentimos: 12100n,
        liquidaciones: [],
      },
    ],
  });
  const de = (f: FacturaPlazos) =>
    candidatasProntoPago(plazosDto([f]).detalle.datos);
  expect(de(futura)).toMatchObject([
    { vencimientoId: id, fechaVencimiento: '2026-04-30' },
  ]);
  expect(de(factura())).toEqual([]);
  expect(de({ ...futura, tipo: 'venta' })).toEqual([]);
});

it('aplica segregación, estado y versión positiva a las decisiones', () => {
  const o = { estado: 'propuesta', creadaPor: id, version: 1 } as const;
  expect(puedeDecidir(o, 'aceptada', true, id)).toBe(false);
  expect(puedeDecidir(o, 'aceptada', true, otro)).toBe(true);
  expect(puedeDecidir(o, 'anulada', true, id)).toBe(true);
  expect(puedeDecidir(o, 'aceptada', false, otro)).toBe(false);
  expect(puedeDecidir({ ...o, version: 0 }, 'aceptada', true, otro)).toBe(
    false,
  );
  const aceptada = { ...o, estado: 'aceptada' } as const;
  expect(puedeDecidir(aceptada, 'rechazada', true, otro)).toBe(false);
  expect(puedeDecidir(aceptada, 'anulada', true, otro)).toBe(true);
});

it('reutiliza la clave en los reintentos y la cambia con la petición', () => {
  let n = 0;
  const claves = clavesPorPeticion(() => `k${++n}`);
  expect([
    claves.de({ a: 1 }),
    claves.de({ a: 1 }),
    claves.de({ a: 2 }),
  ]).toEqual(['k1', 'k1', 'k2']);
  claves.completar({ a: 1 });
  expect(claves.de({ a: 1 })).toBe('k3');
});

it('señala ratios ausentes por apertura pendiente y alerta de liquidez', () => {
  const saldos = [
    { codigo: '5720', tipo: 'activo', netoDeudorCentimos: 10000n },
    { codigo: '4000', tipo: 'pasivo', netoDeudorCentimos: -20000n },
    { codigo: '1200', tipo: 'patrimonio', netoDeudorCentimos: 10000n },
  ] as const;
  const completo = renderToStaticMarkup(
    createElement(PanelLiquidez, { d: ratiosDto(saldos) }),
  );
  expect(completo).toContain('−100,00 €');
  expect(completo).toContain('0,50');
  expect(completo).toContain('Por debajo de 1,1');
  const parcial = renderToStaticMarkup(
    createElement(PanelLiquidez, {
      d: ratiosDto(saldos, {
        cobertura: 'parcial',
        aperturaPendiente: true,
        liquidez: null,
        solvencia: null,
        nofCentimos: null,
        flujos: null,
      }),
    }),
  );
  expect(parcial).toContain('Cobertura parcial');
  expect(parcial).toContain('Falta el asiento de apertura');
  expect(parcial).not.toContain('Fondo de maniobra');
});

it('distingue PMP legal completo, incompleto y facturas excluidas', () => {
  const plazos = (f: FacturaPlazos[]) =>
    renderToStaticMarkup(
      createElement(PanelPlazos, { d: plazosDto(f), pagina: nada }),
    );
  const completo = plazos([factura()]);
  expect(completo).toContain('89 días');
  expect(completo).toContain('Supera los 60 días');
  expect(completo).toContain('100,00 €');
  const incompleto = plazos([
    factura({ fechaPrestacion: null, sujetaLeyMorosidad: null }),
  ]);
  expect(incompleto).toContain('PMP legal incompleto');
  expect(incompleto).not.toContain('Supera los 60 días');
  const excluida = plazos([factura({ rectificativa: true })]);
  expect(excluida).toContain('Cobertura parcial');
  expect(excluida).toContain('1 rectificadas o rectificativas');
});

it('muestra la deuda con IVA por tramo y la factura de más de 60 días', () => {
  const html = renderToStaticMarkup(
    createElement(PanelMorosidad, {
      d: morosidadDto([factura()]),
      pagina: nada,
    }),
  );
  expect(html).toContain('121,00 €');
  expect(html).toContain('Más de 60 días');
  expect(html).toContain('Sin pacto');
});

it('el cliente envía versión y clave solo al decidir y valida la respuesta', async () => {
  const http = vi.fn(
    async (_url: string, _init?: RequestInit): Promise<Response> =>
      Response.json(ratiosDto([])),
  );
  vi.stubGlobal('fetch', http);
  const q = consultaLiquidez(filtros, accesoLiquidez('admin')).q!;
  await liquidezApi.ratios({ ejercicio: q.ejercicio, fecha: q.fecha });
  expect(http.mock.calls[0][0]).toContain(
    '/analisis-financiero/ratios?ejercicio=2026&fecha=2026-03-31',
  );
  http.mockResolvedValue(Response.json({ ejercicio: 2026 }));
  await expect(
    liquidezApi.decidirOferta(id, { estado: 'aceptada' }, 2, 'clave-1'),
  ).rejects.toMatchObject({ status: 502, code: 'INVALID_API_RESPONSE' });
  const [url, init] = http.mock.calls[1];
  expect(url).toContain(`/pronto-pago/ofertas/${id}`);
  expect(init?.method).toBe('PATCH');
  const cabeceras = new Headers(init?.headers);
  expect(cabeceras.get('If-Match')).toMatch(/^"?2"?$/);
  expect(cabeceras.get('Idempotency-Key')).toBe('clave-1');
});
