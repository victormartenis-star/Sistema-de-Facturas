import { describe, expect, it } from 'vitest';
import {
  anualizar,
  evaluarDefinicionInforme,
  sensibilidades,
  type CuentaInforme,
  type DefinicionInforme,
} from './index';

const c = (codigo: string, netoDeudorCentimos: bigint): CuentaInforme => ({
  codigo,
  nombre: `Cuenta ${codigo}`,
  netoDeudorCentimos,
  masa: null,
});
const def: DefinicionInforme = {
  clave: 'prueba',
  alcance: (x) => /^[67]/.test(x.codigo),
  base: 'ventas',
  filas: [
    {
      clave: 'resultado',
      etiqueta: 'Resultado',
      tipo: 'subtotal',
      suma: ['ventas', 'compras', 'resto'],
    },
    {
      clave: 'ventas',
      etiqueta: 'Ventas',
      tipo: 'cuentas',
      seleccion: { prefijos: ['70'] },
      signo: -1n,
    },
    {
      clave: 'compras',
      etiqueta: 'Compras',
      tipo: 'cuentas',
      seleccion: { rangos: [['600', '607']] },
      signo: -1n,
    },
    {
      clave: 'resto',
      etiqueta: 'Resto de gastos',
      tipo: 'cuentas',
      seleccion: { prefijos: ['6'] },
      signo: -1n,
    },
    {
      clave: 'margen',
      etiqueta: 'Resultado sobre ventas',
      tipo: 'cociente',
      numerador: 'resultado',
      denominador: 'ventas',
    },
  ],
};
const fila = (r: ReturnType<typeof evaluarDefinicionInforme>, k: string) =>
  r.filas.find((f) => f.clave === k)!;

describe('Tramo 73.0 · motor de informes', () => {
  const r = evaluarDefinicionInforme(def, [
    {
      clave: 'actual',
      cuentas: [
        c('7000', -20_000n),
        c('6070', 9_000n),
        c('6080', -1_000n),
        c('6400', 5_000n),
        c('5720', 7_000n),
        c('7690', -40n),
      ],
    },
    { clave: 'anterior', cuentas: [c('7000', -10_000n), c('6000', 10_500n)] },
    { clave: 'sin_datos', cuentas: null },
  ]);

  it('signos, rangos, fila resto y subtotales escritos antes que sus partes', () => {
    expect(fila(r, 'ventas').valores).toEqual([20_000n, 10_000n, null]);
    expect(fila(r, 'compras').valores).toEqual([-9_000n, -10_500n, null]);
    // El rappel (608) no está en el rango y resta gasto en el resto.
    expect(fila(r, 'resto').valores).toEqual([-4_000n, 0n, null]);
    expect(fila(r, 'resultado').valores).toEqual([7_000n, -500n, null]);
    expect(fila(r, 'resto').cuentas.map((x) => x.codigo)).toEqual([
      '6080',
      '6400',
    ]);
  });

  it('avisa de la cuenta que ninguna fila recoge, y no de las ajenas', () => {
    expect(r.sinAsignar).toEqual(['7690']);
  });

  it('vertical, cociente y variaciones; un hueco no es un cero', () => {
    expect(fila(r, 'compras').verticalBps).toEqual([-4_500n, -10_500n, null]);
    expect(fila(r, 'margen').valores).toEqual([3_500n, -500n, null]);
    expect(fila(r, 'margen').variaciones[0]).toEqual({
      variacion: 4_000n,
      variacionBps: null,
    });
    // La base negativa conserva el signo de la mejora.
    expect(fila(r, 'resultado').variaciones).toEqual([
      { variacion: 7_500n, variacionBps: 150_000n },
      { variacion: null, variacionBps: null },
    ]);
  });

  it('sin base positiva no hay porcentaje', () => {
    const cero = evaluarDefinicionInforme(def, [
      { clave: 'a', cuentas: [c('6400', 5n)] },
    ]);
    expect(fila(cero, 'margen').valores).toEqual([null]);
    expect(fila(cero, 'resto').verticalBps).toEqual([null]);
  });

  it('rechaza definiciones con claves repetidas, desconocidas o circulares', () => {
    const con = (filas: DefinicionInforme['filas']) => () =>
      evaluarDefinicionInforme({ ...def, filas }, []);
    const sub = (clave: string, suma: string[]) =>
      ({ clave, etiqueta: clave, tipo: 'subtotal', suma }) as const;
    expect(con([sub('ventas', []), sub('ventas', [])])).toThrow(/repetidas/);
    expect(con([sub('ventas', ['x'])])).toThrow(/desconocida/);
    expect(con([sub('ventas', ['b']), sub('b', ['ventas'])])).toThrow(
      /circular/,
    );
  });

  it('anualiza por meses y mide las sensibilidades con redondeo al céntimo', () => {
    expect(anualizar(700n, 7)).toBe(1_200n);
    expect(anualizar(-100n, 7)).toBe(-171n);
    expect(anualizar(5n, 12)).toBe(5n);
    expect(() => anualizar(1n, 0)).toThrow(RangeError);
    expect(
      sensibilidades({
        ventasCentimos: 100_050n,
        aprovisionamientosCentimos: -80_000n,
      }),
    ).toEqual({
      puntoAprovisionamientosCentimos: 1_001n,
      ventasUnoPorCientoCentimos: 201n,
    });
  });
});
