import { describe, expect, it } from 'vitest';
import {
  ErrorAplicacionCobro,
  cobroRecibidoCreateSchema,
  proponerAplicacionCobro,
  toleranciaDiferenciaCobro,
  validarAplicacionCobro,
} from './aplicacion-cobros';

const A = '00000000-0000-4000-8000-00000000000a';
const B = '00000000-0000-4000-8000-00000000000b';
const C = '00000000-0000-4000-8000-00000000000c';
const codigo = (f: () => unknown) => {
  try {
    f();
  } catch (e) {
    return (e as ErrorAplicacionCobro).code;
  }
  return null;
};

describe('propuesta determinista de aplicación', () => {
  const vencimientos = [
    {
      id: B,
      pendiente: 30_000n,
      fechaVencimiento: '2026-11-30',
      referencia: 'FV-2',
    },
    {
      id: A,
      pendiente: 12_105n,
      fechaVencimiento: '2026-11-15',
      referencia: 'FV-1',
    },
    {
      id: C,
      pendiente: 50_000n,
      fechaVencimiento: '2026-12-31',
      referencia: 'FV-3',
    },
  ];

  it('reparte por antigüedad con parcial al final y sin remanente', () => {
    expect(proponerAplicacionCobro({ importe: 50_000n, vencimientos })).toEqual(
      {
        lineas: [
          { vencimientoId: A, importe: 12_105n },
          { vencimientoId: B, importe: 30_000n },
          { vencimientoId: C, importe: 7_895n },
        ],
        aplicado: 50_000n,
        remanente: 0n,
      },
    );
  });

  it('prioriza las facturas citadas y deja remanente si sobra', () => {
    const r = proponerAplicacionCobro({
      importe: 100_000n,
      vencimientos,
      referencias: ['fv-3'],
    });
    expect(r.lineas.map((l) => l.vencimientoId)).toEqual([C, A, B]);
    expect(r.aplicado).toBe(92_105n);
    expect(r.remanente).toBe(7_895n);
  });

  it('ignora vencimientos sin pendiente y rechaza importes no positivos', () => {
    expect(
      proponerAplicacionCobro({
        importe: 1n,
        vencimientos: [
          { id: A, pendiente: 0n, fechaVencimiento: '2026-01-01' },
        ],
      }),
    ).toEqual({ lineas: [], aplicado: 0n, remanente: 1n });
    expect(
      codigo(() => proponerAplicacionCobro({ importe: 0n, vencimientos })),
    ).toBe('CASH_APP_AMOUNT_INVALID');
  });
});

describe('validación exacta de la aplicación', () => {
  const pendientes = new Map([
    [A, 12_105n],
    [B, 30_000n],
  ]);

  it('calcula aplicado, diferencias, remanente y pendientes restantes', () => {
    const r = validarAplicacionCobro({
      importe: 40_000n,
      pendientes,
      lineas: [
        { vencimientoId: A, importe: 12_000n, diferencia: 105n },
        { vencimientoId: B, importe: 20_000n, diferencia: 0n },
      ],
    });
    expect(r.aplicado).toBe(32_000n);
    expect(r.diferencias).toBe(105n);
    expect(r.remanente).toBe(8_000n);
    expect(r.lineas.map((l) => l.pendienteRestante)).toEqual([0n, 10_000n]);
  });

  it('nunca supera el pendiente ni el cobro, ni repite vencimiento', () => {
    expect(
      codigo(() =>
        validarAplicacionCobro({
          importe: 50_000n,
          pendientes,
          lineas: [{ vencimientoId: A, importe: 12_105n, diferencia: 1n }],
        }),
      ),
    ).toBe('CASH_APP_LINE_EXCEEDS_DUE');
    expect(
      codigo(() =>
        validarAplicacionCobro({
          importe: 40_000n,
          pendientes,
          lineas: [
            { vencimientoId: A, importe: 12_105n, diferencia: 0n },
            { vencimientoId: B, importe: 28_000n, diferencia: 0n },
          ],
        }),
      ),
    ).toBe('CASH_APP_EXCEEDS_RECEIPT');
    expect(
      codigo(() =>
        validarAplicacionCobro({
          importe: 40_000n,
          pendientes,
          lineas: [
            { vencimientoId: A, importe: 1n, diferencia: 0n },
            { vencimientoId: A, importe: 1n, diferencia: 0n },
          ],
        }),
      ),
    ).toBe('CASH_APP_DUPLICATE_DUE');
    expect(
      codigo(() =>
        validarAplicacionCobro({
          importe: 1n,
          pendientes,
          lineas: [{ vencimientoId: C, importe: 1n, diferencia: 0n }],
        }),
      ),
    ).toBe('CASH_APP_DUE_SETTLED');
  });

  it('acota la diferencia al 1 % (mínimo 1 €, máximo 50 €)', () => {
    expect(toleranciaDiferenciaCobro(12_105n)).toBe(121n);
    expect(toleranciaDiferenciaCobro(12_049n)).toBe(120n);
    expect(toleranciaDiferenciaCobro(5_000n)).toBe(100n);
    expect(toleranciaDiferenciaCobro(10_000_000n)).toBe(5_000n);
    expect(
      codigo(() =>
        validarAplicacionCobro({
          importe: 30_000n,
          pendientes,
          lineas: [{ vencimientoId: B, importe: 29_000n, diferencia: 301n }],
        }),
      ),
    ).toBe('CASH_APP_DIFFERENCE_EXCEEDS_TOLERANCE');
  });
});

describe('contrato de alta del cobro', () => {
  const base = {
    contactId: A,
    bankAccountId: B,
    fecha: '2026-12-08',
    importeCentimos: '40000',
  };

  it('exige céntimos enteros en texto y vencimientos únicos', () => {
    expect(cobroRecibidoCreateSchema.parse(base).asignaciones).toEqual([]);
    for (const malo of [
      { ...base, importeCentimos: '400.00' },
      { ...base, importeCentimos: '0' },
      {
        ...base,
        asignaciones: [
          { vencimientoId: C, importeCentimos: '1' },
          { vencimientoId: C, importeCentimos: '2' },
        ],
      },
      { ...base, asignaciones: [{ vencimientoId: C, importeCentimos: '0' }] },
    ]) {
      expect(cobroRecibidoCreateSchema.safeParse(malo).success).toBe(false);
    }
  });
});
