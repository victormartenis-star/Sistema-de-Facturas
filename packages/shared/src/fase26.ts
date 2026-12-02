/**
 * Fase 26 — EAM predictivo, IoT/telemetría en tiempo real y mantenimiento
 * preventivo automático, encima del EAM de Fase 16 (`eam.ts`) y del IoT de
 * flota (`fleet-iot.ts`):
 *
 * 1. Las lecturas del dispositivo IoT (horas de motor, km y ciclos) se
 *    normalizan a lecturas de contador del maestro y pasan por la misma
 *    plausibilidad que la telemetría EAM (`24 h × (días + 1)` y su
 *    equivalente en km y ciclos), con deduplicación por referencia.
 * 2. Los planes con generación automática crean su orden preventiva al
 *    vencer (por contador o calendario), sin duplicar una orden viva.
 * 3. Repuestos reservados, consumidos y devueltos en la orden (al coste con
 *    que se consumieron) y costes operativos (combustible, seguro y otros)
 *    en el TCO y en la tarifa interna sugerida, sin cargos duplicados.
 *
 * Funciones puras, sin base de datos y sin reloj. Contadores en centésimas,
 * cantidades de stock en milésimas y dinero en céntimos, con BigInt.
 */

import { z } from 'zod';
import { daysBetween } from './calculo';
import {
  fromCents,
  mulDivRound,
  scaledToNumeric,
  toCents,
  toScaled,
} from './dinero';
import { cantidadStockSchema } from './almacen';
import { lotesIndicadosSchema } from './lotes';
import {
  ErrorEam,
  TIPOS_CONTADOR,
  type EstadoPreventivo,
  type LecturaTelemetriaEntrada,
  type LineaIngestaTelemetria,
  type PrioridadOrden,
  type TipoContador,
  type TipoOrdenTrabajo,
  type TipoPlan,
} from './eam';

type Importe = string | number;

const fecha = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Fecha AAAA-MM-DD');
const dosDecimales = (n: number) =>
  Math.abs(Math.round(n * 100) - n * 100) < 1e-6;

/* ─────────────────────── 1. telemetría IoT → contadores ─────────────────────── */

/** Zona horaria con que una captura del dispositivo se asigna a un día. */
export const ZONA_HORARIA_IOT = 'Europe/Madrid';

/** Día natural (AAAA-MM-DD) de un instante ISO en la zona de la empresa. */
export function fechaLocalIot(
  instante: string,
  zona: string = ZONA_HORARIA_IOT,
): string {
  const d = new Date(instante);
  if (Number.isNaN(d.getTime())) {
    throw new ErrorEam('EAM_COUNTER_DATE_INVALID', 'Instante no válido');
  }
  // en-CA da AAAA-MM-DD.
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: zona,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(d);
}

/**
 * Lecturas de contador del maestro a partir de una lectura IoT: una por cada
 * contador informado (horas de motor, km, ciclos), fechadas en el día local
 * de la captura y con la referencia del mensaje para deduplicar reenvíos.
 */
export function lecturasContadorDesdeIot(p: {
  capturadoEn: string;
  horasUso?: Importe | null;
  kmRecorridos?: Importe | null;
  ciclos?: Importe | null;
  referencia?: string | null;
}): LecturaTelemetriaEntrada[] {
  const dia = fechaLocalIot(p.capturadoEn);
  const ref = p.referencia?.trim() || null;
  const valores: Record<TipoContador, Importe | null | undefined> = {
    horas: p.horasUso,
    km: p.kmRecorridos,
    ciclos: p.ciclos,
  };
  const out: LecturaTelemetriaEntrada[] = [];
  for (const tipo of TIPOS_CONTADOR) {
    const v = valores[tipo];
    if (v === null || v === undefined) continue;
    out.push({ tipo, fecha: dia, valor: v, referencia: ref });
  }
  return out;
}

export interface ResumenContadoresIot {
  aceptadas: number;
  rechazadas: number;
  duplicadas: number;
  lineas: LineaIngestaTelemetria[];
}

/** Resumen (para el registro y la respuesta) del resultado por contador. */
export function resumirContadoresIot(
  lineas: readonly LineaIngestaTelemetria[],
): ResumenContadoresIot {
  return {
    aceptadas: lineas.filter((l) => l.resultado === 'aceptada').length,
    rechazadas: lineas.filter((l) => l.resultado === 'rechazada').length,
    duplicadas: lineas.filter((l) => l.resultado === 'duplicada').length,
    lineas: [...lineas],
  };
}

/* ───────────────────── 2. preventivo automático ───────────────────── */

export const MOTIVOS_PREVENTIVO = [
  'GENERAR',
  'PLAN_INACTIVO',
  'NO_AUTOMATICO',
  'AL_DIA',
  'ORDEN_VIVA',
  'EQUIPO_BAJA',
] as const;
export type MotivoPreventivo = (typeof MOTIVOS_PREVENTIVO)[number];

export const MOTIVO_PREVENTIVO_LABELS: Record<MotivoPreventivo, string> = {
  GENERAR: 'Vence: se genera la orden',
  PLAN_INACTIVO: 'Plan inactivo',
  NO_AUTOMATICO: 'El plan no genera órdenes solo',
  AL_DIA: 'Al día',
  ORDEN_VIVA: 'Ya tiene una orden viva',
  EQUIPO_BAJA: 'Equipo dado de baja',
};

export interface DecisionPreventivo {
  generar: boolean;
  motivo: MotivoPreventivo;
  tipoOrden: TipoOrdenTrabajo;
  prioridad: PrioridadOrden;
  descripcion: string;
}

const TIPO_ORDEN_DE_PLAN: Record<TipoPlan, TipoOrdenTrabajo> = {
  preventiva: 'preventiva',
  itv: 'itv',
  revision: 'revision',
};

/**
 * ¿Debe generarse la orden de un plan? Solo planes activos (y automáticos,
 * si se pide), de equipos no dados de baja, vencidos o en aviso y sin orden
 * viva: la idempotencia final la garantiza el índice único de la orden viva
 * por plan, esto evita intentarlo. Vencido → prioridad alta.
 */
export function decidirGeneracionPreventiva(p: {
  plan: {
    nombre: string;
    tipo: TipoPlan;
    activo: boolean;
    generacionAutomatica: boolean;
  };
  estado: Pick<EstadoPreventivo, 'estado' | 'criterio'>;
  ordenAbiertaId: string | null;
  equipoBaja: boolean;
  soloAutomaticos: boolean;
}): DecisionPreventivo {
  const tipoOrden = TIPO_ORDEN_DE_PLAN[p.plan.tipo];
  const vencido = p.estado.estado === 'vencido';
  const base = {
    tipoOrden,
    prioridad: (vencido ? 'alta' : 'media') as PrioridadOrden,
    descripcion: `${p.plan.nombre} (${vencido ? 'vencido' : 'próximo'} por ${p.estado.criterio ?? 'fecha'})`,
  };
  const no = (motivo: MotivoPreventivo): DecisionPreventivo => ({
    ...base,
    generar: false,
    motivo,
  });
  if (p.equipoBaja) return no('EQUIPO_BAJA');
  if (!p.plan.activo) return no('PLAN_INACTIVO');
  if (p.soloAutomaticos && !p.plan.generacionAutomatica)
    return no('NO_AUTOMATICO');
  if (p.estado.estado === 'al_dia') return no('AL_DIA');
  if (p.ordenAbiertaId) return no('ORDEN_VIVA');
  return { ...base, generar: true, motivo: 'GENERAR' };
}

export const evaluarPreventivoSchema = z.object({
  /** Fecha de evaluación (por defecto hoy; no futura). */
  fecha: fecha.optional(),
  equipoId: z.string().uuid().optional(),
  /** Solo planes con generación automática (por defecto) o todos los activos. */
  soloAutomaticos: z.boolean().default(true),
  /** Simulación: devuelve qué generaría sin crear nada. */
  simular: z.boolean().default(false),
});
export type EvaluarPreventivoInput = z.input<typeof evaluarPreventivoSchema>;

export interface LineaEvaluacionPreventivo {
  planId: string;
  planNombre: string;
  equipoId: string;
  equipoNombre: string;
  estado: EstadoPreventivo['estado'];
  criterio: EstadoPreventivo['criterio'];
  motivo: MotivoPreventivo;
  /** Orden creada (o la viva que ya tenía). */
  ordenId: string | null;
  ordenNumero: string | null;
}

export interface EvaluacionPreventivoDto {
  fecha: string;
  simulacion: boolean;
  evaluados: number;
  generadas: number;
  lineas: LineaEvaluacionPreventivo[];
}

/* ───────────────── 3. repuestos: reserva, consumo y devolución ───────────────── */

const lineasUnicas = <T extends { articuloId: string }>(ls: T[]) =>
  new Set(ls.map((l) => l.articuloId)).size === ls.length;

export const reservaRepuestosSchema = z.object({
  almacenId: z.string().uuid(),
  lineas: z
    .array(
      z.object({
        articuloId: z.string().uuid(),
        cantidad: cantidadStockSchema,
      }),
    )
    .min(1)
    .max(50)
    .refine(lineasUnicas, 'Un artículo aparece una sola vez por reserva'),
});
export type ReservaRepuestosInput = z.input<typeof reservaRepuestosSchema>;

export const liberarReservaSchema = z.object({
  reservaId: z.string().uuid(),
  /** Cantidad a liberar; sin ella, todo lo pendiente. */
  cantidad: cantidadStockSchema.optional(),
});
export type LiberarReservaInput = z.input<typeof liberarReservaSchema>;

export const devolucionRepuestosSchema = z.object({
  /** Almacén al que vuelve: el mismo del que salió. */
  almacenId: z.string().uuid(),
  fecha,
  notas: z.string().trim().max(500).nullish(),
  lineas: z
    .array(
      z.object({
        articuloId: z.string().uuid(),
        cantidad: cantidadStockSchema,
        lotes: lotesIndicadosSchema.optional(),
      }),
    )
    .min(1)
    .max(50)
    .refine(lineasUnicas, 'Un artículo aparece una sola vez por devolución'),
});
export type DevolucionRepuestosInput = z.input<
  typeof devolucionRepuestosSchema
>;

/** Cantidad de stock (3 decimales) a milésimas. */
const c3 = (v: Importe | null | undefined) => toScaled(v ?? 0, 3);

/**
 * Cuánto de una reserva se suelta al consumir: lo consumido libera primero
 * su reserva, hasta lo pendiente (milésimas).
 */
export function reservaALiberar(p: {
  pendiente: Importe;
  cantidad: Importe;
}): bigint {
  const pendiente = c3(p.pendiente);
  const cantidad = c3(p.cantidad);
  if (pendiente < 0n || cantidad < 0n) {
    throw new ErrorEam(
      'EAM_PARTS_QUANTITY_INVALID',
      'Las cantidades no pueden ser negativas',
    );
  }
  return pendiente < cantidad ? pendiente : cantidad;
}

/**
 * Valor de una devolución de repuestos de una orden: al coste medio con que
 * la orden los consumió (neto de devoluciones previas), de modo que revierte
 * exactamente el gasto (6220); devolver todo lo neto devuelve el valor neto
 * exacto. No puede superar lo consumido. Devuelve céntimos.
 */
export function valorDevolucionRepuesto(p: {
  netoCantidad: Importe;
  netoValor: Importe;
  cantidad: Importe;
}): bigint {
  const neto = c3(p.netoCantidad);
  const valor = toCents(p.netoValor);
  const cantidad = c3(p.cantidad);
  if (cantidad <= 0n) {
    throw new ErrorEam(
      'EAM_PARTS_QUANTITY_INVALID',
      'La cantidad a devolver debe ser mayor que cero',
    );
  }
  if (cantidad > neto) {
    throw new ErrorEam(
      'EAM_PARTS_RETURN_EXCEEDS',
      `Solo se pueden devolver ${scaledToNumeric(neto, 3)} (consumido neto de la orden)`,
    );
  }
  if (cantidad === neto) return valor;
  return mulDivRound(valor, cantidad, neto);
}

/* ─────────────────── 4. costes operativos y TCO ─────────────────── */

export const TIPOS_COSTE_OPERATIVO = ['combustible', 'seguro', 'otro'] as const;
export type TipoCosteOperativo = (typeof TIPOS_COSTE_OPERATIVO)[number];

export const TIPO_COSTE_OPERATIVO_LABELS: Record<TipoCosteOperativo, string> = {
  combustible: 'Combustible',
  seguro: 'Seguro',
  otro: 'Otros (impuestos, telemetría…)',
};

export const costeOperativoCreateSchema = z
  .object({
    tipo: z.enum(TIPOS_COSTE_OPERATIVO),
    fecha,
    /** Cobertura (obligatoria en seguros): el coste se prorratea por días. */
    desde: fecha.nullish(),
    hasta: fecha.nullish(),
    importe: z
      .number()
      .finite()
      .positive('El importe debe ser mayor que cero')
      .max(10_000_000)
      .refine(dosDecimales, 'Como máximo dos decimales'),
    litros: z
      .number()
      .finite()
      .positive()
      .max(1_000_000)
      .refine(dosDecimales, 'Como máximo dos decimales')
      .nullish(),
    projectId: z.string().uuid().nullish(),
    /** Factura de compra que lo soporta (se enlaza una sola vez). */
    invoiceId: z.string().uuid().nullish(),
    referencia: z.string().trim().max(80).nullish(),
    notas: z.string().trim().max(500).nullish(),
  })
  .superRefine((v, ctx) => {
    if (v.tipo === 'seguro' && (!v.desde || !v.hasta)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['desde'],
        message: 'El seguro necesita su periodo de cobertura',
      });
    }
    if (!v.desde !== !v.hasta) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['hasta'],
        message: 'Indica desde y hasta, o ninguno',
      });
    }
    if (v.desde && v.hasta && v.hasta < v.desde) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['hasta'],
        message: 'El fin de la cobertura es anterior al inicio',
      });
    }
    if (v.litros && v.tipo !== 'combustible') {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['litros'],
        message: 'Los litros solo aplican al combustible',
      });
    }
  });
export type CosteOperativoCreateInput = z.input<
  typeof costeOperativoCreateSchema
>;

export const costeOperativoAnularSchema = z.object({
  motivo: z.string().trim().min(3).max(240),
});
export type CosteOperativoAnularInput = z.input<
  typeof costeOperativoAnularSchema
>;

export const costesOperativosQuerySchema = z.object({
  desde: fecha.optional(),
  hasta: fecha.optional(),
  tipo: z.enum(TIPOS_COSTE_OPERATIVO).optional(),
});
export type CostesOperativosQuery = z.input<typeof costesOperativosQuerySchema>;

export interface CosteOperativoDto {
  id: string;
  equipoId: string;
  tipo: TipoCosteOperativo;
  fecha: string;
  desde: string | null;
  hasta: string | null;
  importe: number;
  litros: number | null;
  /** €/litro (combustible). */
  precioLitro: number | null;
  projectId: string | null;
  invoiceId: string | null;
  referencia: string | null;
  notas: string | null;
  anulado: boolean;
  motivoAnulacion: string | null;
  version: number;
}

export interface RegistroCosteOperativo {
  tipo: TipoCosteOperativo;
  fecha: string;
  desde?: string | null;
  hasta?: string | null;
  importe: Importe;
}

export interface CostesOperativosPeriodo {
  combustible: bigint;
  seguro: bigint;
  otros: bigint;
  total: bigint;
}

/**
 * Costes operativos de un equipo en [desde, hasta] (céntimos): con cobertura
 * (seguro, o cualquier coste periódico) la parte proporcional a los días que
 * se pisan con el periodo (half-up); sin cobertura, el importe entero si su
 * fecha cae dentro. Nunca negativos.
 */
export function costesOperativosPeriodo(
  registros: readonly RegistroCosteOperativo[],
  desde: string,
  hasta: string,
): CostesOperativosPeriodo {
  if (hasta < desde) {
    throw new ErrorEam('EAM_RANGE_INVALID', 'Periodo no válido');
  }
  const acc: Record<TipoCosteOperativo, bigint> = {
    combustible: 0n,
    seguro: 0n,
    otro: 0n,
  };
  for (const r of registros) {
    const importe = toCents(r.importe);
    if (importe < 0n) {
      throw new ErrorEam(
        'EAM_COST_INVALID',
        'Los costes operativos no pueden ser negativos',
      );
    }
    if (r.desde && r.hasta) {
      const ini = r.desde > desde ? r.desde : desde;
      const fin = r.hasta < hasta ? r.hasta : hasta;
      if (fin < ini) continue;
      const cubiertos = BigInt(daysBetween(ini, fin) + 1);
      const totales = BigInt(daysBetween(r.desde, r.hasta) + 1);
      acc[r.tipo] +=
        cubiertos === totales
          ? importe
          : mulDivRound(importe, cubiertos, totales);
    } else if (r.fecha >= desde && r.fecha <= hasta) {
      acc[r.tipo] += importe;
    }
  }
  return {
    combustible: acc.combustible,
    seguro: acc.seguro,
    otros: acc.otro,
    total: acc.combustible + acc.seguro + acc.otro,
  };
}

/** €/litro (céntimos por litro redondeados) o null sin litros. */
export function precioLitro(
  importe: Importe,
  litros: Importe | null | undefined,
): number | null {
  if (litros === null || litros === undefined) return null;
  const l = toScaled(litros, 2);
  if (l <= 0n) return null;
  // céntimos × 100 / centésimas de litro.
  return fromCents(mulDivRound(toCents(importe), 100n, l));
}
