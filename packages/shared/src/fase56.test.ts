import { describe, expect, it } from 'vitest';
import {
  ajusteEbitdaSchema,
  alertasCierre,
  calcularDevengosMes,
  calidadResultado,
  controlDevengo,
  controlNoRecurrentes,
  cuentaAjustable,
  cuentaRecurrentePorDefecto,
  decisionAjusteEbitdaSchema,
  devengoPagasExtra,
  diasLaborablesCierre,
  ebitdaRecurrente,
  efectoEnResultado,
  estructuraCostes,
  impuestoDevengado,
  parametrosDevengoSchema,
  periodificarPoliza,
  polizaSeguroSchema,
  transicionAjusteValida,
  type PolizaDevengo,
} from './fase56';

const s = (codigo: string, netoDeudorCentimos: bigint, recurrente = true) => ({
  codigo,
  netoDeudorCentimos,
  recurrente,
});

describe('EBITDA recurrente', () => {
  const saldos = [
    s('7050', -100_000n),
    s('6000', 40_000n),
    s('6400', 20_000n),
    s('6810', 5_000n),
    s('6940', 2_000n),
    s('6950', 1_000n),
    s('6710', 3_000n, false),
    s('7400', -4_000n, false),
    s('6620', 700n),
    s('6300', 6_000n),
    s('5720', 99_999n),
  ];

  it('construye el puente desde explotación y cuadra con el resultado', () => {
    const r = ebitdaRecurrente(saldos, [
      { codigo: '6400', netoDeudorCentimos: 1_500n },
    ]);
    expect(r).toMatchObject({
      ventasCentimos: 100_000n,
      resultadoExplotacionCentimos: 33_000n,
      amortizacionCentimos: 5_000n,
      ebitdaCentimos: 38_000n,
      deteriorosCentimos: 2_000n,
      cuentasNoRecurrentesCentimos: -1_000n,
      ajustesCentimos: 1_500n,
      ebitdaRecurrenteCentimos: 40_500n,
      margenRecurrenteBps: 4_050n,
      resultadoCentimos: 26_300n,
    });
    expect(r.resultadoExplotacionCentimos - 700n - 6_000n).toBe(
      r.resultadoCentimos,
    );
  });

  it('no cuenta dos veces un ajuste sobre una cuenta ya marcada', () => {
    const ajuste = [{ codigo: '6710', netoDeudorCentimos: 3_000n }];
    expect(ebitdaRecurrente(saldos, ajuste).ajustesCentimos).toBe(0n);
  });

  it('un ajuste y su reversión se compensan', () => {
    const r = ebitdaRecurrente(saldos, [
      { codigo: '6000', netoDeudorCentimos: 900n },
      { codigo: '6000', netoDeudorCentimos: -900n },
    ]);
    expect(r.ajustesCentimos).toBe(0n);
  });

  it('sin ventas el margen no tiene base', () => {
    expect(ebitdaRecurrente([], []).margenRecurrenteBps).toBeNull();
  });

  it('solo admite ajustes en explotación antes de amortización y deterioros', () => {
    expect(['6000', '7050', '6950'].every((c) => cuentaAjustable(c))).toBe(
      true,
    );
    for (const c of ['6810', '6940', '7940', '6620', '7690', '6300', '5720'])
      expect(cuentaAjustable(c)).toBe(false);
    expect(cuentaRecurrentePorDefecto('7460')).toBe(false);
    expect(cuentaRecurrentePorDefecto('6250')).toBe(true);
  });

  it('mantiene la precisión por encima de 2^53', () => {
    const n = 9_007_199_254_740_993n;
    expect(ebitdaRecurrente([s('7050', -n)], []).ebitdaCentimos).toBe(n);
  });

  it('mide la conversión en caja solo con EBITDA positivo', () => {
    const p = { resultadoCentimos: 1n, cajaGeneradaCentimos: 50n };
    expect(
      calidadResultado({ ...p, ebitdaRecurrenteCentimos: 200n })
        .conversionCajaBps,
    ).toBe(2_500n);
    expect(
      calidadResultado({ ...p, ebitdaRecurrenteCentimos: 0n })
        .conversionCajaBps,
    ).toBeNull();
  });
});

describe('umbral de rentabilidad', () => {
  const c = (
    codigo: string,
    neto: bigint,
    naturaleza: string | null = null,
    porcentajeVariable: number | null = null,
  ) => ({ ...s(codigo, neto), naturaleza, porcentajeVariable });

  it('separa fijos, variables y semivariables', () => {
    const r = estructuraCostes(
      [
        c('7050', -100_000n),
        c('6000', 50_000n, 'variable'),
        c('6400', 20_000n, 'semivariable', 50),
        c('6810', 10_000n),
      ],
      [],
    );
    expect(r).toMatchObject({
      cobertura: 'completa',
      costesVariablesCentimos: 60_000n,
      costesFijosCentimos: 20_000n,
      margenContribucionCentimos: 40_000n,
      margenContribucionBps: 4_000n,
      umbralCentimos: 50_000n,
      margenSeguridadBps: 5_000n,
    });
  });

  it('descuenta el ajuste y no publica umbral con costes sin clasificar', () => {
    const saldos = [c('7050', -1_000n), c('6000', 300n, 'fijo')];
    expect(
      estructuraCostes(saldos, [{ codigo: '6000', netoDeudorCentimos: 100n }])
        .costesFijosCentimos,
    ).toBe(200n);
    expect(estructuraCostes([...saldos, c('6250', 1n)], [])).toMatchObject({
      cobertura: 'parcial',
      sinClasificar: ['6250'],
      umbralCentimos: null,
      margenSeguridadBps: null,
    });
  });

  it('sin margen positivo no hay umbral', () => {
    expect(
      estructuraCostes([c('7050', -100n), c('6000', 100n, 'variable')], [])
        .umbralCentimos,
    ).toBeNull();
  });
});

describe('devengos del mes', () => {
  const vigencia = { desde: '2026-01-01', hasta: '2026-12-31' };

  it('periodifica por días y llega a cero al vencer', () => {
    const p = { primaCentimos: 36_500n, ...vigencia };
    expect(periodificarPoliza({ ...p, corte: '2025-12-31' })).toBe(36_500n);
    expect(periodificarPoliza({ ...p, corte: '2026-01-31' })).toBe(33_400n);
    expect(periodificarPoliza({ ...p, corte: '2026-12-31' })).toBe(0n);
  });

  it('las pagas se devengan por acumulado y suman el importe anual', () => {
    expect(devengoPagasExtra(100_001n, 1)).toBe(8_333n);
    expect(devengoPagasExtra(100_001n, 12)).toBe(100_001n);
  });

  it('en diciembre aflora una cuota olvidada de otro mes', () => {
    const r = calcularDevengosMes({
      ...base,
      mes: 12,
      corte: '2026-12-31',
      polizas: [],
      pagasDevengadasCentimos: 1_000n,
    });
    expect(r.lineas[0]).toMatchObject({
      concepto: 'pagas_extra',
      importeCentimos: 11_000n,
    });
  });

  it('una pérdida acumulada no genera crédito fiscal', () => {
    expect(impuestoDevengado(-5n, 2_500n)).toBe(0n);
    expect(impuestoDevengado(10_001n, 2_500n)).toBe(2_500n);
  });

  const poliza: PolizaDevengo = {
    id: 'p1',
    numero: 'S-1',
    cuentaGasto: '6250',
    obraId: null,
    centroId: null,
    primaCentimos: 36_500n,
    ...vigencia,
    anulada: false,
    periodificadoCentimos: 0n,
  };
  const base = {
    mes: 1,
    corte: '2026-01-31',
    parametros: { tipoImpuestoBps: 2_500n, pagasAnualCentimos: 12_000n },
    polizas: [poliza],
    pagasDevengadasCentimos: 0n,
    personalCentimos: 0n,
    resultadoAntesImpuestosCentimos: 100_000n,
    impuestoContabilizadoCentimos: 0n,
  };

  it('el impuesto usa el resultado con seguros y pagas devengados', () => {
    const r = calcularDevengosMes(base);
    expect(r.lineas.map((l) => [l.concepto, l.importeCentimos])).toEqual([
      ['seguros', 33_400n],
      ['pagas_extra', 1_000n],
      ['impuesto', 33_100n],
    ]);
    expect(efectoEnResultado(r.lineas)).toBe(33_400n - 1_000n - 33_100n);
    expect(controlDevengo(r, 'impuesto')).toMatchObject({
      estado: 'pendiente',
      importe: 33_100n,
    });
  });

  it('tras contabilizar no queda nada pendiente', () => {
    const r = calcularDevengosMes({
      ...base,
      polizas: [{ ...poliza, periodificadoCentimos: 33_400n }],
      pagasDevengadasCentimos: 1_000n,
      resultadoAntesImpuestosCentimos: 132_400n,
      impuestoContabilizadoCentimos: 33_100n,
    });
    expect(r).toEqual({ lineas: [], faltanParametros: [] });
    expect(controlDevengo(r, 'seguros').estado).toBe('ok');
  });

  it('regulariza a la baja si el resultado empeora o se anula la póliza', () => {
    const r = calcularDevengosMes({
      ...base,
      polizas: [{ ...poliza, anulada: true, periodificadoCentimos: 400n }],
      pagasDevengadasCentimos: 1_000n,
      resultadoAntesImpuestosCentimos: -1_000n,
      impuestoContabilizadoCentimos: 250n,
    });
    expect(r.lineas.map((l) => l.importeCentimos)).toEqual([-400n, -250n]);
  });

  it('sin parámetros solo bloquea lo que los necesita', () => {
    const sin = { ...base, parametros: null, polizas: [] };
    expect(
      calcularDevengosMes({ ...sin, personalCentimos: 1n }).faltanParametros,
    ).toEqual(['pagas_extra', 'impuesto']);
    expect(
      calcularDevengosMes({ ...sin, resultadoAntesImpuestosCentimos: 0n }),
    ).toEqual({ lineas: [], faltanParametros: [] });
  });

  it('los no recurrentes se confirman', () => {
    expect(
      controlNoRecurrentes({ propuestos: 0, cuentas: 0, importe: 0n }).estado,
    ).toBe('ok');
    expect(
      controlNoRecurrentes({ propuestos: 1, cuentas: 1, importe: 5n }),
    ).toMatchObject({ estado: 'pendiente', incidencias: 2 });
  });

  it('cuenta días laborables hasta el cierre', () => {
    // 31-07-2026 es viernes; el 5 de agosto, miércoles.
    expect(diasLaborablesCierre('2026-07-31', '2026-08-05')).toBe(3);
    expect(diasLaborablesCierre('2026-07-31', '2026-07-30')).toBe(0);
  });
});

describe('alertas del cierre', () => {
  const base = {
    cerrado: false,
    finMes: '2026-07-31',
    hoy: '2026-08-03',
    pendientes: [] as string[],
    firmadas: [] as string[],
    faltanParametros: false,
    borradorSinAprobar: false,
    ajustesPropuestos: 0,
    noRecurrenteCentimos: 0n,
    resultadoCentimos: 1_000n,
    umbralNoRecurrentesBps: 1_000n,
    reaperturas: 0,
  };
  const resumen = (d: Partial<typeof base>) =>
    alertasCierre({ ...base, ...d }).map((a) => [
      a.codigo,
      a.severidad,
      a.tareas,
    ]);

  it('un mes en orden no avisa y uno en curso no exige el devengo', () => {
    expect(resumen({})).toEqual([]);
    expect(
      resumen({ hoy: '2026-07-15', pendientes: ['amortizacion'] }),
    ).toEqual([]);
  });

  it('es crítica en un mes cerrado salvo excepción firmada', () => {
    const d = { pendientes: ['amortizacion', 'impuesto_devengado'] };
    expect(resumen(d)[0][1]).toBe('aviso');
    expect(
      resumen({ ...d, cerrado: true, firmadas: ['impuesto_devengado'] }),
    ).toEqual([
      ['sin_devengar', 'critica', ['amortizacion']],
      ['excepcion_firmada', 'info', ['impuesto_devengado']],
    ]);
  });

  it('mide el peso de lo no recurrente en valor absoluto', () => {
    expect(resumen({ noRecurrenteCentimos: 100n })).toEqual([]);
    expect(resumen({ noRecurrenteCentimos: -101n })[0][0]).toBe(
      'no_recurrentes_elevados',
    );
    expect(
      resumen({ noRecurrenteCentimos: 1n, resultadoCentimos: 0n })[0][0],
    ).toBe('no_recurrentes_elevados');
  });

  it('avisa de plazo, borrador, ajustes, parámetros y reapertura', () => {
    expect(resumen({ hoy: '2026-08-07' })).toEqual([]);
    expect(
      resumen({
        hoy: '2026-08-10',
        faltanParametros: true,
        borradorSinAprobar: true,
        ajustesPropuestos: 2,
        reaperturas: 1,
      }).map((a) => a[0]),
    ).toEqual([
      'faltan_parametros',
      'devengo_sin_aprobar',
      'ajustes_sin_decidir',
      'cierre_fuera_de_plazo',
      'mes_reabierto',
    ]);
  });
});

describe('contratos', () => {
  it('rechaza importes con decimales o signo y exige motivo al revertir', () => {
    const d = {
      apunteId: '11111111-1111-4111-8111-111111111111',
      motivo: 'Indemnización puntual',
      referencia: 'Expediente 1',
    };
    expect(
      ajusteEbitdaSchema.safeParse({ ...d, importeCentimos: '100' }).success,
    ).toBe(true);
    for (const importeCentimos of ['0', '-1', '1.5', 100])
      expect(
        ajusteEbitdaSchema.safeParse({ ...d, importeCentimos }).success,
      ).toBe(false);
    expect(
      decisionAjusteEbitdaSchema.safeParse({ estado: 'revertida' }).success,
    ).toBe(false);
    expect(
      parametrosDevengoSchema.safeParse({
        tipoImpuestoBps: 25.5,
        pagasAnualCentimos: '0',
        norma: 'Norma sintética',
      }).success,
    ).toBe(false);
    expect(
      polizaSeguroSchema.safeParse({
        facturaId: d.apunteId,
        numero: '1',
        descripcion: 'Póliza sintética',
        primaCentimos: '1',
        desde: '2026-02-01',
        hasta: '2026-01-01',
      }).success,
    ).toBe(false);
  });

  it('solo revierte lo aprobado y solo decide lo propuesto', () => {
    expect(transicionAjusteValida('aprobada', 'revertida')).toBe(true);
    expect(transicionAjusteValida('propuesta', 'revertida')).toBe(false);
    expect(transicionAjusteValida('propuesta', 'aprobada')).toBe(true);
    expect(transicionAjusteValida('revertida', 'aprobada')).toBe(false);
  });
});
