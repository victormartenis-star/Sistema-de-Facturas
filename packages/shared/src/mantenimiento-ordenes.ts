import { z } from 'zod';
import { round2 } from './calculo';
import {
  LOE_TIPOS_DEFECTO,
  type LoeTipoDefecto,
} from './mantenimiento-edificios';

/**
 * Mantenimiento integral — módulo 3/5: avisos y órdenes de trabajo.
 *
 * Cada incidencia que llega (del cliente, del propio técnico, del plan
 * preventivo o de un sensor) genera una orden de trabajo (OT) con su SLA,
 * las horas y materiales reales (`mant_ot_lineas`) y la cobertura
 * económica: dentro de contrato, garantía de obra (LOE), extra facturable
 * o cortesía. Delimitar por escrito garantía frente a mantenimiento pagado
 * es uno de los riesgos del plan; la cobertura de cada OT es esa frontera.
 */

export const MANT_OT_TIPOS = [
  'correctivo',
  'preventivo',
  'inspeccion',
  'mejora',
] as const;
export type MantOtTipo = (typeof MANT_OT_TIPOS)[number];

export const MANT_OT_TIPO_LABELS: Record<MantOtTipo, string> = {
  correctivo: 'Correctivo (avería)',
  preventivo: 'Preventivo',
  inspeccion: 'Inspección reglamentaria',
  mejora: 'Mejora / pequeña reforma',
};

export const MANT_OT_PRIORIDADES = ['urgente', 'normal', 'programada'] as const;
export type MantOtPrioridad = (typeof MANT_OT_PRIORIDADES)[number];

export const MANT_OT_PRIORIDAD_LABELS: Record<MantOtPrioridad, string> = {
  urgente: 'Urgente',
  normal: 'Normal',
  programada: 'Programada',
};

export const MANT_OT_ORIGENES = [
  'cliente',
  'tecnico',
  'preventivo',
  'sensor',
] as const;
export type MantOtOrigen = (typeof MANT_OT_ORIGENES)[number];

export const MANT_OT_COBERTURAS = [
  'contrato',
  'garantia_obra',
  'extra_facturable',
  'cortesia',
] as const;
export type MantOtCobertura = (typeof MANT_OT_COBERTURAS)[number];

export const MANT_OT_COBERTURA_LABELS: Record<MantOtCobertura, string> = {
  contrato: 'Incluido en contrato',
  garantia_obra: 'Garantía de obra',
  extra_facturable: 'Extra facturable',
  cortesia: 'Cortesía',
};

export const MANT_OT_ESTADOS = [
  'abierta',
  'asignada',
  'en_curso',
  'resuelta',
  'cerrada',
  'cancelada',
] as const;
export type MantOtEstado = (typeof MANT_OT_ESTADOS)[number];

export const MANT_OT_ESTADO_LABELS: Record<MantOtEstado, string> = {
  abierta: 'Abierta',
  asignada: 'Asignada',
  en_curso: 'En curso',
  resuelta: 'Resuelta',
  cerrada: 'Cerrada',
  cancelada: 'Cancelada',
};

/** Transiciones permitidas de la máquina de estados de una OT. */
export const MANT_OT_TRANSICIONES: Record<MantOtEstado, MantOtEstado[]> = {
  abierta: ['asignada', 'en_curso', 'cancelada'],
  asignada: ['en_curso', 'cancelada'],
  en_curso: ['resuelta', 'cancelada'],
  resuelta: ['cerrada', 'en_curso'],
  cerrada: [],
  cancelada: [],
};

export function puedeTransicionarOt(
  desde: MantOtEstado,
  hacia: MantOtEstado,
): boolean {
  return MANT_OT_TRANSICIONES[desde].includes(hacia);
}

export const mantOrdenCreateSchema = z.object({
  edificioId: z.string().uuid('Edificio no válido'),
  /** Si se omite, el servicio usa el contrato activo del edificio (si lo hay). */
  contratoId: z.string().uuid('Contrato no válido').nullish(),
  instalacionId: z.string().uuid('Instalación no válida').nullish(),
  tipo: z.enum(MANT_OT_TIPOS).default('correctivo'),
  prioridad: z.enum(MANT_OT_PRIORIDADES).default('normal'),
  origen: z.enum(MANT_OT_ORIGENES).default('cliente'),
  /** Si se omite, el servicio la propone: garantía de obra si aplica, si no contrato o extra. */
  cobertura: z.enum(MANT_OT_COBERTURAS).optional(),
  tipoDefecto: z.enum(LOE_TIPOS_DEFECTO).nullish(),
  titulo: z
    .string()
    .trim()
    .min(1, 'El título es obligatorio')
    .max(200, 'Máximo 200 caracteres'),
  descripcion: z.string().trim().max(4000).nullish(),
  solicitante: z.string().trim().max(200).nullish(),
  ubicacion: z.string().trim().max(200).nullish(),
  /** Momento del aviso; por defecto, ahora. */
  fechaAviso: z.string().datetime({ offset: true }).optional(),
  fechaProgramada: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, 'Formato de fecha esperado: AAAA-MM-DD')
    .nullish(),
  tecnicoId: z.string().uuid('Técnico no válido').nullish(),
  subcontrataContactId: z.string().uuid('Subcontrata no válida').nullish(),
});

export const mantOrdenUpdateSchema = mantOrdenCreateSchema
  .omit({ edificioId: true, fechaAviso: true })
  .partial()
  .extend({
    importeFacturable: z.number().nonnegative().max(9_999_999.99).optional(),
    resolucion: z.string().trim().max(4000).nullish(),
  });

export const mantOrdenTransicionSchema = z.object({
  estado: z.enum(MANT_OT_ESTADOS),
  /** Momento de la transición; por defecto, ahora. */
  fecha: z.string().datetime({ offset: true }).optional(),
  resolucion: z.string().trim().max(4000).nullish(),
  /** Encuesta de cierre 0-10 (base del NPS). */
  satisfaccion: z.number().int().min(0).max(10).nullish(),
  firmadoPor: z.string().trim().max(200).nullish(),
  motivoCancelacion: z.string().trim().max(500).nullish(),
});

export const MANT_OT_LINEA_TIPOS = [
  'mano_obra',
  'material',
  'subcontrata',
] as const;
export type MantOtLineaTipo = (typeof MANT_OT_LINEA_TIPOS)[number];

export const MANT_OT_LINEA_TIPO_LABELS: Record<MantOtLineaTipo, string> = {
  mano_obra: 'Mano de obra',
  material: 'Material',
  subcontrata: 'Subcontrata',
};

export const mantOtLineaCreateSchema = z.object({
  tipo: z.enum(MANT_OT_LINEA_TIPOS),
  descripcion: z
    .string()
    .trim()
    .min(1, 'La descripción es obligatoria')
    .max(300),
  /** Horas en mano de obra; unidades en material; 1 en subcontrata. */
  cantidad: z.number().positive('Debe ser mayor que cero').max(100_000),
  /** Coste unitario real (€/h, €/ud); si se omite en mano de obra, la tarifa del técnico. */
  costeUnitario: z.number().nonnegative().max(9_999_999.99).optional(),
  trabajadorId: z.string().uuid('Trabajador no válido').nullish(),
  fecha: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, 'Formato de fecha esperado: AAAA-MM-DD'),
});

export type MantOrdenCreateInput = z.input<typeof mantOrdenCreateSchema>;
export type MantOrdenUpdateInput = z.input<typeof mantOrdenUpdateSchema>;
export type MantOrdenTransicionInput = z.input<
  typeof mantOrdenTransicionSchema
>;
export type MantOtLineaCreateInput = z.input<typeof mantOtLineaCreateSchema>;

/* ───────────────────────────── cálculo puro ───────────────────────────── */

export interface SlaConfig {
  urgenteHoras: number;
  normalHoras: number;
}

/** SLA por defecto del plan cuando el edificio no tiene contrato: 4 h / 48 h. */
export const SLA_POR_DEFECTO: SlaConfig = { urgenteHoras: 4, normalHoras: 48 };

/**
 * Fecha límite de primera respuesta. Las OT programadas (preventivo)
 * no tienen SLA de respuesta: se rigen por su fecha programada.
 */
export function computeFechaLimiteSla(
  fechaAviso: Date,
  prioridad: MantOtPrioridad,
  sla: SlaConfig,
): Date | null {
  if (prioridad === 'programada') return null;
  const horas = prioridad === 'urgente' ? sla.urgenteHoras : sla.normalHoras;
  return new Date(fechaAviso.getTime() + horas * 3_600_000);
}

/**
 * ¿Se respondió dentro del SLA? `null` si aún no hay respuesta y el plazo
 * no ha vencido (no se puede juzgar todavía) o si la OT no tiene SLA.
 */
export function computeSlaCumplido(
  fechaLimite: Date | null,
  fechaRespuesta: Date | null,
  ahora: Date,
): boolean | null {
  if (!fechaLimite) return null;
  if (fechaRespuesta) return fechaRespuesta.getTime() <= fechaLimite.getTime();
  return ahora.getTime() > fechaLimite.getTime() ? false : null;
}

export interface OtLineaCoste {
  tipo: MantOtLineaTipo;
  cantidad: number;
  costeUnitario: number;
}

export interface OtCoste {
  horas: number;
  manoObra: number;
  materiales: number;
  subcontrata: number;
  total: number;
}

/** Coste real de una intervención a partir de sus líneas. */
export function computeCosteOt(lineas: OtLineaCoste[]): OtCoste {
  let horas = 0;
  let manoObra = 0;
  let materiales = 0;
  let subcontrata = 0;
  for (const l of lineas) {
    const importe = l.cantidad * l.costeUnitario;
    if (l.tipo === 'mano_obra') {
      horas += l.cantidad;
      manoObra += importe;
    } else if (l.tipo === 'material') materiales += importe;
    else subcontrata += importe;
  }
  return {
    horas: round2(horas),
    manoObra: round2(manoObra),
    materiales: round2(materiales),
    subcontrata: round2(subcontrata),
    total: round2(manoObra + materiales + subcontrata),
  };
}

/**
 * Net Promoter Score a partir de encuestas 0-10: % promotores (9-10) menos
 * % detractores (0-6), entero entre -100 y 100. `null` sin encuestas.
 */
export function computeNps(puntuaciones: number[]): number | null {
  if (puntuaciones.length === 0) return null;
  const promotores = puntuaciones.filter((p) => p >= 9).length;
  const detractores = puntuaciones.filter((p) => p <= 6).length;
  return Math.round(((promotores - detractores) / puntuaciones.length) * 100);
}

/**
 * Cobertura que se propone al abrir un aviso: la garantía de obra manda si
 * el defecto sigue dentro del plazo LOE; si no, contrato cuando hay uno
 * vigente; si no, extra facturable.
 */
export function proponerCobertura(params: {
  enGarantiaObra: boolean;
  tieneContrato: boolean;
}): MantOtCobertura {
  if (params.enGarantiaObra) return 'garantia_obra';
  return params.tieneContrato ? 'contrato' : 'extra_facturable';
}

/* ─────────────────────────────── DTOs ─────────────────────────────── */

export interface MantOtLineaDto {
  id: string;
  ordenId: string;
  tipo: MantOtLineaTipo;
  descripcion: string;
  cantidad: number;
  costeUnitario: number;
  importe: number;
  trabajadorId: string | null;
  trabajadorNombre: string | null;
  fecha: string;
}

export interface MantOrdenDto {
  id: string;
  codigo: string;
  edificioId: string;
  edificioNombre: string;
  contratoId: string | null;
  contratoCodigo: string | null;
  instalacionId: string | null;
  tareaPreventivaId: string | null;
  tipo: MantOtTipo;
  prioridad: MantOtPrioridad;
  origen: MantOtOrigen;
  cobertura: MantOtCobertura;
  tipoDefecto: LoeTipoDefecto | null;
  estado: MantOtEstado;
  titulo: string;
  descripcion: string | null;
  solicitante: string | null;
  ubicacion: string | null;
  fechaAviso: string;
  fechaLimiteSla: string | null;
  fechaProgramada: string | null;
  fechaInicio: string | null;
  fechaResolucion: string | null;
  fechaCierre: string | null;
  tecnicoId: string | null;
  tecnicoNombre: string | null;
  subcontrataContactId: string | null;
  subcontrataNombre: string | null;
  resolucion: string | null;
  satisfaccion: number | null;
  firmadoPor: string | null;
  importeFacturable: number;
  coste: OtCoste;
  /** Calculado al leer contra la hora actual. */
  slaCumplido: boolean | null;
  createdAt: string;
}

export interface MantOrdenDetalleDto extends MantOrdenDto {
  lineas: MantOtLineaDto[];
}
