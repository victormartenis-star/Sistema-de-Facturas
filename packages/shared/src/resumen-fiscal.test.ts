import { describe, expect, it } from 'vitest';
import { computeResumenFiscal } from './resumen-fiscal';

describe('computeResumenFiscal', () => {
  it('separa repercutido, soportado y autoliquidación ISP por tipo', () => {
    const r = computeResumenFiscal([
      // Venta normal a un particular (rehabilitación de vivienda al 10 %)
      {
        kind: 'venta',
        isp: false,
        retentionAmount: 0,
        lines: [{ baseAmount: 20_000, vatPct: 10 }],
      },
      // Venta a otra constructora: ISP, sin cuota
      {
        kind: 'venta',
        isp: true,
        retentionAmount: 2_500,
        lines: [{ baseAmount: 50_000, vatPct: 21 }],
      },
      // Compra de material
      {
        kind: 'compra',
        isp: false,
        retentionAmount: 0,
        lines: [
          { baseAmount: 1_000, vatPct: 21 },
          { baseAmount: 500, vatPct: 10 },
        ],
      },
      // Subcontrata con ISP: autoliquidamos
      {
        kind: 'compra',
        isp: true,
        retentionAmount: 500,
        lines: [{ baseAmount: 10_000, vatPct: 21 }],
      },
    ]);

    expect(r.repercutido).toEqual([{ vatPct: 10, base: 20_000, cuota: 2_000 }]);
    expect(r.baseVentasIsp).toBe(50_000);
    expect(r.soportado).toEqual([
      { vatPct: 10, base: 500, cuota: 50 },
      { vatPct: 21, base: 1_000, cuota: 210 },
    ]);
    expect(r.autoliquidacionIsp).toEqual([
      { vatPct: 21, base: 10_000, cuota: 2_100 },
    ]);
    expect(r.totalRepercutido).toBe(2_000);
    expect(r.totalSoportado).toBe(260);
    expect(r.totalAutoliquidacionIsp).toBe(2_100);
    // La ISP se compensa: 2.000 − 260
    expect(r.resultado).toBe(1_740);
    expect(r.retencionGarantiaVentas).toBe(2_500);
    expect(r.retencionGarantiaCompras).toBe(500);
    expect(r.numeroFacturas).toEqual({ ventas: 2, compras: 2 });
  });

  it('suma las cuotas redondeadas de cada factura, como el libro registro', () => {
    // Tres facturas de 21,50 € al 21 %: 4,52 € cada una (4,515 redondeado),
    // 13,56 € en total; calculado sobre la base agregada (64,50) saldría 13,55.
    const factura = {
      kind: 'venta' as const,
      isp: false,
      retentionAmount: 0,
      lines: [{ baseAmount: 21.5, vatPct: 21 }],
    };
    const r = computeResumenFiscal([factura, factura, factura]);
    expect(r.repercutido).toEqual([{ vatPct: 21, base: 64.5, cuota: 13.56 }]);
  });

  it('las rectificativas (importes negativos) restan', () => {
    const r = computeResumenFiscal([
      {
        kind: 'venta',
        isp: false,
        retentionAmount: 0,
        lines: [{ baseAmount: 1_000, vatPct: 21 }],
      },
      {
        kind: 'venta',
        isp: false,
        retentionAmount: 0,
        lines: [{ baseAmount: -1_000, vatPct: 21 }],
      },
    ]);
    expect(r.repercutido).toEqual([{ vatPct: 21, base: 0, cuota: 0 }]);
    expect(r.resultado).toBe(0);
  });

  it('periodo vacío', () => {
    const r = computeResumenFiscal([]);
    expect(r.resultado).toBe(0);
    expect(r.repercutido).toEqual([]);
  });
});
