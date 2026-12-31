import type {
  CategoriaRiesgo,
  ControlSituacionDto,
  FrecuenciaControl,
  NivelRiesgo,
  SituacionControl,
} from '@erp/shared';
import { pbDe } from './bancos';
import { centimos68 } from './comercial';

export const NIVEL: Record<NivelRiesgo, { texto: string; luz: string }> = {
  bajo: { texto: 'Bajo', luz: '🟢' },
  medio: { texto: 'Medio', luz: '🟡' },
  alto: { texto: 'Alto', luz: '🟠' },
  critico: { texto: 'Crítico', luz: '🔴' },
};
export const CATEGORIA: Record<CategoriaRiesgo, string> = {
  financiero: 'Financiero',
  fiscal: 'Fiscal',
  legal: 'Legal',
  operativo: 'Operativo',
  obra: 'Obra',
  proveedor: 'Proveedor',
  cliente: 'Cliente',
  tecnologico: 'Tecnológico',
};
export const FRECUENCIA: Record<FrecuenciaControl, string> = {
  mensual: 'Mensual',
  trimestral: 'Trimestral',
  semestral: 'Semestral',
  anual: 'Anual',
};
export const SITUACION: Record<SituacionControl, string> = {
  eficaz: '🟢 Eficaz',
  ineficaz: '🔴 Ineficaz',
  sin_probar: '⚪ Sin probar',
  vencido: '🟠 Fuera de plazo',
};
export const situacionControl = (c: ControlSituacionDto): string =>
  c.situacion
    ? SITUACION[c.situacion]
    : c.estado === 'baja'
      ? `Baja: ${c.motivoBaja ?? ''}`
      : `Empieza el ${c.fechaInicio}`;
export const ESTADO_SINIESTRO = {
  abierto: 'Abierto',
  en_tramite: 'En trámite',
  cerrado: 'Cerrado',
  rechazado: 'Rechazado',
} as const;
export const TIPO_DEPENDENCIA = {
  proveedor: 'Proveedor',
  persona: 'Persona',
  sistema: 'Sistema',
} as const;

export const puntuacion = (
  puntos: number | null,
  nivel: NivelRiesgo | null,
): string =>
  puntos === null || nivel === null
    ? '⚪ Sin evaluar'
    : `${NIVEL[nivel].luz} ${NIVEL[nivel].texto} (${puntos})`;

/* ─────────────────────────── formularios ─────────────────────────── */

export type Valores = Record<string, string>;
export interface CampoFormulario {
  n: string;
  etiqueta: string;
  tipo?:
    | 'texto'
    | 'largo'
    | 'fecha'
    | 'entero'
    | 'euros'
    | 'porcentaje'
    | 'enteros'
    | 'marcas'
    | 'lista'
    | 'persona'
    | 'obra';
  opciones?: readonly (readonly [string, string])[];
  /** Lista cuyas opciones son números. */
  numerica?: boolean;
  /** Solo se muestra, y solo se envía, si se cumple. */
  si?: (v: Valores) => boolean;
}

/** Texto separado por comas, sin huecos. */
export const partes = (t: string | undefined): string[] =>
  (t ?? '')
    .split(',')
    .map((x) => x.trim())
    .filter(Boolean);

/**
 * Lo escrito → cuerpo de la API. Un campo vacío no se envía; uno ilegible va
 * como nulo para que lo rechace el esquema y no se confunda con vacío.
 */
export function cuerpoDe(
  campos: readonly CampoFormulario[],
  v: Valores,
): Record<string, unknown> {
  const d: Record<string, unknown> = {};
  for (const c of campos) {
    if (c.si && !c.si(v)) continue;
    const t = v[c.n]?.trim() ?? '';
    if (c.tipo === 'marcas') d[c.n] = partes(t);
    else if (c.tipo === 'enteros')
      d[c.n] = partes(t).map((x) => (/^\d+$/.test(x) ? Number(x) : null));
    else if (!t) continue;
    else if (c.tipo === 'euros') d[c.n] = centimos68(t);
    else if (c.tipo === 'porcentaje') d[c.n] = pbDe(t) ?? null;
    else if (c.tipo === 'entero' || c.numerica)
      d[c.n] = /^\d+$/.test(t) ? Number(t) : null;
    else d[c.n] = t;
  }
  return d;
}
