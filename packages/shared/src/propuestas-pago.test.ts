import { describe, expect, it } from 'vitest';
import {
  ErrorPropuestaPago,
  generarPropuestaPago,
  propuestaPagoCreateSchema,
  revisarPropuestaPago,
  validarMaterializacionPago,
  type VencimientoPagable,
} from './propuestas-pago';

const OBRA = 'obra-a';
const v = (
  id: string,
  pendiente: bigint,
  fecha: string,
  extra: Partial<VencimientoPagable> = {},
): VencimientoPagable => ({
  id,
  obras: [OBRA],
  fechaVencimiento: fecha,
  pendiente,
  enRemesaViva: false,
  enPropuestaViva: false,
  bloqueoId: null,
  ibanValido: true,
  ...extra,
});
const codigo = (f: () => unknown) => {
  try {
    f();
  } catch (e) {
    return (e as ErrorPropuestaPago).code;
  }
  return null;
};

const base = [
  v('a', 30_000n, '2026-11-30'),
  v('b', 12_105n, '2026-11-15'),
  v('c', 50_000n, '2026-12-01'),
  v('d', 9_999n, '2026-10-01', { enRemesaViva: true }),
  v('e', 1_000n, '2026-10-02', { bloqueoId: 'h1' }),
  v('f', 2_000n, '2026-10-03', { obras: [OBRA, 'obra-b'] }),
  v('g', 3_000n, '2026-10-04', { ibanValido: false }),
  v('h', 4_000n, '2026-10-05', { enPropuestaViva: true }),
  v('i', 0n, '2026-10-06'),
];

describe('generación determinista de propuestas de pago', () => {
  it('excluye remesados, bloqueados, compartidos, sin IBAN y en otra propuesta', () => {
    const r = generarPropuestaPago({
      obraId: OBRA,
      criterio: 'vencimiento',
      limite: null,
      vencimientos: base,
    });
    expect(
      r.lineas.map((l) => [l.vencimientoId, l.motivo ?? 'incluido']),
    ).toEqual([
      ['d', 'remesado'],
      ['e', 'bloqueado'],
      ['f', 'obra_compartida'],
      ['g', 'sin_iban'],
      ['h', 'en_propuesta'],
      ['b', 'incluido'],
      ['a', 'incluido'],
      ['c', 'incluido'],
    ]);
    expect(r.lineas.find((l) => l.vencimientoId === 'e')?.bloqueoId).toBe('h1');
    expect([r.seleccionado, r.seleccionados]).toEqual([92_105n, 3]);
  });

  it('acota por límite con primer ajuste según el criterio', () => {
    const porFecha = generarPropuestaPago({
      obraId: OBRA,
      criterio: 'vencimiento',
      limite: 45_000n,
      vencimientos: base,
    });
    expect(
      porFecha.lineas.filter((l) => l.incluido).map((l) => l.vencimientoId),
    ).toEqual(['b', 'a']);
    expect(porFecha.seleccionado).toBe(42_105n);
    expect(porFecha.lineas.find((l) => l.vencimientoId === 'c')?.motivo).toBe(
      'sin_saldo',
    );
    const mayor = generarPropuestaPago({
      obraId: OBRA,
      criterio: 'mayor_importe',
      limite: 45_000n,
      vencimientos: base,
    });
    expect(
      mayor.lineas.filter((l) => l.incluido).map((l) => l.vencimientoId),
    ).toEqual(['a', 'b']);
    const menor = generarPropuestaPago({
      obraId: OBRA,
      criterio: 'menor_importe',
      limite: 50_000n,
      vencimientos: base,
    });
    expect(
      menor.lineas.filter((l) => l.incluido).map((l) => l.vencimientoId),
    ).toEqual(['b', 'a']);
    expect(
      codigo(() =>
        generarPropuestaPago({
          obraId: OBRA,
          criterio: 'vencimiento',
          limite: 0n,
          vencimientos: base,
        }),
      ),
    ).toBe('PAY_PROP_LIMIT_INVALID');
  });
});

describe('revisión y materialización', () => {
  const g = generarPropuestaPago({
    obraId: OBRA,
    criterio: 'vencimiento',
    limite: 45_000n,
    vencimientos: base,
  });

  it('cambia solo líneas revisables sin superar el límite', () => {
    const r = revisarPropuestaPago({
      limite: 45_000n,
      lineas: g.lineas,
      cambios: [{ vencimientoId: 'a', incluir: false }],
    });
    expect([r.seleccionado, r.seleccionados]).toEqual([12_105n, 1]);
    expect(r.lineas.find((l) => l.vencimientoId === 'a')?.motivo).toBe(
      'manual',
    );
    expect(
      codigo(() =>
        revisarPropuestaPago({
          limite: 45_000n,
          lineas: r.lineas,
          cambios: [{ vencimientoId: 'c', incluir: true }],
        }),
      ),
    ).toBe('PAY_PROP_EXCEEDS_LIMIT');
    expect(
      codigo(() =>
        revisarPropuestaPago({
          limite: null,
          lineas: g.lineas,
          cambios: [{ vencimientoId: 'e', incluir: true }],
        }),
      ),
    ).toBe('PAY_PROP_LINE_LOCKED');
    expect(
      codigo(() =>
        revisarPropuestaPago({
          limite: null,
          lineas: g.lineas,
          cambios: [{ vencimientoId: 'zz', incluir: true }],
        }),
      ),
    ).toBe('PAY_PROP_LINE_NOT_FOUND');
  });

  it('revalida pendientes, bloqueos y remesas al materializar', () => {
    const incluidos = g.lineas
      .filter((l) => l.incluido)
      .map((l) => ({ vencimientoId: l.vencimientoId, pendiente: l.pendiente }));
    const actuales = new Map(base.map((x) => [x.id, x]));
    expect(
      validarMaterializacionPago({ obraId: OBRA, incluidos, actuales }),
    ).toBe(42_105n);
    actuales.set('a', v('a', 30_000n, '2026-11-30', { bloqueoId: 'h2' }));
    actuales.set('b', v('b', 12_000n, '2026-11-15'));
    let detalle: unknown;
    try {
      validarMaterializacionPago({ obraId: OBRA, incluidos, actuales });
    } catch (e) {
      detalle = (e as ErrorPropuestaPago).detalle;
    }
    expect(detalle).toEqual({
      obsoletos: [
        { vencimientoId: 'b', motivo: 'pendiente_cambiado' },
        { vencimientoId: 'a', motivo: 'bloqueado' },
      ],
    });
    expect(
      codigo(() =>
        validarMaterializacionPago({ obraId: OBRA, incluidos: [], actuales }),
      ),
    ).toBe('PAY_PROP_EMPTY');
  });

  it('exige límite en céntimos enteros en texto', () => {
    const ok = {
      obraId: '00000000-0000-4000-8000-000000000001',
      bankAccountId: '00000000-0000-4000-8000-000000000002',
      fechaCorte: '2026-12-31',
      fechaEjecucion: '2026-12-10',
    };
    expect(propuestaPagoCreateSchema.parse(ok).criterio).toBe('vencimiento');
    for (const limiteCentimos of ['100.00', '0', '-5', 'abc'])
      expect(
        propuestaPagoCreateSchema.safeParse({ ...ok, limiteCentimos }).success,
      ).toBe(false);
  });
});
