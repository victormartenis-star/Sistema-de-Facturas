import { describe, expect, it } from 'vitest';
import {
  FORMULA_REVISION_TRANSITIONS,
  REVISION_PRECIOS_TRANSITIONS,
  anualidadMedia,
  aplicaRevision,
  calcularRevisionSchema,
  categoriaPorAnualidad,
  clasificacionSchema,
  coeficienteRevision,
  estadoClasificacion,
  formulaCuadrada,
  formulaRevisionSchema,
  garantiaDefinitiva,
  importarIndicesSchema,
  importeRevision,
  indiceAMicro,
  interesesDemoraAdministracion,
  microATexto,
  requisitoClasificacion,
  revisionTrasladada,
  vencimientoAdministracion,
  type CondicionesRevision,
} from './fase67';
import { transicion } from './maquina-estados';

const condiciones: CondicionesRevision = {
  inicio: '2024-01-10',
  mesesMinimos: 24,
  minimoEjecutadoPb: 2_000,
  importeContratoCentimos: 100_000_000n, // 1.000.000,00 €
  periodosExcluidos: [],
};

describe('Fase 67 · índices', () => {
  it('lee el índice en millonésimas sin flotantes', () => {
    expect(indiceAMicro('1.4823')).toBe(1_482_300n);
    expect(indiceAMicro('104')).toBe(104_000_000n);
    expect(indiceAMicro('0.000001')).toBe(1n);
    expect(microATexto(1_482_300n)).toBe('1.482300');
    expect(() => indiceAMicro('1,48')).toThrow(RangeError);
    expect(() => indiceAMicro('1.1234567')).toThrow(RangeError);
  });
});

describe('Fase 67 · coeficiente Kt', () => {
  it('test de oro: Kt = 0,15·1,10 + 0,20·1,15 + 0,10·0,90 + 0,55 = 1,035', () => {
    const kt = coeficienteRevision(
      [
        {
          coeficientePb: 1_500,
          baseMicro: 1_200_000n,
          actualMicro: 1_320_000n,
        },
        {
          coeficientePb: 2_000,
          baseMicro: 2_000_000n,
          actualMicro: 2_300_000n,
        },
        {
          coeficientePb: 1_000,
          baseMicro: 1_500_000n,
          actualMicro: 1_350_000n,
        },
      ],
      5_500,
      3,
    );
    expect(kt).toBe(1_035_000n);
  });

  it('redondea half-up al número de decimales pactado', () => {
    const uno = (actual: bigint, dec: number) =>
      coeficienteRevision(
        [{ coeficientePb: 10_000, baseMicro: 1_000_000n, actualMicro: actual }],
        0,
        dec,
      );
    expect(uno(1_034_500n, 3)).toBe(1_035_000n);
    expect(uno(1_034_499n, 3)).toBe(1_034_000n);
    expect(uno(1_034_499n, 6)).toBe(1_034_499n);
    // 1/3 de subida con 4 decimales: 1,3333.
    expect(
      coeficienteRevision(
        [
          {
            coeficientePb: 10_000,
            baseMicro: 3_000_000n,
            actualMicro: 4_000_000n,
          },
        ],
        0,
        4,
      ),
    ).toBe(1_333_300n);
  });

  it('rechaza decimales fuera de rango e índices no positivos', () => {
    expect(() => coeficienteRevision([], 10_000, 1)).toThrow(RangeError);
    expect(() =>
      coeficienteRevision(
        [{ coeficientePb: 10_000, baseMicro: 0n, actualMicro: 1n }],
        0,
        3,
      ),
    ).toThrow(RangeError);
  });

  it('la fórmula cuadra solo si suma exactamente 10.000 pb', () => {
    expect(
      formulaCuadrada([{ indice: 'C', coeficientePb: 4_500 }], 5_500),
    ).toBe(true);
    expect(
      formulaCuadrada([{ indice: 'C', coeficientePb: 4_500 }], 5_499),
    ).toBe(false);
  });
});

describe('Fase 67 · importe y aplicación de la revisión', () => {
  it('test de oro: 150.000 € revisables × (1,035 − 1) = 5.250,00 €', () => {
    const a = aplicaRevision(condiciones, {
      periodo: '2026-03',
      anteriorCentimos: 15_000_000n,
      origenCentimos: 35_000_000n,
    });
    expect(a).toEqual({
      aplica: true,
      motivo: null,
      revisableCentimos: 15_000_000n,
      excluidoCentimos: 5_000_000n,
    });
    expect(importeRevision(a.revisableCentimos, 1_035_000n)).toBe(525_000n);
  });

  it('revisión negativa y franquicia', () => {
    expect(importeRevision(10_000_000n, 980_000n)).toBe(-200_000n);
    expect(importeRevision(10_000_000n, 1_020_000n, 200)).toBe(0n);
    expect(importeRevision(10_000_000n, 1_021_000n, 200)).toBe(210_000n);
  });

  it('no revisa antes del plazo, del umbral, en periodo excluido ni sin producción', () => {
    const t = { anteriorCentimos: 30_000_000n, origenCentimos: 40_000_000n };
    expect(
      aplicaRevision(condiciones, { ...t, periodo: '2025-12' }).motivo,
    ).toBe('plazo_minimo');
    // Formalizado el día 10: enero de 2026 no cae entero después del plazo.
    expect(
      aplicaRevision(condiciones, { ...t, periodo: '2026-01' }).motivo,
    ).toBe('plazo_minimo');
    expect(
      aplicaRevision(condiciones, { ...t, periodo: '2026-02' }).aplica,
    ).toBe(true);
    expect(
      aplicaRevision(condiciones, {
        periodo: '2026-02',
        anteriorCentimos: 0n,
        origenCentimos: 20_000_000n,
      }),
    ).toMatchObject({
      motivo: 'ejecutado_minimo',
      excluidoCentimos: 20_000_000n,
    });
    expect(
      aplicaRevision(
        {
          ...condiciones,
          periodosExcluidos: [
            { desde: '2026-02', hasta: '2026-04', motivo: 'Retraso imputable' },
          ],
        },
        { ...t, periodo: '2026-03' },
      ).motivo,
    ).toBe('periodo_excluido');
    expect(
      aplicaRevision(condiciones, {
        periodo: '2026-03',
        anteriorCentimos: 40_000_000n,
        origenCentimos: 40_000_000n,
      }),
    ).toMatchObject({ motivo: 'sin_produccion', excluidoCentimos: 0n });
  });

  it('pasado el umbral se revisa todo el periodo', () => {
    expect(
      aplicaRevision(condiciones, {
        periodo: '2026-05',
        anteriorCentimos: 30_000_000n,
        origenCentimos: 40_000_000n,
      }),
    ).toMatchObject({ revisableCentimos: 10_000_000n, excluidoCentimos: 0n });
  });

  it('traslada a la subcontrata la parte pactada', () => {
    expect(revisionTrasladada(525_000n, 10_000)).toBe(525_000n);
    expect(revisionTrasladada(525_001n, 5_000)).toBe(262_501n);
  });
});

describe('Fase 67 · clasificación de contratista', () => {
  it('anualidad media y categoría (RD 773/2015)', () => {
    expect(anualidadMedia(120_000_000n, 18)).toBe(80_000_000n);
    expect(anualidadMedia(120_000_000n, 6)).toBe(120_000_000n);
    expect(categoriaPorAnualidad(80_000_000n)).toBe(3);
    expect(categoriaPorAnualidad(15_000_000n)).toBe(1);
    expect(categoriaPorAnualidad(15_000_001n)).toBe(2);
    expect(categoriaPorAnualidad(500_000_000n)).toBe(5);
    expect(categoriaPorAnualidad(500_000_001n)).toBe(6);
    expect(() => anualidadMedia(1n, 0)).toThrow(RangeError);
  });

  it('estado por caducidad', () => {
    expect(estadoClasificacion('2027-06-30', '2026-12-18')).toBe('vigente');
    expect(estadoClasificacion('2027-01-31', '2026-12-18')).toBe('por_caducar');
    expect(estadoClasificacion('2026-12-17', '2026-12-18')).toBe('caducada');
  });

  it('avisa antes de licitar sin la clasificación necesaria', () => {
    const propias = [
      { grupo: 'C', subgrupo: 2, categoria: 3, caducidad: '2027-06-30' },
      { grupo: 'G', subgrupo: 4, categoria: 5, caducidad: '2026-01-01' },
    ];
    const hoy = '2026-12-18';
    const pedido = {
      grupo: 'C',
      subgrupo: 2,
      valorEstimadoCentimos: 120_000_000n,
      plazoMeses: 18,
    };
    expect(requisitoClasificacion(propias, pedido, hoy)).toMatchObject({
      exigible: true,
      categoriaExigida: 3,
      categoriaPropia: 3,
      cumple: true,
    });
    expect(
      requisitoClasificacion(propias, { ...pedido, plazoMeses: 6 }, hoy).cumple,
    ).toBe(false);
    expect(
      requisitoClasificacion(
        propias,
        { ...pedido, grupo: 'G', subgrupo: 4 },
        hoy,
      ),
    ).toMatchObject({ estado: 'caducada', cumple: false });
    expect(
      requisitoClasificacion(
        [],
        { ...pedido, valorEstimadoCentimos: 40_000_000n },
        hoy,
      ),
    ).toMatchObject({ exigible: false, cumple: true, categoriaPropia: null });
  });
});

describe('Fase 67 · garantías e intereses de demora', () => {
  it('garantía definitiva del 5 %', () => {
    expect(garantiaDefinitiva(82_644_629n)).toBe(4_132_231n);
    expect(garantiaDefinitiva(100_000_000n, 1_000)).toBe(10_000_000n);
  });

  it('vencimiento a 30 + 30 días de la certificación', () => {
    expect(vencimientoAdministracion('2026-01-31')).toBe('2026-04-01');
  });

  it('test de oro: 100.000 € al 12,15 % durante 90 días = 2.995,89 €', () => {
    expect(
      interesesDemoraAdministracion(
        10_000_000n,
        '2026-03-01',
        '2026-05-30',
        1_215,
      ),
    ).toEqual({ dias: 90, interesCentimos: 299_589n });
    expect(
      interesesDemoraAdministracion(
        10_000_000n,
        '2026-03-01',
        '2026-03-01',
        1_215,
      ),
    ).toEqual({ dias: 0, interesCentimos: 0n });
  });
});

describe('Fase 67 · contratos Zod y estados', () => {
  const formula = {
    tipo: 'oficial',
    referencia: 'Fórmula sintética 01',
    terminos: [
      { indice: 'C', coeficientePb: 1_500 },
      { indice: 'S', coeficientePb: 2_000 },
      { indice: 'E', coeficientePb: 1_000 },
    ],
    fijoPb: 5_500,
    periodoBase: '2023-12',
    fechaFormalizacion: '2024-01-10',
  };

  it('fórmula con valores por defecto y cuadre obligatorio', () => {
    const f = formulaRevisionSchema.parse(formula);
    expect(f).toMatchObject({
      mesesMinimos: 24,
      minimoEjecutadoPb: 2_000,
      decimalesKt: 3,
      franquiciaPb: 0,
      periodosExcluidos: [],
    });
    expect(
      formulaRevisionSchema.safeParse({ ...formula, fijoPb: 5_000 }).success,
    ).toBe(false);
    expect(
      formulaRevisionSchema.safeParse({
        ...formula,
        terminos: [
          { indice: 'C', coeficientePb: 2_000 },
          { indice: 'C', coeficientePb: 2_500 },
        ],
      }).success,
    ).toBe(false);
    expect(
      formulaRevisionSchema.safeParse({ ...formula, extra: 1 }).success,
    ).toBe(false);
  });

  it('importación de índices sin repetidos ni comas decimales', () => {
    const base = {
      fuente: 'Serie sintética',
      indices: [{ codigo: 'C', periodo: '2026-03', valor: '1.32' }],
    };
    expect(importarIndicesSchema.parse(base).indices[0].definitivo).toBe(false);
    expect(
      importarIndicesSchema.safeParse({
        ...base,
        indices: [base.indices[0], base.indices[0]],
      }).success,
    ).toBe(false);
    expect(
      importarIndicesSchema.safeParse({
        ...base,
        indices: [{ codigo: 'C', periodo: '2026-03', valor: '1,32' }],
      }).success,
    ).toBe(false);
    expect(
      importarIndicesSchema.safeParse({
        ...base,
        indices: [{ codigo: 'C', periodo: '2026-03', valor: '0' }],
      }).success,
    ).toBe(false);
  });

  it('calcular pide exactamente una certificación', () => {
    const id = '00000000-0000-4000-8000-000000000001';
    expect(
      calcularRevisionSchema.safeParse({ certificationId: id }).success,
    ).toBe(true);
    expect(calcularRevisionSchema.safeParse({}).success).toBe(false);
    expect(
      calcularRevisionSchema.safeParse({
        certificationId: id,
        certSubcontrataId: id,
      }).success,
    ).toBe(false);
  });

  it('clasificación: subgrupo del grupo y fechas en orden', () => {
    const c = {
      grupo: 'C',
      subgrupo: 2,
      categoria: 3,
      fechaResolucion: '2025-06-01',
      caducidad: '2027-06-30',
    };
    expect(clasificacionSchema.safeParse(c).success).toBe(true);
    expect(
      clasificacionSchema.safeParse({ ...c, grupo: 'H', subgrupo: 2 }).success,
    ).toBe(false);
    expect(
      clasificacionSchema.safeParse({ ...c, caducidad: '2025-01-01' }).success,
    ).toBe(false);
  });

  it('máquinas de estado', () => {
    expect(FORMULA_REVISION_TRANSITIONS.vigente).toEqual(['anulada']);
    expect(REVISION_PRECIOS_TRANSITIONS.facturada).toEqual([]);
    expect(() =>
      transicion('price_revision', 'facturada', 'anulada'),
    ).toThrow();
    expect(() =>
      transicion('price_revision_formula', 'borrador', 'vigente'),
    ).not.toThrow();
  });
});
