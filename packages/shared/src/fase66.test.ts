import { describe, expect, it } from 'vitest';
import {
  ACUERDO_MARCO_TRANSITIONS,
  actualizarPrecioConIndice,
  acuerdoMarcoSchema,
  ahorroContratacion,
  bancoPreciosQuerySchema,
  concentracionProveedores,
  dependenciaProveedor,
  desviacionPrecio,
  disciplinaOfertas,
  evaluacionProveedorSchema,
  normalizarConcepto,
  precioReferencia,
  puntuacionProveedor,
  rappelDevengado,
  sumarAhorros,
} from './fase66';
import { transicion } from './maquina-estados';

describe('banco de precios', () => {
  it('solo cuenta como espacio lo que también lo es en SQL', () => {
    expect(normalizarConcepto('a\u00a0b\t\n c ')).toBe('a\u00a0b c');
  });

  it('una fecha imposible es un error de validación, no una excepción', () => {
    const r = bancoPreciosQuerySchema.safeParse({ desde: '2026-13-01' });
    expect(r.success).toBe(false);
  });

  it('unifica mayúsculas, tildes, eñes y espacios en el concepto', () => {
    expect(normalizarConcepto('  CAÑERÍA\t de   hormigón  ')).toBe(
      'caneria de hormigon',
    );
  });

  it('al actualizar el precio, medio céntimo redondea hacia arriba', () => {
    expect(actualizarPrecioConIndice(101n, 1000n, 1500n)).toBe(152n);
    expect(actualizarPrecioConIndice(101n, 1000n, 1499n)).toBe(151n);
  });

  it('rechaza un índice cero tanto en origen como en destino', () => {
    expect(() => actualizarPrecioConIndice(100n, 0n, 1000n)).toThrow(
      RangeError,
    );
    expect(() => actualizarPrecioConIndice(100n, 1000n, 0n)).toThrow(
      RangeError,
    );
  });

  it('sin precios no hay mediana ni extremos', () => {
    expect(precioReferencia([])).toEqual({
      n: 0,
      medianaCents: null,
      minimoCents: null,
      maximoCents: null,
    });
  });

  it('ordena la muestra impar y toma el precio central', () => {
    expect(precioReferencia([120n, 9n, 80n])).toEqual({
      n: 3,
      medianaCents: 80n,
      minimoCents: 9n,
      maximoCents: 120n,
    });
  });

  it('con muestra par redondea la media de los dos precios centrales', () => {
    expect(precioReferencia([103n, 8n, 200n, 100n]).medianaCents).toBe(102n);
  });

  it('la desviación conserva el signo y exige una referencia positiva', () => {
    expect(desviacionPrecio(120n, 0n)).toBeNull();
    expect(desviacionPrecio(120n, 100n)).toBe(2000);
    expect(desviacionPrecio(90n, 100n)).toBe(-1000);
  });
});

describe('ahorro de contratación', () => {
  it('adjudicar por encima del presupuesto da un ahorro negativo', () => {
    expect(ahorroContratacion(800n, 900n)).toEqual({
      presupuestoCents: 800n,
      adjudicadoCents: 900n,
      ahorroCents: -100n,
      ahorroPb: -1250,
    });
  });

  it('excluye lotes sin presupuesto y calcula el porcentaje sobre el total', () => {
    const sinPresupuesto = ahorroContratacion(null, 500n);
    expect(sinPresupuesto.ahorroCents).toBeNull();
    expect(sinPresupuesto.ahorroPb).toBeNull();
    expect(
      sumarAhorros([
        sinPresupuesto,
        ahorroContratacion(0n, 300n),
        ahorroContratacion(800n, 900n),
        ahorroContratacion(200n, 150n),
      ]),
    ).toEqual({
      presupuestoCents: 1000n,
      adjudicadoCents: 1050n,
      ahorroCents: -50n,
      ahorroPb: -500,
    });
  });
});

describe('disciplina de ofertas', () => {
  const ofertas = [
    { contactId: 'a', importeCents: 120n },
    { contactId: 'b', importeCents: 100n },
  ];

  it('dos ofertas son pocas aunque se adjudique a la más barata', () => {
    expect(
      disciplinaOfertas({ ofertas, adjudicadoCents: 100n, excepciones: [] }),
    ).toEqual({
      numeroOfertas: 2,
      masBaratoCents: 100n,
      noMasBarato: false,
      sinJustificar: ['pocas_ofertas'],
    });
  });

  it('la excepción aprobada justifica solo el incumplimiento indicado', () => {
    const lote = { ofertas, adjudicadoCents: 120n };
    expect(
      disciplinaOfertas({ ...lote, excepciones: [] }).sinJustificar,
    ).toEqual(['pocas_ofertas', 'no_mas_barato']);
    const justificado = disciplinaOfertas({
      ...lote,
      excepciones: ['no_mas_barato'],
    });
    expect(justificado.noMasBarato).toBe(true);
    expect(justificado.sinJustificar).toEqual(['pocas_ofertas']);
  });

  it('una segunda oferta del mismo proveedor no suma otro proveedor', () => {
    const lote = (contactId: string) =>
      disciplinaOfertas({
        ofertas: [...ofertas, { contactId, importeCents: 110n }],
        adjudicadoCents: 120n,
        excepciones: [],
      });
    expect(lote('a').numeroOfertas).toBe(2);
    expect(lote('a').sinJustificar).toContain('pocas_ofertas');
    expect(lote('c').sinJustificar).toEqual(['no_mas_barato']);
  });

  it('en una petición por líneas manda la mejor combinación', () => {
    const d = disciplinaOfertas({
      ofertas: [
        { contactId: 'a', importeCents: 100n },
        { contactId: 'b', importeCents: 105n },
        { contactId: 'c', importeCents: 110n },
      ],
      adjudicadoCents: 100n,
      masBaratoCents: 95n,
      excepciones: [],
    });
    expect(d.masBaratoCents).toBe(95n);
    expect(d.sinJustificar).toEqual(['no_mas_barato']);
  });
});

describe('evaluación del proveedor', () => {
  it('reparte el peso de postventa entre los criterios con nota', () => {
    const p = puntuacionProveedor({
      calidad: 100,
      plazo: 60,
      prl: 90,
      incidencias: 0,
      postventa: null,
    });
    expect(p.puntuacionPb).toBe(7000);
  });

  it('incluye los umbrales exactos de homologado y condicionado', () => {
    expect(puntuacionProveedor({ calidad: 70 })).toEqual({
      puntuacionPb: 7000,
      resultado: 'homologado',
      motivoVeto: null,
    });
    expect(puntuacionProveedor({ prl: 50 })).toEqual({
      puntuacionPb: 5000,
      resultado: 'condicionado',
      motivoVeto: null,
    });
    expect(puntuacionProveedor({ calidad: 49 }).resultado).toBe('vetado');
  });

  it('PRL por debajo de 50 veta aunque la media supere los 7000 pb', () => {
    expect(puntuacionProveedor({ calidad: 100, prl: 49 })).toEqual({
      puntuacionPb: 7960,
      resultado: 'vetado',
      motivoVeto: 'prl',
    });
  });

  it('rechaza la evaluación sin notas o con una nota superior a 100', () => {
    expect(() => puntuacionProveedor({})).toThrow(RangeError);
    expect(() => puntuacionProveedor({ calidad: 101 })).toThrow(RangeError);
  });
});

describe('dependencia y concentración de proveedores', () => {
  it('la dependencia se mide sobre la facturación conocida y positiva', () => {
    expect(dependenciaProveedor(2n, 3n)).toBe(6667);
    expect(dependenciaProveedor(2n, null)).toBeNull();
    expect(dependenciaProveedor(2n, 0n)).toBeNull();
  });

  it('agrupa, ordena por importe y desempata por proveedor antes de limitar', () => {
    const c = concentracionProveedores(
      [
        { contactId: 'c', importeCents: 25n },
        { contactId: 'b', importeCents: 20n },
        { contactId: 'a', importeCents: 25n },
        { contactId: 'b', importeCents: 30n },
      ],
      2,
    );
    expect(c.totalCents).toBe(100n);
    expect(c.proveedores).toBe(3);
    expect(c.top10Pb).toBe(10_000);
    expect(
      c.top.map((p) => [p.contactId, p.importeCents, p.cuotaPb, p.acumuladoPb]),
    ).toEqual([
      ['b', 50n, 5000, 5000],
      ['a', 25n, 2500, 7500],
    ]);
  });

  it('el HHI pasa de 10000 a 5000 al repartir las compras a partes iguales', () => {
    const a = { contactId: 'a', importeCents: 300n };
    const b = { contactId: 'b', importeCents: 300n };
    expect(concentracionProveedores([a]).hhi).toBe(10_000);
    expect(concentracionProveedores([a, b]).hhi).toBe(5000);
  });

  it('con total cero no hay cuotas ni concentración', () => {
    expect(
      concentracionProveedores([{ contactId: 'a', importeCents: 0n }]),
    ).toEqual({
      totalCents: 0n,
      proveedores: 0,
      top: [],
      top10Pb: 0,
      hhi: 0,
    });
  });
});

describe('rappel devengado con tramos desordenados', () => {
  const tramos = [
    { desdeCentimos: '5000', pb: 300 },
    { desdeCentimos: '1000', pb: 100 },
    { desdeCentimos: '2000', pb: 200 },
  ];

  it('antes del primer tramo indica cuánto falta y no devenga nada', () => {
    expect(rappelDevengado(999n, tramos)).toEqual({
      volumenCents: 999n,
      pb: 0,
      rappelCents: 0n,
      siguiente: { desdeCents: 1000n, pb: 100, faltaCents: 1n },
    });
  });

  it('aplica el tramo intermedio a todo el volumen e indica el siguiente', () => {
    expect(rappelDevengado(3200n, tramos)).toEqual({
      volumenCents: 3200n,
      pb: 200,
      rappelCents: 64n,
      siguiente: { desdeCents: 5000n, pb: 300, faltaCents: 1800n },
    });
  });

  it('al alcanzar el último tramo ya no hay siguiente', () => {
    expect(rappelDevengado(5000n, tramos)).toEqual({
      volumenCents: 5000n,
      pb: 300,
      rappelCents: 150n,
      siguiente: null,
    });
  });
});

describe('contratos y estados', () => {
  const primero = { desdeCentimos: '1000', pb: 100 };
  const segundo = { desdeCentimos: '2000', pb: 200 };
  const acuerdo = {
    codigo: 'AM-01',
    proveedorId: '12345678-1234-4234-8234-123456789abc',
    familia: 'Hormigón',
    desde: '2026-01-01',
    hasta: '2026-12-31',
    plazoPagoDias: 60,
    tramos: [primero, segundo],
  };

  it('el acuerdo admite 60 días, rechaza 61 y exige fechas ordenadas', () => {
    expect(acuerdoMarcoSchema.safeParse(acuerdo).success).toBe(true);
    expect(
      acuerdoMarcoSchema.safeParse({ ...acuerdo, plazoPagoDias: 61 }).success,
    ).toBe(false);
    expect(
      acuerdoMarcoSchema.safeParse({ ...acuerdo, hasta: '2025-12-31' }).success,
    ).toBe(false);
  });

  it('volumen y porcentaje deben crecer estrictamente en cada tramo', () => {
    for (const tramo of [
      { ...segundo, desdeCentimos: '1000' },
      { ...segundo, desdeCentimos: '900' },
      { ...segundo, pb: 100 },
      { ...segundo, pb: 90 },
    ]) {
      expect(
        acuerdoMarcoSchema.safeParse({ ...acuerdo, tramos: [primero, tramo] })
          .success,
      ).toBe(false);
    }
  });

  it('la evaluación exige alguna nota y admite el cero', () => {
    const fecha = '2026-01-01';
    expect(evaluacionProveedorSchema.safeParse({ fecha }).success).toBe(false);
    expect(
      evaluacionProveedorSchema.safeParse({ fecha, calidad: 0 }).success,
    ).toBe(true);
  });

  it('el banco de precios rechaza un intervalo invertido', () => {
    const { desde, hasta } = acuerdo;
    expect(bancoPreciosQuerySchema.safeParse({ desde, hasta }).success).toBe(
      true,
    );
    expect(
      bancoPreciosQuerySchema.safeParse({ desde: hasta, hasta: desde }).success,
    ).toBe(false);
  });

  it('el acuerdo se activa desde borrador y la cancelación es definitiva', () => {
    expect(ACUERDO_MARCO_TRANSITIONS).toEqual({
      borrador: ['vigente', 'cancelado'],
      vigente: ['cancelado'],
      cancelado: [],
    });
    expect(transicion('framework_agreement', 'borrador', 'vigente')).toBe(
      'vigente',
    );
    expect(() =>
      transicion('framework_agreement', 'cancelado', 'vigente'),
    ).toThrow();
  });
});
