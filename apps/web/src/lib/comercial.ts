import type {
  EstadoOferta,
  EtapaOportunidad,
  LineaEstudioInput,
} from '@erp/shared';
import { AMBAR, GRIS, ROJO, VERDE, type Etiquetas } from './cuentas-auditoria';
import { eurosCentimos, pctBps } from './importes';

const AZUL = 'bg-sky-100 text-sky-800';

export const ETAPA: Etiquetas<EtapaOportunidad> = {
  prospecto: { texto: 'Prospecto', clase: GRIS },
  estudio: { texto: 'En estudio', clase: AZUL },
  presentada: { texto: 'Presentada', clase: AMBAR },
  adjudicada: { texto: 'Adjudicada', clase: VERDE },
  perdida: { texto: 'Perdida', clase: ROJO },
  descartada: { texto: 'Descartada', clase: GRIS },
};

export const ESTADO_OFERTA: Etiquetas<EstadoOferta> = {
  borrador: { texto: 'Borrador', clase: GRIS },
  presentada: { texto: 'Presentada', clase: AMBAR },
  adjudicada: { texto: 'Adjudicada', clase: VERDE },
  perdida: { texto: 'Perdida', clase: ROJO },
  sustituida: { texto: 'Sustituida', clase: GRIS },
};

/** «-5,5» → -550 pb: margen de -99,99 % a 99,99 %; nulo si no se entiende. */
export function margenDe(texto: string): number | null {
  const m = /^(-?)(\d{1,2})(?:,(\d{1,2}))?$/.exec(texto.trim());
  if (!m) return null;
  const v = Number(m[2]) * 100 + Number((m[3] ?? '').padEnd(2, '0'));
  return m[1] ? -v : v;
}

/** Céntimos en texto → euros; nulo, «—». */
export const importe68 = (c: string | null | undefined) =>
  c == null ? '—' : eurosCentimos(c);

/** Puntos básicos como porcentaje; nulo, «—». */
export const pb68 = (pb: number | null | undefined) =>
  pb == null ? '—' : pctBps(pb);

const MILES = /^(\d{1,3}(?:\.\d{3})+|\d+)(?:,(\d+))?$/;

/** «1.000,5» → milésimas en texto («1000500»); nulo si no se entiende o pasa de 3 decimales. */
export function milesimasDe(texto: string): string | null {
  const m = MILES.exec(texto.trim());
  if (!m || (m[2] ?? '').length > 3) return null;
  return (
    BigInt(m[1]!.replace(/\./g, '')) * 1000n +
    BigInt((m[2] ?? '').padEnd(3, '0'))
  ).toString();
}

/** Euros «12,34» o «1.234,5» → céntimos en texto; nulo si no se entiende. */
export function centimos68(texto: string): string | null {
  const m = MILES.exec(texto.trim().replace(/\s|€/g, ''));
  if (!m || (m[2] ?? '').length > 2) return null;
  return (
    BigInt(m[1]!.replace(/\./g, '')) * 100n +
    BigInt((m[2] ?? '').padEnd(2, '0'))
  ).toString();
}

/** Milésimas → «2.500,500». */
export function cantidad68(milesimas: string): string {
  const v = BigInt(milesimas);
  const ent = new Intl.NumberFormat('es-ES', { useGrouping: true }).format(
    v / 1000n,
  );
  return `${ent},${(v % 1000n).toString().padStart(3, '0')}`;
}

/**
 * Líneas del estudio, una por fila: «código; concepto; unidad; cantidad;
 * coste unitario en euros». El coste puede quedar vacío (falta). Nulo si
 * alguna fila no se entiende; códigos repetidos los rechaza el esquema.
 */
export function lineasDe(texto: string): LineaEstudioInput[] | null {
  const lineas: LineaEstudioInput[] = [];
  for (const fila of texto.split('\n')) {
    if (!fila.trim()) continue;
    const p = fila.split(';').map((x) => x.trim());
    if (p.length !== 5 || !p[0] || !p[1]) return null;
    const cantidad = milesimasDe(p[3]!);
    const coste = p[4] ? centimos68(p[4]) : null;
    if (cantidad === null || (p[4] && coste === null)) return null;
    lineas.push({
      codigo: p[0],
      concepto: p[1],
      unidad: p[2]!,
      cantidadMilesimas: cantidad,
      costeUnitarioCentimos: coste,
      origen: 'manual',
    });
  }
  return lineas;
}

/** Al revés que `lineasDe`, para corregir un estudio en el formulario. */
export function textoLineas(
  lineas: readonly {
    codigo: string;
    concepto: string;
    unidad: string;
    cantidadMilesimas: string;
    costeUnitarioCentimos: string | null;
  }[],
): string {
  return lineas
    .map((l) =>
      [
        l.codigo,
        l.concepto,
        l.unidad,
        cantidad68(l.cantidadMilesimas).replace(/\./g, ''),
        l.costeUnitarioCentimos === null
          ? ''
          : eurosCentimos(l.costeUnitarioCentimos)
              .replace(/\s?€$/, '')
              .replace(/\./g, ''),
      ].join('; '),
    )
    .join('\n');
}
