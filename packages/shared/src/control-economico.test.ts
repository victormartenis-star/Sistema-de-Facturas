import { describe, expect, it } from 'vitest';
import {
  computePartidaEconomica,
  computeResumenEconomico,
  pendienteServirPedido,
  type PartidaEconomicaInput,
} from './control-economico';

const partida = (
  overrides: Partial<PartidaEconomicaInput> = {},
): PartidaEconomicaInput => ({
  phaseId: 'f1',
  code: '01',
  name: 'Cimentación',
  presupuestado: 0,
  facturado: 0,
  devengado: 0,
  partes: 0,
  pendienteServir: 0,
  ...overrides,
});

describe('computePartidaEconomica', () => {
  it('coste real = facturado + devengado + partes; comprometido suma lo pendiente de servir', () => {
    const p = computePartidaEconomica(
      partida({
        presupuestado: 10_000,
        facturado: 4_000,
        devengado: 1_500,
        partes: 500,
        pendienteServir: 2_000,
      }),
    );
    expect(p.costeReal).toBe(6_000);
    expect(p.comprometido).toBe(8_000);
    expect(p.desviacion).toBe(-2_000); // 2.000 € por debajo de lo presupuestado
    expect(p.desviacionPct).toBe(-20);
    expect(p.consumoPct).toBe(60);
    expect(p.sobrecoste).toBe(false);
    // Aún faltan 2.000 € por comprometer: se espera que cuesten lo previsto
    expect(p.previstoFinal).toBe(10_000);
  });

  it('marca sobrecoste cuando lo comprometido supera lo presupuestado', () => {
    const p = computePartidaEconomica(
      partida({ presupuestado: 5_000, facturado: 4_800, pendienteServir: 700 }),
    );
    expect(p.desviacion).toBe(500);
    expect(p.desviacionPct).toBe(10);
    expect(p.sobrecoste).toBe(true);
    expect(p.previstoFinal).toBe(5_500);
  });

  it('sin presupuesto: porcentajes nulos, no división por cero', () => {
    const p = computePartidaEconomica(partida({ facturado: 100 }));
    expect(p.desviacionPct).toBeNull();
    expect(p.consumoPct).toBeNull();
    expect(p.sobrecoste).toBe(true);
  });

  it('suma céntimos sin ruido de coma flotante', () => {
    const p = computePartidaEconomica(
      partida({ facturado: 0.1, devengado: 0.2, partes: 0.3 }),
    );
    expect(p.costeReal).toBe(0.6);
  });
});

describe('computeResumenEconomico', () => {
  const base = {
    contrato: 100_000,
    modificadosAprobados: [8_000, 2_000],
    certificado: 40_000,
    facturadoCliente: 30_000,
    pendienteCobro: 12_000,
    pendientePago: 3_000,
    retencionGarantiaCliente: 1_500,
    retencionGarantiaProveedores: 400,
    partidas: [
      partida({
        phaseId: 'f1',
        presupuestado: 50_000,
        facturado: 20_000,
        devengado: 5_000,
        partes: 3_000,
        pendienteServir: 10_000,
      }),
      partida({
        phaseId: 'f2',
        code: '02',
        presupuestado: 30_000,
        facturado: 31_000, // ya se ha pasado
      }),
    ],
  };

  it('contrato vigente = contrato + modificados aprobados', () => {
    const r = computeResumenEconomico(base);
    expect(r.modificados).toBe(10_000);
    expect(r.contratoVigente).toBe(110_000);
  });

  it('margen actual, presupuestado y previsto', () => {
    const r = computeResumenEconomico(base);
    expect(r.costeReal).toBe(59_000); // 28.000 + 31.000
    expect(r.margenActual).toBe(-19_000); // 40.000 certificado − 59.000
    expect(r.margenActualPct).toBe(-47.5);
    expect(r.presupuestado).toBe(80_000);
    expect(r.margenPresupuestado).toBe(30_000); // 110.000 − 80.000
    // Previsto a término: f1 = max(38.000, 50.000) = 50.000 ; f2 = 31.000
    expect(r.previstoFinal).toBe(81_000);
    expect(r.margenPrevisto).toBe(29_000);
    expect(r.margenPrevistoPct).toBe(26.36);
  });

  it('avance y certificado pendiente de facturar', () => {
    const r = computeResumenEconomico(base);
    expect(r.avanceCertificadoPct).toBe(36.36); // 40.000 / 110.000
    expect(r.certificadoPendienteFacturar).toBe(10_000);
  });

  it('totales coherentes con las partidas', () => {
    const r = computeResumenEconomico(base);
    expect(r.comprometido).toBe(69_000);
    expect(r.facturado + r.devengado + r.partes).toBe(r.costeReal);
    expect(r.partidas.map((p) => p.sobrecoste)).toEqual([false, true]);
  });

  it('obra sin nada certificado ni contrato: porcentajes nulos', () => {
    const r = computeResumenEconomico({
      ...base,
      contrato: 0,
      modificadosAprobados: [],
      certificado: 0,
      partidas: [],
    });
    expect(r.margenActualPct).toBeNull();
    expect(r.margenPrevistoPct).toBeNull();
    expect(r.avanceCertificadoPct).toBeNull();
  });
});

describe('pendienteServirPedido', () => {
  it('pedido menos recibido', () => {
    expect(
      pendienteServirPedido({
        amount: 1000,
        recibido: 400,
        status: 'servido_parcial',
      }),
    ).toBe(600);
  });

  it('nunca negativo si llegó de más', () => {
    expect(
      pendienteServirPedido({
        amount: 1000,
        recibido: 1200,
        status: 'servido',
      }),
    ).toBe(0);
  });

  it('un pedido cerrado o anulado ya no compromete nada', () => {
    expect(
      pendienteServirPedido({ amount: 1000, recibido: 0, status: 'cerrado' }),
    ).toBe(0);
    expect(
      pendienteServirPedido({ amount: 1000, recibido: 0, status: 'anulado' }),
    ).toBe(0);
  });
});
