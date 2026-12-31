import { describe, expect, it } from 'vitest';
import { indicesDe, kt67, pbDe, terminosDe } from './revision-precios';

describe('revisión de precios en la web', () => {
  it('kt67 muestra las millonésimas con coma y recorta decimales', () => {
    expect(kt67('1035000')).toBe('1,035000');
    expect(kt67('1035000', 3)).toBe('1,035');
    expect(kt67('987654', 3)).toBe('0,987');
  });

  it('pbDe lee porcentajes de 0 a 100 con coma', () => {
    expect(pbDe('15')).toBe(1500);
    expect(pbDe(' 12,5 ')).toBe(1250);
    expect(pbDe('100')).toBe(10_000);
    expect(pbDe('100,01')).toBeNull();
    expect(pbDe('12.5')).toBeNull();
  });

  it('terminosDe convierte las líneas y rechaza las mal escritas', () => {
    expect(terminosDe('C; 15\n\nS; 20\nE;10')).toEqual([
      { indice: 'C', coeficientePb: 1500 },
      { indice: 'S', coeficientePb: 2000 },
      { indice: 'E', coeficientePb: 1000 },
    ]);
    expect(terminosDe('C; 15; 3')).toBeNull();
    expect(terminosDe('; 15')).toBeNull();
    expect(terminosDe('C')).toBeNull();
  });

  it('indicesDe admite coma o punto y la marca definitivo', () => {
    expect(indicesDe('C; 2026-03; 1,32; definitivo\nE; 2026-03; 1.35')).toEqual(
      [
        { codigo: 'C', periodo: '2026-03', valor: '1.32', definitivo: true },
        { codigo: 'E', periodo: '2026-03', valor: '1.35', definitivo: false },
      ],
    );
    expect(indicesDe('C; 2026-03; 1,2,3')).toBeNull();
    expect(indicesDe('C; 2026-03; 1.32; provisional')).toBeNull();
    expect(indicesDe('C; 2026-03')).toBeNull();
    expect(indicesDe('C; 2026-03; 1.1234567')).toBeNull();
  });
});
