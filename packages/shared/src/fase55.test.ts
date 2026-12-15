import { describe, expect, it } from 'vitest';
import {
  cicloCajaQuerySchema,
  escenarioLiquidez55Schema,
  escenarioPmp,
  morosidadQuerySchema,
  ofertaProntoPagoSchema,
  pactoPagoSchema,
  priorizarProntoPago,
  ratiosLiquidezQuerySchema,
  rentabilidadProntoPago,
  simulacionProntoPagoSchema,
  simularProntoPago,
} from './index';

const oferta = {
  nominalCentimos: 100000n,
  descuentoBps: 200n,
  costeFinanciacionBps: 500n,
  diasAnticipo: 30n,
};
const escenario = {
  diasPeriodo: 90n,
  comprasNetasCentimos: 90000n,
  ventasNetasCentimos: 180000n,
  pmpActualDias: 90n,
  pmpObjetivoDias: 60n,
  retrasoPmcDias: 15n,
  liberarRetenciones: true,
  retencionesClientesCentimos: 10000n,
  retencionesProveedoresCentimos: 4000n,
};
describe('55 · decisión de pronto pago ACT/365', () => {
  it('financia el neto y anualiza sobre capital efectivamente anticipado', () => {
    expect(rentabilidadProntoPago(oferta)).toMatchObject({
      descuentoCentimos: 2000n,
      netoCentimos: 98000n,
      costeFinanciacionCentimos: 403n,
      ahorroNetoCentimos: 1597n,
      rentabilidadAnualBps: 2483n,
      diferencialBps: 1983n,
      conviene: true,
    });
  });
  it('usa los días reales de febrero bisiesto y redondea medio céntimo', () => {
    const r = simularProntoPago({
      ...oferta,
      nominalCentimos: 50n,
      descuentoBps: 100n,
      fechaPago: '2024-02-28',
      fechaVencimiento: '2024-03-01',
    });
    expect(r).toMatchObject({
      diasAnticipo: 2n,
      descuentoCentimos: 1n,
      netoCentimos: 49n,
    });
  });
  it('un empate o una pérdida no consumen excedente', () => {
    const empate = {
      ...oferta,
      diasAnticipo: 365n,
      descuentoBps: 5000n,
      costeFinanciacionBps: 10000n,
    };
    expect(rentabilidadProntoPago(empate)).toMatchObject({
      conviene: false,
      ahorroNetoCentimos: 0n,
      diferencialBps: 0n,
    });
    expect(
      rentabilidadProntoPago({ ...empate, diasAnticipo: 366n })
        .ahorroNetoCentimos,
    ).toBeLessThan(0n);
  });
  it.each([
    { diasAnticipo: 0n },
    { diasAnticipo: -1n },
    { descuentoBps: 0n },
    { descuentoBps: 10000n },
    { nominalCentimos: 0n },
    { nominalCentimos: 1n },
    { nominalCentimos: 2n, descuentoBps: 9999n },
    { costeFinanciacionBps: -1n },
    { costeFinanciacionBps: 10001n },
  ])('rechaza condiciones inconsistentes %o', (parcial) => {
    expect(() => rentabilidadProntoPago({ ...oferta, ...parcial })).toThrow();
  });
  it('conserva precisión sobre importes que exceden el entero seguro de JS', () => {
    const nominalCentimos = 900719925474099301n;
    const r = rentabilidadProntoPago({
      ...oferta,
      nominalCentimos,
      descuentoBps: 5000n,
    });
    expect(r.descuentoCentimos).toBe(450359962737049651n);
    expect(r.netoCentimos + r.descuentoCentimos).toBe(nominalCentimos);
  });
  it('prioriza por rendimiento neto, sin duplicar, exceder caja ni saltar bloqueos', () => {
    const c = (vencimientoId: string, diasAnticipo: bigint) => ({
      ...oferta,
      vencimientoId,
      diasAnticipo,
      bloqueado: false,
    });
    const candidatos = [
      c('c', 40n),
      c('b', 30n),
      c('a', 30n),
      c('a', 20n),
      { ...c('cae', 1n), bloqueado: true },
      c('perdida', 365n),
    ];
    const r = priorizarProntoPago(candidatos, 200000n);
    expect(r.elegidas.map((x) => x.vencimientoId)).toEqual(['a', 'b']);
    expect(r.saldoCentimos).toBe(4000n);
    expect(priorizarProntoPago([...candidatos].reverse(), 200000n)).toEqual(r);
    expect(priorizarProntoPago(candidatos, 97999n).elegidas).toEqual([]);
    expect(() => priorizarProntoPago([], -1n)).toThrow();
  });
  it('separa impacto de bajar PMP, retrasar cobros y liberar garantías', () => {
    expect(escenarioPmp(escenario)).toEqual({
      impactoPmpCentimos: -30000n,
      impactoPmcCentimos: -30000n,
      impactoRetencionesCentimos: 6000n,
      impactoCajaCentimos: -54000n,
    });
    expect(
      escenarioPmp({
        ...escenario,
        pmpActualDias: 30n,
        retrasoPmcDias: 0n,
        liberarRetenciones: false,
      }).impactoCajaCentimos,
    ).toBe(30000n);
    expect(
      escenarioPmp({ ...escenario, pmpActualDias: null }).impactoCajaCentimos,
    ).toBeNull();
    expect(
      escenarioPmp({ ...escenario, ventasNetasCentimos: -100n }),
    ).toMatchObject({
      impactoPmcCentimos: null,
      impactoCajaCentimos: null,
    });
    expect(
      escenarioPmp({ ...escenario, comprasNetasCentimos: -100n }),
    ).toMatchObject({
      impactoPmpCentimos: null,
      impactoCajaCentimos: null,
    });
    expect(() =>
      escenarioPmp({ ...escenario, pmpObjetivoDias: 61n }),
    ).toThrow();
    expect(() => escenarioPmp({ ...escenario, diasPeriodo: 0n })).toThrow();
  });
});

describe('55 · contratos Zod estrictos', () => {
  const fecha = '2026-03-31',
    terceroId = 'aaaaaaaa-aaaa-4aaa-aaaa-aaaaaaaaaaaa';
  const base = {
    vencimientoId: terceroId,
    fechaPago: fecha,
    descuentoBps: 200,
    costeFinanciacionBps: 500,
  };
  const datos = {
    nominalCentimos: '10000',
    fechaPago: fecha,
    fechaVencimiento: '2026-04-30',
    descuentoBps: 200,
    costeFinanciacionBps: 500,
  };
  it('valida fechas civiles, rangos, método, UUID y ámbito', () => {
    expect(
      ratiosLiquidezQuerySchema.parse({ ejercicio: '2026' }),
    ).toMatchObject({ fecha: '2026-12-31', ejercicio: 2026 });
    expect(
      morosidadQuerySchema.parse({
        ejercicio: 2026,
        fechaCorte: fecha,
        centro: terceroId,
      }),
    ).toMatchObject({ fecha, desde: '2026-01-01' });
    for (const q of [
      {},
      { fecha, ejercicio: 2025 },
      { fecha, centro: terceroId, obra: terceroId },
      { fecha, fechaCorte: fecha },
      { fecha, desde: '2025-12-01' },
    ]) {
      expect(morosidadQuerySchema.safeParse(q).success).toBe(false);
    }
    expect(
      ratiosLiquidezQuerySchema.safeParse({ fecha: '2026-02-29' }).success,
    ).toBe(false);
    expect(
      ratiosLiquidezQuerySchema.safeParse({ fecha, companyId: terceroId })
        .success,
    ).toBe(false);
    expect(cicloCajaQuerySchema.parse({ fecha }).metodo).toBe('transaccional');
    expect(
      cicloCajaQuerySchema.safeParse({
        fecha,
        metodo: 'saldos',
        desde: '2026-03-01',
      }).success,
    ).toBe(true);
    expect(
      cicloCajaQuerySchema.safeParse({ fecha, metodo: 'extrapolado' }).success,
    ).toBe(false);
    expect(
      morosidadQuerySchema.safeParse({ fecha, desde: '2026-04-01' }).success,
    ).toBe(false);
    expect(
      morosidadQuerySchema.safeParse({ fecha, obra: 'sin-uuid' }).success,
    ).toBe(false);
    expect(
      morosidadQuerySchema.parse({ fecha, terceroId: terceroId.toUpperCase() })
        .terceroId,
    ).toBe(terceroId);
  });
  it('pacto con documento y máximo de 60 días', () => {
    const pacto = {
      terceroId,
      vigenteDesde: fecha,
      dias: 60,
      referencia: 'Contrato sintético',
    };
    expect(pactoPagoSchema.parse(pacto)).toEqual(pacto);
    for (const cambio of [
      { dias: 61 },
      { dias: -1 },
      { dias: '30' },
      { referencia: '   ' },
    ]) {
      expect(pactoPagoSchema.safeParse({ ...pacto, ...cambio }).success).toBe(
        false,
      );
    }
  });
  it('la oferta obtiene su empresa, nominal, tercero, factura y vencimiento real del servidor', () => {
    expect(ofertaProntoPagoSchema.parse(base)).toEqual(base);
    for (const campo of [
      { companyId: terceroId },
      { nominalCentimos: '100' },
      { terceroId },
      { fechaVencimiento: fecha },
      { descuentoBps: 0 },
      { descuentoBps: 10000 },
      { costeFinanciacionBps: 10001 },
      { costeFinanciacionBps: '10' },
    ]) {
      expect(
        ofertaProntoPagoSchema.safeParse({ ...base, ...campo }).success,
      ).toBe(false);
    }
  });
  it('la simulación solo admite céntimos canónicos, una fecha anterior y un descuento efectivo', () => {
    expect(simulacionProntoPagoSchema.parse(datos)).toEqual(datos);
    for (const valor of [
      100,
      '0',
      '1',
      '01',
      '-1',
      '1.00',
      '1e3',
      '9223372036854775808',
    ]) {
      expect(
        simulacionProntoPagoSchema.safeParse({
          ...datos,
          nominalCentimos: valor,
        }).success,
      ).toBe(false);
    }
    expect(
      simulacionProntoPagoSchema.safeParse({
        ...datos,
        fechaVencimiento: fecha,
      }).success,
    ).toBe(false);
  });
  it('la consulta normalizada sigue siendo una consulta válida', () => {
    for (const esquema of [
      ratiosLiquidezQuerySchema,
      cicloCajaQuerySchema,
      morosidadQuerySchema,
    ]) {
      const q = esquema.parse({ fechaCorte: fecha, terceroId });
      expect(esquema.parse(q)).toEqual(q);
    }
  });
  it('guarda parámetros de escenario, impide inyectar magnitudes del mayor', () => {
    const p = {
      fecha,
      nombre: 'Corte',
      terceroId,
      pmpObjetivoDias: 60,
      retrasoPmcDias: 15,
      liberarRetenciones: true,
    };
    expect(escenarioLiquidez55Schema.parse(p)).toEqual(p);
    for (const campo of [
      { retrasoPmcDias: -1 },
      { pmpObjetivoDias: 61 },
      { nombre: '' },
      { pmpActualDias: 10 },
      { liberarRetenciones: 'false' },
    ]) {
      expect(
        escenarioLiquidez55Schema.safeParse({ ...p, ...campo }).success,
      ).toBe(false);
    }
  });
});
