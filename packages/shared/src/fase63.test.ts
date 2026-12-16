import { describe, expect, it } from 'vitest';
import {
  alertasCumplimiento,
  MAGNITUDES,
  calendarioSocietario,
  calendarioSocietarioQuerySchema,
  decidirEvaluacionSchema,
  dosDeTresLimites,
  editarObligacionSchema,
  ejerciciosConsecutivos,
  evaluarUmbral,
  generarCalendarioSchema,
  mesesDespues,
  plantillaMedia,
  proyectarCruce,
  semaforoObligacion,
  umbralLegalSchema,
  type CifraMedida,
  type EjercicioMedido,
  type Magnitud,
  type ReglaUmbralLegal,
} from './fase63';

// Límites y cifras sintéticos.
const regla = (d: Partial<ReglaUmbralLegal> = {}): ReglaUmbralLegal => ({
  limites: [{ magnitud: 'cifra_negocios', valor: 1_000n }],
  minimoLimites: 1,
  ejerciciosConsecutivos: 1,
  comparador: 'mayor',
  ...d,
});
const dosDeTres = regla({
  limites: [
    { magnitud: 'activo', valor: 100n },
    { magnitud: 'cifra_negocios', valor: 1_000n },
    { magnitud: 'plantilla_media', valor: 5_000n },
  ],
  minimoLimites: 2,
  ejerciciosConsecutivos: 2,
});
const medido = (
  ejercicio: number,
  valores: Partial<Record<Magnitud, bigint>>,
  d: Partial<EjercicioMedido> & {
    proyecciones?: Partial<Record<Magnitud, bigint>>;
  } = {},
): EjercicioMedido => ({
  ejercicio,
  terminado: true,
  regla: dosDeTres,
  ...d,
  cifras: Object.fromEntries(
    MAGNITUDES.map((m) => [
      m,
      {
        valor: valores[m] ?? null,
        proyectado: d.proyecciones?.[m] ?? valores[m] ?? null,
      },
    ]),
  ) as Record<Magnitud, CifraMedida>,
});
const grande = { activo: 101n, cifra_negocios: 1_001n, plantilla_media: 1n };
const pequena = { activo: 100n, cifra_negocios: 1_001n, plantilla_media: 1n };

describe('dos de tres límites y ejercicios consecutivos', () => {
  it('un dato que falta solo importa si decide', () => {
    expect(dosDeTresLimites([true, true, null], 2)).toBe(true);
    expect(dosDeTresLimites([true, false, null], 2)).toBeNull();
    expect(dosDeTresLimites([false, false, null], 2)).toBe(false);
    expect(dosDeTresLimites([null], 1)).toBeNull();
  });

  it('la situación solo cambia con n ejercicios seguidos', () => {
    const s = (x: string, n = 2) =>
      ejerciciosConsecutivos(
        [...x].map((c) => (c === '?' ? null : c === 'S')),
        n,
      );
    expect(s('S')).toBeNull();
    expect(s('NS')).toBeNull();
    expect(s('NNS')).toBe(false);
    expect(s('NNSS')).toBe(true);
    expect(s('SSN')).toBe(true);
    expect(s('SSNS')).toBe(true);
    expect(s('SSNN')).toBe(false);
    // Un hueco rompe la serie: lo anterior ya no permite afirmar nada.
    expect(s('SS?')).toBeNull();
    expect(s('SS?S')).toBeNull();
    expect(s('SS?NN')).toBe(false);
    expect(s('NS', 1)).toBe(true);
    expect(ejerciciosConsecutivos([], 1)).toBeNull();
  });

  it('auditoría: justo en el límite no supera; el segundo año cambia', () => {
    const r = evaluarUmbral([
      medido(2022, pequena),
      medido(2023, pequena),
      medido(2024, grande),
      medido(2025, grande),
    ]);
    expect(r).toMatchObject({ superado: true, anterior: false, cambia: true });
    expect(r.ejercicios.map((e) => e.supera)).toEqual([
      false,
      false,
      true,
      true,
    ]);
    expect(
      evaluarUmbral([
        medido(2022, pequena),
        medido(2023, pequena),
        medido(2024, grande),
      ]),
    ).toMatchObject({ superado: false, cambia: false });
  });

  it('el comparador decide el caso exacto', () => {
    const en = (comparador: ReglaUmbralLegal['comparador']) =>
      evaluarUmbral([
        medido(
          2025,
          { cifra_negocios: 1_000n },
          { regla: regla({ comparador }) },
        ),
      ]).superado;
    expect(en('mayor')).toBe(false);
    expect(en('mayor_igual')).toBe(true);
  });

  it('a mitad de año solo es firme haber superado un acumulado', () => {
    const enCurso = (m: Magnitud, valor: bigint, proyectado: bigint) =>
      evaluarUmbral([
        medido(
          2026,
          { [m]: valor },
          {
            terminado: false,
            regla: regla({ limites: [{ magnitud: m, valor: 1_000n }] }),
            proyecciones: { [m]: proyectado },
          },
        ),
      ]);
    expect(enCurso('cifra_negocios', 1_001n, 1_500n)).toMatchObject({
      superado: true,
      previsto: true,
    });
    // Ya superado, una previsión menor no lo deshace.
    expect(enCurso('cifra_negocios', 1_001n, 900n).previsto).toBe(true);
    expect(enCurso('cifra_negocios', 600n, 1_500n)).toMatchObject({
      superado: null,
      previsto: true,
    });
    expect(enCurso('activo', 1_001n, 1_001n)).toMatchObject({
      superado: null,
      previsto: true,
    });
  });
});

describe('magnitudes', () => {
  it('plantilla media por días, en centésimas', () => {
    const t = (alta: string | null, baja: string | null = null) => ({
      alta,
      baja,
    });
    expect(
      plantillaMedia(
        [
          t('2020-01-01'),
          t('2025-07-02'), // 183 días
          t('2025-12-31'), // 1 día
          t('2020-01-01', '2024-12-31'),
          t('2026-01-01'),
          t(null),
        ],
        2025,
      ),
      // 549 × 100 / 365 = 150,41
    ).toEqual({ centesimas: 150n, sinFecha: 1 });
    expect(plantillaMedia([t('2020-01-01')], 2024).centesimas).toBe(100n);
    expect(plantillaMedia([], 2025).centesimas).toBe(0n);
  });

  const meses = (...v: number[]) =>
    Array.from({ length: 12 }, (_, i) => BigInt(v[i] ?? 0));
  const anterior = meses(...Array<number>(12).fill(100));
  const p = {
    ejercicio: 2026,
    hoy: '2026-07-15',
    anterior,
    limite: 1_500n,
    comparador: 'mayor' as const,
  };

  it('proyecta con la estacionalidad del año anterior y su ritmo', () => {
    // 900 en seis meses frente a 600: ×1,5 → 900 + 6 × 150 = 1.800.
    expect(
      proyectarCruce({
        ...p,
        mensual: meses(150, 150, 150, 150, 150, 150, 40),
      }),
    ).toEqual({ proyectado: 1_800n, fechaCruce: '2026-11-30' });
    expect(
      proyectarCruce({ ...p, limite: 1_800n, mensual: meses(900) }).fechaCruce,
    ).toBeNull();
    expect(
      proyectarCruce({
        ...p,
        limite: 1_800n,
        comparador: 'mayor_igual',
        mensual: meses(900),
      }).fechaCruce,
    ).toBe('2026-12-31');
  });

  it('lo ya cruzado da su mes, y el mes en curso, hoy', () => {
    const cruce = (mensual: bigint[]) =>
      proyectarCruce({ ...p, anterior: null, mensual });
    expect(cruce(meses(0, 1_501))).toEqual({
      proyectado: null,
      fechaCruce: '2026-02-28',
    });
    expect(cruce(meses(0, 0, 0, 0, 0, 0, 1_501)).fechaCruce).toBe('2026-07-15');
  });

  it('sin año comparable no inventa; en enero vale el anterior', () => {
    expect(
      proyectarCruce({ ...p, anterior: meses(), mensual: meses(5) }).proyectado,
    ).toBeNull();
    expect(
      proyectarCruce({
        ...p,
        hoy: '2026-01-10',
        limite: null,
        mensual: meses(7),
      }),
    ).toEqual({ proyectado: 1_200n, fechaCruce: null });
  });
});

describe('calendario societario', () => {
  it('suma meses sin salirse del mes', () => {
    expect(mesesDespues('2026-12-31', 6)).toBe('2027-06-30');
    expect(mesesDespues('2026-12-31', 2)).toBe('2027-02-28');
    expect(mesesDespues('2027-12-31', 2)).toBe('2028-02-29');
    expect(mesesDespues('2027-06-15', 1)).toBe('2027-07-15');
    expect(mesesDespues('2026-12-31', 0)).toBe('2026-12-31');
  });

  const reglas = [
    { tipo: 'formulacion', meses: 3, desde: 'cierre' },
    { tipo: 'aprobacion', meses: 6, desde: 'cierre' },
    { tipo: 'deposito', meses: 1, desde: 'aprobacion' },
  ] as const;

  it('el depósito se estima hasta que hay fecha real de aprobación', () => {
    const c = (a: Parameters<typeof calendarioSocietario>[2]) =>
      calendarioSocietario(2026, reglas, a).map((o) => [
        o.vencimiento,
        o.estimado,
      ]);
    expect(c(null)).toEqual([
      ['2027-03-31', false],
      ['2027-06-30', false],
      ['2027-07-30', true],
    ]);
    expect(c({ fecha: '2027-05-10', real: true })[2]).toEqual([
      '2027-06-10',
      false,
    ]);
    expect(
      calendarioSocietario(2026, [reglas[2]], null)[0].vencimiento,
    ).toBeNull();
  });

  it('semáforo en los días límite', () => {
    const s = (vencimiento: string, d = {}) =>
      semaforoObligacion({
        estado: 'pendiente',
        vencimiento,
        fechaCumplida: null,
        hoy: '2027-03-01',
        diasAviso: 30,
        ...d,
      });
    expect(s('2027-02-28')).toBe('vencida');
    expect(s('2027-02-28', { estimada: true })).toBe('proxima');
    expect(s('2027-03-01')).toBe('proxima');
    expect(s('2027-03-31')).toBe('proxima');
    expect(s('2027-04-01')).toBe('en_plazo');
    const cumplida = (fechaCumplida: string) =>
      s('2027-02-28', { estado: 'cumplida', fechaCumplida });
    expect(cumplida('2027-02-28')).toBe('cumplida');
    expect(cumplida('2027-03-01')).toBe('fuera_de_plazo');
    expect(s('2020-01-01', { estado: 'no_aplica' })).toBe('no_aplica');
  });
});

describe('entradas', () => {
  const umbral = {
    limites: [{ magnitud: 'cifra_negocios', valor: '1000' }],
    minimoLimites: 1,
    mide: 'anterior',
    comparador: 'mayor',
    rige: 'superado',
    consecuencia: 'Consecuencia sintética',
    norma: 'Norma sintética',
  };
  const vale = (d: object) => umbralLegalSchema.safeParse(d).success;

  it('un umbral lleva límites o fecha, y norma siempre', () => {
    expect(vale(umbral)).toBe(true);
    const conFecha = { limites: [], fechaExigible: '2027-01-01' };
    expect(vale({ ...umbral, ...conFecha, minimoLimites: 0 })).toBe(true);
    for (const d of [
      conFecha,
      { limites: [], minimoLimites: 0 },
      { fechaExigible: '2027-01-01' },
      { minimoLimites: 2 },
      { minimoLimites: 0 },
      { limites: [...umbral.limites, ...umbral.limites] },
      { limites: [{ magnitud: 'cifra_negocios', valor: '10.5' }] },
      { limites: [{ magnitud: 'cifra_negocios', valor: 1000 }] },
      { norma: ' ' },
      { otro: 1 },
    ])
      expect({ d, vale: vale({ ...umbral, ...d }) }).toEqual({
        d,
        vale: false,
      });
  });

  it('calendario, obligaciones y decisiones', () => {
    const o = { tipo: 'formulacion', meses: 3, desde: 'cierre', norma: 'Ley' };
    const genera = (...obligaciones: object[]) =>
      generarCalendarioSchema.safeParse({ obligaciones }).success;
    const socio = { ...o, tipo: 'decision_socio_unico' };
    expect(genera(o, socio, socio)).toBe(true);
    expect(genera(o, o)).toBe(false);
    expect(genera()).toBe(false);
    for (const [tipo, vale] of [
      ['formulacion', false],
      ['aprobacion', false],
      ['deposito', true],
    ] as const)
      expect(genera({ ...o, tipo, desde: 'aprobacion' })).toBe(vale);
    const edita = (d: object) => editarObligacionSchema.safeParse(d).success;
    expect(edita({ responsableId: null })).toBe(true);
    expect(edita({})).toBe(false);
    expect(edita({ vencimiento: '2027-01-01' })).toBe(false);
    const consulta = (d: object) =>
      calendarioSocietarioQuerySchema.safeParse(d).success;
    expect(consulta({ anio: '2027' })).toBe(true);
    expect(consulta({})).toBe(false);
    expect(consulta({ anio: '2027', ejercicio: '2026' })).toBe(false);
    expect(
      decidirEvaluacionSchema.safeParse({ estado: 'anulada' }).success,
    ).toBe(false);
  });
});

describe('alertas de cumplimiento', () => {
  const umbral = {
    codigo: 'auditoria' as const,
    superado: false as boolean | null,
    previsto: false as boolean | null,
    anterior: false as boolean | null,
    fechaCruce: null as string | null,
    avisos: [] as string[],
  };
  const base = {
    ejercicio: 2026,
    hoy: '2026-08-31',
    diasAviso: 30,
    mesesAviso: 6,
    umbrales: [],
    sinCatalogo: [],
    evaluaciones: [],
    obligaciones: [],
    conCalendario: true,
  };
  const codigos = (d: object) =>
    alertasCumplimiento({ ...base, ...d }).map((a) => a.codigo);
  const conUmbral = (d: object) => codigos({ umbrales: [{ ...umbral, ...d }] });

  it('sin novedades no hay alertas', () => {
    expect(codigos({})).toEqual([]);
    expect(conUmbral({})).toEqual([]);
  });

  it('umbral cruzado en los dos sentidos, o superado sin situación previa', () => {
    const cruzado = ['umbral_cruzado'];
    expect(conUmbral({ superado: true, previsto: true })).toEqual(cruzado);
    expect(conUmbral({ anterior: true })).toEqual(cruzado);
    expect(
      conUmbral({ superado: true, previsto: true, anterior: null }),
    ).toEqual(cruzado);
    expect(conUmbral({ anterior: null })).toEqual([]);
  });

  it('previsto solo dentro del plazo de aviso, o si no tiene fecha', () => {
    const p = { superado: null, previsto: true };
    expect(conUmbral({ ...p, fechaCruce: '2027-02-28' })).toEqual([
      'umbral_previsto',
    ]);
    expect(conUmbral({ ...p, fechaCruce: '2027-03-01' })).toEqual([]);
    expect(conUmbral(p)).toEqual(['umbral_previsto']);
    expect(conUmbral({ superado: null, previsto: null })).toEqual([
      'sin_datos',
    ]);
  });

  it('obligaciones: vencida ayer, hoy y en 30 días avisan; en 31, no', () => {
    const o = (
      vencimiento: string,
      conResponsable = true,
      estimada = false,
    ) => ({
      estimada,
      tipo: 'formulacion',
      ejercicio: 2025,
      vencimiento,
      conResponsable,
    });
    const avisos = alertasCumplimiento({
      ...base,
      obligaciones: [
        o('2026-08-30', false),
        o('2026-08-31'),
        o('2026-09-30'),
        o('2026-10-01', false),
        // El plazo de esta no ha empezado a correr: no está vencida.
        o('2026-08-01', true, true),
      ],
    } as Parameters<typeof alertasCumplimiento>[0]);
    expect(avisos.map((a) => [a.codigo, a.referencias])).toEqual([
      ['obligacion_vencida', ['Formulación de cuentas de 2025 (2026-08-30)']],
      [
        'obligacion_proxima',
        [
          'Formulación de cuentas de 2025 (2026-08-31)',
          'Formulación de cuentas de 2025 (2026-09-30)',
          'Formulación de cuentas de 2025 (2026-08-01, estimado)',
        ],
      ],
      [
        'obligacion_sin_responsable',
        ['Formulación de cuentas de 2025 (2026-08-30)'],
      ],
    ]);
  });

  it('catálogo, calendario, límites y evaluaciones', () => {
    expect(
      codigos({
        conCalendario: false,
        sinCatalogo: ['plantilla'],
        umbrales: [{ ...umbral, avisos: ['X'] }],
        evaluaciones: [
          { ejercicio: 2025, estado: 'aprobada', desfasada: true },
          { ejercicio: 2024, estado: 'propuesta', desfasada: false },
        ],
      }),
    ).toEqual([
      'sin_calendario',
      'sin_catalogo',
      'limite_distinto',
      'evaluacion_desfasada',
      'evaluacion_pendiente',
    ]);
  });
});
