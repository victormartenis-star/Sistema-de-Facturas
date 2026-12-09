import { centsToNumeric } from '@erp/shared';

const formatoEntero = new Intl.NumberFormat('es-ES');

/** Conserva los céntimos aunque el importe exceda la precisión de Number. */
export function eurosCentimos(centimos: string): string {
  const valor = BigInt(centimos);
  const [entero, decimales] = centsToNumeric(valor < 0n ? -valor : valor).split(
    '.',
  );
  return `${valor < 0n ? '−' : ''}${formatoEntero.format(BigInt(entero))},${decimales} €`;
}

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
