/**
 * Fase 72. Riesgos, controles, seguros y continuidad: reglas puras. Importes
 * en céntimos `bigint`, mitigaciones en puntos básicos (10000 = 100 %) y
 * puntuaciones enteras de 1 a 25. No lee el reloj.
 *
 * - Inherente = probabilidad × impacto (1-5 cada uno).
 * - Residual = inherente × ∏(1 − mitigación) de los controles que mitigan, hacia
 *   arriba y con mínimo 1. Solo mitiga un control activo cuya última prueba es
 *   eficaz y no ha caducado: un control sin probar no baja el riesgo.
 * - Cobertura de obra: cada seguro exigido pide UNA cobertura en vigor de su
 *   ramo que llegue al mínimo; las sumas de varias pólizas no se acumulan.
 */
import { z } from 'zod';
import { addDays } from './calculo';
import { sumarMesesFecha } from './fase59';

export const CATEGORIAS_RIESGO = [
  'financiero',
  'fiscal',
  'legal',
  'operativo',
  'obra',
  'proveedor',
  'cliente',
  'tecnologico',
] as const;
export type CategoriaRiesgo = (typeof CATEGORIAS_RIESGO)[number];

export const AMBITOS_RIESGO = ['empresa', 'obra', 'proceso'] as const;

export const TIPOS_SEGURO = [
  'responsabilidad_civil',
  'todo_riesgo_construccion',
  'decenal',
  'flota',
  'accidentes',
  'administradores',
] as const;
export type TipoSeguro = (typeof TIPOS_SEGURO)[number];
export const TIPO_SEGURO_LABELS: Record<TipoSeguro, string> = {
  responsabilidad_civil: 'Responsabilidad civil',
  todo_riesgo_construccion: 'Todo riesgo construcción',
  decenal: 'Decenal',
  flota: 'Flota',
  accidentes: 'Accidentes',
  administradores: 'Administradores (D&O)',
};

export const FRECUENCIAS_CONTROL = [
  'mensual',
  'trimestral',
  'semestral',
  'anual',
] as const;
export type FrecuenciaControl = (typeof FRECUENCIAS_CONTROL)[number];
const MESES_FRECUENCIA: Record<FrecuenciaControl, number> = {
  mensual: 1,
  trimestral: 3,
  semestral: 6,
  anual: 12,
};

/* ─────────────────────────── estados ─────────────────────────── */

export type EstadoRiesgo = 'abierto' | 'cerrado';
export type EstadoAccionRiesgo = 'pendiente' | 'hecha' | 'cancelada';
export type EstadoControl = 'activo' | 'baja';
export type EstadoVigencia72 = 'activa' | 'baja';
export type EstadoRequisitoSeguro = 'vigente' | 'baja';
export type EstadoSiniestro =
  'abierto' | 'en_tramite' | 'cerrado' | 'rechazado';

export const RIESGO_TRANSITIONS: Record<EstadoRiesgo, readonly EstadoRiesgo[]> =
  { abierto: ['cerrado'], cerrado: [] };
export const ACCION_RIESGO_TRANSITIONS: Record<
  EstadoAccionRiesgo,
  readonly EstadoAccionRiesgo[]
> = { pendiente: ['hecha', 'cancelada'], hecha: [], cancelada: [] };
/** Controles, coberturas, requisitos y dependencias: en vigor → baja. */
export const BAJA_TRANSITIONS: Record<
  'activo' | 'activa' | 'vigente' | 'baja',
  readonly 'baja'[]
> = { activo: ['baja'], activa: ['baja'], vigente: ['baja'], baja: [] };
export const SINIESTRO_TRANSITIONS: Record<
  EstadoSiniestro,
  readonly EstadoSiniestro[]
> = {
  abierto: ['en_tramite', 'cerrado', 'rechazado'],
  en_tramite: ['cerrado', 'rechazado'],
  cerrado: [],
  rechazado: [],
};

export const CODIGOS_ERROR_FASE72 = {
  ALCANCE: 'RISK_SCOPE_RESTRICTED',
  DATOS: 'RISK_INVALID',
  FECHA: 'RISK_DATE_INVALID',
  RESPONSABLE: 'RISK_OWNER_INVALID',
  RIESGO: 'RISK_NOT_FOUND',
  RIESGO_CERRADO: 'RISK_CLOSED',
  RIESGO_PENDIENTE: 'RISK_HAS_OPEN_ITEMS',
  CODIGO: 'RISK_CODE_TAKEN',
  ACCION: 'RISK_ACTION_NOT_FOUND',
  CONTROL: 'CONTROL_NOT_FOUND',
  CONTROL_BAJA: 'CONTROL_NOT_ACTIVE',
  POLIZA: 'INSURANCE_POLICY_NOT_FOUND',
  POLIZA_ANULADA: 'INSURANCE_POLICY_NOT_ACTIVE',
  COBERTURA: 'INSURANCE_COVERAGE_NOT_FOUND',
  REQUISITO: 'INSURANCE_REQUIREMENT_NOT_FOUND',
  REQUISITO_DUPLICADO: 'INSURANCE_REQUIREMENT_DUPLICATED',
  OBRA_SIN_SEGURO: 'PROJECT_INSURANCE_MISSING',
  SINIESTRO: 'INSURANCE_CLAIM_NOT_FOUND',
  SINIESTRO_DUPLICADO: 'INSURANCE_CLAIM_DUPLICATED',
  DEPENDENCIA: 'BUSINESS_DEPENDENCY_NOT_FOUND',
  DEPENDENCIA_DUPLICADA: 'BUSINESS_DEPENDENCY_DUPLICATED',
  DOCUMENTO: 'DOCUMENT_NOT_FOUND',
  INFORME: 'RISK_REPORT_NOT_FOUND',
} as const;

/* ─────────────────────────── riesgo ─────────────────────────── */

export function riesgoInherente(probabilidad: number, impacto: number): number {
  for (const n of [probabilidad, impacto])
    if (!Number.isInteger(n) || n < 1 || n > 5)
      throw new RangeError('Probabilidad e impacto van de 1 a 5');
  return probabilidad * impacto;
}

/** Hacia arriba: redondear nunca hace parecer menor el riesgo. */
export function riesgoResidual(
  inherente: number,
  mitigacionesPb: readonly number[],
): number {
  let num = BigInt(inherente);
  let den = 1n;
  for (const pb of mitigacionesPb) {
    if (!Number.isInteger(pb) || pb < 0 || pb > 10_000)
      throw new RangeError('Mitigación no válida');
    num *= BigInt(10_000 - pb);
    den *= 10_000n;
  }
  const techo = (num + den - 1n) / den;
  return Number(techo < 1n ? 1n : techo);
}

export type NivelRiesgo = 'bajo' | 'medio' | 'alto' | 'critico';
export const nivelRiesgo = (puntos: number): NivelRiesgo =>
  puntos >= 15
    ? 'critico'
    : puntos >= 10
      ? 'alto'
      : puntos >= 5
        ? 'medio'
        : 'bajo';

/* ─────────────────────────── controles ─────────────────────────── */

export interface ControlEvaluable {
  frecuencia: FrecuenciaControl;
  fechaInicio: string;
  ultimaPrueba: { fecha: string; resultado: 'eficaz' | 'ineficaz' } | null;
}

/** Último día para probarlo: un periodo desde la última prueba o el inicio. */
export const limitePrueba = (c: ControlEvaluable) =>
  sumarMesesFecha(
    c.ultimaPrueba?.fecha ?? c.fechaInicio,
    MESES_FRECUENCIA[c.frecuencia],
  );

export type SituacionControl = 'eficaz' | 'ineficaz' | 'sin_probar' | 'vencido';
export function situacionControl(
  c: ControlEvaluable,
  fecha: string,
): SituacionControl {
  if (fecha > limitePrueba(c)) return 'vencido';
  return c.ultimaPrueba?.resultado ?? 'sin_probar';
}

/* ─────────────────────────── seguros ─────────────────────────── */

export interface CoberturaVigente {
  tipo: TipoSeguro;
  sumaCentimos: bigint;
  desde: string;
  hasta: string;
}
export interface RequisitoSeguro {
  tipo: TipoSeguro;
  minimoCentimos: bigint;
}

/** Mejor cobertura en vigor de cada seguro exigido, y si llega al mínimo. */
export function coberturaObra(
  requisitos: readonly RequisitoSeguro[],
  coberturas: readonly CoberturaVigente[],
  fecha: string,
) {
  const detalle = requisitos.map((r) => {
    const mejor = coberturas
      .filter((c) => c.tipo === r.tipo && c.desde <= fecha && fecha <= c.hasta)
      .reduce((m, c) => (c.sumaCentimos > m ? c.sumaCentimos : m), 0n);
    return {
      tipo: r.tipo,
      minimoCentimos: r.minimoCentimos,
      contratadoCentimos: mejor,
      cubierto: mejor >= r.minimoCentimos,
    };
  });
  return { cubierta: detalle.every((d) => d.cubierto), detalle };
}

/* ─────────────────────────── alertas ─────────────────────────── */

export const DIAS_AVISO_POLIZA = 30;

/** En vigor y a 30 días o menos de su vencimiento. */
export const polizaPorVencer = (hasta: string, fecha: string) =>
  hasta >= fecha && hasta <= addDays(fecha, DIAS_AVISO_POLIZA);

export type AlertaRiesgo = {
  /** Número en la central de alertas; `null` si no está en el Anexo B. */
  numero: 28 | 29 | 30 | null;
  codigo:
    | 'obra_sin_seguro'
    | 'poliza_vence'
    | 'control_no_probado'
    | 'riesgo_alto_sin_plan';
  severidad: 'alta' | 'media';
  entidadId: string;
  mensaje: string;
};

export function alertasRiesgos(d: {
  fecha: string;
  obras: {
    id: string;
    codigo: string;
    enCurso: boolean;
    faltan: TipoSeguro[];
  }[];
  polizas: { id: string; numero: string; hasta: string }[];
  controles: (ControlEvaluable & { id: string; codigo: string })[];
  riesgos: {
    id: string;
    codigo: string;
    residual: number | null;
    accionesPendientes: number;
  }[];
}): AlertaRiesgo[] {
  const a: AlertaRiesgo[] = [];
  for (const o of d.obras)
    if (o.enCurso && o.faltan.length)
      a.push({
        numero: 28,
        codigo: 'obra_sin_seguro',
        severidad: 'alta',
        entidadId: o.id,
        mensaje: `La obra ${o.codigo} está en curso sin el seguro exigido: ${o.faltan
          .map((t) => TIPO_SEGURO_LABELS[t])
          .join(', ')}`,
      });
  for (const r of d.riesgos)
    if (
      r.residual !== null &&
      ['alto', 'critico'].includes(nivelRiesgo(r.residual)) &&
      r.accionesPendientes === 0
    )
      a.push({
        numero: null,
        codigo: 'riesgo_alto_sin_plan',
        severidad: 'alta',
        entidadId: r.id,
        mensaje: `El riesgo ${r.codigo} es ${nivelRiesgo(r.residual) === 'alto' ? 'alto' : 'crítico'} (${r.residual}) y no tiene plan de acción`,
      });
  for (const p of d.polizas)
    if (polizaPorVencer(p.hasta, d.fecha))
      a.push({
        numero: 29,
        codigo: 'poliza_vence',
        severidad: 'media',
        entidadId: p.id,
        mensaje: `La póliza ${p.numero} vence el ${p.hasta}`,
      });
  for (const c of d.controles)
    if (situacionControl(c, d.fecha) === 'vencido')
      a.push({
        numero: 30,
        codigo: 'control_no_probado',
        severidad: 'media',
        entidadId: c.id,
        mensaje: `El control ${c.codigo} no se ha probado en su plazo (${limitePrueba(c)})`,
      });
  return a;
}

/* ─────────────────────── los nueve del informe ─────────────────────── */

export interface RiesgoPlantilla {
  codigo: string;
  titulo: string;
  descripcion: string;
  proceso: string;
  categoria: CategoriaRiesgo;
  alerta: number;
  control: {
    nombre: string;
    descripcion: string;
    frecuencia: FrecuenciaControl;
    mitigacionPb: number;
  };
}

const plantilla = (
  alerta: number,
  categoria: CategoriaRiesgo,
  proceso: string,
  titulo: string,
  descripcion: string,
  frecuencia: FrecuenciaControl,
  control: string,
  comprobacion: string,
): RiesgoPlantilla => ({
  codigo: `R-0${alerta}`,
  titulo,
  descripcion,
  proceso,
  categoria,
  alerta,
  // Punto de partida prudente; la eficacia real la demuestran las pruebas.
  control: {
    nombre: control,
    descripcion: comprobacion,
    frecuencia,
    mitigacionPb: 5000,
  },
});

/** Alertas 1 a 9 del Anexo B: las del «mapa de alertas» del informe. */
export const RIESGOS_INFORME: readonly RiesgoPlantilla[] = [
  plantilla(
    1,
    'financiero',
    'Cierre mensual',
    'Resultado no devengado',
    'El resultado del mes se publica sin amortización o sin impuesto.',
    'mensual',
    'Cierre con todos los devengos',
    'Revisar que el mes cerrado incluye amortización, periodificaciones e impuesto.',
  ),
  plantilla(
    2,
    'financiero',
    'Deterioros',
    'Deterioro sin expediente',
    'Hay saldo de deterioro sin un expediente aprobado que lo justifique.',
    'trimestral',
    'Expediente por deterioro',
    'Cotejar los saldos de las cuentas 39 y 49 con los expedientes aprobados.',
  ),
  plantilla(
    3,
    'legal',
    'Pagos',
    'Morosidad legal',
    'El periodo medio de pago o alguna factura supera el plazo legal.',
    'mensual',
    'Revisión de plazos de pago',
    'Revisar el periodo medio de pago y las facturas que superan 60 días.',
  ),
  plantilla(
    4,
    'operativo',
    'Contabilidad',
    'Cuenta-cajón',
    'Una subcuenta de «otros» concentra gasto sin clasificar.',
    'trimestral',
    'Reclasificación de cuentas genéricas',
    'Revisar el detalle de las subcuentas genéricas y reclasificar lo identificado.',
  ),
  plantilla(
    5,
    'operativo',
    'Personal',
    'Coste de personal desalineado',
    'El coste de personal crece más que la plantilla.',
    'trimestral',
    'Conciliación de nóminas y plantilla',
    'Comparar el crecimiento del coste de personal con el de la plantilla media.',
  ),
  plantilla(
    6,
    'cliente',
    'Cobros',
    'Retención vencida sin cobrar',
    'Una retención de garantía pasa su fecha de devolución sin cobrarse.',
    'mensual',
    'Seguimiento de retenciones',
    'Reclamar las retenciones cuya fecha de liberación ya ha pasado.',
  ),
  plantilla(
    7,
    'proveedor',
    'Compras',
    'Concentración en proveedores',
    'Un solo proveedor concentra demasiado pasivo comercial.',
    'trimestral',
    'Revisión de concentración',
    'Revisar el peso de los mayores proveedores y sus alternativas.',
  ),
  plantilla(
    8,
    'fiscal',
    'Impuestos',
    'Disciplina fiscal',
    'Se aplaza un impuesto habiendo caja, o se recibe una sanción.',
    'trimestral',
    'Calendario fiscal cumplido',
    'Comprobar que cada obligación del trimestre se presentó y pagó en plazo.',
  ),
  plantilla(
    9,
    'cliente',
    'Recobro',
    'Dudoso sin gestión',
    'Un saldo dudoso lleva más de 60 días sin gestión de recobro.',
    'mensual',
    'Gestión de recobro al día',
    'Comprobar que cada saldo dudoso tiene una gestión en los últimos 60 días.',
  ),
];

/* ─────────────────────────── entradas ─────────────────────────── */

/** En minúsculas, como los devuelve la base: se comparan en memoria. */
const id = z.string().uuid().toLowerCase();
/** PostgreSQL no guarda el carácter nulo. */
const sinNulo = (s: z.ZodString) =>
  s.refine((v) => !v.includes('\0'), { message: 'Carácter no válido' });
const texto = (max: number) => sinNulo(z.string().trim().min(1).max(max));
const motivo = sinNulo(z.string().trim().min(10).max(500));
const fecha = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/)
  .refine(
    (f) => {
      const d = new Date(`${f}T00:00:00Z`);
      return (
        // Los plazos que se suman a una fecha no deben pasar del año 9999.
        f >= '1900-01-01' &&
        f < '9990-01-01' &&
        !Number.isNaN(d.getTime()) &&
        d.toISOString().startsWith(f)
      );
    },
    { message: 'Fecha no válida' },
  );
/** Hasta 15 cifras: cabe en `bigint` y sobra para cualquier suma asegurada. */
const centimos = z.string().regex(/^(0|[1-9]\d{0,14})$/, 'Céntimos enteros');
const centimosPositivos = centimos.refine((v) => v !== '0', {
  message: 'Debe ser mayor que cero',
});
const punto = z.number().int().min(1).max(5);
const alerta = z.number().int().min(1).max(99);
const sinRepetir = <T extends z.ZodTypeAny>(tipo: T, max: number) =>
  z
    .array(tipo)
    .max(max)
    .refine((v) => new Set(v).size === v.length, {
      message: 'Hay valores repetidos',
    });

const datosRiesgo = {
  titulo: texto(160),
  descripcion: texto(1000),
  responsableId: id,
  alertas: sinRepetir(alerta, 34).default([]),
  seguros: sinRepetir(z.enum(TIPOS_SEGURO), TIPOS_SEGURO.length).default([]),
};
export const riesgoSchema = z
  .object({
    codigo: texto(20),
    ambito: z.enum(AMBITOS_RIESGO),
    obraId: id.optional(),
    proceso: texto(120).optional(),
    categoria: z.enum(CATEGORIAS_RIESGO),
    ...datosRiesgo,
  })
  .strict()
  .refine((r) => (r.ambito === 'obra') === (r.obraId !== undefined), {
    path: ['obraId'],
    message: 'La obra se indica solo en un riesgo de obra',
  })
  .refine((r) => (r.ambito === 'proceso') === (r.proceso !== undefined), {
    path: ['proceso'],
    message: 'El proceso se indica solo en un riesgo de proceso',
  });
export type RiesgoInput = z.infer<typeof riesgoSchema>;

export const actualizarRiesgoSchema = z.object(datosRiesgo).strict();
export type ActualizarRiesgoInput = z.infer<typeof actualizarRiesgoSchema>;

export const plantillaRiesgosSchema = z
  .object({ responsableId: id, responsableControlesId: id })
  .strict();
export type PlantillaRiesgosInput = z.infer<typeof plantillaRiesgosSchema>;

export const motivoRiesgoSchema = z.object({ motivo }).strict();
export type MotivoRiesgoInput = z.infer<typeof motivoRiesgoSchema>;

export const evaluacionRiesgoSchema = z
  .object({
    fecha,
    probabilidad: punto,
    impacto: punto,
    justificacion: texto(1000),
  })
  .strict();
export type EvaluacionRiesgoInput = z.infer<typeof evaluacionRiesgoSchema>;

export const accionRiesgoSchema = z
  .object({ descripcion: texto(500), responsableId: id, fechaLimite: fecha })
  .strict();
export type AccionRiesgoInput = z.infer<typeof accionRiesgoSchema>;

export const cerrarAccionSchema = z
  .object({ estado: z.enum(['hecha', 'cancelada']), resultado: motivo })
  .strict();
export type CerrarAccionInput = z.infer<typeof cerrarAccionSchema>;

export const materializacionSchema = z
  .object({
    fecha,
    alerta: alerta.optional(),
    impactoCentimos: centimos,
    descripcion: texto(1000),
  })
  .strict();
export type MaterializacionInput = z.infer<typeof materializacionSchema>;

const datosControl = {
  nombre: texto(160),
  descripcion: texto(1000),
  responsableId: id,
};
export const controlSchema = z
  .object({
    riesgoId: id,
    codigo: texto(20),
    ...datosControl,
    frecuencia: z.enum(FRECUENCIAS_CONTROL),
    mitigacionPb: z.number().int().min(1).max(9000),
    fechaInicio: fecha,
  })
  .strict();
export type ControlInput = z.infer<typeof controlSchema>;
export const actualizarControlSchema = z.object(datosControl).strict();
export type ActualizarControlInput = z.infer<typeof actualizarControlSchema>;

export const pruebaControlSchema = z
  .object({
    fecha,
    resultado: z.enum(['eficaz', 'ineficaz']),
    evidencia: texto(1000),
    documentoId: id.optional(),
  })
  .strict();
export type PruebaControlInput = z.infer<typeof pruebaControlSchema>;

export const coberturaSeguroSchema = z
  .object({
    polizaId: id,
    tipo: z.enum(TIPOS_SEGURO),
    /** Sin obra, la cobertura vale para todas. */
    obraId: id.optional(),
    sumaCentimos: centimosPositivos,
    franquiciaCentimos: centimos,
  })
  .strict()
  // Zod evalúa esto aunque un importe no sea válido: `Number` no lanza y es
  // exacto con 15 cifras.
  .refine((c) => !(Number(c.franquiciaCentimos) >= Number(c.sumaCentimos)), {
    path: ['franquiciaCentimos'],
    message: 'La franquicia debe ser menor que la suma asegurada',
  });
export type CoberturaSeguroInput = z.infer<typeof coberturaSeguroSchema>;

export const requisitoSeguroSchema = z
  .object({
    tipo: z.enum(TIPOS_SEGURO),
    minimoCentimos: centimosPositivos,
    origen: texto(240),
  })
  .strict();
export type RequisitoSeguroInput = z.infer<typeof requisitoSeguroSchema>;

export const siniestroSchema = z
  .object({
    coberturaId: id,
    obraId: id.optional(),
    referencia: texto(60),
    fechaSiniestro: fecha,
    fechaParte: fecha,
    descripcion: texto(1000),
    reclamadoCentimos: centimosPositivos,
  })
  .strict()
  .refine((s) => s.fechaParte >= s.fechaSiniestro, {
    path: ['fechaParte'],
    message: 'El parte no puede ser anterior al siniestro',
  });
export type SiniestroInput = z.infer<typeof siniestroSchema>;

export const seguimientoSiniestroSchema = z
  .object({
    estado: z.enum(['en_tramite', 'cerrado', 'rechazado']),
    nota: texto(1000),
    indemnizacionCentimos: centimos.optional(),
  })
  .strict()
  .refine(
    (s) => (s.estado === 'cerrado') === (s.indemnizacionCentimos !== undefined),
    {
      path: ['indemnizacionCentimos'],
      message: 'La indemnización se indica al cerrar el siniestro',
    },
  );
export type SeguimientoSiniestroInput = z.infer<
  typeof seguimientoSiniestroSchema
>;

const datosDependencia = {
  criticidad: punto,
  plan: texto(2000),
  responsableId: id,
  fechaRevision: fecha,
};
export const dependenciaSchema = z
  .object({
    tipo: z.enum(['proveedor', 'persona', 'sistema']),
    nombre: texto(160),
    proveedorId: id.optional(),
    ...datosDependencia,
  })
  .strict()
  .refine((d) => d.proveedorId === undefined || d.tipo === 'proveedor', {
    path: ['proveedorId'],
    message: 'El tercero se indica solo en un proveedor clave',
  });
export type DependenciaInput = z.infer<typeof dependenciaSchema>;
export const actualizarDependenciaSchema = z.object(datosDependencia).strict();
export type ActualizarDependenciaInput = z.infer<
  typeof actualizarDependenciaSchema
>;

export const informeRiesgosSchema = z
  .object({
    ejercicio: z.number().int().min(2000).max(2100),
    trimestre: z.number().int().min(1).max(4),
    comentarios: texto(4000).optional(),
  })
  .strict();
export type InformeRiesgosInput = z.infer<typeof informeRiesgosSchema>;

export const fechaRiesgosQuerySchema = z
  .object({ fecha: fecha.optional() })
  .strict();
export type FechaRiesgosQuery = z.infer<typeof fechaRiesgosQuerySchema>;
