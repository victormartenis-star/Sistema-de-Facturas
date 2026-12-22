import { describe, expect, it } from 'vitest';
import {
  RIESGOS_INFORME,
  alertasRiesgos,
  coberturaObra,
  coberturaSeguroSchema,
  limitePrueba,
  nivelRiesgo,
  polizaPorVencer,
  riesgoInherente,
  riesgoResidual,
  riesgoSchema,
  seguimientoSiniestroSchema,
  situacionControl,
  siniestroSchema,
  evaluacionRiesgoSchema,
} from './fase72';
import { transicion } from './maquina-estados';

const ID = '3f2c1d1e-8b1a-4c55-9d53-0a1b2c3d4e5f';

describe('riesgo inherente y residual', () => {
  it('multiplica probabilidad por impacto y rechaza fuera de 1-5', () => {
    expect(riesgoInherente(4, 5)).toBe(20);
    for (const [p, i] of [
      [0, 3],
      [6, 1],
      [2.5, 2],
    ])
      expect(() => riesgoInherente(p!, i!)).toThrow(RangeError);
  });
  it('sin controles que mitiguen, el residual es el inherente', () => {
    expect(riesgoResidual(20, [])).toBe(20);
  });
  it('encadena controles y redondea hacia arriba', () => {
    expect(riesgoResidual(20, [5000])).toBe(10);
    expect(riesgoResidual(20, [5000, 5000])).toBe(5);
    expect(riesgoResidual(15, [5000])).toBe(8);
    expect(riesgoResidual(1, [9000, 9000])).toBe(1);
    expect(riesgoResidual(25, [10_000])).toBe(1);
    expect(() => riesgoResidual(5, [10_001])).toThrow(RangeError);
  });
  it('clasifica en los límites', () => {
    expect([4, 5, 9, 10, 14, 15].map(nivelRiesgo)).toEqual([
      'bajo',
      'medio',
      'medio',
      'alto',
      'alto',
      'critico',
    ]);
  });
});

describe('controles', () => {
  const c = {
    frecuencia: 'mensual' as const,
    fechaInicio: '2026-01-31',
    ultimaPrueba: null,
  };
  it('el plazo cuenta desde el inicio y luego desde la última prueba', () => {
    expect(limitePrueba(c)).toBe('2026-02-28');
    expect(situacionControl(c, '2026-02-28')).toBe('sin_probar');
    expect(situacionControl(c, '2026-03-01')).toBe('vencido');
    const probado = {
      ...c,
      ultimaPrueba: { fecha: '2026-02-20', resultado: 'eficaz' as const },
    };
    expect(situacionControl(probado, '2026-03-20')).toBe('eficaz');
    expect(situacionControl(probado, '2026-03-21')).toBe('vencido');
  });
});

describe('cobertura de obra', () => {
  const rc = {
    tipo: 'responsabilidad_civil' as const,
    desde: '2026-01-01',
    hasta: '2026-12-31',
  };
  const req = [
    { tipo: 'responsabilidad_civil' as const, minimoCentimos: 100n },
  ];
  it('sin requisitos está cubierta', () => {
    expect(coberturaObra([], [], '2026-06-01').cubierta).toBe(true);
  });
  it('no suma pólizas, respeta la vigencia y el ramo', () => {
    const dos = [
      { ...rc, sumaCentimos: 60n },
      { ...rc, sumaCentimos: 60n },
    ];
    expect(coberturaObra(req, dos, '2026-06-01')).toEqual({
      cubierta: false,
      detalle: [
        {
          tipo: 'responsabilidad_civil',
          minimoCentimos: 100n,
          contratadoCentimos: 60n,
          cubierto: false,
        },
      ],
    });
    const justa = [{ ...rc, sumaCentimos: 100n }];
    expect(coberturaObra(req, justa, '2026-12-31').cubierta).toBe(true);
    expect(coberturaObra(req, justa, '2027-01-01').cubierta).toBe(false);
    expect(
      coberturaObra(
        req,
        [{ ...justa[0]!, tipo: 'decenal' as const }],
        '2026-06-01',
      ).cubierta,
    ).toBe(false);
  });
});

describe('alertas', () => {
  it('avisa 30 días antes, incluido el día 30, y no de lo ya vencido', () => {
    expect(polizaPorVencer('2026-07-01', '2026-06-01')).toBe(true);
    expect(polizaPorVencer('2026-07-02', '2026-06-01')).toBe(false);
    expect(polizaPorVencer('2026-05-31', '2026-06-01')).toBe(false);
  });
  it('saca las cuatro alertas de la fase y calla lo que está en orden', () => {
    const control = {
      frecuencia: 'mensual' as const,
      fechaInicio: '2026-01-01',
      ultimaPrueba: null,
    };
    const a = alertasRiesgos({
      fecha: '2026-06-01',
      obras: [
        { id: 'o1', codigo: 'A', enCurso: true, faltan: ['decenal'] },
        { id: 'o2', codigo: 'B', enCurso: false, faltan: ['decenal'] },
        { id: 'o3', codigo: 'C', enCurso: true, faltan: [] },
      ],
      polizas: [
        { id: 'p1', numero: '1', hasta: '2026-06-15' },
        { id: 'p2', numero: '2', hasta: '2026-12-31' },
      ],
      controles: [
        { ...control, id: 'c1', codigo: 'C-1' },
        { ...control, id: 'c2', codigo: 'C-2', fechaInicio: '2026-05-20' },
      ],
      riesgos: [
        { id: 'r1', codigo: 'R-1', residual: 10, accionesPendientes: 0 },
        { id: 'r2', codigo: 'R-2', residual: 25, accionesPendientes: 1 },
        { id: 'r3', codigo: 'R-3', residual: 9, accionesPendientes: 0 },
        { id: 'r4', codigo: 'R-4', residual: null, accionesPendientes: 0 },
      ],
    });
    expect(a.map((x) => [x.numero, x.entidadId])).toEqual([
      [28, 'o1'],
      [null, 'r1'],
      [29, 'p1'],
      [30, 'c1'],
    ]);
  });
});

describe('los nueve riesgos del informe', () => {
  it('cada uno tiene código, alerta y control propios', () => {
    expect(RIESGOS_INFORME.map((r) => r.alerta)).toEqual([
      1, 2, 3, 4, 5, 6, 7, 8, 9,
    ]);
    expect(new Set(RIESGOS_INFORME.map((r) => r.codigo)).size).toBe(9);
    expect(RIESGOS_INFORME.every((r) => r.control.nombre)).toBe(true);
  });
});

describe('entradas', () => {
  const riesgo = {
    codigo: 'R-1',
    ambito: 'empresa',
    categoria: 'legal',
    titulo: 'T',
    descripcion: 'D',
    responsableId: ID,
  };
  it('el ámbito manda sobre obra y proceso', () => {
    expect(riesgoSchema.safeParse(riesgo).success).toBe(true);
    for (const mal of [
      { obraId: ID },
      { ambito: 'obra' },
      { ambito: 'proceso' },
      { proceso: 'Pagos' },
      { alertas: [1, 1] },
      { otra: 1 },
    ])
      expect(riesgoSchema.safeParse({ ...riesgo, ...mal }).success).toBe(false);
  });
  it('importes en céntimos enteros y franquicia menor que la suma', () => {
    const c = {
      polizaId: ID,
      tipo: 'decenal',
      sumaCentimos: '100',
      franquiciaCentimos: '99',
    };
    expect(coberturaSeguroSchema.safeParse(c).success).toBe(true);
    for (const mal of [
      { franquiciaCentimos: '100' },
      { sumaCentimos: '1.5' },
      { sumaCentimos: 100 },
      { sumaCentimos: '0' },
    ])
      expect(coberturaSeguroSchema.safeParse({ ...c, ...mal }).success).toBe(
        false,
      );
  });
  it('normaliza los UUID y rechaza lo que la base no guarda', () => {
    expect(
      riesgoSchema.parse({ ...riesgo, responsableId: ID.toUpperCase() })
        .responsableId,
    ).toBe(ID);
    expect(riesgoSchema.safeParse({ ...riesgo, titulo: 'a\0b' }).success).toBe(
      false,
    );
    expect(
      evaluacionRiesgoSchema.safeParse({
        fecha: '0000-01-01',
        probabilidad: 1,
        impacto: 1,
        justificacion: 'x',
      }).success,
    ).toBe(false);
  });
  it('fechas reales y orden del siniestro', () => {
    expect(
      evaluacionRiesgoSchema.safeParse({
        fecha: '2026-02-30',
        probabilidad: 1,
        impacto: 1,
        justificacion: 'x',
      }).success,
    ).toBe(false);
    const s = {
      coberturaId: ID,
      referencia: 'S',
      fechaSiniestro: '2026-02-02',
      fechaParte: '2026-02-01',
      descripcion: 'x',
      reclamadoCentimos: '1',
    };
    expect(siniestroSchema.safeParse(s).success).toBe(false);
  });
  it('la indemnización va con el cierre, y solo con él', () => {
    const ok = (o: object) =>
      seguimientoSiniestroSchema.safeParse({ nota: 'n', ...o }).success;
    expect(ok({ estado: 'cerrado', indemnizacionCentimos: '0' })).toBe(true);
    expect(ok({ estado: 'cerrado' })).toBe(false);
    expect(ok({ estado: 'rechazado', indemnizacionCentimos: '5' })).toBe(false);
  });
});

describe('estados', () => {
  it('lo dado de baja o cerrado no vuelve', () => {
    expect(() => transicion('risk', 'cerrado', 'abierto')).toThrow();
    expect(() => transicion('insurance_coverage', 'baja', 'activa')).toThrow();
    expect(() =>
      transicion('insurance_claim', 'en_tramite', 'cerrado'),
    ).not.toThrow();
    expect(() => transicion('risk_action', 'hecha', 'pendiente')).toThrow();
  });
});
