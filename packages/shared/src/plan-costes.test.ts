import { describe, expect, it } from 'vitest';
import {
  asignarRealAClases,
  combinarResultadosControl,
  compararVersionesPlan,
  controlPreventivoPlanSchema,
  desviacionPlan,
  disponibleCentro,
  ErrorPlanCoste,
  evaluarControlPreventivo,
  evaluarCuentaCajon,
  planCosteCreateSchema,
  planCosteLineasSchema,
  ratioComprasVentas,
  reglaControlPlanCreateSchema,
  repartirPlanMensual,
} from './plan-costes';

const doce = (v: bigint) => Array<bigint>(12).fill(v);
const suma = (xs: bigint[]) => xs.reduce((a, b) => a + b, 0n);

describe('repartirPlanMensual', () => {
  it('lineal: cuadra al céntimo y reparte el resto a los primeros meses', () => {
    const m = repartirPlanMensual({ metodo: 'lineal', anual: 100_005n });
    expect(suma(m)).toBe(100_005n);
    expect(m.slice(0, 9)).toEqual(Array(9).fill(8_334n));
    expect(m.slice(9)).toEqual(Array(3).fill(8_333n));
  });

  it('lineal de 0 y de 11 céntimos', () => {
    expect(repartirPlanMensual({ metodo: 'lineal', anual: 0n })).toEqual(
      doce(0n),
    );
    const m = repartirPlanMensual({ metodo: 'lineal', anual: 11n });
    expect(suma(m)).toBe(11n);
    expect(m[11]).toBe(0n);
  });

  it('estacional: proporcional a los pesos y exacto', () => {
    const pesos = [0, 0, 1, 1, 2, 2, 2, 0, 1, 1, 0, 0];
    const m = repartirPlanMensual({
      metodo: 'estacional',
      anual: 1_000_001n,
      pesos,
    });
    expect(suma(m)).toBe(1_000_001n);
    expect(m[0]).toBe(0n);
    expect(m[2]).toBe(100_000n);
    // El céntimo sobrante va al primer mes de mayor resto (mayo).
    expect(m[4]).toBe(200_001n);
    expect(m[5]).toBe(200_000n);
  });

  it('estacional sin pesos positivos → COST_PLAN_LINES_INVALID', () => {
    expect(() =>
      repartirPlanMensual({
        metodo: 'estacional',
        anual: 10n,
        pesos: doce(0n).map(Number),
      }),
    ).toThrow(ErrorPlanCoste);
  });

  it('manual: devuelve los meses y exige cuadre con el anual', () => {
    const meses = [1n, 2n, 3n, 4n, 5n, 6n, 7n, 8n, 9n, 10n, 11n, 12n];
    expect(repartirPlanMensual({ metodo: 'manual', meses })).toEqual(meses);
    expect(() =>
      repartirPlanMensual({ metodo: 'manual', meses, anual: 79n }),
    ).toThrow(/suman 78/);
    expect(() =>
      repartirPlanMensual({ metodo: 'manual', meses: meses.slice(1) }),
    ).toThrow(ErrorPlanCoste);
  });
});

describe('disponible y control preventivo', () => {
  it('disponible = plan − consumido − comprometido', () => {
    expect(
      disponibleCentro({ plan: 1000n, consumido: 300n, comprometido: 250n })
        .disponible,
    ).toBe(450n);
  });

  const base = { plan: 100_000n, consumido: 60_000n, comprometido: 30_000n };

  it('sin exceso → ok (borde exacto incluido)', () => {
    const r = evaluarControlPreventivo({
      ...base,
      importe: 10_000n,
      nivel: 'bloquear',
    });
    expect(r.resultado).toBe('ok');
    expect(r.disponibleTras).toBe(0n);
    expect(r.consumoBp).toBe(10_000n);
  });

  it('tres niveles con exceso de 1 céntimo', () => {
    for (const nivel of ['informar', 'avisar', 'bloquear'] as const) {
      const r = evaluarControlPreventivo({ ...base, importe: 10_001n, nivel });
      expect(r.resultado).toBe(nivel);
      expect(r.exceso).toBe(1n);
      expect(r.bloquea).toBe(nivel === 'bloquear');
      expect(r.avisa).toBe(nivel === 'avisar');
    }
  });

  it('bloquear con autorización solo si quien la pide puede autorizar', () => {
    const e = { ...base, importe: 50_000n, nivel: 'bloquear' as const };
    expect(
      evaluarControlPreventivo({ ...e, autorizar: true, puedeAutorizar: false })
        .resultado,
    ).toBe('bloquear');
    const r = evaluarControlPreventivo({
      ...e,
      autorizar: true,
      puedeAutorizar: true,
    });
    expect(r.resultado).toBe('autorizado');
    expect(r.bloquea).toBe(false);
    expect(r.avisa).toBe(true);
  });

  it('tolerancia: 10 % sobre el plan, redondeo half-up', () => {
    const r = evaluarControlPreventivo({
      plan: 1_005n,
      consumido: 0n,
      comprometido: 0n,
      importe: 1_106n,
      nivel: 'avisar',
      toleranciaPct: '10',
    });
    expect(r.limite).toBe(1_106n);
    expect(r.resultado).toBe('ok');
  });

  it('sin regla y reducciones nunca exceden', () => {
    expect(
      evaluarControlPreventivo({ ...base, importe: 999_999n, nivel: null })
        .resultado,
    ).toBe('sin_regla');
    expect(
      evaluarControlPreventivo({
        plan: 0n,
        consumido: 10n,
        comprometido: 0n,
        importe: -5n,
        nivel: 'bloquear',
      }).resultado,
    ).toBe('ok');
  });

  it('centro sin plan: cualquier gasto excede', () => {
    const r = evaluarControlPreventivo({
      plan: 0n,
      consumido: 0n,
      comprometido: 0n,
      importe: 1n,
      nivel: 'avisar',
    });
    expect(r.resultado).toBe('avisar');
    expect(r.consumoBp).toBeNull();
  });

  it('combinar resultados devuelve el más grave', () => {
    expect(combinarResultadosControl(['ok', 'avisar', 'informar'])).toBe(
      'avisar',
    );
    expect(combinarResultadosControl(['autorizado', 'bloquear'])).toBe(
      'bloquear',
    );
    expect(combinarResultadosControl([])).toBe('sin_regla');
  });
});

describe('cuenta cajón', () => {
  const reglas = [
    { prefijo: '62', umbral: 1_000_000n, nivel: 'informar' as const },
    { prefijo: '629', umbral: 50_000n, nivel: 'avisar' as const, id: 'r629' },
  ];

  it('aplica el prefijo más largo', () => {
    const r = evaluarCuentaCajon({
      cuenta: '6290001',
      importe: 50_001n,
      reglas,
    });
    expect(r.prefijo).toBe('629');
    expect(r.resultado).toBe('avisar');
    expect(r.exceso).toBe(1n);
    expect(r.reglaId).toBe('r629');
  });

  it('por debajo del umbral → ok; cuenta sin regla → sin_regla', () => {
    expect(
      evaluarCuentaCajon({ cuenta: '629', importe: 50_000n, reglas }).resultado,
    ).toBe('ok');
    expect(
      evaluarCuentaCajon({ cuenta: '640', importe: 1n, reglas }).resultado,
    ).toBe('sin_regla');
  });
});

describe('ratio de compras sobre ventas', () => {
  it('82 % exacto cumple; un céntimo más no', () => {
    const ok = ratioComprasVentas({ compras: 8_200n, ventas: 10_000n });
    expect(ok.cumple).toBe(true);
    expect(ok.ratioBp).toBe(8_200n);
    const ko = ratioComprasVentas({ compras: 8_201n, ventas: 10_000n });
    expect(ko.cumple).toBe(false);
    expect(ko.exceso).toBe(1n);
  });

  it('caso del informe: 82,75 % no cumple el objetivo', () => {
    const r = ratioComprasVentas({
      compras: 827_500n,
      ventas: 1_000_000n,
      objetivoPct: '82',
    });
    expect(r.ratioBp).toBe(8_275n);
    expect(r.cumple).toBe(false);
    expect(r.exceso).toBe(7_500n);
  });

  it('sin ventas: cumple solo sin compras', () => {
    expect(ratioComprasVentas({ compras: 0n, ventas: 0n }).cumple).toBe(true);
    const r = ratioComprasVentas({ compras: 5n, ventas: 0n });
    expect(r.cumple).toBe(false);
    expect(r.ratioBp).toBeNull();
    expect(r.exceso).toBe(5n);
  });
});

describe('desviación del plan', () => {
  it('semáforo verde / ámbar / rojo', () => {
    const plan = doce(1_000n);
    const conReal = (v: bigint) =>
      desviacionPlan({ plan, real: doce(v), mesHasta: 3 }).semaforo;
    expect(conReal(900n)).toBe('verde');
    expect(conReal(901n)).toBe('ambar');
    expect(conReal(1_000n)).toBe('ambar');
    expect(conReal(1_001n)).toBe('rojo');
  });

  it('acumulados y desviación hasta el mes', () => {
    const d = desviacionPlan({
      plan: doce(1_000n),
      real: [1_200n, 800n, 1_100n, ...doce(0n).slice(3)],
      mesHasta: 3,
    });
    expect(d.planHasta).toBe(3_000n);
    expect(d.realHasta).toBe(3_100n);
    expect(d.desviacion).toBe(100n);
    expect(d.desviacionBp).toBe(333n);
    expect(d.planAnual).toBe(12_000n);
    expect(d.meses).toHaveLength(3);
  });

  it('sin plan: rojo si hay real', () => {
    expect(
      desviacionPlan({ plan: doce(0n), real: doce(1n), mesHasta: 1 }).semaforo,
    ).toBe('rojo');
  });
});

describe('real por clase y comparación de versiones', () => {
  it('cada cuenta a su clase de prefijo más largo; resto a ""', () => {
    const m = asignarRealAClases(
      ['62', '629'],
      [
        { cuenta: '6290000', meses: doce(1n) },
        { cuenta: '6210000', meses: doce(2n) },
        { cuenta: '6400000', meses: doce(3n) },
      ],
    );
    expect(m.get('629')![0]).toBe(1n);
    expect(m.get('62')![0]).toBe(2n);
    expect(m.get('')![0]).toBe(3n);
  });

  it('compara dos versiones', () => {
    const c = compararVersionesPlan(
      [{ centroId: 'a', clase: '62', importe: 100n }],
      [
        { centroId: 'a', clase: '62', importe: 150n },
        { centroId: 'b', clase: '64', importe: 10n },
      ],
    );
    expect(c.diferencia).toBe(60n);
    expect(c.filas.map((f) => f.diferencia)).toEqual([50n, 10n]);
  });
});

describe('contratos Zod', () => {
  const uuid = '11111111-1111-4111-8111-111111111111';

  it('plan: revisada exige base; campos desconocidos rechazados', () => {
    expect(
      planCosteCreateSchema.safeParse({
        ejercicio: 2026,
        tipo: 'revisada',
        nombre: 'R1',
      }).success,
    ).toBe(false);
    expect(
      planCosteCreateSchema.safeParse({ ejercicio: 2026, nombre: 'P', x: 1 })
        .success,
    ).toBe(false);
  });

  it('líneas: importes como texto en céntimos y sin duplicados', () => {
    const l = { centroId: uuid, clase: '629', metodo: 'lineal' };
    expect(
      planCosteLineasSchema.safeParse({
        lineas: [{ ...l, anualCentimos: '120000' }],
      }).success,
    ).toBe(true);
    expect(
      planCosteLineasSchema.safeParse({
        lineas: [{ ...l, anualCentimos: 120000 }],
      }).success,
    ).toBe(false);
    expect(
      planCosteLineasSchema.safeParse({
        lineas: [{ ...l, anualCentimos: '12.5' }],
      }).success,
    ).toBe(false);
    expect(
      planCosteLineasSchema.safeParse({
        lineas: [
          { ...l, anualCentimos: '1' },
          { ...l, anualCentimos: '2' },
        ],
      }).success,
    ).toBe(false);
  });

  it('reglas: el ratio no bloquea y la cajón exige umbral', () => {
    expect(
      reglaControlPlanCreateSchema.safeParse({
        tipo: 'ratio_compras',
        nivel: 'bloquear',
        umbralPct: '82',
      }).success,
    ).toBe(false);
    expect(
      reglaControlPlanCreateSchema.safeParse({
        tipo: 'cuenta_cajon',
        nivel: 'avisar',
        clase: '629',
      }).success,
    ).toBe(false);
    expect(
      reglaControlPlanCreateSchema.safeParse({
        tipo: 'presupuesto',
        nivel: 'bloquear',
        umbralPct: '0',
      }).success,
    ).toBe(true);
  });

  it('control preventivo exige centro u obra', () => {
    expect(
      controlPreventivoPlanSchema.safeParse({
        fecha: '2026-03-01',
        importeCentimos: '100',
      }).success,
    ).toBe(false);
  });
});
