import { describe, expect, it } from 'vitest';
import { toCents } from './dinero';
import {
  CUENTA_RESERVAS_CONSOLIDADAS,
  CUENTA_SOCIOS_EXTERNOS,
  consolidarEstados,
  eliminacionInversionPatrimonio,
} from './calculo';
import {
  CODIGOS_ERROR_FASE40_1,
  ErrorCadenaParticipacion,
  fraccionAPorcentaje,
  participacionMiembroDtoSchema,
  participacionesEfectivas,
  sociosExternosIndirectos,
  type MiembroCadena,
} from './participaciones-indirectas';

const A = 'A';
const B = 'B';
const C = 'C';
const D = 'D';
const m = (
  companyId: string,
  titularId: string | null,
  participacionPct: string,
  metodo: MiembroCadena['metodo'] = 'global',
): MiembroCadena => ({ companyId, titularId, participacionPct, metodo });

const codigo = (fn: () => unknown) => {
  try {
    fn();
  } catch (e) {
    return e instanceof ErrorCadenaParticipacion ? e.codigo : 'otro';
  }
  return null;
};

describe('Fase 40.1: porcentaje efectivo por cadena', () => {
  it('A → B 80 % → C 60 % → D 75 %: producto exacto y cadena', () => {
    const r = participacionesEfectivas({
      dominanteId: A,
      miembros: [
        m(A, null, '100'),
        m(D, C, '75'),
        m(C, B, '60'),
        m(B, null, '80'),
      ],
    });
    expect(fraccionAPorcentaje(r.get(B)!.efectiva)).toBe('80.000000');
    expect(fraccionAPorcentaje(r.get(C)!.efectiva)).toBe('48.000000');
    expect(fraccionAPorcentaje(r.get(D)!.efectiva)).toBe('36.000000');
    expect(r.get(D)).toMatchObject({
      nivel: 3,
      cadena: [A, B, C, D],
      titularId: C,
    });
    expect(r.get(A)!.nivel).toBe(0);
  });

  it('decimales: 33,33 % × 33,33 % sin flotantes (11,108889 %)', () => {
    const r = participacionesEfectivas({
      dominanteId: A,
      miembros: [m(B, A, '33.33'), m(C, B, '33.33')],
    });
    expect(r.get(C)!.efectiva).toEqual({
      num: 3333n * 3333n,
      den: 100_000_000n,
    });
    expect(fraccionAPorcentaje(r.get(C)!.efectiva)).toBe('11.108889');
    expect(fraccionAPorcentaje(r.get(C)!.efectiva, 2)).toBe('11.11');
  });

  it('ciclo, titular fuera del perímetro, titular no global y método indirecto', () => {
    expect(
      codigo(() =>
        participacionesEfectivas({
          dominanteId: A,
          miembros: [m(B, C, '60'), m(C, B, '60')],
        }),
      ),
    ).toBe(CODIGOS_ERROR_FASE40_1.CICLO);
    expect(
      codigo(() =>
        participacionesEfectivas({
          dominanteId: A,
          miembros: [m(C, 'X', '60')],
        }),
      ),
    ).toBe(CODIGOS_ERROR_FASE40_1.TITULAR_FUERA);
    expect(
      codigo(() =>
        participacionesEfectivas({
          dominanteId: A,
          miembros: [m(B, null, '50', 'proporcional'), m(C, B, '60')],
        }),
      ),
    ).toBe(CODIGOS_ERROR_FASE40_1.TITULAR_NO_GLOBAL);
    expect(
      codigo(() =>
        participacionesEfectivas({
          dominanteId: A,
          miembros: [m(B, null, '80'), m(C, B, '30', 'puesta_equivalencia')],
        }),
      ),
    ).toBe(CODIGOS_ERROR_FASE40_1.METODO_INDIRECTO);
  });
});

describe('Fase 40.1: socios externos indirectos', () => {
  // C: PN adquisición 10.000, PN cierre 15.000; B tiene el 60 %, efectivo 48 %.
  const elim = eliminacionInversionPatrimonio({
    companyId: C,
    metodo: 'global',
    participacionPct: '60',
    costeInversion: '7000',
    cuentaInversion: '2403',
    patrimonioAdquisicion: '10000',
    patrimonioCierre: '15000',
    resultadoPeriodo: '0',
    adquisicionEnPeriodo: false,
  });

  it('directos 40 % por la eliminación + indirectos 12 % = 52 % de la variación', () => {
    expect(elim.sociosExternosAdquisicion).toBe(4000);
    expect(elim.sociosExternosPosteriores).toBe(2000);
    expect(elim.fondoComercio).toBe(1000);
    const r = sociosExternosIndirectos({
      companyId: C,
      nombre: 'Nieta',
      efectiva: { num: 48n, den: 100n },
      patrimonioAdquisicion: '10000',
      patrimonioCierre: '15000',
      sociosExternosPosteriores: elim.sociosExternosPosteriores,
    });
    expect(r.variacionCentimos).toBe(500_000n);
    expect(r.totalPosterioresCentimos).toBe(260_000n);
    expect(r.indirectosCentimos).toBe(60_000n);
    expect(r.ajuste!.lineas).toEqual([
      { cuenta: CUENTA_RESERVAS_CONSOLIDADAS, debe: '600.00', haber: '0.00' },
      { cuenta: CUENTA_SOCIOS_EXTERNOS, debe: '0.00', haber: '600.00' },
    ]);
  });

  it('variación negativa invierte el asiento; sin diferencia no hay ajuste', () => {
    const neg = sociosExternosIndirectos({
      companyId: C,
      efectiva: { num: 48n, den: 100n },
      patrimonioAdquisicion: '10000',
      patrimonioCierre: '9000',
      sociosExternosPosteriores: '-400',
    });
    expect(neg.indirectosCentimos).toBe(-12_000n);
    expect(neg.ajuste!.lineas[0]).toEqual({
      cuenta: CUENTA_RESERVAS_CONSOLIDADAS,
      debe: '0.00',
      haber: '120.00',
    });
    const directa = sociosExternosIndirectos({
      companyId: B,
      efectiva: { num: 80n, den: 100n },
      patrimonioAdquisicion: '10000',
      patrimonioCierre: '15000',
      sociosExternosPosteriores: '1000',
    });
    expect(directa.ajuste).toBeNull();
    expect(() =>
      sociosExternosIndirectos({
        companyId: C,
        efectiva: { num: 2n, den: 1n },
        patrimonioAdquisicion: '0',
        patrimonioCierre: '0',
        sociosExternosPosteriores: '0',
      }),
    ).toThrow(RangeError);
  });

  it('redondeo: el total es round((1 − efectiva) × variación) al céntimo', () => {
    const ef = { num: 3333n * 3333n, den: 100_000_000n };
    const directos = eliminacionInversionPatrimonio({
      companyId: C,
      metodo: 'global',
      participacionPct: '33.33',
      costeInversion: '0',
      cuentaInversion: '2403',
      patrimonioAdquisicion: '1000.01',
      patrimonioCierre: '1234.57',
      resultadoPeriodo: '0',
      adquisicionEnPeriodo: false,
    }).sociosExternosPosteriores;
    const r = sociosExternosIndirectos({
      companyId: C,
      efectiva: ef,
      patrimonioAdquisicion: '1000.01',
      patrimonioCierre: '1234.57',
      sociosExternosPosteriores: directos,
    });
    // 23.456 céntimos × (1 − 0,11108889) = 20.850,25… → 20.850
    expect(r.totalPosterioresCentimos).toBe(20_850n);
    expect(r.indirectosCentimos + toCents(directos)).toBe(20_850n);
  });
});

describe('Fase 40.1: consolidarEstados con participación efectiva', () => {
  it('los socios externos del resultado usan el 52 % y no el 40 % directo', () => {
    const saldos = [
      { codigo: '5720', nombre: 'Bancos', saldoDeudor: '1000.00' },
      { codigo: '1000', nombre: 'Capital', saldoDeudor: '-800.00' },
      { codigo: '7050', nombre: 'Ventas', saldoDeudor: '-200.00' },
    ];
    const base = {
      companyId: C,
      nombre: 'Nieta',
      metodo: 'global' as const,
      participacionPct: '60',
      saldos,
    };
    const directo = consolidarEstados({ sociedades: [base], ajustes: [] });
    const efectivo = consolidarEstados({
      sociedades: [{ ...base, participacionEfectiva: { num: 48n, den: 100n } }],
      ajustes: [],
    });
    expect(directo.sociosExternos.resultado).toBe(80);
    expect(efectivo.sociosExternos).toMatchObject({
      patrimonio: 416,
      resultado: 104,
    });
    expect(efectivo.resultadoAtribuidoDominante).toBe(96);
  });
});

describe('Fase 40.1: contrato', () => {
  it('estricto, céntimos en texto y versión entera positiva', () => {
    const dto = {
      companyId: '11111111-1111-4111-8111-111111111111',
      nombre: 'Nieta',
      titularCompanyId: '22222222-2222-4222-8222-222222222222',
      titularNombre: 'Filial',
      nivel: 2,
      cadena: [
        '33333333-3333-4333-8333-333333333333',
        '22222222-2222-4222-8222-222222222222',
        '11111111-1111-4111-8111-111111111111',
      ],
      metodo: 'global',
      participacionDirectaPct: '60.00',
      participacionEfectivaPct: '48.000000',
      sociosExternosPct: '52.000000',
      version: 1,
    };
    expect(participacionMiembroDtoSchema.parse(dto)).toEqual(dto);
    expect(() =>
      participacionMiembroDtoSchema.parse({ ...dto, extra: 1 }),
    ).toThrow();
    expect(() =>
      participacionMiembroDtoSchema.parse({ ...dto, version: 0 }),
    ).toThrow();
    expect(() =>
      participacionMiembroDtoSchema.parse({
        ...dto,
        participacionEfectivaPct: '48',
      }),
    ).toThrow();
  });
});
