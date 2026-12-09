import { describe, expect, it } from 'vitest';
import { eurosATextoCentimos, eurosCentimos, pctBps } from './importes';

it('formatea los céntimos conservados por la Curva S fuera del rango seguro de Number', () => {
  expect(eurosCentimos('9007199254740993')).toBe('90.071.992.547.409,93 €');
  expect(eurosCentimos('-3334')).toBe('−33,34 €');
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
