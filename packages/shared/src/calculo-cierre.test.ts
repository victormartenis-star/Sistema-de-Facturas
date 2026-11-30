import { describe, expect, it } from 'vitest';
import {
  evaluarCierre,
  limitesPeriodo,
  resumenDescuadreAsientos,
  type TareaCierreEntrada,
} from './calculo';
import { TAREAS_CIERRE, firmaTareaCierreSchema } from './cierre';

const tarea = (t: Partial<TareaCierreEntrada>): TareaCierreEntrada => ({
  codigo: 'x',
  tipo: 'automatica',
  obligatoria: true,
  admiteExcepcion: true,
  automatico: { estado: 'ok' },
  firma: null,
  ...t,
});

describe('evaluarCierre', () => {
  it('todo correcto y firmado: listo al 100 %', () => {
    const r = evaluarCierre({
      periodoCerrado: false,
      tareas: [
        tarea({ codigo: 'a' }),
        tarea({
          codigo: 'b',
          tipo: 'manual',
          automatico: null,
          firma: { estado: 'completada' },
        }),
      ],
    });
    expect(r).toMatchObject({
      estado: 'listo',
      progresoPct: 100,
      bloqueos: [],
      avisos: [],
    });
  });

  it('obligatoria sin cumplir bloquea; opcional solo avisa', () => {
    const r = evaluarCierre({
      periodoCerrado: false,
      tareas: [
        tarea({ codigo: 'a', automatico: { estado: 'pendiente' } }),
        tarea({
          codigo: 'b',
          obligatoria: false,
          automatico: { estado: 'aviso' },
        }),
        tarea({ codigo: 'c' }),
      ],
    });
    expect(r.estado).toBe('bloqueado');
    expect(r.bloqueos).toEqual(['a']);
    expect(r.avisos).toEqual(['b']);
    expect(r.progresoPct).toBe(33);
  });

  it('excepción firmada solo si la tarea la admite (nunca en integridad)', () => {
    const r = evaluarCierre({
      periodoCerrado: false,
      tareas: [
        tarea({
          codigo: 'conciliacion',
          automatico: { estado: 'error' },
          firma: { estado: 'completada' },
        }),
        tarea({
          codigo: 'asientos',
          admiteExcepcion: false,
          automatico: { estado: 'error' },
          firma: { estado: 'completada' },
        }),
      ],
    });
    expect(r.tareas[0]).toMatchObject({
      satisfecha: true,
      motivo: 'Excepción justificada y firmada',
    });
    expect(r.tareas[1].satisfecha).toBe(false);
    expect(r.tareas[1].motivo).toContain('no admite excepción');
    expect(r.bloqueos).toEqual(['asientos']);
  });

  it('control sin verificar y manual sin firma; periodo cerrado manda', () => {
    const entrada = {
      periodoCerrado: true,
      tareas: [
        tarea({ codigo: 'audit', automatico: null, admiteExcepcion: false }),
        tarea({ codigo: 'vb', tipo: 'manual', automatico: null }),
      ],
    };
    const copia = structuredClone(entrada);
    const r = evaluarCierre(entrada);
    expect(r.estado).toBe('cerrado');
    expect(r.tareas.map((t) => t.motivo)).toEqual([
      'Sin verificar',
      'Pendiente de firma',
    ]);
    expect(r.progresoPct).toBe(0);
    // Pura: no muta la entrada.
    expect(entrada).toEqual(copia);
  });

  it('sin tareas, 100 %; redondeo half-up del progreso', () => {
    expect(
      evaluarCierre({ periodoCerrado: false, tareas: [] }).progresoPct,
    ).toBe(100);
    const r = evaluarCierre({
      periodoCerrado: false,
      tareas: [
        tarea({}),
        tarea({ automatico: { estado: 'pendiente' }, obligatoria: false }),
        tarea({}),
      ],
    });
    expect(r.progresoPct).toBe(67);
  });
});

describe('integridad y periodos', () => {
  it('resumen de descuadre de asientos en céntimos exactos, con signo', () => {
    expect(
      resumenDescuadreAsientos([
        { debe: '100.00', haber: '100.00' },
        { debe: '0.10', haber: '0.30' },
        { debe: 1000.01, haber: 1000 },
      ]),
    ).toEqual({ asientos: 2, importe: 0.21 });
  });

  it('límites del mes, bisiestos y mes anterior', () => {
    expect(limitesPeriodo(2028, 2)).toEqual({
      desde: '2028-02-01',
      hasta: '2028-02-29',
      anterior: { ejercicio: 2028, mes: 1 },
    });
    expect(limitesPeriodo(2026, 1).anterior).toEqual({
      ejercicio: 2025,
      mes: 12,
    });
    expect(limitesPeriodo(2026, 12).hasta).toBe('2026-12-31');
    expect(() => limitesPeriodo(2026, 13)).toThrow(RangeError);
  });

  it('catálogo: códigos únicos y las de integridad no admiten excepción', () => {
    const codigos = TAREAS_CIERRE.map((t) => t.codigo);
    expect(new Set(codigos).size).toBe(codigos.length);
    for (const c of [
      'asientos_cuadrados',
      'cadena_auditoria',
      'interfaz_contable',
    ]) {
      expect(TAREAS_CIERRE.find((t) => t.codigo === c)!.admiteExcepcion).toBe(
        false,
      );
    }
  });

  it('firma: exige evidencia salvo para retirarla', () => {
    expect(
      firmaTareaCierreSchema.safeParse({ estado: 'completada' }).success,
    ).toBe(false);
    expect(
      firmaTareaCierreSchema.safeParse({
        estado: 'completada',
        evidencia: 'Conciliado',
      }).success,
    ).toBe(true);
    expect(
      firmaTareaCierreSchema.safeParse({ estado: 'pendiente' }).success,
    ).toBe(true);
  });
});
