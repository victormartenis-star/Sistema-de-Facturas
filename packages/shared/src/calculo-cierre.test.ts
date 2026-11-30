import { describe, expect, it } from 'vitest';
import {
  evaluarCierre,
  limitesPeriodo,
  politicaCierreTecnico,
  resumenDescuadreAsientos,
  reverificarCierre,
  type TareaCierreEntrada,
} from './calculo';
import {
  CONTROLES_VOLATILES_CIERRE,
  TAREAS_CIERRE,
  cierreTecnicoSchema,
  firmaTareaCierreSchema,
} from './cierre';

describe('reverificarCierre (cierre atómico)', () => {
  const base = (): TareaCierreEntrada[] => [
    {
      codigo: 'interfaz_contable',
      tipo: 'automatica',
      obligatoria: true,
      admiteExcepcion: false,
      automatico: { estado: 'ok' },
      firma: null,
    },
    {
      codigo: 'amortizacion',
      tipo: 'automatica',
      obligatoria: true,
      admiteExcepcion: true,
      automatico: { estado: 'pendiente' },
      firma: { estado: 'completada' },
    },
    {
      codigo: 'remesas',
      tipo: 'automatica',
      obligatoria: false,
      admiteExcepcion: true,
      automatico: { estado: 'ok' },
      firma: null,
    },
  ];

  it('sin cambios concurrentes: listo, sin nuevos bloqueos', () => {
    const r = reverificarCierre({
      periodoCerrado: false,
      tareas: base(),
      recalculados: { interfaz_contable: { estado: 'ok' } },
    });
    expect(r).toMatchObject({
      estado: 'listo',
      nuevosBloqueos: [],
      cambiados: [],
    });
  });

  it('una factura entra entre la consulta y el cierre: nuevo bloqueo detectado', () => {
    const tareas = base();
    const copia = structuredClone(tareas);
    const r = reverificarCierre({
      periodoCerrado: false,
      tareas,
      recalculados: {
        interfaz_contable: { estado: 'pendiente' },
        remesas: { estado: 'aviso' },
      },
    });
    expect(r.estado).toBe('bloqueado');
    expect(r.nuevosBloqueos).toEqual(['interfaz_contable']);
    expect(r.avisos).toEqual(['remesas']);
    expect(r.cambiados).toEqual(['interfaz_contable', 'remesas']);
    expect(tareas).toEqual(copia);
  });

  it('una excepción firmada sigue valiendo si el control recalculado sigue fallando', () => {
    const r = reverificarCierre({
      periodoCerrado: false,
      tareas: base(),
      recalculados: { amortizacion: { estado: 'error' } },
    });
    expect(r.bloqueos).toEqual([]);
    expect(r.cambiados).toEqual(['amortizacion']);
  });

  it('los controles volátiles son automáticos del catálogo', () => {
    for (const c of CONTROLES_VOLATILES_CIERRE) {
      expect(TAREAS_CIERRE.find((t) => t.codigo === c)?.tipo).toBe(
        'automatica',
      );
    }
  });
});

describe('politicaCierreTecnico', () => {
  it('compatible: permitido y auditado como técnico', () => {
    expect(
      politicaCierreTecnico({ modo: 'compatible', rol: 'gerente' }),
    ).toEqual({
      permitido: true,
      via: 'tecnico',
      errorCode: null,
    });
  });

  it('estricto: sin forzar, sin admin o sin motivo, rechazado con su código', () => {
    expect(
      politicaCierreTecnico({ modo: 'estricto', rol: 'admin' }).errorCode,
    ).toBe('CLOSE_TECHNICAL_FORBIDDEN');
    expect(
      politicaCierreTecnico({
        modo: 'estricto',
        rol: 'gerente',
        forzar: true,
        motivo: 'Motivo suficiente',
      }).errorCode,
    ).toBe('CLOSE_BYPASS_FORBIDDEN');
    expect(
      politicaCierreTecnico({
        modo: 'estricto',
        rol: 'admin',
        forzar: true,
        motivo: '  corto   ',
      }).errorCode,
    ).toBe('CLOSE_BYPASS_REASON_REQUIRED');
  });

  it('estricto: admin con forzar y motivo, excepción auditada', () => {
    expect(
      politicaCierreTecnico({
        modo: 'estricto',
        rol: 'admin',
        forzar: true,
        motivo: 'Incidencia en producción: cierre urgente',
      }),
    ).toEqual({ permitido: true, via: 'excepcion', errorCode: null });
  });

  it('cuerpo del cierre técnico opcional (compatibilidad)', () => {
    expect(cierreTecnicoSchema.parse(undefined)).toEqual({});
    expect(cierreTecnicoSchema.safeParse({ forzar: 'si' }).success).toBe(false);
  });
});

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
