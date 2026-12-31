import {
  limitesPeriodo,
  type ImportarCirbeInput,
  type MetricaCovenant,
  type ResultadoCovenant,
  type TipoColocacion,
  type TipoPosicion,
} from '@erp/shared';
import { centimos68 } from './comercial';
import { eurosCentimos, pctBps } from './importes';

export const TIPO_POSICION: Record<TipoPosicion, string> = {
  cuenta: 'Cuenta',
  poliza: 'Póliza de crédito',
  leasing: 'Leasing',
  avales: 'Línea de avales',
  prestamo: 'Préstamo',
  confirming: 'Confirming',
  factoring: 'Factoring',
  descuento: 'Descuento',
};
export const METRICA: Record<MetricaCovenant, string> = {
  dfn_ebitda: 'Deuda neta / EBITDA (máximo)',
  endeudamiento: 'Endeudamiento (máximo)',
  autonomia: 'Autonomía financiera (mínimo)',
  cobertura_intereses: 'Cobertura de intereses (mínimo)',
  liquidez_general: 'Liquidez general (mínimo)',
  fondos_propios: 'Fondos propios (mínimo)',
};
export const RESULTADO: Record<
  ResultadoCovenant,
  { texto: string; luz: string }
> = {
  cumple: { texto: 'Cumple', luz: '🟢' },
  en_riesgo: { texto: 'En riesgo', luz: '🟡' },
  incumplido: { texto: 'Incumplido', luz: '🔴' },
  sin_datos: { texto: 'Sin datos', luz: '⚪' },
};
export const TIPO_COLOCACION: Record<TipoColocacion, string> = {
  deposito: 'Depósito',
  cuenta_remunerada: 'Cuenta remunerada',
  letras: 'Letras',
};

/** Cómo se lee cada métrica: euros, porcentaje o veces. */
export const unidadDe = (m: MetricaCovenant) =>
  m === 'fondos_propios'
    ? '€'
    : m === 'endeudamiento' || m === 'autonomia'
      ? '%'
      : 'veces';

/** Umbral o valor de un covenant; 40000 pb son «4,00 veces». */
export function valorCovenant(m: MetricaCovenant, v: string | null): string {
  if (v === null) return '—';
  const unidad = unidadDe(m);
  if (unidad === '€') return eurosCentimos(v);
  if (unidad === '%') return pctBps(v);
  const n = BigInt(v);
  const a = n < 0n ? -n : n;
  // Hasta 4 decimales: dos ocultarían que no se llega por poco.
  const decimales = (a % 10_000n)
    .toString()
    .padStart(4, '0')
    .replace(/0{1,2}$/, '');
  return `${n < 0n ? '−' : ''}${a / 10_000n},${decimales} veces`;
}

/** Umbral escrito en su unidad → texto entero de la API. */
export function umbralDe(m: MetricaCovenant, texto: string): string | null {
  const c = centimos68(texto);
  return c && unidadDe(m) === 'veces' ? (BigInt(c) * 100n).toString() : c;
}

/** «10,15» → 1015 pb, con la misma lectura exacta que un importe. */
export function pbDe(texto: string | undefined): number | undefined {
  const c = texto ? centimos68(texto) : null;
  return c === null ? undefined : Number(c);
}

/** «2026-02» → «2026-02-28»; nulo si no es un mes. */
export function finDeMes(mes: string): string | null {
  const m = /^(\d{4})-(0[1-9]|1[0-2])$/.exec(mes);
  return m ? limitesPeriodo(Number(m[1]), Number(m[2])).hasta : null;
}

/** «2026-01-15» → «2025-12». */
export function mesAnterior(fecha: string): string {
  const a = Number(fecha.slice(0, 4));
  const m = Number(fecha.slice(5, 7));
  return m === 1
    ? `${a - 1}-12`
    : `${fecha.slice(0, 4)}-${String(m - 1).padStart(2, '0')}`;
}

/**
 * Líneas de la CIRBE, una por renglón:
 * «entidad;código;financiero|avales;dispuesto;disponible» (el código puede ir
 * vacío). Nulo si alguna no se entiende.
 */
export function lineasCirbe(
  texto: string,
): ImportarCirbeInput['lineas'] | null {
  const lineas: ImportarCirbeInput['lineas'] = [];
  for (const renglon of texto.split('\n').filter((l) => l.trim())) {
    const c = renglon.split(';').map((x) => x.trim());
    const [entidad, codigo, clase] = c;
    const dispuestoCentimos = centimos68(c[3] ?? '');
    const disponibleCentimos = centimos68(c[4] ?? '');
    if (
      c.length !== 5 ||
      !entidad ||
      (clase !== 'financiero' && clase !== 'avales') ||
      dispuestoCentimos === null ||
      disponibleCentimos === null
    )
      return null;
    lineas.push({
      entidad,
      ...(codigo && { codigoEntidad: codigo }),
      clase,
      dispuestoCentimos,
      disponibleCentimos,
    });
  }
  return lineas.length ? lineas : null;
}
