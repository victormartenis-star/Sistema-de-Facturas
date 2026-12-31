import { describe, expect, it } from 'vitest';
import { CONTROLES_VOLATILES_CIERRE, TAREAS_CIERRE } from './cierre';
import {
  controlComplementariaCierre,
  controlCopaCierre,
} from './cierre-analitico';

describe('Fase 39 · controlComplementariaCierre', () => {
  const sinServicios = { numero: 0, importe: 0n };

  it('aprobada → ok aunque haya servicios', () => {
    expect(
      controlComplementariaCierre({
        servicios: { numero: 2, importe: 150_000n },
        borrador: null,
        aprobada: { total: 250_005n },
      }),
    ).toEqual({
      estado: 'ok',
      detalle: 'Periodificación complementaria aprobada (2500.05 €)',
      incidencias: 0,
      importe: null,
    });
  });

  it('borrador sin aprobar → pendiente con su importe', () => {
    const c = controlComplementariaCierre({
      servicios: sinServicios,
      borrador: { total: 1n },
      aprobada: null,
    });
    expect(c.estado).toBe('pendiente');
    expect(c.importe).toBe(1n);
    expect(c.incidencias).toBe(1);
  });

  it('servicios devengados sin complementaria → pendiente', () => {
    expect(
      controlComplementariaCierre({
        servicios: { numero: 3, importe: 999_999n },
        borrador: null,
        aprobada: null,
      }),
    ).toMatchObject({ estado: 'pendiente', incidencias: 3, importe: 999_999n });
  });

  it('nada que periodificar → ok', () => {
    expect(
      controlComplementariaCierre({
        servicios: sinServicios,
        borrador: null,
        aprobada: null,
      }).estado,
    ).toBe('ok');
  });

  it('rechaza importes negativos', () => {
    expect(() =>
      controlComplementariaCierre({
        servicios: { numero: 1, importe: -1n },
        borrador: null,
        aprobada: null,
      }),
    ).toThrow(RangeError);
  });
});

describe('Fase 39 · controlCopaCierre', () => {
  const t0 = new Date('2026-12-01T10:00:00Z');
  const t1 = new Date('2026-12-01T10:00:01Z');

  it('sin obras con presupuesto → ok', () => {
    expect(
      controlCopaCierre({
        obrasConPresupuesto: 0,
        cierre: null,
        complementariaAprobadaEn: null,
      }).estado,
    ).toBe('ok');
  });

  it('obras sin CO-PA cerrado → pendiente', () => {
    expect(
      controlCopaCierre({
        obrasConPresupuesto: 4,
        cierre: null,
        complementariaAprobadaEn: t0,
      }),
    ).toMatchObject({ estado: 'pendiente', incidencias: 4 });
  });

  it('CO-PA cerrado tras la complementaria → ok', () => {
    expect(
      controlCopaCierre({
        obrasConPresupuesto: 2,
        cierre: { obras: 2, creadoEn: t1 },
        complementariaAprobadaEn: t0,
      }),
    ).toMatchObject({
      estado: 'ok',
      detalle: 'CO-PA del mes cerrado (2 obra(s))',
    });
  });

  it('CO-PA congelado antes de aprobar la complementaria → pendiente (excepción)', () => {
    expect(
      controlCopaCierre({
        obrasConPresupuesto: 2,
        cierre: { obras: 2, creadoEn: t0 },
        complementariaAprobadaEn: t1,
      }),
    ).toMatchObject({ estado: 'pendiente', incidencias: 1 });
  });
});

describe('Fase 39 · checklist del cierre', () => {
  it('24 tareas; las de las Fases 39 y 56 son automáticas, obligatorias, con excepción y volátiles', () => {
    expect(TAREAS_CIERRE).toHaveLength(24);
    for (const codigo of [
      'periodificacion_complementaria',
      'cierre_copa',
      'devengo_seguros',
      'devengo_pagas_extra',
      'impuesto_devengado',
      'no_recurrentes',
    ]) {
      expect(TAREAS_CIERRE.find((t) => t.codigo === codigo)).toMatchObject({
        tipo: 'automatica',
        obligatoria: true,
        admiteExcepcion: true,
      });
      expect(CONTROLES_VOLATILES_CIERRE).toContain(codigo);
    }
  });
});
