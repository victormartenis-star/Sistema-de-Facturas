import {
  cicloCajaQuerySchema,
  ROLES_INTERNOS,
  ROLES_LECTURA_ADMINISTRACION,
  ROLES_RESTRINGIDOS_POR_OBRA,
  tieneRol,
  type CicloCajaQuery,
  type DecisionOfertaInput,
  type MorosidadDto,
  type OfertaProntoPagoDto,
  type PeriodosMediosDto,
} from '@erp/shared';
import { nuevoUuid } from './api-error';
import { eurosCentimos } from './importes';

export interface FiltrosLiquidez {
  ejercicio: string;
  fecha: string;
  obra: string;
  centro: string;
  terceroId: string;
  metodo: CicloCajaQuery['metodo'];
}

export function accesoLiquidez(rol: string | undefined) {
  return {
    plazos: tieneRol(rol, ROLES_INTERNOS),
    empresa: tieneRol(rol, ROLES_LECTURA_ADMINISTRACION),
    porObra: tieneRol(rol, ROLES_RESTRINGIDOS_POR_OBRA),
  };
}

/** Un solo contrato para los informes. Sin fecha, corta a 31 de diciembre. */
export function consultaLiquidez(
  f: FiltrosLiquidez,
  acceso: ReturnType<typeof accesoLiquidez>,
  pagina = 1,
): { q: CicloCajaQuery; aviso?: never } | { q?: never; aviso: string } {
  if (acceso.porObra && !f.obra && !f.centro)
    return { aviso: 'Selecciona una de tus obras para consultar sus plazos.' };
  const r = cicloCajaQuerySchema.safeParse({
    ejercicio: f.ejercicio,
    fecha: f.fecha || undefined,
    // El centro ya delimita su obra y la API admite una sola dimensión.
    obra: (!f.centro && f.obra) || undefined,
    centro: f.centro || undefined,
    terceroId: f.terceroId || undefined,
    metodo: f.metodo,
    pagina,
  });
  return r.success
    ? { q: r.data }
    : {
        aviso:
          'Indica un ejercicio entre 2000 y 2100 y una fecha de corte de ese ejercicio.',
      };
}

export const COBERTURAS = {
  completa: 'Cobertura completa',
  parcial: 'Cobertura parcial',
  sin_datos: 'Sin datos',
};
export const TRAMOS: Record<keyof MorosidadDto['tramos'], string> = {
  no_vencido: 'No vencido',
  d0_30: '0–30 días',
  d31_60: '31–60 días',
  d61_90: '61–90 días',
  mas_90: 'Más de 90 días',
};
export const MOTIVOS = {
  rectificativa: 'rectificadas o rectificativas',
  importes: 'con importes no válidos',
  descuadre: 'cuyos vencimientos no cuadran',
  fecha: 'con cobros o pagos anteriores a la factura',
};
export const ESTADOS_OFERTA: Record<OfertaProntoPagoDto['estado'], string> = {
  propuesta: 'Propuesta',
  aceptada: 'Aceptada',
  rechazada: 'Rechazada',
  anulada: 'Anulada',
};

export function importe(centimos: string | null, moneda: string) {
  if (centimos === null) return '—';
  const texto = eurosCentimos(centimos);
  return moneda === 'EUR' ? texto : texto.replace('€', moneda);
}
export const dias = (n: string | null) =>
  n === null ? 'Sin base' : `${n} ${n === '1' ? 'día' : 'días'}`;

/** 10 000 pb son una vez. Redondea a dos decimales, alejándose de cero. */
export function veces(bps: string | null) {
  if (bps === null) return '—';
  const v = BigInt(bps);
  const c = ((v < 0n ? -v : v) + 50n) / 100n;
  return `${v < 0n && c ? '−' : ''}${c / 100n},${(c % 100n).toString().padStart(2, '0')}`;
}

/** "2,5" → 250 puntos básicos. Nulo si no es un porcentaje con dos decimales. */
export function pctABps(texto: string): number | null {
  const m = /^(\d{1,3})(?:[.,](\d{1,2}))?$/.exec(texto.trim());
  return m
    ? Number(BigInt(m[1]) * 100n + BigInt((m[2] ?? '').padEnd(2, '0')))
    : null;
}

export function resumenExcluidas(
  excluidas: MorosidadDto['excluidas'],
): string[] {
  return Object.entries(MOTIVOS).flatMap(([motivo, texto]) => {
    const n = excluidas.filter((e) => e.motivo === motivo).length;
    return n ? [`${n} ${texto}`] : [];
  });
}

type Operacion = PeriodosMediosDto['detalle']['datos'][number];
export function vencimientoDe(o: Pick<Operacion, 'fecha' | 'diasVencidos'>) {
  const dia = BigInt(Date.parse(`${o.fecha}T00:00:00Z`)) / 86400000n;
  const vence = (dia - BigInt(o.diasVencidos)) * 86400000n;
  return new Date(Number(vence)).toISOString().slice(0, 10);
}
/** Vencimientos ordinarios de compra, abiertos y aún no vencidos al corte. */
export function candidatasProntoPago(operaciones: readonly Operacion[]) {
  return operaciones
    .filter(
      (o) =>
        o.tipo === 'compra' &&
        o.estado === 'pendiente' &&
        !o.retencion &&
        BigInt(o.diasVencidos) < 0n,
    )
    .map((o) => ({ ...o, fechaVencimiento: vencimientoDe(o) }));
}

/** La API repite estas comprobaciones, incluida la segregación de funciones. */
export function puedeDecidir(
  o: Pick<OfertaProntoPagoDto, 'estado' | 'creadaPor' | 'version'>,
  decision: DecisionOfertaInput['estado'],
  gestion: boolean,
  usuarioId: string,
) {
  if (!gestion || !Number.isInteger(o.version) || o.version < 1) return false;
  if (decision === 'anulada')
    return o.estado === 'propuesta' || o.estado === 'aceptada';
  if (o.estado !== 'propuesta') return false;
  return decision === 'rechazada' || o.creadaPor !== usuarioId;
}

/** Misma petición, misma clave hasta que termine bien. Otra petición, otra clave. */
export function clavesPorPeticion(generar: () => string = nuevoUuid) {
  const claves = new Map<string, string>();
  return {
    de(peticion: unknown) {
      const id = JSON.stringify(peticion);
      const clave = claves.get(id) ?? generar();
      claves.set(id, clave);
      return clave;
    },
    completar: (peticion: unknown) => claves.delete(JSON.stringify(peticion)),
  };
}
