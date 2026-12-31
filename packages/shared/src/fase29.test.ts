import { describe, expect, it } from 'vitest';
import {
  agregarEvm,
  calcularIndicadoresEvm,
  concentracionCostes,
  escenarioWhatIfCreateSchema,
  evaluarSemaforoObra,
  huellaWhatIf,
  indicadoresEvmDto,
  mesesRestantesObra,
  parametrosWhatIfSchema,
  serieEvm,
  simularWhatIf,
  sumarMesesPeriodo,
  type BaseWhatIf,
} from './fase29';
import { jsonCanonico } from './json-canonico';

describe('Fase 29 — periodos', () => {
  it('suma meses cruzando años', () => {
    expect(sumarMesesPeriodo('2026-11', 3)).toBe('2027-02');
    expect(sumarMesesPeriodo('2026-01', -1)).toBe('2025-12');
    expect(sumarMesesPeriodo('2026-05', 0)).toBe('2026-05');
  });

  it('meses restantes de obra con y sin fin previsto', () => {
    expect(mesesRestantesObra('2026-12-03', '2027-02-15')).toBe(3);
    expect(mesesRestantesObra('2026-12-03', '2026-01-01')).toBe(1);
    expect(mesesRestantesObra('2026-12-03', null)).toBe(6);
    expect(mesesRestantesObra('2026-12-03', null, 4)).toBe(4);
  });
});

describe('Fase 29 — indicadores EVM en BigInt', () => {
  it('obra con sobrecoste y retraso: CPI/SPI < 1, EAC por CPI', () => {
    const i = calcularIndicadoresEvm({
      bac: 10_000_000n,
      pv: 5_000_000n,
      ev: 4_000_000n,
      ac: 5_000_000n,
    });
    expect(i.cv).toBe(-1_000_000n);
    expect(i.sv).toBe(-1_000_000n);
    expect(i.cpi).toBe(8_000n);
    expect(i.spi).toBe(8_000n);
    expect(i.eacPorCpi).toBe(12_500_000n);
    expect(i.eacLineal).toBe(11_000_000n);
    expect(i.eacCpiSpi).toBe(14_375_000n);
    expect(i.eac).toBe(12_500_000n);
    expect(i.origenEac).toBe('cpi');
    expect(i.etc).toBe(7_500_000n);
    expect(i.vac).toBe(-2_500_000n);
    expect(i.avanceFisico).toBe(4_000n);
    expect(i.motivos).toEqual([]);
    const dto = indicadoresEvmDto(i);
    expect(dto.cpi).toBe(0.8);
    expect(dto.avanceFisicoPct).toBe(40);
    expect(dto.semaforo).toBe('rojo');
  });

  it('AC = 0 y PV = 0: índices nulos con motivo, EAC lineal', () => {
    const i = calcularIndicadoresEvm({
      bac: 10_000_000n,
      pv: 0n,
      ev: 0n,
      ac: 0n,
    });
    expect(i.cpi).toBeNull();
    expect(i.spi).toBeNull();
    expect(i.sv).toBe(0n);
    expect(i.eacPorCpi).toBeNull();
    expect(i.eacCpiSpi).toBeNull();
    expect(i.eac).toBe(10_000_000n);
    expect(i.origenEac).toBe('lineal');
    expect(i.etc).toBe(10_000_000n);
    expect(i.motivos).toEqual(['PV_CERO', 'AC_CERO', 'EV_CERO']);
    expect(indicadoresEvmDto(i).semaforo).toBe('verde');
  });

  it('sin cronograma: SV y SPI nulos con motivo SIN_PLAN', () => {
    const i = calcularIndicadoresEvm({
      bac: 1_000_000n,
      pv: null,
      ev: 500_000n,
      ac: 400_000n,
    });
    expect(i.sv).toBeNull();
    expect(i.spi).toBeNull();
    expect(i.cpi).toBe(12_500n);
    expect(i.motivos).toContain('SIN_PLAN');
  });

  it('obra adelantada y por debajo de coste: semáforo verde', () => {
    const i = calcularIndicadoresEvm({
      bac: 10_000_000n,
      pv: 2_000_000n,
      ev: 3_000_000n,
      ac: 2_500_000n,
    });
    expect(i.cpi).toBe(12_000n);
    expect(i.spi).toBe(15_000n);
    expect(i.cv).toBe(500_000n);
    expect(indicadoresEvmDto(i).semaforo).toBe('verde');
  });

  it('EV por encima de BAC se marca y el ETC nunca es negativo', () => {
    const i = calcularIndicadoresEvm({
      bac: 1_000_000n,
      pv: 1_000_000n,
      ev: 1_200_000n,
      ac: 1_000_000n,
    });
    expect(i.motivos).toContain('EV_SUPERA_BAC');
    expect(i.eacPorCpi).toBe(833_333n);
    expect(i.etc).toBe(0n);
  });

  it('EAC manual por debajo del AC se eleva al AC', () => {
    const i = calcularIndicadoresEvm({
      bac: 1_000_000n,
      pv: null,
      ev: 400_000n,
      ac: 600_000n,
      eacManual: 500_000n,
    });
    expect(i.eac).toBe(600_000n);
    expect(i.origenEac).toBe('manual');
    expect(i.motivos).toEqual(
      expect.arrayContaining(['EAC_MANUAL', 'EAC_MANUAL_AJUSTADA']),
    );
    expect(i.etc).toBe(0n);
  });

  it('serie por periodo hasta el corte con incrementos mensuales', () => {
    const curva = [
      {
        period: '2026-03',
        actualCumulative: 250,
        earnedCumulative: 200,
        plannedCumulative: 300,
      },
      {
        period: '2026-01',
        actualCumulative: 100,
        earnedCumulative: 80,
        plannedCumulative: 100,
      },
      {
        period: '2026-02',
        actualCumulative: 250,
        earnedCumulative: 200,
        plannedCumulative: 200,
      },
    ];
    const s = serieEvm(curva, 100_000n, '2026-02');
    expect(s.puntos.map((p) => p.periodo)).toEqual(['2026-01', '2026-02']);
    expect(s.puntos[1]!.pvPeriodo).toBe(10_000n);
    expect(s.puntos[1]!.acPeriodo).toBe(15_000n);
    expect(s.actual.ac).toBe(25_000n);
    expect(s.actual.pv).toBe(20_000n);
    // Sin puntos hasta el corte: todo a cero, PV 0 (hay plan).
    const vacia = serieEvm(curva, 100_000n, '2025-12');
    expect(vacia.puntos).toEqual([]);
    expect(vacia.actual.motivos).toEqual(['PV_CERO', 'AC_CERO', 'EV_CERO']);
  });

  it('agregado de cartera recalcula índices sobre totales', () => {
    const a = calcularIndicadoresEvm({
      bac: 1_000_000n,
      pv: 500_000n,
      ev: 400_000n,
      ac: 500_000n,
    });
    const b = calcularIndicadoresEvm({
      bac: 1_000_000n,
      pv: null,
      ev: 600_000n,
      ac: 500_000n,
    });
    const t = agregarEvm([a, b]);
    expect(t.bac).toBe(2_000_000n);
    expect(t.pv).toBe(500_000n);
    expect(t.cpi).toBe(10_000n);
    expect(t.eac).toBe(a.eac + b.eac);
    expect(agregarEvm([]).bac).toBe(0n);
  });
});

describe('Fase 29 — semáforos y concentraciones', () => {
  it('alertas accionables con el peor nivel', () => {
    const r = evaluarSemaforoObra({
      cpi: 9_200n,
      spi: null,
      contrato: 100_000n,
      margenProyectado: 2_000n,
      controlEstado: 'aviso',
      concentracionMaxBp: 5_000n,
    });
    expect(r.semaforo).toBe('ambar');
    expect(r.alertas.map((a) => a.codigo)).toEqual([
      'CPI_BAJO',
      'MARGEN_PROYECTADO_BAJO',
      'PRESUPUESTO_EN_AVISO',
      'CONCENTRACION_PROVEEDOR',
    ]);
    const rojo = evaluarSemaforoObra({
      cpi: null,
      spi: 8_000n,
      contrato: null,
      margenProyectado: -1n,
      controlEstado: 'excedido',
      concentracionMaxBp: null,
    });
    expect(rojo.semaforo).toBe('rojo');
    const ok = evaluarSemaforoObra({
      cpi: 10_000n,
      spi: 10_000n,
      contrato: 100_000n,
      margenProyectado: 10_000n,
      controlEstado: 'ok',
      concentracionMaxBp: 1_000n,
    });
    expect(ok).toEqual({ semaforo: 'verde', alertas: [] });
  });

  it('concentración ordenada con pesos exactos', () => {
    const c = concentracionCostes([
      { clave: 'b', nombre: 'B', importe: 100n },
      { clave: 'c', nombre: 'C', importe: 0n },
      { clave: 'a', nombre: 'A', importe: 300n },
    ]);
    expect(c.total).toBe(400n);
    expect(c.maxPesoBp).toBe(7_500n);
    expect(c.items.map((i) => [i.clave, i.pesoPct])).toEqual([
      ['a', 75],
      ['b', 25],
    ]);
    expect(concentracionCostes([]).maxPesoBp).toBeNull();
  });
});

describe('Fase 29 — simulador what-if', () => {
  const base = (): BaseWhatIf => ({
    periodoInicial: '2026-12',
    obras: [
      {
        projectId: '00000000-0000-4000-8000-000000000001',
        codigo: 'OB-1',
        nombre: 'Obra 1',
        contrato: 1000,
        presupuestado: 800,
        costeReal: 400,
        costeEstimadoCierre: 800,
        costeRealFamilias: {
          materiales: 200,
          manoObra: 100,
          maquinaria: 100,
          indirectos: 0,
        },
        certificado: 500,
        cobrado: 300,
        mesesRestantes: 2,
      },
    ],
  });

  it('sin variaciones reproduce la base y proyecta la caja', () => {
    const r = simularWhatIf(base(), {});
    const o = r.obras[0]!;
    expect(o.etcBase).toBe(400);
    expect(o.etcFamiliasBase).toEqual({
      materiales: 200,
      manoObra: 100,
      maquinaria: 100,
      indirectos: 0,
    });
    expect(o.eacSimulado).toBe(800);
    expect(o.deltaMargen).toBe(0);
    expect(
      r.flujos.map((f) => [f.periodo, f.cobros, f.pagos, f.saldo]),
    ).toEqual([
      ['2026-12', 0, 0, 0],
      ['2027-01', 200, 0, 200],
      ['2027-02', 250, 200, 250],
      ['2027-03', 250, 200, 300],
    ]);
    expect(r.totales.saldoFinal).toBe(300);
    expect(r.totales.costeFinanciero).toBe(0);
  });

  it('variación % y absoluta por familia; nunca por debajo de cero', () => {
    const r = simularWhatIf(base(), {
      costes: {
        manoObra: { pct: 10, importe: 0 },
        maquinaria: { pct: 0, importe: -500 },
      },
    });
    const o = r.obras[0]!;
    expect(o.etcFamiliasSimulado.manoObra).toBe(110);
    expect(o.etcFamiliasSimulado.maquinaria).toBe(0);
    expect(o.eacSimulado).toBe(710);
    expect(o.deltaMargen).toBe(90);
  });

  it('los indirectos escalan con el plazo', () => {
    const b = base();
    b.obras[0]!.costeRealFamilias.indirectos = 400;
    const r = simularWhatIf(b, { variacionPlazoMeses: 2 });
    const o = r.obras[0]!;
    expect(o.plazoSimulado).toBe(4);
    expect(o.etcFamiliasBase.indirectos).toBe(200);
    expect(o.etcFamiliasSimulado.indirectos).toBe(400);
  });

  it('el saldo negativo devenga el coste financiero mensual', () => {
    const r = simularWhatIf(base(), {
      saldoInicial: -1200,
      tipoFinanciacionPct: 12,
    });
    expect(r.flujos[0]!.interes).toBe(12);
    expect(r.flujos[0]!.saldo).toBe(-1212);
    expect(r.totales.costeFinanciero).toBeGreaterThan(12);
    expect(r.totales.necesidadMaximaFinanciacion).toBeGreaterThanOrEqual(1212);
    expect(r.totales.mesesSaldoNegativo).toBeGreaterThan(0);
  });

  it('no muta la base y la huella es determinista', () => {
    const b = base();
    const copia = structuredClone(b);
    const p = { costes: { materiales: { pct: 5, importe: 0 } } };
    const r1 = simularWhatIf(b, p);
    const r2 = simularWhatIf(b, p);
    expect(b).toEqual(copia);
    expect(r1).toEqual(r2);
    expect(huellaWhatIf(b, p)).toBe(huellaWhatIf(copia, p));
    expect(huellaWhatIf(b, p)).not.toBe(huellaWhatIf(b, {}));
    expect(huellaWhatIf(b, p)).toMatch(/^[0-9a-f]{64}$/);
  });

  it('obra sin contrato: márgenes nulos', () => {
    const b = base();
    b.obras[0]!.contrato = null;
    const r = simularWhatIf(b, {});
    expect(r.obras[0]!.sinContrato).toBe(true);
    expect(r.totales.margenSimulado).toBeNull();
    expect(r.totales.margenTrasFinanciacion).toBeNull();
  });

  it('JSON canónico independiente del orden de claves', () => {
    expect(jsonCanonico({ b: 1, a: [2, { d: 1, c: null }] })).toBe(
      jsonCanonico({ a: [2, { c: null, d: 1 }], b: 1 }),
    );
  });

  it('esquemas: valores por defecto, decimales y obras repetidas', () => {
    expect(parametrosWhatIfSchema.parse({}).diasCobro).toBe(60);
    expect(
      parametrosWhatIfSchema.safeParse({
        costes: { manoObra: { pct: 1.234 } },
      }).success,
    ).toBe(false);
    const id = '00000000-0000-4000-8000-000000000001';
    expect(
      escenarioWhatIfCreateSchema.safeParse({
        nombre: 'x',
        projectIds: [id, id],
      }).success,
    ).toBe(false);
  });
});
