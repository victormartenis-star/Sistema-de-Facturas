import { describe, expect, it } from 'vitest';
import { asientoDesdeFactura } from './contabilidad';
import {
  errorImputacionFactura,
  erroresSegmentosReparto,
  evaluarPresupuesto,
  planReimputacionCentros,
  presupuestoMensual,
  repartoMultiSegmento,
} from './controlling-avanzado';

const C1 = 'c1';
const C2 = 'c2';

describe('centro de coste en facturas de compra', () => {
  it('solo en compras y nunca junto a la obra', () => {
    expect(
      errorImputacionFactura('compra', [
        { projectId: 'p', costCenterId: null },
        { projectId: null, costCenterId: C1 },
      ]),
    ).toBeNull();
    expect(
      errorImputacionFactura('venta', [{ projectId: null, costCenterId: C1 }])
        ?.codigo,
    ).toBe('COST_CENTER_INVOICE_KIND_INVALID');
    expect(
      errorImputacionFactura('compra', [
        { projectId: null },
        { projectId: 'p', costCenterId: C1 },
      ]),
    ).toMatchObject({ codigo: 'COST_CENTER_PROJECT_CONFLICT', linea: 1 });
  });

  it('el asiento lleva el centro en el gasto sin duplicar la base', () => {
    const lineas = asientoDesdeFactura({
      kind: 'compra',
      invoiceNumber: 'F1',
      contactName: 'Proveedor',
      baseAmount: '200.00',
      vatAmount: '42.00',
      totalAmount: '242.00',
      retentionAmount: '0.00',
      esSubcontrata: false,
      lineas: [
        { baseAmount: '100.00', projectId: null, costCenterId: C1 },
        { baseAmount: '50.00', projectId: 'P' },
        { baseAmount: '30.00', projectId: null, costCenterId: null },
        { baseAmount: '20.00', projectId: null, costCenterId: C1 },
      ],
    });
    const gasto = lineas.filter((l) => l.cuenta === '6000');
    expect(
      gasto.map((l) => [l.debe, l.projectId, l.costCenterId ?? null]),
    ).toEqual([
      ['120.00', null, C1],
      ['50.00', 'P', null],
      ['30.00', null, null],
    ]);
    const suma = gasto.reduce(
      (s, l) => s + Math.round(Number(l.debe) * 100),
      0,
    );
    expect(suma).toBe(20_000);
  });

  it('en ventas el centro se ignora (el ingreso va por obra)', () => {
    const lineas = asientoDesdeFactura({
      kind: 'venta',
      invoiceNumber: 'V1',
      contactName: 'Cliente',
      baseAmount: '100.00',
      vatAmount: '21.00',
      totalAmount: '121.00',
      retentionAmount: '0.00',
      esSubcontrata: false,
      lineas: [{ baseAmount: '100.00', projectId: null, costCenterId: C1 }],
    });
    expect(lineas.some((l) => l.costCenterId)).toBe(false);
  });

  it('plan de reimputación: traslados por par e ignora lo que no cambia', () => {
    const actuales = [
      { id: 'L1', projectId: null, costCenterId: C1, baseAmount: '100.00' },
      { id: 'L2', projectId: null, costCenterId: null, baseAmount: 50 },
      { id: 'L3', projectId: 'P', costCenterId: null, baseAmount: 30 },
    ];
    const plan = planReimputacionCentros(actuales, [
      { lineaId: 'L1', costCenterId: C2 },
      { lineaId: 'L2', costCenterId: C2 },
      { lineaId: 'L3', costCenterId: null },
    ]);
    expect(plan.cambios.map((c) => [c.lineaId, c.antes, c.despues])).toEqual([
      ['L1', C1, C2],
      ['L2', null, C2],
    ]);
    expect(plan.traslados).toEqual([
      { desde: C1, hacia: C2, importe: 100 },
      { desde: null, hacia: C2, importe: 50 },
    ]);
    expect(plan.total).toBe(150);
    expect(() =>
      planReimputacionCentros(actuales, [{ lineaId: 'L3', costCenterId: C1 }]),
    ).toThrow(
      expect.objectContaining({ codigo: 'COST_CENTER_PROJECT_CONFLICT' }),
    );
    expect(() =>
      planReimputacionCentros(actuales, [{ lineaId: 'X', costCenterId: C1 }]),
    ).toThrow(expect.objectContaining({ codigo: 'INVOICE_LINE_NOT_FOUND' }));
  });
});

describe('reparto multi-segmento', () => {
  const saldos = [
    {
      centroId: 'A',
      partidas: [
        { cuenta: '6210', importe: '1000.00' },
        { cuenta: '6290', importe: '0.01' },
      ],
    },
    { centroId: 'B', partidas: [{ cuenta: '6400', importe: 333.33 }] },
  ];
  const segmentos = [
    {
      seq: 1,
      emisores: ['A'],
      receptores: [
        { clave: 'centro:B', peso: 50 },
        { clave: 'obra:O1', peso: 50 },
      ],
    },
    {
      seq: 2,
      emisores: ['B'],
      receptores: [
        { clave: 'obra:O1', peso: 1 },
        { clave: 'obra:O2', peso: 2 },
      ],
    },
  ];
  const porObra = (
    lineas: { receptor: string; importe: number }[],
    clave: string,
  ) =>
    lineas
      .filter((l) => l.receptor === clave)
      .reduce((s, l) => s + Math.round(l.importe * 100), 0);

  it('distribución en cascada: lo que llega a B lo reparte el segmento 2, al céntimo', () => {
    const r = repartoMultiSegmento({ tipo: 'distribucion', saldos, segmentos });
    expect(porObra(r.lineas, 'obra:O1')).toBe(77_778);
    expect(porObra(r.lineas, 'obra:O2')).toBe(55_556);
    expect(r.imputadoObras).toBe(1333.34);
    expect(r.pendienteEnCentros).toBe(0);
    expect(r.porSegmento.map((s) => [s.seq, s.total, s.sinSaldo])).toEqual([
      [1, 1000.01, false],
      [2, 833.34, false],
    ]);
    expect(r.totalRepartido).toBe(1833.35);
    // La distribución conserva la cuenta de gasto original.
    expect(
      r.lineas
        .filter((l) => l.segmento === 2)
        .map((l) => l.cuenta)
        .sort(),
    ).toEqual(['6210', '6210', '6290', '6290', '6400', '6400']);
  });

  it('imputación con cuenta secundaria y mismo total final', () => {
    const r = repartoMultiSegmento({
      tipo: 'imputacion',
      cuentaImputacion: '6990',
      saldos,
      segmentos,
    });
    expect(new Set(r.lineas.map((l) => l.cuenta))).toEqual(new Set(['6990']));
    expect(porObra(r.lineas, 'obra:O1')).toBe(50_000 + 27_778);
    expect(porObra(r.lineas, 'obra:O2')).toBe(55_556);
    expect(r.imputadoObras).toBe(1333.34);
  });

  it('segmento sin saldo no genera líneas; con saldo y sin base, error con código', () => {
    const r = repartoMultiSegmento({
      tipo: 'distribucion',
      saldos,
      segmentos: [
        ...segmentos,
        {
          seq: 3,
          emisores: ['Z'],
          receptores: [{ clave: 'obra:O3', peso: 1 }],
        },
      ],
    });
    expect(r.porSegmento[2]).toMatchObject({
      seq: 3,
      sinSaldo: true,
      total: 0,
    });
    expect(() =>
      repartoMultiSegmento({
        tipo: 'distribucion',
        saldos,
        segmentos: [
          {
            seq: 1,
            emisores: ['A'],
            receptores: [{ clave: 'obra:O1', peso: 0 }],
          },
        ],
      }),
    ).toThrow(expect.objectContaining({ codigo: 'ALLOCATION_NO_BASE' }));
  });

  it('no muta las entradas', () => {
    const copia = JSON.stringify({ saldos, segmentos });
    repartoMultiSegmento({ tipo: 'distribucion', saldos, segmentos });
    expect(JSON.stringify({ saldos, segmentos })).toBe(copia);
  });

  it('reglas de segmentos: emisor único, sin retorno y pesos', () => {
    const base = {
      criterio: 'porcentaje' as const,
      emisores: ['A'],
      receptores: [
        { costCenterId: 'B', pesoPct: 50 },
        { projectId: 'O1', pesoPct: 50 },
      ],
    };
    expect(
      erroresSegmentosReparto([
        base,
        {
          criterio: 'presupuesto',
          emisores: ['B'],
          receptores: [{ projectId: 'O1' }],
        },
      ]),
    ).toEqual([]);
    expect(
      erroresSegmentosReparto([
        base,
        {
          criterio: 'porcentaje',
          emisores: ['B'],
          receptores: [{ costCenterId: 'A', pesoPct: 100 }],
        },
      ]),
    ).toEqual([
      'Segmento 2: reparte a un centro que ya emite en el segmento 1',
    ]);
    expect(
      erroresSegmentosReparto([
        base,
        {
          criterio: 'porcentaje',
          emisores: ['A'],
          receptores: [{ projectId: 'O2', pesoPct: 60 }],
        },
      ]),
    ).toEqual([
      'Segmento 2: el centro emisor ya emite en el segmento 1',
      'Segmento 2: los porcentajes deben sumar 100',
    ]);
  });
});

describe('presupuesto por centro de coste', () => {
  const nulos = Array<null>(12).fill(null);

  it('anual repartido a partes iguales entre los meses sin importe', () => {
    expect(presupuestoMensual({ anual: 1200, mensual: nulos }).meses).toEqual(
      Array(12).fill(100),
    );
    const r = presupuestoMensual({
      anual: '1000.00',
      mensual: [300, ...Array<null>(11).fill(null)],
    });
    expect(r.meses).toEqual([
      300, 63.64, 63.64, 63.64, 63.64, 63.64, 63.64, 63.64, 63.63, 63.63, 63.63,
      63.63,
    ]);
    expect(r.total).toBe(1000);
    expect(r.descuadreAnual).toBe(0);
  });

  it('meses que superan el anual: se respetan y se informa el descuadre', () => {
    const r = presupuestoMensual({
      anual: 100,
      mensual: [200, ...Array<null>(11).fill(null)],
    });
    expect(r.total).toBe(200);
    expect(r.descuadreAnual).toBe(-100);
    expect(presupuestoMensual({ anual: null, mensual: nulos }).total).toBe(0);
  });

  it('real frente a presupuesto: desviación, consumo y semáforo', () => {
    expect(evaluarPresupuesto({ presupuesto: 1000, real: 950 })).toEqual({
      presupuesto: 1000,
      real: 950,
      desviacion: -50,
      consumoPct: 95,
      estado: 'alerta',
    });
    expect(
      evaluarPresupuesto({ presupuesto: 1000, real: '1000.01' }).estado,
    ).toBe('excedido');
    expect(evaluarPresupuesto({ presupuesto: 1000, real: 500 })).toMatchObject({
      consumoPct: 50,
      estado: 'dentro',
    });
    expect(evaluarPresupuesto({ presupuesto: 0, real: 10 })).toMatchObject({
      consumoPct: null,
      estado: 'sin_presupuesto',
      desviacion: 10,
    });
  });
});
