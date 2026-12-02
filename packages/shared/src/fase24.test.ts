import { describe, expect, it } from 'vitest';
import { asientoDesdeFactura } from './contabilidad';
import {
  erroresSegmentosReciprocos,
  erroresSegmentosReparto,
  planReimputacionCentros,
  repartoMultiSegmento,
  reimputarCentrosFacturaSchema,
  segmentosCicloSchema,
} from './controlling-avanzado';
import {
  claseDeCuenta,
  controlPresupuestoPorClase,
  destinosLineaFactura,
  errorRepartoFactura,
  planReimputacionMultiCentro,
  propagarCentroPedidoAFactura,
  repartirLineaMultiCentro,
  repartoReciprocoIterativo,
} from './fase24';
import { invoiceLineSchema } from './invoices';
import { toCents } from './dinero';

const A = 'centro-a';
const B = 'centro-b';
const C = 'centro-c';
const U1 = '11111111-1111-4111-8111-111111111111';
const U2 = '22222222-2222-4222-8222-222222222222';
const U3 = '33333333-3333-4333-8333-333333333333';

const codigo = (f: () => unknown) => {
  try {
    f();
  } catch (e) {
    return (e as { codigo?: string }).codigo;
  }
  return null;
};

describe('reparto multi-centro de una línea', () => {
  it('por porcentaje cuadra al céntimo con resto mayor y no muta la entrada', () => {
    const entrada = [
      { costCenterId: A, pct: 33.3333 },
      { costCenterId: B, pct: 33.3333 },
      { costCenterId: C, pct: 33.3334 },
    ];
    const copia = structuredClone(entrada);
    const r = repartirLineaMultiCentro(100, entrada);
    expect(r.map((x) => x.importe)).toEqual([33.33, 33.33, 33.34]);
    expect(r.reduce((t, x) => t + toCents(x.importe), 0n)).toBe(10_000n);
    expect(entrada).toEqual(copia);
  });

  it('por importe exige la base exacta y deriva el porcentaje', () => {
    const r = repartirLineaMultiCentro('1000.00', [
      { costCenterId: A, importe: 600 },
      { costCenterId: B, importe: 400 },
    ]);
    expect(r).toEqual([
      { costCenterId: A, importe: 600, pct: 60 },
      { costCenterId: B, importe: 400, pct: 40 },
    ]);
    expect(
      codigo(() =>
        repartirLineaMultiCentro(1000, [
          { costCenterId: A, importe: 600 },
          { costCenterId: B, importe: 399.99 },
        ]),
      ),
    ).toBe('COST_CENTER_SPLIT_UNBALANCED');
  });

  it('una rectificativa (base negativa) se reparte con el mismo signo', () => {
    const r = repartirLineaMultiCentro(-100, [
      { costCenterId: A, pct: 33.3333 },
      { costCenterId: B, pct: 66.6667 },
    ]);
    expect(r.map((x) => x.importe)).toEqual([-33.33, -66.67]);
  });

  it('rechaza modalidades mezcladas, centros repetidos, base cero y fracciones a cero', () => {
    expect(
      codigo(() =>
        repartirLineaMultiCentro(10, [
          { costCenterId: A, importe: 5 },
          { costCenterId: B, pct: 50 },
        ]),
      ),
    ).toBe('COST_CENTER_SPLIT_INVALID');
    expect(
      codigo(() =>
        repartirLineaMultiCentro(10, [
          { costCenterId: A, pct: 50 },
          { costCenterId: A, pct: 50 },
        ]),
      ),
    ).toBe('COST_CENTER_SPLIT_INVALID');
    expect(
      codigo(() =>
        repartirLineaMultiCentro(0, [
          { costCenterId: A, pct: 50 },
          { costCenterId: B, pct: 50 },
        ]),
      ),
    ).toBe('COST_CENTER_SPLIT_INVALID');
    expect(
      codigo(() =>
        repartirLineaMultiCentro(0.01, [
          { costCenterId: A, pct: 50 },
          { costCenterId: B, pct: 50 },
        ]),
      ),
    ).toBe('COST_CENTER_SPLIT_INVALID');
    expect(
      codigo(() =>
        repartirLineaMultiCentro(10, [
          { costCenterId: A, pct: 50 },
          { costCenterId: B, pct: 49 },
        ]),
      ),
    ).toBe('COST_CENTER_SPLIT_UNBALANCED');
  });

  it('valida el reparto por factura: solo compras, sin obra y sin centro único', () => {
    const reparto = [
      { costCenterId: A, pct: 50 },
      { costCenterId: B, pct: 50 },
    ];
    expect(
      errorRepartoFactura('venta', [{ baseAmount: 10, reparto }])?.codigo,
    ).toBe('COST_CENTER_INVOICE_KIND_INVALID');
    expect(
      errorRepartoFactura('compra', [
        { baseAmount: 10, projectId: 'p', reparto },
      ])?.codigo,
    ).toBe('COST_CENTER_PROJECT_CONFLICT');
    expect(
      errorRepartoFactura('compra', [
        { baseAmount: 10, costCenterId: A, reparto },
      ])?.codigo,
    ).toBe('COST_CENTER_SPLIT_INVALID');
    expect(
      errorRepartoFactura('compra', [
        { baseAmount: 10, projectId: 'p' },
        { baseAmount: 10, reparto },
      ]),
    ).toBeNull();
  });

  it('el esquema de línea admite el reparto y exige al menos dos centros', () => {
    const base = { description: 'Luz', baseAmount: 100 };
    expect(
      invoiceLineSchema.safeParse({
        ...base,
        reparto: [{ costCenterId: U1, pct: 100 }],
      }).success,
    ).toBe(false);
    expect(
      invoiceLineSchema.safeParse({
        ...base,
        reparto: [
          { costCenterId: U1, pct: 50 },
          { costCenterId: U2, pct: 50 },
        ],
      }).success,
    ).toBe(true);
  });

  it('el asiento lleva una fracción por centro y el gasto total no se duplica', () => {
    const destinos = destinosLineaFactura(
      { baseAmount: '1000.00', projectId: null, costCenterId: null },
      [
        { costCenterId: A, importe: '600.00' },
        { costCenterId: B, importe: '400.00' },
      ],
    );
    expect(destinos).toEqual([
      { baseAmount: '600.00', projectId: null, costCenterId: A },
      { baseAmount: '400.00', projectId: null, costCenterId: B },
    ]);
    const asiento = asientoDesdeFactura({
      kind: 'compra',
      invoiceNumber: 'F1',
      contactName: 'Prov',
      baseAmount: '1000.00',
      vatAmount: '210.00',
      totalAmount: '1210.00',
      retentionAmount: '0.00',
      esSubcontrata: false,
      lineas: destinos,
    });
    const gasto = asiento.filter((l) => l.cuenta.startsWith('6'));
    expect(gasto.map((l) => [l.costCenterId, l.debe])).toEqual([
      [A, '600.00'],
      [B, '400.00'],
    ]);
    // Sin reparto: la línea pasa tal cual (obra o centro único).
    expect(
      destinosLineaFactura(
        { baseAmount: 50, projectId: 'obra', costCenterId: null },
        [],
      ),
    ).toEqual([{ baseAmount: '50.00', projectId: 'obra', costCenterId: null }]);
    expect(
      codigo(() =>
        destinosLineaFactura(
          { baseAmount: 50, projectId: null, costCenterId: null },
          [
            { costCenterId: A, importe: 20 },
            { costCenterId: B, importe: 20 },
          ],
        ),
      ),
    ).toBe('COST_CENTER_SPLIT_UNBALANCED');
  });
});

describe('reimputación con reparto multi-centro', () => {
  const lineas = [
    { id: 'l1', projectId: null, costCenterId: A, baseAmount: '1000.00' },
    { id: 'l2', projectId: 'obra', costCenterId: null, baseAmount: '50.00' },
    {
      id: 'l3',
      projectId: null,
      costCenterId: null,
      baseAmount: '300.00',
      reparto: [
        { costCenterId: A, importe: '100.00' },
        { costCenterId: B, importe: '200.00' },
      ],
    },
  ];

  it('un cambio de centro único da el mismo plan que la Fase 19', () => {
    const nuevo = planReimputacionMultiCentro(lineas, [
      { lineaId: 'l1', costCenterId: B },
    ]);
    const viejo = planReimputacionCentros(lineas, [
      { lineaId: 'l1', costCenterId: B },
    ]);
    expect(
      nuevo.cambios.map(({ lineaId, antes, despues, base }) => ({
        lineaId,
        antes,
        despues,
        base,
      })),
    ).toEqual(viejo.cambios);
    expect(nuevo.traslados).toEqual(viejo.traslados);
    expect(nuevo.total).toBe(viejo.total);
  });

  it('de centro único a reparto: traslada solo lo que cambia', () => {
    const p = planReimputacionMultiCentro(lineas, [
      {
        lineaId: 'l1',
        reparto: [
          { costCenterId: A, pct: 60 },
          { costCenterId: C, pct: 40 },
        ],
      },
    ]);
    expect(p.cambios[0].antes).toBe(A);
    expect(p.cambios[0].despues).toBeNull();
    expect(p.cambios[0].repartoDespues?.map((f) => f.importe)).toEqual([
      600, 400,
    ]);
    expect(p.traslados).toEqual([{ desde: A, hacia: C, importe: 400 }]);
  });

  it('de reparto a otro reparto y vuelta a centro único', () => {
    const p = planReimputacionMultiCentro(lineas, [
      {
        lineaId: 'l3',
        reparto: [
          { costCenterId: B, importe: 150 },
          { costCenterId: C, importe: 150 },
        ],
      },
    ]);
    expect(p.cambios[0].repartoAntes).toEqual([
      { costCenterId: A, importe: 100 },
      { costCenterId: B, importe: 200 },
    ]);
    // A pierde 100 y B pierde 50; C gana 150.
    expect(p.traslados).toEqual([
      { desde: A, hacia: C, importe: 100 },
      { desde: B, hacia: C, importe: 50 },
    ]);
    const q = planReimputacionMultiCentro(lineas, [
      { lineaId: 'l3', costCenterId: null },
    ]);
    expect(q.traslados).toEqual([
      { desde: A, hacia: null, importe: 100 },
      { desde: B, hacia: null, importe: 200 },
    ]);
  });

  it('ignora lo que no cambia y valida línea y obra', () => {
    expect(
      planReimputacionMultiCentro(lineas, [
        {
          lineaId: 'l3',
          reparto: [
            { costCenterId: B, importe: 200 },
            { costCenterId: A, importe: 100 },
          ],
        },
      ]).cambios,
    ).toEqual([]);
    expect(
      codigo(() =>
        planReimputacionMultiCentro(lineas, [
          { lineaId: 'x', costCenterId: A },
        ]),
      ),
    ).toBe('INVOICE_LINE_NOT_FOUND');
    expect(
      codigo(() =>
        planReimputacionMultiCentro(lineas, [
          {
            lineaId: 'l2',
            reparto: [
              { costCenterId: A, pct: 50 },
              { costCenterId: B, pct: 50 },
            ],
          },
        ]),
      ),
    ).toBe('COST_CENTER_PROJECT_CONFLICT');
  });

  it('el esquema exige centro o reparto por línea (no ambos)', () => {
    const motivo = 'Cambio de criterio';
    expect(
      reimputarCentrosFacturaSchema.safeParse({
        lineas: [{ lineaId: U1, costCenterId: null }],
        motivo,
      }).success,
    ).toBe(true);
    expect(
      reimputarCentrosFacturaSchema.safeParse({
        lineas: [{ lineaId: U1 }],
        motivo,
      }).success,
    ).toBe(false);
    expect(
      reimputarCentrosFacturaSchema.safeParse({
        lineas: [
          {
            lineaId: U1,
            costCenterId: U2,
            reparto: [
              { costCenterId: U2, pct: 50 },
              { costCenterId: U3, pct: 50 },
            ],
          },
        ],
        motivo,
      }).success,
    ).toBe(false);
  });
});

describe('propagación del centro Pedido → Factura', () => {
  it('hereda el centro de la línea de pedido salvo lo explícito', () => {
    const lineas = [
      { purchaseOrderLineId: 'po1' },
      { purchaseOrderLineId: 'po1', costCenterId: B },
      { purchaseOrderLineId: 'po1', projectId: 'obra' },
      { purchaseOrderLineId: 'po2' },
      { description: 'sin pedido' } as { purchaseOrderLineId?: string },
    ];
    const r = propagarCentroPedidoAFactura(
      lineas,
      new Map([
        ['po1', A],
        ['po2', null],
      ]),
    );
    expect(r.heredadas).toBe(1);
    expect(
      r.lineas.map((l) => (l as { costCenterId?: string }).costCenterId),
    ).toEqual([A, B, undefined, undefined, undefined]);
    expect(lineas[0]).toEqual({ purchaseOrderLineId: 'po1' });
  });
});

describe('ciclos de reparto recíprocos', () => {
  const seg = (
    seq: number,
    emisores: string[],
    receptores: [string, number][],
  ) => ({
    seq,
    emisores,
    receptores: receptores.map(([clave, peso]) => ({ clave, peso })),
  });

  it('Informática ↔ Administración converge al céntimo sin duplicar el primario', () => {
    // INF 10.000 → ADM 20 %, obra X 80 %; ADM 5.000 → INF 10 %, obra Y 90 %.
    const r = repartoReciprocoIterativo({
      tipo: 'distribucion',
      saldos: [
        {
          centroId: 'INF',
          partidas: [{ cuenta: '6290', importe: '10000.00' }],
        },
        { centroId: 'ADM', partidas: [{ cuenta: '6290', importe: '5000.00' }] },
      ],
      segmentos: [
        seg(
          1,
          ['INF'],
          [
            ['centro:ADM', 20],
            ['obra:X', 80],
          ],
        ),
        seg(
          2,
          ['ADM'],
          [
            ['centro:INF', 10],
            ['obra:Y', 90],
          ],
        ),
      ],
    });
    // Solución exacta de las ecuaciones: INF = 10000 + 0,1·ADM,
    // ADM = 5000 + 0,2·INF → INF ≈ 10714,29; ADM ≈ 7142,86.
    expect(r.imputadoObras).toBe(15000);
    expect(r.pendienteEnCentros).toBe(0);
    expect(r.costePrimario).toBe(15000);
    const aObra = (o: string) =>
      r.porReceptor.find((x) => x.clave === `obra:${o}`)?.importe ?? 0;
    expect(Math.abs(aObra('X') - 8571.43)).toBeLessThanOrEqual(0.02);
    expect(Math.abs(aObra('Y') - 6428.57)).toBeLessThanOrEqual(0.02);
    expect(aObra('X') + aObra('Y')).toBeCloseTo(15000, 6);
    expect(r.iteraciones).toBeGreaterThan(1);
    expect(r.iteraciones).toBeLessThan(200);
    // Una línea agregada por emisor, receptor y cuenta.
    expect(r.lineas).toHaveLength(4);
  });

  it('es determinista (misma entrada, misma salida)', () => {
    const entrada = {
      tipo: 'imputacion' as const,
      cuentaImputacion: '6290',
      saldos: [
        { centroId: 'A', partidas: [{ cuenta: '621', importe: 333.33 }] },
        { centroId: 'B', partidas: [{ cuenta: '628', importe: 0.07 }] },
      ],
      segmentos: [
        seg(
          1,
          ['A'],
          [
            ['centro:B', 50],
            ['obra:X', 50],
          ],
        ),
        seg(
          2,
          ['B'],
          [
            ['centro:A', 60],
            ['obra:X', 40],
          ],
        ),
      ],
    };
    const r1 = repartoReciprocoIterativo(entrada);
    const r2 = repartoReciprocoIterativo(entrada);
    expect(r1).toEqual(r2);
    expect(r1.imputadoObras).toBe(333.4);
    expect(r1.lineas.every((l) => l.cuenta === '6290')).toBe(true);
  });

  it('cierra contra receptores finales los céntimos que rebotan', () => {
    // A → B 60 % / X 40 %; B → A 60 % / X 40 %: 1 céntimo rebota por resto mayor.
    const r = repartoReciprocoIterativo({
      tipo: 'distribucion',
      saldos: [{ centroId: 'A', partidas: [{ cuenta: '62', importe: 0.01 }] }],
      segmentos: [
        seg(
          1,
          ['A'],
          [
            ['centro:B', 60],
            ['obra:X', 40],
          ],
        ),
        seg(
          2,
          ['B'],
          [
            ['centro:A', 60],
            ['obra:X', 40],
          ],
        ),
      ],
    });
    expect(r.imputadoObras).toBe(0.01);
    expect(r.residuoCierre).toBeGreaterThan(0);
  });

  it('sin convergencia en el máximo lanza ALLOCATION_RECIPROCAL_NOT_CONVERGED', () => {
    expect(
      codigo(() =>
        repartoReciprocoIterativo({
          tipo: 'distribucion',
          maxIteraciones: 2,
          saldos: [
            { centroId: 'A', partidas: [{ cuenta: '62', importe: 1_000_000 }] },
          ],
          segmentos: [
            seg(
              1,
              ['A'],
              [
                ['centro:B', 99],
                ['obra:X', 1],
              ],
            ),
            seg(
              2,
              ['B'],
              [
                ['centro:A', 99],
                ['obra:X', 1],
              ],
            ),
          ],
        }),
      ),
    ).toBe('ALLOCATION_RECIPROCAL_NOT_CONVERGED');
  });

  it('sin saldo no genera líneas; un segmento con saldo y sin base falla', () => {
    const r = repartoReciprocoIterativo({
      tipo: 'distribucion',
      saldos: [],
      segmentos: [seg(1, ['A'], [['obra:X', 100]])],
    });
    expect(r.lineas).toEqual([]);
    expect(r.iteraciones).toBe(0);
    expect(
      codigo(() =>
        repartoReciprocoIterativo({
          tipo: 'distribucion',
          saldos: [{ centroId: 'A', partidas: [{ cuenta: '62', importe: 5 }] }],
          segmentos: [seg(1, ['A'], [['obra:X', 0]])],
        }),
      ),
    ).toBe('ALLOCATION_NO_BASE');
  });

  it('sin relaciones recíprocas coincide con la cascada de la Fase 19', () => {
    const entrada = {
      tipo: 'distribucion' as const,
      saldos: [{ centroId: 'A', partidas: [{ cuenta: '62', importe: 100 }] }],
      segmentos: [
        seg(
          1,
          ['A'],
          [
            ['centro:B', 50],
            ['obra:X', 50],
          ],
        ),
        seg(2, ['B'], [['obra:Y', 100]]),
      ],
    };
    const iterativo = repartoReciprocoIterativo(entrada);
    const cascada = repartoMultiSegmento(entrada);
    expect(iterativo.porReceptor).toEqual(cascada.porReceptor);
    expect(iterativo.imputadoObras).toBe(cascada.imputadoObras);
  });

  it('valida relaciones recíprocas y convergencia', () => {
    const s = (
      emisores: string[],
      receptores: {
        costCenterId?: string;
        projectId?: string;
        pesoPct: number;
      }[],
    ) => ({
      criterio: 'porcentaje' as const,
      emisores,
      receptores,
    });
    const reciproco = [
      s(
        [A],
        [
          { costCenterId: B, pesoPct: 20 },
          { projectId: 'X', pesoPct: 80 },
        ],
      ),
      s(
        [B],
        [
          { costCenterId: A, pesoPct: 10 },
          { projectId: 'Y', pesoPct: 90 },
        ],
      ),
    ];
    expect(erroresSegmentosReciprocos(reciproco)).toEqual([]);
    // Sin el modo recíproco, el retorno B → A sigue prohibido.
    expect(erroresSegmentosReparto(reciproco).join()).toMatch(/ya emite/);
    expect(erroresSegmentosReparto(reciproco, { reciproco: true })).toEqual([]);
    // Bucle cerrado sin salida.
    expect(
      erroresSegmentosReciprocos([
        s([A], [{ costCenterId: B, pesoPct: 100 }]),
        s([B], [{ costCenterId: A, pesoPct: 100 }]),
      ]).join(),
    ).toMatch(/receptor final/);
    // Un segmento no se reparte a sí mismo.
    expect(
      erroresSegmentosReciprocos([
        s(
          [A, B],
          [
            { costCenterId: B, pesoPct: 50 },
            { projectId: 'X', pesoPct: 50 },
          ],
        ),
      ]).join(),
    ).toMatch(/propios emisores/);
    expect(
      segmentosCicloSchema.safeParse({ segmentos: [], reciproco: true })
        .success,
    ).toBe(false);
    expect(
      segmentosCicloSchema.safeParse({
        segmentos: [],
        maxIteraciones: 5000,
      }).success,
    ).toBe(false);
  });
});

describe('presupuesto por centro y clase de coste', () => {
  const doce = (v: number) => Array.from({ length: 12 }, () => v);

  it('clase de prefijo más largo, sin contar dos veces', () => {
    expect(claseDeCuenta('6210001', ['62', '621'])).toBe('621');
    expect(claseDeCuenta('6290', ['62', '621'])).toBe('62');
    expect(claseDeCuenta('6400', ['62', '621'])).toBeNull();
  });

  it('real frente a presupuesto por clase con semáforo y diferencia con el centro', () => {
    const r = controlPresupuestoPorClase({
      clases: [
        { clase: '621', anual: 1200, mensual: Array(12).fill(null) },
        { clase: '62', anual: 2400, mensual: Array(12).fill(null) },
      ],
      realPorCuenta: [
        { cuenta: '6210', meses: doce(95) },
        { cuenta: '6290', meses: doce(100) },
        { cuenta: '6400', meses: doce(10) },
      ],
      mesHasta: 6,
      umbralAlertaPct: 90,
      presupuestoCentro: 2000,
    });
    const c621 = r.clases.find((c) => c.clase === '621')!;
    const c62 = r.clases.find((c) => c.clase === '62')!;
    expect(c621).toMatchObject({
      presupuesto: 600,
      real: 570,
      estado: 'alerta',
      cuentas: ['6210'],
    });
    expect(c62).toMatchObject({
      presupuesto: 1200,
      real: 600,
      estado: 'dentro',
      cuentas: ['6290'],
    });
    expect(r.sinClase).toEqual({ real: 60, cuentas: ['6400'] });
    expect(r.totales.presupuesto).toBe(1800);
    expect(r.totales.real).toBe(1230);
    expect(r.diferenciaConCentro).toBe(200);
  });

  it('sin presupuesto general la diferencia es null; clase excedida', () => {
    const r = controlPresupuestoPorClase({
      clases: [
        { clase: '6', anual: null, mensual: [100, ...Array(11).fill(null)] },
      ],
      realPorCuenta: [{ cuenta: '600', meses: [150, ...doce(0).slice(1)] }],
      mesHasta: 1,
    });
    expect(r.clases[0].estado).toBe('excedido');
    expect(r.clases[0].desviacion).toBe(50);
    expect(r.presupuestoCentro).toBeNull();
    expect(r.diferenciaConCentro).toBeNull();
    expect(() =>
      controlPresupuestoPorClase({
        clases: [
          { clase: '6', anual: 1, mensual: Array(12).fill(null) },
          { clase: '6', anual: 1, mensual: Array(12).fill(null) },
        ],
        realPorCuenta: [],
        mesHasta: 1,
      }),
    ).toThrow(RangeError);
  });
});
