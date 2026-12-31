import { describe, expect, it } from 'vitest';
import {
  centimosDe,
  indice66,
  milesimasDe,
  textoAlerta,
  textoTramos,
  tramosDe,
} from './compra-estrategica';

describe('compra estratégica (web)', () => {
  it('lee y escribe índices en milésimas sin flotantes', () => {
    expect(milesimasDe('104,235')).toBe(104235);
    expect(milesimasDe('100')).toBe(100000);
    expect(milesimasDe('99,5')).toBe(99500);
    expect(milesimasDe('0')).toBeNull();
    expect(milesimasDe('1,2345')).toBeNull();
    expect(milesimasDe('abc')).toBeNull();
    expect(indice66('104235')).toBe('104,235');
    expect(indice66('99050')).toBe('99,050');
  });

  it('entiende los tramos de rappel uno por línea', () => {
    expect(tramosDe('0; 1\n100.000; 2,5\n\n')).toEqual([
      { desdeCentimos: '0', pb: 100 },
      { desdeCentimos: '10000000', pb: 250 },
    ]);
    expect(tramosDe('')).toEqual([]);
    expect(tramosDe('100.000')).toBeNull();
    expect(tramosDe('100; 1; 2')).toBeNull();
    expect(tramosDe('x; 1')).toBeNull();
    // Formatos ambiguos: no se adivina.
    expect(tramosDe('0; 2.5')).toBeNull();
    expect(tramosDe('100.00; 1')).toBeNull();
    expect(tramosDe('0; 2,5')).toEqual([{ desdeCentimos: '0', pb: 250 }]);
    expect(centimosDe('0')).toBe('0');
    expect(centimosDe('0,00')).toBe('0');
    expect(centimosDe('1.234,5')).toBe('123450');
    expect(centimosDe('-1')).toBeNull();
    expect(textoTramos([{ desdeCentimos: '10000000', pb: 250 }])).toBe(
      '100.000,00 € → 2,50 %',
    );
  });

  it('describe cada alerta', () => {
    expect(
      textoAlerta({
        tipo: 'precio_fuera_de_mercado',
        pedido: 'PC-1',
        fecha: '2025-01-10',
        proveedorId: 'a1111111-1111-4111-8111-111111111111',
        concepto: 'Bombeo',
        unidad: 'ud',
        precioCentimos: '120000',
        referenciaCentimos: '100000',
        muestra: 3,
        desviacionPb: 2000,
      }),
    ).toBe(
      'Pedido PC-1: Bombeo a 1200,00 €/ud, 20,00 % sobre la mediana de 1000,00 € (3 precios)',
    );
    expect(
      textoAlerta({
        tipo: 'lote_sin_justificar',
        lote: 'comparativo',
        loteId: 'a1111111-1111-4111-8111-111111111111',
        obra: { id: 'a1111111-1111-4111-8111-111111111111', codigo: 'T-1' },
        titulo: 'Tabiquería',
        fecha: '2025-01-10',
        numeroOfertas: 2,
        incumple: ['pocas_ofertas', 'no_mas_barato'],
      }),
    ).toBe(
      'T-1 · Tabiquería: Menos de 3 ofertas y No es la más barata (2 ofertas)',
    );
  });
});
