import { afterEach, describe, expect, it, vi } from 'vitest';
import { bancosApi as api } from './api';
import {
  finDeMes,
  lineasCirbe,
  mesAnterior,
  pbDe,
  umbralDe,
  valorCovenant,
} from './bancos';

const id = 'a1111111-1111-4111-8111-111111111111';
const instante = '2026-01-31T12:00:00.000Z';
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
  estado: 'vigente',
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
  version: 2,
};
afterEach(() => vi.unstubAllGlobals());

describe('lectura y escritura de cifras', () => {
  it('cada métrica en su unidad, de ida y vuelta y sin redondear', () => {
    expect(umbralDe('dfn_ebitda', '3')).toBe('30000');
    expect(valorCovenant('dfn_ebitda', '30000')).toBe('3,00 veces');
    expect(valorCovenant('dfn_ebitda', '30001')).toBe('3,0001 veces');
    expect(valorCovenant('dfn_ebitda', '-12500')).toBe('−1,25 veces');
    expect(umbralDe('autonomia', '30')).toBe('3000');
    expect(valorCovenant('autonomia', '3000')).toBe('30,00 %');
    expect(umbralDe('fondos_propios', '200.000,00')).toBe('20000000');
    expect(valorCovenant('fondos_propios', '9007199254740993')).toBe(
      '90.071.992.547.409,93 €',
    );
    expect(valorCovenant('dfn_ebitda', null)).toBe('—');
    expect(umbralDe('dfn_ebitda', '3,001')).toBeNull();
  });
  it('porcentajes y meses', () => {
    expect([pbDe('2,5'), pbDe(''), pbDe('x')]).toEqual([
      250,
      undefined,
      undefined,
    ]);
    expect([finDeMes('2024-02'), finDeMes('2025-13'), finDeMes('')]).toEqual([
      '2024-02-29',
      null,
      null,
    ]);
    expect([mesAnterior('2026-01-15'), mesAnterior('2026-12-22')]).toEqual([
      '2025-12',
      '2026-11',
    ]);
  });
  it('líneas de la CIRBE: todas o ninguna', () => {
    const buena = 'Banco Uno;9001;financiero;10.000,00;5.000,5';
    expect(lineasCirbe(`${buena}\r\n\nBanco Dos;;avales;0;0\n`)).toEqual([
      {
        entidad: 'Banco Uno',
        codigoEntidad: '9001',
        clase: 'financiero',
        dispuestoCentimos: '1000000',
        disponibleCentimos: '500050',
      },
      {
        entidad: 'Banco Dos',
        clase: 'avales',
        dispuestoCentimos: '0',
        disponibleCentimos: '0',
      },
    ]);
    for (const mala of [
      '',
      'Banco;;otra;1;1',
      'Banco;;avales;1',
      'x;;avales;1,555;0',
    ])
      expect(lineasCirbe(`${mala && `${buena}\n`}${mala}`)).toBeNull();
  });
});

describe('cliente de la API', () => {
  it('decide con la versión leída y conserva la clave en reintentos', async () => {
    const http = vi
      .fn()
      .mockImplementation(() => Promise.resolve(Response.json(colocacion)));
    vi.stubGlobal('fetch', http);
    for (let i = 0; i < 2; i++)
      await api.decidirColocacion(id, 1, 'aprobar', {}, 'misma-peticion');
    expect(http.mock.calls).toHaveLength(2);
    for (const [url, init] of http.mock.calls) {
      expect(url).toContain(`/bancos/colocaciones/${id}/aprobar`);
      expect(init.method).toBe('POST');
      expect(init.headers).toMatchObject({
        'If-Match': '"1"',
        'Idempotency-Key': 'misma-peticion',
      });
    }
  });
  it('no envía versiones, céntimos ni campos inválidos', () => {
    const http = vi.fn();
    vi.stubGlobal('fetch', http);
    for (const version of [0, -1, 1.5, NaN])
      expect(() =>
        api.decidirColocacion(id, version, 'aprobar', {}, 'clave'),
      ).toThrow();
    for (const extra of [{ principalCentimos: '1.5' }, { companyId: id }])
      expect(() =>
        api.proponerColocacion({ ...deposito, ...extra }, 'clave'),
      ).toThrow();
    expect(() => api.cerrar({ fecha: '2025-12-30' }, 'clave')).toThrow();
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
        .mockResolvedValueOnce(Response.json({ fecha: '2025-12-31' })),
    );
    await expect(
      api.decidirColocacion(id, 1, 'aprobar', {}, 'clave'),
    ).rejects.toMatchObject({ code: 'SOD_CONFLICT' });
    await expect(api.pool()).rejects.toMatchObject({
      code: 'INVALID_API_RESPONSE',
    });
  });
});
