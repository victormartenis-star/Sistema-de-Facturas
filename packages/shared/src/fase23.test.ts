import { describe, expect, it } from 'vitest';
import {
  eliminacionInversionPatrimonio,
  type AjusteConsolidacion,
} from './calculo';
import { toCents } from './dinero';
import {
  amortizacionFondoComercio,
  estadosNofcac,
  exportarNofcacQuerySchema,
  type LineaNofcac,
} from './group-reporting-avanzado';
import {
  AJUSTE_TRANSITO_TRANSITIONS,
  CUENTA_DETERIORO_PUESTA_EQUIVALENCIA,
  ajusteTransitoIntragrupo,
  amortizacionPuestaEquivalencia,
  anularAjusteTransitoSchema,
  aplicarAjustesTransitoSchema,
  casarSaldosIntragrupo,
  compararLineasNofcac,
  ecpnConsolidado,
  efeConsolidado,
  escalarAjuste,
  estadosNofcacCompletosACsv,
  huellaAjusteTransito,
  memoriaConsolidada,
  periodoAnterior,
  periodoApertura,
  type DocumentoSaldoIntragrupo,
  type PuestaEquivalenciaEntrada,
} from './fase23';

const cuadre = (a: AjusteConsolidacion) =>
  a.lineas.reduce((s, l) => s + toCents(l.debe) - toCents(l.haber), 0n);

const doc = (
  numero: string,
  total: number,
  liquidaciones: DocumentoSaldoIntragrupo['liquidaciones'] = [],
  fecha = '2026-11-15',
): DocumentoSaldoIntragrupo => ({
  id: `${numero}-${total}`,
  numero,
  fecha,
  total,
  liquidaciones,
});

describe('casarSaldosIntragrupo', () => {
  const vendedor = [
    doc('F-1', 1210),
    doc('F-2', 500),
    doc('F-3', 100),
    doc('F-5', 300, [
      { fecha: '2026-12-30', importe: 300, instrumento: 'remesa' },
    ]),
    doc('F-6', 80, [
      { fecha: '2026-12-01', importe: 80, instrumento: 'transferencia' },
    ]),
  ];
  const comprador = [
    doc('f 1', 1210, [
      { fecha: '2026-12-30', importe: 1210, instrumento: 'transferencia' },
    ]),
    doc('F-2', 490),
    doc('F-4', 50),
    doc('F-5', 300),
    doc('F-6', 80, [
      { fecha: '2026-12-01', importe: 80, instrumento: 'transferencia' },
    ]),
  ];

  it('explica la diferencia de saldos al céntimo por clases', () => {
    const r = casarSaldosIntragrupo({
      hasta: '2026-12-31',
      vendedor,
      comprador,
    });
    expect(r.cobrar).toBe(1810);
    expect(r.pagar).toBe(840);
    expect(r.diferencia).toBe(970);
    expect(r.explicada).toBe(true);
    expect(r.porClase.cobro_en_transito).toEqual({
      partidas: 1,
      importe: 1210,
    });
    expect(r.porClase.pago_en_transito).toEqual({ partidas: 1, importe: -300 });
    expect(r.porClase.diferencia_importe).toEqual({ partidas: 1, importe: 10 });
    expect(r.porClase.solo_vendedor).toEqual({ partidas: 1, importe: 100 });
    expect(r.porClase.solo_comprador).toEqual({ partidas: 1, importe: -50 });
    expect(r.porClase.casada.partidas).toBe(1);
    expect(r.cobroEnTransito).toBe(1210);
    expect(r.pagoEnTransito).toBe(300);
    expect(r.porInstrumento.transferencia).toBe(1210);
    expect(r.porInstrumento.remesa).toBe(300);
    const cobro = r.partidas.find((p) => p.clase === 'cobro_en_transito');
    expect(cobro).toMatchObject({
      numero: 'F1',
      instrumento: 'transferencia',
      fechaMovimiento: '2026-12-30',
    });
  });

  it('ignora movimientos posteriores al corte y no muta las entradas', () => {
    const copia = JSON.stringify(comprador);
    const r = casarSaldosIntragrupo({
      hasta: '2026-12-29',
      vendedor,
      comprador,
    });
    expect(r.cobroEnTransito).toBe(0);
    expect(r.pagoEnTransito).toBe(0);
    expect(r.explicada).toBe(true);
    expect(JSON.stringify(comprador)).toBe(copia);
  });

  it('reciprocidad de anticipos y saldos de signo contrario (abonos)', () => {
    const r = casarSaldosIntragrupo({
      hasta: '2026-12-31',
      vendedor: [doc('R-1', -200)],
      comprador: [
        doc('R-1', -200, [
          { fecha: '2026-12-20', importe: -200, instrumento: 'compensacion' },
        ]),
      ],
      anticiposRecibidos: 1000,
      anticiposEntregados: 600,
    });
    expect(r.diferencia).toBe(-200);
    // Se clasifica por el signo del impacto: en un abono, el tránsito resta.
    expect(r.porClase.pago_en_transito.importe).toBe(-200);
    expect(r.explicada).toBe(true);
    expect(r.diferenciaAnticipos).toBe(400);
  });
});

describe('ajuste de partidas en tránsito', () => {
  it('cobro y pago en tránsito: 5790 contra 4300 y 4000, cuadrado', () => {
    const a = ajusteTransitoIntragrupo({
      concepto: 'Tránsito A → B',
      cobroEnTransito: 1210,
      pagoEnTransito: 300,
    })!;
    expect(a.lineas).toEqual([
      { cuenta: '5790', debe: '1210.00', haber: '0.00' },
      { cuenta: '4300', debe: '0.00', haber: '1210.00' },
      { cuenta: '4000', debe: '300.00', haber: '0.00' },
      { cuenta: '5790', debe: '0.00', haber: '300.00' },
    ]);
    expect(cuadre(a)).toBe(0n);
    expect(
      ajusteTransitoIntragrupo({
        concepto: 'x',
        cobroEnTransito: 0,
        pagoEnTransito: 0,
      }),
    ).toBeNull();
    expect(() =>
      ajusteTransitoIntragrupo({
        concepto: 'x',
        cobroEnTransito: -1,
        pagoEnTransito: 0,
      }),
    ).toThrow(RangeError);
  });

  it('escalar al % proporcional no descuadra', () => {
    const a = ajusteTransitoIntragrupo({
      concepto: 'x',
      cobroEnTransito: 100.01,
      pagoEnTransito: 33.33,
    })!;
    const e = escalarAjuste(a, (c) => (c * 3333n + 5000n) / 10_000n);
    expect(cuadre(e)).toBe(0n);
  });

  it('huella estable, transiciones y esquemas', () => {
    expect(
      huellaAjusteTransito({
        cobroEnTransito: 1210,
        pagoEnTransito: '300.0',
        moneda: 'EUR',
      }),
    ).toBe('EUR:1210.00:300.00');
    expect(AJUSTE_TRANSITO_TRANSITIONS.anulado).toEqual([]);
    expect(
      aplicarAjustesTransitoSchema.safeParse({
        desde: '2026-12-31',
        hasta: '2026-01-01',
      }).success,
    ).toBe(false);
    expect(anularAjusteTransitoSchema.safeParse({ motivo: 'ok' }).success).toBe(
      false,
    );
  });
});

describe('puesta en equivalencia', () => {
  it('la variación del PN se mide desde el PN contable, no desde el razonable', () => {
    const r = eliminacionInversionPatrimonio({
      companyId: 'C',
      metodo: 'puesta_equivalencia',
      participacionPct: 30,
      costeInversion: 400,
      cuentaInversion: '2403',
      patrimonioAdquisicion: 1100,
      plusvaliasAdquisicion: 100,
      patrimonioCierre: 1500,
      resultadoPeriodo: 200,
      adquisicionEnPeriodo: false,
    });
    // 30 % × 1500 − 30 % × 1000 = 150 (antes del arreglo restaba 330: 120).
    expect(r.valorPuestaEquivalencia).toBe(610);
    expect(r.fondoComercio).toBe(70);
  });

  const base: PuestaEquivalenciaEntrada = {
    companyId: 'C',
    nombre: 'Asociada',
    participacionPct: 40,
    costeInversion: 100_000,
    patrimonioAdquisicion: 150_000,
    plusvalias: 50_000,
    fechaAdquisicion: '2026-01-01',
    vidaUtilPlusvaliasMeses: 120,
    vidaUtilFondoComercioMeses: 120,
    desde: '2026-01-01',
    hasta: '2026-12-31',
    deterioros: [],
    valorAntesAjustes: 120_000,
    resultadoParticipacion: 8_000,
  };
  const anual = amortizacionFondoComercio({
    companyId: 'C',
    fondoComercio: 20_000,
    fechaAdquisicion: '2026-01-01',
    vidaUtilMeses: 120,
    deterioros: [],
    desde: '2026-01-01',
    hasta: '2026-12-31',
  }).amortizacionPeriodo;

  it('amortiza plusvalías y fondo de comercio implícito contra 7609 y 2400', () => {
    const r = amortizacionPuestaEquivalencia(base);
    expect(r.plusvaliasAsignadas).toBe(20_000);
    expect(r.fondoComercioImplicito).toBe(20_000);
    expect(r.amortizacionPlusvaliasPeriodo).toBe(anual);
    expect(r.amortizacionFondoComercioPeriodo).toBe(anual);
    expect(r.ajustes).toHaveLength(1);
    const [a] = r.ajustes;
    expect(cuadre(a)).toBe(0n);
    expect(a.lineas.map((l) => l.cuenta)).toEqual(['7609', '2400']);
    const total = toCents(anual) * 2n;
    expect(toCents(r.valorParticipacion)).toBe(toCents(120_000) - total);
    expect(toCents(r.resultadoAtribuido)).toBe(toCents(8_000) - total);
  });

  it('ejercicios anteriores contra 1136 y deterioro del periodo al 6965', () => {
    const r = amortizacionPuestaEquivalencia({
      ...base,
      desde: '2027-01-01',
      hasta: '2027-12-31',
      deterioros: [{ fecha: '2027-06-30', importe: 5_000 }],
    });
    expect(r.ajustes).toHaveLength(2);
    expect(r.ajustes[0].lineas[0]).toEqual({
      cuenta: '1136',
      debe: (Number(toCents(anual) * 2n) / 100).toFixed(2),
      haber: '0.00',
    });
    const det = r.ajustes[1].lineas.find(
      (l) => l.cuenta === CUENTA_DETERIORO_PUESTA_EQUIVALENCIA,
    );
    expect(det?.debe).toBe('5000.00');
    for (const a of r.ajustes) expect(cuadre(a)).toBe(0n);
    expect(r.deterioroPeriodo).toBe(5_000);
  });

  it('sin vidas útiles ni deterioros no genera ajustes; minusvalías suman', () => {
    expect(
      amortizacionPuestaEquivalencia({
        ...base,
        vidaUtilPlusvaliasMeses: null,
        vidaUtilFondoComercioMeses: null,
      }).ajustes,
    ).toEqual([]);
    const m = amortizacionPuestaEquivalencia({
      ...base,
      plusvalias: -50_000,
      vidaUtilFondoComercioMeses: null,
    });
    expect(m.plusvaliasAsignadas).toBe(-20_000);
    expect(m.amortizacionPlusvaliasPeriodo).toBe(-anual);
    expect(toCents(m.valorParticipacion)).toBe(
      toCents(120_000) + toCents(anual),
    );
    expect(() =>
      amortizacionPuestaEquivalencia({ ...base, participacionPct: 0 }),
    ).toThrow(RangeError);
  });
});

const linea = (clave: string, importe: number): LineaNofcac => ({
  clave,
  texto: clave,
  nivel: 1,
  importe,
  cuentas: [],
  subtotal: false,
});

describe('estados NOFCAC completos', () => {
  const apertura = {
    activo: [linea('B.VII', 100), linea('TA', 100)],
    patrimonioNetoPasivo: [
      linea('PN.A1.I', 100),
      linea('PN', 100),
      linea('TPNP', 100),
    ],
  };
  const cierre = {
    activo: [
      linea('A.II', 100),
      linea('B.III', 50),
      linea('B.VII', 180),
      linea('TA', 330),
    ],
    patrimonioNetoPasivo: [
      linea('PN.A1.I', 100),
      linea('PN.A1.VIII', 100),
      linea('PN', 200),
      linea('PNC.II', 100),
      linea('PC.V', 30),
      linea('TPNP', 330),
    ],
    pyg: [linea('P.8', -20), linea('P.A3', 100), linea('P.A5', 100)],
  };

  it('EFE indirecto concilia con la variación del efectivo', () => {
    const r = efeConsolidado({ cierre, apertura, resultadoSociosExternos: 0 });
    expect(r.explotacion).toBe(100);
    expect(r.inversion).toBe(-120);
    expect(r.financiacion).toBe(100);
    expect(r.aumentoNeto).toBe(80);
    expect(r.efectivoInicial).toBe(100);
    expect(r.efectivoFinal).toBe(180);
    expect(r.cuadra).toBe(true);
  });

  it('ECPN: reconocidos, operaciones con socios y otras variaciones cuadran', () => {
    const r = ecpnConsolidado({
      apertura: [
        linea('PN.A1.I', 1000),
        linea('PN.A1.III', 200),
        linea('PN.A4', 100),
        linea('PN', 1300),
      ],
      cierre: [
        linea('PN.A1.I', 1200),
        linea('PN.A1.III', 350),
        linea('PN.A1.VIII', 80),
        linea('PN.A2', -20),
        linea('PN.A4', 130),
        linea('PN', 1740),
      ],
      resultadoDominante: 80,
      resultadoSociosExternos: 30,
    });
    const f = (k: string) => r.filas.find((x) => x.clave === k)!;
    expect(f('A').total).toBe(1300);
    expect(f('I').total).toBe(90);
    expect(f('I.2').importes.ajustes_valor).toBe(-20);
    expect(f('II').importes.capital).toBe(200);
    expect(f('III').importes.reservas).toBe(150);
    expect(f('III').importes.socios_externos).toBe(0);
    expect(f('B').total).toBe(1740);
    expect(r.cuadra).toBe(true);
  });

  it('comparativa por clave, con epígrafes nuevos a cero', () => {
    const r = compararLineasNofcac(
      [linea('A.I', 18), linea('B.VII', 5)],
      [linea('A.I', 20)],
    );
    expect(r[0]).toMatchObject({ importeAnterior: 20, variacion: -2 });
    expect(r[1]).toMatchObject({ importeAnterior: 0, variacion: 5 });
    expect(
      compararLineasNofcac([linea('A.I', 1)], null)[0].importeAnterior,
    ).toBeNull();
  });

  it('PyG con epígrafe 19 bis (6965) dentro del resultado antes de impuestos', () => {
    const e = estadosNofcac({
      cuentas: [
        {
          codigo: '6965',
          saldoDeudor: 10,
          dominante: 10,
          dependientes: 0,
          ajustes: 0,
        },
        {
          codigo: '7609',
          saldoDeudor: -50,
          dominante: 0,
          dependientes: 0,
          ajustes: -50,
        },
      ],
      resultadoSociosExternos: 0,
      reclasificacionSociosExternos: 0,
    });
    const p = (k: string) => e.pyg.find((l) => l.clave === k)!.importe;
    expect(p('P.19D')).toBe(-10);
    expect(p('P.A3')).toBe(40);
  });

  it('periodos comparativo y de apertura (bisiesto)', () => {
    expect(
      periodoAnterior({ desde: '2028-01-01', hasta: '2028-02-29' }),
    ).toEqual({
      desde: '2027-01-01',
      hasta: '2027-02-28',
    });
    expect(periodoApertura({ desde: '2026-01-01' })).toEqual({
      desde: '2025-01-01',
      hasta: '2025-12-31',
    });
    expect(
      exportarNofcacQuerySchema.parse({
        desde: '2026-01-01',
        hasta: '2026-12-31',
      }).alcance,
    ).toBe('basico');
  });

  it('memoria y CSV completo deterministas', () => {
    const memoria = memoriaConsolidada({
      sociedades: [
        {
          companyId: 'b',
          nombre: 'Beta',
          metodo: 'global',
          participacionPct: 80,
        },
        {
          companyId: 'a',
          nombre: 'Alfa',
          metodo: 'global',
          participacionPct: 100,
        },
      ],
      inversionPatrimonio: [],
      fondoComercioDetalle: [],
      puestaEquivalenciaDetalle: [],
      sociosExternos: {
        patrimonio: 40,
        resultado: 10,
        porSociedad: [{ companyId: 'b', patrimonio: 40, resultado: 10 }],
      },
      conciliacionIntragrupo: [],
      conversion: [],
      eliminacionesAplicadas: 1,
      ajustesTransitoAplicados: 2,
    } as unknown as Parameters<typeof memoriaConsolidada>[0]);
    expect(memoria.perimetro.map((s) => s.nombre)).toEqual(['Alfa', 'Beta']);
    expect(memoria.totales.sociosExternos).toBe(50);
    expect(memoria.totales.ajustesTransitoAplicados).toBe(2);
    const datos = {
      activo: compararLineasNofcac(cierre.activo, apertura.activo),
      patrimonioNetoPasivo: compararLineasNofcac(
        cierre.patrimonioNetoPasivo,
        null,
      ),
      pyg: compararLineasNofcac(cierre.pyg, null),
      ecpn: null,
      efe: efeConsolidado({ cierre, apertura, resultadoSociosExternos: 0 }),
      memoria,
    };
    const meta = {
      grupo: 'G',
      desde: '2026-01-01',
      hasta: '2026-12-31',
      moneda: 'EUR',
      comparativa: { desde: '2025-01-01', hasta: '2025-12-31' },
    };
    const csv = estadosNofcacCompletosACsv(datos, meta);
    expect(csv).toBe(estadosNofcacCompletosACsv(datos, meta));
    expect(csv.charCodeAt(0)).toBe(0xfeff);
    expect(csv).toContain('balance_activo;B.VII;B.VII;;180,00;100,00');
    expect(csv).toContain('memoria_socios_externos;b;Beta;total;50,00;');
    expect(csv).toContain('\r\n');
  });
});
