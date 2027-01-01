import { describe, expect, it } from 'vitest';
import {
  actividadEfe,
  balancePorMasas,
  centsToNumeric,
  DEFINICION_EFE,
  DEFINICION_PYG,
  ecpnEntreFechas,
  efeIndirecto,
  efeMetodoDirecto,
  estadoCambiosPatrimonioNeto,
  estadoFlujosEfectivo,
  evaluarDefinicionInforme,
  informePeriodoQuerySchema,
  mismaFechaAnioAnterior,
  partidaPyg,
  pygConSensibilidad,
  ratiosPgc,
  tipoCuentaPorCodigo,
  toCents,
  type MovimientoInforme,
  type SaldoInforme,
} from './index';

const s = (
  codigo: string,
  euros: number,
  extra: Partial<SaldoInforme> = {},
): SaldoInforme => ({
  codigo,
  nombre: `Cuenta ${codigo}`,
  tipo: tipoCuentaPorCodigo(codigo),
  netoDeudorCentimos: toCents(euros),
  ...extra,
});
const valores = (
  filas: { clave: string; valores: (bigint | null)[] }[],
  k: string,
) => filas.find((f) => f.clave === k)!.valores;

describe('definiciones: ninguna cuenta se pierde ni cambia de partida', () => {
  /** Partida oficial de cada fila de la definición. */
  const partidas: Record<string, string> = {
    materias: 'aprovisionamientos',
    trabajos: 'aprovisionamientos',
    variacionExistencias: 'aprovisionamientos',
    compras: 'aprovisionamientos',
    sueldos: 'gastosPersonal',
    seguridadSocial: 'gastosPersonal',
    otrosSociales: 'gastosPersonal',
  };
  const filaDe = (
    def: typeof DEFINICION_PYG,
    codigo: string,
  ): string | undefined =>
    evaluarDefinicionInforme(def, [
      {
        clave: 'x',
        cuentas: [{ codigo, nombre: '', netoDeudorCentimos: 1n, masa: null }],
      },
    ]).filas.find((f) => f.cuentas.length > 0)?.clave;

  it('la PyG reparte como partidaPyg', () => {
    for (let i = 600; i < 800; i++) {
      const fila = filaDe(DEFINICION_PYG, `${i}1`)!;
      expect([i, partidas[fila] ?? fila]).toEqual([i, partidaPyg(`${i}1`)]);
    }
  });

  it('el EFE reparte como actividadEfe', () => {
    const corriente = [
      'existencias',
      'clientes',
      'proveedores',
      'administraciones',
      'otrosCorriente',
    ];
    for (let i = 100; i < 1000; i++) {
      if (String(i).startsWith('57')) continue;
      const fila = filaDe(DEFINICION_EFE, String(i))!;
      expect([i, corriente.includes(fila) ? 'capitalCorriente' : fila]).toEqual(
        [i, actividadEfe(String(i))],
      );
    }
  });
});

describe('balance por masas', () => {
  const saldos = [
    s('5720', -30),
    s('5700', 100),
    s('2130', 500),
    s('2813', -50),
    s('4740', 20),
    s('4300', 200),
    s('4380', -40, { masaBalance: 'pnc' }),
    s('5510', -60),
    s('1000', -300),
    s('1290', -90),
    s('4000', -150),
    s('7000', -400),
    s('6000', 300),
  ];

  it('cuadra, coincide con la Fase 55 y avisa del banco en descubierto', () => {
    const b = balancePorMasas([
      { clave: 'actual', saldos },
      { clave: 'cierre', saldos: [] },
    ]);
    const m = ratiosPgc(saldos).masas;
    expect(b.descuadreCentimos).toEqual([0n, null]);
    expect(valores(b.filas, 'activoNoCorriente')[0]).toBe(
      m.activoNoCorrienteCentimos,
    );
    expect(valores(b.filas, 'activoCorriente')[0]).toBe(
      m.activoCorrienteCentimos,
    );
    expect(valores(b.filas, 'patrimonioNeto')[0]).toBe(
      m.patrimonioNetoCentimos,
    );
    expect(valores(b.filas, 'pasivoNoCorriente')[0]).toBe(4_000n);
    expect(valores(b.filas, 'pasivoCorriente')[0]).toBe(21_000n);
    expect(valores(b.filas, 'efectivo')).toEqual([7_000n, null]);
    expect(b.descubiertos[0]).toEqual([
      { codigo: '5720', nombre: 'Cuenta 5720', saldoCentimos: -3_000n },
    ]);
  });

  it('una cuenta sin masa se avisa y descuadra: no se esconde', () => {
    const b = balancePorMasas([
      { clave: 'a', saldos: [s('5720', 10), s('800', -10)] },
    ]);
    expect(b.sinClasificar).toEqual([['800']]);
    expect(b.descuadreCentimos).toEqual([1_000n]);
  });
});

describe('ECPN y EFE entre fechas', () => {
  const m = (
    codigo: string,
    euros: number,
    mes: number,
    origen: MovimientoInforme['origen'] = 'otro',
    previo = false,
  ): MovimientoInforme => ({ ...s(codigo, euros), mes, origen, previo });
  // Apertura, aplicación con dividendo, ampliación, venta, compra y amortización.
  const movs = [
    m('5720', 1000, 1, 'apertura'),
    m('2130', 500, 1, 'apertura'),
    m('1000', -1000, 1, 'apertura'),
    m('1290', -500, 1, 'apertura'),
    m('1290', 500, 2, 'aplicacion'),
    m('1120', -300, 2, 'aplicacion'),
    m('5260', -200, 2, 'aplicacion'),
    m('5720', 400, 2),
    m('1000', -400, 2),
    m('4300', 600, 3),
    m('7000', -600, 3),
    m('5720', 250, 3),
    m('4300', -250, 3),
    m('6810', 40, 3),
    m('2813', -40, 3),
    m('5260', 200, 3),
    m('5720', -200, 3),
  ];

  it('el ejercicio completo coincide con los estados de las cuentas anuales', () => {
    const e = ecpnEntreFechas(movs);
    const viejo = estadoCambiosPatrimonioNeto({
      movimientos: movs
        .filter((x) => x.tipo === 'patrimonio')
        .map((x) => ({
          cuenta: x.codigo,
          origen: x.origen === 'baja' ? 'otro' : x.origen,
          debe: centsToNumeric(x.netoDeudorCentimos),
          haber: '0',
        })),
      resultadoEjercicio: 560,
      dividendos: 200,
    });
    for (const [i, f] of viejo.filas.entries()) {
      expect(valores(e.filas, 'total')[i]).toBe(toCents(f.total));
      expect(valores(e.filas, 'capital')[i]).toBe(toCents(f.importes.capital));
      expect(valores(e.filas, 'resultadoEjercicio')[i]).toBe(
        toCents(f.importes.resultadoEjercicio),
      );
    }

    const f = efeIndirecto(movs, 1, 3);
    const efe = estadoFlujosEfectivo({
      movimientos: movs
        .filter((x) => x.origen !== 'apertura')
        .map((x) => ({
          cuenta: x.codigo,
          debe: centsToNumeric(x.netoDeudorCentimos),
          haber: '0',
        })),
      efectivoInicial: 1000,
    });
    expect(valores(f.filas, 'explotacion')[3]).toBe(
      toCents(efe.explotacion.total),
    );
    expect(valores(f.filas, 'inversion')[3]).toBe(toCents(efe.inversion));
    expect(valores(f.filas, 'financiacion')[3]).toBe(toCents(efe.financiacion));
    expect(f.efectivoFinalCentimos[3]).toBe(toCents(efe.efectivoFinal));
  });

  it('bajas de inmovilizado y colocaciones: solo es flujo lo cobrado o pagado', () => {
    const casos: [string, MovimientoInforme[], number][] = [
      // Achatarrar un equipo ya amortizado no mueve dinero.
      [
        'achatarrar',
        [m('2813', 1000, 1, 'baja'), m('2130', -1000, 1, 'baja')],
        0,
      ],
      [
        'venta con beneficio',
        [
          m('2813', 600, 1, 'baja'),
          m('5720', 700, 1, 'baja'),
          m('2130', -1200, 1, 'baja'),
          m('7710', -100, 1, 'baja'),
        ],
        700,
      ],
      [
        'venta con pérdida',
        [
          m('2813', 600, 1, 'baja'),
          m('5720', 200, 1, 'baja'),
          m('6710', 400, 1, 'baja'),
          m('2130', -1200, 1, 'baja'),
        ],
        200,
      ],
      ['colocación', [m('5480', 1000, 1), m('5720', -1000, 1)], -1000],
      ['reembolso', [m('5410', -300, 1), m('5720', 300, 1)], 300],
    ];
    for (const [caso, movs, cobrado] of casos) {
      const { filas, cuadra } = efeIndirecto(movs, 1, 1);
      const anual = estadoFlujosEfectivo({
        movimientos: movs.map((x) => ({
          cuenta: x.codigo,
          origen: x.origen,
          debe: centsToNumeric(x.netoDeudorCentimos),
          haber: '0',
        })),
        efectivoInicial: 0,
      });
      const directo = efeMetodoDirecto(
        [
          {
            baja: movs[0].origen === 'baja',
            lineas: movs.map((x) => ({
              cuenta: x.codigo,
              debe: centsToNumeric(x.netoDeudorCentimos),
              haber: '0',
            })),
          },
        ],
        cobrado,
      );
      expect([caso, directo.cuadra, directo.inversion]).toEqual([
        caso,
        true,
        {
          cobros: Math.max(cobrado, 0),
          pagos: Math.min(cobrado, 0),
          total: cobrado,
        },
      ]);
      expect([caso, cuadra, anual.cuadra]).toEqual([caso, true, true]);
      expect([
        caso,
        valores(filas, 'explotacion')[1],
        valores(filas, 'inversion')[1],
        valores(filas, 'financiacion')[1],
      ]).toEqual([caso, 0n, toCents(cobrado), 0n]);
      expect([
        caso,
        anual.explotacion.total,
        anual.inversion,
        anual.financiacion,
      ]).toEqual([caso, 0, cobrado, 0]);
    }
  });

  it('a mitad de ejercicio lo anterior pasa al saldo inicial', () => {
    const medio = movs.map((x) => ({ ...x, previo: x.mes < 3 }));
    const e = ecpnEntreFechas(medio);
    // 1.000 + 500 de apertura − 200 de dividendo + 400 de ampliación.
    expect(e.inicialCentimos).toBe(170_000n);
    expect(e.finalCentimos).toBe(226_000n);
    expect(valores(e.filas, 'total')).toEqual([
      170_000n,
      56_000n,
      0n,
      0n,
      0n,
      226_000n,
    ]);
    const f = efeIndirecto(medio, 3, 3);
    expect(f).toMatchObject({
      meses: [3],
      cuadra: true,
      efectivoInicialCentimos: [140_000n, 140_000n],
      efectivoFinalCentimos: [145_000n, 145_000n],
    });
  });

  it('cada mes enlaza su efectivo final con el inicial del siguiente', () => {
    const f = efeIndirecto(movs, 1, 3);
    expect(f.cuadra).toBe(true);
    expect(f.efectivoInicialCentimos).toEqual([
      100_000n,
      100_000n,
      140_000n,
      100_000n,
    ]);
    expect(f.efectivoFinalCentimos).toEqual([
      100_000n,
      140_000n,
      145_000n,
      145_000n,
    ]);
  });
});

describe('PyG con doce meses, anualización y sensibilidades', () => {
  const p = {
    fecha: '2026-07-31',
    acumulado: [s('7000', -700.01), s('6000', 500), s('6400', 100)],
    anterior: [],
    doceMeses: [],
    completo: true,
  };
  it('anualiza meses completos cuenta a cuenta y no inventa columnas', () => {
    const r = pygConSensibilidad(p);
    expect(valores(r.filas, 'cifraNegocios')).toEqual([
      70_001n,
      null,
      null,
      120_002n,
    ]);
    const v = (k: string) => valores(r.filas, k)[3]!;
    expect(v('resultado')).toBe(
      v('cifraNegocios') + v('aprovisionamientos') + v('gastosPersonal'),
    );
    expect(r.sensibilidad).toEqual([
      {
        puntoAprovisionamientosCentimos: 700n,
        ventasUnoPorCientoCentimos: 200n,
      },
      null,
      null,
      {
        puntoAprovisionamientosCentimos: 1_200n,
        ventasUnoPorCientoCentimos: 343n,
      },
    ]);
  });
  it('a mitad de mes no hay anualización', () => {
    const r = pygConSensibilidad({ ...p, fecha: '2026-07-15' });
    expect(valores(r.filas, 'cifraNegocios')[3]).toBeNull();
  });
  it('con meses sin apuntes no se estima el año', () => {
    const r = pygConSensibilidad({ ...p, completo: false });
    expect(valores(r.filas, 'cifraNegocios')).toEqual([
      70_001n,
      null,
      null,
      null,
    ]);
  });
  it('sin ventas no hay sensibilidad', () => {
    const r = pygConSensibilidad({ ...p, acumulado: [s('6000', 100)] });
    expect(r.sensibilidad[0]).toBeNull();
  });
});

describe('fechas y contrato', () => {
  it('compara fin de mes con fin de mes, también en febrero', () => {
    expect(mismaFechaAnioAnterior('2025-02-28')).toBe('2024-02-29');
    expect(mismaFechaAnioAnterior('2024-02-29')).toBe('2023-02-28');
    expect(mismaFechaAnioAnterior('2026-07-15')).toBe('2025-07-15');
  });
  it('el periodo no cruza de ejercicio y empieza en enero si no se indica', () => {
    expect(informePeriodoQuerySchema.parse({ hasta: '2026-07-31' })).toEqual({
      desde: '2026-01-01',
      hasta: '2026-07-31',
    });
    for (const mal of [
      { desde: '2025-12-01', hasta: '2026-01-31' },
      { desde: '2026-02-01', hasta: '2026-01-31' },
      { hasta: '2026-02-30' },
      { hasta: '2026-01-31', obra: 'x' },
    ])
      expect(informePeriodoQuerySchema.safeParse(mal).success).toBe(false);
  });
});
