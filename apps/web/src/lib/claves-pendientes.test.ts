import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  activosApi,
  bancosApi,
  calidadActivosApi,
  contactsApi,
  flotaLeasingApi,
  riesgoClientesApi,
} from './api';
import { ApiError } from './api-error';
import { crearClavesPendientes } from './claves-pendientes';

const ID = '11111111-1111-4111-8111-111111111111';

describe('claves de las escrituras sin confirmar', () => {
  const alta = { usuario: 'u1', metodo: 'POST', ruta: '/x', cuerpo: '{"a":1}' };
  const corte = new TypeError('Failed to fetch');

  it('tras un corte la repite aunque la pantalla traiga otra', () => {
    const c = crearClavesPendientes();
    c.iniciar(alta, 'k1').fallar(corte);
    const otra = c.iniciar(alta, 'k2');
    expect(otra).toMatchObject({ clave: 'k1', repetida: true });
    otra.completar();
    expect(c.iniciar(alta, 'k3')).toMatchObject({
      clave: 'k3',
      repetida: false,
    });
  });

  it('otro usuario, ruta, versión o contenido es otra operación', () => {
    const c = crearClavesPendientes();
    c.iniciar(alta, 'k1').fallar(corte);
    for (const cambio of [
      { usuario: 'u2' },
      { ruta: '/y' },
      { version: '"2"' },
      { cuerpo: '{"a":2}' },
    ]) {
      const k = JSON.stringify(cambio);
      expect(c.iniciar({ ...alta, ...cambio }, k).clave).toBe(k);
    }
    expect(c.iniciar(alta, 'k2').clave).toBe('k1');
  });

  it('un 5xx o un 409 en curso la conservan; un rechazo la suelta', () => {
    for (const [error, clave] of [
      [new ApiError('x', 500), 'k1'],
      [new ApiError('x', 409, [], 'IDEMPOTENCY_IN_PROGRESS'), 'k1'],
      [new ApiError('x', 422), 'k2'],
      [new ApiError('x', 409, [], 'IDEMPOTENCY_KEY_REUSED'), 'k2'],
    ] as const) {
      const c = crearClavesPendientes();
      c.iniciar(alta, 'k1').fallar(error);
      expect(c.iniciar(alta, 'k2').clave).toBe(clave);
    }
  });

  it('un rechazo posterior no suelta un intento en duda', () => {
    const c = crearClavesPendientes();
    c.iniciar(alta, 'k1').fallar(corte);
    c.iniciar(alta, 'k2').fallar(new ApiError('x', 403));
    expect(c.iniciar(alta, 'k3').clave).toBe('k1');
  });

  it('la clave de otra operación sin confirmar no se hereda', () => {
    const c = crearClavesPendientes();
    c.iniciar(alta, 'k1').fallar(corte);
    const otra = c.iniciar({ ...alta, ruta: '/y' }, 'k1').clave;
    expect(otra).toBeTruthy();
    expect(otra).not.toBe('k1');
  });

  it('un fallo tardío no resucita una clave ya confirmada', () => {
    const c = crearClavesPendientes();
    const primera = c.iniciar(alta, 'k1');
    const doble = c.iniciar(alta, 'k1');
    primera.completar();
    doble.fallar(new ApiError('x', 409, [], 'IDEMPOTENCY_IN_PROGRESS'));
    expect(c.iniciar(alta, 'k2').clave).toBe('k2');
  });

  it('no retiene contraseñas en la huella', () => {
    const guardar = vi.spyOn(Map.prototype, 'set');
    const c = crearClavesPendientes();
    const cuerpo = JSON.stringify({ email: 'a@b.c', newPassword: 'cla"ve\\1' });
    c.iniciar({ ...alta, cuerpo }, 'k1');
    const huella = String(guardar.mock.calls.at(-1)?.[0]);
    guardar.mockRestore();
    expect(huella).toContain('a@b.c');
    expect(huella).not.toContain('ve');
  });

  it('distingue los ficheros adjuntos', () => {
    const c = crearClavesPendientes();
    const subir = (nombre: string) => {
      const cuerpo = new FormData();
      cuerpo.append('file', new File(['x'], nombre, { lastModified: 1 }));
      return { ...alta, cuerpo };
    };
    c.iniciar(subir('a.pdf'), 'k1').fallar(corte);
    expect(c.iniciar(subir('a.pdf'), 'k2').clave).toBe('k1');
    expect(c.iniciar(subir('b.pdf'), 'k2').clave).toBe('k2');
  });
});

describe('las pantallas reintentan con la misma Idempotency-Key', () => {
  const claves: (string | undefined)[] = [];
  let cortar = true;
  beforeEach(() => {
    claves.length = 0;
    cortar = true;
    vi.stubGlobal('fetch', async (_url: string, init: RequestInit) => {
      claves.push((init.headers as Record<string, string>)['Idempotency-Key']);
      if (cortar) throw new TypeError('Failed to fetch');
      return new Response('{}', { status: 201 });
    });
  });
  afterEach(() => vi.unstubAllGlobals());

  // `clave` es la que trae el formulario recién abierto.
  const escrituras: [string, (clave: string) => Promise<unknown>][] = [
    [
      '/contactos (no enviaba clave)',
      () => contactsApi.create({ legalName: 'Sintético' } as never),
    ],
    ['/activos', (k) => activosApi.crear({ codigo: 'A1' } as never, k)],
    [
      '/calidad-activos',
      (k) => calidadActivosApi.decidir(ID, 1, 'aprobar', {}, k),
    ],
    ['/flota-leasing', (k) => flotaLeasingApi.decidir(ID, 1, 'aprobar', {}, k)],
    [
      '/riesgo-clientes',
      (k) => riesgoClientesApi.decidirLimite(ID, 1, 'aprobar', {}, k),
    ],
    ['/bancos', (k) => bancosApi.decidirColocacion(ID, 1, 'aprobar', {}, k)],
  ];
  it.each(escrituras)('%s', async (_pantalla, escribir) => {
    await expect(escribir('k1')).rejects.toThrow('Failed to fetch');
    cortar = false;
    // La respuesta simulada no cumple el DTO de lectura: aquí da igual.
    await escribir('k2').catch(() => undefined);
    await escribir('k3').catch(() => undefined);
    expect(claves).toHaveLength(3);
    expect(claves[0]).toBeTruthy();
    expect(claves[1]).toBe(claves[0]);
    expect(claves[2]).not.toBe(claves[0]);
  });
});
