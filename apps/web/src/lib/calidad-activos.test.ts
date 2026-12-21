import { afterEach, expect, it, vi } from 'vitest';
import { calidadActivosApi as api } from './api';

const id = 'a1111111-1111-4111-8111-111111111111';
afterEach(() => vi.unstubAllGlobals());
it('previsión manual usa la versión leída y conserva la clave en reintentos', async () => {
  const http = vi.fn().mockImplementation(() =>
    Promise.resolve(
      Response.json({
        id,
        fechaPrevista: null,
        motivo: 'Recuperar previsión',
        version: 3,
      }),
    ),
  );
  vi.stubGlobal('fetch', http);
  for (let i = 0; i < 2; i++)
    await api.prevision(
      id,
      2,
      { fechaPrevista: null, motivo: 'Recuperar previsión' },
      'misma-peticion',
    );
  expect(http.mock.calls).toHaveLength(2);
  for (const [url, init] of http.mock.calls) {
    expect(url).toContain(`/retenciones-obra/${id}/prevision`);
    expect(init.headers).toMatchObject({
      'If-Match': '"2"',
      'Idempotency-Key': 'misma-peticion',
    });
    expect(JSON.parse(init.body)).toEqual({
      fechaPrevista: null,
      motivo: 'Recuperar previsión',
    });
  }
});
it.each([0, -1, 1.5, NaN])('no escribe con versión %s', (version) => {
  const http = vi.fn();
  vi.stubGlobal('fetch', http);
  expect(() => api.decidir(id, version, 'aprobar', {}, 'clave')).toThrow();
  expect(() =>
    api.prevision(
      id,
      version,
      { fechaPrevista: null, motivo: 'Motivo sintético' },
      'clave',
    ),
  ).toThrow();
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
      .mockResolvedValueOnce(Response.json({ items: [{}] })),
  );
  await expect(
    api.decidir(id, 1, 'aprobar', {}, 'clave'),
  ).rejects.toMatchObject({ code: 'SOD_CONFLICT' });
  await expect(api.deterioros()).rejects.toMatchObject({
    code: 'INVALID_API_RESPONSE',
  });
});
