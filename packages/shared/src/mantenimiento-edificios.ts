import { z } from 'zod';
import { addMonths } from './calculo';

/**
 * Mantenimiento integral — módulo 1/5: edificios y cartera.
 *
 * La división de mantenimiento se apoya en los edificios que la constructora
 * ya ha entregado (y, más adelante, en edificios de terceros). La ficha de
 * edificio es el punto de partida de todo lo demás: contratos, avisos y
 * plan preventivo cuelgan de ella. El `estadoComercial` sirve para el
 * análisis de cartera de la Fase 0 del plan (quién es solo un prospecto,
 * quién está en piloto y quién ya es cliente).
 */

const isoDate = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'Formato de fecha esperado: AAAA-MM-DD');

export const MANT_EDIFICIO_USOS = [
  'residencial',
  'terciario',
  'hosteleria',
  'residencia_estudiantes',
  'industrial',
  'publico',
  'otro',
] as const;
export type MantEdificioUso = (typeof MANT_EDIFICIO_USOS)[number];

export const MANT_EDIFICIO_USO_LABELS: Record<MantEdificioUso, string> = {
  residencial: 'Residencial / bloque',
  terciario: 'Terciario / oficinas',
  hosteleria: 'Hostelería',
  residencia_estudiantes: 'Residencia de estudiantes',
  industrial: 'Industrial',
  publico: 'Equipamiento público',
  otro: 'Otro',
};

/** Edificio construido por la casa (vinculado a una obra) o de un tercero. */
export const MANT_EDIFICIO_ORIGENES = ['obra_propia', 'externo'] as const;
export type MantEdificioOrigen = (typeof MANT_EDIFICIO_ORIGENES)[number];

export const MANT_EDIFICIO_ORIGEN_LABELS: Record<MantEdificioOrigen, string> = {
  obra_propia: 'Obra propia',
  externo: 'Cliente externo',
};

export const MANT_ESTADOS_COMERCIALES = [
  'prospecto',
  'piloto',
  'cliente',
  'perdido',
] as const;
export type MantEstadoComercial = (typeof MANT_ESTADOS_COMERCIALES)[number];

export const MANT_ESTADO_COMERCIAL_LABELS: Record<MantEstadoComercial, string> =
  {
    prospecto: 'Prospecto',
    piloto: 'Piloto',
    cliente: 'Cliente',
    perdido: 'Perdido',
  };

export const mantEdificioCreateSchema = z.object({
  codigo: z
    .string()
    .trim()
    .min(1, 'El código es obligatorio')
    .max(40, 'Máximo 40 caracteres'),
  nombre: z
    .string()
    .trim()
    .min(1, 'El nombre es obligatorio')
    .max(200, 'Máximo 200 caracteres'),
  direccion: z.string().trim().max(300).nullish(),
  uso: z.enum(MANT_EDIFICIO_USOS).default('residencial'),
  origen: z.enum(MANT_EDIFICIO_ORIGENES).default('obra_propia'),
  /** Obra de la que salió el edificio; solo con origen = 'obra_propia'. */
  projectId: z.string().uuid('Obra no válida').nullish(),
  clienteContactId: z.string().uuid('Cliente no válido').nullish(),
  superficieM2: z
    .number({ invalid_type_error: 'Debe ser un número' })
    .positive('Debe ser mayor que cero')
    .max(10_000_000)
    .nullish(),
  numeroUnidades: z.number().int().nonnegative().max(100_000).nullish(),
  /** Fecha del acta de recepción: arranca los plazos de garantía LOE. */
  fechaEntrega: isoDate.nullish(),
  estadoComercial: z.enum(MANT_ESTADOS_COMERCIALES).default('prospecto'),
  contactoNombre: z.string().trim().max(200).nullish(),
  contactoTelefono: z.string().trim().max(40).nullish(),
  contactoEmail: z.string().trim().email('Email no válido').nullish(),
  notas: z.string().trim().max(2000).nullish(),
});

export const mantEdificioUpdateSchema = mantEdificioCreateSchema.partial();

export type MantEdificioCreateInput = z.input<typeof mantEdificioCreateSchema>;
export type MantEdificioUpdateInput = z.input<typeof mantEdificioUpdateSchema>;

/* ────────────────────── instalaciones del edificio ────────────────────── */

/**
 * Inventario técnico del edificio. Los tipos regulados (ascensores, PCI,
 * térmicas, BT, gas, legionela) exigen empresa habilitada: el plan los
 * subcontrata con acuerdos marco en vez de hacerlos con personal propio.
 */
export const MANT_INSTALACION_TIPOS = [
  'ascensor',
  'pci',
  'caldera_termica',
  'electrica_bt',
  'legionela',
  'gas',
  'fotovoltaica',
  'aerotermia',
  'cubierta',
  'fontaneria',
  'carpinteria',
  'otra',
] as const;
export type MantInstalacionTipo = (typeof MANT_INSTALACION_TIPOS)[number];

export const MANT_INSTALACION_TIPO_LABELS: Record<MantInstalacionTipo, string> =
  {
    ascensor: 'Ascensor',
    pci: 'Protección contra incendios',
    caldera_termica: 'Instalación térmica (RITE)',
    electrica_bt: 'Eléctrica baja tensión',
    legionela: 'ACS / legionela',
    gas: 'Gas',
    fotovoltaica: 'Fotovoltaica',
    aerotermia: 'Aerotermia',
    cubierta: 'Cubierta y fachada',
    fontaneria: 'Fontanería y saneamiento',
    carpinteria: 'Carpintería y cerrajería',
    otra: 'Otra',
  };

/** Tipos que requieren empresa habilitada / inspección por OCA. */
export const MANT_INSTALACION_TIPOS_REGULADOS: readonly MantInstalacionTipo[] =
  ['ascensor', 'pci', 'caldera_termica', 'electrica_bt', 'legionela', 'gas'];

export function isInstalacionRegulada(tipo: MantInstalacionTipo): boolean {
  return MANT_INSTALACION_TIPOS_REGULADOS.includes(tipo);
}

export const mantInstalacionCreateSchema = z.object({
  edificioId: z.string().uuid('Edificio no válido'),
  tipo: z.enum(MANT_INSTALACION_TIPOS),
  descripcion: z
    .string()
    .trim()
    .min(1, 'La descripción es obligatoria')
    .max(300),
  marcaModelo: z.string().trim().max(200).nullish(),
  /** Empresa habilitada que la mantiene (subcontrata con acuerdo marco). */
  mantenedorContactId: z.string().uuid('Mantenedor no válido').nullish(),
  fechaInstalacion: isoDate.nullish(),
  /** Fin de la garantía del fabricante/instalador, distinta de la LOE. */
  garantiaFabricanteHasta: isoDate.nullish(),
  notas: z.string().trim().max(1000).nullish(),
});

export const mantInstalacionUpdateSchema = mantInstalacionCreateSchema
  .omit({ edificioId: true })
  .partial();

export type MantInstalacionCreateInput = z.input<
  typeof mantInstalacionCreateSchema
>;
export type MantInstalacionUpdateInput = z.input<
  typeof mantInstalacionUpdateSchema
>;

/* ─────────────────────── garantías LOE (cálculo puro) ─────────────────────── */

/**
 * Plazos de responsabilidad de la Ley de Ordenación de la Edificación
 * (art. 17), contados desde la recepción de la obra:
 * 1 año acabados, 3 años habitabilidad, 10 años elementos estructurales.
 */
export const LOE_TIPOS_DEFECTO = [
  'acabados',
  'habitabilidad',
  'estructural',
] as const;
export type LoeTipoDefecto = (typeof LOE_TIPOS_DEFECTO)[number];

export const LOE_PLAZO_ANOS: Record<LoeTipoDefecto, number> = {
  acabados: 1,
  habitabilidad: 3,
  estructural: 10,
};

export const LOE_TIPO_DEFECTO_LABELS: Record<LoeTipoDefecto, string> = {
  acabados: 'Acabados (1 año)',
  habitabilidad: 'Habitabilidad (3 años)',
  estructural: 'Estructural (10 años)',
};

export interface GarantiaLoeDto {
  tipo: LoeTipoDefecto;
  hasta: string;
  vigente: boolean;
}

/** Fin de cada plazo LOE y si sigue vigente en `hoy`. Sin fecha de entrega, lista vacía. */
export function computeGarantiasLoe(
  fechaEntrega: string | null,
  hoy: string,
): GarantiaLoeDto[] {
  if (!fechaEntrega) return [];
  return LOE_TIPOS_DEFECTO.map((tipo) => {
    const hasta = addMonths(fechaEntrega, LOE_PLAZO_ANOS[tipo] * 12);
    return { tipo, hasta, vigente: hoy <= hasta };
  });
}

/**
 * ¿Cubre la garantía de obra este defecto en esta fecha? Solo para edificios
 * construidos por la casa: un edificio externo nunca está en garantía nuestra.
 */
export function isEnGarantiaObra(
  origen: MantEdificioOrigen,
  fechaEntrega: string | null,
  tipoDefecto: LoeTipoDefecto | null,
  fecha: string,
): boolean {
  if (origen !== 'obra_propia' || !fechaEntrega || !tipoDefecto) return false;
  return fecha <= addMonths(fechaEntrega, LOE_PLAZO_ANOS[tipoDefecto] * 12);
}

/* ─────────────────────────────── DTOs ─────────────────────────────── */

export interface MantEdificioDto {
  id: string;
  codigo: string;
  nombre: string;
  direccion: string | null;
  uso: MantEdificioUso;
  origen: MantEdificioOrigen;
  projectId: string | null;
  projectNombre: string | null;
  clienteContactId: string | null;
  clienteNombre: string | null;
  superficieM2: number | null;
  numeroUnidades: number | null;
  fechaEntrega: string | null;
  estadoComercial: MantEstadoComercial;
  contactoNombre: string | null;
  contactoTelefono: string | null;
  contactoEmail: string | null;
  notas: string | null;
  /** Calculado contra la fecha de hoy al leer; no se guarda. */
  garantias: GarantiaLoeDto[];
  numInstalaciones: number;
  createdAt: string;
}

export interface MantInstalacionDto {
  id: string;
  edificioId: string;
  tipo: MantInstalacionTipo;
  regulada: boolean;
  descripcion: string;
  marcaModelo: string | null;
  mantenedorContactId: string | null;
  mantenedorNombre: string | null;
  fechaInstalacion: string | null;
  garantiaFabricanteHasta: string | null;
  notas: string | null;
  createdAt: string;
}
