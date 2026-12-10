import { describe, expect, it } from 'vitest';
import { cuadreAsiento } from './cierre-mensual';
import {
  asientoRevaloracion,
  calcularRevaloracion,
  controlRevaloracionCierre,
  contravalorCierre,
  ErrorRevaloracion,
  exigirRevaloracionContabilizable,
  firmaRevaloracion,
  revaloracionDtoSchema,
  tipoCierreEscalado,
  tipoCierreTexto,
  tipoCierreUpsertSchema,
  validarAprobacionRevaloracion,
} from './revaloracion-divisas';

const cuenta = (
  id: string,
  moneda: string,
  saldoDivisa: bigint,
  contravalorHistorico: bigint,
) => ({
  bankAccountId: id,
  nombre: `Cuenta ${id}`,
  moneda,
  saldoDivisa,
  contravalorHistorico,
});

const codigo = (fn: () => unknown) => {
  try {
    fn();
  } catch (e) {
    return (e as ErrorRevaloracion).code;
  }
  return null;
};

describe('tipo de cierre', () => {
  it('escala 6 exacta y texto canónico', () => {
    expect(tipoCierreEscalado('1.0845')).toBe(1_084_500n);
    expect(tipoCierreEscalado('0.000001')).toBe(1n);
    expect(tipoCierreTexto(1_084_500n)).toBe('1.084500');
    expect(tipoCierreTexto(1n)).toBe('0.000001');
    expect(tipoCierreTexto(160_250_000n)).toBe('160.250000');
  });
  it.each(['0', '0.000000', '-1.2', '1e3', '1.1234567', '', '12345678'])(
    'rechaza «%s»',
    (t) => expect(codigo(() => tipoCierreEscalado(t))).toBe('FX_RATE_INVALID'),
  );
  it('contrato del tipo: sin cero ni campos extra', () => {
    expect(tipoCierreUpsertSchema.safeParse({ tipo: '1.0845' }).success).toBe(
      true,
    );
    expect(tipoCierreUpsertSchema.safeParse({ tipo: '0.000' }).success).toBe(
      false,
    );
    expect(tipoCierreUpsertSchema.safeParse({ tipo: '1', x: 1 }).success).toBe(
      false,
    );
  });
});

describe('contravalor de cierre', () => {
  it('half-up simétrico en el céntimo límite', () => {
    // 100,01 USD a 2 → 50,005 € → 50,01 €; y con signo → −50,01 €.
    expect(contravalorCierre(10_001n, 2_000_000n)).toBe(5_001n);
    expect(contravalorCierre(-10_001n, 2_000_000n)).toBe(-5_001n);
    // 100,00 USD a 3 → 33,333… € → 33,33 €.
    expect(contravalorCierre(10_000n, 3_000_000n)).toBe(3_333n);
    // Importes grandes sin pérdida: 9.007.199.254.740,99 JPY a 160,25.
    expect(contravalorCierre(900_719_925_474_099n, 160_250_000n)).toBe(
      5_620_717_163_645n,
    );
  });
});

describe('calcularRevaloracion', () => {
  const tipos = new Map([
    ['USD', '1.10'],
    ['GBP', '0.85'],
  ]);
  it('ganancias, pérdidas, orden estable y cuentas sin diferencia', () => {
    const c = calcularRevaloracion({
      tipos,
      cuentas: [
        cuenta('b', 'USD', 110_000n, 95_000n), // 1.000 € − 950 € = +50 €
        cuenta('a', 'GBP', 85_000n, 105_000n), // 1.000 € − 1.050 € = −50 €
        cuenta('c', 'USD', 11_000n, 10_000n), // sin diferencia
        cuenta('d', 'EUR', 5_000n, 5_000n), // euros: se ignora
        cuenta('e', 'CHF', 0n, 0n), // sin movimientos: no exige tipo
      ],
    });
    expect(
      c.lineas.map((l) => [
        l.posicion,
        l.bankAccountId,
        l.diferencia,
        l.cuenta,
      ]),
    ).toEqual([
      [1, 'a', -5_000n, '6680'],
      [2, 'b', 5_000n, '7680'],
    ]);
    expect(c.lineas[0].tipo).toBe('0.850000');
    expect([c.ganancias, c.perdidas, c.neto]).toEqual([5_000n, 5_000n, 0n]);
    expect(c.cuentasSinDiferencia).toBe(1);
    expect(c.monedasSinTipo).toEqual([]);
    expect(() => exigirRevaloracionContabilizable(c)).not.toThrow();
  });
  it('sin tipo para una moneda con saldo → FX_RATE_MISSING; sin diferencias → EMPTY', () => {
    const sin = calcularRevaloracion({
      tipos,
      cuentas: [cuenta('x', 'JPY', 100n, 1n), cuenta('y', 'USD', 110n, 100n)],
    });
    expect(sin.monedasSinTipo).toEqual(['JPY']);
    expect(codigo(() => exigirRevaloracionContabilizable(sin))).toBe(
      'FX_RATE_MISSING',
    );
    const vacia = calcularRevaloracion({
      tipos,
      cuentas: [cuenta('y', 'USD', 110n, 100n)],
    });
    expect(codigo(() => exigirRevaloracionContabilizable(vacia))).toBe(
      'FX_REVALUATION_EMPTY',
    );
  });
  it('saldo negativo (descubierto) revalora con su signo', () => {
    const c = calcularRevaloracion({
      tipos,
      cuentas: [cuenta('n', 'USD', -110_000n, -95_000n)],
    });
    expect(c.lineas[0]).toMatchObject({
      contravalorCierre: -100_000n,
      diferencia: -5_000n,
      cuenta: '6680',
    });
  });
  it('la firma cambia si cambia el tipo o el saldo', () => {
    const base = calcularRevaloracion({
      tipos,
      cuentas: [cuenta('b', 'USD', 110_000n, 95_000n)],
    });
    const otroTipo = calcularRevaloracion({
      tipos: new Map([['USD', '1.11']]),
      cuentas: [cuenta('b', 'USD', 110_000n, 95_000n)],
    });
    expect(firmaRevaloracion(base.lineas)).toBe(
      firmaRevaloracion([...base.lineas].reverse()),
    );
    expect(firmaRevaloracion(base.lineas)).not.toBe(
      firmaRevaloracion(otroTipo.lineas),
    );
  });
});

describe('asiento y aprobación', () => {
  it('+ 5720/7680 y − 6680/5720 cuadran por la suma de ganancias y pérdidas', () => {
    const asiento = asientoRevaloracion(
      [
        { nombre: 'A', moneda: 'USD', diferencia: 5_001n },
        { nombre: 'B', moneda: 'GBP', diferencia: -1n },
        { nombre: 'C', moneda: 'GBP', diferencia: 0n },
      ],
      'Revaloración 12/2026',
    );
    expect(asiento.map((l) => [l.cuenta, l.debe, l.haber])).toEqual([
      ['5720', '50.01', '0.00'],
      ['7680', '0.00', '50.01'],
      ['6680', '0.01', '0.00'],
      ['5720', '0.00', '0.01'],
    ]);
    expect(cuadreAsiento(asiento)).toEqual({
      debe: 5_002n,
      haber: 5_002n,
      cuadra: true,
    });
  });
  it('SoD, estado y cuadre', () => {
    const v = (
      o: Partial<Parameters<typeof validarAprobacionRevaloracion>[0]>,
    ) =>
      codigo(() =>
        validarAprobacionRevaloracion({
          estado: 'borrador',
          preparadaPor: 'u1',
          usuario: 'u2',
          cuadra: true,
          ...o,
        }),
      );
    expect(v({})).toBeNull();
    expect(v({ usuario: 'u1' })).toBe('SOD_CONFLICT');
    expect(v({ estado: 'aprobada' })).toBe('FX_REVALUATION_NOT_DRAFT');
    expect(v({ cuadra: false })).toBe('FX_REVALUATION_UNBALANCED');
  });
  it('DTO: céntimos en texto con signo y versión positiva', () => {
    const id = '11111111-1111-4111-8111-111111111111';
    const dto = {
      id,
      ejercicio: 2026,
      mes: 12,
      estado: 'borrador',
      fechaCorte: '2026-12-31',
      fechaReversion: '2027-01-01',
      gananciasCentimos: '5000',
      perdidasCentimos: '5000',
      netoCentimos: '0',
      lineas: [
        {
          posicion: 1,
          bankAccountId: id,
          nombre: 'A',
          moneda: 'GBP',
          saldoDivisaCentimos: '85000',
          contravalorHistoricoCentimos: '105000',
          tipo: '0.850000',
          contravalorCierreCentimos: '100000',
          diferenciaCentimos: '-5000',
          cuenta: '6680',
        },
      ],
      preparadaPor: id,
      aprobadaPor: null,
      aprobadaEn: null,
      asientoId: null,
      asientoReversionId: null,
      motivoAnulacion: null,
      version: 1,
    };
    expect(revaloracionDtoSchema.safeParse(dto).success).toBe(true);
    expect(
      revaloracionDtoSchema.safeParse({ ...dto, version: 0 }).success,
    ).toBe(false);
    expect(
      revaloracionDtoSchema.safeParse({ ...dto, netoCentimos: '-0' }).success,
    ).toBe(false);
  });
});

describe('Fase 38.2 · controlRevaloracionCierre', () => {
  const vacio = { lineas: [], ganancias: 0n, perdidas: 0n, monedasSinTipo: [] };
  it('ok si aprobada o sin saldos; pendiente sin tipo o con diferencias', () => {
    expect(
      controlRevaloracionCierre({ calculo: vacio, aprobada: { neto: -1234n } }),
    ).toMatchObject({
      estado: 'ok',
      detalle: 'Revaloración aprobada (neto -12.34 €)',
    });
    expect(
      controlRevaloracionCierre({ calculo: vacio, aprobada: null }),
    ).toEqual({
      estado: 'ok',
      detalle: 'Sin saldos en divisa que revalorar',
      incidencias: 0,
      importe: null,
    });
    expect(
      controlRevaloracionCierre({
        calculo: { ...vacio, monedasSinTipo: ['GBP', 'USD'] },
        aprobada: null,
      }),
    ).toEqual({
      estado: 'pendiente',
      detalle: 'Falta tipo de cierre para: GBP, USD',
      incidencias: 2,
      importe: null,
    });
    const r = controlRevaloracionCierre({
      calculo: {
        lineas: [{} as never, {} as never],
        ganancias: 500n,
        perdidas: 200n,
        monedasSinTipo: [],
      },
      aprobada: null,
    });
    expect(r).toEqual({
      estado: 'pendiente',
      detalle: '2 cuenta(s) en divisa sin revalorar',
      incidencias: 2,
      importe: 700n,
    });
  });
});
