import { afterEach, expect, it, vi } from 'vitest';
import { flotaLeasingApi as api } from './api';

const id = 'a1111111-1111-4111-8111-111111111111';
afterEach(() => vi.unstubAllGlobals());
it('vincular póliza usa la versión leída y conserva la clave en reintentos', async () => {
  const http = vi.fn().mockImplementation(() =>
    Promise.resolve(
      Response.json({
        id,
        numero: 'POL-SINTETICA',
        equipoId: id,
        version: 3,
      }),
    ),
  );
  vi.stubGlobal('fetch', http);
  for (let i = 0; i < 2; i++)
    await api.vincularSeguro(id, 2, { equipoId: id }, 'misma-peticion');
  expect(http.mock.calls).toHaveLength(2);
  for (const [url, init] of http.mock.calls) {
    expect(url).toContain(`/flota/seguros/${id}/equipo`);
    expect(init.headers).toMatchObject({
      'If-Match': '"2"',
      'Idempotency-Key': 'misma-peticion',
    });
    expect(JSON.parse(init.body)).toEqual({ equipoId: id });
  }
});
it.each([0, -1, 1.5, NaN])('no escribe con versión %s', (version) => {
  const http = vi.fn();
  vi.stubGlobal('fetch', http);
  expect(() => api.decidir(id, version, 'aprobar', {}, 'clave')).toThrow();
  expect(() =>
    api.vincularSeguro(id, version, { equipoId: null }, 'clave'),
  ).toThrow();
  expect(http).not.toHaveBeenCalled();
});
it('no envía céntimos decimales ni empresa inyectada', () => {
  const http = vi.fn();
  vi.stubGlobal('fetch', http);
  const alta = {
    referencia: 'SINTETICO-42',
    equipoId: id,
    fechaPrimeraCuota: '2026-01-15',
    plazoMeses: 48,
    principalCentimos: '6000000',
    tipoInteresPb: 450,
  };
  expect(() =>
    api.alta({ ...alta, principalCentimos: '60000.5' }, 'clave'),
  ).toThrow();
  expect(() => api.alta({ ...alta, companyId: id }, 'clave')).toThrow();
  expect(http).not.toHaveBeenCalled();
});
it('conserva errores de dominio y rechaza respuestas incompletas', async () => {
  vi.stubGlobal(
    'fetch',
    vi
      .fn()
      .mockResolvedValueOnce(
        Response.json(
          { errorCode: 'SOD_CONFLICT', detail: 'Decide otra persona' },
          { status: 403 },
        ),
      )
      .mockResolvedValueOnce(Response.json([{}])),
  );
  await expect(
    api.decidir(id, 1, 'aprobar', {}, 'clave'),
  ).rejects.toMatchObject({ code: 'SOD_CONFLICT' });
  await expect(api.leasings()).rejects.toMatchObject({
    code: 'INVALID_API_RESPONSE',
  });
});
