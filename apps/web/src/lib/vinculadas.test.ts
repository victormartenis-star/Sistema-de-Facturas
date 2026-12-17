import { describe, expect, it } from 'vitest';
import { AVISOS_VINCULADAS } from '@erp/shared';
import { textoAvisoVinculadas, textoSaldo } from './vinculadas';

/** Los importes llevan espacios duros; aquí solo importa el texto. */
const plano = (s: string) => s.replace(/\s/g, ' ');

describe('operaciones vinculadas', () => {
  it('el saldo dice quién debe a quién, sin perder céntimos', () => {
    expect(plano(textoSaldo('100'))).toBe('Nos debe 1,00 €');
    expect(plano(textoSaldo('-900719925474099301'))).toBe(
      'Le debemos 9.007.199.254.740.993,01 €',
    );
    expect(textoSaldo('0')).toBe('Sin saldo');
  });

  it('cada aviso se explica con el nombre de la persona', () => {
    const texto = (codigo: (typeof AVISOS_VINCULADAS)[number], d = {}) =>
      plano(
        textoAvisoVinculadas({ codigo, parteId: 'p', ...d }, () => 'Socio'),
      );
    const superado = { importeCentimos: '200', limiteCentimos: '100' };
    expect(texto('umbral_informacion', { tipo: null, ...superado })).toBe(
      'Socio: 2,00 € supera el límite de 1,00 € para declarar en el modelo 232.',
    );
    expect(
      texto('umbral_documentacion', { tipo: 'intereses', ...superado }),
    ).toContain('Socio (intereses): 2,00 €');
    for (const c of AVISOS_VINCULADAS)
      expect(texto(c, { cuenta: '5510', ...superado })).toBeTruthy();
  });
});
