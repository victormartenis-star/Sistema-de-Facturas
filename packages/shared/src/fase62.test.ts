import { describe, expect, it } from 'vitest';
import {
  alertasFiscales,
  asientoLiquidacionIva,
  asientoPagoIva,
  asientoPagoRetenciones,
  borrador303,
  borradorRetenciones,
  casillaConDetalle,
  casillas303,
  conciliarIvaContable,
  facturasDeCasilla303,
  fechaIva,
  incoherenciaTratamiento,
  libroRegistroIva,
  operaciones347,
  operaciones349,
  periodicidadIva,
  periodicidadModelo,
  periodoFiscal,
  periodosDelEjercicio,
  plazoSii,
  regimenFiscalSchema,
  regimenPorVolumen,
  resumen390,
  resumenAnualRetenciones,
  retencionIrpfSchema,
  type ApunteFiscal,
  type Borrador303,
  type FacturaIva,
  type RetencionIrpf,
} from './fase62';

let n = 0;
/** Factura sintética de una línea por tipo: `[base en céntimos, tipo en pb]`. */
const factura = (
  clase: 'compra' | 'venta',
  lineas: [bigint, bigint][],
  d: Partial<FacturaIva> = {},
): FacturaIva => {
  const isp = d.isp ?? false;
  const t = d.tratamiento ?? (isp ? 'isp' : 'sujeto');
  const base = lineas.reduce((s, [b]) => s + b, 0n);
  // Solo importes que dan cuota exacta: el redondeo se prueba aparte.
  const cuota =
    t === 'sujeto'
      ? lineas.reduce((s, [b, tipo]) => s + (b * tipo) / 10_000n, 0n)
      : 0n;
  n += 1;
  return {
    facturaId: `f${n}`,
    numero: `S-${String(n).padStart(4, '0')}`,
    clase,
    terceroId: 't1',
    nif: 'B00000000',
    nombre: 'Tercero sintético',
    fechaExpedicion: '2026-02-10',
    fechaOperacion: null,
    fechaRegistro: null,
    tratamiento: null,
    isp,
    rectificativa: false,
    bienInversion: false,
    baseCentimos: base,
    cuotaCentimos: cuota,
    garantiaCentimos: 0n,
    irpfCentimos: 0n,
    lineas: lineas.map(([baseCentimos, tipoBps]) => ({
      baseCentimos,
      tipoBps,
    })),
    ...d,
  };
};
const T1 = periodoFiscal('2026-T1');
const borrador = (
  facturas: FacturaIva[],
  d: Partial<Parameters<typeof borrador303>[0]> = {},
) =>
  borrador303({
    libro: libroRegistroIva(facturas, T1),
    prorrataBps: 10_000n,
    pendienteCentimos: 0n,
    solicitaDevolucion: false,
    ...d,
  });
const suma = (a: ApunteFiscal[]) =>
  a.reduce((s, x) => s + x.importeCentimos, 0n);
const cuentas = (a: ApunteFiscal[]) =>
  Object.fromEntries(a.map((x) => [x.cuenta, x.importeCentimos]));

describe('periodos y periodicidad', () => {
  it('trimestre, mes (bisiesto incluido) y año', () => {
    expect(T1).toMatchObject({
      tipo: 'trimestral',
      desde: '2026-01-01',
      hasta: '2026-03-31',
      ultimo: false,
    });
    expect(periodoFiscal('2028-M02').hasta).toBe('2028-02-29');
    expect(periodoFiscal('2026-M12').ultimo).toBe(true);
    expect(periodoFiscal('2026')).toMatchObject({
      tipo: 'anual',
      hasta: '2026-12-31',
    });
    for (const malo of ['2026-T5', '2026-M13', '2026-M1', '26', ''])
      expect(() => periodoFiscal(malo)).toThrow();
    expect(periodosDelEjercicio(2026, 'mensual')).toHaveLength(12);
    expect(periodosDelEjercicio(2026, 'trimestral')[3]).toBe('2026-T4');
  });
  it('el SII hace mensual el IVA pero no las retenciones', () => {
    const pyme = {
      regimen: 'pyme',
      sii: false,
      devolucionMensual: false,
    } as const;
    expect(periodicidadIva(pyme)).toBe('trimestral');
    expect(periodicidadModelo('303', { ...pyme, sii: true })).toBe('mensual');
    expect(periodicidadModelo('111', { ...pyme, sii: true })).toBe(
      'trimestral',
    );
    expect(
      periodicidadModelo('111', { ...pyme, regimen: 'gran_empresa' }),
    ).toBe('mensual');
    expect(periodicidadModelo('390', pyme)).toBe('anual');
  });
  it('el umbral llega por parámetro y solo se supera por encima', () => {
    expect(regimenPorVolumen(null, 100n)).toBeNull();
    expect(regimenPorVolumen(100n, 100n)).toBe('pyme');
    expect(regimenPorVolumen(101n, 100n)).toBe('gran_empresa');
  });
});

describe('libro registro de IVA', () => {
  it('redondea la cuota por tipo, no por línea, y simétrica en negativo', () => {
    const [f] = libroRegistroIva(
      [
        factura(
          'venta',
          [
            [5n, 1000n],
            [5n, 1000n],
            [10_050n, 2100n],
          ],
          { cuotaCentimos: 2_112n },
        ),
      ],
      T1,
    );
    expect(f.desglose.map((d) => d.cuotaCentimos)).toEqual([1n, 2_111n]);
    expect(f.avisos).toEqual([]);
    const [r] = libroRegistroIva(
      [factura('venta', [[-10_050n, 2100n]], { cuotaCentimos: -2_111n })],
      T1,
    );
    expect(r.desglose[0].cuotaCentimos).toBe(-2_111n);
  });
  it('sitúa por devengo las emitidas y autoliquidadas y por registro las recibidas', () => {
    const f = {
      clase: 'compra' as const,
      isp: false,
      fechaExpedicion: '2026-03-30',
      fechaOperacion: '2026-03-15',
      fechaRegistro: '2026-04-02',
    };
    expect(fechaIva(f)).toBe('2026-04-02');
    expect(fechaIva({ ...f, isp: true })).toBe('2026-03-15');
    expect(fechaIva({ ...f, clase: 'venta' })).toBe('2026-03-15');
    expect(fechaIva({ ...f, fechaRegistro: null })).toBe('2026-03-30');
    const c = factura('compra', [[10_000n, 2100n]], {
      fechaExpedicion: '2026-03-30',
      fechaRegistro: '2026-04-02',
    });
    expect(libroRegistroIva([c], T1)).toHaveLength(0);
    expect(libroRegistroIva([c], periodoFiscal('2026-T2'))).toHaveLength(1);
  });
  it('avisa de descuadres, tratamientos incoherentes, tipo 0 sin declarar y NIF', () => {
    const avisos = (f: FacturaIva) => libroRegistroIva([f], T1)[0].avisos;
    expect(
      avisos(factura('venta', [[10_000n, 2100n]], { cuotaCentimos: 2_099n })),
    ).toEqual(['importes_no_cuadran']);
    expect(avisos(factura('venta', [[10_000n, 0n]]))).toEqual([
      'tipo_cero_sin_tratamiento',
    ]);
    expect(
      avisos(factura('venta', [[10_000n, 0n]], { tratamiento: 'exento' })),
    ).toEqual([]);
    expect(
      avisos(
        factura('compra', [[10_000n, 2100n]], {
          tratamiento: 'isp',
          nif: null,
        }),
      ),
    ).toEqual(['tratamiento_incoherente', 'sin_nif']);
  });
  it('coherencia del tratamiento con la factura', () => {
    const c = (d: Partial<Parameters<typeof incoherenciaTratamiento>[0]>) =>
      incoherenciaTratamiento({
        clase: 'compra',
        isp: false,
        cuotaCentimos: 0n,
        tratamiento: 'sujeto',
        ...d,
      });
    expect(c({})).toBeNull();
    expect(c({ isp: true })).not.toBeNull();
    expect(c({ tratamiento: 'intracomunitaria_bienes' })).not.toBeNull();
    expect(c({ tratamiento: 'intracomunitaria_bienes', isp: true })).toBeNull();
    expect(
      c({ tratamiento: 'intracomunitaria_bienes', clase: 'venta' }),
    ).toBeNull();
    expect(c({ tratamiento: 'exento', cuotaCentimos: 1n })).not.toBeNull();
    expect(c({ tratamiento: 'exento', isp: true })).not.toBeNull();
  });
});

describe('modelo 303', () => {
  it('tipos 0, 4, 10 y 21, con garantía que no reduce la base', () => {
    const b = borrador([
      factura(
        'venta',
        [
          [100_000n, 0n],
          [100_000n, 400n],
          [100_000n, 1000n],
          [100_000n, 2100n],
        ],
        { garantiaCentimos: 20_000n },
      ),
      factura('compra', [[50_000n, 2100n]]),
      factura('compra', [[10_000n, 2100n]], { bienInversion: true }),
    ]);
    expect(b.devengado.porTipo.map((g) => g.cuotaCentimos)).toEqual([
      0n,
      4_000n,
      10_000n,
      21_000n,
    ]);
    expect(b.deducible.corrientes.deducibleCentimos).toBe(10_500n);
    expect(b.deducible.inversion.deducibleCentimos).toBe(2_100n);
    expect(b.resultado).toEqual({
      ingresarCentimos: 22_400n,
      compensarCentimos: 0n,
      devolverCentimos: 0n,
    });
    const casilla = Object.fromEntries(
      casillas303(b).map((c) => [c.casilla ?? c.concepto, c.importeCentimos]),
    );
    expect(casilla).toMatchObject({
      '03': 4_000n,
      '07': 100_000n,
      '27': 35_000n,
      '45': 12_600n,
      '71': 22_400n,
      'Régimen general al 0 %: base': 100_000n,
    });
    expect(cuentas(asientoLiquidacionIva(b))).toEqual({
      '4770': 35_000n,
      '4720': -12_600n,
      '4750': -22_400n,
    });
  });
  it('ISP: la recibida suma en los dos lados y la emitida solo informa', () => {
    const b = borrador([
      factura('compra', [[200_000n, 2100n]], { isp: true }),
      factura('venta', [[300_000n, 2100n]], { isp: true }),
    ]);
    expect(b.devengado.isp).toEqual({
      baseCentimos: 200_000n,
      cuotaCentimos: 42_000n,
    });
    expect(b.deducible.corrientes.deducibleCentimos).toBe(42_000n);
    expect(b.informativas.ispEmitidas).toBe(300_000n);
    expect(b.resultadoPrevioCentimos).toBe(0n);
    // Nada en el mayor: no hay asiento que liquidar.
    expect(b.contable).toEqual({ cuota477Centimos: 0n, cuota472Centimos: 0n });
    expect(asientoLiquidacionIva(b)).toEqual([]);
  });
  it('rectificativas en su propio apartado, con su signo', () => {
    const b = borrador([
      factura('venta', [[100_000n, 2100n]]),
      factura('venta', [[-40_000n, 2100n]], { rectificativa: true }),
      factura('compra', [[-10_000n, 1000n]], { rectificativa: true }),
    ]);
    expect(b.devengado.rectificaciones.cuotaCentimos).toBe(-8_400n);
    expect(b.deducible.rectificaciones.deducibleCentimos).toBe(-1_000n);
    expect(b.resultadoPrevioCentimos).toBe(13_600n);
    expect(suma(asientoLiquidacionIva(b))).toBe(0n);
  });
  it('intracomunitarias, exentas y no sujetas', () => {
    const b = borrador([
      factura('compra', [[100_000n, 2100n]], {
        isp: true,
        tratamiento: 'intracomunitaria_bienes',
        bienInversion: true,
      }),
      factura('venta', [[70_000n, 0n]], {
        tratamiento: 'intracomunitaria_bienes',
      }),
      factura('venta', [[30_000n, 0n]], {
        tratamiento: 'intracomunitaria_servicios',
      }),
      factura('venta', [[20_000n, 0n]], { tratamiento: 'no_sujeto' }),
      factura('venta', [[10_000n, 0n]], { tratamiento: 'exento' }),
      factura('compra', [[99_000n, 0n]], { tratamiento: 'exento' }),
    ]);
    expect(b.devengado.intracomunitarias.cuotaCentimos).toBe(21_000n);
    expect(b.deducible.intracomunitariasInversion.deducibleCentimos).toBe(
      21_000n,
    );
    expect(b.informativas).toEqual({
      entregasIntracomunitarias: 100_000n,
      noSujetas: 20_000n,
      ispEmitidas: 0n,
      exentas: 10_000n,
    });
    expect(b.devengado.porTipo).toEqual([]);
    expect(b.resultadoPrevioCentimos).toBe(0n);
  });
  it('compensa saldos anteriores, genera nuevos y solo devuelve si se pide', () => {
    const venta = factura('venta', [[100_000n, 2100n]]);
    const compra = factura('compra', [[200_000n, 2100n]]);
    expect(borrador([venta], { pendienteCentimos: 5_000n })).toMatchObject({
      compensacion: { aplicadaCentimos: 5_000n, siguienteCentimos: 0n },
      resultado: { ingresarCentimos: 16_000n },
    });
    expect(borrador([venta], { pendienteCentimos: 50_000n })).toMatchObject({
      compensacion: { aplicadaCentimos: 21_000n, siguienteCentimos: 29_000n },
      resultado: { ingresarCentimos: 0n, compensarCentimos: 0n },
    });
    const aFavor = borrador([venta, compra], { pendienteCentimos: 1_000n });
    expect(aFavor).toMatchObject({
      compensacion: { aplicadaCentimos: 0n, siguienteCentimos: 22_000n },
      resultado: { compensarCentimos: 21_000n, devolverCentimos: 0n },
    });
    expect(cuentas(asientoLiquidacionIva(aFavor))['4700']).toBe(21_000n);
    const devuelve = borrador([venta, compra], {
      pendienteCentimos: 1_000n,
      solicitaDevolucion: true,
    });
    expect(devuelve).toMatchObject({
      compensacion: { siguienteCentimos: 0n },
      resultado: { compensarCentimos: 0n, devolverCentimos: 22_000n },
    });
    expect(cuentas(asientoPagoIva(devuelve, '5720'))).toEqual({
      '4700': -22_000n,
      '5720': 22_000n,
    });
  });
  it('la prorrata lleva a gasto lo no deducible y se regulariza a fin de año', () => {
    const f = [
      factura('venta', [[100_000n, 2100n]]),
      factura('compra', [[50_000n, 2100n]]),
      factura('compra', [[10_000n, 2100n]], { isp: true }),
    ];
    const b = borrador(f, { prorrataBps: 8_000n });
    expect(b.deducible.soportadoCentimos).toBe(12_600n);
    expect(b.deducible.totalCentimos).toBe(10_080n);
    const a = asientoLiquidacionIva(b);
    expect(cuentas(a)['6341']).toBe(2_520n);
    expect(suma(a)).toBe(0n);
    const ultimo = borrador(f, {
      prorrataBps: 8_000n,
      prorrataDefinitivaBps: 9_000n,
      acumulado: { soportadoCentimos: 10_000n, deducidoCentimos: 8_000n },
    });
    // 90 % de 22.600 menos lo ya deducido al 80 %.
    expect(ultimo.deducible.regularizacionProrrataCentimos).toBe(2_260n);
    expect(suma(asientoLiquidacionIva(ultimo))).toBe(0n);
    // Al alza por encima de lo soportado en el periodo: ajuste positivo.
    const alza = borrador([], {
      prorrataBps: 8_000n,
      prorrataDefinitivaBps: 10_000n,
      acumulado: { soportadoCentimos: 10_000n, deducidoCentimos: 8_000n },
    });
    expect(cuentas(asientoLiquidacionIva(alza))).toEqual({
      '6391': -2_000n,
      '4700': 2_000n,
    });
  });
  it('una rectificativa contabiliza y paga solo la diferencia', () => {
    const venta = factura('venta', [[100_000n, 2100n]]);
    const antes = borrador([venta]);
    const despues = borrador([venta, factura('compra', [[300_000n, 2100n]])]);
    const a = asientoLiquidacionIva(despues, antes);
    expect(cuentas(a)).toEqual({
      '4720': -63_000n,
      '4700': 42_000n,
      '4750': 21_000n,
    });
    expect(asientoLiquidacionIva(antes, antes)).toEqual([]);
    expect(cuentas(asientoPagoIva(despues, '5720', antes))).toEqual({
      '4750': -21_000n,
      '5720': 21_000n,
    });
  });
  it('la suma de los 303 es el 390, también con tipos distintos', () => {
    const partes: [string, Borrador303][] = [
      ['2026-T1', borrador([factura('venta', [[100_000n, 2100n]])])],
      [
        '2026-T2',
        borrador([
          factura('venta', [[50_000n, 1000n]]),
          factura('compra', [[200_000n, 2100n]], { isp: true }),
          factura('compra', [[90_000n, 2100n]]),
        ]),
      ],
    ];
    const r = resumen390(
      partes.map(([periodo, b]) => ({ periodo, borrador: b })),
    );
    const total = (f: (b: Borrador303) => bigint) =>
      partes.reduce((s, [, b]) => s + f(b), 0n);
    expect(r.devengado.porTipo.map((g) => g.tipoBps)).toEqual([1000n, 2100n]);
    expect(r.devengado.totalCentimos).toBe(
      total((b) => b.devengado.totalCentimos),
    );
    expect(r.deducible.totalCentimos).toBe(
      total((b) => b.deducible.totalCentimos),
    );
    expect(r.resultadoPrevioCentimos).toBe(
      total((b) => b.resultadoPrevioCentimos),
    );
    expect(r.ingresadoCentimos).toBe(21_000n);
    expect(r.pendienteFinalCentimos).toBe(13_900n);
  });
});

describe('detalle de casillas', () => {
  it('las facturas de cada casilla suman exactamente su base', () => {
    const inversion = { bienInversion: true };
    const intra = {
      isp: true,
      tratamiento: 'intracomunitaria_bienes' as const,
    };
    const rect = { rectificativa: true };
    const libro = libroRegistroIva(
      [
        factura('venta', [
          [10_000n, 400n],
          [20_000n, 2100n],
        ]),
        factura('venta', [[30_000n, 1000n]]),
        factura('venta', [[-5_000n, 2100n]], rect),
        factura('venta', [[7_000n, 2100n]], { isp: true }),
        factura('venta', [[8_000n, 0n]], {
          tratamiento: 'intracomunitaria_servicios',
        }),
        factura('venta', [[9_000n, 0n]], { tratamiento: 'no_sujeto' }),
        factura('compra', [[11_000n, 2100n]]),
        factura('compra', [[12_000n, 2100n]], inversion),
        factura('compra', [[13_000n, 2100n]], { isp: true }),
        factura('compra', [[14_000n, 2100n]], intra),
        factura('compra', [[15_000n, 2100n]], { ...intra, ...inversion }),
        factura('compra', [[-1_000n, 2100n]], rect),
        factura('compra', [[16_000n, 0n]], { tratamiento: 'exento' }),
      ],
      T1,
    );
    const b = borrador303({
      libro,
      prorrataBps: 10_000n,
      pendienteCentimos: 0n,
      solicitaDevolucion: false,
    });
    const tipos: Record<string, bigint> = {
      '01': 400n,
      '04': 1000n,
      '07': 2100n,
    };
    const bases = casillas303(b).filter(
      (c) =>
        casillaConDetalle(c.casilla) &&
        (c.concepto.endsWith(': base') ||
          ['59', '120', '122'].includes(c.casilla!)),
    );
    expect(bases.map((c) => c.casilla)).toEqual([
      '01',
      '04',
      '07',
      '10',
      '12',
      '14',
      '28',
      '30',
      '36',
      '38',
      '40',
      '59',
      '120',
      '122',
    ]);
    for (const c of bases) {
      const total = facturasDeCasilla303(libro, c.casilla!)
        .flatMap((f) => f.desglose)
        .filter((d) => !tipos[c.casilla!] || d.tipoBps === tipos[c.casilla!])
        .reduce((s, d) => s + d.baseCentimos, 0n);
      expect([c.casilla, total]).toEqual([c.casilla, c.importeCentimos]);
    }
    const cuota = (casilla: string) =>
      facturasDeCasilla303(libro, casilla)
        .flatMap((f) => f.desglose)
        .reduce((s, d) => s + d.cuotaCentimos + d.autoliquidadaCentimos, 0n);
    expect(cuota('27')).toBe(b.devengado.totalCentimos);
    expect(cuota('45')).toBe(b.deducible.totalCentimos);
    // Saldos y casillas sin número no tienen facturas detrás.
    expect(casillaConDetalle('71')).toBe(false);
    expect(casillaConDetalle(null)).toBe(false);
    expect(facturasDeCasilla303(libro, '110')).toEqual([]);
  });
});

describe('alertas fiscales', () => {
  const base = {
    conRegimen: true,
    diasAviso: 5,
    vencimientos: [],
    descuadres: [],
    siiFueraDePlazo: [],
    siiRechazadas: [],
  };
  const v = {
    modelo: '303',
    periodo: '2026-T1',
    limite: '2026-04-20',
    estado: 'sin_preparar',
    rectificativa: false,
    diasRestantes: 5,
    vencido: false,
  };
  const codigos = (d: object) =>
    alertasFiscales({ ...base, ...d }).map((a) => a.codigo);

  it('sin régimen solo pide confirmarlo', () => {
    expect(codigos({ conRegimen: false, descuadres: ['2026-T1'] })).toEqual([
      'sin_regimen',
    ]);
    expect(codigos({})).toEqual([]);
  });
  it('vencimientos: antelación exacta, vencido, sin fecha y ya presentado', () => {
    expect(codigos({ vencimientos: [v] })).toEqual(['vencimiento_proximo']);
    expect(codigos({ vencimientos: [{ ...v, diasRestantes: 6 }] })).toEqual([]);
    expect(
      codigos({ vencimientos: [{ ...v, diasRestantes: -1, vencido: true }] }),
    ).toEqual(['plazo_vencido']);
    expect(
      codigos({ vencimientos: [{ ...v, limite: null, diasRestantes: null }] }),
    ).toEqual(['sin_fecha_limite']);
    expect(codigos({ vencimientos: [{ ...v, estado: 'presentado' }] })).toEqual(
      [],
    );
    expect(codigos({ vencimientos: [{ ...v, estado: 'revisado' }] })).toEqual([
      'vencimiento_proximo',
      'pendiente_presentar',
    ]);
  });
  it('una rectificativa abierta no repite el vencimiento de la original', () => {
    expect(
      codigos({
        vencimientos: [{ ...v, estado: 'borrador', rectificativa: true }],
      }),
    ).toEqual(['rectificativa_abierta']);
  });
  it('SII y descuadres llevan sus referencias', () => {
    expect(
      alertasFiscales({
        ...base,
        descuadres: ['2026-T1'],
        siiFueraDePlazo: ['A-1', 'A-2'],
        siiRechazadas: ['A-3'],
      }),
    ).toMatchObject([
      {
        codigo: 'sii_fuera_de_plazo',
        severidad: 'critica',
        referencias: ['A-1', 'A-2'],
      },
      { codigo: 'sii_rechazada', referencias: ['A-3'] },
      { codigo: 'iva_no_cuadra', referencias: ['2026-T1'] },
    ]);
  });
});

describe('retenciones', () => {
  const fila = (d: Partial<RetencionIrpf>): RetencionIrpf => ({
    clave: 'profesional',
    terceroId: 't1',
    nif: 'X',
    nombre: 'Profesional',
    perceptores: 1,
    baseCentimos: 100_000n,
    retencionCentimos: 15_000n,
    ...d,
  });
  const filas = [
    fila({}),
    fila({}),
    fila({ terceroId: 't2' }),
    fila({
      clave: 'trabajo',
      terceroId: null,
      nif: null,
      nombre: null,
      perceptores: 12,
      baseCentimos: 900_000n,
      retencionCentimos: 130_000n,
    }),
  ];
  it('un tercero con dos facturas es un solo perceptor', () => {
    const b = borradorRetenciones(filas);
    expect(b.grupos.map((g) => [g.clave, g.perceptores])).toEqual([
      ['profesional', 2],
      ['trabajo', 12],
    ]);
    expect(b.ingresarCentimos).toBe(175_000n);
    expect(suma(asientoPagoRetenciones(b, '5720'))).toBe(0n);
    expect(asientoPagoRetenciones(b, '5720', b)).toEqual([]);
  });
  it('el anual detalla perceptores y separa la nómina sin desglose', () => {
    const r = resumenAnualRetenciones(filas);
    expect(r.perceptores.map((p) => p.retencionCentimos)).toEqual([
      30_000n,
      15_000n,
    ]);
    expect(r.sinPerceptor).toHaveLength(1);
    expect(r.retencionCentimos).toBe(175_000n);
  });
  it('valida clave, tercero y coherencia con la base', () => {
    const ok = {
      modelo: '115',
      clave: 'alquiler',
      fecha: '2026-02-01',
      terceroId: '11111111-1111-4111-8111-111111111111',
      baseCentimos: '100000',
      retencionCentimos: '19000',
      referencia: 'Recibo sintético',
    };
    const vale = (d: object) =>
      retencionIrpfSchema.safeParse({ ...ok, ...d }).success;
    expect(vale({})).toBe(true);
    expect(vale({ clave: 'capital' })).toBe(false);
    expect(vale({ terceroId: null })).toBe(false);
    expect(vale({ retencionCentimos: '100001' })).toBe(false);
    expect(vale({ retencionCentimos: '-1' })).toBe(false);
    expect(vale({ baseCentimos: '-100', retencionCentimos: '-19' })).toBe(true);
    expect(vale({ baseCentimos: '0', retencionCentimos: '0' })).toBe(false);
    expect(vale({ perceptores: 2 })).toBe(false);
    expect(vale({ retencionCentimos: 19 })).toBe(false);
  });
});

describe('347 y 349', () => {
  const rango = periodoFiscal('2026');
  it('supera el umbral por la suma anual con IVA, sin IRPF ni intracomunitarias', () => {
    const libro = libroRegistroIva(
      [
        factura('compra', [[100_000n, 2100n]]),
        factura('compra', [[100_000n, 2100n]], {
          fechaExpedicion: '2026-11-02',
        }),
        factura('venta', [[200_000n, 2100n]]),
        factura('compra', [[900_000n, 2100n]], {
          terceroId: 't2',
          irpfCentimos: 1n,
        }),
        factura('compra', [[900_000n, 2100n]], {
          terceroId: 't3',
          isp: true,
          tratamiento: 'intracomunitaria_bienes',
        }),
      ],
      rango,
    );
    expect(operaciones347(libro, 241_999n)).toMatchObject([
      {
        clave: 'A',
        terceroId: 't1',
        trimestresCentimos: [121_000n, 0n, 0n, 121_000n],
        totalCentimos: 242_000n,
      },
      { clave: 'B', totalCentimos: 242_000n },
    ]);
    expect(operaciones347(libro, 242_000n)).toEqual([]);
    expect(operaciones349(libro)).toMatchObject([
      { clave: 'A', terceroId: 't3', baseCentimos: 900_000n },
    ]);
  });
});

describe('SII y conciliación', () => {
  const p = {
    fecha: '2026-04-01',
    fechaIva: '2026-04-01',
    diasHabiles: 4,
    diaTope: 15,
    festivos: ['2026-04-02', '2026-04-03'],
  };
  it('cuenta días hábiles sin fines de semana ni festivos', () => {
    expect(plazoSii(p)).toBe('2026-04-09');
    expect(plazoSii({ ...p, festivos: [] })).toBe('2026-04-07');
  });
  it('el tope del mes siguiente gana cuando llega antes', () => {
    expect(plazoSii({ ...p, fechaIva: '2026-02-10' })).toBe('2026-03-15');
  });
  it('concilia cuenta a cuenta', () => {
    const r = conciliarIvaContable({ '472': 100n, '477': -5n }, { '472': 90n });
    expect(r.cuadra).toBe(false);
    expect(r.filas.map((f) => f.diferenciaCentimos)).toEqual([-10n, 5n]);
    expect(conciliarIvaContable({ '472': 0n }, {}).cuadra).toBe(true);
  });
});

it('el régimen exige parámetros y rechaza calendarios incoherentes', () => {
  const r = {
    regimen: 'pyme',
    sii: false,
    prorrataBps: 10_000,
    umbralGranEmpresaCentimos: '1000',
    umbral347Centimos: '1000',
    siiDiasHabiles: 4,
    siiDiaTope: 15,
    norma: 'Norma sintética',
  };
  const vale = (d: object) =>
    regimenFiscalSchema.safeParse({ ...r, ...d }).success;
  expect(vale({})).toBe(true);
  expect(vale({ umbral347Centimos: undefined })).toBe(false);
  expect(vale({ devolucionMensual: true })).toBe(false);
  const c = { modelo: '303', periodo: '2026-T1', limite: '2026-04-20' };
  expect(vale({ calendario: [c] })).toBe(true);
  expect(vale({ calendario: [c, c] })).toBe(false);
  expect(vale({ calendario: [{ ...c, limite: '2026-03-31' }] })).toBe(false);
  expect(vale({ calendario: [{ ...c, periodo: 'x' }] })).toBe(false);
});
