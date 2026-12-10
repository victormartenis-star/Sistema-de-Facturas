import { describe, expect, it } from 'vitest';
import { toCents } from './dinero';
import {
  ErrorDevengoIntereses,
  asientoDevengoIntereses,
  calcularDevengoIntereses,
  controlDevengoInteresesCierre,
  devengoInteresesAnularSchema,
  devengoInteresesCreateSchema,
  devengoInteresesDtoSchema,
  exigirDevengoInteresesContabilizable,
  firmaDevengoIntereses,
  flujosInteresesPolizas,
  interesesDeNumeros,
  lineaDevengoInteresesDtoSchema,
  lineaDevengoInteresesTexto,
  numerosDispuesto,
  previsionInteresesPolizas,
  previsionInteresesQuerySchema,
  propuestaDevengoInteresesQuerySchema,
  tipoInteresMilesimas,
  tipoInteresTexto,
  validarAprobacionDevengoIntereses,
  type PolizaAlCorte,
} from './devengo-intereses-polizas';
import { liquidacionInteresesPoliza } from './fase25';

const codigo = (fn: () => unknown) => {
  try {
    fn();
  } catch (e) {
    return e instanceof ErrorDevengoIntereses ? e.code : String(e);
  }
  return null;
};

const polizaBase = (p: Partial<PolizaAlCorte> = {}): PolizaAlCorte => ({
  creditLineId: '11111111-1111-4111-8111-111111111111',
  referencia: 'POL-A',
  entidad: 'Banco Uno',
  tipoInteres: '3.600',
  inicio: '2026-01-01',
  vencimiento: '2027-12-31',
  dispuestoActual: 3_600_000n,
  movimientos: [],
  liquidadoHasta: null,
  ...p,
});

describe('tipo de interés en milésimas', () => {
  it('convierte y normaliza sin flotantes', () => {
    expect(tipoInteresMilesimas('4.25')).toBe(4250n);
    expect(tipoInteresMilesimas('0')).toBe(0n);
    expect(tipoInteresMilesimas('100.000')).toBe(100_000n);
    expect(tipoInteresTexto(4250n)).toBe('4.250');
  });
  it('rechaza negativos, > 100 %, > 3 decimales y texto', () => {
    for (const t of ['-1', '100.001', '1.2345', 'abc', '1e2'])
      expect(codigo(() => tipoInteresMilesimas(t))).toBe(
        'CREDIT_ACCRUAL_INVALID',
      );
  });
});

describe('números del dispuesto y cuota', () => {
  it('reconstruye el saldo hacia atrás con disposiciones y amortizaciones', () => {
    // Hoy 1.000 €; +400 el día 10 y −100 el día 20 → 700 / 1.100 / 1.000.
    const n = numerosDispuesto({
      dispuestoActual: 100_000n,
      movimientos: [
        { fecha: '2026-03-10', efecto: 40_000n },
        { fecha: '2026-03-20', efecto: -10_000n },
      ],
      desde: '2026-03-01',
      hasta: '2026-04-01',
    });
    expect(n).toEqual({
      numeros: 70_000n * 9n + 110_000n * 10n + 100_000n * 12n,
      dias: 31,
      negativo: false,
    });
  });
  it('un tramo reconstruido negativo no devenga y se avisa', () => {
    const n = numerosDispuesto({
      dispuestoActual: 10_000n,
      movimientos: [{ fecha: '2026-03-16', efecto: 50_000n }],
      desde: '2026-03-01',
      hasta: '2026-03-31',
    });
    expect(n).toEqual({ numeros: 10_000n * 15n, dias: 30, negativo: true });
    expect(
      codigo(() =>
        numerosDispuesto({
          dispuestoActual: 0n,
          movimientos: [],
          desde: '2026-03-02',
          hasta: '2026-03-02',
        }),
      ),
    ).toBe('CREDIT_ACCRUAL_INVALID');
  });
  it('cuota half-up al céntimo con base 360 o 365', () => {
    // 1.000 € × 1 día × 18 % / 360 = 0,50 € exactos; 0,4931… → 0,49 € (365).
    expect(interesesDeNumeros(100_000n, 18_000n, 360)).toBe(50n);
    expect(interesesDeNumeros(100_000n, 18_000n, 365)).toBe(49n);
    // 0,005 € → 0,01 € (half-up): 10 € × 1 día × 18 % / 360 = 0,5 céntimos.
    expect(interesesDeNumeros(1_000n, 18_000n, 360)).toBe(1n);
    expect(interesesDeNumeros(999n, 18_000n, 360)).toBe(0n);
  });
  it('coincide al céntimo con la liquidación de la Fase 25', () => {
    const movs = [
      { fecha: '2026-03-07', tipo: 'disposicion' as const, importe: '2500.37' },
      { fecha: '2026-03-21', tipo: 'amortizacion' as const, importe: '999.99' },
    ];
    const f25 = liquidacionInteresesPoliza({
      dispuestoActual: '12345.67',
      movimientos: movs,
      desde: '2026-03-01',
      hasta: '2026-04-01',
      tipoInteresPct: '4.375',
      base: 365,
    });
    const n = numerosDispuesto({
      dispuestoActual: toCents('12345.67'),
      movimientos: movs.map((m) => ({
        fecha: m.fecha,
        efecto:
          m.tipo === 'disposicion' ? toCents(m.importe) : -toCents(m.importe),
      })),
      desde: '2026-03-01',
      hasta: '2026-04-01',
    });
    expect(
      interesesDeNumeros(n.numeros, tipoInteresMilesimas('4.375'), 365),
    ).toBe(toCents(f25.intereses));
  });
});

describe('calcularDevengoIntereses', () => {
  it('periodo desde la última liquidación hasta el corte, ordenado por referencia', () => {
    const c = calcularDevengoIntereses({
      corte: '2026-03-31',
      base: 360,
      polizas: [
        polizaBase({
          creditLineId: '22222222-2222-4222-8222-222222222222',
          referencia: 'POL-Z',
          liquidadoHasta: '2026-03-11',
        }),
        polizaBase({ referencia: 'POL-B', tipoInteres: null }),
        polizaBase({ referencia: 'POL-C', dispuestoActual: 0n }),
        polizaBase({ referencia: 'POL-F', inicio: '2026-04-01' }),
        polizaBase({ referencia: 'POL-V', vencimiento: '2026-02-27' }),
        polizaBase({
          referencia: 'POL-M',
          inicio: '2026-03-01',
          vencimiento: '2026-03-15',
        }),
        polizaBase({ referencia: 'POL-L', liquidadoHasta: '2026-04-01' }),
      ],
    });
    expect(
      c.lineas.map((l) => [
        l.posicion,
        l.referencia,
        l.desde,
        l.hasta,
        l.dias,
        l.importe,
      ]),
    ).toEqual([
      [1, 'POL-M', '2026-03-01', '2026-03-16', 15, 360n * 15n],
      // Vencida sin liquidar: el devengo es acumulado desde la última
      // liquidación (cada mes se revierte el día 1), hasta su vencimiento.
      [2, 'POL-V', '2026-01-01', '2026-02-28', 58, 360n * 58n],
      [3, 'POL-Z', '2026-03-11', '2026-04-01', 21, 360n * 21n],
    ]);
    expect(c.total).toBe(360n * 94n);
    expect(c.polizasSinTipo).toEqual(['POL-B']);
    expect(c.polizasSinIntereses).toBe(1);
    expect(c.avisos).toEqual([]);
    expect(c.lineas[0].tipo).toBe('3.600');
  });
  it('sin líneas no es contabilizable', () => {
    const c = calcularDevengoIntereses({
      corte: '2026-03-31',
      base: 360,
      polizas: [],
    });
    expect(c).toMatchObject({ lineas: [], total: 0n });
    expect(codigo(() => exigirDevengoInteresesContabilizable(c))).toBe(
      'CREDIT_ACCRUAL_EMPTY',
    );
  });
  it('avisa del dispuesto reconstruido negativo', () => {
    const c = calcularDevengoIntereses({
      corte: '2026-03-31',
      base: 360,
      polizas: [
        polizaBase({
          inicio: '2026-03-01',
          dispuestoActual: 10_000n,
          movimientos: [{ fecha: '2026-03-16', efecto: 50_000n }],
        }),
      ],
    });
    expect(c.avisos).toEqual(['POL-A']);
  });
});

describe('firma, asiento y aprobación', () => {
  const linea = {
    creditLineId: '11111111-1111-4111-8111-111111111111',
    desde: '2026-03-01',
    hasta: '2026-04-01',
    numeros: 1000n,
    tipo: '4.25',
    importe: 1234n,
  };
  it('la firma no depende del orden ni del formato del tipo', () => {
    const otra = {
      ...linea,
      creditLineId: '22222222-2222-4222-8222-222222222222',
    };
    expect(firmaDevengoIntereses([linea, otra])).toBe(
      firmaDevengoIntereses([otra, { ...linea, tipo: '4.250' }]),
    );
    expect(firmaDevengoIntereses([linea])).not.toBe(
      firmaDevengoIntereses([{ ...linea, importe: 1235n }]),
    );
    expect(firmaDevengoIntereses([linea])).not.toBe(
      firmaDevengoIntereses([{ ...linea, desde: '2026-03-02' }]),
    );
  });
  it('asiento 6623 a 5270 por póliza, cuadrado y sin importes nulos', () => {
    const a = asientoDevengoIntereses(
      [
        { referencia: 'POL-A', entidad: 'Banco Uno', importe: 1234n },
        { referencia: 'POL-B', entidad: 'Banco Dos', importe: 0n },
        {
          referencia: 'X'.repeat(300),
          entidad: 'Banco',
          importe: 9_007_199_254_740_993n,
        },
      ],
      'Devengo 3/2026',
    );
    expect(a).toHaveLength(4);
    expect(a[0]).toEqual({
      cuenta: '6623',
      debe: '12.34',
      haber: '0.00',
      projectId: null,
      concepto: 'Devengo 3/2026 · Banco Uno POL-A',
    });
    expect(a[1]).toMatchObject({
      cuenta: '5270',
      debe: '0.00',
      haber: '12.34',
    });
    expect(a[2].debe).toBe('90071992547409.93');
    expect(a[2].concepto).toHaveLength(240);
  });
  it('aprobación: borrador, segregación y cuadre', () => {
    const ok = {
      estado: 'borrador' as const,
      preparadoPor: 'a',
      usuario: 'b',
      cuadra: true,
    };
    expect(codigo(() => validarAprobacionDevengoIntereses(ok))).toBeNull();
    expect(
      codigo(() =>
        validarAprobacionDevengoIntereses({ ...ok, estado: 'aprobado' }),
      ),
    ).toBe('CREDIT_ACCRUAL_NOT_DRAFT');
    expect(
      codigo(() => validarAprobacionDevengoIntereses({ ...ok, usuario: 'a' })),
    ).toBe('SOD_CONFLICT');
    expect(
      codigo(() => validarAprobacionDevengoIntereses({ ...ok, cuadra: false })),
    ).toBe('CREDIT_ACCRUAL_UNBALANCED');
  });
});

describe('previsionInteresesPolizas', () => {
  it('tramos por mes natural, cruce de año y corte en el vencimiento', () => {
    const r = previsionInteresesPolizas({
      desde: '2026-12-15',
      hasta: '2027-03-01',
      base: 360,
      polizas: [
        polizaBase({ vencimiento: '2027-01-09' }),
        polizaBase({ referencia: 'POL-B', tipoInteres: null }),
        polizaBase({ referencia: 'POL-C', dispuestoActual: 0n }),
      ],
    });
    expect(
      r.tramos.map((t) => [t.mes, t.desde, t.hasta, t.dias, t.importe]),
    ).toEqual([
      ['2026-12', '2026-12-15', '2027-01-01', 17, 360n * 17n],
      ['2027-01', '2027-01-01', '2027-01-10', 9, 360n * 9n],
    ]);
    expect(r.total).toBe(360n * 26n);
    expect(
      codigo(() =>
        previsionInteresesPolizas({
          desde: '2027-01-01',
          hasta: '2027-01-01',
          base: 360,
          polizas: [],
        }),
      ),
    ).toBe('CREDIT_ACCRUAL_INVALID');
  });
});

describe('contratos Zod', () => {
  it('alta, anulación y consultas estrictas', () => {
    expect(devengoInteresesCreateSchema.parse({})).toEqual({});
    expect(devengoInteresesCreateSchema.parse({ base: 365 })).toEqual({
      base: 365,
    });
    expect(devengoInteresesCreateSchema.safeParse({ base: 300 }).success).toBe(
      false,
    );
    expect(devengoInteresesCreateSchema.safeParse({ x: 1 }).success).toBe(
      false,
    );
    expect(
      devengoInteresesAnularSchema.parse({ motivo: '  Error de tipo ' }),
    ).toEqual({
      motivo: 'Error de tipo',
    });
    expect(
      devengoInteresesAnularSchema.safeParse({ motivo: ' abc ' }).success,
    ).toBe(false);
    expect(
      previsionInteresesQuerySchema.parse({ hasta: '2027-01-01', base: '365' }),
    ).toEqual({
      hasta: '2027-01-01',
      base: 365,
    });
    expect(previsionInteresesQuerySchema.safeParse({}).success).toBe(false);
    expect(
      propuestaDevengoInteresesQuerySchema.safeParse({ base: '300' }).success,
    ).toBe(false);
  });
  it('DTO: céntimos en texto sin signo ni decimales y versión positiva', () => {
    const l = lineaDevengoInteresesTexto({
      posicion: 1,
      creditLineId: '11111111-1111-4111-8111-111111111111',
      referencia: 'POL-A',
      entidad: 'Banco Uno',
      desde: '2026-03-01',
      hasta: '2026-04-01',
      dias: 31,
      numeros: 9_007_199_254_740_993n,
      tipo: '3.600',
      importe: 11_160n,
    });
    expect(lineaDevengoInteresesDtoSchema.parse(l)).toMatchObject({
      numeros: '9007199254740993',
      importeCentimos: '11160',
      cuenta: '6623',
      contrapartida: '5270',
    });
    const dto = {
      id: '11111111-1111-4111-8111-111111111111',
      ejercicio: 2026,
      mes: 3,
      estado: 'borrador',
      fechaCorte: '2026-03-31',
      fechaReversion: '2026-04-01',
      base: 360,
      totalCentimos: '11160',
      lineas: [l],
      preparadoPor: '11111111-1111-4111-8111-111111111111',
      aprobadoPor: null,
      aprobadoEn: null,
      asientoId: null,
      asientoReversionId: null,
      motivoAnulacion: null,
      version: 1,
    };
    expect(devengoInteresesDtoSchema.safeParse(dto).success).toBe(true);
    for (const cambio of [
      { version: 0 },
      { totalCentimos: '-1' },
      { totalCentimos: '1.5' },
    ])
      expect(
        devengoInteresesDtoSchema.safeParse({ ...dto, ...cambio }).success,
      ).toBe(false);
  });
});

describe('Fase 38.2 · flujosInteresesPolizas', () => {
  it('lo devengado sin liquidar se paga a fin del primer mes con lo previsto', () => {
    // Liquidado hasta el 11/12; desde el 15/12: 4 días pendientes + 17 futuros
    // en diciembre (fin de mes 31/12), enero completo (31/01) y febrero cae
    // después del horizonte (28/02 > 15/02) y queda fuera.
    const r = flujosInteresesPolizas({
      desde: '2026-12-15',
      hasta: '2027-02-15',
      base: 360,
      polizas: [
        polizaBase({ liquidadoHasta: '2026-12-11' }),
        polizaBase({ referencia: 'POL-B', tipoInteres: null }),
      ],
    });
    expect(r.flujos.map((f) => [f.fecha, f.importe, f.pendiente])).toEqual([
      ['2026-12-31', 360n * 21n, 360n * 4n],
      ['2027-01-31', 360n * 31n, 0n],
    ]);
    expect(r.total).toBe(360n * 52n);
  });
  it('corta en el vencimiento y cobra el día 1 lo de una póliza ya vencida', () => {
    const r = flujosInteresesPolizas({
      desde: '2026-12-15',
      hasta: '2027-03-31',
      base: 360,
      polizas: [
        polizaBase({ vencimiento: '2027-01-09', liquidadoHasta: '2026-12-15' }),
        polizaBase({
          creditLineId: '22222222-2222-4222-8222-222222222222',
          referencia: 'POL-V',
          vencimiento: '2026-12-09',
          liquidadoHasta: '2026-12-01',
        }),
      ],
    });
    expect(
      r.flujos.map((f) => [f.referencia, f.fecha, f.importe, f.pendiente]),
    ).toEqual([
      ['POL-V', '2026-12-15', 360n * 9n, 360n * 9n],
      ['POL-A', '2026-12-31', 360n * 17n, 0n],
      ['POL-A', '2027-01-09', 360n * 9n, 0n],
    ]);
    expect(
      codigo(() =>
        flujosInteresesPolizas({
          desde: '2027-01-02',
          hasta: '2027-01-01',
          base: 360,
          polizas: [],
        }),
      ),
    ).toBe('CREDIT_ACCRUAL_INVALID');
  });
});

describe('Fase 38.2 · controlDevengoInteresesCierre', () => {
  const linea = calcularDevengoIntereses({
    corte: '2026-03-31',
    base: 360,
    polizas: [polizaBase({ liquidadoHasta: '2026-03-01' })],
  });
  it('pendiente con intereses sin devengar; ok si aprobado o sin intereses', () => {
    expect(
      controlDevengoInteresesCierre({ calculo: linea, aprobado: null }),
    ).toEqual({
      estado: 'pendiente',
      detalle: '1 póliza(s) con intereses sin devengar',
      incidencias: 1,
      importe: 360n * 31n,
    });
    expect(
      controlDevengoInteresesCierre({
        calculo: linea,
        aprobado: { total: 11_160n },
      }),
    ).toMatchObject({
      estado: 'ok',
      detalle: 'Devengo de intereses aprobado (111.60 €)',
      importe: null,
    });
    expect(
      controlDevengoInteresesCierre({
        calculo: { lineas: [], total: 0n, polizasSinTipo: ['POL-B'] },
        aprobado: null,
      }),
    ).toMatchObject({
      estado: 'ok',
      detalle:
        'Sin intereses de pólizas que devengar · sin tipo pactado: POL-B',
    });
  });
});
