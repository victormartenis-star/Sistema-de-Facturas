import { describe, expect, it } from 'vitest';
import {
  avanceMaximoPlausible,
  consumoRepuestosSchema,
  costeRepuestosOrden,
  planIngestaTelemetria,
  tarifaInternaSugerida,
} from './eam';
import { TIPO_MOVIMIENTO_STOCK_LABELS } from './almacen';
import { ORIGEN_ASIENTO_LABELS } from './contabilidad';

const A = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const B = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';

const sinEstado = {
  horas: { valor: null, fecha: null },
  km: { valor: null, fecha: null },
};

describe('Fase 16: plausibilidad de la telemetría', () => {
  it('24 h × (días + 1) en horas y su equivalente en km (120 km/h)', () => {
    expect(avanceMaximoPlausible('horas', '2026-11-01', '2026-11-01')).toBe(
      2400n,
    );
    expect(avanceMaximoPlausible('horas', '2026-11-01', '2026-11-03')).toBe(
      7200n,
    );
    expect(avanceMaximoPlausible('km', '2026-11-01', '2026-11-02')).toBe(
      576_000n,
    );
  });

  it('encadena las aceptadas por fecha y marca implausibles, regresivas, futuras y duplicadas', () => {
    const entrada = [
      {
        tipo: 'horas' as const,
        fecha: '2026-11-03',
        valor: 1100,
        referencia: 'r3',
      },
      {
        tipo: 'horas' as const,
        fecha: '2026-11-01',
        valor: 1010,
        referencia: 'r1',
      },
      // 1010 → 1058 en 2 días = 48 h ≤ 24 × (1 + 1): límite exacto, aceptada.
      {
        tipo: 'horas' as const,
        fecha: '2026-11-02',
        valor: 1058,
        referencia: 'r2',
      },
      {
        tipo: 'horas' as const,
        fecha: '2026-11-03',
        valor: 1050,
        referencia: 'r4',
      },
      {
        tipo: 'horas' as const,
        fecha: '2026-11-04',
        valor: 1050,
        referencia: 'r1',
      },
      { tipo: 'km' as const, fecha: '2026-11-02', valor: 5000 },
      { tipo: 'horas' as const, fecha: '2026-12-31', valor: 2000 },
    ];
    const copia = JSON.parse(JSON.stringify(entrada));
    const r = planIngestaTelemetria({
      hoy: '2026-11-30',
      estado: {
        horas: { valor: '1000.00', fecha: '2026-10-31' },
        km: { valor: null, fecha: null },
      },
      lecturas: entrada,
    });
    expect(entrada).toEqual(copia);
    expect(r.map((l) => [l.indice, l.resultado, l.codigo])).toEqual([
      // 1058 → 1100 en 2 días: 42 h ≤ 48, aceptada.
      [0, 'aceptada', null],
      [1, 'aceptada', null],
      [2, 'aceptada', null],
      // Dentro del día se procesa por valor: 1050 va antes que 1100 y es
      // menor que la última aceptada (1058): regresiva.
      [3, 'rechazada', 'EAM_COUNTER_BACKWARDS'],
      // Repite la referencia r1 del mismo lote.
      [4, 'duplicada', null],
      [5, 'aceptada', null],
      [6, 'rechazada', 'EAM_COUNTER_DATE_INVALID'],
    ]);
  });

  it('rechaza el avance imposible y la regresión, sin mover el contador', () => {
    const r = planIngestaTelemetria({
      hoy: '2026-11-30',
      estado: {
        horas: { valor: 100, fecha: '2026-11-10' },
        km: { valor: 1000, fecha: '2026-11-10' },
      },
      lecturas: [
        // 49 h en 2 días naturales (10 y 11): imposible.
        { tipo: 'horas', fecha: '2026-11-11', valor: 149 },
        // Por debajo de 100 (la rechazada no movió el contador): regresiva.
        { tipo: 'horas', fecha: '2026-11-12', valor: 99 },
        // 50 h en 4 días naturales (10 a 13): plausible.
        { tipo: 'horas', fecha: '2026-11-13', valor: 150 },
        // 5.761 km en un día > 24 × 120 = 2.880.
        { tipo: 'km', fecha: '2026-11-10', valor: 6761 },
        { tipo: 'km', fecha: '2026-11-09', valor: 1500 },
      ],
    });
    expect(r.map((l) => [l.resultado, l.codigo])).toEqual([
      ['rechazada', 'EAM_COUNTER_IMPLAUSIBLE'],
      ['rechazada', 'EAM_COUNTER_BACKWARDS'],
      ['aceptada', null],
      ['rechazada', 'EAM_COUNTER_IMPLAUSIBLE'],
      ['rechazada', 'EAM_COUNTER_DATE_INVALID'],
    ]);
    expect(r[0].motivo).toContain('49.00 h en 2 día(s) (máximo 48.00)');
    expect(r[2].incremento).toBe(50);
  });

  it('deduplica por referencia previa y por repetir la última lectura', () => {
    const r = planIngestaTelemetria({
      hoy: '2026-11-30',
      estado: {
        horas: { valor: 10, fecha: '2026-11-20' },
        km: { valor: null, fecha: null },
      },
      lecturas: [
        { tipo: 'horas', fecha: '2026-11-21', valor: 20, referencia: 'X' },
        { tipo: 'horas', fecha: '2026-11-20', valor: 10 },
        { tipo: 'km', fecha: '2026-11-21', valor: 7, referencia: 'X' },
      ],
      referenciasPrevias: new Set(['horas:X']),
    });
    expect(r.map((l) => l.resultado)).toEqual([
      'duplicada',
      'duplicada',
      'aceptada',
    ]);
    // Sin lectura previa, la primera se acepta tal cual.
    expect(
      planIngestaTelemetria({
        hoy: '2026-11-30',
        estado: sinEstado,
        lecturas: [{ tipo: 'km', fecha: '2026-11-01', valor: 123456 }],
      })[0],
    ).toMatchObject({ resultado: 'aceptada', incremento: 123456 });
  });
});

describe('Fase 16: repuestos de almacén en la orden', () => {
  it('suma lo consumido (sin signo) y los repuestos informados a mano', () => {
    const c = costeRepuestosOrden({
      almacen: [{ valor: '-120.50' }, { valor: 30.25 }],
      otros: 10,
    });
    expect(c).toEqual({ almacen: 15075n, otros: 1000n, total: 16075n });
    expect(() => costeRepuestosOrden({ almacen: [], otros: -1 })).toThrow(
      /negativo/,
    );
  });

  it('el consumo exige artículos distintos y cantidades positivas', () => {
    const base = { almacenId: A, fecha: '2026-11-20' };
    expect(
      consumoRepuestosSchema.safeParse({
        ...base,
        lineas: [{ articuloId: B, cantidad: 2 }],
      }).success,
    ).toBe(true);
    expect(
      consumoRepuestosSchema.safeParse({
        ...base,
        lineas: [
          { articuloId: B, cantidad: 1 },
          { articuloId: B, cantidad: 1 },
        ],
      }).success,
    ).toBe(false);
    expect(
      consumoRepuestosSchema.safeParse({
        ...base,
        lineas: [{ articuloId: B, cantidad: 0 }],
      }).success,
    ).toBe(false);
  });

  it('nuevo tipo de movimiento y origen de asiento con etiqueta', () => {
    expect(TIPO_MOVIMIENTO_STOCK_LABELS.salida_mantenimiento).toBeTruthy();
    expect(ORIGEN_ASIENTO_LABELS.consumo_mantenimiento).toBeTruthy();
  });
});

describe('Fase 16: tarifa interna sugerida desde el TCO', () => {
  it('TCO / horas con margen, frente a la vigente y a la media de los partes', () => {
    const t = tarifaInternaSugerida({
      amortizacion: '6000.00',
      mantenimiento: '1500.50',
      horasTrabajadas: '250.00',
      imputadoPartes: '8750.00',
      margenPct: 10,
      tarifaVigente: '30.00',
    });
    expect(t).toEqual({
      costeTotal: 7500.5,
      horasTrabajadas: 250,
      // 750050 c × 100 / 25000 = 3000,2 → 3000 c (half-up).
      costeHora: 30,
      margenPct: 10,
      tarifaSugerida: 33,
      tarifaVigente: 30,
      tarifaMediaPartes: 35,
      diferencia: 3,
      coberturaPct: 90.91,
      motivo: null,
    });
  });

  it('sin horas no hay tarifa y el margen se valida', () => {
    expect(
      tarifaInternaSugerida({
        amortizacion: 100,
        mantenimiento: 0,
        horasTrabajadas: 0,
        imputadoPartes: 0,
      }),
    ).toMatchObject({ tarifaSugerida: null, motivo: 'SIN_HORAS' });
    expect(() =>
      tarifaInternaSugerida({
        amortizacion: 1,
        mantenimiento: 1,
        horasTrabajadas: 1,
        imputadoPartes: 0,
        margenPct: 101,
      }),
    ).toThrow(/margen/);
  });
});
