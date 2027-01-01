import { describe, expect, it } from 'vitest';
import {
  AJUSTES_POR_DEFECTO,
  aplicarDecision,
  aplicarEscenarioPlan,
  balanceDeSaldos,
  capacidadDividendo,
  ceros,
  conceptoPygDeCuenta,
  descuadreApertura,
  filasAPalancas,
  lineasDeProyeccion,
  mesesDeCaja,
  palancasAFilas,
  palancasDeEntrada,
  planFinancieroSchema,
  proyectar,
  pruebaTension,
  pygDeSaldos,
  rollingForecast,
  simularDecisiones,
  simularPlanSchema,
  type BalanceApertura,
  type EntradaPlan,
  type Palancas,
} from './fase69';
import { tipoCuentaPorCodigo } from './contabilidad';

const E = 100n; // 1 € en céntimos
const k = (euros: number) => BigInt(euros) * E;
const lleno = <T>(n: number, v: T): T[] => Array.from({ length: n }, () => v);

function palancas(n: number, o: Partial<Palancas> = {}): Palancas {
  return {
    ventas: lleno(n, k(100_000)),
    ventasExtra: ceros(n),
    costeVentasExtra: ceros(n),
    costeVentasPb: 7_000,
    personalMensual: k(10_000),
    personalExtra: ceros(n),
    estructuraMensual: k(5_000),
    amortizacionMensual: k(1_000),
    pmcDias: 30,
    pmpDias: 30,
    tipoInteresPb: 500,
    amortizacionDeudaMensual: k(2_000),
    tipoImpuestoPb: 2_500,
    vidaInversionesMeses: 60,
    inversiones: ceros(n),
    dividendos: ceros(n),
    nuevaDeuda: ceros(n),
    perdidasCredito: ceros(n),
    ...o,
  };
}
const apertura: BalanceApertura = {
  caja: k(100_000),
  clientes: 0n,
  inmovilizado: k(120_000),
  otrosActivos: 0n,
  proveedores: 0n,
  deuda: k(120_000),
  impuestoPendiente: 0n,
  otrosPasivos: 0n,
  patrimonioNeto: k(100_000),
};
const simple = (n = 12, o: Partial<Palancas> = {}): EntradaPlan => ({
  inicio: '2027-01',
  apertura,
  palancas: palancas(n, o),
});

/**
 * Fixture base sintético (constructora mediana): 6 M€ de ventas al año,
 * EBITDA de 600 k€, plazos en régimen (clientes y proveedores ya en su
 * saldo estable) e inversión de 60 k€. Su flujo libre ronda 440 k€/año.
 */
function fixtureBase(n = 12): EntradaPlan {
  const p = palancas(n, {
    ventas: lleno(n, k(500_000)),
    costeVentasPb: 7_200,
    personalMensual: k(60_000),
    estructuraMensual: k(30_000),
    amortizacionMensual: k(5_000),
    pmcDias: 60,
    pmpDias: 45,
    tipoInteresPb: 400,
    amortizacionDeudaMensual: k(5_000),
    inversiones: ceros(n).map((_, i) => (i === 3 ? k(60_000) : 0n)),
  });
  const a: BalanceApertura = {
    caja: k(800_000),
    clientes: k(1_000_000),
    inmovilizado: k(400_000),
    otrosActivos: k(150_000),
    proveedores: k(585_000),
    deuda: k(300_000),
    impuestoPendiente: k(100_000),
    otrosPasivos: k(65_000),
    patrimonioNeto: 0n,
  };
  a.patrimonioNeto = descuadreApertura(a);
  return { inicio: '2027-01', apertura: a, palancas: p };
}
const flujoLibre = (e: EntradaPlan) =>
  proyectar(e).meses.reduce(
    (s, m) =>
      s +
      m.tesoreria.flujoNeto -
      m.tesoreria.financiacionNeta +
      m.tesoreria.dividendos +
      m.tesoreria.intereses,
    0n,
  );

describe('proyectar: tres estados enlazados', () => {
  it('primer mes calculado a mano', () => {
    const m = proyectar(simple()).meses[0]!;
    expect(m.pyg).toEqual({
      ventas: k(100_000),
      costeVentas: k(70_000),
      margenBruto: k(30_000),
      personal: k(10_000),
      estructura: k(5_000),
      deterioro: 0n,
      ebitda: k(15_000),
      amortizacion: k(1_000),
      ebit: k(14_000),
      gastosFinancieros: k(500),
      bai: k(13_500),
      impuesto: 337_500n,
      resultado: 1_012_500n,
    });
    expect(m.tesoreria).toMatchObject({
      cobros: 0n,
      pagosProveedores: 0n,
      pagosPersonal: k(10_000),
      intereses: k(500),
      financiacionNeta: -k(2_000),
      flujoNeto: -k(12_500),
      cajaFinal: k(87_500),
    });
    expect(m.balance).toMatchObject({
      clientes: k(100_000),
      proveedores: k(75_000),
      deuda: k(118_000),
      inmovilizado: k(119_000),
      impuestoPendiente: 337_500n,
      patrimonioNeto: k(100_000) + 1_012_500n,
      totalActivo: k(306_500),
      descuadre: 0n,
    });
  });

  it('el balance cuadra todos los meses con todas las palancas en juego (36 meses)', () => {
    const n = 36;
    const e: EntradaPlan = {
      inicio: '2026-10',
      apertura: { ...apertura, impuestoPendiente: k(7_000), caja: k(107_000) },
      palancas: palancas(n, {
        ventas: ceros(n).map((_, i) => k(80_000 + ((i * 7_919) % 40_000))),
        ventasExtra: ceros(n).map((_, i) => (i % 5 === 0 ? k(12_345) : 0n)),
        costeVentasExtra: ceros(n).map((_, i) => (i % 5 === 0 ? k(9_999) : 0n)),
        personalExtra: ceros(n).map((_, i) => (i > 10 ? k(3_333) : 0n)),
        inversiones: ceros(n).map((_, i) => (i % 9 === 2 ? k(50_001) : 0n)),
        dividendos: ceros(n).map((_, i) => (i === 20 ? k(30_000) : 0n)),
        nuevaDeuda: ceros(n).map((_, i) => (i === 6 ? k(77_777) : 0n)),
        perdidasCredito: ceros(n).map((_, i) => (i === 14 ? k(4_321) : 0n)),
        pmcDias: 73,
        pmpDias: 41,
        vidaInversionesMeses: 7,
      }),
    };
    const p = proyectar(e);
    expect(p.meses).toHaveLength(36);
    expect(p.resumen.descuadreMaximo).toBe(0n);
    for (const m of p.meses) expect(m.balance.descuadre).toBe(0n);
    // La caja es la anterior más el flujo.
    let caja = e.apertura.caja;
    for (const m of p.meses) {
      caja += m.tesoreria.flujoNeto;
      expect(m.balance.caja).toBe(caja);
    }
    // Las inversiones se amortizan enteras en su vida (7 meses).
    expect(lineasDeProyeccion(p)).toHaveLength(36 * (13 + 12 + 10));
  });

  it('el impuesto del año se paga en julio del siguiente; el de apertura, en el primer julio', () => {
    const e: EntradaPlan = {
      inicio: '2027-01',
      apertura: {
        ...apertura,
        impuestoPendiente: k(5_000),
        caja: k(105_000),
      },
      palancas: palancas(24),
    };
    const m = proyectar(e).meses;
    expect(m[6]!.periodo).toBe('2027-07');
    expect(m[6]!.tesoreria.pagoImpuesto).toBe(k(5_000));
    const devengado2027 = m
      .slice(0, 12)
      .reduce((s, x) => s + x.pyg.impuesto, 0n);
    expect(m[18]!.periodo).toBe('2028-07');
    expect(m[18]!.tesoreria.pagoImpuesto).toBe(devengado2027);
    expect(m.filter((x) => x.tesoreria.pagoImpuesto !== 0n)).toHaveLength(2);
  });

  it('con pérdidas el impuesto no baja de cero en el año', () => {
    const p = proyectar(simple(12, { ventas: lleno(12, k(10_000)) }));
    expect(p.meses.every((m) => m.pyg.impuesto === 0n)).toBe(true);
    expect(p.resumen.resultado < 0n).toBe(true);
  });

  it('cambio de palanca con efecto conocido: pagar a 90 días en vez de 45 deja 45 días de pagos en caja', () => {
    const a = fixtureBase();
    const b = { ...a, palancas: { ...a.palancas, pmpDias: 90 } };
    const ca = proyectar(a).meses[0]!.balance.caja;
    const cb = proyectar(b).meses[0]!.balance.caja;
    // (coste 360 k + estructura 30 k) × 45 días / 30 = 585 k más de proveedores.
    expect(cb - ca).toBe(k(585_000));
  });

  it('escenario base del fixture: flujo libre de 400 a 500 k€ al año', () => {
    const fcf = flujoLibre(fixtureBase());
    expect(fcf >= k(400_000) && fcf <= k(500_000)).toBe(true);
    expect(fcf).toBe(k(440_000));
  });

  it('rechaza entradas incoherentes', () => {
    expect(() =>
      proyectar({ ...simple(), apertura: { ...apertura, caja: 1n } }),
    ).toThrow(/no cuadra/);
    expect(() => proyectar(simple(12, { dividendos: ceros(11) }))).toThrow(
      /12 meses/,
    );
    expect(() => proyectar(simple(12, { pmcDias: 400 }))).toThrow(/PMC/);
    expect(() => proyectar({ ...simple(), inicio: '2027-13' })).toThrow();
  });
});

describe('escenarios, caja, dividendo y tensión', () => {
  it('aplicarEscenarioPlan escala ventas y plantilla y desplaza plazos y tipos', () => {
    const p = aplicarEscenarioPlan(palancas(12), AJUSTES_POR_DEFECTO.pesimista);
    expect(p.ventas[0]).toBe(k(85_000));
    expect(p.costeVentasPb).toBe(7_200);
    expect(p.pmcDias).toBe(45);
    expect(p.tipoInteresPb).toBe(600);
    expect(p.personalMensual).toBe(k(10_000));
    const o = aplicarEscenarioPlan(palancas(12), {
      ...AJUSTES_POR_DEFECTO.optimista,
      pmcDias: -100,
      plantillaPb: 1_000,
    });
    expect(o.pmcDias).toBe(0);
    expect(o.personalMensual).toBe(k(11_000));
    expect(() =>
      aplicarEscenarioPlan(palancas(12), {
        ...AJUSTES_POR_DEFECTO.optimista,
        ventasPb: -10_001,
      }),
    ).toThrow();
  });

  it('capacidadDividendo es exacta: con ese dividendo la caja mínima toca el mínimo', () => {
    const e = fixtureBase();
    const minimo = k(500_000);
    const r = capacidadDividendo(e, { periodo: '2027-12', cajaMinima: minimo });
    expect(r.limitadoPor).toBe('caja');
    const con = proyectar(aplicarConDividendo(e, '2027-12', r.maximoCentimos));
    expect(con.resumen.cajaMinima.caja >= minimo).toBe(true);
    expect(con.meses.slice(11).some((m) => m.balance.caja === minimo)).toBe(
      true,
    );
    // Un céntimo más rompe el mínimo.
    const mas = proyectar(
      aplicarConDividendo(e, '2027-12', r.maximoCentimos + 1n),
    );
    expect(mas.meses.slice(11).some((m) => m.balance.caja < minimo)).toBe(true);
    const limitado = capacidadDividendo(e, {
      periodo: '2027-12',
      cajaMinima: minimo,
      limitePatrimonio: k(1_000),
    });
    expect(limitado).toMatchObject({
      maximoCentimos: k(1_000),
      limitadoPor: 'patrimonio',
    });
    expect(() =>
      capacidadDividendo(e, { periodo: '2029-01', cajaMinima: 0n }),
    ).toThrow(/fuera/);
  });

  it('pruebas de tensión: caída del 30 %, impago y sin financiación de proveedores', () => {
    const e = fixtureBase();
    const caida = pruebaTension(e, { tipo: 'caida_ventas', pb: 3_000 });
    expect(caida.efectoCajaFinal < 0n).toBe(true);
    expect(caida.proyeccion.resumen.descuadreMaximo).toBe(0n);
    const impago = pruebaTension(e, {
      tipo: 'impago_cliente',
      importeCentimos: k(250_000),
      periodo: '2027-03',
    });
    // El impago resta caja y, por el menor impuesto devengado, algo menos de resultado.
    expect(impago.efectoCajaFinal).toBe(-k(250_000));
    const sinProv = pruebaTension(
      e,
      { tipo: 'sin_financiacion_proveedores' },
      k(500_000),
    );
    expect(sinProv.efectoCajaMinima).toBe(-k(585_000));
    expect(sinProv.mesesDeCaja).toEqual({
      meses: 0,
      rotura: '2027-01',
      aguantaTodo: false,
    });
  });

  it('mesesDeCaja cuenta los meses por encima del mínimo', () => {
    const quema = proyectar(simple(12, { ventas: lleno(12, k(10_000)) }));
    const r = mesesDeCaja(quema);
    expect(r.aguantaTodo).toBe(false);
    expect(quema.meses[r.meses]!.balance.caja < 0n).toBe(true);
    expect(quema.meses[r.meses - 1]!.balance.caja >= 0n).toBe(true);
    expect(mesesDeCaja(proyectar(fixtureBase()))).toEqual({
      meses: 12,
      rotura: null,
      aguantaTodo: true,
    });
  });
});

function aplicarConDividendo(e: EntradaPlan, periodo: string, d: bigint) {
  return {
    ...e,
    palancas: aplicarDecision(e, {
      tipo: 'dividendo',
      importeCentimos: d,
      periodo,
    }),
  };
}

describe('decisiones simulables', () => {
  it('plazo de pago a 60 días, contratación, inversión financiada y licitación', () => {
    const e = fixtureBase(24);
    expect(aplicarDecision(e, { tipo: 'plazo_pago', dias: 60 }).pmpDias).toBe(
      60,
    );
    const c = aplicarDecision(e, {
      tipo: 'contratacion',
      costeMensualCentimos: k(4_000),
      desde: '2027-06',
    });
    expect(c.personalExtra.filter((v) => v === k(4_000))).toHaveLength(19);
    const inv = aplicarDecision(e, {
      tipo: 'inversion',
      importeCentimos: k(120_000),
      periodo: '2027-02',
      financiadaCentimos: k(100_000),
    });
    expect(inv.nuevaDeuda[1]).toBe(k(100_000));
    const sin = proyectar(e).meses;
    const con = proyectar({ ...e, palancas: inv }).meses;
    const extra = con.reduce(
      (s, m, i) => s + m.pyg.amortizacion - sin[i]!.pyg.amortizacion,
      0n,
    );
    // Vida del plan (60 meses): de febrero de 2027 a diciembre de 2028, 22 cuotas.
    expect(extra).toBe(k(44_000));
    const lic = aplicarDecision(e, {
      tipo: 'licitacion',
      importeCentimos: 100_000_001n,
      desde: '2027-04',
      meses: 7,
      margenPb: 800,
    });
    expect(lic.ventasExtra.reduce((s, v) => s + v, 0n)).toBe(100_000_001n);
    expect(lic.ventasExtra.filter((v) => v > 0n)).toHaveLength(7);
    const sim = simularDecisiones(e, [
      { tipo: 'plazo_pago', dias: 60 },
      { tipo: 'dividendo', importeCentimos: k(200_000), periodo: '2027-07' },
    ]);
    expect(sim.efecto.cajaFinal).toBe(k(195_000) - k(200_000));
    expect(sim.proyeccion.resumen.descuadreMaximo).toBe(0n);
    expect(() =>
      aplicarDecision(e, { tipo: 'plazo_pago', dias: 366 }),
    ).toThrow();
  });
});

describe('rolling forecast', () => {
  it('meses cerrados con la PyG real y el resto reproyectado desde el balance real', () => {
    const e = fixtureBase();
    const base = proyectar(e);
    const real = new Map(
      base.meses
        .slice(0, 3)
        .map((m) => [m.periodo, { ...m.pyg, ventas: m.pyg.ventas - k(1) }]),
    );
    const balanceMarzo = base.meses[2]!.balance;
    const r = rollingForecast(e, {
      cierre: '2027-03',
      balance: {
        caja: balanceMarzo.caja,
        clientes: balanceMarzo.clientes,
        inmovilizado: balanceMarzo.inmovilizado,
        otrosActivos: balanceMarzo.otrosActivos,
        proveedores: balanceMarzo.proveedores,
        deuda: balanceMarzo.deuda,
        impuestoPendiente: balanceMarzo.impuestoPendiente,
        otrosPasivos: balanceMarzo.otrosPasivos,
        patrimonioNeto: balanceMarzo.patrimonioNeto,
      },
      pyg: real,
    });
    expect(r.meses).toHaveLength(12);
    expect(r.meses.slice(0, 3).every((m) => m.origen === 'real')).toBe(true);
    expect(r.meses[0]!.pyg.ventas).toBe(k(500_000) - k(1));
    expect(r.meses[3]).toMatchObject({
      periodo: '2027-04',
      origen: 'forecast',
    });
    expect(r.proyeccion.resumen.descuadreMaximo).toBe(0n);
    expect(r.meses[3]!.caja).toBe(base.meses[3]!.balance.caja);
    expect(() =>
      rollingForecast(e, {
        cierre: '2027-12',
        balance: balanceMarzo,
        pyg: real,
      }),
    ).toThrow(/dentro/);
  });
});

describe('rolling forecast con reales iguales al plan', () => {
  it('repite exactamente caja y PyG: arrastra impuesto del año y cuotas de inversiones anteriores', () => {
    const base0 = fixtureBase(12);
    const e: EntradaPlan = {
      ...base0,
      palancas: {
        ...base0.palancas,
        vidaInversionesMeses: 12,
        inversiones: ceros(12).map((_, i) => (i === 0 ? k(12_000) : 0n)),
      },
    };
    const base = proyectar(e);
    const marzo = base.meses[2]!.balance;
    const r = rollingForecast(e, {
      cierre: '2027-03',
      balance: {
        caja: marzo.caja,
        clientes: marzo.clientes,
        inmovilizado: marzo.inmovilizado,
        otrosActivos: marzo.otrosActivos,
        proveedores: marzo.proveedores,
        deuda: marzo.deuda,
        impuestoPendiente: marzo.impuestoPendiente,
        otrosPasivos: marzo.otrosPasivos,
        patrimonioNeto: marzo.patrimonioNeto,
      },
      pyg: new Map(base.meses.slice(0, 3).map((m) => [m.periodo, m.pyg])),
    });
    for (const [i, m] of r.proyeccion.meses.entries()) {
      const b = base.meses[i + 3]!;
      expect(m.periodo).toBe(b.periodo);
      expect(m.pyg).toEqual(b.pyg);
      expect(m.balance.caja).toBe(b.balance.caja);
      expect(m.tesoreria.pagoImpuesto).toBe(b.tesoreria.pagoImpuesto);
    }
    expect(r.proyeccion.meses[0]!.pyg.amortizacion).toBe(k(5_000) + k(1_000));
  });
});

describe('lectura del mayor', () => {
  it('concepto de la PyG por cuenta del PGC', () => {
    expect(conceptoPygDeCuenta('7050001')).toBe('ventas');
    expect(conceptoPygDeCuenta('607')).toBe('costeVentas');
    expect(conceptoPygDeCuenta('640')).toBe('personal');
    expect(conceptoPygDeCuenta('630')).toBe('impuesto');
    expect(conceptoPygDeCuenta('631')).toBe('estructura');
    expect(conceptoPygDeCuenta('681')).toBe('amortizacion');
    expect(conceptoPygDeCuenta('662')).toBe('gastosFinancieros');
    expect(conceptoPygDeCuenta('769')).toBe('gastosFinancieros');
    expect(conceptoPygDeCuenta('694')).toBe('deterioro');
    expect(conceptoPygDeCuenta('759')).toBe('estructura');
    expect(conceptoPygDeCuenta('572')).toBeNull();
  });

  it('pygDeSaldos y balanceDeSaldos sobre un mayor cuadrado', () => {
    // Saldos deudores netos sintéticos: suman cero.
    const saldos = [
      ['5720001', k(50_000)],
      ['4300001', k(30_000)],
      ['2130000', k(80_000)],
      ['2813000', -k(20_000)],
      ['4000001', -k(25_000)],
      ['1700000', -k(40_000)],
      ['5200000', -k(10_000)],
      ['4752000', -k(3_000)],
      ['4750000', -k(2_000)],
      ['4720000', k(1_000)],
      ['1000000', -k(30_000)],
      ['1130000', -k(18_000)],
      ['7050000', -k(100_000)],
      ['6070000', k(60_000)],
      ['6400000', k(15_000)],
      ['6230000', k(5_000)],
      ['7590000', -k(1_000)],
      ['6810000', k(2_000)],
      ['6620000', k(1_000)],
      ['6300000', k(5_000)],
      ['1800000', -k(7_000)],
      ['5720002', k(7_000)],
    ].map(([codigo, netoDeudor]) => ({
      codigo: codigo as string,
      // Una fianza recibida es pasivo; el alta manual la deduce como patrimonio.
      tipo: (codigo as string).startsWith('18')
        ? ('pasivo' as const)
        : tipoCuentaPorCodigo(codigo as string),
      netoDeudor: netoDeudor as bigint,
      netoDeudorCentimos: netoDeudor as bigint,
    }));
    expect(saldos.reduce((s, x) => s + x.netoDeudor, 0n)).toBe(0n);
    const pyg = pygDeSaldos(saldos);
    expect(pyg).toMatchObject({
      ventas: k(100_000),
      costeVentas: k(60_000),
      personal: k(15_000),
      estructura: k(4_000),
      ebitda: k(21_000),
      amortizacion: k(2_000),
      gastosFinancieros: k(1_000),
      bai: k(18_000),
      impuesto: k(5_000),
      resultado: k(13_000),
    });
    const b = balanceDeSaldos(saldos);
    expect(b).toEqual({
      caja: k(57_000),
      clientes: k(30_000),
      inmovilizado: k(60_000),
      otrosActivos: k(1_000),
      proveedores: k(25_000),
      deuda: k(50_000),
      impuestoPendiente: k(3_000),
      otrosPasivos: k(9_000),
      patrimonioNeto: k(61_000),
    });
    expect(descuadreApertura(b)).toBe(0n);
  });
});

describe('palancas guardadas y contratos', () => {
  it('palancasAFilas y filasAPalancas ida y vuelta', () => {
    const e = fixtureBase(12);
    const p = {
      ...e.palancas,
      dividendos: ceros(12).map((_, i) => (i === 5 ? k(9) : 0n)),
    };
    const filas = palancasAFilas('2027-01', p, {
      ajustes: AJUSTES_POR_DEFECTO.pesimista,
      cajaMinima: k(500_000),
    });
    expect(filas.find((f) => f.clave === 'dividendo')).toEqual({
      clave: 'dividendo',
      periodo: '2027-06',
      valor: k(9),
    });
    const r = filasAPalancas('2027-01', 12, filas);
    expect(r.palancas).toEqual(p);
    expect(r.ajustes).toEqual(AJUSTES_POR_DEFECTO.pesimista);
    expect(r.cajaMinima).toBe(k(500_000));
    expect(() => filasAPalancas('2027-01', 12, [])).toThrow(/Falta/);
  });

  it('planFinancieroSchema valida horizonte, vectores y apertura', () => {
    const palancasIn = {
      ventas: lleno(12, '10000000'),
      costeVentasPb: 7000,
      personalMensualCentimos: '1000000',
      estructuraMensualCentimos: '500000',
      amortizacionMensualCentimos: '100000',
      pmcDias: 30,
      pmpDias: 30,
      tipoInteresPb: 500,
      amortizacionDeudaMensualCentimos: '0',
    };
    const ok = planFinancieroSchema.parse({
      codigo: 'P-2028',
      nombre: 'Presupuesto 2028',
      tipo: 'presupuesto',
      inicio: '2028-01',
      meses: 12,
      palancas: palancasIn,
    });
    expect(ok.apertura).toBeNull();
    expect(ok.palancas.tipoImpuestoPb).toBe(2500);
    const p = palancasDeEntrada(ok.palancas, 12);
    expect(p.ventas[11]).toBe(10_000_000n);
    expect(p.dividendos).toEqual(ceros(12));
    const malo = planFinancieroSchema.safeParse({
      ...ok,
      meses: 13,
      apertura: {
        caja: '1',
        clientes: '0',
        inmovilizado: '0',
        otrosActivos: '0',
        proveedores: '0',
        deuda: '0',
        impuestoPendiente: '0',
        otrosPasivos: '0',
        patrimonioNeto: '0',
      },
    });
    expect(malo.success).toBe(false);
    expect(malo.error!.issues.map((i) => i.path.join('.')).sort()).toEqual([
      'apertura',
      'palancas.ventas',
    ]);
    expect(planFinancieroSchema.safeParse({ ...ok, meses: 37 }).success).toBe(
      false,
    );
    expect(simularPlanSchema.safeParse({}).success).toBe(false);
    expect(
      simularPlanSchema.parse({
        tensiones: [{ tipo: 'sin_financiacion_proveedores' }],
      }).decisiones,
    ).toEqual([]);
  });
});
