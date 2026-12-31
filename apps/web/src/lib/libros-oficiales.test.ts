import { afterEach, expect, it, vi } from 'vitest';
import { librosOficialesApi } from './api';

afterEach(() => vi.unstubAllGlobals());

it('conserva los céntimos como texto y envía If-Match solo con versión positiva', async () => {
  const peticiones = vi
    .fn()
    .mockResolvedValueOnce(
      Response.json([
        {
          mes: 1,
          cuentaId: 'c',
          cuenta: '6210',
          debeCentimos: '9007199254740993',
          haberCentimos: '0',
          lineas: 1,
        },
      ]),
    )
    .mockResolvedValueOnce(
      Response.json({ id: 'l', version: 2, estado: 'presentado' }),
    )
    .mockResolvedValueOnce(
      Response.json({ id: 'l', version: 3, estado: 'presentado' }),
    );
  vi.stubGlobal('fetch', peticiones);
  const saldos = await librosOficialesApi.saldos(2026, 1);
  expect(saldos[0].debeCentimos).toBe('9007199254740993');
  expect(peticiones.mock.calls[0][0]).toContain(
    '/contabilidad/saldos?ejercicio=2026&mes=1',
  );
  await librosOficialesApi.cambiarEstado('l', 2, { estado: 'presentado' });
  const headers = peticiones.mock.calls[1][1].headers as Record<string, string>;
  expect(headers['If-Match']).toBe('"2"');
  expect(headers['Idempotency-Key']).toBeTruthy();
  await librosOficialesApi.cambiarEstado('l', 0, { estado: 'presentado' });
  expect(peticiones.mock.calls[2][1].headers['If-Match']).toBeUndefined();
});
