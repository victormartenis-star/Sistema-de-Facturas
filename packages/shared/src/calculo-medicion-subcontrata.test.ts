import { describe, expect, it } from 'vitest';
import {
  amortizarAcopio,
  baseCertificacionMedida,
  unidadesMedicion,
  valorarMedicion,
} from './calculo';
import { asientoDesdeFactura, totalesAsiento } from './contabilidad';

describe('mediciones y acopios de subcontrata', () => {
  it('valora la cantidad acumulada y conserva el céntimo entre periodos', () => {
    const precio = unidadesMedicion('0.0150');
    const primero = valorarMedicion(10_000n, 0n, 20_000n, precio, 0n);
    const segundo = valorarMedicion(
      20_000n,
      10_000n,
      20_000n,
      precio,
      primero.importeOrigen,
    );
    expect(primero.importePeriodo).toBe(2n);
    expect(segundo.importePeriodo).toBe(1n);
    expect(() =>
      valorarMedicion(20_001n, 10_000n, 20_000n, precio, 2n),
    ).toThrow(expect.objectContaining({ code: 'SUB_MEASUREMENT_EXCESS' }));
  });

  it('redondea la amortización y limita el saldo y el coste disponible', () => {
    expect(amortizarAcopio(6000n, 20_001n, { puntosBase: 2500 })).toBe(5000n);
    expect(baseCertificacionMedida(20_001n, 99n, 5000n)).toBe(15_100n);
    expect(() => amortizarAcopio(49n, 50n, { importe: 50n })).toThrow(
      expect.objectContaining({ code: 'SUB_STOCK_AMORTIZATION_INVALID' }),
    );
    expect(() => baseCertificacionMedida(100n, 9n, 101n)).toThrow();
  });

  it('conserva producción en gasto, compensa 4070 y cuadra con retención e IVA', () => {
    const lineas = asientoDesdeFactura({
      kind: 'compra',
      invoiceNumber: 'M-1',
      contactName: 'Subcontrata',
      baseAmount: '202.50',
      vatAmount: '42.53',
      totalAmount: '245.03',
      retentionAmount: '10.13',
      esSubcontrata: true,
      esSubcontrataMedida: true,
      lineas: [
        { baseAmount: '270.00', projectId: 'obra' },
        { baseAmount: '-67.50', projectId: null },
      ],
    });
    expect(totalesAsiento(lineas).descuadre).toBe(0);
    expect(lineas).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          cuenta: '6070',
          debe: '270.00',
          projectId: 'obra',
        }),
        expect.objectContaining({ cuenta: '4070', haber: '67.50' }),
        expect.objectContaining({ cuenta: '4001', haber: '10.13' }),
      ]),
    );
  });
});
