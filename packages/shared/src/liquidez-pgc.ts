import { esCuentaDeResultados, partidaPyg } from './calculo';
import type { TipoCuenta } from './contabilidad';
import { mulDivRound } from './dinero';

export type CoberturaFinanciera = 'completa' | 'parcial' | 'sin_datos';

export interface SaldoPgcLiquidez {
  codigo: string;
  tipo: TipoCuenta;
  /** Debe menos haber. El balance incluye apertura y excluye regularización y cierre. */
  netoDeudorCentimos: bigint;
  masaBalance?: string | null;
  ciclo?: string | null;
  deudaFinanciera?: boolean;
}

interface Corriente {
  activoCorrienteCentimos: bigint;
  pasivoCorrienteCentimos: bigint;
  existenciasCentimos: bigint;
  efectivoCentimos: bigint;
}

interface Balance extends Corriente {
  activoNoCorrienteCentimos: bigint;
  pasivoNoCorrienteCentimos: bigint;
  deudaFinancieraCentimos: bigint;
  patrimonioNetoCentimos: bigint;
}

const cociente = (n: bigint, d: bigint) =>
  d > 0n ? mulDivRound(n, 10000n, d) : null;

/** Un múltiplo de 1 equivale a 10 000 pb. El umbral se compara antes del redondeo. */
export function ratiosLiquidez(b: Corriente) {
  const ac = b.activoCorrienteCentimos;
  const pc = b.pasivoCorrienteCentimos;
  return {
    fondoManiobraCentimos: ac - pc,
    liquidezGeneralBps: cociente(ac, pc),
    pruebaAcidaBps: cociente(ac - b.existenciasCentimos, pc),
    tesoreriaBps: cociente(b.efectivoCentimos, pc),
    alertaLiquidez: pc > 0n ? ac * 10n < pc * 11n : null,
  };
}

export function ratiosSolvencia(
  b: Balance,
  anual?: { ebitdaCentimos: bigint; gastosFinancierosCentimos: bigint },
) {
  const pasivo = b.pasivoCorrienteCentimos + b.pasivoNoCorrienteCentimos;
  const posicion = b.efectivoCentimos - b.deudaFinancieraCentimos;
  return {
    endeudamientoBps: cociente(pasivo, b.patrimonioNetoCentimos),
    autonomiaBps: cociente(
      b.patrimonioNetoCentimos,
      b.activoCorrienteCentimos + b.activoNoCorrienteCentimos,
    ),
    calidadDeudaBps: cociente(b.pasivoCorrienteCentimos, pasivo),
    deudaFinancieraBrutaCentimos: b.deudaFinancieraCentimos,
    posicionFinancieraNetaCentimos: posicion,
    dfnEbitdaBps: anual ? cociente(-posicion, anual.ebitdaCentimos) : null,
    coberturaInteresesBps: anual
      ? cociente(anual.ebitdaCentimos, anual.gastosFinancierosCentimos)
      : null,
  };
}

// Las plantillas iniciales de la 53 no siempre traen masa. Se respeta la
// clasificación expresa, incluidos los auxiliares y las cuentas correctoras.
function masa(s: SaldoPgcLiquidez) {
  if (s.masaBalance != null) return s.masaBalance;
  const c = s.codigo;
  if (s.tipo === 'patrimonio') return 'pn';
  if (s.tipo === 'pasivo') {
    if (/^(1|479)/.test(c)) return 'pnc';
    if (/^[45]/.test(c)) return 'pc';
  }
  if (s.tipo === 'activo') {
    if (/^(2|474)/.test(c)) return 'anc';
    if (/^(3|407)/.test(c)) return 'existencias';
    if (c.startsWith('57')) return 'tesoreria';
    if (/^55[125]/.test(c) && s.netoDeudorCentimos < 0n) return 'pc';
    if (c.startsWith('5')) return 'inversiones_cp';
    if (c.startsWith('4')) return 'deudores';
  }
  return null;
}

function flujos(saldos: readonly SaldoPgcLiquidez[]) {
  let ebitdaCentimos = 0n,
    gastosFinancierosCentimos = 0n,
    aprovisionamientosCentimos = 0n,
    ventasCentimos = 0n;
  for (const s of saldos) {
    if (!esCuentaDeResultados(s.codigo)) continue;
    const partida = partidaPyg(s.codigo);
    const n = s.netoDeudorCentimos;
    if (partida === 'gastosFinancieros') gastosFinancierosCentimos += n;
    else if (
      partida !== 'impuesto' &&
      partida !== 'ingresosFinancieros' &&
      partida !== 'amortizacion'
    )
      ebitdaCentimos -= n;
    if (partida === 'aprovisionamientos') aprovisionamientosCentimos += n;
    if (partida === 'cifraNegocios') ventasCentimos -= n;
  }
  return {
    ebitdaCentimos,
    gastosFinancierosCentimos,
    aprovisionamientosCentimos,
    ventasCentimos,
  };
}

/**
 * Un saldo por cuenta al corte. La PyG del ejercicio, antes del asiento de
 * regularización, se suma una vez al PN. Solo se proporciona la segunda serie
 * cuando están acreditados los doce meses móviles (sin anualizar).
 */
export function ratiosPgc(
  saldos: readonly SaldoPgcLiquidez[],
  opciones: {
    cobertura?: CoberturaFinanciera;
    ultimosDoceMeses?: readonly SaldoPgcLiquidez[];
  } = {},
) {
  const b = {
    activoCorrienteCentimos: 0n,
    pasivoCorrienteCentimos: 0n,
    efectivoCentimos: 0n,
    existenciasCentimos: 0n,
    activoNoCorrienteCentimos: 0n,
    pasivoNoCorrienteCentimos: 0n,
    patrimonioNetoCentimos: 0n,
    deudaFinancieraCentimos: 0n,
    clientesCentimos: 0n,
    proveedoresCentimos: 0n,
  };
  const sinClasificar = new Set<string>();
  for (const s of saldos) {
    const n = s.netoDeudorCentimos;
    if (n === 0n) continue;
    if (esCuentaDeResultados(s.codigo)) {
      b.patrimonioNetoCentimos -= n;
      continue;
    }
    const m = masa(s);
    switch (m) {
      case 'anc':
        b.activoNoCorrienteCentimos += n;
        break;
      case 'pn':
        b.patrimonioNetoCentimos -= n;
        break;
      case 'pnc':
        b.pasivoNoCorrienteCentimos -= n;
        break;
      case 'pc':
        b.pasivoCorrienteCentimos -= n;
        break;
      case 'existencias':
      case 'tesoreria':
      case 'deudores':
      case 'inversiones_cp':
        b.activoCorrienteCentimos += n;
        if (m === 'existencias') b.existenciasCentimos += n;
        if (m === 'tesoreria') b.efectivoCentimos += n;
        break;
      default:
        sinClasificar.add(s.codigo);
        continue;
    }
    if (s.deudaFinanciera || /^(170|174|520|524)/.test(s.codigo))
      b.deudaFinancieraCentimos -= n;
    if (
      s.ciclo === 'cliente' ||
      s.ciclo === 'cliente_retencion' ||
      (s.ciclo == null && /^(43[0-7]|490)/.test(s.codigo))
    )
      b.clientesCentimos += n;
    if (
      s.ciclo === 'proveedor' ||
      s.ciclo === 'acreedor' ||
      (s.ciclo == null && /^(40[0-6]|41)/.test(s.codigo))
    )
      b.proveedoresCentimos -= n;
  }
  const cobertura: CoberturaFinanciera =
    !saldos.length || opciones.cobertura === 'sin_datos'
      ? 'sin_datos'
      : sinClasificar.size || opciones.cobertura === 'parcial'
        ? 'parcial'
        : 'completa';
  const disponible = cobertura === 'completa';
  const anual = opciones.ultimosDoceMeses?.length
    ? flujos(opciones.ultimosDoceMeses)
    : undefined;
  return {
    cobertura,
    sinClasificar: [...sinClasificar].sort(),
    masas: b,
    descuadreCentimos:
      b.activoNoCorrienteCentimos +
      b.activoCorrienteCentimos -
      b.patrimonioNetoCentimos -
      b.pasivoNoCorrienteCentimos -
      b.pasivoCorrienteCentimos,
    liquidez: disponible ? ratiosLiquidez(b) : null,
    solvencia: disponible ? ratiosSolvencia(b, anual) : null,
    nofCentimos: disponible ? nof(b) : null,
    flujos: disponible ? flujos(saldos) : null,
  };
}

export function nof(b: {
  existenciasCentimos: bigint;
  clientesCentimos: bigint;
  proveedoresCentimos: bigint;
}) {
  return b.existenciasCentimos + b.clientesCentimos - b.proveedoresCentimos;
}

export function cicloCaja(p: {
  existenciasCentimos: bigint;
  aprovisionamientosCentimos: bigint;
  diasPeriodo: bigint;
  pmcDias: bigint | null;
  pmpDias: bigint | null;
}) {
  if (p.diasPeriodo <= 0n) throw new RangeError('Periodo sin días');
  const diasExistencias =
    p.existenciasCentimos >= 0n && p.aprovisionamientosCentimos > 0n
      ? mulDivRound(
          p.existenciasCentimos,
          p.diasPeriodo,
          p.aprovisionamientosCentimos,
        )
      : null;
  return {
    diasExistencias,
    cicloDias:
      diasExistencias === null || p.pmcDias === null || p.pmpDias === null
        ? null
        : diasExistencias + p.pmcDias - p.pmpDias,
  };
}
