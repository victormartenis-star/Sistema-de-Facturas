import { describe, expect, it } from 'vitest';
import { calcularCurvaS, calcularPlanificacion } from './calculo';

describe('Línea base de planificación', () => {
  it('reparte céntimos exactos y deja los rangos inválidos sin programar', () => {
    const plan = calcularPlanificacion([
      {
        importeCentimos: 10_000n,
        fechaInicio: '2026-01-31',
        fechaFin: '2026-03-01',
      },
      {
        importeCentimos: -1n,
        fechaInicio: '2026-02-01',
        fechaFin: '2026-03-01',
      },
      { importeCentimos: 130n, fechaInicio: null, fechaFin: '2026-02-01' },
      {
        importeCentimos: 151n,
        fechaInicio: '2026-02-30',
        fechaFin: '2026-03-01',
      },
      {
        importeCentimos: 200n,
        fechaInicio: '2026-04-01',
        fechaFin: '2026-03-01',
      },
    ]);
    expect(plan).toMatchObject({
      fechaInicio: '2026-01-31',
      fechaFin: '2026-03-01',
      presupuestoProgramadoCentimos: 9_999n,
      presupuestoSinProgramarCentimos: 481n,
    });
    expect([...plan.meses]).toEqual([
      ['2026-01', 3334n],
      ['2026-02', 3332n],
      ['2026-03', 3333n],
    ]);
  });

  it('rellena huecos y acumula las desviaciones con importes superiores al entero seguro', () => {
    const pv = 9_007_199_254_740_993n;
    const puntos = calcularCurvaS(
      new Map([['2026-01', pv]]),
      new Map([['2026-03', pv + 1n]]),
      new Map([['2026-03', -1n]]),
    );
    expect(puntos.map(({ mes }) => mes)).toEqual([
      '2026-01',
      '2026-02',
      '2026-03',
    ]);
    expect(puntos[1].acumulado).toMatchObject({
      pvLineaBaseCentimos: pv,
      desviacionPlanCentimos: -pv,
    });
    expect(puntos[2].acumulado).toMatchObject({
      desviacionPlanCentimos: 1n,
      desviacionAvanceCentimos: -pv - 1n,
    });
    expect(calcularCurvaS(new Map(), new Map(), new Map())).toEqual([]);
  });
});
