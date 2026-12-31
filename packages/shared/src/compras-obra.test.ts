import { describe, expect, it } from 'vitest';
import { cotejarRecepciones, valorarTramo } from './calculo';

describe('recepción y cotejo de material', () => {
  it('distribuye el céntimo restante entre entregas sucesivas', () => {
    expect(
      [0n, 1n, 2n].map((previa) => valorarTramo(2n, 3n, previa, 1n)),
    ).toEqual([1n, 0n, 1n]);
  });

  it('conserva la valoración pendiente y muestra la diferencia firmada', () => {
    const r = cotejarRecepciones(3n, 7n, [
      { id: 'primera', cantidad: 1n, valor: 2n, enStock: true },
      { id: 'segunda', cantidad: 2n, valor: 6n, enStock: false },
    ]);
    expect(r.imputaciones).toEqual([
      { id: 'primera', cantidad: 1n, valor: 2n, factura: 2n, enStock: true },
      { id: 'segunda', cantidad: 2n, valor: 6n, factura: 5n, enStock: false },
    ]);
    expect(r.diferencia).toBe(-1n);
    expect(r.costeDirecto).toBe(5n);
    expect(r.sinRecepcion).toBe(0n);
  });

  it('identifica las unidades sin respaldo físico', () => {
    expect(cotejarRecepciones(4n, 5n, []).sinRecepcion).toBe(4n);
  });
});
