import { describe, expect, it } from 'vitest';
import {
  antiguedad55,
  diasNaturales55,
  morosidad,
  mulDivRound,
  periodosMediosSaldos,
  periodosMediosTransaccional,
  pmpIcac,
  pmpIcacAbreviado,
  type FacturaPlazos,
  type LiquidacionPlazos,
  type VencimientoPlazos,
} from './index';

const periodo = { desde: '2026-01-01', corte: '2026-03-31' };
const pago = (
  importeCentimos: bigint,
  fecha: string,
  otros: Partial<LiquidacionPlazos> = {},
): LiquidacionPlazos => ({
  id: fecha,
  importeCentimos,
  fecha,
  origen: 'tesoreria',
  ...otros,
});
const plazo = (
  importeCentimos: bigint,
  liquidaciones: LiquidacionPlazos[] = [],
  otros: Partial<VencimientoPlazos> = {},
): VencimientoPlazos => ({
  id: 'v1',
  tipo: 'ordinario',
  fechaVencimiento: '2026-01-31',
  importeCentimos,
  liquidaciones,
  ...otros,
});
const factura = (
  vencimientos: VencimientoPlazos[],
  otros: Partial<FacturaPlazos> = {},
): FacturaPlazos => ({
  id: 'f1',
  tipo: 'compra',
  terceroId: 'p1',
  fechaFactura: '2026-01-01',
  baseCentimos: 10000n,
  ivaCentimos: 2100n,
  isp: false,
  retencionCentimos: 0n,
  vencimientos,
  ...otros,
});
const calcular = (...facturas: FacturaPlazos[]) =>
  periodosMediosTransaccional(facturas, periodo);

describe('55 · periodos medios de cobro y de pago', () => {
  it('el PMC de dos ventas de igual base pondera sin IVA incluso con cobros parciales', () => {
    const r = calcular(
      factura(
        [plazo(12100n, [pago(6050n, '2026-01-11'), pago(6050n, '2026-01-31')])],
        { tipo: 'venta' },
      ),
      factura([plazo(10000n, [pago(10000n, '2026-03-02')])], {
        tipo: 'venta',
        id: 'exenta',
        ivaCentimos: 0n,
      }),
    );
    expect(r.pmc).toEqual({
      importeCentimos: 20000n,
      dias: 40n,
      centesimasDia: 4000n,
    });
    const productoBruto = r.operaciones.reduce(
      (s, o) => s + o.importeCentimos * o.dias,
      0n,
    );
    expect(mulDivRound(productoBruto, 100n, 22100n)).toBe(3810n);
  });
  it('redondea el IVA por tipo antes de distribuir la cuota entre centros', () => {
    const porCentro = (visible: boolean, ivaCentimos = 1n) =>
      calcular(
        factura([plazo(7n + ivaCentimos)], {
          baseCentimos: 7n,
          ivaCentimos,
          imputaciones: [
            { baseCentimos: 4n, ivaBps: 1000n, visible },
            ...Array.from({ length: 3 }, () => ({
              baseCentimos: 1n,
              ivaBps: 2100n,
              visible: !visible,
            })),
          ],
        }),
      );
    expect(porCentro(true).operaciones[0]).toMatchObject({
      baseCentimos: 4n,
      importeCentimos: 4n,
    });
    expect(porCentro(false).operaciones[0]).toMatchObject({
      baseCentimos: 3n,
      importeCentimos: 4n,
    });
    expect(porCentro(true, 2n)).toMatchObject({
      cobertura: 'parcial',
      operaciones: [],
      excluidas: [{ motivo: 'descuadre' }],
    });
  });
  it('un filtro de obra o centro conserva base, garantía, IVA y parcial de su parte', () => {
    const f = factura(
      [
        plazo(10600n, [pago(5300n, '2026-01-10')]),
        plazo(500n, [], { id: 'g', tipo: 'retencion' }),
      ],
      { ivaCentimos: 1100n, retencionCentimos: 500n },
    );
    const calcularParte = (visible: boolean) =>
      calcular({
        ...f,
        imputaciones: [
          { baseCentimos: 4000n, ivaBps: 0n, visible },
          { baseCentimos: 5000n, ivaBps: 2100n, visible: !visible },
          { baseCentimos: 1000n, ivaBps: 500n, visible: !visible },
        ],
      });
    const a = calcularParte(true),
      b = calcularParte(false);
    expect(a.pmp.importeCentimos).toBe(1900n);
    expect(a.pendientes.retencionesProveedoresCentimos).toBe(200n);
    expect(a.operaciones.reduce((s, o) => s + o.importeCentimos, 0n)).toBe(
      4000n,
    );
    expect(b.operaciones.reduce((s, o) => s + o.importeCentimos, 0n)).toBe(
      7100n,
    );
    const total = calcular(f);
    for (const [i, t] of total.operaciones.entries()) {
      expect(
        a.operaciones[i].importeCentimos + b.operaciones[i].importeCentimos,
      ).toBe(t.importeCentimos);
      expect(
        a.operaciones[i].baseCentimos + b.operaciones[i].baseCentimos,
      ).toBe(t.baseCentimos);
    }
    expect(calcular({ ...f, imputaciones: [] }).cobertura).toBe('parcial');
  });
  it('días civiles UTC incluidos años bisiestos sin depender de horario de verano', () => {
    expect(diasNaturales55('2024-02-28', '2024-03-01')).toBe(2n);
    expect(diasNaturales55('2026-03-28', '2026-03-30')).toBe(2n);
    expect(diasNaturales55('2026-10-26', '2026-10-25')).toBe(-1n);
    expect(() => diasNaturales55('2025-02-29', '2025-03-01')).toThrow();
    expect(() =>
      periodosMediosTransaccional([], {
        desde: periodo.corte,
        corte: periodo.desde,
      }),
    ).toThrow();
  });
  it.each([0n, 400n, 1000n, 2100n])(
    'conserva base de 10000 ante cuotas de IVA de %s',
    (ivaCentimos) => {
      const bruto = 10000n + ivaCentimos;
      const r = calcular(
        factura(
          [
            plazo(bruto, [
              pago(bruto / 4n, '2026-01-11'),
              pago((bruto * 3n) / 4n, '2026-01-31'),
            ]),
          ],
          { ivaCentimos },
        ),
      );
      expect(r.pmp).toMatchObject({ dias: 25n, importeCentimos: 10000n });
      expect(r.pmc.dias).toBeNull();
    },
  );
  it('pondera por base y separa ISP, venta y pendiente sin inventar fecha de pago', () => {
    const r = calcular(
      factura([plazo(12100n, [pago(6050n, '2026-01-11')])]),
      factura([plazo(10000n, [pago(10000n, '2026-02-10')])], {
        id: 'isp',
        ivaCentimos: 0n,
        isp: true,
      }),
      factura([plazo(12100n)], { tipo: 'venta', id: 'v' }),
    );
    expect(r.pmp).toMatchObject({ importeCentimos: 15000n, dias: 30n });
    expect(r.isp.pmp.dias).toBe(40n);
    expect(r.sinIsp.pmp.dias).toBe(10n);
    expect(r.pendientes).toMatchObject({
      proveedoresCentimos: 5000n,
      clientesCentimos: 10000n,
    });
    expect(r.pmc.dias).toBeNull();
    const s = periodosMediosSaldos(r);
    expect(s.pmpDias).toBe(23n);
    expect(s.pmcDias).toBe(90n);
    expect(s.isp.pmpDias).toBe(0n);
    expect(s.sinIsp.pmpDias).toBe(45n);
    expect(s.isp.pmcDias).toBeNull();
  });
  it('imputa por diferencias acumuladas de céntimos en cada fracción y vencimiento', () => {
    const r = calcular(
      factura(
        [
          plazo(2n, [pago(1n, '2026-01-03'), pago(1n, '2026-01-02')]),
          plazo(1n, [], { id: 'v2', fechaVencimiento: '2026-03-01' }),
        ],
        { baseCentimos: 2n, ivaCentimos: 1n },
      ),
    );
    expect(r.operaciones.map((x) => x.baseCentimos)).toEqual([1n, 0n, 1n]);
    expect(r.pmp).toMatchObject({ importeCentimos: 1n, dias: 1n });
    expect(r.pendientes.proveedoresCentimos).toBe(1n);
  });
  it('las garantías no soportan una segunda reducción de IVA ni de base', () => {
    const r = calcular(
      factura(
        [
          plazo(11100n, [pago(11100n, '2026-01-11')]),
          plazo(1000n, [pago(1000n, '2026-03-12')], {
            id: 'g',
            tipo: 'retencion',
          }),
        ],
        { tipo: 'venta', retencionCentimos: 1000n },
      ),
    );
    expect(r.pmc).toMatchObject({ importeCentimos: 10000n, dias: 16n });
    expect(r.pmcSinRetenciones).toMatchObject({
      importeCentimos: 9000n,
      dias: 10n,
    });
  });
  it('las garantías pendientes no entran en la media efectiva', () => {
    const r = calcular(
      factura(
        [
          plazo(11100n, [pago(11100n, '2026-01-11')]),
          plazo(1000n, [], { id: 'g', tipo: 'retencion' }),
        ],
        { tipo: 'venta', retencionCentimos: 1000n },
      ),
    );
    expect(r.pmc).toEqual(r.pmcSinRetenciones);
    expect(r.pendientes).toMatchObject({
      clientesCentimos: 1000n,
      retencionesClientesCentimos: 1000n,
    });
  });
  it('reconstruye al corte, incluyendo pago anulado después y excluyendo anulado en el corte y futuro', () => {
    const r = calcular(
      factura(
        [
          plazo(12100n, [
            pago(6050n, '2026-01-20', { fechaAnulacion: '2026-04-01' }),
            pago(6050n, '2026-01-22', { fechaAnulacion: periodo.corte }),
            pago(6050n, '2026-04-01'),
          ]),
        ],
        { fechaRecepcionFactura: '2026-01-05' },
      ),
    );
    expect(r.pmp).toMatchObject({ importeCentimos: 5000n, dias: 15n });
    expect(r.pendientes.proveedoresCentimos).toBe(5000n);
  });
  it('usa la compensación bancaria de talones, distingue tránsito y aplicaciones no monetarias', () => {
    const r = calcular(
      factura([
        plazo(12100n, [
          pago(1210n, '2026-01-01', { origen: 'anticipo' }),
          pago(1210n, '2026-01-02', { origen: 'compensacion' }),
          pago(1210n, '2026-01-03', { fechaCaja: null }),
          pago(1210n, '2026-01-04', { fechaCaja: '2026-04-02' }),
          pago(2420n, '2026-01-06', { fechaCaja: '2026-01-21' }),
        ]),
      ]),
    );
    expect(r.pmp).toMatchObject({ importeCentimos: 2000n, dias: 20n });
    expect(r.pendientes.proveedoresCentimos).toBe(4000n);
    expect(
      r.operaciones.filter((x) => x.estado === 'en_transito'),
    ).toHaveLength(2);
  });
  it('el saldo inicial no duplica el flujo y solo los pagos del periodo ponderan', () => {
    const r = calcular(
      factura(
        [plazo(12100n, [pago(6050n, '2025-12-31'), pago(6050n, '2026-01-10')])],
        { fechaFactura: '2025-12-01' },
      ),
    );
    expect(r.pmp).toMatchObject({ importeCentimos: 5000n, dias: 40n });
    expect(morosidad(r).proveedores[0].pagadoCentimos).toBe(6050n);
    expect(periodosMediosSaldos(r).pmpDias).toBeNull();
    expect(r.pendientes.proveedoresCentimos).toBe(0n);
  });
  it('no inventa cobertura con rectificaciones sin desglose, duplicados ni importes inconsistentes', () => {
    const r = calcular(
      factura([plazo(100n)], { id: 'rec', rectificativa: true }),
      factura([plazo(12100n)], { id: 'isp', isp: true }),
      factura([plazo(999n)], { id: 'incompleta' }),
      factura([plazo(-12100n)], {
        id: 'negativa',
        baseCentimos: -10000n,
        ivaCentimos: -2100n,
      }),
      factura([plazo(12100n)], { id: 'futura', fechaFactura: '2026-04-01' }),
    );
    expect(r.excluidas.map((x) => x.facturaId)).toEqual([
      'rec',
      'isp',
      'incompleta',
      'negativa',
    ]);
    expect(r.cobertura).toBe('parcial');
    expect(r.operaciones).toHaveLength(0);
    expect(calcular().cobertura).toBe('sin_datos');
    expect(() => calcular(factura([]), factura([]))).toThrow();
    expect(() =>
      calcular(factura([plazo(12100n, [pago(12101n, '2026-02-01')])])),
    ).toThrow();
    expect(() =>
      calcular(
        factura([
          plazo(12100n, [pago(1n, '2026-01-10'), pago(1n, '2026-01-10')]),
        ]),
      ),
    ).toThrow();
  });
});

describe('55 · ICAC, antigüedad y proveedor', () => {
  const legal = {
    sujetaLeyMorosidad: true,
    fechaPrestacion: '2026-01-01',
    plazoPactadoDias: 30n,
    subcontrata: true,
  };
  it('pondera importes satisfechos y pendientes con su fecha legal, sin redondeo intermedio', () => {
    const r = calcular(
      factura([plazo(12100n, [pago(6050n, '2026-02-10')])], {
        ...legal,
        fechaRecepcionFactura: '2026-01-11',
      }),
    );
    expect(r.pmp).toMatchObject({ importeCentimos: 5000n, dias: 30n });
    const p = pmpIcac(r);
    expect(p.pagadas).toMatchObject({ importeCentimos: 6050n, dias: 40n });
    expect(p.pendientes).toMatchObject({ importeCentimos: 6050n, dias: 89n });
    expect(p).toMatchObject({
      pmpDias: 65n,
      alertaLegal: true,
      facturasPagadas: 0,
      cobertura: 'completa',
    });
  });
  it('día 60 no activa >60, día 61 sí. Cuenta la factura una sola vez', () => {
    for (const [dia, alerta] of [
      ['2026-03-02', false],
      ['2026-03-03', true],
    ] as const) {
      const r = calcular(
        factura(
          [plazo(12100n, [pago(1n, '2026-01-05'), pago(12099n, dia)])],
          legal,
        ),
      );
      const p = pmpIcac(r);
      expect(p.facturasPagadas).toBe(1);
      expect(p.facturasEnPlazo).toBe(alerta ? 0 : 1);
      expect(p.volumenEnPlazoCentimos).toBe(alerta ? 0n : 12100n);
      expect(p.alertaLegal).toBe(alerta);
      const m = morosidad(r);
      expect(m.facturas[0]).toMatchObject({
        alertaLegal: alerta,
        superaPacto: true,
      });
      expect(m.proveedores[0].facturasMas60).toBe(alerta ? 1 : 0);
    }
  });
  it('el umbral se compara antes del redondeo, incluso si el PMP se muestra como 60', () => {
    const r = calcular(
      factura(
        [plazo(12100n, [pago(12099n, '2026-03-02'), pago(1n, '2026-03-03')])],
        legal,
      ),
    );
    expect(pmpIcac(r)).toMatchObject({ pmpDias: 60n, alertaLegal: true });
  });
  it('no confunde emisión con recepción ni un tercero fuera del ámbito con un incumplimiento', () => {
    const falta = calcular(
      factura([plazo(12100n)], { sujetaLeyMorosidad: true }),
    );
    expect(pmpIcac(falta)).toMatchObject({
      cobertura: 'parcial',
      pmpDias: null,
      alertaLegal: null,
    });
    expect(morosidad(falta).facturas[0]).toMatchObject({
      supera60: true,
      superaPacto: null,
      alertaLegal: null,
    });
    const fuera = calcular(
      factura([plazo(12100n)], { ...legal, sujetaLeyMorosidad: false }),
    );
    expect(pmpIcac(fuera).cobertura).toBe('sin_datos');
    expect(morosidad(fuera).facturas[0].alertaLegal).toBeNull();
    const recibida = calcular(
      factura([plazo(12100n)], {
        sujetaLeyMorosidad: true,
        fechaRecepcionFactura: '2026-01-30',
      }),
    );
    expect(pmpIcac(recibida)).toMatchObject({
      pmpDias: 60n,
      alertaLegal: false,
    });
  });
  it('la compensación pendiente sí queda pendiente de pago material para ICAC', () => {
    const r = calcular(
      factura(
        [plazo(12100n, [pago(12100n, '2026-02-10', { fechaCaja: null })])],
        legal,
      ),
    );
    expect(pmpIcac(r).pendientes.importeCentimos).toBe(12100n);
    expect(r.pendientes.proveedoresCentimos).toBe(0n);
  });
  it('distingue el modelo abreviado y ausencia de denominador', () => {
    expect(pmpIcacAbreviado(100n, 1000n)).toBe(37n);
    expect(pmpIcacAbreviado(0n, 1n)).toBe(0n);
    expect(pmpIcacAbreviado(100n, 0n)).toBeNull();
    expect(pmpIcacAbreviado(-1n, 100n)).toBeNull();
    expect(pmpIcacAbreviado(1n, -100n)).toBeNull();
  });
  it.each([
    [-1n, 'no_vencido'],
    [0n, 'd0_30'],
    [30n, 'd0_30'],
    [31n, 'd31_60'],
    [60n, 'd31_60'],
    [61n, 'd61_90'],
    [90n, 'd61_90'],
    [91n, 'mas_90'],
  ] as const)('clasifica %s días en %s', (dias, tramo) => {
    expect(antiguedad55(dias)).toBe(tramo);
  });
  it('separa edad y demora, desglosa saldo vivo por factura y tercero sin contar ventas', () => {
    const r = calcular(
      factura(
        [
          plazo(12100n, [pago(6050n, '2026-02-01')], {
            fechaVencimiento: '2026-01-29',
          }),
        ],
        legal,
      ),
      factura([plazo(12100n, [], { fechaVencimiento: '2026-04-02' })], {
        ...legal,
        id: 'f2',
      }),
      factura([plazo(12100n)], { ...legal, id: 'venta', tipo: 'venta' }),
    );
    const m = morosidad(r);
    expect(m.proveedores).toHaveLength(1);
    expect(m.proveedores[0]).toMatchObject({
      terceroId: 'p1',
      facturasMas60: 2,
      pendienteCentimos: 18150n,
      vencidoMas60Centimos: 6050n,
      alertaLegal: true,
    });
    expect(m.tramos).toMatchObject({ no_vencido: 12100n, d61_90: 6050n });
    expect(m.subcontratas).toHaveLength(1);
  });
});
