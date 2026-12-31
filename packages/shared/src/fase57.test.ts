import { describe, expect, it } from 'vitest';
import { calcularDevengosMes } from './fase56';
import {
  SIN_DECISIONES,
  ajusteFiscalSchema,
  ajustesDeCuentas,
  alertasSociedades,
  aplicarSaldos,
  asientoImpuestoAnual,
  asientoPagoSociedades,
  calendarioReversionNivelacion,
  casillas200,
  cuotaIntegra,
  decidirAjusteFiscalSchema,
  decisionesSociedadesQuerySchema,
  liquidarSociedades,
  modalidadPagoFraccionado,
  pagoFraccionado,
  parametrosSociedadesSchema,
  provisionImpuesto,
  saldoFiscalSchema,
  type AjusteIs,
  type ApunteIs,
  type EntradaIs,
  type EstadoModeloIs,
  type ParametrosFraccionado,
  type ParametrosIs,
  type SaldoFiscal,
} from './fase57';
import { transicion } from './maquina-estados';

// Parámetros y cifras sintéticos.
const tramos = [
  { hastaCentimos: 5_000_000n, tipoBps: 2100n },
  { hastaCentimos: null, tipoBps: 2200n },
];
const parametros: ParametrosIs = {
  tramos,
  tipoDiferidoBps: 2500n,
  binLimiteBps: 7000n,
  binMinimoCentimos: 100_000_000n,
  deduccionesLimiteBps: 2500n,
  capitalizacionBps: 2000n,
  capitalizacionLimiteBps: 2000n,
  capitalizacionAniosMantenimiento: 3,
  capitalizacionAniosPendiente: 2,
  nivelacionBps: 1000n,
  nivelacionMaximoCentimos: 100_000_000n,
  nivelacionAnios: 5,
  umbralReducidaDimensionCentimos: 1_000_000_000n,
  cifraNegociosAnteriorCentimos: 500_000_000n,
};
const liquidar = (d: Partial<EntradaIs> = {}) =>
  liquidarSociedades({
    ejercicio: 2025,
    resultadoAntesImpuestosCentimos: 10_000_000n,
    ajustes: [],
    saldos: [],
    parametros,
    decisiones: SIN_DECISIONES,
    retencionesCentimos: 0n,
    fraccionadosCentimos: 0n,
    ...d,
  });
const saldo = (d: Partial<SaldoFiscal>): SaldoFiscal => ({
  id: 's',
  clase: 'base_negativa',
  ejercicioOrigen: 2023,
  ejercicioLimite: null,
  pendienteCentimos: 1_000_000n,
  diferidoCentimos: 0n,
  ...d,
});
const ajuste = (d: Partial<AjusteIs>): AjusteIs => ({
  origen: 'manual',
  referencia: 'a',
  concepto: 'Ajuste sintético',
  clase: 'permanente',
  importeCentimos: 1n,
  saldoId: null,
  ...d,
});
const cuadra = (a: readonly ApunteIs[]) =>
  expect(a.reduce((t, x) => t + x.importeCentimos, 0n)).toBe(0n);

describe('cuota íntegra por tramos', () => {
  it('aplica cada tipo a su parte y redondea una sola vez', () => {
    expect(cuotaIntegra(0n, tramos)).toBe(0n);
    expect(cuotaIntegra(5_000_000n, tramos)).toBe(1_050_000n);
    expect(cuotaIntegra(5_000_100n, tramos)).toBe(1_050_022n);
    expect(cuotaIntegra(10_000_000n, tramos)).toBe(2_150_000n);
    const unico = [{ hastaCentimos: null, tipoBps: 2500n }];
    expect([1n, 2n, 3n].map((b) => cuotaIntegra(b, unico))).toEqual([
      0n,
      1n,
      1n,
    ]);
    // Dos medios céntimos en tramos distintos suman uno, no dos.
    expect(
      cuotaIntegra(4n, [
        { hastaCentimos: 2n, tipoBps: 2500n },
        { hastaCentimos: null, tipoBps: 2500n },
      ]),
    ).toBe(1n);
  });
});

describe('liquidación', () => {
  const completa = () =>
    liquidar({
      ajustes: [
        ajuste({ importeCentimos: 200_000n }),
        ajuste({ clase: 'temporaria', importeCentimos: 300_000n }),
      ],
      saldos: [
        saldo({ id: 'bin', diferidoCentimos: 250_000n }),
        saldo({
          id: 'ded',
          clase: 'deduccion',
          ejercicioOrigen: 2025,
          pendienteCentimos: 500_000n,
        }),
      ],
      decisiones: {
        incrementoFondosPropiosCentimos: 4_000_000n,
        nivelacionCentimos: 870_000n,
        bonificacionesCentimos: 72_600n,
        activarCreditos: false,
      },
      retencionesCentimos: 100_000n,
      fraccionadosCentimos: 300_000n,
    });

  it('encadena ajustes, reservas, bases negativas, cuota y pagos a cuenta', () => {
    const l = completa();
    expect(l).toMatchObject({
      basePreviaCentimos: 10_500_000n,
      capitalizacion: {
        derechoCentimos: 800_000n,
        limiteCentimos: 2_100_000n,
        aplicadaCentimos: 800_000n,
      },
      basesNegativas: { compensadasCentimos: 1_000_000n },
      nivelacion: {
        empresaReducidaDimension: true,
        maximaCentimos: 870_000n,
        minoracionCentimos: 870_000n,
        adicionCentimos: 0n,
      },
      baseImponibleCentimos: 7_830_000n,
      cuotaIntegraCentimos: 1_672_600n,
      deduccionesCentimos: 400_000n,
      cuotaLiquidaCentimos: 1_200_000n,
      cuotaDiferencialCentimos: 800_000n,
      gastoDiferidoCentimos: 392_500n,
      gastoImpuestoCentimos: 1_592_500n,
      tipoEfectivo: { contableBps: 1593n, cajaBps: 1200n },
    });
    expect(l.avisos).toEqual([
      'DOTAR_RESERVA_CAPITALIZACION',
      'DOTAR_RESERVA_NIVELACION',
    ]);
    expect(
      l.nuevosSaldos.map((s) => [
        s.clase,
        s.importeCentimos,
        s.ejercicioLimite,
      ]),
    ).toEqual([
      ['temporaria_deducible', 300_000n, null],
      ['capitalizacion', 800_000n, 2028],
      ['nivelacion', 870_000n, 2030],
    ]);
  });

  it('el asiento anual descuenta lo devengado, salda la 473 y cuadra', () => {
    const l = completa();
    const asiento = asientoImpuestoAnual(l, {
      devengadoCentimos: 1_000_000n,
      pagosACuenta: [{ cuenta: '4730', netoDeudorCentimos: 400_000n }],
    });
    expect(
      Object.fromEntries(asiento.map((a) => [a.cuenta, a.importeCentimos])),
    ).toEqual({
      '6300': 200_000n,
      '6301': 392_500n,
      '4740': 75_000n,
      '4745': -250_000n,
      '4790': -217_500n,
      '4730': -400_000n,
      '4752': 200_000n,
    });
    cuadra(asiento);
  });

  it('una cuota diferencial negativa queda en 4709 y vacía la 4752', () => {
    const l = liquidar({ fraccionadosCentimos: 2_500_000n });
    const asiento = asientoImpuestoAnual(l, {
      devengadoCentimos: 2_000_000n,
      pagosACuenta: [{ cuenta: '4730', netoDeudorCentimos: 2_500_000n }],
    });
    expect(asiento).toEqual([
      { cuenta: '6300', importeCentimos: 150_000n },
      { cuenta: '4730', importeCentimos: -2_500_000n },
      { cuenta: '4752', importeCentimos: 2_000_000n },
      { cuenta: '4709', importeCentimos: 350_000n },
    ]);
    cuadra(asiento);
    expect(
      asientoPagoSociedades('200', l.cuotaDiferencialCentimos, '5720'),
    ).toEqual([
      { cuenta: '4709', importeCentimos: -350_000n },
      { cuenta: '5720', importeCentimos: 350_000n },
    ]);
    expect(asientoPagoSociedades('202', 5n, '5720')[0].cuenta).toBe('4730');
    expect(asientoPagoSociedades('200', 5n, '5720')[0].cuenta).toBe('4752');
  });

  it('limita la compensación de bases negativas y respeta el mínimo admitido', () => {
    const saldos = [saldo({ pendienteCentimos: 20_000_000n })];
    const sinMinimo = { ...parametros, binMinimoCentimos: 0n };
    const l = liquidar({ saldos, parametros: sinMinimo });
    expect(l.basesNegativas.compensadasCentimos).toBe(7_000_000n);
    expect(l.baseImponibleCentimos).toBe(3_000_000n);
    expect(
      liquidar({
        saldos,
        parametros: { ...sinMinimo, binMinimoCentimos: 8_000_000n },
      }).basesNegativas.compensadasCentimos,
    ).toBe(8_000_000n);
    expect(liquidar({ saldos }).baseImponibleCentimos).toBe(0n);
    // Una base del propio ejercicio o posterior no se compensa.
    expect(
      liquidar({ saldos: [saldo({ ejercicioOrigen: 2025 })] }).basesNegativas
        .compensadasCentimos,
    ).toBe(0n);
  });

  it('una pérdida genera base negativa, sin cuota, y el crédito solo si se pide', () => {
    const d = { resultadoAntesImpuestosCentimos: -4_000_000n };
    const l = liquidar(d);
    expect(l).toMatchObject({
      baseImponibleCentimos: -4_000_000n,
      cuotaLiquidaCentimos: 0n,
      gastoImpuestoCentimos: 0n,
      tipoEfectivo: { contableBps: null, cajaBps: null },
    });
    const con = liquidar({
      ...d,
      decisiones: { ...SIN_DECISIONES, activarCreditos: true },
    });
    expect(con.nuevosSaldos).toMatchObject([
      {
        clase: 'base_negativa',
        importeCentimos: 4_000_000n,
        diferidoCentimos: 1_000_000n,
      },
    ]);
    expect(con.gastoDiferidoCentimos).toBe(-1_000_000n);
  });

  it('nivelación: adiciona lo vencido y lo que absorbe la pérdida', () => {
    const saldos = [
      saldo({
        id: 'v',
        clase: 'nivelacion',
        ejercicioOrigen: 2020,
        ejercicioLimite: 2025,
        pendienteCentimos: 100_000n,
        diferidoCentimos: 25_000n,
      }),
      saldo({
        id: 'n',
        clase: 'nivelacion',
        ejercicioLimite: 2028,
        pendienteCentimos: 900_000n,
        diferidoCentimos: 225_000n,
      }),
    ];
    const gana = liquidar({ saldos });
    expect(gana.nivelacion.adicionCentimos).toBe(100_000n);
    expect(gana.baseImponibleCentimos).toBe(10_100_000n);
    expect(gana.gastoDiferidoCentimos).toBe(-25_000n);
    const pierde = liquidar({
      saldos,
      resultadoAntesImpuestosCentimos: -400_000n,
    });
    expect(pierde.nivelacion.adicionCentimos).toBe(400_000n);
    expect(pierde.baseImponibleCentimos).toBe(0n);
    // 300.000 de 900.000: un tercio del diferido.
    expect(pierde.movimientos).toContainEqual({
      saldoId: 'n',
      clase: 'nivelacion',
      importeCentimos: 300_000n,
      diferidoCentimos: 75_000n,
    });
    expect(calendarioReversionNivelacion(saldos)).toEqual([
      { ejercicio: 2025, importeCentimos: 100_000n },
      { ejercicio: 2028, importeCentimos: 900_000n },
    ]);
  });

  it('nivelación: exige empresa de reducida dimensión y no pasa del máximo', () => {
    const decisiones = { ...SIN_DECISIONES, nivelacionCentimos: 1_000_001n };
    const l = liquidar({ decisiones });
    expect(l.avisos).toContain('NIVELACION_EXCEDE_LIMITE');
    expect(l.nivelacion.minoracionCentimos).toBe(1_000_000n);
    const con = (cifraNegociosAnteriorCentimos: bigint | null) =>
      liquidar({
        decisiones,
        parametros: { ...parametros, cifraNegociosAnteriorCentimos },
      });
    expect(con(1_000_000_000n).nivelacion).toMatchObject({
      empresaReducidaDimension: false,
      minoracionCentimos: 0n,
    });
    expect(con(null).avisos).toEqual(['FALTA_CIFRA_NEGOCIOS']);
  });

  it('capitalización: el exceso queda pendiente y se aplica antes que el derecho nuevo', () => {
    const l = liquidar({
      decisiones: {
        ...SIN_DECISIONES,
        incrementoFondosPropiosCentimos: 9_000_000n,
      },
      saldos: [
        saldo({
          clase: 'capitalizacion_pendiente',
          ejercicioLimite: 2025,
          pendienteCentimos: 500_000n,
        }),
        saldo({
          id: 'caducada',
          clase: 'capitalizacion_pendiente',
          ejercicioLimite: 2024,
        }),
      ],
    });
    expect(l.capitalizacion).toEqual({
      derechoCentimos: 1_800_000n,
      limiteCentimos: 2_000_000n,
      aplicadaCentimos: 2_000_000n,
    });
    expect(l.movimientos).toHaveLength(1);
    expect(l.nuevosSaldos).toMatchObject([
      { clase: 'capitalizacion', importeCentimos: 1_800_000n },
      {
        clase: 'capitalizacion_pendiente',
        importeCentimos: 300_000n,
        ejercicioLimite: 2027,
      },
    ]);
  });

  it('las temporarias revierten contra su saldo y nunca de más', () => {
    const saldos = [
      saldo({
        id: 't',
        clase: 'temporaria_deducible',
        pendienteCentimos: 300_000n,
        diferidoCentimos: 75_000n,
      }),
    ];
    const revertir = (importeCentimos: bigint, saldoId = 't') =>
      liquidar({
        saldos,
        ajustes: [ajuste({ clase: 'temporaria', importeCentimos, saldoId })],
      });
    const l = revertir(-300_000n);
    expect(l.baseImponibleCentimos).toBe(9_700_000n);
    expect(l.gastoDiferidoCentimos).toBe(75_000n);
    expect(l.nuevosSaldos).toEqual([]);
    for (const mal of [-300_001n, 1n])
      expect(() => revertir(mal)).toThrow(RangeError);
    expect(() => revertir(-1n, 'otro')).toThrow(RangeError);
  });

  it('avisa de un crédito reconocido que ya ha caducado y de retenciones negativas', () => {
    expect(
      liquidar({
        saldos: [
          saldo({
            clase: 'deduccion',
            ejercicioLimite: 2024,
            diferidoCentimos: 10n,
          }),
        ],
        retencionesCentimos: -1n,
      }).avisos,
    ).toEqual(['CREDITO_FISCAL_CADUCADO', 'PAGOS_A_CUENTA_DESCUADRADOS']);
  });

  it('un cambio de parámetros cambia la cuota sin tocar código', () => {
    const otro = {
      ...parametros,
      tramos: [{ hastaCentimos: null, tipoBps: 2500n }],
    };
    expect(liquidar().cuotaIntegraCentimos).toBe(2_150_000n);
    expect(liquidar({ parametros: otro }).cuotaIntegraCentimos).toBe(
      2_500_000n,
    );
  });

  it('las casillas 00501 + 00301 reconstruyen el resultado antes de impuestos', () => {
    const l = completa();
    const c = new Map(
      casillas200(l, { '1P': 300_000n }).map((x) => [
        x.casilla,
        x.importeCentimos,
      ]),
    );
    expect(c.get('00501')! + c.get('00301')!).toBe(10_000_000n);
    expect(
      10_000_000n +
        c.get('00417')! -
        c.get('00418')! -
        c.get('01032')! -
        c.get('00547')! -
        c.get('01033')! +
        c.get('01034')!,
    ).toBe(c.get('00552'));
    expect(c.get('00601')).toBe(300_000n);
    expect(c.get('00611')).toBe(800_000n);
  });
});

describe('ajustes de cuentas y saldos', () => {
  it('toma las cuentas marcadas, nunca la 630, con su signo', () => {
    const c = (
      codigo: string,
      tratamiento: string | null,
      netoDeudorCentimos: bigint,
    ) => ({ codigo, nombre: codigo, tratamiento, netoDeudorCentimos });
    expect(
      ajustesDeCuentas([
        c('7780', 'no_deducible', -50n),
        c('6781', 'no_deducible', 100n),
        c('6940', 'diferencia_temporaria', 30n),
        c('6300', 'no_deducible', 999n),
        c('6290', 'deducible', 10n),
        c('6400', null, 10n),
        c('6250', 'no_deducible', 0n),
      ]).map((a) => [a.referencia, a.clase, a.importeCentimos]),
    ).toEqual([
      ['6781', 'permanente', 100n],
      ['6940', 'temporaria', 30n],
      ['7780', 'permanente', -50n],
    ]);
  });

  it('consume primero lo que antes caduca y agota el diferido exacto', () => {
    const s = [
      saldo({ id: 'b', pendienteCentimos: 3n, diferidoCentimos: 1n }),
      saldo({ id: 'a', ejercicioLimite: 2026, pendienteCentimos: 5n }),
    ];
    expect(
      aplicarSaldos(s, 7n).map((m) => [m.saldoId, m.importeCentimos]),
    ).toEqual([
      ['a', 5n],
      ['b', 2n],
    ]);
    expect(aplicarSaldos(s, 8n)[1].diferidoCentimos).toBe(1n);
    expect(aplicarSaldos(s, 0n)).toEqual([]);
  });
});

describe('pagos fraccionados', () => {
  const p: ParametrosFraccionado = {
    umbralBaseCentimos: 600_000_000n,
    opcionBase: false,
    cuotaBps: 1800n,
    baseBps: 1700n,
    umbralMinimoCentimos: 1_000_000_000n,
    minimoBps: 2300n,
    cifraNegociosAnteriorCentimos: 600_000_000n,
  };
  const pago = (
    d: Partial<ParametrosFraccionado> = {},
    e: Partial<Parameters<typeof pagoFraccionado>[0]> = {},
  ) =>
    pagoFraccionado({
      parametros: { ...p, ...d },
      cuotaReferenciaCentimos: 1_000_000n,
      baseAcumuladaCentimos: 10_000_000n,
      resultadoAcumuladoCentimos: 10_000_000n,
      retencionesCentimos: 50_000n,
      anterioresCentimos: 600_000n,
      ...e,
    });

  it('la modalidad cambia al superar el umbral o por opción', () => {
    expect(modalidadPagoFraccionado(p)).toBe('cuota');
    expect(
      modalidadPagoFraccionado({
        ...p,
        cifraNegociosAnteriorCentimos: 600_000_001n,
      }),
    ).toBe('base');
    expect(modalidadPagoFraccionado({ ...p, opcionBase: true })).toBe('base');
    expect(
      modalidadPagoFraccionado({ ...p, cifraNegociosAnteriorCentimos: null }),
    ).toBeNull();
  });

  it('por cuota, por base con pagos anteriores y con el mínimo', () => {
    expect(pago().importeCentimos).toBe(180_000n);
    expect(pago({}, { cuotaReferenciaCentimos: null }).avisos).toEqual([
      'FALTA_CUOTA_REFERENCIA',
    ]);
    expect(pago({}, { cuotaReferenciaCentimos: -5n }).importeCentimos).toBe(0n);
    expect(pago({ opcionBase: true }).importeCentimos).toBe(1_050_000n);
    expect(
      pago({ cifraNegociosAnteriorCentimos: 1_000_000_000n }),
    ).toMatchObject({
      modalidad: 'base',
      minimoCentimos: 1_700_000n,
      importeCentimos: 1_700_000n,
    });
    expect(
      pago({ opcionBase: true }, { baseAcumuladaCentimos: -1n })
        .importeCentimos,
    ).toBe(0n);
    expect(pago({ cifraNegociosAnteriorCentimos: null }).avisos).toEqual([
      'FALTA_CIFRA_NEGOCIOS',
    ]);
  });
});

describe('devengo mensual con los parámetros del impuesto', () => {
  it('suma los ajustes permanentes y sustituye al tipo único de la Fase 56', () => {
    expect(provisionImpuesto(4_000_000n, 1_000_000n, tramos)).toBe(1_050_000n);
    expect(provisionImpuesto(-4_000_000n, 1_000_000n, tramos)).toBe(0n);
    const devengo = (
      impuestoDebido?: (base: bigint, contabilizado: bigint) => bigint,
    ) =>
      calcularDevengosMes({
        mes: 3,
        corte: '2026-03-31',
        parametros: null,
        polizas: [],
        pagasDevengadasCentimos: 0n,
        personalCentimos: 0n,
        resultadoAntesImpuestosCentimos: 4_000_000n,
        impuestoContabilizadoCentimos: 50_000n,
        impuestoDebido,
      });
    expect(devengo().faltanParametros).toEqual(['impuesto']);
    const con = devengo((base) => provisionImpuesto(base, 1_000_000n, tramos));
    expect(con.faltanParametros).toEqual([]);
    expect(con.lineas).toMatchObject([
      { concepto: 'impuesto', importeCentimos: 1_000_000n },
    ]);
    expect(devengo((_b, ya) => ya).lineas).toEqual([]);
  });
});

describe('alertas del impuesto', () => {
  const m = (d: Partial<EstadoModeloIs>): EstadoModeloIs => ({
    modelo: '202',
    periodo: '1P',
    terminado: true,
    limite: '2025-04-20',
    diasRestantes: 30,
    estado: 'sin_preparar',
    importeCentimos: null,
    pagado: false,
    desfasado: false,
    insuficienteCentimos: 0n,
    ...d,
  });
  const codigos = (modelo: Partial<EstadoModeloIs>, ajustesSinDecidir = 0) =>
    alertasSociedades({
      conParametros: true,
      diasAviso: 15,
      modelos: [m(modelo)],
      ajustesSinDecidir,
    }).map((a) => a.codigo);

  it('sin parámetros solo avisa de eso', () => {
    expect(
      alertasSociedades({
        conParametros: false,
        diasAviso: 15,
        modelos: [],
        ajustesSinDecidir: 3,
      }).map((a) => a.codigo),
    ).toEqual(['sin_parametros']);
  });

  it('el plazo avisa en sus límites y calla al presentar', () => {
    expect(codigos({ diasRestantes: 16 })).toEqual([]);
    for (const diasRestantes of [0, 15])
      expect(codigos({ diasRestantes })).toEqual(['vencimiento_proximo']);
    expect(codigos({ diasRestantes: -1 })).toEqual(['plazo_vencido']);
    expect(codigos({ limite: null, diasRestantes: null })).toEqual([
      'sin_fecha_limite',
    ]);
    const presentado = { estado: 'presentado', importeCentimos: 5n } as const;
    expect(codigos({ ...presentado, diasRestantes: -1 })).toEqual([
      'pendiente_pago',
    ]);
    expect(codigos({ ...presentado, pagado: true })).toEqual([]);
    expect(codigos({ ...presentado, importeCentimos: 0n })).toEqual([]);
  });

  it('desfase, insuficiencia, ajustes y modelos por presentar', () => {
    expect(codigos({ estado: 'revisado', desfasado: true })).toEqual([
      'desfasado',
      'pendiente_presentar',
    ]);
    const presentado = {
      estado: 'presentado',
      pagado: true,
      desfasado: true,
    } as const;
    // El 202 presentado avisa por el importe; el 200, por el desfase.
    expect(codigos({ ...presentado, insuficienteCentimos: 1n })).toEqual([
      'fraccionado_insuficiente',
    ]);
    expect(codigos({ ...presentado, modelo: '200' })).toEqual(['desfasado']);
    expect(codigos({}, 2)).toEqual(['ajustes_sin_decidir']);
  });
});

describe('estados y entradas', () => {
  it('un modelo presentado y un ajuste anulado son terminales', () => {
    expect(transicion('corporate_tax_return', 'revisado', 'anulado')).toBe(
      'anulado',
    );
    expect(() =>
      transicion('corporate_tax_return', 'presentado', 'anulado'),
    ).toThrow();
    expect(() => transicion('tax_adjustment', 'anulada', 'aprobada')).toThrow();
    expect(() => transicion('tax_reserve', 'anulada', 'activa')).toThrow();
  });

  it('valida tramos, importes, reversiones y saldos', () => {
    const validos = {
      tramos: [
        { hastaCentimos: '5000000', tipoBps: 2100 },
        { hastaCentimos: null, tipoBps: 2200 },
      ],
      tipoDiferidoBps: 2500,
      binLimiteBps: 7000,
      binMinimoCentimos: '100000000',
      deduccionesLimiteBps: 2500,
      capitalizacionBps: 2000,
      capitalizacionLimiteBps: 2000,
      capitalizacionAniosMantenimiento: 3,
      capitalizacionAniosPendiente: 2,
      nivelacionBps: 1000,
      nivelacionMaximoCentimos: '100000000',
      nivelacionAnios: 5,
      umbralReducidaDimensionCentimos: '1000000000',
      umbralFraccionadoBaseCentimos: '600000000',
      fraccionadoCuotaBps: 1800,
      fraccionadoBaseBps: 1700,
      umbralFraccionadoMinimoCentimos: '1000000000',
      fraccionadoMinimoBps: 2300,
      norma: 'Norma sintética',
    };
    const vale = (d: object) =>
      parametrosSociedadesSchema.safeParse({ ...validos, ...d }).success;
    expect(vale({})).toBe(true);
    const t = (...topes: (string | null)[]) => ({
      tramos: topes.map((hastaCentimos) => ({ hastaCentimos, tipoBps: 1 })),
    });
    for (const mal of [
      t(),
      t('5'),
      t(null, null),
      t('5', '5', null),
      t('1.5', null),
      { tipoDiferidoBps: 25.5 },
      { binMinimoCentimos: '-1' },
      { otro: 1 },
      { calendario: [{ modelo: '200', periodo: '1P', limite: '2026-07-25' }] },
    ])
      expect(vale(mal)).toBe(false);

    const a = {
      fecha: '2025-06-30',
      clase: 'permanente',
      importeCentimos: '-100',
      motivo: 'Motivo',
      referencia: 'Documento',
    };
    expect(ajusteFiscalSchema.safeParse(a).success).toBe(true);
    for (const mal of [
      { importeCentimos: '0' },
      { importeCentimos: '-0' },
      { importeCentimos: 'x' },
      { saldoId: '00000000-0000-4000-8000-000000000000' },
      { fecha: '2025-02-30' },
    ])
      expect(ajusteFiscalSchema.safeParse({ ...a, ...mal }).success).toBe(
        false,
      );
    expect(
      decidirAjusteFiscalSchema.safeParse({ estado: 'rechazada' }).success,
    ).toBe(false);

    const s = {
      clase: 'nivelacion',
      ejercicioOrigen: 2023,
      ejercicioLimite: 2028,
      importeCentimos: '1000',
      diferidoCentimos: '250',
      descripcion: 'Saldo inicial',
    };
    expect(saldoFiscalSchema.safeParse(s).success).toBe(true);
    for (const mal of [
      { ejercicioLimite: null },
      { ejercicioLimite: 2022 },
      { diferidoCentimos: '1001' },
      { clase: 'capitalizacion' },
    ])
      expect(saldoFiscalSchema.safeParse({ ...s, ...mal }).success).toBe(false);
    expect(decisionesSociedadesQuerySchema.parse({})).toEqual({
      incrementoFondosPropiosCentimos: '0',
      nivelacionCentimos: '0',
      bonificacionesCentimos: '0',
      activarCreditos: false,
    });
  });
});
