import { describe, expect, it } from 'vitest';
import {
  OFERTA_TRANSITIONS,
  OPORTUNIDAD_TRANSITIONS,
  adjudicarOfertaSchema,
  costeEstudio,
  costeLinea,
  importePonderado,
  licitacionSchema,
  margenOfertadoVsReal,
  ofertaSchema,
  oportunidadSchema,
  perderSchema,
  precioPorMargen,
  previsionVentas,
  requiereAprobacionMargen,
  tasaExito,
} from './fase68';
import { margenPb } from './fase65';

// Cifras sintéticas.
const hormigon = {
  codigo: '01.01',
  concepto: 'Hormigón sintético',
  unidad: 'm3',
  cantidadMilesimas: 1_000_000n, // 1.000,000 m3
  costeUnitarioCentimos: 8_500n, // 85,00 €
};
const solado = {
  codigo: '01.02',
  concepto: 'Solado sintético',
  unidad: 'm2',
  cantidadMilesimas: 2_500_500n, // 2.500,500 m2
  costeUnitarioCentimos: 1_234n, // 12,34 €
};

describe('estudio de costes', () => {
  it('coste de línea con medición en milésimas y redondeo al céntimo', () => {
    expect(costeLinea(hormigon)).toBe(8_500_000n);
    // 2.500,5 × 12,34 = 30.856,17 €
    expect(costeLinea(solado)).toBe(3_085_617n);
    // 0,333 × 0,10 € = 3,33 céntimos → 3
    expect(
      costeLinea({
        ...solado,
        cantidadMilesimas: 333n,
        costeUnitarioCentimos: 10n,
      }),
    ).toBe(3n);
    expect(
      costeLinea({
        ...solado,
        cantidadMilesimas: 350n,
        costeUnitarioCentimos: 10n,
      }),
    ).toBe(4n); // 3,5 céntimos → 4 (half-up)
    expect(costeLinea({ ...solado, costeUnitarioCentimos: null })).toBeNull();
  });

  it('coste total y líneas sin valorar', () => {
    expect(
      costeEstudio([
        hormigon,
        solado,
        { ...solado, codigo: '01.03', costeUnitarioCentimos: null },
      ]),
    ).toEqual({ costeCentimos: 11_585_617n, sinCoste: 1 });
    expect(costeEstudio([])).toEqual({ costeCentimos: 0n, sinCoste: 0 });
  });

  it('precio por margen sobre la venta y margen resultante', () => {
    // 115.856,17 / 0,88 = 131.654,7386… → 131.654,74 €
    const venta = precioPorMargen(11_585_617n, 1_200);
    expect(venta).toBe(13_165_474n);
    expect(margenPb(venta - 11_585_617n, venta)).toBe(1_200);
    expect(precioPorMargen(100_000n, 0)).toBe(100_000n);
    expect(margenPb(-10_000n, 100_000n)).toBe(-1_000);
    expect(margenPb(-1n, 0n)).toBeNull();
    expect(() => precioPorMargen(1n, 10_000)).toThrow(RangeError);
    expect(() => precioPorMargen(1n, 12.5)).toThrow(RangeError);
  });

  it('aprobación por margen bajo el mínimo', () => {
    expect(requiereAprobacionMargen(999, 1_000)).toBe(true);
    expect(requiereAprobacionMargen(1_000, 1_000)).toBe(false);
    expect(requiereAprobacionMargen(null, 1_000)).toBe(true);
    expect(requiereAprobacionMargen(-500, -1_000)).toBe(false);
  });
});

describe('embudo e indicadores', () => {
  it('importe ponderado por probabilidad', () => {
    expect(importePonderado(100_000_000n, 3_500)).toBe(35_000_000n);
    expect(importePonderado(1n, 5_000)).toBe(1n); // 0,5 céntimos → 1
    expect(() => importePonderado(1n, 10_001)).toThrow(RangeError);
  });

  it('tasa de éxito en número y en importe', () => {
    expect(
      tasaExito([
        { importeCentimos: 100n, adjudicada: true },
        { importeCentimos: 300n, adjudicada: false },
        { importeCentimos: 600n, adjudicada: true },
      ]),
    ).toEqual({
      decididas: 3,
      adjudicadas: 2,
      importeDecidido: 1_000n,
      importeAdjudicado: 700n,
      tasaNumeroPb: 6_667,
      tasaImportePb: 7_000,
    });
    expect(tasaExito([])).toMatchObject({
      tasaNumeroPb: null,
      tasaImportePb: null,
    });
  });

  it('margen ofertado frente al real', () => {
    expect(
      margenOfertadoVsReal(
        { ventaCentimos: 1_000_000n, costeCentimos: 880_000n },
        { contratoCentimos: 1_000_000n, margenFinObraCentimos: 95_000n },
      ),
    ).toEqual({ ofertadoPb: 1_200, realPb: 950, desviacionPb: -250 });
    expect(
      margenOfertadoVsReal(
        { ventaCentimos: 1_000_000n, costeCentimos: 880_000n },
        { contratoCentimos: null, margenFinObraCentimos: null },
      ),
    ).toEqual({ ofertadoPb: 1_200, realPb: null, desviacionPb: null });
  });

  it('previsión de ventas por mes de decisión', () => {
    const p = previsionVentas(
      [
        {
          importeCentimos: 100_000_000n,
          probabilidadPb: 5_000,
          fechaDecision: '2027-01-15',
        },
        {
          importeCentimos: 20_000_000n,
          probabilidadPb: 2_500,
          fechaDecision: '2027-01-31',
        },
        {
          importeCentimos: 10_000_000n,
          probabilidadPb: 9_000,
          fechaDecision: '2026-11-30',
        },
        {
          importeCentimos: 30_000_000n,
          probabilidadPb: 1_000,
          fechaDecision: '2027-05-01',
        },
        {
          importeCentimos: 40_000_000n,
          probabilidadPb: 2_000,
          fechaDecision: null,
        },
      ],
      '2026-12',
      3,
    );
    expect(p.meses.map((m) => m.periodo)).toEqual([
      '2026-12',
      '2027-01',
      '2027-02',
    ]);
    expect(p.meses[1]).toEqual({
      periodo: '2027-01',
      importeCentimos: 120_000_000n,
      ponderadoCentimos: 55_000_000n,
      oportunidades: 2,
    });
    expect(p.meses[0]!.oportunidades).toBe(0);
    expect(p.vencidas.ponderadoCentimos).toBe(9_000_000n);
    expect(p.posteriores.ponderadoCentimos).toBe(3_000_000n);
    expect(p.sinFecha.ponderadoCentimos).toBe(8_000_000n);
    expect(p.totalPonderadoCentimos).toBe(75_000_000n);
    expect(() => previsionVentas([], '2026-13', 3)).toThrow(RangeError);
    expect(() => previsionVentas([], '2026-12', 0)).toThrow(RangeError);
  });

  it('transiciones del embudo y de la oferta', () => {
    expect(OPORTUNIDAD_TRANSITIONS.presentada).toContain('estudio');
    expect(OPORTUNIDAD_TRANSITIONS.adjudicada).toEqual([]);
    expect(OFERTA_TRANSITIONS.borrador).toEqual(['presentada', 'sustituida']);
    expect(OFERTA_TRANSITIONS.perdida).toEqual([]);
  });
});

describe('contratos Zod', () => {
  const oportunidad = {
    codigo: 'OP-2026-01',
    titulo: 'Rehabilitación sintética',
    tipologia: 'rehabilitacion',
    contratacion: 'privada',
    probabilidadPb: 4_000,
  };

  it('oportunidad: licitación solo en contratación pública', () => {
    expect(oportunidadSchema.safeParse(oportunidad).success).toBe(true);
    expect(
      oportunidadSchema.safeParse({
        ...oportunidad,
        licitacionId: '11111111-1111-4111-8111-111111111111',
      }).success,
    ).toBe(false);
    expect(
      oportunidadSchema.safeParse({ ...oportunidad, probabilidadPb: 10_001 })
        .success,
    ).toBe(false);
    expect(
      oportunidadSchema.safeParse({ ...oportunidad, codigo: 'x' }).success,
    ).toBe(false);
    expect(
      oportunidadSchema.safeParse({ ...oportunidad, extra: 1 }).success,
    ).toBe(false);
  });

  it('oferta: venta o margen, códigos únicos y medición en texto', () => {
    const linea = {
      codigo: '01',
      concepto: 'Línea sintética',
      unidad: 'm2',
      cantidadMilesimas: '1500',
      costeUnitarioCentimos: '1000',
    };
    const ok = ofertaSchema.parse({ lineas: [linea], margenObjetivoPb: 1_000 });
    expect(ok.lineas[0]!.origen).toBe('manual');
    expect(ofertaSchema.safeParse({ lineas: [linea] }).success).toBe(false);
    expect(
      ofertaSchema.safeParse({ lineas: [linea, linea], ventaCentimos: '100' })
        .success,
    ).toBe(false);
    // Coste unitario que no cabe en numeric(14,4) del presupuesto.
    expect(
      ofertaSchema.safeParse({
        lineas: [{ ...linea, costeUnitarioCentimos: '1000000000000' }],
        ventaCentimos: '100',
      }).success,
    ).toBe(false);
    expect(
      ofertaSchema.safeParse({
        lineas: [{ ...linea, cantidadMilesimas: '1.5' }],
        ventaCentimos: '100',
      }).success,
    ).toBe(false);
  });

  it('perder, adjudicar y licitación', () => {
    expect(
      perderSchema.safeParse({
        motivo: 'Precio sintético más bajo',
        importeGanadorCentimos: '100',
      }).success,
    ).toBe(false);
    expect(
      adjudicarOfertaSchema.safeParse({
        codigoObra: 'OB-1',
        fechaAdjudicacion: '2026-12-01',
        fechaInicio: '2027-02-01',
        fechaFin: '2027-01-01',
      }).success,
    ).toBe(false);
    const lic = {
      expediente: 'EXP-1',
      organismo: 'Organismo sintético',
      titulo: 'Licitación sintética',
      tipologia: 'obra_civil',
      valorEstimadoCentimos: '60000000',
      plazoMeses: 12,
      fechaLimite: '2027-01-15',
      grupo: 'C',
    };
    expect(licitacionSchema.safeParse(lic).success).toBe(false);
    // Importe cero: la licitación no se registra.
    expect(
      licitacionSchema.safeParse({
        ...lic,
        subgrupo: 2,
        valorEstimadoCentimos: '0',
      }).success,
    ).toBe(false);
    expect(licitacionSchema.safeParse({ ...lic, subgrupo: 2 }).success).toBe(
      true,
    );
    expect(
      licitacionSchema.safeParse({
        ...lic,
        subgrupo: 2,
        fechaApertura: '2027-01-10',
      }).success,
    ).toBe(false);
  });
});
