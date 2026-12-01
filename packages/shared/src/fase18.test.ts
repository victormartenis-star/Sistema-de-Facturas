import { describe, expect, it } from 'vitest';
import { consolidarEstados, type SociedadConsolidable } from './calculo';
import {
  amortizacionFondoComercio,
  casarDocumentosIntragrupo,
  estadosNofcac,
  estadosNofcacACsv,
  huellaLineasAjuste,
  planEliminacionesIntragrupo,
  primeraConsolidacion,
  saldosConsolidadosPorCuenta,
  valorNetoFondoComercio,
  type SaldoConsolidadoCuenta,
} from './group-reporting-avanzado';

describe('casación intragrupo documento a documento', () => {
  const r = casarDocumentosIntragrupo({
    desde: '2026-01-01',
    hasta: '2026-03-31',
    ventas: [
      { id: 'v3', numero: 'F3', fecha: '2026-03-31', base: '300.00' },
      { id: 'v1', numero: 'F1', fecha: '2026-01-10', base: 1000 },
      { id: 'v2', numero: 'F2', fecha: '2026-02-01', base: 500 },
      { id: 'v5', numero: 'F5', fecha: '2026-02-15', base: 200 },
    ],
    compras: [
      { id: 'c1', numero: 'f1', fecha: '2026-01-12', base: 1000 },
      { id: 'c2', numero: 'F-2', fecha: '2026-02-03', base: 480 },
      { id: 'c3', numero: 'F 3', fecha: '2026-04-02', base: 300 },
      { id: 'c6', numero: 'F6', fecha: '2026-01-20', base: 50 },
    ],
  });

  it('explica la diferencia del periodo al céntimo por clase', () => {
    expect(r.ventas).toBe(2000);
    expect(r.compras).toBe(1530);
    expect(r.diferencia).toBe(470);
    expect(r.porClase).toEqual({
      casada: { partidas: 1, importe: 0 },
      diferencia_importe: { partidas: 1, importe: 20 },
      diferencia_periodo: { partidas: 1, importe: 300 },
      solo_vendedor: { partidas: 1, importe: 200 },
      solo_comprador: { partidas: 1, importe: -50 },
    });
    const suma = r.partidas.reduce(
      (s, p) => s + Math.round(p.impacto * 100),
      0,
    );
    expect(suma).toBe(47_000);
  });

  it('empareja por número normalizado y es determinista', () => {
    expect(r.partidas.map((p) => [p.numero, p.clase])).toEqual([
      ['F1', 'casada'],
      ['F2', 'diferencia_importe'],
      ['F3', 'diferencia_periodo'],
      ['F5', 'solo_vendedor'],
      ['F6', 'solo_comprador'],
    ]);
    expect(r.partidas[2].comprador?.fecha).toBe('2026-04-02');
  });
});

describe('eliminaciones aplicadas: huella y re-ejecución idempotente', () => {
  it('la huella no depende del orden ni del formato', () => {
    expect(
      huellaLineasAjuste([
        { cuenta: '7050', debe: 100, haber: 0 },
        { cuenta: '6000', debe: '0', haber: '100.00' },
      ]),
    ).toBe(
      huellaLineasAjuste([
        { cuenta: '6000', debe: 0, haber: 100 },
        { cuenta: '7050', debe: '100.00', haber: '0.00' },
      ]),
    );
  });

  it('no duplica: sin cambios, sustituye, crea y anula', () => {
    const plan = planEliminacionesIntragrupo(
      [
        { id: 'e1', clave: 'A|B|operaciones', huella: 'h1' },
        { id: 'e2', clave: 'A|B|saldos', huella: 'h2' },
        { id: 'e3', clave: 'B|A|operaciones', huella: 'h3' },
      ],
      [
        { clave: 'A|B|operaciones', huella: 'h1' },
        { clave: 'A|B|saldos', huella: 'h2x' },
        { clave: 'C|A|saldos', huella: 'h4' },
      ],
    );
    expect(plan).toEqual({
      crear: ['C|A|saldos'],
      sustituir: [{ id: 'e2', clave: 'A|B|saldos' }],
      sinCambios: [{ id: 'e1', clave: 'A|B|operaciones' }],
      anular: [{ id: 'e3', clave: 'B|A|operaciones' }],
    });
  });
});

describe('primera consolidación a valor razonable', () => {
  it('fondo de comercio y socios externos sobre PN a valor razonable', () => {
    expect(
      primeraConsolidacion({
        costeInversion: 900_000,
        participacionPct: 80,
        patrimonioContable: 1_000_000,
        ajusteValorRazonable: 100_000,
      }),
    ).toEqual({
      patrimonioValorRazonable: 1_100_000,
      participacionDominante: 880_000,
      sociosExternos: 220_000,
      fondoComercio: 20_000,
      diferenciaNegativa: 0,
    });
  });

  it('diferencia negativa cuando el coste es inferior', () => {
    const r = primeraConsolidacion({
      costeInversion: 700_000,
      participacionPct: 80,
      patrimonioContable: 1_100_000,
    });
    expect(r.fondoComercio).toBe(0);
    expect(r.diferenciaNegativa).toBe(180_000);
  });
});

describe('amortización y deterioro del fondo de comercio', () => {
  const base = {
    companyId: 's1',
    nombre: 'Filial',
    fondoComercio: 120_000,
    fechaAdquisicion: '2026-01-01',
    vidaUtilMeses: 120,
    deterioros: [] as { fecha: string; importe: number }[],
  };

  it('amortiza linealmente por días en 10 años', () => {
    const a = amortizacionFondoComercio({
      ...base,
      desde: '2026-01-01',
      hasta: '2026-12-31',
    });
    expect(a.amortizacionAnterior).toBe(0);
    expect(a.amortizacionPeriodo).toBe(11_993.43);
    expect(a.finVidaUtil).toBe('2036-01-01');
    expect(a.ajustes).toEqual([
      {
        concepto:
          'Amortización y deterioro del periodo del fondo de comercio de Filial',
        origen: 'automatico',
        lineas: [
          { cuenta: '6800', debe: '11993.43', haber: '0.00' },
          { cuenta: '2804', debe: '0.00', haber: '11993.43' },
        ],
      },
    ]);
    const total = amortizacionFondoComercio({
      ...base,
      desde: '2026-01-01',
      hasta: '2036-12-31',
    });
    expect(total.amortizacionAcumulada).toBe(120_000);
    expect(total.valorNetoCierre).toBe(0);
  });

  it('tras un deterioro amortiza el valor neto en la vida restante', () => {
    const a = amortizacionFondoComercio({
      ...base,
      deterioros: [{ fecha: '2026-12-31', importe: 10_000 }],
      desde: '2027-01-01',
      hasta: '2027-12-31',
    });
    expect(a.amortizacionAnterior).toBe(11_993.43);
    expect(a.deterioroAnterior).toBe(10_000);
    expect(a.deterioroPeriodo).toBe(0);
    expect(a.amortizacionPeriodo).toBe(10_882.99);
    expect(a.valorNetoCierre).toBe(87_123.58);
    // Lo anterior va contra reservas en sociedades consolidadas.
    expect(a.ajustes[0].lineas).toEqual([
      { cuenta: '1135', debe: '21993.43', haber: '0.00' },
      { cuenta: '2804', debe: '0.00', haber: '11993.43' },
      { cuenta: '2904', debe: '0.00', haber: '10000.00' },
    ]);
  });

  it('el deterioro no supera el valor neto; sin vida útil no amortiza', () => {
    const a = amortizacionFondoComercio({
      ...base,
      vidaUtilMeses: null,
      deterioros: [{ fecha: '2026-06-30', importe: 200_000 }],
      desde: '2026-01-01',
      hasta: '2026-12-31',
    });
    expect(a.amortizacionPeriodo).toBe(0);
    expect(a.deterioroPeriodo).toBe(120_000);
    expect(a.excesoDeterioro).toBe(80_000);
    expect(a.valorNetoCierre).toBe(0);
    expect(
      valorNetoFondoComercio({ ...base, vidaUtilMeses: null }, '2026-06-29'),
    ).toBe(120_000);
  });

  it('no muta las entradas', () => {
    const deterioros = [
      { fecha: '2027-06-30', importe: 1 },
      { fecha: '2026-06-30', importe: 2 },
    ];
    const copia = JSON.stringify(deterioros);
    amortizacionFondoComercio({
      ...base,
      deterioros,
      desde: '2027-01-01',
      hasta: '2027-12-31',
    });
    expect(JSON.stringify(deterioros)).toBe(copia);
  });
});

/** Dominante P y dependiente S (80 %, global) con eliminación inversión–PN. */
const sociedades: SociedadConsolidable[] = [
  {
    companyId: 'P',
    nombre: 'Matriz',
    metodo: 'global',
    participacionPct: 100,
    saldos: [
      { codigo: '1000', saldoDeudor: -300_000 },
      { codigo: '1130', saldoDeudor: -50_000 },
      { codigo: '2403', saldoDeudor: 200_000 },
      { codigo: '2110', saldoDeudor: 100_000 },
      { codigo: '5720', saldoDeudor: 120_000 },
      { codigo: '4000', saldoDeudor: -20_000 },
      { codigo: '7050', saldoDeudor: -100_000 },
      { codigo: '6000', saldoDeudor: 50_000 },
    ],
  },
  {
    companyId: 'S',
    nombre: 'Filial',
    metodo: 'global',
    participacionPct: 80,
    saldos: [
      { codigo: '1000', saldoDeudor: -150_000 },
      { codigo: '1130', saldoDeudor: -50_000 },
      { codigo: '2110', saldoDeudor: 150_000 },
      { codigo: '5720', saldoDeudor: 80_000 },
      { codigo: '4000', saldoDeudor: -10_000 },
      { codigo: '7050', saldoDeudor: -40_000 },
      { codigo: '6400', saldoDeudor: 20_000 },
    ],
  },
];
const ajustes = [
  {
    concepto: 'Eliminación inversión–PN',
    origen: 'automatico' as const,
    lineas: [
      { cuenta: '1000', debe: 200_000, haber: 0 },
      { cuenta: '2403', debe: 0, haber: 200_000 },
      { cuenta: '1160', debe: 0, haber: 40_000 },
      { cuenta: '2040', debe: 40_000, haber: 0 },
    ],
  },
  {
    concepto: 'Amortización del fondo de comercio',
    origen: 'automatico' as const,
    lineas: [
      { cuenta: '6800', debe: 4_000, haber: 0 },
      { cuenta: '2804', debe: 0, haber: 4_000 },
    ],
  },
];

describe('saldos consolidados por cuenta', () => {
  it('coinciden por grupo PGC con consolidarEstados (incluida la proporcional)', () => {
    const conProporcional: SociedadConsolidable[] = [
      ...sociedades,
      {
        companyId: 'Q',
        nombre: 'Conjunta',
        metodo: 'proporcional',
        participacionPct: 33.33,
        saldos: [
          { codigo: '5720', saldoDeudor: '100.01' },
          { codigo: '2110', saldoDeudor: '200.03' },
          { codigo: '1000', saldoDeudor: '-300.04' },
        ],
      },
    ];
    const cuentas = saldosConsolidadosPorCuenta({
      sociedades: conProporcional,
      ajustes,
      dominanteId: 'P',
    });
    const ce = consolidarEstados({ sociedades: conProporcional, ajustes });
    for (const g of ce.porGrupo) {
      const suma = cuentas
        .filter((c) => c.codigo.startsWith(g.clave))
        .reduce((s, c) => s + Math.round(c.saldoDeudor * 100), 0);
      expect(suma).toBe(Math.round(g.consolidado * 100));
    }
    for (const c of cuentas) {
      expect(
        Math.round(c.dominante * 100) +
          Math.round(c.dependientes * 100) +
          Math.round(c.ajustes * 100),
      ).toBe(Math.round(c.saldoDeudor * 100));
    }
  });
});

describe('estados consolidados NOFCAC', () => {
  const cuentas = saldosConsolidadosPorCuenta({
    sociedades,
    ajustes,
    dominanteId: 'P',
  });
  const n = estadosNofcac({
    cuentas,
    resultadoSociosExternos: 4_000,
    reclasificacionSociosExternos: 0,
  });
  const de = (ls: { clave: string; importe: number }[], k: string) =>
    ls.find((l) => l.clave === k)?.importe;

  it('balance por epígrafes con fondo de comercio, reservas consolidadas y socios externos', () => {
    expect(de(n.activo, 'A.I.1')).toBe(36_000);
    expect(de(n.activo, 'A.II')).toBe(250_000);
    expect(de(n.activo, 'A.IV.2')).toBe(0);
    expect(de(n.activo, 'B.VII')).toBe(200_000);
    expect(de(n.activo, 'TA')).toBe(486_000);
    expect(de(n.patrimonioNetoPasivo, 'PN.A1.I')).toBe(300_000);
    expect(de(n.patrimonioNetoPasivo, 'PN.A1.III')).toBe(50_000);
    expect(de(n.patrimonioNetoPasivo, 'PN.A1.IV')).toBe(0);
    expect(de(n.patrimonioNetoPasivo, 'PN.A1.VIII')).toBe(62_000);
    expect(de(n.patrimonioNetoPasivo, 'PN.A4')).toBe(44_000);
    expect(de(n.patrimonioNetoPasivo, 'PC.V')).toBe(30_000);
    expect(n.totales).toEqual({
      activo: 486_000,
      patrimonioNeto: 456_000,
      pasivoNoCorriente: 0,
      pasivoCorriente: 30_000,
      patrimonioNetoPasivo: 486_000,
      resultadoConsolidado: 66_000,
      resultadoDominante: 62_000,
      resultadoSociosExternos: 4_000,
      sociosExternos: 44_000,
    });
    expect(n.cuadraBalance).toBe(true);
    expect(n.sinClasificar).toEqual([]);
  });

  it('PyG consolidada con amortización del fondo de comercio y resultado atribuido', () => {
    expect(de(n.pyg, 'P.1')).toBe(140_000);
    expect(de(n.pyg, 'P.4')).toBe(-50_000);
    expect(de(n.pyg, 'P.6')).toBe(-20_000);
    expect(de(n.pyg, 'P.8')).toBe(-4_000);
    expect(de(n.pyg, 'P.A1')).toBe(66_000);
    expect(de(n.pyg, 'P.A5')).toBe(66_000);
    expect(de(n.pyg, 'P.A5.1')).toBe(62_000);
    expect(de(n.pyg, 'P.A5.2')).toBe(4_000);
    expect(n.cuadraPyg).toBe(true);
  });

  it('saldos de signo contrario al otro lado y cuentas sin epígrafe', () => {
    const cuentasRaras: SaldoConsolidadoCuenta[] = [
      {
        codigo: '5550',
        saldoDeudor: 100,
        dominante: 0,
        dependientes: 0,
        ajustes: 100,
      },
      {
        codigo: '1990',
        saldoDeudor: -100,
        dominante: -100,
        dependientes: 0,
        ajustes: 0,
      },
    ];
    const r = estadosNofcac({
      cuentas: cuentasRaras,
      resultadoSociosExternos: 0,
      reclasificacionSociosExternos: 0,
    });
    expect(de(r.activo, 'B.V')).toBe(100);
    expect(de(r.patrimonioNetoPasivo, 'PC.X')).toBe(100);
    expect(r.sinClasificar).toEqual([{ codigo: '1990', saldoDeudor: -100 }]);
    expect(r.cuadraBalance).toBe(true);
  });

  it('reclasifica a socios externos el PN de dependientes sin eliminación', () => {
    const r = estadosNofcac({
      cuentas,
      resultadoSociosExternos: 4_000,
      reclasificacionSociosExternos: 10_000,
    });
    expect(de(r.patrimonioNetoPasivo, 'PN.A1.IV')).toBe(-10_000);
    expect(de(r.patrimonioNetoPasivo, 'PN.A4')).toBe(54_000);
    expect(r.cuadraBalance).toBe(true);
  });

  it('exportación CSV determinista con BOM', () => {
    const meta = {
      grupo: 'Grupo',
      desde: '2026-01-01',
      hasta: '2026-12-31',
      moneda: 'EUR',
    };
    const a = estadosNofcacACsv(n, meta);
    expect(a).toBe(estadosNofcacACsv(n, meta));
    expect(a.charCodeAt(0)).toBe(0xfeff);
    expect(a).toContain(
      'balance_activo;A.I.1;1. Fondo de comercio de consolidación;;36000,00',
    );
    expect(a).toContain(
      'perdidas_ganancias;P.8;8. Amortización del inmovilizado;6800;-4000,00',
    );
  });
});
