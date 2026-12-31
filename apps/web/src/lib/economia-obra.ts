import type {
  EscalonCascada,
  EstadoCierreObra,
  EstadoRiesgoObra,
  RiesgoObraDto,
  TipoRiesgoObra,
} from '@erp/shared';
import { AMBAR, GRIS, ROJO, VERDE, type Etiquetas } from './cuentas-auditoria';
import { eurosCentimos, pctBps } from './importes';

export const NOMBRE_ESCALON: Record<EscalonCascada, string> = {
  estudio: 'Estudio',
  contratado: 'Contratado',
  objetivo: 'Objetivo',
  real: 'Real a la fecha',
  fin_obra: 'Previsto a fin de obra',
};

export const NOMBRE_RIESGO: Record<TipoRiesgoObra, string> = {
  perdida_prevista: 'Pérdida prevista',
  margen_bajo_objetivo: 'Margen por debajo del objetivo',
  desviacion_coste: 'Desviación de coste',
  cpi_bajo: 'Eficiencia de coste baja (CPI)',
  spi_bajo: 'Retraso sobre el plan (SPI)',
  produccion_sin_certificar: 'Producción sin certificar',
  cobro_atascado: 'Cobro atascado',
  retenciones_atascadas: 'Retenciones vencidas sin cobrar',
  modificados_pendientes: 'Modificados sin resolver',
};

export const ESTADO_RIESGO: Etiquetas<EstadoRiesgoObra> = {
  abierta: { texto: 'Abierto', clase: ROJO },
  reconocida: { texto: 'Visto', clase: AMBAR },
  resuelta: { texto: 'Resuelto', clase: VERDE },
};

export const ESTADO_CIERRE: Etiquetas<EstadoCierreObra> = {
  borrador: { texto: 'Borrador', clase: GRIS },
  aprobada: { texto: 'Aprobada', clase: VERDE },
};

/** Importe en céntimos; nulo es que falta el dato. */
export const importe65 = (c: string | null | undefined) =>
  c == null ? '—' : eurosCentimos(c);

/** Margen en puntos básicos. */
export const margen65 = (pb: number | null | undefined) =>
  pb == null ? '—' : pctBps(pb);

/** CPI o SPI en escala ×10 000 → "0,95"; sin dato, "—". */
export function indice65(v: string | null): string {
  if (v === null) return '—';
  const n = BigInt(v);
  const a = n < 0n ? -n : n;
  return `${n < 0n ? '-' : ''}${a / 10_000n},${((a % 10_000n) / 100n).toString().padStart(2, '0')}`;
}

/** Meses de cartera en centésimas → "4,80 meses". */
export const meses65 = (c: number | null | undefined) =>
  c == null
    ? 'Sin producción en 12 meses'
    : `${Math.trunc(c / 100)},${String(c % 100).padStart(2, '0')} meses`;

/** Valor y umbral del aviso, en la unidad de cada tipo. */
export function textoAvisoRiesgo(
  a: Pick<RiesgoObraDto, 'tipo' | 'valor' | 'umbral'>,
): string {
  switch (a.tipo) {
    case 'cpi_bajo':
    case 'spi_bajo':
      return `${indice65(a.valor)} (mínimo ${indice65(a.umbral)})`;
    case 'margen_bajo_objetivo':
      return `${pctBps(a.valor)} (objetivo ${pctBps(a.umbral)})`;
    case 'produccion_sin_certificar':
      return `${a.valor} días sin certificar (límite ${a.umbral})`;
    case 'cobro_atascado':
      return `${eurosCentimos(a.valor)} vencidos hace más de ${a.umbral} días`;
    case 'modificados_pendientes':
      return `${a.valor} sin resolver`;
    default:
      return eurosCentimos(a.valor);
  }
}

/** Mes anterior al de hoy, AAAA-MM: el último cerrado. */
export function mesAnterior(hoy = new Date()): string {
  const d = new Date(Date.UTC(hoy.getFullYear(), hoy.getMonth() - 1, 1));
  return d.toISOString().slice(0, 7);
}
