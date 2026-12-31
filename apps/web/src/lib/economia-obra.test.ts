import { describe, expect, it } from 'vitest';
import { TIPOS_RIESGO_OBRA } from '@erp/shared';
import {
  NOMBRE_RIESGO,
  indice65,
  importe65,
  margen65,
  mesAnterior,
  meses65,
  textoAvisoRiesgo,
} from './economia-obra';

/** Los importes llevan espacios duros; aquí solo importa el texto. */
const plano = (s: string) => s.replace(/\s/g, ' ');

describe('economía de obra', () => {
  it('formatea sin flotantes y distingue la falta de dato del cero', () => {
    expect(plano(importe65('-900719925474099301'))).toBe(
      '−9.007.199.254.740.993,01 €',
    );
    expect(importe65(null)).toBe('—');
    expect(margen65(1905)).toBe('19,05 %');
    expect(margen65(null)).toBe('—');
    expect(indice65('9500')).toBe('0,95');
    expect(indice65('12345')).toBe('1,23');
    expect(indice65(null)).toBe('—');
    expect(meses65(480)).toBe('4,80 meses');
    expect(meses65(null)).toBe('Sin producción en 12 meses');
  });

  it('cada aviso tiene nombre y se lee en su unidad', () => {
    for (const t of TIPOS_RIESGO_OBRA) expect(NOMBRE_RIESGO[t]).toBeTruthy();
    expect(
      textoAvisoRiesgo({ tipo: 'cpi_bajo', valor: '9000', umbral: '9500' }),
    ).toBe('0,90 (mínimo 0,95)');
    expect(
      plano(
        textoAvisoRiesgo({
          tipo: 'perdida_prevista',
          valor: '-1000000',
          umbral: '0',
        }),
      ),
    ).toBe('−10.000,00 €');
    expect(
      textoAvisoRiesgo({
        tipo: 'produccion_sin_certificar',
        valor: '75',
        umbral: '60',
      }),
    ).toBe('75 días sin certificar (límite 60)');
  });

  it('el mes de trabajo es el último cerrado, también en enero', () => {
    expect(mesAnterior(new Date(2026, 0, 15))).toBe('2025-12');
    expect(mesAnterior(new Date(2026, 11, 18))).toBe('2026-11');
  });
});
