import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, expect, it, vi } from 'vitest';
import { compararYoY, serieYoYDto, type ComparativaYoYDto } from '@erp/shared';
import { TablaComparativa } from '../app/analisis-financiero/tabla';
import {
  accesoAnalisis,
  consultaAnalisis,
  importesComparativa,
  type FiltrosAnalisis,
} from './analisis-financiero';
import { analisisFinancieroApi } from './api';

const id = '11111111-1111-4111-8111-111111111111';
const filtros: FiltrosAnalisis = {
  informe: 'yoy',
  ejercicio: '2026',
  mes: '2',
  agrupacion: 'cuenta',
  grupo: '',
  cuenta: '',
  obra: '',
  centro: '',
};
const fila = serieYoYDto(
  '6291',
  'Servicios de prueba',
  compararYoY(2026, 2, [
    { ejercicio: 2025, mes: 1, importeCentimos: 300n },
    { ejercicio: 2026, mes: 1, importeCentimos: 200n },
    { ejercicio: 2026, mes: 2, importeCentimos: 9007199254740993n },
  ]),
);
const datos: ComparativaYoYDto = {
  ejercicio: 2026,
  ejercicioAnterior: 2025,
  mes: 2,
  agrupacion: 'cuenta',
  criterio: 'natural',
  series: [fila],
};
const render = (d: ComparativaYoYDto, todosLosMeses = false) =>
  renderToStaticMarkup(
    createElement(TablaComparativa, {
      datos: d,
      series: d.series,
      todosLosMeses,
    }),
  );

afterEach(() => vi.unstubAllGlobals());

it.each(['admin', 'gerente', 'administracion', 'lector'])(
  'permite al perfil %s comparar la empresa y consultar PyG',
  (rol) => {
    const acceso = accesoAnalisis(rol);
    expect(acceso).toEqual({ yoy: true, pyg: true, porObra: false });
    expect(
      consultaAnalisis(
        { ...filtros, informe: 'pyg', agrupacion: 'epigrafe' },
        acceso,
      ).q,
    ).toMatchObject({ ejercicio: 2026, mes: 2, agrupacion: 'epigrafe' });
  },
);

it('bloquea portales y restringe obra a sus dimensiones, sin PyG', () => {
  for (const rol of ['cliente', 'subcontrata', undefined]) {
    expect(
      consultaAnalisis({ ...filtros, obra: id }, accesoAnalisis(rol)).q,
    ).toBeUndefined();
  }
  const acceso = accesoAnalisis('obra');
  expect(consultaAnalisis(filtros, acceso).aviso).toMatch(/tus obras/);
  expect(
    consultaAnalisis({ ...filtros, obra: id, informe: 'pyg' }, acceso).q,
  ).toBeUndefined();
  for (const dimension of [{ obra: id }, { centro: id }]) {
    expect(
      consultaAnalisis({ ...filtros, ...dimension }, acceso).q,
    ).toMatchObject(dimension);
  }
});

it('no consulta un corte inválido ni mezcla filtros excluyentes', () => {
  for (const cambio of [
    { grupo: '62%' },
    { grupo: '6', cuenta: '7050' },
    { agrupacion: '629', cuenta: '6290' },
    { mes: '13' },
    { ejercicio: '202' },
    { obra: id, centro: id },
  ] as const) {
    expect(
      consultaAnalisis({ ...filtros, ...cambio }, accesoAnalisis('admin'))
        .aviso,
    ).toBeTruthy();
  }
});

it('presenta el mes de corte y el acumulado con sus huecos, sin convertir ausencias en ceros', () => {
  const html = render(datos);
  for (const texto of [
    'Servicios de prueba',
    '90.071.992.547.409,93 €',
    '90.071.992.547.411,93 €',
    'Sin base anterior',
    'Parcial',
    'Sin datos en 2025 · Feb',
    'Acum. YTD',
    '0 de 1',
  ]) {
    expect(html).toContain(texto);
  }
  expect(html).not.toContain('0,00 €');
  expect(html).not.toContain('0,00 %');
  expect(html).not.toContain('−33,33 %');
  const completo = render(datos, true);
  expect(completo).toContain('−33,33 %');
  expect(completo).toContain('−1,00 €');
  expect(completo).toContain('Comparable');
});

it('distingue base cero de base ausente y mantiene la variación absoluta', () => {
  const s = serieYoYDto(
    '6299',
    'Otros',
    compararYoY(2026, 1, [
      { ejercicio: 2025, mes: 1, importeCentimos: 0n },
      { ejercicio: 2026, mes: 1, importeCentimos: 1n },
    ]),
  );
  const html = render({ ...datos, mes: 1, series: [s] });
  expect(html).toContain('0,00 €');
  expect(html).toContain('+0,01 €');
  expect(html).toContain('Base cero');
  expect(html).not.toContain('0,00 %');
  expect(importesComparativa({ ...s.ytd, variacionBps: '10000' }).tasa).toBe(
    '—',
  );
});

it('no publica variaciones recibidas por error para una serie incompleta', () => {
  for (const estado of ['sin_base_anterior', 'parcial'] as const) {
    expect(importesComparativa({ ...fila.meses[0], estado })).toMatchObject({
      diferencia: '—',
      tasa: '—',
    });
  }
});

it('conserva signos de PyG, escala de bps y valores superiores al entero seguro', () => {
  const v = importesComparativa({
    ...fila.meses[0],
    anteriorCentimos: '-1',
    actualCentimos: '9007199254740993',
    variacionCentimos: '9007199254740994',
    variacionBps: '90071992547409940000',
  });
  expect(v).toMatchObject({
    anterior: '−0,01 €',
    actual: '90.071.992.547.409,93 €',
    diferencia: '+90.071.992.547.409,94 €',
    tasa: '+900719925474099400,00 %',
  });
});

it('lee las dos rutas sin cabeceras de escritura y valida antes de llamar a la API', async () => {
  const http = vi
    .fn()
    .mockResolvedValueOnce(Response.json(datos))
    .mockResolvedValueOnce(
      Response.json({ ...datos, agrupacion: 'epigrafe', criterio: 'pyg' }),
    );
  vi.stubGlobal('fetch', http);
  const corte = { ejercicio: 2026, mes: 2 };
  await expect(
    analisisFinancieroApi.yoy({ ...corte, obra: id, centro: id }),
  ).rejects.toThrow();
  expect(http).not.toHaveBeenCalled();
  expect(
    await analisisFinancieroApi.yoy({ ...corte, cuenta: '6291', obra: id }),
  ).toEqual(datos);
  await analisisFinancieroApi.pyg({
    ...corte,
    grupo: '6',
    agrupacion: 'epigrafe',
    centro: id,
  });
  expect(http.mock.calls[0][0]).toContain(
    `/analisis-financiero/yoy?ejercicio=2026&mes=2&cuenta=6291&obra=${id}`,
  );
  expect(http.mock.calls[1][0]).toContain(
    `/analisis-financiero/pyg?ejercicio=2026&mes=2&agrupacion=epigrafe&grupo=6&centro=${id}`,
  );
  for (const [, init] of http.mock.calls) {
    expect(init.headers).toHaveProperty('X-Request-Id');
    expect(init.headers).not.toHaveProperty('If-Match');
    expect(init.headers).not.toHaveProperty('Idempotency-Key');
  }
});

it('mantiene el errorCode y la referencia de un rechazo RFC 7807 y rechaza DTO inválido', async () => {
  const http = vi
    .fn()
    .mockResolvedValueOnce(
      Response.json(
        { detail: 'Denegado', errorCode: 'PERMISSION_DENIED' },
        {
          status: 403,
          headers: {
            'X-Request-Id': id,
            'Content-Type': 'application/problem+json',
          },
        },
      ),
    )
    .mockResolvedValueOnce(Response.json({ ...datos, series: [{ ytd: 0 }] }));
  vi.stubGlobal('fetch', http);
  const corte = { ejercicio: 2026, mes: 2 };
  await expect(analisisFinancieroApi.pyg(corte)).rejects.toMatchObject({
    status: 403,
    code: 'PERMISSION_DENIED',
    correlationId: id,
  });
  await expect(analisisFinancieroApi.yoy(corte)).rejects.toMatchObject({
    status: 502,
    code: 'INVALID_API_RESPONSE',
  });
});
