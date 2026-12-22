import { describe, expect, it } from 'vitest';
import {
  adicionalNeto,
  ErrorFase70,
  INDEMNIZACION_COBRO_CENTIMOS,
  ejecutarReclamacionesSchema,
  evaluarLimite,
  exposicionCliente,
  interesesDemora,
  limiteRiesgoSchema,
  nivelReclamacion,
  previsionCobrosQuerySchema,
  probabilidadCobro,
  scoringCliente,
  seguroCreditoSchema,
} from './fase70';

describe('exposicionCliente', () => {
  it('suma componentes y pondera las ofertas por su probabilidad', () => {
    const e = exposicionCliente({
      pendienteCobro: 1_000_000n,
      retenciones: 50_000n,
      produccionSinFacturar: 200_000n,
      avales: 30_000n,
      abonosPendientes: 0n,
      ofertas: [
        { importe: 1_000_000n, probabilidadPb: 2500 },
        { importe: 333n, probabilidadPb: 5000 },
      ],
    });
    // 250 000 + 166,5 → 167 (redondeo comercial)
    expect(e.ofertasPonderadas).toBe(250_167n);
    expect(e.total).toBe(1_000_000n + 50_000n + 200_000n + 30_000n + 250_167n);
  });

  it('una rectificativa a la baja reduce la producción hasta cero', () => {
    const e = exposicionCliente({
      pendienteCobro: 100n,
      retenciones: 0n,
      produccionSinFacturar: -500n,
      avales: 0n,
      abonosPendientes: 0n,
      ofertas: [],
    });
    expect(e).toMatchObject({ produccionSinFacturar: 0n, total: 100n });
  });

  it('los abonos en firme restan, con suelo cero', () => {
    const base = {
      pendienteCobro: 100n,
      retenciones: 20n,
      produccionSinFacturar: 0n,
      avales: 0n,
      ofertas: [],
    };
    expect(exposicionCliente({ ...base, abonosPendientes: 50n })).toMatchObject(
      { pendienteCobro: 100n, abonosPendientes: 50n, total: 70n },
    );
    const saldado = exposicionCliente({ ...base, abonosPendientes: 170n });
    expect(saldado.total).toBe(0n);
    // Los 50 que sobran compensan la operación siguiente.
    expect(adicionalNeto(saldado, 60n)).toBe(10n);
    expect(adicionalNeto(saldado, 40n)).toBe(0n);
    expect(
      adicionalNeto(exposicionCliente({ ...base, abonosPendientes: 50n }), 60n),
    ).toBe(60n);
    expect(() => exposicionCliente({ ...base, abonosPendientes: -1n })).toThrow(
      ErrorFase70,
    );
  });

  it('rechaza importes negativos y probabilidades fuera de rango', () => {
    const base = {
      pendienteCobro: 0n,
      retenciones: 0n,
      produccionSinFacturar: 0n,
      avales: 0n,
      abonosPendientes: 0n,
      ofertas: [],
    };
    expect(() => exposicionCliente({ ...base, avales: -1n })).toThrow(
      ErrorFase70,
    );
    expect(() =>
      exposicionCliente({
        ...base,
        ofertas: [{ importe: 1n, probabilidadPb: 10_001 }],
      }),
    ).toThrow(/pb/);
    expect(exposicionCliente(base).total).toBe(0n);
  });
});

describe('evaluarLimite', () => {
  it('sin límite no bloquea', () => {
    const r = evaluarLimite(500n, null, 100n);
    expect(r).toMatchObject({
      estado: 'sin_limite',
      bloquea: false,
      exposicion: 600n,
      usoPb: null,
    });
  });

  it('dentro del límite da disponible y uso en pb', () => {
    const r = evaluarLimite(600n, { importe: 1000n, modo: 'bloqueo' }, 200n);
    expect(r).toMatchObject({
      estado: 'dentro',
      bloquea: false,
      disponible: 200n,
      exceso: 0n,
      usoPb: 8000,
    });
  });

  it('justo en el límite no se supera', () => {
    expect(
      evaluarLimite(1000n, { importe: 1000n, modo: 'bloqueo' }).estado,
    ).toBe('dentro');
  });

  it('superado bloquea solo en modo bloqueo', () => {
    const b = evaluarLimite(900n, { importe: 1000n, modo: 'bloqueo' }, 101n);
    expect(b).toMatchObject({
      estado: 'superado',
      bloquea: true,
      exceso: 1n,
      disponible: 0n,
    });
    const a = evaluarLimite(900n, { importe: 1000n, modo: 'aviso' }, 101n);
    expect(a).toMatchObject({ estado: 'superado', bloquea: false, exceso: 1n });
  });

  it('límite cero: cualquier exposición lo supera y el uso se acota', () => {
    expect(evaluarLimite(0n, { importe: 0n, modo: 'bloqueo' }).estado).toBe(
      'dentro',
    );
    expect(evaluarLimite(1n, { importe: 0n, modo: 'bloqueo' })).toMatchObject({
      bloquea: true,
      usoPb: 99_999,
    });
  });

  it('rechaza importes negativos', () => {
    expect(() =>
      evaluarLimite(1n, { importe: 1n, modo: 'aviso' }, -1n),
    ).toThrow(ErrorFase70);
  });
});

describe('scoringCliente', () => {
  const bueno = {
    retrasoMedioDias: 0,
    vencidoPb: 0,
    antiguedadMeses: 60,
    incidencias: 0,
    volumen12m: 5_000_000n,
  };

  it('un cliente sin retrasos, antiguo y con volumen es A con 100', () => {
    expect(scoringCliente(bueno)).toMatchObject({ puntos: 100, clase: 'A' });
  });

  it('resta por cada factor con sus topes', () => {
    const s = scoringCliente({
      retrasoMedioDias: 31, // −15
      vencidoPb: 5000, // −12
      antiguedadMeses: 24, // −5
      incidencias: 1, // −10
      volumen12m: 999_999n, // −5
    });
    expect(s.puntos).toBe(53);
    expect(s.clase).toBe('D');
    expect(s.factores.map((f) => f.puntos)).toEqual([-15, -12, -10, -5, -5]);
  });

  it('no baja de 0 y es E', () => {
    const s = scoringCliente({
      retrasoMedioDias: 400,
      vencidoPb: 10_000,
      antiguedadMeses: 1,
      incidencias: 9,
      volumen12m: 0n,
    });
    expect(s).toMatchObject({ puntos: 0, clase: 'E' });
  });

  it('fronteras de clase', () => {
    expect(scoringCliente({ ...bueno, retrasoMedioDias: 30 }).clase).toBe('A'); // 85
    expect(scoringCliente({ ...bueno, retrasoMedioDias: 32 }).clase).toBe('B'); // 84
  });

  it('rechaza datos no enteros o negativos', () => {
    expect(() => scoringCliente({ ...bueno, retrasoMedioDias: 1.5 })).toThrow(
      ErrorFase70,
    );
    expect(() => scoringCliente({ ...bueno, incidencias: -1 })).toThrow(
      ErrorFase70,
    );
  });
});

describe('nivelReclamacion', () => {
  const v = '2026-03-01';
  it('escalones por días de retraso', () => {
    expect(nivelReclamacion(v, '2026-03-07')).toMatchObject({
      nivel: 0,
      enviar: false,
      plantilla: null,
    });
    expect(nivelReclamacion(v, '2026-03-08')).toMatchObject({
      nivel: 1,
      plantilla: 'recordatorio',
      enviar: true,
    });
    expect(nivelReclamacion(v, '2026-03-31')).toMatchObject({
      nivel: 2,
      plantilla: 'reclamacion',
    });
    expect(nivelReclamacion(v, '2026-04-30')).toMatchObject({
      nivel: 3,
      plantilla: 'requerimiento',
    });
  });

  it('candidato a dudoso a los seis meses naturales, no a los 180 días', () => {
    expect(nivelReclamacion(v, '2026-08-28').nivel).toBe(3); // 180 días
    expect(nivelReclamacion(v, '2026-09-01')).toMatchObject({
      nivel: 4,
      plantilla: 'requerimiento',
      proponerDudoso: true,
    });
  });

  it('no repite un nivel ya enviado y salta al actual', () => {
    expect(nivelReclamacion(v, '2026-04-15', 2).enviar).toBe(false);
    expect(nivelReclamacion(v, '2026-05-05', 0)).toMatchObject({
      nivel: 3,
      enviar: true,
    });
    expect(nivelReclamacion(v, '2026-10-01', 3)).toMatchObject({
      enviar: false,
      proponerDudoso: true,
    });
  });

  it('antes del vencimiento no hay reclamación', () => {
    expect(nivelReclamacion(v, '2026-02-20').nivel).toBe(0);
  });
});

describe('probabilidadCobro', () => {
  it('no vencido y cliente puntual: 95 % al vencimiento', () => {
    const p = probabilidadCobro(
      { importe: 10_000n, vencimiento: '2026-03-31' },
      0,
      '2026-03-01',
    );
    expect(p).toEqual({
      fechaEsperada: '2026-03-31',
      probabilidadPb: 9500,
      esperado: 9500n,
    });
  });

  it('retraso medio desplaza la fecha y reduce la probabilidad', () => {
    const p = probabilidadCobro(
      { importe: 10_000n, vencimiento: '2026-03-31' },
      20,
      '2026-03-01',
    );
    expect(p).toMatchObject({
      fechaEsperada: '2026-04-20',
      probabilidadPb: 9000,
      esperado: 9000n,
    });
  });

  it('vencido: fecha esperada no anterior a la de referencia y base menor', () => {
    const p = probabilidadCobro(
      { importe: 10_000n, vencimiento: '2026-01-01' },
      10,
      '2026-03-01',
    );
    // 59 días vencido → 6500 − 250
    expect(p).toMatchObject({
      fechaEsperada: '2026-03-01',
      probabilidadPb: 6250,
    });
    expect(
      probabilidadCobro(
        { importe: 1n, vencimiento: '2025-01-01' },
        0,
        '2026-03-01',
      ).probabilidadPb,
    ).toBe(1500);
  });

  it('dudoso cuenta al 0 % y el ajuste por retraso se acota', () => {
    expect(
      probabilidadCobro(
        { importe: 5n, vencimiento: '2026-03-31', dudoso: true },
        0,
        '2026-03-01',
      ).esperado,
    ).toBe(0n);
    expect(
      probabilidadCobro(
        { importe: 1n, vencimiento: '2026-03-31' },
        500,
        '2026-03-01',
      ).probabilidadPb,
    ).toBe(6500);
  });
});

describe('interesesDemora', () => {
  it('principal × tipo × días / 365 con redondeo comercial', () => {
    // 10 000 € al 10,15 % durante 73 días = 203,00 €
    expect(interesesDemora(1_000_000n, '2026-01-01', '2026-03-15', 1015)).toBe(
      20_300n,
    );
    // 1 € al 8 % durante 1 día = 0,0219… → 0
    expect(interesesDemora(100n, '2026-01-01', '2026-01-02', 800)).toBe(0n);
  });

  it('tramos: cada cobro deja de devengar desde su fecha', () => {
    // 1000 € al 10 %: 500 € cobrados el día 15 → 1000×15 + 500×15 = 22 500 € día → 6,16 €
    expect(
      interesesDemora(100_000n, '2026-01-01', '2026-01-31', 1000, [
        { fecha: '2026-01-16', importe: 50_000n },
      ]),
    ).toBe(616n);
    // Un cobro anterior al vencimiento cuenta desde el vencimiento; uno posterior a la fecha, no.
    expect(
      interesesDemora(100_000n, '2026-01-01', '2026-01-31', 1000, [
        { fecha: '2025-12-20', importe: 100_000n },
        { fecha: '2026-02-10', importe: 1n },
      ]),
    ).toBe(0n);
  });

  it('sin días vencidos o sin principal no hay intereses', () => {
    expect(interesesDemora(1_000n, '2026-01-01', '2026-01-01', 1000)).toBe(0n);
    expect(interesesDemora(1_000n, '2026-02-01', '2026-01-01', 1000)).toBe(0n);
    expect(interesesDemora(0n, '2026-01-01', '2026-12-31', 1000)).toBe(0n);
  });

  it('rechaza tipos fuera de rango', () => {
    expect(() => interesesDemora(1n, '2026-01-01', '2026-02-01', 3001)).toThrow(
      ErrorFase70,
    );
    expect(INDEMNIZACION_COBRO_CENTIMOS).toBe(4000n);
  });
});

describe('esquemas', () => {
  it('límite estricto con importe en texto', () => {
    const ok = {
      importeCentimos: '15000000',
      modo: 'bloqueo',
      fechaRevision: '2027-06-30',
      motivo: 'Límite inicial del cliente',
    };
    expect(limiteRiesgoSchema.safeParse(ok).success).toBe(true);
    expect(
      limiteRiesgoSchema.safeParse({ ...ok, importeCentimos: 1500 }).success,
    ).toBe(false);
    expect(
      limiteRiesgoSchema.safeParse({ ...ok, importeCentimos: '-1' }).success,
    ).toBe(false);
    expect(
      limiteRiesgoSchema.safeParse({ ...ok, companyId: 'x' }).success,
    ).toBe(false);
    expect(
      limiteRiesgoSchema.safeParse({ ...ok, fechaRevision: '9999-01-01' })
        .success,
    ).toBe(false);
  });

  it('reclamaciones con tipo de demora acotado', () => {
    expect(
      ejecutarReclamacionesSchema.safeParse({
        fecha: '2026-03-01',
        tipoDemoraPb: 1015,
      }).success,
    ).toBe(true);
    expect(
      ejecutarReclamacionesSchema.safeParse({
        fecha: '2026-03-01',
        tipoDemoraPb: 3500,
      }).success,
    ).toBe(false);
  });

  it('seguro de crédito: cobertura positiva y fechas ordenadas', () => {
    const ok = {
      contactId: '7b0c5d7e-8a8e-4a3b-9b1a-1d2c3e4f5a6b',
      aseguradora: 'Aseguradora Sintética',
      poliza: 'SC-2026/01',
      coberturaCentimos: '5000000',
      coberturaPb: 9000,
      desde: '2026-01-01',
      hasta: '2026-12-31',
      plazoAvisoDias: 60,
    };
    expect(seguroCreditoSchema.safeParse(ok).success).toBe(true);
    expect(
      seguroCreditoSchema.safeParse({ ...ok, coberturaCentimos: '0' }).success,
    ).toBe(false);
    expect(
      seguroCreditoSchema.safeParse({ ...ok, hasta: '2025-12-31' }).success,
    ).toBe(false);
  });

  it('previsión: meses por defecto 3 y máximo 12', () => {
    expect(previsionCobrosQuerySchema.parse({}).meses).toBe(3);
    expect(previsionCobrosQuerySchema.safeParse({ meses: '13' }).success).toBe(
      false,
    );
  });
});
