import { describe, expect, it } from 'vitest';
import {
  cantidad68,
  margenDe,
  centimos68,
  importe68,
  lineasDe,
  milesimasDe,
  pb68,
  textoLineas,
} from './comercial';

describe('comercial (web)', () => {
  it('mediciones y euros sin flotantes', () => {
    expect(milesimasDe('2.500,5')).toBe('2500500');
    expect(milesimasDe('1000')).toBe('1000000');
    expect(milesimasDe('1,2345')).toBeNull();
    expect(milesimasDe('1.00,5')).toBeNull();
    expect(centimos68('12,34 €')).toBe('1234');
    expect(centimos68('1.234,5')).toBe('123450');
    expect(centimos68('1,234')).toBeNull();
    expect(cantidad68('2500500')).toBe('2.500,500');
    expect(cantidad68('12345678')).toBe('12.345,678');
  });

  it('margen con signo', () => {
    expect(margenDe('-5,5')).toBe(-550);
    expect(margenDe('99,99')).toBe(9999);
    expect(margenDe('12')).toBe(1200);
    expect(margenDe('100')).toBeNull();
    expect(margenDe('1,234')).toBeNull();
  });

  it('importes y porcentajes', () => {
    expect(importe68('13165474')).toBe('131.654,74 €');
    expect(importe68(null)).toBe('—');
    expect(pb68(1200)).toBe('12,00 %');
    expect(pb68(null)).toBe('—');
  });

  it('lineasDe y textoLineas ida y vuelta', () => {
    const lineas = lineasDe(
      '01.01; Hormigón sintético; m3; 1.000; 85\n\n01.02; Solado sintético; m2; 2500,5; 12,34\n01.03; Sin precio; ud; 3;',
    );
    expect(lineas).toEqual([
      {
        codigo: '01.01',
        concepto: 'Hormigón sintético',
        unidad: 'm3',
        cantidadMilesimas: '1000000',
        costeUnitarioCentimos: '8500',
        origen: 'manual',
      },
      {
        codigo: '01.02',
        concepto: 'Solado sintético',
        unidad: 'm2',
        cantidadMilesimas: '2500500',
        costeUnitarioCentimos: '1234',
        origen: 'manual',
      },
      {
        codigo: '01.03',
        concepto: 'Sin precio',
        unidad: 'ud',
        cantidadMilesimas: '3000',
        costeUnitarioCentimos: null,
        origen: 'manual',
      },
    ]);
    expect(lineasDe(textoLineas(lineas!))).toEqual(lineas);
    expect(lineasDe('01; falta columna; m2; 1')).toBeNull();
    expect(lineasDe('01; Mal; m2; 1; 1,234')).toBeNull();
    expect(lineasDe('')).toEqual([]);
  });
});
