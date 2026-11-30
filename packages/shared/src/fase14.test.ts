import { describe, expect, it } from 'vitest';
import {
  dividirVencimientoRetencion,
  liberacionRetencionSchema,
  planLiberacionRetenciones,
  reunirVencimientoRetencion,
} from './project-system';
import {
  formatearImporteEs,
  importeEnLetras,
  planTalonVencimientos,
  soporteImpresionTalones,
  talonCreateSchema,
} from './talones';

const A = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const B = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';

const codigo = (fn: () => unknown) => {
  try {
    fn();
  } catch (e) {
    return (e as { codigo?: string }).codigo;
  }
  return null;
};

describe('Fase 14: liberación y sustitución parcial de retenciones', () => {
  it('libera una parte del pendiente y deja el resto retenido', () => {
    const p = planLiberacionRetenciones({
      fecha: '2026-11-25',
      retenciones: [
        {
          id: A,
          pendiente: '1250.00',
          vencimiento: '2027-06-30',
          importe: 500,
        },
        { id: B, pendiente: 50, vencimiento: '2027-06-30' },
      ],
    });
    expect(p.total).toBe(550);
    expect(p.lineas).toEqual([
      {
        id: A,
        importe: 500,
        vencimientoAnterior: '2027-06-30',
        parcial: true,
        restante: 750,
      },
      {
        id: B,
        importe: 50,
        vencimientoAnterior: '2027-06-30',
        parcial: false,
        restante: 0,
      },
    ]);
  });

  it('el importe pedido igual al pendiente es una liberación entera', () => {
    const p = planLiberacionRetenciones({
      fecha: '2026-11-25',
      retenciones: [
        { id: A, pendiente: 0.3, vencimiento: '2027-01-01', importe: 0.3 },
      ],
    });
    expect(p.lineas[0]).toMatchObject({ parcial: false, restante: 0 });
  });

  it('rechaza superar el pendiente, importes no positivos y el aval insuficiente', () => {
    const r = (importe: number) => ({
      id: A,
      pendiente: 100,
      vencimiento: '2027-01-01',
      importe,
    });
    expect(
      codigo(() =>
        planLiberacionRetenciones({
          fecha: '2026-11-25',
          retenciones: [r(100.01)],
        }),
      ),
    ).toBe('PS_RELEASE_EXCEEDS_PENDING');
    expect(
      codigo(() =>
        planLiberacionRetenciones({ fecha: '2026-11-25', retenciones: [r(0)] }),
      ),
    ).toBe('PS_RELEASE_AMOUNT_INVALID');
    // El aval solo necesita cubrir la parte sustituida.
    expect(
      planLiberacionRetenciones({
        fecha: '2026-11-25',
        retenciones: [r(40)],
        aval: { saldoVivo: 100, yaSustituido: 60 },
      }).total,
    ).toBe(40);
    expect(
      codigo(() =>
        planLiberacionRetenciones({
          fecha: '2026-11-25',
          retenciones: [r(40.01)],
          aval: { saldoVivo: 100, yaSustituido: 60 },
        }),
      ),
    ).toBe('PS_GUARANTEE_INSUFFICIENT');
  });

  it('divide y reúne el vencimiento sin cambiar la suma (céntimos exactos)', () => {
    const d = dividirVencimientoRetencion({
      importe: '1250.00',
      liquidado: '0.10',
      liberar: '0.30',
    });
    expect(d).toEqual({ importeOriginal: '1249.70', importeLiberado: '0.30' });
    expect(
      reunirVencimientoRetencion({
        importeOriginal: d.importeOriginal,
        importeDividido: d.importeLiberado,
        liquidadoDividido: 0,
      }),
    ).toEqual({ importeOriginal: '1250.00' });
    expect(
      codigo(() =>
        dividirVencimientoRetencion({
          importe: 100,
          liquidado: 40,
          liberar: 60,
        }),
      ),
    ).toBe('PS_RELEASE_EXCEEDS_PENDING');
    expect(
      codigo(() =>
        reunirVencimientoRetencion({
          importeOriginal: 70,
          importeDividido: 30,
          liquidadoDividido: 0.01,
        }),
      ),
    ).toBe('PS_RELEASE_SETTLED');
  });

  it('el esquema exige que cada importe parcial sea de un vencimiento elegido', () => {
    const base = {
      tipo: 'hito' as const,
      fecha: '2026-11-25',
      vencimientoIds: [A],
      motivo: 'Recepción parcial',
    };
    expect(
      liberacionRetencionSchema.safeParse({
        ...base,
        importes: [{ vencimientoId: A, importe: 10.5 }],
      }).success,
    ).toBe(true);
    expect(
      liberacionRetencionSchema.safeParse({
        ...base,
        importes: [{ vencimientoId: B, importe: 10 }],
      }).success,
    ).toBe(false);
    expect(
      liberacionRetencionSchema.safeParse({
        ...base,
        importes: [
          { vencimientoId: A, importe: 1 },
          { vencimientoId: A, importe: 2 },
        ],
      }).success,
    ).toBe(false);
    expect(
      liberacionRetencionSchema.safeParse({ ...base, tipo: 'aval' }).success,
    ).toBe(false);
  });
});

describe('Fase 14: talón multi-vencimiento', () => {
  it('reparte el talón entre vencimientos con cuadre exacto', () => {
    expect(
      planTalonVencimientos({
        importe: 1331,
        vencimientos: [
          { id: A, pendiente: '1210.00', importe: 1210 },
          { id: B, pendiente: 500, importe: 121 },
        ],
      }),
    ).toEqual({
      total: 1331,
      lineas: [
        { id: A, importe: 1210 },
        { id: B, importe: 121 },
      ],
    });
  });

  it('rechaza descuadres, sobrepagos, repetidos e importes nulos', () => {
    const v = (id: string, importe: number, pendiente = 100) => ({
      id,
      pendiente,
      importe,
    });
    expect(
      codigo(() =>
        planTalonVencimientos({
          importe: 150,
          vencimientos: [v(A, 100), v(B, 49.99)],
        }),
      ),
    ).toBe('CHECK_ALLOCATION_MISMATCH');
    expect(
      codigo(() =>
        planTalonVencimientos({
          importe: 100.01,
          vencimientos: [v(A, 100.01)],
        }),
      ),
    ).toBe('CHECK_DUE_EXCEEDS_OUTSTANDING');
    expect(
      codigo(() =>
        planTalonVencimientos({
          importe: 20,
          vencimientos: [v(A, 10), v(A, 10)],
        }),
      ),
    ).toBe('CHECK_DUE_DUPLICATE');
    expect(
      codigo(() =>
        planTalonVencimientos({
          importe: 10,
          vencimientos: [v(A, 10), v(B, 0)],
        }),
      ),
    ).toBe('CHECK_AMOUNT_INVALID');
    expect(
      codigo(() => planTalonVencimientos({ importe: 10, vencimientos: [] })),
    ).toBe('CHECK_ALLOCATION_MISMATCH');
  });

  it('el esquema admite un vencimiento o varios, no ambos ni ninguno', () => {
    const base = {
      direccion: 'emitido' as const,
      importe: 100,
      fechaEmision: '2026-11-20',
      talonarioId: A,
    };
    expect(
      talonCreateSchema.safeParse({ ...base, vencimientoId: A }).success,
    ).toBe(true);
    expect(
      talonCreateSchema.safeParse({
        ...base,
        vencimientos: [{ vencimientoId: A, importe: 100 }],
      }).success,
    ).toBe(true);
    expect(talonCreateSchema.safeParse(base).success).toBe(false);
    expect(
      talonCreateSchema.safeParse({
        ...base,
        vencimientoId: A,
        vencimientos: [{ vencimientoId: A, importe: 100 }],
      }).success,
    ).toBe(false);
  });
});

describe('Fase 14: importe en letra y soporte de impresión', () => {
  it.each([
    ['0', 'CERO EUROS'],
    ['1', 'UN EURO'],
    ['21.01', 'VEINTIÚN EUROS CON UN CÉNTIMO'],
    ['100', 'CIEN EUROS'],
    ['101.50', 'CIENTO UN EUROS CON CINCUENTA CÉNTIMOS'],
    ['1210', 'MIL DOSCIENTOS DIEZ EUROS'],
    ['21000', 'VEINTIÚN MIL EUROS'],
    [
      '31331.99',
      'TREINTA Y UN MIL TRESCIENTOS TREINTA Y UN EUROS CON NOVENTA Y NUEVE CÉNTIMOS',
    ],
    ['1000000', 'UN MILLÓN DE EUROS'],
    ['2500001', 'DOS MILLONES QUINIENTOS MIL UN EUROS'],
    ['21000000', 'VEINTIÚN MILLONES DE EUROS'],
  ])('%s → %s', (n, texto) => {
    expect(importeEnLetras(n)).toBe(texto);
  });

  it('formato español fijo', () => {
    expect(formatearImporteEs('1234567.8')).toBe('1.234.567,80');
    expect(formatearImporteEs(0.05)).toBe('0,05');
  });

  const talon = (numero: string, importe: number, desglose = [importe]) => ({
    numero,
    fechaEmision: '2026-11-20',
    fechaPago: null,
    beneficiario: 'Ferralla; Norte "SL"',
    nif: 'B46000001',
    importe,
    concepto: null,
    vencimientos: desglose.map((d, i) => ({
      invoiceNumber: `FC-${i + 1}`,
      vencimiento: `2026-12-0${i + 1}`,
      importe: d,
    })),
  });

  it('es determinista: ordena, totaliza y escapa el CSV igual en cualquier orden', () => {
    const cuenta = { nombre: 'Banco', iban: 'ES9121000418450200051332' };
    const a = soporteImpresionTalones({
      cuenta,
      talones: [
        talon('TAL0000002', 121),
        talon('TAL0000001', 1331, [1210, 121]),
      ],
    });
    const b = soporteImpresionTalones({
      cuenta,
      talones: [
        talon('TAL0000001', 1331, [1210, 121]),
        talon('TAL0000002', 121),
      ],
    });
    expect(a).toEqual(b);
    expect(a.numeroTalones).toBe(2);
    expect(a.importeTotal).toBe(1452);
    expect(a.talones.map((t) => t.numero)).toEqual([
      'TAL0000001',
      'TAL0000002',
    ]);
    expect(a.talones[0].importeLetras).toBe(
      'MIL TRESCIENTOS TREINTA Y UN EUROS',
    );
    const filas = a.csv.split('\r\n');
    expect(filas[1]).toContain('"Ferralla; Norte ""SL"""');
    expect(filas[1]).toContain('FC-1:1.210,00|FC-2:121,00');
    expect(filas[3]).toBe('TOTAL;;;;;1.452,00;2;;');
    expect(a.csv.endsWith('\r\n')).toBe(true);
  });

  it('rechaza un desglose que no cuadra, talones repetidos o vacío', () => {
    const cuenta = { nombre: 'Banco', iban: null };
    expect(
      codigo(() =>
        soporteImpresionTalones({
          cuenta,
          talones: [talon('T1', 100, [60, 30])],
        }),
      ),
    ).toBe('CHECK_ALLOCATION_MISMATCH');
    expect(
      codigo(() =>
        soporteImpresionTalones({
          cuenta,
          talones: [talon('T1', 100), talon('T1', 100)],
        }),
      ),
    ).toBe('CHECK_PRINT_INVALID');
    expect(codigo(() => soporteImpresionTalones({ cuenta, talones: [] }))).toBe(
      'CHECK_PRINT_INVALID',
    );
  });
});
