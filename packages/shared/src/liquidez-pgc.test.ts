import { describe, expect, it } from 'vitest';
import {
  cicloCaja,
  nof,
  ratiosLiquidez,
  ratiosPgc,
  ratiosSolvencia,
  type SaldoPgcLiquidez,
} from './index';

const saldo = (
  codigo: string,
  tipo: SaldoPgcLiquidez['tipo'],
  netoDeudorCentimos: bigint,
  masaBalance?: string,
): SaldoPgcLiquidez => ({ codigo, tipo, netoDeudorCentimos, masaBalance });
const masas = {
  activoCorrienteCentimos: 12500n,
  pasivoCorrienteCentimos: 10000n,
  existenciasCentimos: 3000n,
  efectivoCentimos: 4500n,
};
describe('55 · liquidez PGC al corte', () => {
  it('FM en céntimos y cocientes en puntos básicos', () => {
    expect(ratiosLiquidez(masas)).toMatchObject({
      fondoManiobraCentimos: 2500n,
      liquidezGeneralBps: 12500n,
      pruebaAcidaBps: 9500n,
      tesoreriaBps: 4500n,
      alertaLiquidez: false,
    });
  });
  it('compara el umbral exacto aunque el cociente redondee a 1,1', () => {
    const k = 10n ** 20n;
    const r = (ac: bigint) =>
      ratiosLiquidez({
        ...masas,
        activoCorrienteCentimos: ac,
        pasivoCorrienteCentimos: 10n * k,
      });
    expect(r(11n * k - 1n)).toMatchObject({
      liquidezGeneralBps: 11000n,
      alertaLiquidez: true,
    });
    expect(r(11n * k).alertaLiquidez).toBe(false);
    expect(r(11n * k + 1n).alertaLiquidez).toBe(false);
    expect(r(0n).fondoManiobraCentimos).toBe(-10n * k);
  });
  it.each([0n, -1n])(
    'sin denominador interpretable (%s) conserva el FM',
    (pc) => {
      expect(
        ratiosLiquidez({ ...masas, pasivoCorrienteCentimos: pc }),
      ).toMatchObject({
        liquidezGeneralBps: null,
        pruebaAcidaBps: null,
        tesoreriaBps: null,
        alertaLiquidez: null,
        fondoManiobraCentimos: 12500n - pc,
      });
    },
  );
  it('descuenta deterioros, separa largo plazo, agrega resultado y reconoce auxiliares', () => {
    const r = ratiosPgc([
      saldo('2120', 'activo', 50000n),
      saldo('2812', 'activo', -5000n),
      saldo('3000', 'activo', 2000n),
      saldo('3930', 'activo', -200n),
      saldo('4070', 'activo', 200n),
      saldo('4300001', 'activo', 3500n),
      saldo('4900', 'activo', -500n),
      saldo('5720', 'activo', 5000n),
      saldo('1700', 'pasivo', -20000n),
      saldo('1740', 'pasivo', -2000n),
      saldo('520100', 'pasivo', -2000n),
      saldo('5240', 'pasivo', -500n),
      saldo('4000', 'pasivo', -5500n),
      saldo('1000', 'patrimonio', -15000n),
      saldo('7000', 'ingreso', -14000n),
      saldo('6070', 'gasto', 4000n),
    ]);
    expect(r.cobertura).toBe('completa');
    expect(r.masas).toMatchObject({
      activoCorrienteCentimos: 10000n,
      existenciasCentimos: 2000n,
      efectivoCentimos: 5000n,
      activoNoCorrienteCentimos: 45000n,
      pasivoNoCorrienteCentimos: 22000n,
      pasivoCorrienteCentimos: 8000n,
      patrimonioNetoCentimos: 25000n,
      deudaFinancieraCentimos: 24500n,
      clientesCentimos: 3000n,
      proveedoresCentimos: 5500n,
    });
    expect(r.liquidez?.liquidezGeneralBps).toBe(12500n);
    expect(r.solvencia).toMatchObject({
      posicionFinancieraNetaCentimos: -19500n,
      dfnEbitdaBps: null,
      coberturaInteresesBps: null,
    });
    expect(r.nofCentimos).toBe(-500n);
  });
  it('prevalece la masa informada, distingue impuesto diferido y saldo acreedor de la 55', () => {
    const r = ratiosPgc([
      saldo('9999', 'activo', 40n, 'tesoreria'),
      saldo('4740', 'activo', 35n),
      saldo('4790', 'pasivo', -25n),
      saldo('5510', 'activo', -50n),
    ]);
    expect(r.masas).toMatchObject({
      efectivoCentimos: 40n,
      activoNoCorrienteCentimos: 35n,
      pasivoNoCorrienteCentimos: 25n,
      pasivoCorrienteCentimos: 50n,
    });
  });
  it('explicita huecos sin rellenar con ceros', () => {
    expect(ratiosPgc([])).toMatchObject({
      cobertura: 'sin_datos',
      liquidez: null,
      solvencia: null,
    });
    expect(ratiosPgc([saldo('8888', 'activo', 1n)])).toMatchObject({
      cobertura: 'parcial',
      sinClasificar: ['8888'],
      liquidez: null,
    });
    expect(
      ratiosPgc([saldo('5700', 'activo', 10n)], { cobertura: 'parcial' })
        .liquidez,
    ).toBeNull();
    expect(
      ratiosPgc([saldo('5700', 'activo', 0n)]).liquidez?.fondoManiobraCentimos,
    ).toBe(0n);
  });
  it('deuda y solvencia con flujos de doce meses acreditados', () => {
    const b = {
      ...masas,
      pasivoNoCorrienteCentimos: 5000n,
      patrimonioNetoCentimos: 10000n,
      activoNoCorrienteCentimos: 12500n,
      deudaFinancieraCentimos: 8500n,
    };
    expect(
      ratiosSolvencia(b, {
        ebitdaCentimos: 2000n,
        gastosFinancierosCentimos: 500n,
      }),
    ).toMatchObject({
      endeudamientoBps: 15000n,
      autonomiaBps: 4000n,
      calidadDeudaBps: 6667n,
      coberturaInteresesBps: 40000n,
      dfnEbitdaBps: 20000n,
      posicionFinancieraNetaCentimos: -4000n,
    });
    expect(
      ratiosSolvencia(
        { ...b, patrimonioNetoCentimos: 0n },
        { ebitdaCentimos: -1n, gastosFinancierosCentimos: 0n },
      ),
    ).toMatchObject({
      endeudamientoBps: null,
      coberturaInteresesBps: null,
      dfnEbitdaBps: null,
    });
  });
  it('no anualiza el EBITDA de una fracción del año', () => {
    const saldos = [
      saldo('7000', 'ingreso', -12000n),
      saldo('6000', 'gasto', 4000n),
      saldo('6810', 'gasto', 200n),
      saldo('6623', 'gasto', 500n),
      saldo('6300', 'gasto', 100n),
    ];
    expect(ratiosPgc(saldos).solvencia?.coberturaInteresesBps).toBeNull();
    expect(
      ratiosPgc(saldos, { ultimosDoceMeses: saldos }).solvencia
        ?.coberturaInteresesBps,
    ).toBe(160000n);
  });
  it('rotación y ciclo conservan el signo y los periodos sin base', () => {
    const p = {
      existenciasCentimos: 100n,
      aprovisionamientosCentimos: 1000n,
      diasPeriodo: 90n,
      pmcDias: 30n,
      pmpDias: 60n,
    };
    expect(cicloCaja(p)).toEqual({ diasExistencias: 9n, cicloDias: -21n });
    expect(cicloCaja({ ...p, pmcDias: null }).cicloDias).toBeNull();
    expect(cicloCaja({ ...p, aprovisionamientosCentimos: 0n })).toEqual({
      diasExistencias: null,
      cicloDias: null,
    });
    expect(cicloCaja({ ...p, existenciasCentimos: -100n })).toEqual({
      diasExistencias: null,
      cicloDias: null,
    });
    expect(() => cicloCaja({ ...p, diasPeriodo: 0n })).toThrow();
    expect(
      nof({
        existenciasCentimos: 25n,
        clientesCentimos: 50n,
        proveedoresCentimos: 100n,
      }),
    ).toBe(-25n);
  });
});
