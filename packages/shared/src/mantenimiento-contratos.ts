import { z } from 'zod';
import { addDays, addMonths, round2 } from './calculo';

/**
 * Mantenimiento integral — módulo 2/5: contratos y facturación recurrente.
 *
 * Modelo del plan de empresa: cuota fija mensual + extras, con tope de
 * horas incluidas (el riesgo principal de la fase piloto es que la cuota se
 * quede corta y los avisos incluidos se coman el margen), cláusula de
 * revisión por IPC, permanencia y renovación automática. Cada mes se emite
 * una cuota por contrato (`mant_cuotas`) con la parte fija y los extras de
 * ese mes (horas por encima del tope y trabajos facturables aparte).
 */

const isoDate = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'Formato de fecha esperado: AAAA-MM-DD');

/** Periodo de facturación mensual, `AAAA-MM`. */
export const periodoSchema = z
  .string()
  .regex(/^\d{4}-(0[1-9]|1[0-2])$/, 'Formato de periodo esperado: AAAA-MM');

export const MANT_CONTRATO_MODALIDADES = ['piloto', 'anual'] as const;
export type MantContratoModalidad = (typeof MANT_CONTRATO_MODALIDADES)[number];

export const MANT_CONTRATO_MODALIDAD_LABELS: Record<
  MantContratoModalidad,
  string
> = {
  piloto: 'Piloto (6-12 meses)',
  anual: 'Anual con permanencia',
};

export const MANT_CONTRATO_ESTADOS = [
  'borrador',
  'activo',
  'suspendido',
  'finalizado',
  'cancelado',
] as const;
export type MantContratoEstado = (typeof MANT_CONTRATO_ESTADOS)[number];

export const MANT_CONTRATO_ESTADO_LABELS: Record<MantContratoEstado, string> = {
  borrador: 'Borrador',
  activo: 'Activo',
  suspendido: 'Suspendido (impago)',
  finalizado: 'Finalizado',
  cancelado: 'Cancelado',
};

const importe = z
  .number({ invalid_type_error: 'Debe ser un número' })
  .nonnegative('No puede ser negativo')
  .max(9_999_999.99);

const contratoBase = z.object({
  edificioId: z.string().uuid('Edificio no válido'),
  clienteContactId: z.string().uuid('Cliente no válido').nullish(),
  codigo: z
    .string()
    .trim()
    .min(1, 'El código es obligatorio')
    .max(40, 'Máximo 40 caracteres'),
  modalidad: z.enum(MANT_CONTRATO_MODALIDADES).default('anual'),
  fechaInicio: isoDate,
  fechaFin: isoDate,
  renovacionAutomatica: z.boolean().default(true),
  /** Meses de permanencia mínima; 0 sin permanencia. */
  permanenciaMeses: z.number().int().min(0).max(120).default(12),
  cuotaMensual: importe,
  /** Tope de horas de mano de obra incluidas en la cuota cada mes. */
  horasIncluidasMes: z.number().nonnegative().max(744).default(0),
  precioHoraExtra: importe.default(0),
  /** SLA de primera respuesta, en horas. Valores por defecto del plan: 4 h / 48 h. */
  slaUrgenteHoras: z.number().int().min(1).max(720).default(4),
  slaNormalHoras: z.number().int().min(1).max(2160).default(48),
  revisionIpc: z.boolean().default(true),
  /** Cobro por domiciliación bancaria (recomendado en el plan para evitar impagos). */
  domiciliado: z.boolean().default(true),
  diasPago: z.number().int().min(0).max(120).default(0),
  notas: z.string().trim().max(2000).nullish(),
});

export const mantContratoCreateSchema = contratoBase.refine(
  (c) => c.fechaFin > c.fechaInicio,
  {
    message: 'La fecha de fin debe ser posterior a la de inicio',
    path: ['fechaFin'],
  },
);

export const mantContratoUpdateSchema = contratoBase
  .omit({ edificioId: true })
  .partial()
  .extend({ estado: z.enum(MANT_CONTRATO_ESTADOS).optional() });

export const mantRevisionIpcSchema = z.object({
  /** Variación interanual del IPC a aplicar, en %. Puede ser negativa. */
  ipcPct: z.number().min(-20).max(50),
  fecha: isoDate,
});

export const mantGenerarCuotasSchema = z.object({
  periodo: periodoSchema,
  /** Si se indica, solo ese contrato; si no, todos los activos. */
  contratoId: z.string().uuid().optional(),
});

export const MANT_CUOTA_ESTADOS = [
  'emitida',
  'cobrada',
  'impagada',
  'anulada',
] as const;
export type MantCuotaEstado = (typeof MANT_CUOTA_ESTADOS)[number];

export const MANT_CUOTA_ESTADO_LABELS: Record<MantCuotaEstado, string> = {
  emitida: 'Emitida',
  cobrada: 'Cobrada',
  impagada: 'Impagada',
  anulada: 'Anulada',
};

export const mantCuotaEstadoSchema = z.object({
  estado: z.enum(['cobrada', 'impagada', 'anulada']),
  fechaCobro: isoDate.nullish(),
});

export type MantContratoCreateInput = z.input<typeof mantContratoCreateSchema>;
export type MantContratoUpdateInput = z.input<typeof mantContratoUpdateSchema>;
export type MantRevisionIpcInput = z.input<typeof mantRevisionIpcSchema>;
export type MantGenerarCuotasInput = z.input<typeof mantGenerarCuotasSchema>;
export type MantCuotaEstadoInput = z.input<typeof mantCuotaEstadoSchema>;

/* ───────────────────────────── cálculo puro ───────────────────────────── */

export interface CuotaPeriodoInput {
  cuotaMensual: number;
  horasIncluidasMes: number;
  precioHoraExtra: number;
  /** Horas de mano de obra consumidas en el mes por avisos cubiertos por contrato. */
  horasConsumidas: number;
  /** Importe de los trabajos facturables aparte cerrados en el mes. */
  extrasFacturables: number;
}

export interface CuotaPeriodoResultado {
  importeCuota: number;
  horasExceso: number;
  importeHorasExtra: number;
  importeExtras: number;
  total: number;
}

/**
 * Importe de la cuota de un mes: parte fija + horas por encima del tope +
 * trabajos facturables aparte. Importes sin IVA (la base imponible).
 */
export function computeCuotaPeriodo(
  input: CuotaPeriodoInput,
): CuotaPeriodoResultado {
  const horasExceso = round2(
    Math.max(0, input.horasConsumidas - input.horasIncluidasMes),
  );
  const importeHorasExtra = round2(horasExceso * input.precioHoraExtra);
  const importeExtras = round2(importeHorasExtra + input.extrasFacturables);
  const importeCuota = round2(input.cuotaMensual);
  return {
    importeCuota,
    horasExceso,
    importeHorasExtra,
    importeExtras,
    total: round2(importeCuota + importeExtras),
  };
}

/** Nueva cuota tras aplicar la revisión anual por IPC. */
export function aplicarRevisionIpc(
  cuotaMensual: number,
  ipcPct: number,
): number {
  return round2(cuotaMensual * (1 + ipcPct / 100));
}

/** Primer y último día (ISO) de un periodo `AAAA-MM`. */
export function rangoPeriodo(periodo: string): {
  desde: string;
  hasta: string;
} {
  const desde = `${periodo}-01`;
  return { desde, hasta: addDays(addMonths(desde, 1), -1) };
}

/** ¿Cae el periodo dentro de la vigencia del contrato (aunque sea en parte)? */
export function periodoEnVigencia(
  periodo: string,
  fechaInicio: string,
  fechaFin: string,
): boolean {
  const { desde, hasta } = rangoPeriodo(periodo);
  return desde <= fechaFin && hasta >= fechaInicio;
}

export const MANT_VIGENCIAS = [
  'vigente',
  'por_vencer',
  'se_renueva',
  'vencido',
] as const;
export type MantVigencia = (typeof MANT_VIGENCIAS)[number];

/**
 * Situación del contrato respecto a su fecha de fin, con `avisoDias` de
 * antelación: un contrato sin renovación automática que vence pronto es
 * una alerta comercial; uno con renovación automática solo se informa.
 */
export function computeVigencia(
  fechaFin: string,
  renovacionAutomatica: boolean,
  hoy: string,
  avisoDias = 60,
): MantVigencia {
  if (hoy > fechaFin) return renovacionAutomatica ? 'se_renueva' : 'vencido';
  if (addDays(hoy, avisoDias) >= fechaFin)
    return renovacionAutomatica ? 'se_renueva' : 'por_vencer';
  return 'vigente';
}

/** Fecha de vencimiento de una cuota según los días de pago pactados. */
export function vencimientoCuota(
  fechaEmision: string,
  diasPago: number,
): string {
  return addDays(fechaEmision, diasPago);
}

/* ─────────────────────────────── DTOs ─────────────────────────────── */

export interface MantContratoDto {
  id: string;
  edificioId: string;
  edificioNombre: string;
  clienteContactId: string | null;
  clienteNombre: string | null;
  codigo: string;
  modalidad: MantContratoModalidad;
  estado: MantContratoEstado;
  fechaInicio: string;
  fechaFin: string;
  renovacionAutomatica: boolean;
  permanenciaMeses: number;
  cuotaMensual: number;
  horasIncluidasMes: number;
  precioHoraExtra: number;
  slaUrgenteHoras: number;
  slaNormalHoras: number;
  revisionIpc: boolean;
  ultimaRevisionIpc: string | null;
  domiciliado: boolean;
  diasPago: number;
  notas: string | null;
  /** Calculada contra la fecha de hoy al leer. */
  vigencia: MantVigencia;
  createdAt: string;
}

export interface MantCuotaDto {
  id: string;
  contratoId: string;
  contratoCodigo: string;
  edificioNombre: string;
  periodo: string;
  fechaEmision: string;
  fechaVencimiento: string;
  importeCuota: number;
  horasExceso: number;
  importeHorasExtra: number;
  importeExtras: number;
  total: number;
  estado: MantCuotaEstado;
  fechaCobro: string | null;
  /** Emitida y con el vencimiento ya pasado (calculado al leer). */
  vencida: boolean;
}

export interface MantGenerarCuotasResultado {
  generadas: MantCuotaDto[];
  /** Contratos que ya tenían cuota en ese periodo o no estaban vigentes. */
  omitidos: { contratoId: string; motivo: string }[];
}
