import type { TipoCuenta } from './contabilidad';

/** Masas del balance que admite una cuenta (Fase 53). */
export const MASAS_PGC = [
  'anc',
  'existencias',
  'deudores',
  'inversiones_cp',
  'tesoreria',
  'pn',
  'pnc',
  'pc',
] as const;
export type MasaPgc = (typeof MASAS_PGC)[number];

export interface CuentaClasificable {
  codigo: string;
  tipo: TipoCuenta;
  /** Debe menos haber. */
  netoDeudorCentimos: bigint;
  masaBalance?: string | null;
}

/**
 * Única clasificación por masas del ERP. Las plantillas iniciales de la 53 no
 * siempre traen masa: se respeta la asignada a la cuenta, incluidos los
 * auxiliares y las cuentas correctoras, y si no hay se deduce. Un saldo
 * contrario al normal resta en su masa; solo las cuentas corrientes 551, 552 y
 * 555 pasan al pasivo cuando son acreedoras. `null` = sin clasificar.
 */
export function masaPgc(s: CuentaClasificable): MasaPgc | null {
  if (s.masaBalance != null)
    return MASAS_PGC.find((m) => m === s.masaBalance) ?? null;
  const c = s.codigo;
  // Provisiones (14) y deudas a largo plazo (15, 18): el alta las propone como
  // patrimonio por ser del grupo 1, pero son pasivo no corriente.
  if (s.tipo === 'patrimonio') return /^1[458]/.test(c) ? 'pnc' : 'pn';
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
