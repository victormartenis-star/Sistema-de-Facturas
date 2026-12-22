import { afterEach, expect, it, vi } from 'vitest';
import { riesgoClientesApi as api } from './api';

const id = 'a1111111-1111-4111-8111-111111111111';
const propuesta = {
  importeCentimos: '100000',
  modo: 'bloqueo',
  fechaRevision: '2027-06-30',
  motivo: 'Límite sintético de prueba',
};
const limite = {
  id,
  contactId: id,
  version: 2,
  importe: '100000',
  modo: 'bloqueo',
  fechaRevision: '2027-06-30',
  motivo: 'Límite sintético de prueba',
  estado: 'aprobado',
  creadoPor: id,
  creadoEn: '2026-03-01T10:00:00.000Z',
  revisadoPor: id,
  revisadoEn: '2026-03-01T11:00:00.000Z',
  motivoRevision: null,
  sustituidoEn: null,
};
afterEach(() => vi.unstubAllGlobals());
it('aprobar usa la versión leída y conserva la clave en reintentos', async () => {
  const http = vi
    .fn()
    .mockImplementation(() => Promise.resolve(Response.json(limite)));
  vi.stubGlobal('fetch', http);
  for (let i = 0; i < 2; i++)
    await api.decidirLimite(id, 1, 'aprobar', {}, 'misma-peticion');
  expect(http.mock.calls).toHaveLength(2);
  for (const [url, init] of http.mock.calls) {
    expect(url).toContain(`/clientes/limites/${id}/aprobar`);
    expect(init.headers).toMatchObject({
      'If-Match': '"1"',
      'Idempotency-Key': 'misma-peticion',
    });
  }
});
it('proponer un límite va por PUT con su clave', async () => {
  const http = vi.fn().mockResolvedValue(Response.json(limite));
  vi.stubGlobal('fetch', http);
  await api.proponerLimite(id, propuesta, 'clave');
  const [url, init] = http.mock.calls[0]!;
  expect(url).toContain(`/clientes/${id}/limite`);
  expect(init.method).toBe('PUT');
  expect(init.headers).toMatchObject({ 'Idempotency-Key': 'clave' });
  expect(JSON.parse(init.body)).toEqual(propuesta);
});
it.each([0, -1, 1.5, NaN])('no decide con versión %s', (version) => {
  const http = vi.fn();
  vi.stubGlobal('fetch', http);
  expect(() =>
    api.decidirLimite(id, version, 'aprobar', {}, 'clave'),
  ).toThrow();
  expect(http).not.toHaveBeenCalled();
});
it('no envía céntimos decimales ni empresa inyectada', () => {
  const http = vi.fn();
  vi.stubGlobal('fetch', http);
  for (const extra of [{ importeCentimos: '1000.5' }, { companyId: id }])
    expect(() =>
      api.proponerLimite(id, { ...propuesta, ...extra }, 'clave'),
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
      .mockResolvedValueOnce(Response.json([{}])),
  );
  await expect(
    api.decidirLimite(id, 1, 'aprobar', {}, 'clave'),
  ).rejects.toMatchObject({ code: 'SOD_CONFLICT' });
  await expect(api.riesgos()).rejects.toMatchObject({
    code: 'INVALID_API_RESPONSE',
  });
});
