import { describe, expect, it } from 'vitest';
import {
  ErrorControlObra,
  UMBRALES_OBRA_POR_DEFECTO,
  aplicarModificacion,
  calcularControlObra,
  modificacionPresupuestoCreateSchema,
  nivelConsumo,
  transicionAlerta,
  umbralesObraSchema,
  validarDecisionModificacion,
  vigentePorCapitulo,
  type EntradaControlObra,
} from './control-presupuestario-obra';

const codigo = (fn: () => unknown) => {
  try {
    fn();
  } catch (e) {
    return (e as ErrorControlObra).code;
  }
  return null;
};

const base: EntradaControlObra = {
  original: 1_000_000n,
  modificaciones: 0n,
  pedidos: [],
  subcontratas: [],
  costeReal: 0n,
  periodificado: [],
  certificado: 0n,
  facturado: 0n,
  umbrales: UMBRALES_OBRA_POR_DEFECTO,
};

describe('control presupuestario por obra', () => {
  it('vigente, comprometido, real y periodificado sin contar dos veces el albarán', () => {
    const r = calcularControlObra({
      ...base,
      modificaciones: 200_000n,
      pedidos: [
        // 5.000 € pedidos, 1.000 € facturados, 1.500 € periodificados → 2.500 €.
        { pedidoId: 'p1', importe: 500_000n, ejecutado: 100_000n },
        // Sobreejecutado: no resta de otros compromisos.
        { pedidoId: 'p2', importe: 10_000n, ejecutado: 20_000n },
      ],
      subcontratas: [{ importe: 300_000n, ejecutado: 100_001n }],
      costeReal: 400_000n,
      periodificado: [
        { pedidoId: 'p1', importe: 150_000n },
        { pedidoId: null, importe: 1n },
      ],
      certificado: 900_000n,
      facturado: 800_000n,
    });
    expect(r).toMatchObject({
      vigente: 1_200_000n,
      comprometido: 250_000n + 199_999n,
      periodificado: 150_001n,
      total: 250_000n + 199_999n + 400_000n + 150_001n,
      disponible: 1_200_000n - 1_000_000n,
      desviacion: -200_000n,
      desviacionBps: -1_667n,
      consumoBps: 8_333n,
      nivel: 'ok',
    });
  });

  it('desviación y consumo en puntos básicos con precisión BigInt y niveles por umbral', () => {
    const grande = 9_007_199_254_740_993n;
    const r = calcularControlObra({
      ...base,
      original: grande,
      costeReal: grande + 1n,
    });
    expect(r.desviacion).toBe(1n);
    expect(r.desviacionBps).toBe(0n);
    expect(r.consumoBps).toBe(10_000n);
    expect(r.nivel).toBe('critico');
    expect(nivelConsumo(8_999n, UMBRALES_OBRA_POR_DEFECTO)).toBe('ok');
    expect(nivelConsumo(9_000n, UMBRALES_OBRA_POR_DEFECTO)).toBe('aviso');
    expect(nivelConsumo(null, UMBRALES_OBRA_POR_DEFECTO)).toBe(
      'sin_presupuesto',
    );
    expect(
      calcularControlObra({ ...base, original: 0n, costeReal: 5n }),
    ).toMatchObject({ nivel: 'sin_presupuesto', desviacionBps: null });
  });

  it('modificaciones por capítulo: suma con signo y nunca vigente negativo', () => {
    const caps = vigentePorCapitulo(
      new Map([
        ['02', 300n],
        ['01', 1_000n],
      ]),
      new Map([['01', -100n]]),
    );
    expect(caps.map((c) => [c.capitulo, c.vigente])).toEqual([
      ['01', 900n],
      ['02', 300n],
    ]);
    const r = aplicarModificacion(caps, [
      { capitulo: '01', importe: -900n },
      { capitulo: '03', importe: 50n },
    ]);
    expect(r.total).toBe(-850n);
    expect(r.capitulos.map((c) => [c.capitulo, c.vigente])).toEqual([
      ['01', 0n],
      ['02', 300n],
      ['03', 50n],
    ]);
    expect(
      codigo(() =>
        aplicarModificacion(caps, [{ capitulo: '02', importe: -301n }]),
      ),
    ).toBe('BUDGET_MOD_NEGATIVE');
    expect(
      codigo(() =>
        aplicarModificacion(caps, [{ capitulo: '09', importe: -1n }]),
      ),
    ).toBe('BUDGET_MOD_NEGATIVE');
  });

  it('segregación: quien prepara no aprueba ni rechaza, pero sí anula su borrador', () => {
    const p = {
      estado: 'borrador' as const,
      preparadaPor: 'u1',
      usuario: 'u1',
    };
    expect(
      codigo(() => validarDecisionModificacion({ ...p, accion: 'aprobar' })),
    ).toBe('SOD_CONFLICT');
    expect(
      codigo(() => validarDecisionModificacion({ ...p, accion: 'rechazar' })),
    ).toBe('SOD_CONFLICT');
    expect(
      codigo(() => validarDecisionModificacion({ ...p, accion: 'anular' })),
    ).toBeNull();
    expect(
      codigo(() =>
        validarDecisionModificacion({ ...p, usuario: 'u2', accion: 'aprobar' }),
      ),
    ).toBeNull();
    expect(
      codigo(() =>
        validarDecisionModificacion({
          ...p,
          estado: 'aprobada',
          usuario: 'u2',
          accion: 'aprobar',
        }),
      ),
    ).toBe('BUDGET_MOD_NOT_DRAFT');
  });

  it('ciclo de la alerta: abrir, escalar, actualizar y resolver', () => {
    expect(transicionAlerta(null, 'ok')).toEqual({ accion: 'ninguna' });
    expect(transicionAlerta(null, 'aviso')).toEqual({
      accion: 'abrir',
      nivel: 'aviso',
    });
    expect(transicionAlerta({ nivel: 'aviso' }, 'critico')).toEqual({
      accion: 'escalar',
      nivel: 'critico',
    });
    expect(transicionAlerta({ nivel: 'critico' }, 'aviso')).toEqual({
      accion: 'actualizar',
    });
    expect(transicionAlerta({ nivel: 'aviso' }, 'ok')).toEqual({
      accion: 'resolver',
    });
    expect(transicionAlerta({ nivel: 'critico' }, 'sin_presupuesto')).toEqual({
      accion: 'resolver',
    });
  });

  it('contratos: céntimos en texto distintos de cero y umbrales ordenados', () => {
    expect(
      modificacionPresupuestoCreateSchema.safeParse({
        motivo: 'Modificado nº 1',
        lineas: [{ capitulo: '01', importeCentimos: '-12345' }],
      }).success,
    ).toBe(true);
    for (const importeCentimos of ['0', '1.5', '01', '-0', 1])
      expect(
        modificacionPresupuestoCreateSchema.safeParse({
          motivo: 'Modificado nº 1',
          lineas: [{ capitulo: '01', importeCentimos }],
        }).success,
      ).toBe(false);
    expect(
      umbralesObraSchema.safeParse({ avisoBps: 9000, criticoBps: 9000 })
        .success,
    ).toBe(false);
    expect(
      umbralesObraSchema.safeParse({ avisoBps: 8000, criticoBps: 11000 })
        .success,
    ).toBe(true);
  });
});
