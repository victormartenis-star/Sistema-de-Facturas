import { describe, expect, it } from 'vitest';
import {
  ErrorCierreMensual,
  asientoPeriodificacion,
  calcularPeriodificacion,
  centimosDeTexto,
  controlAviso,
  controlPeriodificacion,
  cuadreAsiento,
  desviacionesObra,
  fechasCierreMes,
  validarAprobacionPeriodificacion,
  validarReapertura,
} from './cierre-mensual';

const alb = (
  albaranId: string,
  obraId: string,
  proveedorId: string,
  fecha: string,
  importe: bigint,
) => ({ albaranId, obraId, proveedorId, fecha, importe });

const codigo = (fn: () => unknown) => {
  try {
    fn();
  } catch (e) {
    return (e as ErrorCierreMensual).code;
  }
  return null;
};

describe('cierre mensual asistido y periodificaciones', () => {
  it('fecha el asiento a fin de mes y la reversión el día 1 siguiente', () => {
    expect(fechasCierreMes(2026, 2)).toEqual({
      desde: '2026-02-01',
      hasta: '2026-02-28',
      reversion: '2026-03-01',
    });
    expect(fechasCierreMes(2028, 2).hasta).toBe('2028-02-29');
    expect(fechasCierreMes(2026, 12).reversion).toBe('2027-01-01');
    expect(codigo(() => fechasCierreMes(2026, 13))).toBe(
      'CLOSE_PERIOD_INVALID',
    );
    expect(codigo(() => fechasCierreMes(1999, 1))).toBe('CLOSE_PERIOD_INVALID');
  });

  it('periodifica al céntimo, sin duplicados, fuera de corte ni importes nulos y en orden estable', () => {
    const r = calcularPeriodificacion({
      hasta: '2026-11-30',
      albaranes: [
        alb('a3', 'o2', 'p1', '2026-11-10', 33_333n),
        alb('a1', 'o1', 'p1', '2026-11-20', 9_007_199_254_740_993n),
        alb('a2', 'o1', 'p2', '2026-11-05', 1n),
        alb('a1', 'o1', 'p1', '2026-11-20', 9_007_199_254_740_993n),
        alb('a4', 'o1', 'p1', '2026-12-01', 500n),
        alb('a5', 'o1', 'p1', '2026-11-01', 0n),
      ],
    });
    expect(r.lineas.map((l) => [l.posicion, l.albaranId])).toEqual([
      [1, 'a2'],
      [2, 'a1'],
      [3, 'a3'],
    ]);
    expect(r.total).toBe(9_007_199_254_740_993n + 1n + 33_333n);
    expect(r.porObra).toEqual([
      { obraId: 'o1', devengado: 9_007_199_254_740_994n },
      { obraId: 'o2', devengado: 33_333n },
    ]);
  });

  it('genera un asiento 6000/4009 por obra y proveedor que cuadra al céntimo', () => {
    const { lineas } = calcularPeriodificacion({
      hasta: '2026-11-30',
      albaranes: [
        alb('a1', 'o1', 'p1', '2026-11-02', 12_345n),
        alb('a2', 'o1', 'p1', '2026-11-03', 5n),
        alb('a3', 'o1', 'p2', '2026-11-03', 100n),
      ],
    });
    const asiento = asientoPeriodificacion(lineas, 'Periodificación 11/2026');
    expect(asiento).toEqual([
      expect.objectContaining({
        cuenta: '6000',
        debe: '123.50',
        haber: '0.00',
        projectId: 'o1',
        contactId: 'p1',
      }),
      expect.objectContaining({
        cuenta: '4009',
        debe: '0.00',
        haber: '123.50',
        projectId: 'o1',
        contactId: 'p1',
      }),
      expect.objectContaining({
        cuenta: '6000',
        debe: '1.00',
        contactId: 'p2',
      }),
      expect.objectContaining({
        cuenta: '4009',
        haber: '1.00',
        contactId: 'p2',
      }),
    ]);
    expect(cuadreAsiento(asiento)).toEqual({
      debe: 12_450n,
      haber: 12_450n,
      cuadra: true,
    });
    expect(cuadreAsiento([{ debe: '1.00', haber: '0.99' }]).cuadra).toBe(false);
    expect(cuadreAsiento([]).cuadra).toBe(false);
    expect(centimosDeTexto('-12.5')).toBe(-1_250n);
    expect(centimosDeTexto('7')).toBe(700n);
  });

  it('mide la desviación frente al presupuesto vigente en céntimos y puntos básicos', () => {
    const [o1, o2] = desviacionesObra({
      obras: ['o2', 'o1', 'o1'],
      presupuesto: new Map([['o1', 100_000n]]),
      incurrido: new Map([
        ['o1', 90_000n],
        ['o2', 50n],
      ]),
      devengado: new Map([['o1', 12_345n]]),
    });
    expect(o1).toEqual({
      obraId: 'o1',
      presupuesto: 100_000n,
      incurrido: 90_000n,
      devengado: 12_345n,
      total: 102_345n,
      desviacion: 2_345n,
      desviacionBp: 235n,
    });
    expect(o2).toMatchObject({
      presupuesto: null,
      desviacion: null,
      desviacionBp: null,
      total: 50n,
    });
  });

  it('bloquea el cierre con albaranes sin periodificar y avisa del resto', () => {
    const pendientes = [
      { albaranId: 'a2', importe: 300n },
      { albaranId: 'a1', importe: 200n },
    ];
    expect(
      controlPeriodificacion({ pendientes: [], aprobada: null }),
    ).toMatchObject({ estado: 'ok' });
    expect(
      controlPeriodificacion({ pendientes, aprobada: null }),
    ).toMatchObject({
      estado: 'pendiente',
      incidencias: 2,
      importe: 500n,
      sinCubrir: ['a1', 'a2'],
    });
    expect(
      controlPeriodificacion({ pendientes, aprobada: { albaranes: ['a1'] } }),
    ).toMatchObject({ estado: 'pendiente', incidencias: 1, sinCubrir: ['a2'] });
    expect(
      controlPeriodificacion({
        pendientes,
        aprobada: { albaranes: ['a1', 'a2'] },
      }),
    ).toMatchObject({ estado: 'ok', incidencias: 0 });
    const textos = { ok: 'Todo bien', aviso: (n: number) => `${n} pendientes` };
    expect(controlAviso(0, null, textos)).toMatchObject({ estado: 'ok' });
    expect(controlAviso(3, 10n, textos)).toEqual({
      estado: 'aviso',
      detalle: '3 pendientes',
      incidencias: 3,
      importe: 10n,
    });
  });

  it('segrega preparar y aprobar, y cerrar y reabrir', () => {
    const base = {
      estado: 'borrador' as const,
      preparadaPor: 'u1',
      usuario: 'u2',
      lineas: 1,
      cuadra: true,
    };
    expect(codigo(() => validarAprobacionPeriodificacion(base))).toBeNull();
    expect(
      codigo(() =>
        validarAprobacionPeriodificacion({ ...base, usuario: 'u1' }),
      ),
    ).toBe('SOD_CONFLICT');
    expect(
      codigo(() =>
        validarAprobacionPeriodificacion({ ...base, estado: 'aprobada' }),
      ),
    ).toBe('ACCRUAL_NOT_DRAFT');
    expect(
      codigo(() => validarAprobacionPeriodificacion({ ...base, lineas: 0 })),
    ).toBe('ACCRUAL_EMPTY');
    expect(
      codigo(() =>
        validarAprobacionPeriodificacion({ ...base, cuadra: false }),
      ),
    ).toBe('ACCRUAL_UNBALANCED');
    const r = {
      estado: 'cerrado' as const,
      cerradoPor: 'u1',
      usuario: 'u2',
      motivo: 'Factura recibida tarde',
    };
    expect(codigo(() => validarReapertura(r))).toBeNull();
    expect(codigo(() => validarReapertura({ ...r, estado: 'abierto' }))).toBe(
      'CLOSE_PERIOD_NOT_CLOSED',
    );
    expect(codigo(() => validarReapertura({ ...r, motivo: ' corto ' }))).toBe(
      'CLOSE_REOPEN_REASON',
    );
    expect(codigo(() => validarReapertura({ ...r, usuario: 'u1' }))).toBe(
      'SOD_CONFLICT',
    );
    expect(
      codigo(() =>
        validarReapertura({ ...r, cerradoPor: null, usuario: 'u1' }),
      ),
    ).toBeNull();
  });
});
