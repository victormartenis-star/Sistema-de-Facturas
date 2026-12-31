import { describe, expect, it } from 'vitest';
import {
  actualizarPosicionSchema,
  cierreFinancieroSchema,
  colocacionSchema,
  conciliarCirbe,
  costeEfectivoCuadro,
  costeEfectivoLinea,
  cuadroPrestamo,
  cuentaColocacion,
  evaluarCovenant,
  fraccionCovenant,
  holguraCovenant,
  interesesDevengadosCuadro,
  liquidarColocacionSchema,
  normalizarEntidad,
  posicionBancariaSchema,
  reclasificacionCortoPlazo,
  rendimientoColocacion,
  repartoPlazos,
  type MagnitudesCovenant,
} from './fase71';

// Cifras y nombres sintéticos (ninguno de DINTEL ni de FIX).
const prestamo = {
  principal: 12_000_000n,
  tipoPb: 600,
  plazoMeses: 24,
  fechaPrimeraCuota: '2026-02-10',
};

describe('cuadroPrestamo y su reparto por plazos', () => {
  const k = cuadroPrestamo(prestamo);

  it('amortiza exactamente el principal y no deja opción de compra', () => {
    expect(k.filas).toHaveLength(24);
    expect(k.filas.reduce((s, f) => s + f.capital, 0n)).toBe(12_000_000n);
    expect(k.filas.at(-1)!.pendiente).toBe(0n);
    // 120 000 € al 6 % en 24 meses: cuota de 5 318,47 €.
    expect(k.cuota).toBe(531_847n);
    expect(k.filas[0]!.intereses).toBe(60_000n);
  });

  it('corto = lo que vence en doce meses; corto + largo = capital vivo', () => {
    const r = repartoPlazos(k.filas, '2026-12-31');
    const vivo = k.filas[10]!.pendiente;
    expect(r.vivo).toBe(vivo);
    expect(r.corto).toBe(
      k.filas.slice(11, 23).reduce((s, f) => s + f.capital, 0n),
    );
    expect(r.largo).toBe(k.filas[23]!.capital);
    expect(repartoPlazos(k.filas, '2030-01-01')).toEqual({
      vivo: 0n,
      corto: 0n,
      largo: 0n,
    });
  });

  it('intereses devengados y no vencidos por días de la cuota siguiente', () => {
    const cuota = k.filas[11]!; // 10-01-2027; anterior, 10-12-2026
    expect(interesesDevengadosCuadro(k.filas, '2026-12-31')).toBe(
      (cuota.intereses * 21n * 2n + 31n) / 62n,
    );
    expect(interesesDevengadosCuadro(k.filas, '2026-12-10')).toBe(0n);
    // Primera cuota: se devenga desde un mes antes, nunca antes de eso.
    expect(interesesDevengadosCuadro(k.filas, '2026-01-10')).toBe(0n);
    expect(interesesDevengadosCuadro(k.filas, '2025-12-31')).toBe(0n);
    expect(interesesDevengadosCuadro(k.filas, '2026-01-11')).toBe(1_935n);
    expect(interesesDevengadosCuadro(k.filas, '2029-01-01')).toBe(0n);
    // Firmado el 25 de enero: seis de los dieciséis días hasta la cuota.
    expect(interesesDevengadosCuadro(k.filas, '2026-01-31', '2026-01-25')).toBe(
      22_500n,
    );
    expect(interesesDevengadosCuadro(k.filas, '2026-01-20', '2026-01-25')).toBe(
      0n,
    );
  });
});

describe('reclasificacionCortoPlazo', () => {
  it('traspasa la diferencia a corto o de vuelta a largo', () => {
    expect(
      reclasificacionCortoPlazo(
        { corto: 60n, largo: 40n },
        { corto: 10n, largo: 90n },
      ),
    ).toEqual({ diferencia: 0n, cuadra: true, traspaso: 50n });
    expect(
      reclasificacionCortoPlazo(
        { corto: 60n, largo: 40n },
        { corto: 100n, largo: 0n },
      ).traspaso,
    ).toBe(-40n);
  });
  it('sin cuadre con el mayor no propone traspaso', () => {
    expect(
      reclasificacionCortoPlazo(
        { corto: 60n, largo: 40n },
        { corto: 0n, largo: 101n },
      ),
    ).toEqual({ diferencia: 1n, cuadra: false, traspaso: 0n });
  });
});

describe('coste efectivo', () => {
  const linea = {
    limite: 10_000_000n,
    dispuesto: 4_000_000n,
    tipoPb: 500,
    comisiones: { aperturaPb: 50, estudio: 10_000n, noDisposicionPb: 25 },
    inicio: '2026-01-01',
    vencimiento: '2027-01-01',
  };
  it('suma intereses, no disposición y comisiones iniciales anualizadas', () => {
    expect(costeEfectivoLinea(linea)).toEqual({
      interesesAnuales: 200_000n,
      comisionesAnuales: 75_000n, // 15 000 + 50 000 + 10 000
      costeAnual: 275_000n,
      costeEfectivoPb: 688n, // 6,875 % → 6,88 %
    });
  });
  it('a dos años reparte la apertura; sin dispuesto no hay tipo efectivo', () => {
    expect(
      costeEfectivoLinea({ ...linea, vencimiento: '2028-01-01' })
        .comisionesAnuales,
    ).toBe(45_000n);
    const libre = costeEfectivoLinea({ ...linea, dispuesto: 0n });
    expect(libre.costeEfectivoPb).toBeNull();
    expect(libre.costeAnual).toBe(85_000n);
    expect(() =>
      costeEfectivoLinea({ ...linea, vencimiento: '2026-01-01' }),
    ).toThrow('posterior');
  });
  it('un préstamo sin comisiones cuesta su tipo nominal', () => {
    const k = cuadroPrestamo(prestamo);
    const sin = { aperturaPb: 0, estudio: 0n };
    expect(costeEfectivoCuadro(prestamo.principal, k.filas, sin)).toBe(600n);
    expect(
      costeEfectivoCuadro(prestamo.principal, k.filas, {
        aperturaPb: 100,
        estudio: 0n,
      }),
    ).toBeGreaterThan(680n);
  });
});

describe('covenants', () => {
  const m: MagnitudesCovenant = {
    deudaFinanciera: 5_000n,
    efectivo: 2_000n,
    activoTotal: 20_000n,
    patrimonioNeto: 8_000n,
    activoCorriente: 9_000n,
    pasivoCorriente: 6_000n,
    ebitda: 1_000n,
    gastosFinancieros: 200n,
  };
  const evaluar = (
    metrica: Parameters<typeof fraccionCovenant>[0],
    umbral: bigint,
    cambios: Partial<MagnitudesCovenant> = {},
  ) =>
    evaluarCovenant({
      metrica,
      umbral,
      fraccion: fraccionCovenant(metrica, { ...m, ...cambios }),
    });

  it('máximo: DFN/EBITDA de 3,00 veces', () => {
    expect(evaluar('dfn_ebitda', 40_000n)).toEqual({
      resultado: 'cumple',
      valor: 30_000n,
      holguraPb: 2_500n,
    });
    expect(evaluar('dfn_ebitda', 32_000n).resultado).toBe('en_riesgo');
    // En el límite cumple sin holgura; un punto básico por debajo, incumple.
    expect(evaluar('dfn_ebitda', 30_000n)).toMatchObject({
      resultado: 'en_riesgo',
      holguraPb: 0n,
    });
    expect(evaluar('dfn_ebitda', 29_999n).resultado).toBe('incumplido');
  });

  it('compara sin redondear: un exceso inferior a un pb también incumple', () => {
    const r = evaluarCovenant({
      metrica: 'dfn_ebitda',
      umbral: 30_000n,
      fraccion: { numerador: 3_000_000_001n, denominador: 1_000_000_000n },
    });
    expect(r).toEqual({
      resultado: 'incumplido',
      valor: 30_000n,
      holguraPb: 0n,
    });
  });

  it('holgura del 10 % exacto cumple', () => {
    const p = { numerador: 9n, denominador: 1n, umbral: 100_000n };
    expect(holguraCovenant({ metrica: 'dfn_ebitda', ...p })).toBe(1_000n);
    expect(
      evaluarCovenant({
        metrica: 'dfn_ebitda',
        umbral: p.umbral,
        fraccion: p,
      }).resultado,
    ).toBe('cumple');
  });

  it('mínimos: autonomía, cobertura, liquidez y fondos propios', () => {
    expect(evaluar('autonomia', 3_000n)).toEqual({
      resultado: 'cumple',
      valor: 4_000n,
      holguraPb: 3_333n,
    });
    expect(evaluar('cobertura_intereses', 60_000n).resultado).toBe(
      'incumplido',
    );
    expect(evaluar('liquidez_general', 14_500n).resultado).toBe('en_riesgo');
    expect(evaluar('fondos_propios', 10_000n)).toEqual({
      resultado: 'incumplido',
      valor: 8_000n,
      holguraPb: -2_000n,
    });
  });

  it('denominadores nulos o negativos y falta de base', () => {
    // Caja neta sin EBITDA cumple; deuda neta sin EBITDA incumple.
    expect(
      evaluar('dfn_ebitda', 30_000n, { ebitda: -10n, efectivo: 9_000n })
        .resultado,
    ).toBe('cumple');
    expect(evaluar('dfn_ebitda', 30_000n, { ebitda: 0n }).resultado).toBe(
      'incumplido',
    );
    expect(evaluar('endeudamiento', 30_000n, { patrimonioNeto: -1n })).toEqual({
      resultado: 'incumplido',
      valor: null,
      holguraPb: null,
    });
    expect(
      evaluar('cobertura_intereses', 30_000n, { gastosFinancieros: 0n })
        .resultado,
    ).toBe('cumple');
    expect(evaluar('dfn_ebitda', 30_000n, { ebitda: null }).resultado).toBe(
      'sin_datos',
    );
    expect(() => evaluar('autonomia', 0n)).toThrow('positivo');
  });
});

describe('conciliarCirbe', () => {
  it('normaliza el nombre de la entidad', () => {
    expect(normalizarEntidad('Banco Sintético, S.A.')).toBe('banco sintetico');
    expect(normalizarEntidad('BANCO  SINTETICO SA')).toBe('banco sintetico');
    expect(normalizarEntidad('Caja Rural Ficticia S. Coop')).toBe(
      'caja rural ficticia',
    );
    expect(normalizarEntidad('Banco Salamandra')).toBe('banco salamandra');
  });

  const r = (
    entidad: string,
    dispuesto: bigint,
    disponible = 0n,
    extra: object = {},
  ) => ({
    entidad,
    clase: 'financiero' as const,
    dispuesto,
    disponible,
    ...extra,
  });

  it('casa por nombre o por código y separa los avales', () => {
    const c = conciliarCirbe(
      [
        r('Banco Uno, S.A.', 100n, 50n, { codigoEntidad: '9001' }),
        r('Banco Uno, S.A.', 20n),
        r('Banco Dos', 30n, 0n, { clase: 'avales' }),
      ],
      [
        r('B. UNO', 120n, 50n, { codigoEntidad: '9001' }),
        r('BANCO DOS SA', 30n, 0n, { clase: 'avales' }),
      ],
    );
    expect(c.cuadra).toBe(true);
    expect(c.lineas).toHaveLength(2);
  });

  it('señala lo que falta en cada lado y admite tolerancia', () => {
    const pool = [r('Banco Uno', 100n), r('Banco Tres', 7n)];
    const cirbe = [r('Banco Uno', 101n), r('Banco Cuatro', 9n)];
    const c = conciliarCirbe(pool, cirbe, 1n);
    expect(c.cuadra).toBe(false);
    expect(
      c.lineas.map((l) => [l.entidad, l.diferenciaDispuesto, l.cuadra]),
    ).toEqual([
      ['Banco Cuatro', 9n, false],
      ['Banco Tres', -7n, false],
      ['Banco Uno', 1n, true],
    ]);
    expect(() => conciliarCirbe([], [], -1n)).toThrow('tolerancia');
  });
});

describe('rendimientoColocacion', () => {
  const c = {
    principal: 10_000_000n,
    tipoPb: 250,
    inicio: '2026-01-01',
    vencimiento: '2026-07-01',
  };
  it('interés simple act/365 sin pasar del vencimiento', () => {
    // 100 000 € al 2,50 % durante 181 días: 1 239,73 €.
    expect(rendimientoColocacion(c, '2026-02-01')).toEqual({
      dias: 181,
      esperado: 123_973n,
      devengado: 21_233n,
    });
    expect(rendimientoColocacion(c, '2027-01-01').devengado).toBe(123_973n);
    expect(rendimientoColocacion(c, '2025-12-01').devengado).toBe(0n);
    expect(cuentaColocacion('letras')).toBe('5410');
    expect(cuentaColocacion('deposito')).toBe('5480');
  });
});

describe('esquemas de entrada', () => {
  const id = '0d6cf1c0-6f7a-4a53-9d0c-1c2b3a4d5e6f';
  const factoring = {
    tipo: 'factoring',
    referencia: 'FAC-1',
    entidad: 'Banco Uno',
    limiteCentimos: '100',
    dispuestoCentimos: '50',
    fechaDispuesto: '2026-01-31',
    tipoInteresPb: 400,
    fechaInicio: '2026-01-01',
    fechaVencimiento: '2027-01-01',
  };
  it('posición: enlazada sin cifras propias, préstamo e informada', () => {
    const ok = (d: object) => posicionBancariaSchema.safeParse(d).success;
    expect(ok({ tipo: 'poliza', referencia: 'P', origenId: id })).toBe(true);
    expect(
      ok({
        tipo: 'poliza',
        referencia: 'P',
        origenId: id,
        limiteCentimos: '1',
      }),
    ).toBe(false);
    expect(ok({ tipo: 'cuenta', referencia: 'P', origenId: id })).toBe(false);
    expect(ok(factoring)).toBe(true);
    expect(ok({ ...factoring, dispuestoCentimos: '101' })).toBe(false);
    expect(ok({ ...factoring, limiteCentimos: 100 })).toBe(false);
    expect(ok({ ...factoring, fechaVencimiento: '2026-01-01' })).toBe(false);
  });
  it('actualizar exige algún cambio y el dispuesto con su fecha', () => {
    const ok = (d: object) => actualizarPosicionSchema.safeParse(d).success;
    expect(ok({})).toBe(false);
    expect(ok({ dispuestoCentimos: '1' })).toBe(false);
    expect(ok({ limiteCentimos: '5' })).toBe(false);
    expect(ok({ dispuestoCentimos: '1', fechaDispuesto: '2026-01-01' })).toBe(
      true,
    );
  });
  it('cierre a fin de mes, colocación de un año y retención sin exceso', () => {
    const cierre = (fecha: string) =>
      cierreFinancieroSchema.safeParse({ fecha }).success;
    expect(cierre('2028-02-29')).toBe(true);
    expect(cierre('2028-02-28')).toBe(false);
    expect(cierre('2026-12-31')).toBe(true);
    expect(
      cierreFinancieroSchema.safeParse({
        fecha: '2026-12-31',
        grupos: ['prestamos', 'prestamos'],
      }).success,
    ).toBe(false);
    const col = (fechaVencimiento: string) =>
      colocacionSchema.safeParse({
        referencia: 'D1',
        tipo: 'deposito',
        entidad: 'Banco Uno',
        principalCentimos: '100',
        tipoInteresPb: 200,
        fechaInicio: '2026-03-01',
        fechaVencimiento,
      }).success;
    expect(col('2027-03-01')).toBe(true);
    expect(col('2027-03-02')).toBe(false);
    expect(
      liquidarColocacionSchema.safeParse({
        fecha: '2026-03-01',
        interesesCentimos: '10',
        retencionCentimos: '11',
      }).success,
    ).toBe(false);
  });
});
