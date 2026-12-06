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
