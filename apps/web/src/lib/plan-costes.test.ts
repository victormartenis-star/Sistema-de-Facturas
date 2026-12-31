import { describe, expect, it, vi } from 'vitest';
import {
  EVENTO_AVISO_PLAN,
  avisosDeCabecera,
  bloqueoDeError,
  eurosACentimosPlan,
  pesosEstacionales,
  publicarAvisosPlan,
  rejillaCentroMes,
  semaforosPorCentro,
  tituloAviso,
} from './plan-costes';

const A = '11111111-1111-4111-8111-111111111111';
const B = '22222222-2222-4222-8222-222222222222';
const meses = (v: string) => Array.from({ length: 12 }, () => v);

describe('plan de costes (web)', () => {
  it('rejilla centro × mes: suma clases en BigInt sin perder céntimos', () => {
    const r = rejillaCentroMes([
      {
        centroId: A,
        clase: '62',
        metodo: 'lineal',
        anualCentimos: '9007199254740992',
        mesesCentimos: [
          '750599937895083',
          ...meses('750599937895083').slice(1),
        ],
      },
      {
        centroId: A,
        clase: '64',
        metodo: 'manual',
        anualCentimos: '12',
        mesesCentimos: meses('1'),
      },
      {
        centroId: B,
        clase: '6',
        metodo: 'manual',
        anualCentimos: '0',
        mesesCentimos: meses('0'),
      },
    ]);
    expect(r.filas.map((f) => f.centroId)).toEqual([A, B]);
    expect(r.filas[0].meses[0]).toBe(750599937895084n);
    expect(r.filas[0].anual).toBe(9007199254741004n);
    expect(r.totalMeses[11]).toBe(750599937895084n);
    expect(r.total).toBe(9007199254741004n);
  });

  it('semáforo por centro desde el seguimiento', () => {
    expect(semaforosPorCentro(undefined).size).toBe(0);
    const m = semaforosPorCentro({
      centros: [{ centroId: A, semaforo: 'ambar' }],
    } as never);
    expect(m.get(A)).toBe('ambar');
  });

  it('importes en euros → céntimos (texto) y pesos estacionales', () => {
    expect(eurosACentimosPlan('1.234,5')).toBe('123450');
    expect(eurosACentimosPlan('0,01')).toBe('1');
    expect(eurosACentimosPlan('0')).toBe('0');
    expect(eurosACentimosPlan('-5')).toBeNull();
    expect(eurosACentimosPlan('1,234')).toBeNull();
    expect(eurosACentimosPlan('')).toBeNull();
    expect(pesosEstacionales('1,1,2,2,1,1,0,0,1,1,1,1')).toHaveLength(12);
    expect(pesosEstacionales('1 2 3')).toBeNull();
    expect(pesosEstacionales(meses('0').join(','))).toBeNull();
  });

  it('avisos de X-Budget-Warning: solo los del plan, con centro, cuenta y exceso', () => {
    const avisos = avisosDeCabecera(
      `BUDGET_EXCEEDED; obra=x; exceso=2000, COST_PLAN_EXCEEDED; centro=${A}; exceso=500, COST_PLAN_CATCH_ALL_ACCOUNT; cuenta=6000; exceso=10000`,
    );
    expect(avisos).toEqual([
      {
        tipo: 'aviso',
        codigo: 'COST_PLAN_EXCEEDED',
        centroId: A,
        excesoCentimos: '500',
      },
      {
        tipo: 'aviso',
        codigo: 'COST_PLAN_CATCH_ALL_ACCOUNT',
        cuenta: '6000',
        excesoCentimos: '10000',
      },
    ]);
    expect(avisosDeCabecera(null)).toEqual([]);
    expect(tituloAviso(avisos[1])).toContain('cuenta cajón');
  });

  it('bloqueos desde el código de error y publicación como evento', () => {
    expect(bloqueoDeError('VERSION_CONFLICT', 'x')).toBeNull();
    const b = bloqueoDeError('COST_PLAN_EXCEEDED', 'Excede el plan');
    expect(b).toEqual({
      tipo: 'bloqueo',
      codigo: 'COST_PLAN_EXCEEDED',
      mensaje: 'Excede el plan',
    });
    expect(tituloAviso(b!)).toContain('bloqueada');
    const oyente = vi.fn();
    const destino = new EventTarget();
    vi.stubGlobal('window', destino);
    destino.addEventListener(EVENTO_AVISO_PLAN, oyente);
    publicarAvisosPlan([]);
    publicarAvisosPlan([b!]);
    expect(oyente).toHaveBeenCalledTimes(1);
    expect((oyente.mock.calls[0][0] as CustomEvent).detail).toEqual([b]);
    vi.unstubAllGlobals();
  });
});
