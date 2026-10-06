import { z } from 'zod';
import { addDays, addMonths } from './calculo';
import type { MantInstalacionTipo } from './mantenimiento-edificios';

/**
 * Mantenimiento integral — módulo 4/5: plan preventivo y revisiones
 * reglamentarias.
 *
 * Calendario anual por edificio: tareas periódicas (propias o de la
 * empresa habilitada que mantiene la instalación) con su próxima fecha.
 * Las vencidas o próximas a vencer generan órdenes de trabajo preventivas
 * (módulo 3) y, al cerrarse esa OT, la tarea avanza su próxima fecha.
 */

const isoDate = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'Formato de fecha esperado: AAAA-MM-DD');

export const MANT_TAREA_TIPOS = ['preventivo', 'reglamentaria'] as const;
export type MantTareaTipo = (typeof MANT_TAREA_TIPOS)[number];

export const MANT_TAREA_TIPO_LABELS: Record<MantTareaTipo, string> = {
  preventivo: 'Preventivo',
  reglamentaria: 'Revisión reglamentaria',
};

export const MANT_TAREA_RESPONSABLES = ['propio', 'subcontrata'] as const;
export type MantTareaResponsable = (typeof MANT_TAREA_RESPONSABLES)[number];

export const mantTareaCreateSchema = z.object({
  edificioId: z.string().uuid('Edificio no válido'),
  instalacionId: z.string().uuid('Instalación no válida').nullish(),
  nombre: z.string().trim().min(1, 'El nombre es obligatorio').max(200),
  tipo: z.enum(MANT_TAREA_TIPOS).default('preventivo'),
  normativa: z.string().trim().max(200).nullish(),
  periodicidadMeses: z.number().int().min(1).max(240),
  /** Primera fecha prevista; las siguientes se calculan con la periodicidad. */
  proximaFecha: isoDate,
  responsable: z.enum(MANT_TAREA_RESPONSABLES).default('propio'),
  proveedorContactId: z.string().uuid('Proveedor no válido').nullish(),
  horasEstimadas: z.number().nonnegative().max(1000).nullish(),
  activa: z.boolean().default(true),
  notas: z.string().trim().max(1000).nullish(),
});

export const mantTareaUpdateSchema = mantTareaCreateSchema
  .omit({ edificioId: true })
  .partial();

export const mantGenerarOrdenesSchema = z.object({
  /** Genera OT para las tareas cuya próxima fecha sea anterior o igual. */
  hasta: isoDate,
  edificioId: z.string().uuid().optional(),
});

export const mantPlanReglamentarioSchema = z.object({
  /** Fecha desde la que se programa la primera revisión de cada tarea. */
  desde: isoDate,
});

export type MantTareaCreateInput = z.input<typeof mantTareaCreateSchema>;
export type MantTareaUpdateInput = z.input<typeof mantTareaUpdateSchema>;
export type MantGenerarOrdenesInput = z.input<typeof mantGenerarOrdenesSchema>;
export type MantPlanReglamentarioInput = z.input<
  typeof mantPlanReglamentarioSchema
>;

/* ────────────── plantillas de revisiones por tipo de instalación ────────────── */

export interface PlantillaRevision {
  nombre: string;
  tipo: MantTareaTipo;
  normativa: string | null;
  periodicidadMeses: number;
  responsable: MantTareaResponsable;
}

/**
 * Calendario orientativo de revisiones por tipo de instalación. Las
 * periodicidades reglamentarias dependen del uso, la potencia y la
 * comunidad autónoma: hay que validarlas con la OCA o la empresa
 * mantenedora de cada edificio antes de darlas por buenas.
 */
export const PLANTILLAS_REVISION: Partial<
  Record<MantInstalacionTipo, PlantillaRevision[]>
> = {
  ascensor: [
    {
      nombre: 'Mantenimiento de conservación del ascensor',
      tipo: 'reglamentaria',
      normativa: 'RD 355/2024 (ITC AEM 1)',
      periodicidadMeses: 1,
      responsable: 'subcontrata',
    },
    {
      nombre: 'Inspección periódica del ascensor por OCA',
      tipo: 'reglamentaria',
      normativa: 'RD 355/2024 (ITC AEM 1)',
      periodicidadMeses: 24,
      responsable: 'subcontrata',
    },
  ],
  pci: [
    {
      nombre: 'Revisión trimestral de protección contra incendios',
      tipo: 'reglamentaria',
      normativa: 'RD 513/2017 (RIPCI)',
      periodicidadMeses: 3,
      responsable: 'subcontrata',
    },
    {
      nombre: 'Revisión anual de protección contra incendios',
      tipo: 'reglamentaria',
      normativa: 'RD 513/2017 (RIPCI)',
      periodicidadMeses: 12,
      responsable: 'subcontrata',
    },
    {
      nombre: 'Inspección periódica PCI por OCA',
      tipo: 'reglamentaria',
      normativa: 'RD 513/2017 (RIPCI)',
      periodicidadMeses: 120,
      responsable: 'subcontrata',
    },
  ],
  caldera_termica: [
    {
      nombre: 'Mantenimiento de la instalación térmica',
      tipo: 'reglamentaria',
      normativa: 'RITE (RD 1027/2007)',
      periodicidadMeses: 12,
      responsable: 'subcontrata',
    },
    {
      nombre: 'Inspección de eficiencia energética',
      tipo: 'reglamentaria',
      normativa: 'RITE (RD 1027/2007)',
      periodicidadMeses: 60,
      responsable: 'subcontrata',
    },
  ],
  electrica_bt: [
    {
      nombre: 'Inspección periódica de baja tensión por OCA',
      tipo: 'reglamentaria',
      normativa: 'REBT (RD 842/2002)',
      periodicidadMeses: 60,
      responsable: 'subcontrata',
    },
  ],
  legionela: [
    {
      nombre: 'Control de temperaturas y puntos terminales de ACS',
      tipo: 'reglamentaria',
      normativa: 'RD 487/2022',
      periodicidadMeses: 1,
      responsable: 'propio',
    },
    {
      nombre: 'Limpieza y desinfección de ACS',
      tipo: 'reglamentaria',
      normativa: 'RD 487/2022',
      periodicidadMeses: 12,
      responsable: 'subcontrata',
    },
  ],
  gas: [
    {
      nombre: 'Revisión periódica de la instalación de gas',
      tipo: 'reglamentaria',
      normativa: 'RD 919/2006',
      periodicidadMeses: 60,
      responsable: 'subcontrata',
    },
  ],
  fotovoltaica: [
    {
      nombre: 'Mantenimiento preventivo de la instalación fotovoltaica',
      tipo: 'preventivo',
      normativa: null,
      periodicidadMeses: 12,
      responsable: 'propio',
    },
  ],
  aerotermia: [
    {
      nombre: 'Mantenimiento de la bomba de calor',
      tipo: 'preventivo',
      normativa: 'RITE (RD 1027/2007)',
      periodicidadMeses: 12,
      responsable: 'propio',
    },
  ],
  cubierta: [
    {
      nombre: 'Revisión de cubierta, canalones y bajantes',
      tipo: 'preventivo',
      normativa: 'CTE — Libro del Edificio',
      periodicidadMeses: 12,
      responsable: 'propio',
    },
  ],
  fontaneria: [
    {
      nombre: 'Revisión de grupo de presión y saneamiento',
      tipo: 'preventivo',
      normativa: null,
      periodicidadMeses: 6,
      responsable: 'propio',
    },
  ],
};

/* ───────────────────────────── cálculo puro ───────────────────────────── */

export const MANT_VENCIMIENTO_ESTADOS = [
  'vencida',
  'proxima',
  'al_dia',
] as const;
export type MantVencimientoEstado = (typeof MANT_VENCIMIENTO_ESTADOS)[number];

/** Estado de una tarea respecto a `hoy`, con `avisoDias` de antelación. */
export function computeEstadoVencimiento(
  proximaFecha: string,
  hoy: string,
  avisoDias = 30,
): MantVencimientoEstado {
  if (proximaFecha < hoy) return 'vencida';
  if (proximaFecha <= addDays(hoy, avisoDias)) return 'proxima';
  return 'al_dia';
}

/**
 * Siguiente fecha tras realizar la tarea. Se cuenta desde la fecha de
 * realización, no desde la prevista: una revisión hecha tarde no puede
 * dejar la siguiente "ya vencida".
 */
export function siguienteFecha(
  fechaRealizacion: string,
  periodicidadMeses: number,
): string {
  return addMonths(fechaRealizacion, periodicidadMeses);
}

/** Ocurrencias de una tarea periódica dentro de `[desde, hasta]` (calendario). */
export function ocurrenciasEnRango(
  proximaFecha: string,
  periodicidadMeses: number,
  desde: string,
  hasta: string,
  maximo = 500,
): string[] {
  const fechas: string[] = [];
  let i = 0;
  let fecha = proximaFecha;
  while (fecha <= hasta && fechas.length < maximo) {
    if (fecha >= desde) fechas.push(fecha);
    i += 1;
    // Desde la fecha base para no arrastrar el desfase de fin de mes.
    fecha = addMonths(proximaFecha, periodicidadMeses * i);
  }
  return fechas;
}

/* ─────────────────────────────── DTOs ─────────────────────────────── */

export interface MantTareaDto {
  id: string;
  edificioId: string;
  edificioNombre: string;
  instalacionId: string | null;
  instalacionDescripcion: string | null;
  nombre: string;
  tipo: MantTareaTipo;
  normativa: string | null;
  periodicidadMeses: number;
  proximaFecha: string;
  ultimaRealizacion: string | null;
  responsable: MantTareaResponsable;
  proveedorContactId: string | null;
  proveedorNombre: string | null;
  horasEstimadas: number | null;
  activa: boolean;
  notas: string | null;
  /** Calculado contra la fecha de hoy al leer. */
  estadoVencimiento: MantVencimientoEstado;
  /** OT preventiva abierta para la ocurrencia actual, si existe. */
  ordenAbiertaId: string | null;
}

export interface MantCalendarioItemDto {
  fecha: string;
  tareaId: string;
  tareaNombre: string;
  tipo: MantTareaTipo;
  edificioId: string;
  edificioNombre: string;
  responsable: MantTareaResponsable;
}

export interface MantGenerarOrdenesResultado {
  generadas: number;
  ordenIds: string[];
  /** Tareas vencidas que ya tenían una OT abierta. */
  yaAbiertas: number;
}
