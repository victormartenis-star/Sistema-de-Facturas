import { describe, expect, it } from 'vitest';
import {
  computeGarantiasLoe,
  isEnGarantiaObra,
  mantEdificioCreateSchema,
} from './mantenimiento-edificios';
import {
  aplicarRevisionIpc,
  computeCuotaPeriodo,
  computeVigencia,
  mantContratoCreateSchema,
  periodoEnVigencia,
  rangoPeriodo,
} from './mantenimiento-contratos';
import {
  computeCosteOt,
  computeFechaLimiteSla,
  computeNps,
  computeSlaCumplido,
  proponerCobertura,
  puedeTransicionarOt,
} from './mantenimiento-ordenes';
import {
  PLANTILLAS_REVISION,
  computeEstadoVencimiento,
  ocurrenciasEnRango,
  siguienteFecha,
} from './mantenimiento-preventivo';
import {
  computeConcentracion,
  computeCostePorM2,
  computeMargen,
  contarAvisosRepetidos,
  evaluarCriteriosFase,
  trimestreDe,
  trimestresRentablesSeguidos,
} from './mantenimiento-indicadores';

describe('mantenimiento — edificios y garantías LOE', () => {
  it('acepta un alta mínima con valores por defecto', () => {
    const e = mantEdificioCreateSchema.parse({
      codigo: 'ED-01',
      nombre: 'Bloque A',
    });
    expect(e.uso).toBe('residencial');
    expect(e.origen).toBe('obra_propia');
    expect(e.estadoComercial).toBe('prospecto');
  });

  it('calcula los tres plazos LOE desde la fecha de entrega', () => {
    const g = computeGarantiasLoe('2024-03-15', '2026-10-06');
    expect(g).toEqual([
      { tipo: 'acabados', hasta: '2025-03-15', vigente: false },
      { tipo: 'habitabilidad', hasta: '2027-03-15', vigente: true },
      { tipo: 'estructural', hasta: '2034-03-15', vigente: true },
    ]);
  });

  it('sin fecha de entrega no hay garantías', () => {
    expect(computeGarantiasLoe(null, '2026-10-06')).toEqual([]);
  });

  it('un edificio externo nunca está en garantía de obra', () => {
    expect(
      isEnGarantiaObra('externo', '2026-01-01', 'estructural', '2026-06-01'),
    ).toBe(false);
    expect(
      isEnGarantiaObra('obra_propia', '2026-01-01', 'acabados', '2026-06-01'),
    ).toBe(true);
    expect(
      isEnGarantiaObra('obra_propia', '2024-01-01', 'acabados', '2026-06-01'),
    ).toBe(false);
  });
});

describe('mantenimiento — contratos y cuotas', () => {
  it('rechaza un contrato que termina antes de empezar', () => {
    expect(() =>
      mantContratoCreateSchema.parse({
        edificioId: '11111111-1111-1111-1111-111111111111',
        codigo: 'MC-1',
        fechaInicio: '2026-06-01',
        fechaFin: '2026-01-01',
        cuotaMensual: 500,
      }),
    ).toThrow();
  });

  it('aplica el SLA del plan por defecto (4 h / 48 h)', () => {
    const c = mantContratoCreateSchema.parse({
      edificioId: '11111111-1111-1111-1111-111111111111',
      codigo: 'MC-1',
      fechaInicio: '2026-01-01',
      fechaFin: '2026-12-31',
      cuotaMensual: 500,
    });
    expect(c.slaUrgenteHoras).toBe(4);
    expect(c.slaNormalHoras).toBe(48);
  });

  it('cuota sin exceso de horas: solo la parte fija más extras facturables', () => {
    expect(
      computeCuotaPeriodo({
        cuotaMensual: 600,
        horasIncluidasMes: 10,
        precioHoraExtra: 35,
        horasConsumidas: 8,
        extrasFacturables: 120.5,
      }),
    ).toEqual({
      importeCuota: 600,
      horasExceso: 0,
      importeHorasExtra: 0,
      importeExtras: 120.5,
      total: 720.5,
    });
  });

  it('cuota con horas por encima del tope: factura el exceso', () => {
    const r = computeCuotaPeriodo({
      cuotaMensual: 600,
      horasIncluidasMes: 10,
      precioHoraExtra: 35,
      horasConsumidas: 13.5,
      extrasFacturables: 0,
    });
    expect(r.horasExceso).toBe(3.5);
    expect(r.importeHorasExtra).toBe(122.5);
    expect(r.total).toBe(722.5);
  });

  it('revisión por IPC redondea al céntimo y admite IPC negativo', () => {
    expect(aplicarRevisionIpc(600, 2.8)).toBe(616.8);
    expect(aplicarRevisionIpc(333.33, -1)).toBe(330);
  });

  it('rango de un periodo mensual, incluido febrero bisiesto', () => {
    expect(rangoPeriodo('2028-02')).toEqual({
      desde: '2028-02-01',
      hasta: '2028-02-29',
    });
    expect(rangoPeriodo('2026-12')).toEqual({
      desde: '2026-12-01',
      hasta: '2026-12-31',
    });
  });

  it('periodo dentro o fuera de la vigencia del contrato', () => {
    expect(periodoEnVigencia('2026-03', '2026-03-15', '2027-03-14')).toBe(true);
    expect(periodoEnVigencia('2026-02', '2026-03-15', '2027-03-14')).toBe(
      false,
    );
  });

  it('vigencia: avisa de vencimiento solo si no se renueva solo', () => {
    expect(computeVigencia('2026-12-31', false, '2026-11-15')).toBe(
      'por_vencer',
    );
    expect(computeVigencia('2026-12-31', true, '2026-11-15')).toBe(
      'se_renueva',
    );
    expect(computeVigencia('2026-12-31', false, '2027-01-02')).toBe('vencido');
    expect(computeVigencia('2027-12-31', false, '2026-11-15')).toBe('vigente');
  });
});

describe('mantenimiento — órdenes de trabajo', () => {
  const sla = { urgenteHoras: 4, normalHoras: 48 };

  it('fecha límite según prioridad; las programadas no tienen SLA', () => {
    const aviso = new Date('2026-10-06T10:00:00Z');
    expect(computeFechaLimiteSla(aviso, 'urgente', sla)?.toISOString()).toBe(
      '2026-10-06T14:00:00.000Z',
    );
    expect(computeFechaLimiteSla(aviso, 'normal', sla)?.toISOString()).toBe(
      '2026-10-08T10:00:00.000Z',
    );
    expect(computeFechaLimiteSla(aviso, 'programada', sla)).toBeNull();
  });

  it('SLA cumplido, incumplido o aún por juzgar', () => {
    const limite = new Date('2026-10-06T14:00:00Z');
    const antes = new Date('2026-10-06T13:00:00Z');
    const despues = new Date('2026-10-06T15:00:00Z');
    expect(computeSlaCumplido(limite, antes, despues)).toBe(true);
    expect(computeSlaCumplido(limite, despues, despues)).toBe(false);
    expect(computeSlaCumplido(limite, null, antes)).toBeNull();
    expect(computeSlaCumplido(limite, null, despues)).toBe(false);
    expect(computeSlaCumplido(null, null, despues)).toBeNull();
  });

  it('coste real de la intervención por tipo de línea', () => {
    expect(
      computeCosteOt([
        { tipo: 'mano_obra', cantidad: 2.5, costeUnitario: 28 },
        { tipo: 'mano_obra', cantidad: 1, costeUnitario: 32 },
        { tipo: 'material', cantidad: 3, costeUnitario: 4.15 },
        { tipo: 'subcontrata', cantidad: 1, costeUnitario: 150 },
      ]),
    ).toEqual({
      horas: 3.5,
      manoObra: 102,
      materiales: 12.45,
      subcontrata: 150,
      total: 264.45,
    });
  });

  it('NPS: promotores menos detractores', () => {
    expect(computeNps([10, 9, 8, 6, 3])).toBe(0);
    expect(computeNps([10, 10, 9, 7])).toBe(75);
    expect(computeNps([])).toBeNull();
  });

  it('propone garantía de obra antes que contrato', () => {
    expect(
      proponerCobertura({ enGarantiaObra: true, tieneContrato: true }),
    ).toBe('garantia_obra');
    expect(
      proponerCobertura({ enGarantiaObra: false, tieneContrato: true }),
    ).toBe('contrato');
    expect(
      proponerCobertura({ enGarantiaObra: false, tieneContrato: false }),
    ).toBe('extra_facturable');
  });

  it('máquina de estados: una OT cerrada no se reabre', () => {
    expect(puedeTransicionarOt('abierta', 'en_curso')).toBe(true);
    expect(puedeTransicionarOt('resuelta', 'en_curso')).toBe(true);
    expect(puedeTransicionarOt('cerrada', 'en_curso')).toBe(false);
    expect(puedeTransicionarOt('abierta', 'cerrada')).toBe(false);
  });
});

describe('mantenimiento — preventivo', () => {
  it('estado de vencimiento con 30 días de aviso', () => {
    expect(computeEstadoVencimiento('2026-10-01', '2026-10-06')).toBe(
      'vencida',
    );
    expect(computeEstadoVencimiento('2026-10-20', '2026-10-06')).toBe(
      'proxima',
    );
    expect(computeEstadoVencimiento('2027-01-20', '2026-10-06')).toBe('al_dia');
  });

  it('la siguiente fecha cuenta desde la realización, no desde la prevista', () => {
    expect(siguienteFecha('2026-10-20', 3)).toBe('2027-01-20');
  });

  it('ocurrencias trimestrales dentro de un año', () => {
    expect(
      ocurrenciasEnRango('2026-02-15', 3, '2026-01-01', '2026-12-31'),
    ).toEqual(['2026-02-15', '2026-05-15', '2026-08-15', '2026-11-15']);
  });

  it('las ocurrencias anteriores al rango no se devuelven', () => {
    expect(
      ocurrenciasEnRango('2025-01-10', 6, '2026-01-01', '2026-12-31'),
    ).toEqual(['2026-01-10', '2026-07-10']);
  });

  it('las instalaciones reguladas tienen al menos una revisión reglamentaria', () => {
    for (const tipo of [
      'ascensor',
      'pci',
      'caldera_termica',
      'electrica_bt',
      'legionela',
      'gas',
    ] as const) {
      expect(
        PLANTILLAS_REVISION[tipo]?.some((p) => p.tipo === 'reglamentaria'),
      ).toBe(true);
    }
  });
});

describe('mantenimiento — indicadores y criterios de fase', () => {
  it('margen y % sobre ingresos', () => {
    expect(computeMargen(1000, 750)).toEqual({ margen: 250, margenPct: 25 });
    expect(computeMargen(0, 100)).toEqual({ margen: -100, margenPct: null });
  });

  it('coste por m² sin superficie es nulo', () => {
    expect(computeCostePorM2(1200, 2400)).toBe(0.5);
    expect(computeCostePorM2(1200, null)).toBeNull();
  });

  it('trimestre natural', () => {
    expect(trimestreDe('2026-03-31')).toBe('2026-T1');
    expect(trimestreDe('2026-10-06')).toBe('2026-T4');
  });

  it('concentración por cliente y peso de los externos', () => {
    const c = computeConcentracion([
      { clienteId: 'a', origen: 'obra_propia', importe: 600 },
      { clienteId: 'b', origen: 'externo', importe: 300 },
      { clienteId: 'a', origen: 'obra_propia', importe: 100 },
    ]);
    expect(c).toEqual({ maxPct: 70, clienteId: 'a', pctExternos: 30 });
    expect(computeConcentracion([])).toEqual({
      maxPct: null,
      clienteId: null,
      pctExternos: null,
    });
  });

  it('avisos repetidos sobre la misma instalación dentro de 30 días', () => {
    expect(
      contarAvisosRepetidos([
        { id: '1', edificioId: 'e', instalacionId: 'i', fecha: '2026-01-01' },
        { id: '2', edificioId: 'e', instalacionId: 'i', fecha: '2026-01-20' },
        { id: '3', edificioId: 'e', instalacionId: 'i', fecha: '2026-04-01' },
        { id: '4', edificioId: 'e', instalacionId: 'j', fecha: '2026-01-02' },
        { id: '5', edificioId: 'e', instalacionId: null, fecha: '2026-01-03' },
      ]),
    ).toBe(1);
  });

  it('trimestres rentables seguidos cuentan hacia atrás desde el último', () => {
    expect(
      trimestresRentablesSeguidos([
        { trimestre: '2026-T3', margen: 10 },
        { trimestre: '2026-T1', margen: 5 },
        { trimestre: '2026-T2', margen: -3 },
      ]),
    ).toBe(1);
  });

  it('criterios de paso entre fases', () => {
    const criterios = evaluarCriteriosFase({
      clientesPiloto: 3,
      margenesContrato: [25, 22, 10],
      nps: 20,
      trimestresRentables: 1,
      concentracionMaxPct: 45,
      pctIngresosExternos: 0,
    });
    expect(criterios.map((c) => c.cumple)).toEqual([
      true,
      true,
      true,
      false,
      false,
      false,
    ]);
  });
});
