import { describe, expect, it } from 'vitest';
import {
  asientoComplementaria,
  calcularComplementaria,
  complementariaCreateSchema,
  consolidarCopa,
  desgloseCapitulos,
  ErrorAnaliticaObra,
  repartoExacto,
  validarAprobacionComplementaria,
} from './analitica-obra';
import { cuadreAsiento } from './cierre-mensual';
import {
  calcularControlObra,
  vigentePorCapitulo,
} from './control-presupuestario-obra';

const A = '00000000-0000-4000-8000-00000000000a';
const B = '00000000-0000-4000-8000-00000000000b';
const codigo = (f: () => unknown) => {
  try {
    f();
  } catch (e) {
    return (e as ErrorAnaliticaObra).code;
  }
  return null;
};

describe('repartoExacto', () => {
  it('conserva la suma por mayor resto, con signo y fuera del rango de Number', () => {
    expect(repartoExacto(100n, [1n, 1n, 1n])).toEqual([34n, 33n, 33n]);
    expect(repartoExacto(-100n, [1n, 1n, 1n])).toEqual([-34n, -33n, -33n]);
    expect(repartoExacto(10n, [0n, 3n, 7n])).toEqual([0n, 3n, 7n]);
    const grande = 9_007_199_254_740_993n;
    const p = repartoExacto(grande, [2n, 3n, 5n]);
    expect(p.reduce((s, x) => s + x, 0n)).toBe(grande);
    expect(() => repartoExacto(1n, [0n, 0n])).toThrow(RangeError);
  });
});

describe('periodificación complementaria', () => {
  const datos = new Map([
    [A, { certificadoOrigen: 300_000n, vigente: 1_000_000n }],
    [B, { certificadoOrigen: 0n, vigente: 50_000n }],
  ]);
  const servicios = [
    {
      certId: 'c2',
      projectId: B,
      proveedorId: null,
      importe: 20_000n,
      descripcion: 'Cert 2',
    },
    {
      certId: 'c1',
      projectId: A,
      proveedorId: null,
      importe: 45_000n,
      descripcion: 'Cert 1',
    },
  ];
  it('calcula producción no certificada y servicios con posiciones y totales', () => {
    const c = calcularComplementaria({
      produccion: [{ projectId: A, capitulo: '01', ejecutadoOrigen: 425_000n }],
      datos,
      servicios,
    });
    expect(c).toMatchObject({
      produccion: 125_000n,
      servicios: 65_000n,
      total: 190_000n,
    });
    expect(
      c.lineas.map((l) => [
        l.posicion,
        l.tipo,
        l.projectId,
        l.importe,
        l.cuenta,
      ]),
    ).toEqual([
      [1, 'produccion', A, 125_000n, '7050'],
      [2, 'servicio', A, 45_000n, '6070'],
      [3, 'servicio', B, 20_000n, '6070'],
    ]);
    const asiento = asientoComplementaria(c.lineas, 'Periodificación');
    expect(asiento.map((l) => [l.cuenta, l.debe, l.haber])).toEqual([
      ['4309', '1250.00', '0.00'],
      ['7050', '0.00', '1250.00'],
      ['6070', '450.00', '0.00'],
      ['4009', '0.00', '450.00'],
      ['6070', '200.00', '0.00'],
      ['4009', '0.00', '200.00'],
    ]);
    expect(cuadreAsiento(asiento)).toEqual({
      debe: 190_000n,
      haber: 190_000n,
      cuadra: true,
    });
  });
  it('rechaza producción no positiva, sobre el vigente, duplicada o vacía', () => {
    const p = (ejecutadoOrigen: bigint, projectId = A) => ({
      projectId,
      capitulo: null,
      ejecutadoOrigen,
    });
    const calc = (produccion: ReturnType<typeof p>[]) => () =>
      calcularComplementaria({ produccion, datos, servicios: [] });
    expect(codigo(calc([p(300_000n)]))).toBe(
      'COMPLEMENTARY_PRODUCTION_NOT_POSITIVE',
    );
    expect(codigo(calc([p(1_000_001n)]))).toBe(
      'COMPLEMENTARY_PRODUCTION_EXCEEDS_BUDGET',
    );
    expect(codigo(calc([p(400_000n), p(500_000n)]))).toBe(
      'COMPLEMENTARY_DUPLICATE_PROJECT',
    );
    expect(codigo(calc([]))).toBe('COMPLEMENTARY_EMPTY');
  });
  it('aprobación: borrador, SoD y cuadre', () => {
    const base = {
      estado: 'borrador' as const,
      preparadaPor: 'u1',
      usuario: 'u2',
      cuadra: true,
    };
    const v = (x: object) => () =>
      validarAprobacionComplementaria({ ...base, ...x });
    expect(codigo(v({}))).toBeNull();
    expect(codigo(v({ usuario: 'u1' }))).toBe('SOD_CONFLICT');
    expect(codigo(v({ estado: 'aprobada' }))).toBe('COMPLEMENTARY_NOT_DRAFT');
    expect(codigo(v({ cuadra: false }))).toBe('COMPLEMENTARY_UNBALANCED');
  });
  it('contrato de alta: céntimos positivos como texto y sin campos extra', () => {
    expect(
      complementariaCreateSchema.safeParse({
        produccion: [{ projectId: A, ejecutadoOrigenCentimos: '0' }],
      }).success,
    ).toBe(false);
    expect(complementariaCreateSchema.safeParse({ extra: 1 }).success).toBe(
      false,
    );
    expect(complementariaCreateSchema.parse({})).toEqual({
      produccion: [],
      incluirServicios: true,
    });
  });
});

describe('desglose por capítulo', () => {
  it('reparte por fase en proporción a las partidas y cuadra con el control de la obra', () => {
    const umbrales = { avisoBps: 9000, criticoBps: 10000 };
    const vigente = vigentePorCapitulo(
      new Map([
        ['01', 600_000n],
        ['02', 400_000n],
      ]),
      new Map([['01', 200_000n]]),
    );
    const pedidos = [
      { pedidoId: 'p1', phaseId: 'f1', importe: 300_000n, ejecutado: 0n },
      { pedidoId: 'p2', phaseId: null, importe: 10_001n, ejecutado: 1n },
    ];
    const periodificado = [
      { pedidoId: 'p1', phaseId: 'otra', importe: 100_000n },
    ];
    const subcontratas = [{ importe: 50_000n, ejecutado: 20_000n }];
    // La fase f1 abarca los dos capítulos (3:1); f2 solo el 02.
    const d = desgloseCapitulos({
      vigente,
      partidas: [
        { phaseId: 'f1', capitulo: '01', importe: 300_000n },
        { phaseId: 'f1', capitulo: '02', importe: 100_000n },
        { phaseId: 'f2', capitulo: '02', importe: 300_000n },
        { phaseId: null, capitulo: '01', importe: 300_000n },
      ],
      pedidos,
      subcontratas,
      realPorFase: [
        { phaseId: 'f2', importe: 333_333n },
        { phaseId: 'f1', importe: 1n },
        { phaseId: null, importe: 7n },
      ],
      periodificado,
      umbrales,
    });
    const fila = (c: string | null) =>
      d.capitulos.find((x) => x.capitulo === c)!;
    // p1: pendiente 200.000 y periodificado 100.000 → f1 (3:1).
    expect(fila('01')).toMatchObject({
      vigente: 800_000n,
      comprometido: 150_000n,
      periodificado: 75_000n,
      costeReal: 1n,
    });
    expect(fila('02')).toMatchObject({
      vigente: 400_000n,
      comprometido: 50_000n,
      periodificado: 25_000n,
      costeReal: 333_333n,
    });
    expect(fila(null)).toMatchObject({
      vigente: 0n,
      comprometido: 40_000n,
      costeReal: 7n,
      consumoBps: null,
      nivel: 'sin_presupuesto',
    });
    const control = calcularControlObra({
      original: 1_000_000n,
      modificaciones: 200_000n,
      pedidos,
      subcontratas,
      costeReal: 333_341n,
      periodificado,
      certificado: 0n,
      facturado: 0n,
      umbrales,
    });
    expect(d.totales).toMatchObject({
      vigente: control.vigente,
      comprometido: control.comprometido,
      costeReal: control.costeReal,
      periodificado: control.periodificado,
      total: control.total,
      desviacion: control.desviacion,
      desviacionBps: control.desviacionBps,
      consumoBps: control.consumoBps,
    });
  });
});

describe('CO-PA ejecutivo', () => {
  it('margen devengado y en caja por obra y consolidado con pb sobre totales', () => {
    const c = consolidarCopa([
      {
        projectId: A,
        vigente: 1_000_000n,
        certificado: 600_000n,
        produccionNoCertificada: 125_000n,
        costeReal: 500_000n,
        periodificado: 65_000n,
        cobrado: 400_000n,
        pagado: 450_000n,
      },
      {
        projectId: B,
        vigente: 0n,
        certificado: 0n,
        produccionNoCertificada: 0n,
        costeReal: 10_000n,
        periodificado: 0n,
        cobrado: 0n,
        pagado: 0n,
      },
    ]);
    expect(c.obras[0]).toMatchObject({
      ingresos: 725_000n,
      costes: 565_000n,
      margen: 160_000n,
      margenBps: 2207n,
      margenCaja: -50_000n,
      desviacion: -435_000n,
      desviacionBps: -4350n,
    });
    expect(c.obras[1]).toMatchObject({
      margen: -10_000n,
      margenBps: null,
      desviacionBps: null,
    });
    expect(c.totales).toMatchObject({
      ingresos: 725_000n,
      costes: 575_000n,
      margen: 150_000n,
      margenBps: 2069n,
      margenCaja: -50_000n,
    });
  });
});
