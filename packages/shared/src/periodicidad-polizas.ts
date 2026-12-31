/**
 * Opción 3 · Fase 39 — Periodicidad pactada de liquidación de intereses de
 * las pólizas de crédito (migración 0113). Reglas puras y deterministas
 * sobre fechas ISO (sin coma flotante ni zona horaria).
 *
 *  - Los periodos son naturales: mes, trimestre (mar/jun/sep/dic), semestre
 *    (jun/dic) o año (dic). El banco liquida el último día del periodo; el
 *    vencimiento de la póliza siempre liquida (corta el periodo).
 *  - El periodo pactado pendiente empieza en el fin (excluido) de la última
 *    liquidación vigente o, sin ninguna, en el inicio de la póliza.
 */
import { z } from 'zod';
import { addDays } from './calculo';

export const PERIODICIDADES_INTERESES = [
  'mensual',
  'trimestral',
  'semestral',
  'anual',
] as const;
export type PeriodicidadIntereses = (typeof PERIODICIDADES_INTERESES)[number];

export const PERIODICIDAD_INTERESES_LABELS: Record<
  PeriodicidadIntereses,
  string
> = {
  mensual: 'Mensual (fin de cada mes)',
  trimestral: 'Trimestral (31-mar, 30-jun, 30-sep, 31-dic)',
  semestral: 'Semestral (30-jun, 31-dic)',
  anual: 'Anual (31-dic)',
};

export const MESES_PERIODICIDAD_INTERESES: Record<
  PeriodicidadIntereses,
  number
> = { mensual: 1, trimestral: 3, semestral: 6, anual: 12 };

export const periodicidadInteresesSchema = z.enum(PERIODICIDADES_INTERESES);

/** Normaliza un valor guardado (desconocido o nulo → mensual, la de 38.2). */
export function periodicidadIntereses(
  valor: string | null | undefined,
): PeriodicidadIntereses {
  return (PERIODICIDADES_INTERESES as readonly string[]).includes(valor ?? '')
    ? (valor as PeriodicidadIntereses)
    : 'mensual';
}

/**
 * Último día del periodo natural de liquidación que contiene `fecha`,
 * acotado por el vencimiento de la póliza (si se indica).
 */
export function finPeriodoLiquidacion(
  fecha: string,
  periodicidad: PeriodicidadIntereses,
  vencimiento?: string,
): string {
  const [y, m] = fecha.split('-').map(Number);
  const meses = MESES_PERIODICIDAD_INTERESES[periodicidad];
  const ultimoMes = Math.ceil(m / meses) * meses;
  const primeroSiguiente =
    ultimoMes === 12
      ? `${y + 1}-01-01`
      : `${y}-${String(ultimoMes + 1).padStart(2, '0')}-01`;
  const fin = addDays(primeroSiguiente, -1);
  return vencimiento !== undefined && vencimiento < fin ? vencimiento : fin;
}

export interface PeriodoLiquidacionPactado {
  /** Incluido. */
  desde: string;
  /** Excluido (como `periodoHasta` de los movimientos de intereses). */
  hasta: string;
  /** Día en que el banco liquida (`hasta` − 1). */
  fechaLiquidacion: string;
}

/**
 * Siguiente periodo pactado por liquidar de una póliza: desde el fin de la
 * última liquidación vigente (o el inicio) hasta el fin del periodo natural
 * que lo contiene (o el vencimiento). null si ya está liquidada hasta el
 * vencimiento.
 */
export function periodoLiquidacionPactado(p: {
  inicio: string;
  vencimiento: string;
  liquidadoHasta: string | null;
  periodicidad: PeriodicidadIntereses;
}): PeriodoLiquidacionPactado | null {
  const desde =
    p.liquidadoHasta && p.liquidadoHasta > p.inicio
      ? p.liquidadoHasta
      : p.inicio;
  if (desde > p.vencimiento) return null;
  const fechaLiquidacion = finPeriodoLiquidacion(
    desde,
    p.periodicidad,
    p.vencimiento,
  );
  return { desde, hasta: addDays(fechaLiquidacion, 1), fechaLiquidacion };
}
