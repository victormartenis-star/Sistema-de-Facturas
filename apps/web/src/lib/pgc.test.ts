import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, expect, it, vi } from 'vitest';
import type { DetalleImportacionDto } from '@erp/shared';
import { pgcApi } from './api';
import {
  leerFilasHistoricas,
  umbralCentimos,
  impedimentoConfirmacion,
} from './pgc';
import {
  FilasRevisadas,
  InformeConciliacion,
  ResumenMes,
} from '../app/contabilidad/informe-importacion';

const texto =
  'cuentaExterna;debe;haber\r\n62900001;1,01;0\r\n57200001;0;1.01\r\n';
const entrada = { ejercicio: 2024, mes: 2, filas: leerFilasHistoricas(texto) };
const id = '11111111-1111-4111-8111-111111111111';
const datos: DetalleImportacionDto = {
  ...entrada,
  filas: entrada.filas.map((f, i) => ({
    ...f,
    cuenta: i === 0 ? '6299' : '5720',
  })),
  id,
  propio: false,
  estado: 'borrador',
  version: 1,
  hash: 'a'.repeat(64),
  asientoId: null,
  huellaRevision: 'b'.repeat(64),
  debeCentimos: '101',
  haberCentimos: '101',
  cuadra: true,
  pendientes: [],
};
afterEach(() => vi.unstubAllGlobals());

it('lee filas pegadas o delimitadas sin conversión a flotante', () => {
  expect(entrada.filas).toEqual([
    { cuentaExterna: '62900001', debe: '1.01', haber: '0.00' },
    { cuentaExterna: '57200001', debe: '0.00', haber: '1.01' },
  ]);
  expect(leerFilasHistoricas('001001\t01.2\t0\n5720\t0\t1,20')[0]).toEqual({
    cuentaExterna: '001001',
    debe: '1.20',
    haber: '0.00',
  });
  expect(umbralCentimos('0')).toBe('0');
  expect(umbralCentimos('')).toBeNull();
  expect(umbralCentimos('90071992547409,93')).toBe('9007199254740993');
  expect(() => umbralCentimos('92233720368547758.08')).toThrow();
  expect(() => umbralCentimos('-1')).toThrow();
});

it('indica la línea errónea y rechaza entradas ambiguas o por encima del límite', () => {
  for (const error of ['1.001', '1,234.56', '1e8', '-2', '', '0']) {
    expect(() => leerFilasHistoricas(texto.replace('1,01', error))).toThrow(
      'Línea 2',
    );
  }
  expect(() => leerFilasHistoricas('6291;1;2')).toThrow('único lado');
  expect(() => leerFilasHistoricas('ABC;1;0')).toThrow('Línea 1');
  expect(() => leerFilasHistoricas('6291;1;0')).toThrow('dos filas');
  expect(() => leerFilasHistoricas('6291;1;0\n'.repeat(5001))).toThrow('5.000');
});

it('impide confirmar el propio borrador, uno no revisado o uno sin cuadre', () => {
  expect(impedimentoConfirmacion(datos)).toBeNull();
  expect(impedimentoConfirmacion({ ...datos, propio: true })).toContain(
    'Otra persona',
  );
  for (const caso of [
    { pendientes: ['629'] },
    { estado: 'confirmado' as const },
    { version: 0 },
    { huellaRevision: '' },
    { haberCentimos: '102' },
    { cuadra: false },
  ])
    expect(impedimentoConfirmacion({ ...datos, ...caso })).toBeTruthy();
});

it('representa importe, destinos y diferencias sin anunciar una conciliación incompleta', () => {
  const resumen = renderToStaticMarkup(createElement(ResumenMes, { datos }));
  expect(resumen).toContain('Cuadra al céntimo');
  expect(resumen).toContain('1,01 €');
  expect(resumen).toContain(datos.hash);
  expect(
    renderToStaticMarkup(createElement(FilasRevisadas, { filas: datos.filas })),
  ).toContain('6299');
  const informe = renderToStaticMarkup(
    createElement(InformeConciliacion, {
      datos: {
        diferencias: [
          { cuenta: '6291', diferenciaCentimos: '-9007199254740993' },
        ],
        pendientes: [],
      },
    }),
  );
  expect(informe).toContain('−90.071.992.547.409,93 €');
  const parcial = renderToStaticMarkup(
    createElement(InformeConciliacion, {
      datos: { diferencias: [], pendientes: ['629'] },
    }),
  );
  expect(parcial).toContain('Comparación parcial');
  expect(parcial).not.toContain('Sin diferencias');
});

it('envía el modo correcto, huella y clave estable, y nunca remite versiones inválidas', async () => {
  const http = vi.fn<(url: string, init: RequestInit) => Promise<Response>>(
    async () => Response.json(datos),
  );
  vi.stubGlobal('fetch', http);
  await pgcApi.simular({ ...entrada, dryRun: false });
  await pgcApi.preparar({ ...entrada, dryRun: true }, 'preparar');
  await pgcApi.confirmar(id, 1, datos.huellaRevision, 'confirmar');
  const [, simulacion] = http.mock.calls[0];
  expect(JSON.parse(String(simulacion.body))).toEqual({
    ...entrada,
    dryRun: true,
  });
  expect(simulacion.headers).not.toHaveProperty('Idempotency-Key');
  const [, preparacion] = http.mock.calls[1];
  expect(preparacion.headers).toMatchObject({ 'Idempotency-Key': 'preparar' });
  expect(JSON.parse(String(preparacion.body))).toEqual({
    ...entrada,
    dryRun: false,
  });
  expect(http.mock.calls[2][1]).toMatchObject({
    headers: { 'If-Match': '"1"', 'Idempotency-Key': 'confirmar' },
    body: JSON.stringify({ huellaRevision: datos.huellaRevision }),
  });
  for (const v of [0, -1, 1.5, NaN]) {
    await pgcApi.confirmar(id, v, datos.huellaRevision, 'otra');
    expect(http.mock.lastCall?.[1].headers).not.toHaveProperty('If-Match');
  }
  expect(() =>
    pgcApi.preparar({ ...entrada, ejercicio: 2027 }, 'invalida'),
  ).toThrow();
  expect(http).toHaveBeenCalledTimes(7);
});

it('diferencia la creación del cambio de mapeo y conserva errores de la API', async () => {
  const http = vi.fn<(url: string, init: RequestInit) => Promise<Response>>(
    async () => Response.json({}),
  );
  vi.stubGlobal('fetch', http);
  const mapeo = { cuentaExterna: '62900001', cuentaInterna: '6299' };
  await pgcApi.guardarMapeo(mapeo, 'nuevo');
  await pgcApi.guardarMapeo(mapeo, 'cambio', {
    id,
    version: 4,
    externa: '62900001',
    interna: '6291',
  });
  expect(http.mock.calls[0][1].method).toBe('POST');
  expect(http.mock.calls[0][1].headers).not.toHaveProperty('If-Match');
  expect(http.mock.calls[1][1]).toMatchObject({
    method: 'PUT',
    headers: { 'If-Match': '"4"', 'Idempotency-Key': 'cambio' },
  });
  await pgcApi.atributos(
    id,
    3,
    { fechaEfecto: '2024-01-01', requiereDesglose: true },
    'ficha',
  );
  expect(http.mock.calls[2][1]).toMatchObject({
    method: 'PATCH',
    headers: { 'If-Match': '"3"', 'Idempotency-Key': 'ficha' },
  });
  await pgcApi.desglose(2024, 2);
  expect(http.mock.calls[3][0]).toContain(
    '/contabilidad/pgc/629?ejercicio=2024&mes=2',
  );
  http.mockResolvedValueOnce(
    Response.json(
      { errorCode: 'SOD_CONFLICT', detail: 'Otra persona' },
      { status: 403, headers: { 'X-Request-Id': 'ref-prueba' } },
    ),
  );
  await expect(
    pgcApi.confirmar(id, 1, datos.huellaRevision, 'confirmar'),
  ).rejects.toMatchObject({
    status: 403,
    code: 'SOD_CONFLICT',
    correlationId: 'ref-prueba',
  });
});
