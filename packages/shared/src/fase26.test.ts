import { describe, expect, it } from 'vitest';
import {
  avanceMaximoPlausible,
  costeExplotacion,
  costeRepuestosOrden,
  estadoPreventivo,
  planIngestaTelemetria,
  planCreateSchema,
  tarifaInternaSugerida,
  validarLectura,
  validarPlan,
} from './eam';
import {
  costeOperativoCreateSchema,
  costesOperativosPeriodo,
  decidirGeneracionPreventiva,
  devolucionRepuestosSchema,
  evaluarPreventivoSchema,
  fechaLocalIot,
  lecturasContadorDesdeIot,
  precioLitro,
  reservaALiberar,
  reservaRepuestosSchema,
  resumirContadoresIot,
  valorDevolucionRepuesto,
} from './fase26';
import { telemetriaIngestSchema } from './fleet-iot';

const codigo = (fn: () => unknown) => {
  try {
    fn();
  } catch (e) {
    return (e as { code?: string }).code;
  }
  return undefined;
};

describe('Fase 26 · telemetría y plausibilidad de contadores', () => {
  it('máximo plausible: 24 h, 2.880 km y 1.440 ciclos por día (+1)', () => {
    expect(avanceMaximoPlausible('horas', '2026-11-01', '2026-11-01')).toBe(
      2400n,
    );
    expect(avanceMaximoPlausible('horas', '2026-11-01', '2026-11-03')).toBe(
      7200n,
    );
    expect(avanceMaximoPlausible('km', '2026-11-01', '2026-11-01')).toBe(
      288000n,
    );
    expect(avanceMaximoPlausible('ciclos', '2026-11-01', '2026-11-02')).toBe(
      288000n,
    );
  });

  it('lectura manual de ciclos: avance, retroceso e implausible', () => {
    const base = {
      tipo: 'ciclos' as const,
      anterior: '1000',
      fechaAnterior: '2026-11-20',
      hoy: '2026-11-26',
    };
    expect(validarLectura({ ...base, valor: 2000, fecha: '2026-11-20' })).toBe(
      100000n,
    );
    expect(
      codigo(() =>
        validarLectura({ ...base, valor: 999, fecha: '2026-11-21' }),
      ),
    ).toBe('EAM_COUNTER_BACKWARDS');
    // 1.440 × 2 = 2.880 ciclos como mucho en 2 días.
    expect(
      codigo(() =>
        validarLectura({ ...base, valor: 3881, fecha: '2026-11-21' }),
      ),
    ).toBe('EAM_COUNTER_IMPLAUSIBLE');
    expect(validarLectura({ ...base, valor: 3880, fecha: '2026-11-21' })).toBe(
      288000n,
    );
  });

  it('ingesta: encadena horas, km y ciclos; marca duplicadas e implausibles', () => {
    const lineas = planIngestaTelemetria({
      hoy: '2026-11-26',
      estado: {
        horas: { valor: '100', fecha: '2026-11-20' },
        // km y ciclos sin lecturas previas (estado parcial).
      },
      lecturas: [
        { tipo: 'horas', fecha: '2026-11-21', valor: 110, referencia: 'a' },
        { tipo: 'horas', fecha: '2026-11-21', valor: 110, referencia: 'a' },
        { tipo: 'horas', fecha: '2026-11-22', valor: 500 },
        { tipo: 'ciclos', fecha: '2026-11-21', valor: 50 },
        { tipo: 'ciclos', fecha: '2026-11-21', valor: 5000 },
        { tipo: 'km', fecha: '2026-11-27', valor: 10 },
      ],
      referenciasPrevias: new Set(['horas:x']),
    });
    expect(lineas.map((l) => l.resultado)).toEqual([
      'aceptada',
      'duplicada',
      'rechazada',
      'aceptada',
      'rechazada',
      'rechazada',
    ]);
    expect(lineas[2].codigo).toBe('EAM_COUNTER_IMPLAUSIBLE');
    expect(lineas[4].motivo).toContain('ciclos');
    expect(lineas[5].codigo).toBe('EAM_COUNTER_DATE_INVALID');
    expect(resumirContadoresIot(lineas)).toMatchObject({
      aceptadas: 2,
      rechazadas: 3,
      duplicadas: 1,
    });
  });

  it('IoT: una lectura por contador informado, en el día local de la captura', () => {
    // 23:30 UTC del 30 de noviembre es ya 1 de diciembre en Madrid.
    expect(fechaLocalIot('2026-11-30T23:30:00Z')).toBe('2026-12-01');
    expect(fechaLocalIot('2026-07-15T21:59:00Z')).toBe('2026-07-15');
    expect(codigo(() => fechaLocalIot('no-es-fecha'))).toBe(
      'EAM_COUNTER_DATE_INVALID',
    );
    expect(
      lecturasContadorDesdeIot({
        capturadoEn: '2026-11-20T10:00:00Z',
        horasUso: 1200.5,
        kmRecorridos: null,
        ciclos: 30,
        referencia: ' msg-1 ',
      }),
    ).toEqual([
      {
        tipo: 'horas',
        fecha: '2026-11-20',
        valor: 1200.5,
        referencia: 'msg-1',
      },
      { tipo: 'ciclos', fecha: '2026-11-20', valor: 30, referencia: 'msg-1' },
    ]);
    expect(
      lecturasContadorDesdeIot({ capturadoEn: '2026-11-20T10:00:00Z' }),
    ).toEqual([]);
  });

  it('esquema IoT admite ciclos y referencia; nada negativo', () => {
    const id = '00000000-0000-4000-8000-000000000001';
    expect(
      telemetriaIngestSchema.safeParse({
        equipoId: id,
        ciclos: 3,
        referencia: 'r',
      }).success,
    ).toBe(true);
    expect(
      telemetriaIngestSchema.safeParse({ equipoId: id, ciclos: -1 }).success,
    ).toBe(false);
    expect(
      telemetriaIngestSchema.safeParse({ equipoId: id, referencia: '' })
        .success,
    ).toBe(false);
  });
});

describe('Fase 26 · preventivo automático', () => {
  it('plan por ciclos: vence, avisa y criterio', () => {
    const plan = { intervaloCiclos: 1000, avisoCiclos: 100 };
    const vencido = estadoPreventivo({
      plan,
      ultima: { fecha: null, horas: null, km: null, ciclos: 0 },
      actual: { horas: 0, km: 0, ciclos: 1000 },
      hoy: '2026-11-26',
    });
    expect(vencido).toMatchObject({
      estado: 'vencido',
      criterio: 'ciclos',
      ciclosProximos: 1000,
      ciclosRestantes: 0,
    });
    const proximo = estadoPreventivo({
      plan,
      ultima: { fecha: null, horas: null, km: null, ciclos: 0 },
      actual: { horas: 0, km: 0, ciclos: 950 },
      hoy: '2026-11-26',
    });
    expect(proximo.estado).toBe('proximo');
    const alDia = estadoPreventivo({
      plan,
      ultima: { fecha: null, horas: null, km: null },
      actual: { horas: 0, km: 0 },
      hoy: '2026-11-26',
    });
    expect(alDia).toMatchObject({ estado: 'al_dia', criterio: 'ciclos' });
    expect(codigo(() => validarPlan({ intervaloCiclos: 0 }))).toBe(
      'EAM_PLAN_INTERVAL_REQUIRED',
    );
    expect(() => validarPlan({ intervaloCiclos: 10 })).not.toThrow();
  });

  it('decisión: genera solo planes automáticos activos que vencen sin orden viva', () => {
    const plan = {
      nombre: 'Engrase 250 h',
      tipo: 'preventiva' as const,
      activo: true,
      generacionAutomatica: true,
    };
    const base = {
      plan,
      estado: { estado: 'vencido' as const, criterio: 'horas' as const },
      ordenAbiertaId: null,
      equipoBaja: false,
      soloAutomaticos: true,
    };
    expect(decidirGeneracionPreventiva(base)).toMatchObject({
      generar: true,
      motivo: 'GENERAR',
      prioridad: 'alta',
      tipoOrden: 'preventiva',
      descripcion: 'Engrase 250 h (vencido por horas)',
    });
    expect(
      decidirGeneracionPreventiva({
        ...base,
        estado: { estado: 'proximo', criterio: 'fecha' },
      }),
    ).toMatchObject({ generar: true, prioridad: 'media' });
    expect(
      decidirGeneracionPreventiva({ ...base, ordenAbiertaId: 'x' }).motivo,
    ).toBe('ORDEN_VIVA');
    expect(
      decidirGeneracionPreventiva({
        ...base,
        estado: { estado: 'al_dia', criterio: 'horas' },
      }).motivo,
    ).toBe('AL_DIA');
    expect(
      decidirGeneracionPreventiva({
        ...base,
        plan: { ...plan, generacionAutomatica: false },
      }).motivo,
    ).toBe('NO_AUTOMATICO');
    // La evaluación de todos los activos sí lo incluye.
    expect(
      decidirGeneracionPreventiva({
        ...base,
        plan: { ...plan, generacionAutomatica: false },
        soloAutomaticos: false,
      }).generar,
    ).toBe(true);
    expect(
      decidirGeneracionPreventiva({ ...base, plan: { ...plan, activo: false } })
        .motivo,
    ).toBe('PLAN_INACTIVO');
    expect(
      decidirGeneracionPreventiva({ ...base, equipoBaja: true }).motivo,
    ).toBe('EQUIPO_BAJA');
    expect(
      decidirGeneracionPreventiva({
        ...base,
        plan: { ...plan, tipo: 'itv' },
      }).tipoOrden,
    ).toBe('itv');
  });

  it('esquemas: plan automático por defecto apagado; evaluación por defecto solo automáticos', () => {
    const p = planCreateSchema.parse({
      nombre: 'Golpes',
      intervaloCiclos: 5000,
    });
    expect(p).toMatchObject({ generacionAutomatica: false, avisoCiclos: 50 });
    expect(evaluarPreventivoSchema.parse({})).toEqual({
      soloAutomaticos: true,
      simular: false,
    });
    expect(
      evaluarPreventivoSchema.safeParse({ fecha: '26/11/2026' }).success,
    ).toBe(false);
  });
});

describe('Fase 26 · repuestos y TCO', () => {
  it('reserva: lo consumido suelta primero la reserva, hasta lo pendiente', () => {
    expect(reservaALiberar({ pendiente: '5.000', cantidad: '3.000' })).toBe(
      3000n,
    );
    expect(reservaALiberar({ pendiente: '2.5', cantidad: 4 })).toBe(2500n);
    expect(reservaALiberar({ pendiente: 0, cantidad: 4 })).toBe(0n);
    expect(codigo(() => reservaALiberar({ pendiente: -1, cantidad: 1 }))).toBe(
      'EAM_PARTS_QUANTITY_INVALID',
    );
  });

  it('devolución al coste consumido: proporcional, exacta al devolver todo y sin exceder', () => {
    // 3 uds consumidas por 100,00 €: devolver 1 → 33,33; devolver 3 → 100,00.
    expect(
      valorDevolucionRepuesto({
        netoCantidad: '3.000',
        netoValor: '100.00',
        cantidad: 1,
      }),
    ).toBe(3333n);
    expect(
      valorDevolucionRepuesto({
        netoCantidad: '3.000',
        netoValor: '100.00',
        cantidad: 3,
      }),
    ).toBe(10000n);
    expect(
      codigo(() =>
        valorDevolucionRepuesto({
          netoCantidad: '3',
          netoValor: '100',
          cantidad: 3.001,
        }),
      ),
    ).toBe('EAM_PARTS_RETURN_EXCEEDS');
    expect(
      codigo(() =>
        valorDevolucionRepuesto({ netoCantidad: 3, netoValor: 1, cantidad: 0 }),
      ),
    ).toBe('EAM_PARTS_QUANTITY_INVALID');
  });

  it('coste de repuestos de la orden: consumos menos devoluciones, nunca negativo', () => {
    expect(
      costeRepuestosOrden({
        almacen: [
          { valor: 100, tipo: 'consumo' },
          { valor: -33.33, tipo: 'devolucion' },
        ],
        otros: 10,
      }),
    ).toEqual({ almacen: 6667n, otros: 1000n, total: 7667n });
    expect(
      codigo(() =>
        costeRepuestosOrden({
          almacen: [
            { valor: 10, tipo: 'consumo' },
            { valor: 20, tipo: 'devolucion' },
          ],
        }),
      ),
    ).toBe('EAM_WO_COST_INVALID');
  });

  it('esquemas de reserva y devolución: un artículo una vez, cantidades positivas', () => {
    const a = '00000000-0000-4000-8000-000000000001';
    const w = '00000000-0000-4000-8000-000000000002';
    expect(
      reservaRepuestosSchema.safeParse({
        almacenId: w,
        lineas: [
          { articuloId: a, cantidad: 1 },
          { articuloId: a, cantidad: 2 },
        ],
      }).success,
    ).toBe(false);
    expect(
      devolucionRepuestosSchema.safeParse({
        almacenId: w,
        fecha: '2026-11-20',
        lineas: [{ articuloId: a, cantidad: 0 }],
      }).success,
    ).toBe(false);
  });

  it('costes operativos: combustible por fecha y seguro prorrateado por días', () => {
    const r = costesOperativosPeriodo(
      [
        { tipo: 'combustible', fecha: '2026-11-05', importe: '150.40' },
        { tipo: 'combustible', fecha: '2026-10-31', importe: 999 },
        // Seguro anual de 365 €: noviembre (30 días) → 30,00 €.
        {
          tipo: 'seguro',
          fecha: '2026-01-01',
          desde: '2026-01-01',
          hasta: '2026-12-31',
          importe: 365,
        },
        { tipo: 'otro', fecha: '2026-11-30', importe: 12.5 },
      ],
      '2026-11-01',
      '2026-11-30',
    );
    expect(r).toEqual({
      combustible: 15040n,
      seguro: 3000n,
      otros: 1250n,
      total: 19290n,
    });
    // Cobertura entera dentro del periodo: importe exacto.
    expect(
      costesOperativosPeriodo(
        [
          {
            tipo: 'seguro',
            fecha: '2026-11-01',
            desde: '2026-11-10',
            hasta: '2026-11-12',
            importe: 100,
          },
        ],
        '2026-11-01',
        '2026-11-30',
      ).seguro,
    ).toBe(10000n);
    expect(
      codigo(() => costesOperativosPeriodo([], '2026-11-30', '2026-11-01')),
    ).toBe('EAM_RANGE_INVALID');
    expect(precioLitro(150.4, 100)).toBe(1.5);
    expect(precioLitro(10, null)).toBeNull();
  });

  it('esquema de coste operativo: seguro con cobertura, litros solo en combustible', () => {
    const base = { fecha: '2026-11-01', importe: 100 };
    expect(
      costeOperativoCreateSchema.safeParse({ ...base, tipo: 'seguro' }).success,
    ).toBe(false);
    expect(
      costeOperativoCreateSchema.safeParse({
        ...base,
        tipo: 'seguro',
        desde: '2026-11-01',
        hasta: '2026-10-01',
      }).success,
    ).toBe(false);
    expect(
      costeOperativoCreateSchema.safeParse({
        ...base,
        tipo: 'otro',
        litros: 10,
      }).success,
    ).toBe(false);
    expect(
      costeOperativoCreateSchema.safeParse({
        ...base,
        tipo: 'combustible',
        litros: 80.5,
        importe: 120.75,
      }).success,
    ).toBe(true);
    expect(
      costeOperativoCreateSchema.safeParse({
        ...base,
        tipo: 'otro',
        importe: 1.001,
      }).success,
    ).toBe(false);
  });

  it('TCO y tarifa: los operativos suman al coste sin contarse dos veces', () => {
    const c = costeExplotacion({
      amortizacion: 1000,
      mantenimientoOrdenes: 200,
      mantenimientoSuelto: 0,
      combustible: 150.4,
      seguro: 30,
      otros: 12.5,
      imputadoObras: 1500,
      horasTrabajadas: 100,
    });
    expect(c).toMatchObject({
      combustible: 150.4,
      seguro: 30,
      otros: 12.5,
      total: 1392.9,
      diferencia: 107.1,
      costeHora: 13.93,
    });
    expect(
      codigo(() =>
        costeExplotacion({
          amortizacion: 0,
          mantenimientoOrdenes: 0,
          mantenimientoSuelto: 0,
          combustible: -1,
          imputadoObras: 0,
          horasTrabajadas: 0,
        }),
      ),
    ).toBe('EAM_COST_INVALID');
    const t = tarifaInternaSugerida({
      amortizacion: 1000,
      mantenimiento: 200,
      operativos: 192.9,
      horasTrabajadas: 100,
      imputadoPartes: 1500,
      margenPct: 10,
      tarifaVigente: 15,
    });
    expect(t).toMatchObject({
      costeTotal: 1392.9,
      costeHora: 13.93,
      tarifaSugerida: 15.32,
      diferencia: 0.32,
    });
    // Sin operativos, igual que en Fase 16.
    expect(
      tarifaInternaSugerida({
        amortizacion: 1000,
        mantenimiento: 200,
        horasTrabajadas: 100,
        imputadoPartes: 0,
      }).costeHora,
    ).toBe(12);
  });
});
