import { expect, it } from 'vitest';
import {
  repartirMedicionEdt,
  valorarMedicionConSaldoInicial,
  cuadrarCertificacionEdt,
  superaTopeEdt,
  topesActividadesEdt,
} from './calculo';

it('reparte el resto de céntimos de una medición sin exceder sus unidades', () => {
  expect(repartirMedicionEdt(3n, 100n, [1n, 1n, 1n])).toEqual([34n, 33n, 33n]);
  expect(repartirMedicionEdt(3n, 100n, [2n, 0n, 1n])).toBeNull();
  expect(repartirMedicionEdt(3n, 100n, [1n, 1n])).toBeNull();
  expect(superaTopeEdt(97n, 4n, 100n)).toBe(true);
  expect(superaTopeEdt(97n, 3n, 100n)).toBe(false);
});

it('limita el presupuesto de los cambios a su importe aprobado y distribuye el resto', () => {
  const cambio = { id: 'CO1', aprobado: 101n };
  expect([
    ...topesActividadesEdt([
      { id: '1', actividadId: 'A', cantidad: 10_000n, precio: 10_000n, cambio },
      { id: '2', actividadId: 'B', cantidad: 10_000n, precio: 10_000n, cambio },
    ]),
  ]).toEqual([
    ['A', 51n],
    ['B', 50n],
  ]);
});

it('descuenta la cantidad inicial con independencia de la valoración histórica', () => {
  expect(
    valorarMedicionConSaldoInicial(
      30_000n,
      20_000n,
      100_000n,
      100_000n,
      0n,
      20_000n,
    ),
  ).toEqual({
    cantidadPeriodo: 10_000n,
    importeOrigen: 1000n,
    importePeriodo: 1000n,
  });
  expect(cuadrarCertificacionEdt(2500n, null, 1500n)).toEqual({
    obraMedida: 0n,
    historico: 2500n,
    ajusteAcopios: 0n,
    pendiente: 1000n,
  });
  expect(cuadrarCertificacionEdt(1050n, 1000n, 333n)).toEqual({
    obraMedida: 1000n,
    historico: 0n,
    ajusteAcopios: 50n,
    pendiente: 667n,
  });
});
