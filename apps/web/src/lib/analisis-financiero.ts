import {
  comparativaYoYQuerySchema,
  ROLES_INTERNOS,
  ROLES_LECTURA_ADMINISTRACION,
  ROLES_RESTRINGIDOS_POR_OBRA,
  tieneRol,
  type AgrupacionYoY,
  type ComparativaYoYDto,
  type ComparativaYoYQuery,
} from '@erp/shared';
import { eurosCentimos, pctBps } from './importes';

export const AGRUPACIONES = {
  cuenta: 'Cuenta',
  grupo: 'Grupo',
  subgrupo: 'Subgrupo',
  epigrafe: 'Epígrafe',
  '629': 'Desglose 6291–6299',
  centro: 'Centro de coste',
} satisfies Record<AgrupacionYoY, string>;

export const MESES = [
  'Enero',
  'Febrero',
  'Marzo',
  'Abril',
  'Mayo',
  'Junio',
  'Julio',
  'Agosto',
  'Septiembre',
  'Octubre',
  'Noviembre',
  'Diciembre',
];

export interface FiltrosAnalisis {
  informe: 'yoy' | 'pyg';
  ejercicio: string;
  mes: string;
  agrupacion: AgrupacionYoY;
  cuenta: string;
  grupo: string;
  obra: string;
  centro: string;
}

export function accesoAnalisis(rol: string | undefined) {
  return {
    yoy: tieneRol(rol, ROLES_INTERNOS),
    pyg: tieneRol(rol, ROLES_LECTURA_ADMINISTRACION),
    porObra: tieneRol(rol, ROLES_RESTRINGIDOS_POR_OBRA),
  };
}

export function consultaAnalisis(
  f: FiltrosAnalisis,
  acceso: ReturnType<typeof accesoAnalisis>,
): { q: ComparativaYoYQuery; aviso?: never } | { q?: never; aviso: string } {
  if (!acceso[f.informe])
    return { aviso: 'Sin permiso para consultar este informe.' };
  if (acceso.porObra && !f.obra && !f.centro) {
    return { aviso: 'Selecciona una de tus obras para consultar sus saldos.' };
  }
  const r = comparativaYoYQuerySchema.safeParse({
    ejercicio: f.ejercicio,
    mes: f.mes,
    agrupacion: f.agrupacion,
    cuenta: f.cuenta || undefined,
    grupo: f.grupo || undefined,
    obra: f.obra || undefined,
    centro: f.centro || undefined,
  });
  if (r.success) return { q: r.data };
  const error = r.error.issues[0];
  const mensajes: Record<string, string> = {
    ejercicio: 'Indica un ejercicio entre 2000 y 2100.',
    mes: 'Elige un mes natural.',
    cuenta: 'La cuenta debe tener entre 3 y 12 dígitos.',
    grupo: 'El grupo debe tener entre 1 y 3 dígitos.',
  };
  return { aviso: mensajes[error.path[0]] ?? error.message };
}

export type Serie = ComparativaYoYDto['series'][number];
export type Periodo = Serie['meses'][number] | Serie['ytd'];

function conSigno(valor: string, formato: (v: string) => string) {
  return (BigInt(valor) > 0n ? '+' : '') + formato(valor).replace(/^-/, '−');
}

export function importesComparativa(p: Periodo) {
  const comparable =
    p.estado === 'comparable' &&
    p.actualCentimos !== null &&
    p.anteriorCentimos !== null;
  const baseCero =
    comparable &&
    p.anteriorCentimos !== null &&
    BigInt(p.anteriorCentimos) === 0n;
  return {
    actual: p.actualCentimos === null ? '—' : eurosCentimos(p.actualCentimos),
    anterior:
      p.anteriorCentimos === null ? '—' : eurosCentimos(p.anteriorCentimos),
    diferencia:
      comparable && p.variacionCentimos !== null
        ? conSigno(p.variacionCentimos, eurosCentimos)
        : '—',
    tasa:
      comparable && !baseCero && p.variacionBps !== null
        ? conSigno(p.variacionBps, pctBps)
        : '—',
    baseCero,
  };
}
