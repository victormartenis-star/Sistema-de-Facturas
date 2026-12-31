import {
  CODIGOS_ERROR_PLAN_COSTE,
  type PlanCosteLineaDto,
  type SeguimientoPlanCosteDto,
  type SemaforoPlan,
} from '@erp/shared';

/**
 * Opción 4 · Fase 41 (Bloque B) — utilidades puras de la vista del plan de
 * costes: rejilla centro × mes en céntimos BigInt, semáforo por centro y
 * avisos/bloqueos emergentes del control preventivo (cabecera
 * `X-Budget-Warning` y errores `COST_PLAN_EXCEEDED` /
 * `COST_PLAN_CATCH_ALL_ACCOUNT`). Sin flotantes.
 */

export const MESES_CORTOS = [
  'Ene',
  'Feb',
  'Mar',
  'Abr',
  'May',
  'Jun',
  'Jul',
  'Ago',
  'Sep',
  'Oct',
  'Nov',
  'Dic',
] as const;

export interface FilaRejilla {
  centroId: string;
  meses: bigint[];
  anual: bigint;
}

/** Suma por centro las clases de cada mes (orden de primera aparición). */
export function rejillaCentroMes(lineas: PlanCosteLineaDto[]): {
  filas: FilaRejilla[];
  totalMeses: bigint[];
  total: bigint;
} {
  const porCentro = new Map<string, FilaRejilla>();
  for (const l of lineas) {
    let f = porCentro.get(l.centroId);
    if (!f) {
      f = { centroId: l.centroId, meses: Array(12).fill(0n), anual: 0n };
      porCentro.set(l.centroId, f);
    }
    l.mesesCentimos.forEach((m, i) => {
      f.meses[i] += BigInt(m);
    });
    f.anual += BigInt(l.anualCentimos);
  }
  const filas = [...porCentro.values()];
  const totalMeses = Array.from({ length: 12 }, (_, i) =>
    filas.reduce((s, f) => s + f.meses[i], 0n),
  );
  return { filas, totalMeses, total: filas.reduce((s, f) => s + f.anual, 0n) };
}

export const ESTILO_SEMAFORO: Record<SemaforoPlan, string> = {
  verde: 'bg-emerald-100 text-emerald-700',
  ambar: 'bg-amber-100 text-amber-700',
  rojo: 'bg-red-100 text-red-700',
};

export const TEXTO_SEMAFORO: Record<SemaforoPlan, string> = {
  verde: 'En plan',
  ambar: 'Aviso (≥ umbral)',
  rojo: 'Excedido',
};

/** Semáforo de cada centro del seguimiento, por id. */
export function semaforosPorCentro(
  s: SeguimientoPlanCosteDto | undefined,
): Map<string, SemaforoPlan> {
  return new Map((s?.centros ?? []).map((c) => [c.centroId, c.semaforo]));
}

/** "1.234,56" → "123456" (≥ 0, sin flotantes); null si no es válido. */
export function eurosACentimosPlan(entrada: string): string | null {
  const s = entrada.trim().replace(/\s|€/g, '').replace(/\./g, '');
  if (s === '') return null;
  const m = /^(\d{1,14})(?:,(\d{1,2}))?$/.exec(s);
  if (!m) return null;
  return (
    BigInt(m[1]) * 100n +
    BigInt((m[2] ?? '').padEnd(2, '0') || '0')
  ).toString();
}

/** Doce pesos enteros "3,3,2,…" → array; null si no son 12 enteros ≥ 0. */
export function pesosEstacionales(entrada: string): number[] | null {
  const partes = entrada
    .split(/[;,\s]+/)
    .map((p) => p.trim())
    .filter(Boolean);
  if (partes.length !== 12 || partes.some((p) => !/^\d{1,7}$/.test(p)))
    return null;
  const pesos = partes.map((p) => Number(p));
  return pesos.some((p) => p > 0) ? pesos : null;
}

/* Avisos y bloqueos emergentes. */

export const EVENTO_AVISO_PLAN = 'erp:aviso-plan-costes';

const CODIGOS_PLAN: readonly string[] = [
  CODIGOS_ERROR_PLAN_COSTE.excedido,
  CODIGOS_ERROR_PLAN_COSTE.cuentaCajon,
];

export interface AvisoPlan {
  tipo: 'aviso' | 'bloqueo';
  codigo: string;
  /** Centro o cuenta afectados (según el código). */
  centroId?: string;
  cuenta?: string;
  /** Exceso en céntimos (texto). */
  excesoCentimos?: string;
  mensaje?: string;
}

/**
 * `X-Budget-Warning: COST_PLAN_EXCEEDED; centro=…; exceso=123, BUDGET_…`
 * → avisos del plan de costes (los de otros controles se ignoran aquí).
 */
export function avisosDeCabecera(cabecera: string | null): AvisoPlan[] {
  if (!cabecera) return [];
  const out: AvisoPlan[] = [];
  for (const entrada of cabecera.split(',')) {
    const [codigo, ...pares] = entrada.split(';').map((p) => p.trim());
    if (!CODIGOS_PLAN.includes(codigo)) continue;
    const kv = new Map(
      pares.map((p) => {
        const i = p.indexOf('=');
        return [p.slice(0, i), p.slice(i + 1)] as const;
      }),
    );
    const exceso = kv.get('exceso');
    out.push({
      tipo: 'aviso',
      codigo,
      ...(kv.get('centro') ? { centroId: kv.get('centro') } : {}),
      ...(kv.get('cuenta') ? { cuenta: kv.get('cuenta') } : {}),
      ...(exceso && /^\d+$/.test(exceso) ? { excesoCentimos: exceso } : {}),
    });
  }
  return out;
}

/** Bloqueo del control preventivo a partir del código de un error de la API. */
export function bloqueoDeError(
  codigo: string | undefined,
  mensaje: string,
): AvisoPlan | null {
  if (!codigo || !CODIGOS_PLAN.includes(codigo)) return null;
  return { tipo: 'bloqueo', codigo, mensaje };
}

export function publicarAvisosPlan(avisos: AvisoPlan[]): void {
  if (avisos.length === 0 || typeof window === 'undefined') return;
  window.dispatchEvent(new CustomEvent(EVENTO_AVISO_PLAN, { detail: avisos }));
}

export function tituloAviso(a: AvisoPlan): string {
  const cajon = a.codigo === CODIGOS_ERROR_PLAN_COSTE.cuentaCajon;
  if (a.tipo === 'bloqueo')
    return cajon
      ? 'Operación bloqueada: cuenta cajón'
      : 'Operación bloqueada: excede el plan de costes';
  return cajon
    ? 'Aviso: importe alto en una cuenta cajón'
    : 'Aviso: la operación excede el plan de costes';
}
