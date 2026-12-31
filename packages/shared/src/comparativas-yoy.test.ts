import { describe, expect, it } from 'vitest';
import { variacionYoY } from './calculo';
import {
  compararYoY,
  comparativaYoYDtoSchema,
  comparativaYoYQuerySchema,
  construirComparativaYoY,
  type FilaYoY,
  type SaldoMensualYoY,
} from './comparativas-yoy';

const saldo = (
  ejercicio: number,
  mes: number,
  importeCentimos: bigint,
): SaldoMensualYoY => ({ ejercicio, mes, importeCentimos });

describe('Fase 54 · variación respecto del mismo periodo real', () => {
  it.each([
    [101n, 100n, 1n, 100n],
    [0n, 100n, -100n, -10_000n],
    [-75n, -100n, 25n, 2_500n],
    [-150n, -100n, -50n, -5_000n],
    [100n, -100n, 200n, 20_000n],
    [20_001n, 20_000n, 1n, 1n],
    [19_999n, 20_000n, -1n, -1n],
    [50n, 0n, 50n, null],
    [0n, 0n, 0n, null],
    [
      9_007_199_254_740_993n,
      1n,
      9_007_199_254_740_992n,
      90_071_992_547_409_920_000n,
    ],
  ] as const)(
    'actual %s y base %s en céntimos',
    (actual, base, diferencia, bps) => {
      expect(variacionYoY(actual, base)).toEqual({
        variacionCentimos: diferencia,
        variacionBps: bps,
      });
    },
  );

  it('solo empareja meses naturales de N y N−1 hasta el corte, suma antes de redondear', () => {
    const saldos = [
      saldo(2026, 2, 200n),
      saldo(2024, 1, 900n),
      saldo(2025, 1, 100n),
      saldo(2025, 2, 300n),
      saldo(2026, 1, 70n),
      saldo(2026, 1, 80n),
      saldo(2025, 0, 100n),
      saldo(2026, 13, 300n),
      saldo(2025, 3, 500n),
      saldo(2026, 3, 20n),
      saldo(2027, 1, 120n),
    ];
    const r = compararYoY(2026, 2, saldos);
    expect(r.meses).toEqual([
      {
        mes: 1,
        estado: 'comparable',
        actualCentimos: 150n,
        anteriorCentimos: 100n,
        variacionCentimos: 50n,
        variacionBps: 5000n,
      },
      {
        mes: 2,
        estado: 'comparable',
        actualCentimos: 200n,
        anteriorCentimos: 300n,
        variacionCentimos: -100n,
        variacionBps: -3333n,
      },
    ]);
    expect(r.ytd).toEqual({
      estado: 'comparable',
      actualCentimos: 350n,
      anteriorCentimos: 400n,
      variacionCentimos: -50n,
      variacionBps: -1250n,
      mesesSinDatoActual: [],
      mesesSinBaseAnterior: [],
    });
    expect(compararYoY(2026, 2, [...saldos].reverse())).toEqual(r);
  });

  it('no sustituye el año anterior por N−2 ni por el ejercicio entero', () => {
    const r = compararYoY(2026, 1, [
      saldo(2024, 1, 3n),
      saldo(2025, 12, 4n),
      saldo(2026, 1, 5n),
    ]);
    expect(r.ytd).toMatchObject({
      estado: 'sin_base_anterior',
      actualCentimos: 5n,
      anteriorCentimos: null,
      variacionCentimos: null,
      variacionBps: null,
      mesesSinBaseAnterior: [1],
    });
    expect(r.meses[0].estado).toBe('sin_base_anterior');
  });

  it('un cero contable compensado sí es base para la diferencia absoluta', () => {
    const r = compararYoY(2026, 1, [
      saldo(2025, 1, 1n),
      saldo(2025, 1, -1n),
      saldo(2026, 1, 2n),
    ]);
    for (const p of [r.meses[0], r.ytd]) {
      expect(p).toMatchObject({
        estado: 'comparable',
        anteriorCentimos: 0n,
        variacionCentimos: 2n,
        variacionBps: null,
      });
    }
  });

  it('devuelve los meses cubiertos pero no presenta dos ventanas distintas como YTD', () => {
    const r = compararYoY(2026, 3, [
      saldo(2025, 2, 2n),
      saldo(2025, 3, 3n),
      saldo(2026, 1, 1n),
      saldo(2026, 3, 3n),
    ]);
    expect(r.meses.map((p) => p.estado)).toEqual([
      'sin_base_anterior',
      'parcial',
      'comparable',
    ]);
    expect(r.meses[1]).toMatchObject({
      actualCentimos: null,
      anteriorCentimos: 2n,
      variacionCentimos: null,
      variacionBps: null,
    });
    expect(r.ytd).toEqual({
      estado: 'parcial',
      actualCentimos: null,
      anteriorCentimos: null,
      variacionCentimos: null,
      variacionBps: null,
      mesesSinDatoActual: [2],
      mesesSinBaseAnterior: [1],
    });
  });

  it('solo publica el acumulado del lado íntegro cuando falta el otro', () => {
    const r = compararYoY(2026, 2, [
      saldo(2026, 1, 20n),
      saldo(2026, 2, 30n),
      saldo(2025, 1, 5n),
    ]);
    expect(r.ytd).toMatchObject({
      estado: 'parcial',
      actualCentimos: 50n,
      anteriorCentimos: null,
      variacionCentimos: null,
      variacionBps: null,
    });
    const inverso = compararYoY(2026, 1, [saldo(2025, 1, 0n)]);
    expect(inverso.ytd).toMatchObject({
      estado: 'parcial',
      actualCentimos: null,
      anteriorCentimos: 0n,
    });
  });

  it('doce meses sin evidencia no generan ni ceros ni tasas', () => {
    const r = compararYoY(2026, 12, []);
    expect(r.meses).toHaveLength(12);
    expect(r.ytd.mesesSinBaseAnterior).toEqual(
      Array.from({ length: 12 }, (_, i) => i + 1),
    );
    expect(r.ytd).toMatchObject({
      estado: 'sin_base_anterior',
      actualCentimos: null,
      anteriorCentimos: null,
    });
    expect(
      r.meses.every(
        (p) => p.actualCentimos === null && p.variacionBps === null,
      ),
    ).toBe(true);
  });

  it('acepta los doce meses de un año bisiesto y calcula el YTD con céntimos grandes', () => {
    const n = 9_007_199_254_740_993n;
    const r = compararYoY(
      2024,
      12,
      Array.from({ length: 12 }, (_, i) => [
        saldo(2023, i + 1, n),
        saldo(2024, i + 1, n * 2n),
      ]).flat(),
    );
    expect(r.ytd).toMatchObject({
      estado: 'comparable',
      variacionCentimos: n * 12n,
      variacionBps: 10_000n,
    });
  });

  it.each([0, 13, 1.5, NaN])('rechaza el corte inválido %s', (mes) => {
    expect(() => compararYoY(2026, mes, [])).toThrow(RangeError);
  });

  it('valida todas las combinaciones de cobertura de un trimestre, incluido neto cero', () => {
    const meses = [1, 2, 3];
    for (let mascara = 0; mascara < 64; mascara++) {
      const datos: SaldoMensualYoY[] = [];
      for (const m of meses) {
        if (mascara & (1 << (m - 1))) datos.push(saldo(2025, m, BigInt(m)));
        if (mascara & (1 << (m + 2))) datos.push(saldo(2026, m, 0n));
      }
      const { ytd } = compararYoY(2026, 3, datos);
      expect(ytd.anteriorCentimos).toBe((mascara & 7) === 7 ? 6n : null);
      expect(ytd.actualCentimos).toBe((mascara & 56) === 56 ? 0n : null);
      expect(ytd.variacionCentimos).toBe(mascara === 63 ? -6n : null);
      expect(ytd.variacionBps).toBe(mascara === 63 ? -10_000n : null);
      expect(ytd.estado).toBe(
        mascara === 63
          ? 'comparable'
          : (mascara & 7) === 0
            ? 'sin_base_anterior'
            : 'parcial',
      );
    }
  });
});

describe('Fase 54 · agrupación y contrato de salida', () => {
  const q = { ejercicio: 2026, mes: 1 };
  const base: FilaYoY = {
    ...q,
    codigo: '6291',
    nombre: 'Servicio',
    tipo: 'gasto',
    masaBalance: null,
    partidaPygDetalle: null,
    centroId: null,
    netoDeudorCentimos: 50n,
  };
  const venta: FilaYoY = {
    ...base,
    codigo: '7050',
    tipo: 'ingreso',
    nombre: 'Venta',
    netoDeudorCentimos: -100n,
  };
  const banco: FilaYoY = {
    ...base,
    codigo: '5720',
    tipo: 'activo',
    nombre: 'Banco',
    masaBalance: 'tesoreria',
    netoDeudorCentimos: 40n,
  };

  it('usa el signo natural de activos, pasivos, patrimonio, ingresos y gastos', () => {
    const r = construirComparativaYoY(q, 'yoy', [
      banco,
      venta,
      base,
      { ...base, codigo: '4000', tipo: 'pasivo' },
      { ...base, codigo: '1000', tipo: 'patrimonio', netoDeudorCentimos: -80n },
    ]);
    expect(r.series.map((s) => [s.clave, s.ytd.actualCentimos])).toEqual([
      ['1000', '80'],
      ['4000', '-50'],
      ['5720', '40'],
      ['6291', '50'],
      ['7050', '100'],
    ]);
  });

  it('respeta el detalle de 53 y la masa de balance, y en PyG excluye las cuentas de balance', () => {
    const filas = [
      banco,
      venta,
      { ...base, partidaPygDetalle: 'servicios' },
      { ...base, codigo: '6400' },
    ];
    const r = construirComparativaYoY(
      { ...q, agrupacion: 'epigrafe' },
      'yoy',
      filas,
    );
    expect(r.series.map((s) => s.clave)).toEqual([
      'cifraNegocios',
      'gastosPersonal',
      'servicios',
      'tesoreria',
    ]);
    const pyg = construirComparativaYoY(q, 'pyg', filas);
    expect(pyg.series.map((s) => s.ytd.actualCentimos)).toEqual([
      '100',
      '-50',
      '-50',
    ]);
  });

  it('netea gastos e ingresos de un mismo epígrafe en PyG antes de calcular la tasa', () => {
    const r = construirComparativaYoY(q, 'pyg', [
      { ...base, codigo: '6000' },
      { ...venta, codigo: '7100' },
      { ...base, codigo: '6000', ejercicio: 2025 },
    ]);
    expect(r.series).toMatchObject([
      {
        clave: 'aprovisionamientos',
        ytd: {
          anteriorCentimos: '-50',
          actualCentimos: '50',
          variacionBps: '20000',
        },
      },
    ]);
  });

  it('retiene centros sin evidencia y no mezcla costes con el resultado del centro', () => {
    const filas = [
      base,
      { ...base, centroId: 'oculto' },
      { ...base, centroId: 'c1' },
      { ...venta, centroId: 'c1', netoDeudorCentimos: -120n },
    ];
    const centros = [
      { id: 'c1', nombre: 'Obra 1' },
      { id: 'c2', nombre: 'Obra 2' },
    ];
    const gastos = construirComparativaYoY(
      { ...q, agrupacion: 'centro' },
      'yoy',
      filas,
      centros,
    );
    expect(gastos.series.map((s) => s.ytd.actualCentimos)).toEqual([
      '50',
      null,
    ]);
    const pyg = construirComparativaYoY(
      { ...q, agrupacion: 'centro' },
      'pyg',
      filas,
      centros,
    );
    expect(pyg.series.map((s) => s.ytd.actualCentimos)).toEqual(['70', null]);
  });

  it('mantiene la etiqueta de la 629, descarta el cajón antiguo y serializa enteros sin perder precisión', () => {
    const n = 9_007_199_254_740_993n;
    const filas = [
      { ...base, codigo: '629101', nombre: 'Auxiliar', netoDeudorCentimos: n },
      { ...base, codigo: '6290' },
      { ...base, codigo: '629' },
      { ...base, ejercicio: 2025 },
    ];
    const r = construirComparativaYoY(
      { ...q, agrupacion: '629' },
      'yoy',
      filas,
    );
    expect(r.series).toMatchObject([
      {
        clave: '6291',
        nombre: 'Servicio',
        ytd: {
          actualCentimos: n.toString(),
          variacionCentimos: (n - 50n).toString(),
        },
      },
    ]);
    expect(
      comparativaYoYDtoSchema.parse(JSON.parse(JSON.stringify(r))),
    ).toEqual(r);
    expect(
      construirComparativaYoY(
        { ...q, agrupacion: '629' },
        'yoy',
        [...filas].reverse(),
      ),
    ).toEqual(r);
  });
});

describe('Contrato de consulta YoY', () => {
  it('normaliza la consulta HTTP igual que la entrada tipada', () => {
    const resultado = comparativaYoYQuerySchema.parse({
      ejercicio: '2026',
      mes: '02',
      agrupacion: '629',
    });
    expect(resultado).toEqual({ ejercicio: 2026, mes: 2, agrupacion: '629' });
    expect(comparativaYoYQuerySchema.parse(resultado)).toEqual(resultado);
  });

  it.each([
    { mes: '0' },
    { mes: '13' },
    { mes: '1.0' },
    { mes: true },
    { mes: ['2'] },
    { mes: '1e1' },
    { ejercicio: '1999' },
    { ejercicio: '2101' },
    { ejercicio: 2025.5 },
    { agrupacion: 'anualizado' },
    { cuenta: '62%' },
    { grupo: '6291' },
    { centro: 'x' },
    {
      centro: '00000000-0000-4000-8000-000000000001',
      obra: '00000000-0000-4000-8000-000000000002',
    },
    { companyId: '00000000-0000-4000-8000-000000000001' },
    { extrapolar: 'true' },
  ])('rechaza %o', (extra) => {
    expect(
      comparativaYoYQuerySchema.safeParse({ ejercicio: 2026, mes: 3, ...extra })
        .success,
    ).toBe(false);
  });
});
