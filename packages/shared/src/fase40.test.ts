import { describe, expect, it } from 'vitest';
import type { DocumentoSaldoIntragrupo } from './fase23';
import {
  ajusteTransitoDivisa,
  ajusteTransitoDivisaDtoSchema,
  casacionDivisaDtoSchema,
  casarSaldosIntragrupoDivisa,
  convertirCentimos,
  huellaAjusteTransitoDivisa,
} from './fase40';

const doc = (
  id: string,
  numero: string,
  total: string,
  liquidaciones: DocumentoSaldoIntragrupo['liquidaciones'] = [],
  fecha = '2026-11-15',
): DocumentoSaldoIntragrupo => ({ id, numero, fecha, total, liquidaciones });
const pago = (fecha: string, importe: string) => ({
  fecha,
  importe,
  instrumento: 'transferencia' as const,
});
const base = { hasta: '2026-12-31', tasaVendedor: '1', tasaComprador: '0.92' };
const suma = (xs: { impactoCentimos: string }[]) =>
  xs.reduce((a, x) => a + BigInt(x.impactoCentimos), 0n);

describe('Fase 40: casación de saldos intragrupo en divisa', () => {
  it('convierte céntimos al tipo de cierre con half-up y rechaza tipos ≤ 0', () => {
    expect(convertirCentimos(100000n, '0.92')).toBe(92000n);
    expect(convertirCentimos(1n, '0.5')).toBe(1n);
    expect(convertirCentimos(-1n, '0.5')).toBe(-1n);
    expect(() => convertirCentimos(1n, '0')).toThrow(RangeError);
  });

  it('factura sin liquidar: la diferencia es solo de cambio (7680 si la deuda convertida es mayor)', () => {
    const r = casarSaldosIntragrupoDivisa({
      ...base,
      vendedor: [doc('v1', 'F-1', '900.00')],
      comprador: [doc('c1', 'F 1', '1000.00')],
    });
    expect(r).toMatchObject({
      cobrarNativoCentimos: '90000',
      pagarNativoCentimos: '100000',
      cobrarCentimos: '90000',
      pagarCentimos: '92000',
      diferenciaCentimos: '-2000',
      cobroEnTransitoCentimos: '0',
      pagoEnTransitoCentimos: '0',
      diferenciaCambioCentimos: '-2000',
    });
    expect(r.partidas).toEqual([
      expect.objectContaining({
        clase: 'diferencia_cambio',
        impactoCentimos: '-2000',
      }),
    ]);
    const a = ajusteTransitoDivisa({
      concepto: 'x',
      cobroEnTransitoPresentacionCentimos:
        r.cobroEnTransitoPresentacionCentimos,
      pagoEnTransitoPresentacionCentimos: r.pagoEnTransitoPresentacionCentimos,
      diferenciaCambioCentimos: r.diferenciaCambioCentimos,
    })!;
    expect(a.lineas).toEqual([
      { cuenta: '4000', debe: '20.00', haber: '0.00' },
      { cuenta: '7680', debe: '0.00', haber: '20.00' },
    ]);
  });

  it('cobro en tránsito en la moneda del vendedor: pagado del todo por el comprador, sin cambio', () => {
    const r = casarSaldosIntragrupoDivisa({
      ...base,
      vendedor: [doc('v1', 'F-2', '900.00')],
      comprador: [doc('c1', 'F-2', '1000.00', [pago('2026-12-20', '1000.00')])],
    });
    expect(r).toMatchObject({
      diferenciaCentimos: '90000',
      cobroEnTransitoCentimos: '90000',
      cobroEnTransitoPresentacionCentimos: '90000',
      diferenciaCambioCentimos: '0',
    });
    expect(r.partidas).toEqual([
      expect.objectContaining({
        clase: 'cobro_en_transito',
        transitoNativoCentimos: '90000',
        instrumento: 'transferencia',
        fechaMovimiento: '2026-12-20',
      }),
    ]);
  });

  it('pago parcial: tránsito proporcional en la moneda del vendedor y el resto es cambio', () => {
    const r = casarSaldosIntragrupoDivisa({
      ...base,
      vendedor: [doc('v1', 'F-3', '900.00')],
      comprador: [doc('c1', 'F-3', '1000.00', [pago('2026-12-01', '500.00')])],
    });
    // TV·LC/TC − LV = 900 · 500/1000 = 450 € en tránsito; 440 − 450 = −10 de cambio.
    expect(r).toMatchObject({
      diferenciaCentimos: '44000',
      cobroEnTransitoCentimos: '45000',
      diferenciaCambioCentimos: '-1000',
    });
    expect(suma(r.partidas)).toBe(44000n);
  });

  it('pago en tránsito en la moneda del comprador (el vendedor cobró y el comprador no lo registró)', () => {
    const r = casarSaldosIntragrupoDivisa({
      ...base,
      vendedor: [doc('v1', 'F-4', '900.00', [pago('2026-12-28', '900.00')])],
      comprador: [doc('c1', 'F-4', '1000.00')],
    });
    expect(r).toMatchObject({
      diferenciaCentimos: '-92000',
      pagoEnTransitoCentimos: '100000',
      pagoEnTransitoPresentacionCentimos: '92000',
      diferenciaCambioCentimos: '0',
    });
    const a = ajusteTransitoDivisa({
      concepto: 'x',
      cobroEnTransitoPresentacionCentimos: '0',
      pagoEnTransitoPresentacionCentimos: r.pagoEnTransitoPresentacionCentimos,
      diferenciaCambioCentimos: '0',
    })!;
    expect(a.lineas).toEqual([
      { cuenta: '4000', debe: '920.00', haber: '0.00' },
      { cuenta: '5790', debe: '0.00', haber: '920.00' },
    ]);
  });

  it('facturas de un solo lado, posteriores a hasta y redondeo: la suma de impactos es la diferencia', () => {
    const r = casarSaldosIntragrupoDivisa({
      hasta: '2026-12-31',
      tasaVendedor: '1.08765432',
      tasaComprador: '0.92345678',
      vendedor: [
        doc('v1', 'A-1', '333.33'),
        doc('v2', 'A-2', '0.01'),
        doc('v3', 'A-3', '100.00'),
        doc('v4', 'A-9', '50.00', [], '2027-01-02'),
      ],
      comprador: [
        doc('c1', 'A-1', '392.61', [pago('2026-12-30', '0.07')]),
        doc('c2', 'A-2', '0.01'),
        doc('c4', 'B-7', '10.00'),
      ],
    });
    expect(suma(r.partidas)).toBe(BigInt(r.diferenciaCentimos));
    expect(
      BigInt(r.diferenciaCentimos) -
        BigInt(r.cobroEnTransitoPresentacionCentimos) +
        BigInt(r.pagoEnTransitoPresentacionCentimos) -
        BigInt(r.noExplicadoCentimos),
    ).toBe(BigInt(r.diferenciaCambioCentimos));
    expect(r.partidas.map((x) => x.clase)).toEqual(
      expect.arrayContaining([
        'solo_vendedor',
        'solo_comprador',
        'cobro_en_transito',
      ]),
    );
    expect(r.partidas.some((x) => x.numero === 'A9')).toBe(false);
    expect(() =>
      casacionDivisaDtoSchema.parse({ monedaPresentacion: 'EUR', ...r }),
    ).not.toThrow();
  });

  it('no muta las entradas', () => {
    const v = [doc('v1', 'F-5', '10.00')];
    const c = [doc('c1', 'F-5', '12.00', [pago('2026-12-01', '1.00')])];
    const copia = JSON.stringify([v, c]);
    casarSaldosIntragrupoDivisa({ ...base, vendedor: v, comprador: c });
    expect(JSON.stringify([v, c])).toBe(copia);
  });
});

describe('Fase 40: ajuste y huella del tránsito en divisa', () => {
  it('combina tránsito y cambio positivo (6680 a 4300) y cuadra', () => {
    const a = ajusteTransitoDivisa({
      concepto: 'Par',
      cobroEnTransitoPresentacionCentimos: '12345',
      pagoEnTransitoPresentacionCentimos: '0',
      diferenciaCambioCentimos: '155',
    })!;
    expect(a.lineas).toEqual([
      { cuenta: '5790', debe: '123.45', haber: '0.00' },
      { cuenta: '4300', debe: '0.00', haber: '123.45' },
      { cuenta: '6680', debe: '1.55', haber: '0.00' },
      { cuenta: '4300', debe: '0.00', haber: '1.55' },
    ]);
    const neto = a.lineas.reduce(
      (s, l) => s + Number(l.debe) * 100 - Number(l.haber) * 100,
      0,
    );
    expect(neto).toBe(0);
  });

  it('nada en tránsito ni cambio: null; tránsito negativo: error', () => {
    const cero = {
      concepto: 'x',
      cobroEnTransitoPresentacionCentimos: '0',
      pagoEnTransitoPresentacionCentimos: '0',
      diferenciaCambioCentimos: '0',
    };
    expect(ajusteTransitoDivisa(cero)).toBeNull();
    expect(() =>
      ajusteTransitoDivisa({
        ...cero,
        cobroEnTransitoPresentacionCentimos: '-1',
      }),
    ).toThrow(RangeError);
  });

  it('huella estable ante la escala del tipo y distinta si cambia el importe o el tipo', () => {
    const h = {
      monedaVendedor: 'EUR',
      monedaComprador: 'USD',
      tasaVendedor: '1',
      tasaComprador: '0.92',
      cobroEnTransitoCentimos: '45000',
      pagoEnTransitoCentimos: '0',
      diferenciaCambioCentimos: '-1000',
    };
    expect(huellaAjusteTransitoDivisa(h)).toBe(
      huellaAjusteTransitoDivisa({ ...h, tasaComprador: '0.92000000' }),
    );
    expect(huellaAjusteTransitoDivisa(h)).not.toBe(
      huellaAjusteTransitoDivisa({ ...h, tasaComprador: '0.93' }),
    );
    expect(huellaAjusteTransitoDivisa(h)).not.toBe(
      huellaAjusteTransitoDivisa({ ...h, diferenciaCambioCentimos: '-999' }),
    );
  });

  it('contrato del bloque divisa del ajuste: céntimos en texto y monedas ISO', () => {
    const ok = {
      monedaVendedor: 'EUR',
      monedaComprador: 'USD',
      monedaPresentacion: 'EUR',
      tasaVendedor: '1',
      tasaComprador: '0.92000000',
      cobroEnTransitoCentimos: '45000',
      pagoEnTransitoCentimos: '0',
      diferenciaCambioCentimos: '-1000',
    };
    expect(ajusteTransitoDivisaDtoSchema.parse(ok)).toEqual(ok);
    expect(() =>
      ajusteTransitoDivisaDtoSchema.parse({
        ...ok,
        cobroEnTransitoCentimos: 450,
      }),
    ).toThrow();
    expect(() =>
      ajusteTransitoDivisaDtoSchema.parse({ ...ok, extra: 1 }),
    ).toThrow();
  });
});
