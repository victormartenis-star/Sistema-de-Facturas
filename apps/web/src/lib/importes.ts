import {
  centsToNumeric,
  computeInvoiceAmounts,
  payableAmount,
} from '@erp/shared';

/** Mayor importe que admite la API (`numeric(14,2)`). */
const IMPORTE_MAXIMO = 999_999_999_999.99;

/**
 * Totales de la vista previa de una factura, con el mismo cálculo que la API.
 * `null` si algún importe se sale de rango: el formulario avisa y no se rompe.
 */
export function totalesPrevios(
  lineas: { baseAmount: number; vatPct: number }[],
  isp: boolean,
  retentionPct: number,
) {
  try {
    const t = computeInvoiceAmounts(lineas, isp, retentionPct);
    const liquido = payableAmount(t.totalAmount, t.retentionAmount);
    const importes = [...lineas.map((l) => l.baseAmount), t.baseAmount];
    return [...importes, t.vatAmount, t.totalAmount, t.retentionAmount].every(
      (i) => Math.abs(i) <= IMPORTE_MAXIMO,
    )
      ? { ...t, liquido }
      : null;
  } catch {
    return null;
  }
}

const formatoEntero = new Intl.NumberFormat('es-ES');

/** Conserva los céntimos aunque el importe exceda la precisión de Number. */
export function eurosCentimos(centimos: string): string {
  const valor = BigInt(centimos);
  const [entero, decimales] = centsToNumeric(valor < 0n ? -valor : valor).split(
    '.',
  );
  return `${valor < 0n ? '−' : ''}${formatoEntero.format(BigInt(entero))},${decimales} €`;
}

/** Céntimos en otra moneda: igual que en euros, con su código. */
export const centimosEnMoneda = (centimos: string, moneda: string) =>
  moneda === 'EUR'
    ? eurosCentimos(centimos)
    : eurosCentimos(centimos).replace('€', moneda);

/** Puntos básicos (texto entero) → "69,57 %" sin pasar por flotantes. */
export function pctBps(bps: string | number | null): string {
  if (bps === null) return '—';
  const v = BigInt(bps);
  const neg = v < 0n;
  const a = neg ? -v : v;
  return `${neg ? '-' : ''}${a / 100n},${(a % 100n).toString().padStart(2, '0')} %`;
}

/** "1.234,5" / "-50" → céntimos en texto; null si no es un importe válido. */
export function eurosATextoCentimos(entrada: string): string | null {
  const s = entrada.trim().replace(/\s|€/g, '').replace(/\./g, '');
  const m = /^(-?)(\d+)(?:,(\d{1,2}))?$/.exec(s);
  if (!m) return null;
  const c = BigInt(m[2]) * 100n + BigInt((m[3] ?? '').padEnd(2, '0') || '0');
  return c === 0n ? null : `${m[1]}${c}`;
}
