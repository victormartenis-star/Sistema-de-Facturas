import { describe, expect, it } from 'vitest';
import {
  agregarOperacionesVinculadas,
  asientoInteresesVinculados,
  avisosVinculadas,
  clasificarApunteVinculado,
  operacionesAsientoVinculado,
  decidirContratoSocioSchema,
  decidirInteresesSchema,
  interesesMercadoCuentaCorriente,
  marcarCuentaVinculadaSchema,
  proponerInteresesSchema,
  sentidoApunteVinculado,
  superaUmbralInformacion,
  type OperacionVinculada,
} from './fase60';

const op = (
  parteId: string,
  tipo: OperacionVinculada['tipo'],
  sentido: OperacionVinculada['sentido'],
  importeCentimos: bigint,
): OperacionVinculada => ({ parteId, tipo, sentido, importeCentimos });

describe('Fase 60 · operaciones vinculadas', () => {
  it('suma por persona y tipo sin compensar ingresos con pagos', () => {
    const r = agregarOperacionesVinculadas([
      op('b', 'prestamo', 'pago', 500n),
      op('a', 'servicios', 'ingreso', 1_000n),
      op('a', 'servicios', 'pago', 400n),
      op('a', 'servicios', 'ingreso', -100n),
      op('a', 'dividendos', 'pago', 50n),
      op('a', 'excluida', 'pago', 9_999n),
    ]);
    expect(r.map((p) => [p.parteId, p.totalCentimos])).toEqual([
      ['a', 1_350n],
      ['b', 500n],
    ]);
    expect(r[0].tipos).toEqual([
      {
        tipo: 'servicios',
        ingresosCentimos: 900n,
        pagosCentimos: 400n,
        totalCentimos: 1_300n,
        operaciones: 3,
      },
      {
        tipo: 'dividendos',
        ingresosCentimos: 0n,
        pagosCentimos: 50n,
        totalCentimos: 50n,
        operaciones: 1,
      },
    ]);
    expect(agregarOperacionesVinculadas([])).toEqual([]);
  });

  it('solo supera un límite lo que lo rebasa, por persona o por tipo', () => {
    const resumen = agregarOperacionesVinculadas([
      op('a', 'servicios', 'ingreso', 600n),
      op('a', 'prestamo', 'pago', 400n),
      op('b', 'servicios', 'pago', 1_001n),
    ]);
    const limite = (ambito: 'persona' | 'persona_tipo', l: bigint) =>
      superaUmbralInformacion(resumen, [
        { finalidad: 'informacion', ambito, limiteCentimos: l },
      ]).map((s) => [s.parteId, s.tipo, s.importeCentimos]);
    expect(limite('persona', 1_000n)).toEqual([['b', null, 1_001n]]);
    expect(limite('persona', 999n)).toHaveLength(2);
    expect(limite('persona_tipo', 599n)).toEqual([
      ['a', 'servicios', 600n],
      ['b', 'servicios', 1_001n],
    ]);
    expect(superaUmbralInformacion(resumen, [])).toEqual([]);
  });

  it('clasifica el apunte por sus contrapartidas', () => {
    const c = (contrapartidas: string[], neto = -100n, resultado = 0n) =>
      clasificarApunteVinculado({
        contrapartidas,
        netoCentimos: neto,
        resultadoCentimos: resultado,
      });
    expect(c(['5720']).tipo).toBe('prestamo');
    expect(c(['5260']).tipo).toBe('dividendos');
    expect(c(['4000']).tipo).toBe('excluida');
    expect(c(['6230']).tipo).toBe('otras');
    // Bruto del interés: 100 de gasto, 81 a la cuenta y 19 de retención.
    expect(c(['6620', '4751'], -81n, 100n)).toEqual({
      tipo: 'intereses',
      importeCentimos: 100n,
    });
    expect(sentidoApunteVinculado('prestamo', -100n)).toBe('ingreso');
    expect(sentidoApunteVinculado('prestamo', 100n)).toBe('pago');
    expect(sentidoApunteVinculado('intereses', -100n)).toBe('pago');
    expect(sentidoApunteVinculado('dividendos', 100n)).toBe('ingreso');
  });

  it('no compensa los intereses y reparte el bruto entre las cuentas', () => {
    const ops = (
      cuentas: [string[], bigint][],
      gastoCentimos: bigint,
      ingresoCentimos = 0n,
    ) =>
      operacionesAsientoVinculado({
        cuentas: cuentas.map(([contrapartidas, netoCentimos]) => ({
          contrapartidas,
          netoCentimos,
        })),
        gastoCentimos,
        ingresoCentimos,
      }).map((c) => c.map((o) => [o.tipo, o.netoCentimos]));
    // 30 a favor y 100 en contra, con 19 de retención.
    expect(ops([[['6620', '7620', '4751'], -51n]], 100n, 30n)).toEqual([
      [
        ['intereses', -100n],
        ['intereses', 30n],
      ],
    ]);
    // Una 662 de 300 contra dos socios: 100 y 200, no 300 a cada uno.
    expect(
      ops(
        [
          [['6620', '5523'], -100n],
          [['6620', '5510'], -200n],
        ],
        300n,
      ),
    ).toEqual([[['intereses', -100n]], [['intereses', -200n]]]);
    // Con retención se reparte el bruto y no se pierde ningún céntimo.
    expect(
      ops(
        [
          [['6620', '4751', '5523'], -27n],
          [['6620', '4751', '5510'], -54n],
        ],
        100n,
      ),
    ).toEqual([[['intereses', -33n]], [['intereses', -67n]]]);
    // La cuenta del otro lado solo mueve dinero: el interés no es suyo.
    expect(
      ops(
        [
          [['6620', '5523'], 500n],
          [['6620', '5510'], -510n],
        ],
        10n,
      ),
    ).toEqual([[['prestamo', 500n]], [['intereses', -10n]]]);
    expect(ops([[['5720'], -7n]], 0n)).toEqual([[['prestamo', -7n]]]);
  });
});

describe('Fase 60 · intereses de la cuenta corriente', () => {
  const base = {
    desde: '2024-01-01',
    hasta: '2024-12-31',
    movimientos: [],
    tipoPb: 500n,
    baseDias: 365 as const,
  };

  it('cuenta todos los días del periodo, el último incluido', () => {
    // 2024 es bisiesto: 366 días sobre base 365.
    const r = interesesMercadoCuentaCorriente({
      ...base,
      saldoInicialCentimos: -100_000_00n,
    });
    expect(r.numerosAcreedores).toBe(100_000_00n * 366n);
    expect(r.enContraCentimos).toBe(5_013_70n);
    expect(r.aFavorCentimos).toBe(0n);
    const dia = interesesMercadoCuentaCorriente({
      ...base,
      hasta: '2024-01-01',
      saldoInicialCentimos: 36_500_00n,
    });
    expect(dia.aFavorCentimos).toBe(5_00n);
  });

  it('no compensa los días deudores con los acreedores', () => {
    const r = interesesMercadoCuentaCorriente({
      ...base,
      hasta: '2024-01-20',
      baseDias: 360,
      saldoInicialCentimos: 1_000n,
      movimientos: [
        { fecha: '2024-01-11', importeCentimos: -1_500n },
        { fecha: '2024-01-11', importeCentimos: -500n },
      ],
    });
    expect([r.numerosDeudores, r.numerosAcreedores]).toEqual([
      10_000n,
      10_000n,
    ]);
    expect(r.saldoFinalCentimos).toBe(-1_000n);
  });

  it('rechaza periodos invertidos y movimientos de fuera', () => {
    expect(() =>
      interesesMercadoCuentaCorriente({
        ...base,
        hasta: '2023-12-31',
        saldoInicialCentimos: 0n,
      }),
    ).toThrow(RangeError);
    expect(() =>
      interesesMercadoCuentaCorriente({
        ...base,
        saldoInicialCentimos: 0n,
        movimientos: [{ fecha: '2025-01-01', importeCentimos: 1n }],
      }),
    ).toThrow(RangeError);
  });

  it('el asiento cuadra, con retención solo sobre lo que se paga', () => {
    const r = asientoInteresesVinculados({
      cuenta: '5510',
      cuentaGasto: '6620',
      cuentaIngreso: '7620',
      aFavorCentimos: 30n,
      enContraCentimos: 100n,
      retencionPb: 1_900n,
    });
    expect(r.retencionCentimos).toBe(19n);
    expect(
      r.lineas.map((l) => [l.cuenta, l.debeCentimos, l.haberCentimos]),
    ).toEqual([
      ['6620', 100n, 0n],
      ['7620', 0n, 30n],
      ['4751', 0n, 19n],
      ['5510', 0n, 51n],
    ]);
    const suma = r.lineas.reduce(
      (s, l) => s + l.debeCentimos - l.haberCentimos,
      0n,
    );
    expect(suma).toBe(0n);
  });
});

describe('Fase 60 · avisos y entradas', () => {
  it('avisa de lo que falta y calla lo documentado', () => {
    const p = {
      hayLimites: true,
      superaciones: [
        {
          finalidad: 'documentacion' as const,
          ambito: 'persona_tipo' as const,
          limiteCentimos: 10n,
          parteId: 'a',
          tipo: 'servicios' as const,
          importeCentimos: 11n,
        },
      ],
      saldos: [
        { cuenta: '5510', parteId: 'a', saldoCentimos: -5n },
        { cuenta: '5520', parteId: null, saldoCentimos: 7n },
        { cuenta: '5523', parteId: 'b', saldoCentimos: 0n },
      ],
      expedientes: [],
      contratosPendientes: [{ id: 'c', parteId: 'a' }],
    };
    expect(avisosVinculadas(p).map((a) => a.codigo)).toEqual([
      'umbral_documentacion',
      'saldo_sin_documentar',
      'cuenta_sin_parte',
      'contrato_sin_inscribir',
    ]);
    expect(
      avisosVinculadas({
        ...p,
        expedientes: [
          { parteId: 'a', tipo: 'servicios' },
          { parteId: 'a', tipo: 'prestamo' },
        ],
        contratosPendientes: [],
      }).map((a) => a.codigo),
    ).toEqual(['cuenta_sin_parte']);
    expect(avisosVinculadas({ ...p, hayLimites: false })[0].codigo).toBe(
      'sin_limites',
    );
  });

  it('valida cuentas, periodos y motivos', () => {
    const id = '00000000-0000-4000-8000-000000000001';
    const cuenta = (c: string) =>
      marcarCuentaVinculadaSchema.safeParse({ parteId: id, cuenta: c }).success;
    expect([cuenta('5510'), cuenta('5523'), cuenta('1633')]).toEqual([
      true,
      true,
      true,
    ]);
    expect([cuenta('4300'), cuenta('5720'), cuenta('2403')]).toEqual([
      false,
      false,
      false,
    ]);
    const interes = {
      cuentaVinculadaId: id,
      desde: '2024-01-01',
      hasta: '2024-12-31',
      tipoPb: 350,
      fundamento: 'Referencia sintética',
      retencionPb: 1_900,
    };
    expect(proponerInteresesSchema.parse(interes).baseDias).toBe(365);
    for (const malo of [
      { hasta: '2025-01-01' },
      { hasta: '2023-12-31' },
      { tipoPb: 3.5 },
      { tipoPb: 0 },
      { cuentaGasto: '6000' },
    ])
      expect(
        proponerInteresesSchema.safeParse({ ...interes, ...malo }).success,
      ).toBe(false);
    expect(
      decidirInteresesSchema.safeParse({ estado: 'rechazado' }).success,
    ).toBe(false);
    expect(
      decidirContratoSocioSchema.safeParse({ estado: 'inscrito' }).success,
    ).toBe(false);
    expect(
      decidirContratoSocioSchema.safeParse({
        estado: 'inscrito',
        fecha: '2024-02-01',
      }).success,
    ).toBe(true);
  });
});
