import { describe, expect, it } from 'vitest';
import {
  eurosATextoCentimos,
  centimosEnMoneda,
  eurosCentimos,
  pctBps,
  totalesPrevios,
} from './importes';

describe('vista previa de factura', () => {
  const previa = (baseAmount: number, retencion = 5) =>
    totalesPrevios([{ baseAmount, vatPct: 21 }], false, retencion);

  it('calcula como la API e incluye el líquido', () => {
    expect(previa(1000)).toEqual({
      baseAmount: 1000,
      vatAmount: 210,
      totalAmount: 1210,
      retentionAmount: 50,
      liquido: 1160,
    });
    expect(previa(-1000)?.liquido).toBe(-1160);
  });

  it('avisa en lugar de lanzar cuando un importe se sale de rango', () => {
    // 9e20 cabe en `toCents`, pero su total con IVA (1,089e21) ya no.
    for (const base of [9e20, -9e20, 1e21, Infinity, 1e12, 999_999_999_999.99])
      expect(previa(base)).toBeNull();
    expect(previa(1000, 1e21)).toBeNull();
    // Líneas enormes que se compensan: la API rechaza cada una.
    expect(
      totalesPrevios(
        [
          { baseAmount: 1e13, vatPct: 0 },
          { baseAmount: -1e13, vatPct: 0 },
        ],
        false,
        0,
      ),
    ).toBeNull();
  });

  it('admite el máximo de la API', () => {
    expect(
      totalesPrevios([{ baseAmount: 999_999_999_999.99, vatPct: 21 }], true, 0)
        ?.liquido,
    ).toBe(999_999_999_999.99);
  });
});

it('formatea los céntimos conservados por la Curva S fuera del rango seguro de Number', () => {
  expect(eurosCentimos('9007199254740993')).toBe('90.071.992.547.409,93 €');
  expect(eurosCentimos('-3334')).toBe('−33,34 €');
  expect(centimosEnMoneda('-3334', 'EUR')).toBe('−33,34 €');
  expect(centimosEnMoneda('1000000', 'USD')).toBe('10.000,00 USD');
  expect(eurosCentimos('1803')).toBe('18,03 €');
});

describe('control presupuestario por obra', () => {
  it('pctBps formatea puntos básicos sin flotantes', () => {
    expect(pctBps('6957')).toBe('69,57 %');
    expect(pctBps('-3043')).toBe('-30,43 %');
    expect(pctBps(9000)).toBe('90,00 %');
    expect(pctBps(null)).toBe('—');
  });
  it('eurosATextoCentimos convierte importes con signo y rechaza cero', () => {
    expect(eurosATextoCentimos('1.234,5')).toBe('123450');
    expect(eurosATextoCentimos('-500')).toBe('-50000');
    expect(eurosATextoCentimos('90071992547409,93')).toBe('9007199254740993');
    expect(eurosATextoCentimos('0,00')).toBeNull();
    expect(eurosATextoCentimos('12,345')).toBeNull();
    expect(eurosATextoCentimos('abc')).toBeNull();
  });
});
