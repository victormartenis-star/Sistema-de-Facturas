import { describe, expect, it } from 'vitest';
import {
  absentismoPb,
  asientoNomina,
  centesimasDeHoras,
  coberturaHorasPb,
  costeHoraReal,
  costeMedioFte,
  cuadrarNomina,
  fteMedio,
  fteMensual,
  limitesMes,
  lineaDeEntrada,
  nominaSchema,
  plantillaMediaPor,
  plantillaMediaPorCategoria,
  plantillaMes,
  ratioSsSueldos,
  variacionPb,
  ventasPorFte,
  type LineaNomina,
  type TrabajadorPlantilla,
} from './fase58';

// Cifras sintéticas.
const T = (
  o: Partial<TrabajadorPlantilla> & { id: string },
): TrabajadorPlantilla => ({
  alta: '2020-01-01',
  baja: null,
  jornadaPb: 10_000,
  categoria: 'Oficial',
  sexo: 'H',
  contrato: 'indefinido',
  centro: 'Central',
  ...o,
});
const L = (
  o: Partial<LineaNomina> & { trabajadorId: string },
): LineaNomina => ({
  devengado: 200_000n,
  ssEmpresa: 64_000n,
  otros: 0n,
  ssTrabajador: 12_700n,
  irpf: 30_000n,
  neto: 157_300n,
  horasPagadas: 16_000n,
  horasAusencia: 0n,
  ...o,
});

describe('plantilla (FTE)', () => {
  it('meses y bisiestos', () => {
    expect(limitesMes('2028-02')).toEqual({
      desde: '2028-02-01',
      hasta: '2028-02-29',
    });
    expect(limitesMes('2026-02').hasta).toBe('2026-02-28');
    expect(() => limitesMes('2026-13')).toThrow(RangeError);
  });

  it('jornada completa todo el mes es un FTE', () => {
    expect(fteMensual(T({ id: 'a' }), '2026-03')).toEqual({
      dias: 31,
      ftePb: 10_000n,
    });
  });

  it('jornada parcial y alta a mitad de mes', () => {
    // Media jornada desde el 15 de febrero de 2026 (14 de 28 días).
    expect(
      fteMensual(
        T({ id: 'a', alta: '2026-02-15', jornadaPb: 5_000 }),
        '2026-02',
      ),
    ).toEqual({ dias: 14, ftePb: 2_500n });
    // Baja el día 10 de un mes de 30: 10/30 de jornada completa.
    expect(fteMensual(T({ id: 'a', baja: '2026-04-10' }), '2026-04')).toEqual({
      dias: 10,
      ftePb: 3_333n,
    });
    expect(fteMensual(T({ id: 'a', alta: '2026-05-01' }), '2026-04')).toEqual({
      dias: 0,
      ftePb: 0n,
    });
    expect(fteMensual(T({ id: 'a', alta: null }), '2026-04')).toBeNull();
    expect(() => fteMensual(T({ id: 'a', jornadaPb: 0 }), '2026-04')).toThrow(
      RangeError,
    );
  });

  it('plantilla del mes con altas, bajas y sin fecha', () => {
    const p = plantillaMes(
      [
        T({ id: 'a' }),
        T({
          id: 'b',
          alta: '2026-04-16',
          jornadaPb: 7_500,
          sexo: 'M',
          contrato: 'temporal',
        }),
        T({ id: 'c', baja: '2026-04-15', categoria: 'Peón' }),
        T({ id: 'd', alta: null }),
        T({ id: 'e', baja: '2026-03-31' }),
      ],
      '2026-04',
    );
    expect(p.sinFecha).toBe(1);
    expect(p.filas.map((f) => f.trabajadorId)).toEqual(['a', 'b', 'c']);
    expect(p.filas[1]).toMatchObject({
      dias: 15,
      ftePb: 3_750n,
      alta: true,
      baja: false,
    });
    expect(p.filas[2]).toMatchObject({
      dias: 15,
      ftePb: 5_000n,
      alta: false,
      baja: true,
    });
    expect(p.ftePb).toBe(18_750n);
  });

  it('plantilla media por categoría y por cualquier dimensión', () => {
    const filas = [
      { categoria: 'Oficial', sexo: 'H', ftePb: 10_000n },
      { categoria: 'Oficial', sexo: 'M', ftePb: 10_000n },
      { categoria: 'Peón', sexo: 'H', ftePb: 5_000n },
    ];
    // Doce meses con estos datos en solo uno: medias anuales pequeñas.
    expect(plantillaMediaPorCategoria(filas, 12)).toEqual([
      { clave: 'Oficial', ftePb: 1_667n },
      { clave: 'Peón', ftePb: 417n },
    ]);
    expect(plantillaMediaPor(filas, (f) => f.sexo, 1)).toEqual([
      { clave: 'H', ftePb: 15_000n },
      { clave: 'M', ftePb: 10_000n },
    ]);
    expect(() => plantillaMediaPorCategoria(filas, 0)).toThrow(RangeError);
    expect(fteMedio([10_000n, 20_000n, 0n])).toBe(10_000n);
    expect(fteMedio([])).toBe(0n);
  });
});

describe('nóminas', () => {
  it('cuadra línea a línea y el asiento cuadra', () => {
    const r = cuadrarNomina([
      L({ trabajadorId: 'a' }),
      L({
        trabajadorId: 'b',
        otros: 5_000n,
        neto: 162_300n,
        horasAusencia: 800n,
      }),
    ]);
    expect(r.descuadres).toEqual([]);
    expect(r.totales).toMatchObject({
      trabajadores: 2,
      devengado: 400_000n,
      ssEmpresa: 128_000n,
      otros: 5_000n,
      neto: 319_600n,
      coste: 533_000n,
      horasPagadas: 32_000n,
      horasAusencia: 800n,
    });
    const a = asientoNomina(r.totales);
    expect(a).toEqual([
      { cuenta: '6400', debeCentimos: 400_000n, haberCentimos: 0n },
      { cuenta: '6420', debeCentimos: 128_000n, haberCentimos: 0n },
      { cuenta: '6490', debeCentimos: 5_000n, haberCentimos: 0n },
      { cuenta: '4751', debeCentimos: 0n, haberCentimos: 60_000n },
      { cuenta: '4760', debeCentimos: 0n, haberCentimos: 153_400n },
      { cuenta: '4650', debeCentimos: 0n, haberCentimos: 319_600n },
    ]);
    const suma = (k: 'debeCentimos' | 'haberCentimos') =>
      a.reduce((s, l) => s + l[k], 0n);
    expect(suma('debeCentimos')).toBe(suma('haberCentimos'));
  });

  it('una línea que no cuadra se señala y el asiento no se genera', () => {
    const r = cuadrarNomina([L({ trabajadorId: 'a', neto: 157_301n })]);
    expect(r.descuadres).toEqual([{ trabajadorId: 'a', diferencia: 1n }]);
    expect(() => asientoNomina(r.totales)).toThrow(RangeError);
  });

  it('sin IRPF ni otros gastos el asiento omite sus cuentas', () => {
    const r = cuadrarNomina([
      L({ trabajadorId: 'a', irpf: 0n, neto: 187_300n }),
    ]);
    expect(asientoNomina(r.totales).map((l) => l.cuenta)).toEqual([
      '6400',
      '6420',
      '4760',
      '4650',
    ]);
  });

  it('el contrato rechaza duplicados, ausencias imposibles y fechas fuera del mes', () => {
    const linea = {
      trabajadorId: 'a1111111-1111-4111-8111-111111111111',
      devengadoCentimos: '200000',
      ssEmpresaCentimos: '64000',
      ssTrabajadorCentimos: '12700',
      irpfCentimos: '30000',
      netoCentimos: '157300',
      horasPagadasCentesimas: '16000',
    };
    const base = {
      periodo: '2026-04',
      referencia: 'NOM-2026-04',
      lineas: [linea],
    };
    const ok = nominaSchema.parse(base);
    expect(ok.lineas[0]).toMatchObject({
      otrosCentimos: '0',
      horasAusenciaCentesimas: '0',
    });
    expect(lineaDeEntrada(ok.lineas[0]!).neto).toBe(157_300n);
    expect(
      nominaSchema.safeParse({ ...base, lineas: [linea, linea] }).success,
    ).toBe(false);
    expect(
      nominaSchema.safeParse({
        ...base,
        lineas: [{ ...linea, horasAusenciaCentesimas: '16001' }],
      }).success,
    ).toBe(false);
    expect(
      nominaSchema.safeParse({ ...base, fecha: '2026-05-01' }).success,
    ).toBe(false);
    expect(
      nominaSchema.safeParse({
        ...base,
        lineas: [{ ...linea, irpfCentimos: '1.5' }],
      }).success,
    ).toBe(false);
    expect(
      nominaSchema.safeParse({ ...base, referencia: 'con espacio' }).success,
    ).toBe(false);
    // Formato inválido: error de validación, no excepción.
    expect(
      nominaSchema.safeParse({
        ...base,
        lineas: [{ ...linea, horasPagadasCentesimas: 'oops' }],
      }).success,
    ).toBe(false);
    // Sin ningún importe de coste no hay nómina que asentar.
    const cero = {
      ...linea,
      devengadoCentimos: '0',
      ssEmpresaCentimos: '0',
      ssTrabajadorCentimos: '0',
      irpfCentimos: '0',
      netoCentimos: '0',
    };
    expect(nominaSchema.safeParse({ ...base, lineas: [cero] }).success).toBe(
      false,
    );
  });
});

describe('indicadores', () => {
  it('coste medio, ventas y resultado por FTE', () => {
    // 400.000,00 € con 9,50 FTE → 42.105,26 €.
    expect(costeMedioFte(40_000_000n, 95_000n)).toBe(4_210_526n);
    expect(ventasPorFte(250_000_000n, 95_000n)).toBe(26_315_789n);
    expect(ventasPorFte(-1_000_000n, 95_000n)).toBe(-105_263n);
    expect(costeMedioFte(1n, 0n)).toBeNull();
  });

  it('Seguridad Social sobre sueldos, coste hora, absentismo y cobertura', () => {
    expect(ratioSsSueldos(34_800n, 100_000n)).toBe(3_480n);
    expect(ratioSsSueldos(1n, 0n)).toBeNull();
    // 533.000 céntimos entre 320 h → 1.665,63 céntimos/hora.
    expect(costeHoraReal(533_000n, 32_000n)).toBe(1_666n);
    expect(absentismoPb(800n, 32_000n)).toBe(250n);
    expect(coberturaHorasPb(24_000n, 32_000n)).toBe(7_500n);
    expect(coberturaHorasPb(1n, 0n)).toBeNull();
  });

  it('variación frente al año anterior y horas de los partes', () => {
    expect(variacionPb(178n, 100n)).toBe(7_800n);
    expect(variacionPb(50n, -100n)).toBe(15_000n);
    expect(variacionPb(1n, 0n)).toBeNull();
    expect(variacionPb(null, 1n)).toBeNull();
    expect(centesimasDeHoras('8.5')).toBe(850n);
    expect(centesimasDeHoras('8')).toBe(800n);
    expect(centesimasDeHoras('0.25')).toBe(25n);
    expect(() => centesimasDeHoras('-1')).toThrow(RangeError);
  });
});
