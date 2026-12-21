import { describe, expect, it } from 'vitest';
import {
  costeEquipoQuerySchema,
  costeTotalEquipo,
  cuadroCancelado,
  cuadroLeasing,
  cuotaLeasing,
  estudioCancelacion,
  estudioCompraLeasing,
  interesesPeriodo,
  leasingSchema,
  mesesEnteros,
  previsionRevision,
  ritmoUso,
  situacionLeasing,
  sumarMeses42,
  valorActual,
  type CondicionesLeasing,
} from './fase42';

// Cifras sintéticas.
const base: CondicionesLeasing = {
  principal: 6_000_000n,
  tipoPb: 450,
  plazoMeses: 48,
  opcionCompra: 0n,
  fechaPrimeraCuota: '2026-01-15',
};

/** Fórmula francesa en coma flotante, solo como referencia del test. */
const cuotaFlotante = (c: CondicionesLeasing) => {
  const i = c.tipoPb / 120_000;
  const q = (1 + i) ** c.plazoMeses;
  return ((Number(c.principal) * q - Number(c.opcionCompra)) * i) / (q - 1);
};

describe('cuota y cuadro de leasing', () => {
  it('cuota francesa exacta al céntimo frente a la fórmula de referencia', () => {
    const c = cuotaLeasing(base);
    expect(Math.abs(Number(c) - cuotaFlotante(base))).toBeLessThanOrEqual(1);
    const conOpcion = { ...base, opcionCompra: 600_000n };
    const c2 = cuotaLeasing(conOpcion);
    expect(Math.abs(Number(c2) - cuotaFlotante(conOpcion))).toBeLessThanOrEqual(
      1,
    );
    expect(c2).toBeLessThan(c);
  });

  it('sin interés reparte el principal menos la opción', () => {
    expect(cuotaLeasing({ ...base, tipoPb: 0, opcionCompra: 600_000n })).toBe(
      112_500n,
    );
  });

  it('el cuadro amortiza todo el principal y cierra con la opción', () => {
    const k = cuadroLeasing({ ...base, opcionCompra: 600_000n });
    expect(k.filas).toHaveLength(49);
    expect(k.filas.reduce((s, f) => s + f.capital, 0n)).toBe(base.principal);
    const cuota48 = k.filas[47]!;
    expect(cuota48.pendiente).toBe(600_000n);
    expect(k.filas[48]).toMatchObject({
      tipo: 'opcion',
      fecha: cuota48.fecha,
      importe: 600_000n,
      pendiente: 0n,
    });
    expect(k.totalPagos).toBe(base.principal + k.totalIntereses);
    expect(k.filas[0]!.intereses).toBe(22_500n); // 60 000 € × 4,5 % / 12
    expect(k.filas[1]!.fecha).toBe('2026-02-15');
    expect(k.filas[47]!.fecha).toBe('2029-12-15');
  });

  it('rechaza condiciones imposibles', () => {
    expect(() =>
      cuotaLeasing({ ...base, opcionCompra: base.principal }),
    ).toThrow(/opción/);
    expect(() => cuotaLeasing({ ...base, plazoMeses: 0 })).toThrow(/plazo/);
    expect(() =>
      cuotaLeasing({ ...base, fechaPrimeraCuota: '2026-01-30' }),
    ).toThrow(/28/);
    expect(() => cuotaLeasing({ ...base, tipoPb: 1.5 })).toThrow(/tipo/);
  });
});

describe('situación e intereses', () => {
  const k = cuadroLeasing(base);

  it('separa corto y largo plazo y cuenta lo pendiente', () => {
    const s = situacionLeasing(k, base.principal, '2026-06-30');
    const pagadas = k.filas.filter((f) => f.fecha <= '2026-06-30');
    expect(pagadas).toHaveLength(6);
    expect(s.capitalVivo).toBe(pagadas[5]!.pendiente);
    expect(s.cuotasPendientes).toBe(42);
    const corto = k.filas
      .filter((f) => f.fecha > '2026-06-30' && f.fecha <= '2027-06-30')
      .reduce((a, f) => a + f.capital, 0n);
    expect(s.cortoPlazo).toBe(corto);
    expect(s.largoPlazo).toBe(s.capitalVivo - corto);
    expect(s.proximaCuota).toEqual({ fecha: '2026-07-15', importe: k.cuota });
  });

  it('antes de la primera cuota todo está vivo; al final, nada', () => {
    expect(situacionLeasing(k, base.principal, '2025-12-31').capitalVivo).toBe(
      base.principal,
    );
    const fin = situacionLeasing(k, base.principal, '2030-01-01');
    expect(fin.capitalVivo).toBe(0n);
    expect(fin.proximaCuota).toBeNull();
  });

  it('intereses del periodo: suma de las cuotas con fecha dentro', () => {
    expect(interesesPeriodo(k, '2026-01-01', '2026-01-31')).toBe(22_500n);
    expect(interesesPeriodo(k, '2026-01-01', '2029-12-31')).toBe(
      k.totalIntereses,
    );
  });
});

describe('valor actual', () => {
  it('a tasa cero es la suma de los pagos futuros', () => {
    const pagos = [
      { fecha: '2026-01-15', importe: 100n },
      { fecha: '2026-02-15', importe: 200n },
    ];
    expect(valorActual(pagos, '2026-01-15', 0)).toBe(200n);
  });

  it('descuenta por meses enteros', () => {
    // 1 000 € a 12 meses al 12 % nominal (1 % mensual): 1000 / 1,01^12.
    const va = valorActual(
      [{ fecha: '2027-01-01', importe: 100_000n }],
      '2026-01-01',
      1200,
    );
    expect(va).toBe(88_745n);
    expect(mesesEnteros('2026-01-31', '2026-02-28')).toBe(0);
    expect(mesesEnteros('2026-01-15', '2026-03-15')).toBe(2);
  });

  it('las cuotas descontadas a su propio tipo valen el principal (±céntimos)', () => {
    // Pagos el mismo día de cada mes desde un mes antes de la primera cuota.
    const k = cuadroLeasing(base);
    const va = valorActual(k.filas, '2025-12-15', base.tipoPb);
    expect(va - base.principal).toBeGreaterThanOrEqual(-50n);
    expect(va - base.principal).toBeLessThanOrEqual(50n);
  });
});

describe('comprar frente a leasing', () => {
  const leasing = { ...base, fechaPrimeraCuota: '2026-02-15' };
  const p = {
    precioContado: 6_000_000n,
    leasing,
    fecha: '2026-01-15',
    caja: { disponible: 20_000_000n, colchon: 5_000_000n },
  };

  it('con caja que rinde menos que el leasing, comprar', () => {
    const e = estudioCompraLeasing({ ...p, tasaDescuentoPb: 200 });
    expect(e.ventajaCompra).toBeGreaterThan(0n);
    expect(e.recomendacion).toBe('comprar');
    expect(e.cajaTrasCompra).toBe(14_000_000n);
  });

  it('con caja que rinde más que el leasing, leasing', () => {
    const e = estudioCompraLeasing({ ...p, tasaDescuentoPb: 800 });
    expect(e.ventajaCompra).toBeLessThan(0n);
    expect(e.recomendacion).toBe('leasing');
  });

  it('sin caja sobre el colchón, leasing aunque comprar salga más barato', () => {
    const e = estudioCompraLeasing({
      ...p,
      tasaDescuentoPb: 200,
      caja: { disponible: 10_000_000n, colchon: 5_000_000n },
    });
    expect(e.ventajaCompra).toBeGreaterThan(0n);
    expect(e.cajaSuficiente).toBe(false);
    expect(e.recomendacion).toBe('leasing');
  });
});

describe('cancelación anticipada', () => {
  const k = cuadroLeasing({ ...base, opcionCompra: 600_000n });
  const p = {
    cuadro: k,
    principal: base.principal,
    fecha: '2027-06-20',
    comisionPb: 100,
    caja: { disponible: 50_000_000n, colchon: 10_000_000n },
  };

  it('si la caja rinde menos que el leasing, cancelar ahorra', () => {
    const e = estudioCancelacion({ ...p, tasaDescuentoPb: 100 });
    const s = situacionLeasing(k, base.principal, p.fecha);
    expect(e.capitalVivo).toBe(s.capitalVivo);
    expect(e.comision).toBe((s.capitalVivo + 50n) / 100n);
    expect(e.costeCancelar).toBe(e.capitalVivo + e.comision);
    expect(e.interesesEvitados).toBe(s.interesesPendientes);
    expect(e.ahorro).toBeGreaterThan(0n);
    expect(e.recomendacion).toBe('cancelar');
  });

  it('con la caja rindiendo más que el tipo del leasing, mantener', () => {
    const e = estudioCancelacion({ ...p, tasaDescuentoPb: 900 });
    expect(e.ahorro).toBeLessThan(0n);
    expect(e.recomendacion).toBe('mantener');
  });

  it('sin caja suficiente, mantener; sin capital vivo, error', () => {
    const e = estudioCancelacion({
      ...p,
      tasaDescuentoPb: 100,
      caja: { disponible: 1_000_000n, colchon: 0n },
    });
    expect(e.cajaSuficiente).toBe(false);
    expect(e.recomendacion).toBe('mantener');
    expect(() =>
      estudioCancelacion({ ...p, fecha: '2030-01-01', tasaDescuentoPb: 100 }),
    ).toThrow(/capital vivo/);
  });
});

describe('coste total del equipo', () => {
  it('suma el TCO y los intereses y saca el coste horario con margen', () => {
    const c = costeTotalEquipo({
      amortizacion: 500_000n,
      mantenimiento: 120_000n,
      combustible: 80_000n,
      seguro: 30_000n,
      otros: 0n,
      interesesLeasing: 20_000n,
      horasCentesimas: 15_000n, // 150 h
      margenPb: 1000,
    });
    expect(c.total).toBe(750_000n);
    expect(c.costeHora).toBe(5_000n); // 50 €/h
    expect(c.tarifaConMargen).toBe(5_500n);
  });

  it('sin horas no hay coste horario; negativos, error', () => {
    const c = costeTotalEquipo({
      amortizacion: 1n,
      mantenimiento: 0n,
      combustible: 0n,
      seguro: 0n,
      otros: 0n,
      interesesLeasing: 0n,
      horasCentesimas: 0n,
      margenPb: 0,
    });
    expect(c.costeHora).toBeNull();
    expect(() =>
      costeTotalEquipo({
        amortizacion: -1n,
        mantenimiento: 0n,
        combustible: 0n,
        seguro: 0n,
        otros: 0n,
        interesesLeasing: 0n,
        horasCentesimas: 0n,
        margenPb: 0,
      }),
    ).toThrow(/negativos/);
  });
});

describe('mantenimiento predictivo', () => {
  it('ritmo de uso por día entre la primera y la última lectura', () => {
    expect(
      ritmoUso([
        { fecha: '2026-03-11', valor: 110_000n },
        { fecha: '2026-03-01', valor: 100_000n },
      ]),
    ).toBe(1_000n); // 10 h/día
    expect(ritmoUso([{ fecha: '2026-03-01', valor: 1n }])).toBeNull();
  });

  it('prevé la revisión por uso y por calendario: manda la más temprana', () => {
    const r = previsionRevision({
      hoy: '2026-03-11',
      periodicidadDias: 180,
      ultimaFecha: '2026-01-01',
      usos: [
        {
          criterio: 'horas',
          intervalo: 50_000n, // 500 h
          ultima: 80_000n,
          actual: 110_000n,
          ritmoDia: 1_000n,
        },
      ],
    });
    // Faltan 200 h a 10 h/día: 20 días.
    expect(r.criterios[0]).toMatchObject({
      restante: 20_000n,
      fechaPrevista: '2026-03-31',
    });
    expect(r.criterios[1]).toMatchObject({
      criterio: 'calendario',
      fechaPrevista: '2026-06-30',
    });
    expect(r.fechaPrevista).toBe('2026-03-31');
    expect(r.vencido).toBe(false);
  });

  it('pasado el intervalo, vencido hoy; sin ritmo, sin fecha por uso', () => {
    const r = previsionRevision({
      hoy: '2026-03-11',
      usos: [
        {
          criterio: 'km',
          intervalo: 100n,
          ultima: 0n,
          actual: 200n,
          ritmoDia: null,
        },
        {
          criterio: 'ciclos',
          intervalo: 100n,
          ultima: 0n,
          actual: 50n,
          ritmoDia: null,
        },
      ],
    });
    expect(r.vencido).toBe(true);
    expect(r.fechaPrevista).toBe('2026-03-11');
    expect(r.criterios[1]!.fechaPrevista).toBeNull();
  });
});

describe('esquemas', () => {
  it('rechaza céntimos decimales, opción ≥ principal y día de pago > 28', () => {
    const ok = {
      referencia: 'LS-001',
      equipoId: '00000000-0000-4000-8000-000000000001',
      fechaPrimeraCuota: '2026-01-15',
      plazoMeses: 48,
      principalCentimos: '6000000',
      tipoInteresPb: 450,
    };
    expect(leasingSchema.parse(ok).opcionCompraCentimos).toBe('0');
    expect(
      leasingSchema.safeParse({ ...ok, principalCentimos: '1.5' }).success,
    ).toBe(false);
    // Empresa inyectada y cuadros que saldrían de AAAA-MM-DD.
    expect(leasingSchema.safeParse({ ...ok, companyId: 'x' }).success).toBe(
      false,
    );
    expect(
      leasingSchema.safeParse({ ...ok, fechaPrimeraCuota: '9999-12-15' })
        .success,
    ).toBe(false);
    expect(() =>
      leasingSchema.parse({ ...ok, opcionCompraCentimos: '6000000' }),
    ).toThrow();
    expect(() =>
      leasingSchema.parse({ ...ok, fechaPrimeraCuota: '2026-01-29' }),
    ).toThrow();
    expect(sumarMeses42('2026-11-15', 3)).toBe('2027-02-15');
  });

  it('el periodo del coste exige hasta ≥ desde', () => {
    expect(() =>
      costeEquipoQuerySchema.parse({
        desde: '2026-02-01',
        hasta: '2026-01-01',
      }),
    ).toThrow();
    expect(
      costeEquipoQuerySchema.parse({
        desde: '2026-01-01',
        hasta: '2026-01-31',
        margenPb: '500',
      }).margenPb,
    ).toBe(500);
  });
});

describe('casos límite de la revisión', () => {
  it('rechaza importes ínfimos para el plazo en vez de amortizar de más', () => {
    const minimo = { ...base, principal: 10_000n, tipoPb: 0, plazoMeses: 180 };
    expect(() => cuadroLeasing(minimo)).toThrow(/demasiado pequeño/);
    expect(() =>
      cuadroLeasing({ ...minimo, plazoMeses: 12, opcionCompra: 9_999n }),
    ).toThrow(/demasiado pequeño/);
  });

  it('un leasing cancelado cierra su cuadro con el pago de cancelación', () => {
    const k = cuadroLeasing(base);
    const c = cuadroCancelado(k, base.principal, '2026-06-20', 4_000_000n);
    expect(c.filas).toHaveLength(7);
    const vivo = situacionLeasing(k, base.principal, '2026-06-20').capitalVivo;
    expect(c.filas[6]).toMatchObject({
      tipo: 'cancelacion',
      capital: vivo,
      importe: 4_000_000n,
      pendiente: 0n,
    });
    const antes = situacionLeasing(c, base.principal, '2026-06-01');
    expect(antes.pagosPendientes).toBe(k.filas[5]!.importe + 4_000_000n);
    expect(situacionLeasing(c, base.principal, '2026-06-20').capitalVivo).toBe(
      0n,
    );
  });

  it('plan por calendario sin revisión previa: vencido hoy; ritmos ínfimos, sin fecha', () => {
    const r = previsionRevision({
      hoy: '2026-03-11',
      periodicidadDias: 90,
      usos: [],
    });
    expect(r).toMatchObject({ vencido: true, fechaPrevista: '2026-03-11' });
    const lejos = previsionRevision({
      hoy: '2026-03-11',
      usos: [
        {
          criterio: 'ciclos',
          intervalo: 1_000_000_000n,
          ultima: 0n,
          actual: 0n,
          ritmoDia: 1n,
        },
      ],
    });
    expect(lejos.fechaPrevista).toBeNull();
  });
});
