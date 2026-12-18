import { describe, expect, it } from 'vitest';
import {
  carteraObra,
  cascadaMargenObra,
  curvasObra,
  indicadorRiesgoObra,
  margenPb,
  margenPorTipologia,
  mesesCartera,
  perfilEconomicoObraSchema,
  type EntradaRiesgoObra,
} from './fase65';
import { transicion } from './maquina-estados';

describe('cascada de margen', () => {
  const base = {
    ventaOferta: 1_000_000n,
    costeEstudio: 850_000n,
    contrato: 950_000n,
    presupuestoCoste: 820_000n,
    ejecutada: 400_000n,
    costeReal: 360_000n,
    costeEac: 880_000n,
  };

  it('cada escalón con su margen y el salto en puntos básicos', () => {
    const c = cascadaMargenObra(base);
    expect(c.map((e) => [e.escalon, e.margen, e.margenPb, e.saltoPb])).toEqual([
      ['estudio', 150_000n, 1500, null],
      ['contratado', 100_000n, 1053, -447],
      ['objetivo', 130_000n, 1368, 315],
      ['real', 40_000n, 1000, -368],
      ['fin_obra', 70_000n, 737, -263],
    ]);
  });

  it('sin estudio ni presupuesto, esos escalones quedan vacíos y no rompen los saltos', () => {
    const c = cascadaMargenObra({
      ...base,
      ventaOferta: null,
      costeEstudio: null,
      presupuestoCoste: 0n,
    });
    expect(c.map((e) => e.margen)).toEqual([
      null,
      null,
      null,
      40_000n,
      70_000n,
    ]);
    expect(c[4]!.saltoPb).toBe(737 - 1000);
  });

  it('el margen en pb redondea mitad hacia arriba y no divide por cero', () => {
    expect(margenPb(1n, 3n)).toBe(3333);
    expect(margenPb(-1n, 3n)).toBe(-3333);
    expect(margenPb(5n, 0n)).toBeNull();
    expect(margenPb(5n, null)).toBeNull();
  });
});

describe('curvas de la obra', () => {
  it('obra en curso y anticipo salen de lo ejecutado frente a lo facturado', () => {
    const c = curvasObra([
      {
        periodo: '2025-02',
        ejecutada: 300n,
        certificada: 250n,
        facturada: 400n,
        cobrada: 100n,
      },
      {
        periodo: '2025-01',
        ejecutada: 200n,
        certificada: 150n,
        facturada: 100n,
        cobrada: 0n,
      },
    ]);
    expect(
      c.map((p) => [p.periodo, p.obraEnCurso, p.anticipo, p.ejecutadaMes]),
    ).toEqual([
      ['2025-01', 100n, 0n, 200n],
      ['2025-02', 0n, 100n, 100n],
    ]);
  });

  it('el primer mes descuenta lo ejecutado antes de la ventana', () => {
    const [p] = curvasObra(
      [
        {
          periodo: '2025-01',
          ejecutada: 8_500_000n,
          certificada: 0n,
          facturada: 0n,
          cobrada: 0n,
        },
      ],
      8_000_000n,
    );
    expect(p!.ejecutadaMes).toBe(500_000n);
  });
});

describe('cartera', () => {
  const obra = {
    contrato: 1_000n,
    ejecutada: 400n,
    costeEac: 900n,
    terminada: false,
    periodoCorte: '2025-03',
  };

  it('reparte lo pendiente hasta el fin previsto sin perder céntimos', () => {
    const c = carteraObra({ ...obra, finPrevisto: '2025-06-30' });
    expect(c.pendiente).toBe(600n);
    expect(c.margenPendiente).toBe(60n);
    expect(c.calendario).toEqual([
      { periodo: '2025-04', importe: 200n },
      { periodo: '2025-05', importe: 200n },
      { periodo: '2025-06', importe: 200n },
    ]);
    const raro = carteraObra({
      ...obra,
      ejecutada: 999n - 1n,
      finPrevisto: '2025-05-01',
    });
    expect(raro.calendario.reduce((a, p) => a + p.importe, 0n)).toBe(
      raro.pendiente,
    );
  });

  it('sin fin previsto o ya pasado, todo al mes siguiente; terminada no tiene cartera', () => {
    expect(carteraObra({ ...obra, finPrevisto: null }).calendario).toEqual([
      { periodo: '2025-04', importe: 600n },
    ]);
    expect(
      carteraObra({ ...obra, finPrevisto: '2024-12-31' }).calendario,
    ).toHaveLength(1);
    expect(
      carteraObra({ ...obra, terminada: true, finPrevisto: null }),
    ).toEqual({
      pendiente: 0n,
      margenPendiente: 0n,
      calendario: [],
    });
  });

  it('sin contrato no hay cartera conocida; cruzar de año funciona', () => {
    expect(
      carteraObra({ ...obra, contrato: null, finPrevisto: null }).pendiente,
    ).toBeNull();
    const c = carteraObra({
      ...obra,
      periodoCorte: '2025-12',
      finPrevisto: '2026-01-15',
    });
    expect(c.calendario.map((p) => p.periodo)).toEqual(['2026-01']);
  });

  it('meses de cartera en centésimas', () => {
    expect(mesesCartera(600n, 1_200n)).toBe(600);
    expect(mesesCartera(1n, 3n)).toBe(400);
    expect(mesesCartera(5n, 0n)).toBeNull();
  });
});

describe('obras en riesgo', () => {
  const sana: EntradaRiesgoObra = {
    contrato: 1_000n,
    presupuestoCoste: 800n,
    costeEac: 800n,
    objetivoPb: 1_500,
    cpi: 10_000n,
    spi: 9_500n,
    certificacionPendienteDesde: '2025-01-31',
    cobroVencido: { importe: 0n, desde: null },
    retencionesVencidas: 0n,
    modificadosPendientes: { numero: 0, importe: 0n },
    provisionNecesaria: 0n,
    hoy: '2025-04-01',
  };

  it('una obra sana no da avisos: los umbrales se cumplen por la mínima', () => {
    expect(indicadorRiesgoObra(sana)).toEqual([]);
  });

  it('pérdida prevista lleva la provisión y no repite el aviso de objetivo', () => {
    const r = indicadorRiesgoObra({
      ...sana,
      costeEac: 1_100n,
      provisionNecesaria: 60n,
    });
    expect(r.map((x) => x.tipo)).toEqual([
      'perdida_prevista',
      'desviacion_coste',
    ]);
    expect(r[0]!.detalle).toEqual({
      perdidaCentimos: '100',
      provisionNecesariaCentimos: '60',
    });
    expect(r[0]!.severidad).toBe('alta');
  });

  it('cada aviso salta al pasar su umbral', () => {
    const r = indicadorRiesgoObra({
      ...sana,
      costeEac: 851n,
      cpi: 9_499n,
      spi: 9_499n,
      certificacionPendienteDesde: '2025-01-30',
      cobroVencido: { importe: 10n, desde: '2024-12-01' },
      retencionesVencidas: 5n,
      modificadosPendientes: { numero: 2, importe: 300n },
    });
    expect(r.map((x) => x.tipo)).toEqual([
      'margen_bajo_objetivo',
      'desviacion_coste',
      'cpi_bajo',
      'spi_bajo',
      'produccion_sin_certificar',
      'cobro_atascado',
      'retenciones_atascadas',
      'modificados_pendientes',
    ]);
    expect(r[0]).toMatchObject({ valor: '1490', umbral: '1500' });
    expect(r[4]).toMatchObject({ valor: '61', umbral: '60' });
  });
});

describe('rentabilidad por tipología y cliente', () => {
  it('cada reparto suma lo mismo que el total', () => {
    const r = margenPorTipologia([
      {
        tipologia: 'residencial',
        clienteId: 'a',
        contrato: 1_000n,
        costeEac: 900n,
      },
      {
        tipologia: 'residencial',
        clienteId: null,
        contrato: 500n,
        costeEac: 550n,
      },
      { tipologia: null, clienteId: 'a', contrato: 300n, costeEac: 200n },
    ]);
    expect(r.total).toMatchObject({
      obras: 3,
      contrato: 1_800n,
      margen: 150n,
      margenPb: 833,
    });
    for (const reparto of [r.porTipologia, r.porCliente]) {
      expect(reparto.reduce((a, g) => a + g.margen, 0n)).toBe(r.total.margen);
      expect(reparto.reduce((a, g) => a + g.obras, 0)).toBe(3);
    }
    expect(r.porTipologia.map((g) => g.clave)).toEqual([
      'residencial',
      'sin_tipologia',
    ]);
    expect(margenPorTipologia([]).total.obras).toBe(0);
  });
});

describe('contratos y estados', () => {
  it('el estudio lleva venta y coste juntos, y la venta no puede ser cero', () => {
    expect(
      perfilEconomicoObraSchema.safeParse({ tipologia: 'residencial' }).success,
    ).toBe(true);
    expect(
      perfilEconomicoObraSchema.safeParse({
        tipologia: 'otra',
        ventaOfertaCentimos: '100',
      }).success,
    ).toBe(false);
    expect(
      perfilEconomicoObraSchema.safeParse({
        tipologia: 'otra',
        ventaOfertaCentimos: '0',
        costeEstudioCentimos: '0',
      }).success,
    ).toBe(false);
    expect(
      perfilEconomicoObraSchema.safeParse({ tipologia: 'chalet' }).success,
    ).toBe(false);
  });

  it('la obra solo pasa a garantía desde finalizada; un cierre aprobado no cambia', () => {
    expect(transicion('project', 'finalizada', 'garantia')).toBe('garantia');
    expect(() => transicion('project', 'en_curso', 'garantia')).toThrow();
    expect(() =>
      transicion('project_closeout', 'aprobada', 'borrador'),
    ).toThrow();
    expect(() =>
      transicion('project_risk_flag', 'resuelta', 'abierta'),
    ).toThrow();
  });
});
