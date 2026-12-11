import { describe, expect, it } from 'vitest';
import {
  lineaCreditoCreateSchema,
  lineaCreditoUpdateSchema,
} from './banca-electronica';
import {
  calcularDevengoIntereses,
  flujosInteresesPolizas,
  lineaDevengoInteresesDtoSchema,
  lineaDevengoInteresesTexto,
  type PolizaAlCorte,
} from './devengo-intereses-polizas';
import { movimientoPolizaSchema } from './fase25';
import {
  finPeriodoLiquidacion,
  periodicidadIntereses,
  periodicidadInteresesSchema,
  periodoLiquidacionPactado,
} from './periodicidad-polizas';

const poliza = (p: Partial<PolizaAlCorte> = {}): PolizaAlCorte => ({
  creditLineId: '11111111-1111-4111-8111-111111111111',
  referencia: 'POL-A',
  entidad: 'Banco Uno',
  tipoInteres: '3.600',
  inicio: '2026-01-01',
  vencimiento: '2027-12-31',
  // 36.000,00 € al 3,6 % / 360 = 3,60 € (360 céntimos) por día.
  dispuestoActual: 3_600_000n,
  movimientos: [],
  liquidadoHasta: null,
  ...p,
});

describe('Fase 39 · finPeriodoLiquidacion', () => {
  it.each([
    ['2026-02-10', 'mensual', '2026-02-28'],
    ['2028-02-10', 'mensual', '2028-02-29'],
    ['2026-01-01', 'trimestral', '2026-03-31'],
    ['2026-03-31', 'trimestral', '2026-03-31'],
    ['2026-04-01', 'trimestral', '2026-06-30'],
    ['2026-11-15', 'trimestral', '2026-12-31'],
    ['2026-06-30', 'semestral', '2026-06-30'],
    ['2026-07-01', 'semestral', '2026-12-31'],
    ['2026-01-15', 'anual', '2026-12-31'],
  ] as const)('%s %s → %s', (fecha, periodicidad, fin) => {
    expect(finPeriodoLiquidacion(fecha, periodicidad)).toBe(fin);
  });

  it('el vencimiento corta el periodo', () => {
    expect(
      finPeriodoLiquidacion('2026-04-10', 'trimestral', '2026-05-20'),
    ).toBe('2026-05-20');
    expect(
      finPeriodoLiquidacion('2026-04-10', 'trimestral', '2026-09-20'),
    ).toBe('2026-06-30');
  });

  it('normaliza valores desconocidos a mensual y valida el enum', () => {
    expect(periodicidadIntereses('trimestral')).toBe('trimestral');
    expect(periodicidadIntereses(null)).toBe('mensual');
    expect(periodicidadIntereses('quincenal')).toBe('mensual');
    expect(periodicidadInteresesSchema.safeParse('bimestral').success).toBe(
      false,
    );
  });
});

describe('Fase 39 · periodoLiquidacionPactado', () => {
  it('sin liquidaciones empieza en el inicio y acaba al fin del periodo natural', () => {
    expect(
      periodoLiquidacionPactado({
        inicio: '2026-02-15',
        vencimiento: '2027-12-31',
        liquidadoHasta: null,
        periodicidad: 'trimestral',
      }),
    ).toEqual({
      desde: '2026-02-15',
      hasta: '2026-04-01',
      fechaLiquidacion: '2026-03-31',
    });
  });

  it('continúa desde la última liquidación y respeta el vencimiento', () => {
    expect(
      periodoLiquidacionPactado({
        inicio: '2026-01-01',
        vencimiento: '2026-08-10',
        liquidadoHasta: '2026-07-01',
        periodicidad: 'semestral',
      }),
    ).toEqual({
      desde: '2026-07-01',
      hasta: '2026-08-11',
      fechaLiquidacion: '2026-08-10',
    });
  });

  it('liquidada hasta el vencimiento → null', () => {
    expect(
      periodoLiquidacionPactado({
        inicio: '2026-01-01',
        vencimiento: '2026-08-10',
        liquidadoHasta: '2026-08-11',
        periodicidad: 'anual',
      }),
    ).toBeNull();
  });
});

describe('Fase 39 · previsión de liquidez con periodicidad', () => {
  it('mensual (por defecto) conserva el resultado de la Fase 38.2', () => {
    const base = flujosInteresesPolizas({
      desde: '2026-12-15',
      hasta: '2027-02-15',
      base: 360,
      polizas: [poliza({ liquidadoHasta: '2026-12-11' })],
    });
    const explicita = flujosInteresesPolizas({
      desde: '2026-12-15',
      hasta: '2027-02-15',
      base: 360,
      polizas: [
        poliza({ liquidadoHasta: '2026-12-11', periodicidad: 'mensual' }),
      ],
    });
    expect(explicita).toEqual(base);
    expect(base.flujos.map((f) => [f.fecha, f.importe])).toEqual([
      ['2026-12-31', 360n * 21n],
      ['2027-01-31', 360n * 31n],
    ]);
  });

  it('trimestral: lo pendiente y los meses del trimestre se pagan juntos a fin de trimestre', () => {
    // Liquidado hasta el 01/10; desde el 15/11: pendiente 01/10–14/11 (45 días)
    // más 15/11–31/12 (47 días) → 31/12. Enero–marzo → 31/03 (90 días).
    const r = flujosInteresesPolizas({
      desde: '2026-11-15',
      hasta: '2027-03-31',
      base: 360,
      polizas: [
        poliza({ liquidadoHasta: '2026-10-01', periodicidad: 'trimestral' }),
      ],
    });
    expect(r.flujos.map((f) => [f.fecha, f.importe, f.pendiente])).toEqual([
      ['2026-12-31', 360n * 92n, 360n * 45n],
      ['2027-03-31', 360n * 90n, 0n],
    ]);
    expect(r.total).toBe(360n * 182n);
  });

  it('semestral: un pago fuera del horizonte no entra en la previsión', () => {
    const r = flujosInteresesPolizas({
      desde: '2026-07-01',
      hasta: '2026-11-30',
      base: 360,
      polizas: [
        poliza({ liquidadoHasta: '2026-07-01', periodicidad: 'semestral' }),
      ],
    });
    expect(r.flujos).toEqual([]);
    expect(r.total).toBe(0n);
  });

  it('el vencimiento liquida antes del fin del periodo', () => {
    const r = flujosInteresesPolizas({
      desde: '2026-10-01',
      hasta: '2026-12-31',
      base: 360,
      polizas: [
        poliza({
          liquidadoHasta: '2026-10-01',
          periodicidad: 'anual',
          vencimiento: '2026-11-10',
        }),
      ],
    });
    // 01/10–10/11 incluidos: 41 días, liquidados el 10/11.
    expect(r.flujos.map((f) => [f.fecha, f.importe])).toEqual([
      ['2026-11-10', 360n * 41n],
    ]);
  });
});

describe('Fase 39 · devengo con liquidación prevista', () => {
  it('el devengo trimestral acumula desde la última liquidación e informa el fin del trimestre', () => {
    const c = calcularDevengoIntereses({
      corte: '2026-11-30',
      base: 360,
      polizas: [
        poliza({ liquidadoHasta: '2026-10-01', periodicidad: 'trimestral' }),
      ],
    });
    expect(c.lineas).toHaveLength(1);
    expect(c.lineas[0]).toMatchObject({
      desde: '2026-10-01',
      hasta: '2026-12-01',
      dias: 61,
      importe: 360n * 61n,
      liquidacionPrevista: '2026-12-31',
    });
    const dto = lineaDevengoInteresesTexto(c.lineas[0]);
    expect(dto.liquidacionPrevista).toBe('2026-12-31');
    expect(lineaDevengoInteresesDtoSchema.parse(dto)).toEqual(dto);
  });

  it('sin periodicidad informa el fin de mes (compatibilidad 38.1)', () => {
    const c = calcularDevengoIntereses({
      corte: '2026-11-30',
      base: 360,
      polizas: [poliza({ liquidadoHasta: '2026-11-01' })],
    });
    expect(c.lineas[0].liquidacionPrevista).toBe('2026-11-30');
  });
});

describe('Fase 39 · contratos Zod', () => {
  it('alta y edición de póliza aceptan la periodicidad pactada', () => {
    const alta = {
      entidad: 'Banco Uno',
      referencia: 'POL-T',
      limite: 1000,
      inicio: '2026-01-01',
      vencimiento: '2027-01-01',
    };
    expect(lineaCreditoCreateSchema.parse(alta).periodicidadIntereses).toBe(
      undefined,
    );
    expect(
      lineaCreditoCreateSchema.parse({
        ...alta,
        periodicidadIntereses: 'trimestral',
      }).periodicidadIntereses,
    ).toBe('trimestral');
    expect(
      lineaCreditoCreateSchema.safeParse({
        ...alta,
        periodicidadIntereses: 'quincenal',
      }).success,
    ).toBe(false);
    expect(
      lineaCreditoUpdateSchema.safeParse({ periodicidadIntereses: 'anual' })
        .success,
    ).toBe(true);
  });

  it('liquidación del periodo pactado: sin fechas y solo en intereses', () => {
    expect(
      movimientoPolizaSchema.safeParse({
        tipo: 'intereses',
        fecha: '2026-12-01',
        periodoPactado: true,
      }).success,
    ).toBe(true);
    expect(
      movimientoPolizaSchema.safeParse({
        tipo: 'intereses',
        fecha: '2026-12-01',
        periodoPactado: true,
        periodoDesde: '2026-11-01',
        periodoHasta: '2026-12-01',
      }).success,
    ).toBe(false);
    expect(
      movimientoPolizaSchema.safeParse({
        tipo: 'comision',
        fecha: '2026-12-01',
        importe: 5,
        periodoPactado: true,
      }).success,
    ).toBe(false);
    expect(
      movimientoPolizaSchema.safeParse({
        tipo: 'intereses',
        fecha: '2026-12-01',
        periodoPactado: false,
      }).success,
    ).toBe(false);
  });
});
