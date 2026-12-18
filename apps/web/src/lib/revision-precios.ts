import {
  indiceAMicro,
  microATexto,
  type EstadoClasificacion,
  type EstadoFormulaRevision,
  type EstadoReclamacionDemora,
  type EstadoRevisionPrecios,
  type ImportarIndicesInput,
  type MotivoSinRevision,
} from '@erp/shared';
import { AMBAR, GRIS, ROJO, VERDE, type Etiquetas } from './cuentas-auditoria';

export const ESTADO_FORMULA: Etiquetas<EstadoFormulaRevision> = {
  borrador: { texto: 'Borrador', clase: GRIS },
  vigente: { texto: 'Vigente', clase: VERDE },
  anulada: { texto: 'Anulada', clase: ROJO },
};

export const ESTADO_REVISION: Etiquetas<EstadoRevisionPrecios> = {
  calculada: { texto: 'Calculada', clase: AMBAR },
  facturada: { texto: 'Facturada', clase: VERDE },
  anulada: { texto: 'Anulada', clase: ROJO },
};

export const ESTADO_RECLAMACION: Etiquetas<EstadoReclamacionDemora> = {
  reclamada: { texto: 'Reclamada', clase: AMBAR },
  cobrada: { texto: 'Cobrada', clase: VERDE },
  anulada: { texto: 'Anulada', clase: ROJO },
};

export const ESTADO_CLASIFICACION: Etiquetas<EstadoClasificacion> = {
  vigente: { texto: 'Vigente', clase: VERDE },
  por_caducar: { texto: 'Por caducar', clase: AMBAR },
  caducada: { texto: 'Caducada', clase: ROJO },
};

export const MOTIVO_SIN_REVISION: Record<MotivoSinRevision, string> = {
  plazo_minimo: 'Dentro del plazo mínimo',
  ejecutado_minimo: 'Sin alcanzar el ejecutado mínimo',
  periodo_excluido: 'Periodo excluido',
  sin_produccion: 'Sin producción en el periodo',
};

/** Millonésimas → «1,035000»; con decimales, recorta: «1,035». */
export function kt67(micro: string, decimales = 6): string {
  const [ent, dec] = microATexto(BigInt(micro)).split('.');
  return decimales > 0 ? `${ent},${dec!.slice(0, decimales)}` : ent!;
}

/** «12,5» → 1250 pb; nulo si no es un porcentaje de 0 a 100 con 2 decimales. */
export function pbDe(texto: string): number | null {
  const m = /^(\d{1,3})(?:,(\d{1,2}))?$/.exec(texto.trim());
  if (!m) return null;
  const v = Number(m[1]) * 100 + Number((m[2] ?? '').padEnd(2, '0'));
  return v <= 10_000 ? v : null;
}

/**
 * Términos de la fórmula, uno por línea: «índice; porcentaje» →
 * { indice: 'C', coeficientePb: 1500 }. Nulo si alguna línea no se entiende;
 * que sumen 100 % con la parte fija lo valida el esquema.
 */
export function terminosDe(
  texto: string,
): { indice: string; coeficientePb: number }[] | null {
  const terminos: { indice: string; coeficientePb: number }[] = [];
  for (const linea of texto.split('\n')) {
    if (!linea.trim()) continue;
    const [indice, pct, ...resto] = linea.split(';');
    const pb = pct === undefined ? null : pbDe(pct);
    if (resto.length || !indice?.trim() || pb === null) return null;
    terminos.push({ indice: indice.trim(), coeficientePb: pb });
  }
  return terminos;
}

/**
 * Valores de índices, uno por línea: «código; AAAA-MM; valor[; definitivo]».
 * El valor admite coma o punto decimal y se envía con punto. Nulo si alguna
 * línea no se entiende.
 */
export function indicesDe(
  texto: string,
): ImportarIndicesInput['indices'] | null {
  const indices: ImportarIndicesInput['indices'] = [];
  for (const linea of texto.split('\n')) {
    if (!linea.trim()) continue;
    const [codigo, periodo, valor, marca, ...resto] = linea
      .split(';')
      .map((p) => p.trim());
    const v = valor?.replace(',', '.') ?? '';
    if (resto.length || !codigo || !periodo || !/^\d+(\.\d+)?$/.test(v))
      return null;
    if (marca !== undefined && marca !== '' && marca !== 'definitivo')
      return null;
    try {
      indiceAMicro(v);
    } catch {
      return null;
    }
    indices.push({ codigo, periodo, valor: v, definitivo: !!marca });
  }
  return indices;
}
