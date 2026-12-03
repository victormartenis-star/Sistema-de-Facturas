import { z } from 'zod';
import { daysBetween } from './calculo';
import { mulDivRound, toScaled } from './dinero';
import { DOCUMENTO_PRL_TYPES, type DocumentoPRLType } from './proveedores';

/**
 * Gestión laboral de obra, control PRL por trabajador y control CAE de
 * subcontratas (Fase 20).
 *
 * Regla de negocio explícita (equivalente a la activación por centro de SAP
 * EHS / Oracle Subcontractor Compliance):
 *  - Cada obra decide si el control PRL/CAE es BLOQUEANTE
 *    (`projects.control_prl_cae`). Sin activarlo, el sistema solo AVISA
 *    (panel de estado) para no romper la operativa histórica.
 *  - Con el control activo, un parte de personal exige ficha de trabajador,
 *    asignación vigente del trabajador a la obra en la fecha del parte,
 *    documentación PRL obligatoria vigente en esa fecha y, si el trabajador
 *    es de una subcontrata, habilitación CAE de la subcontrata en la obra y
 *    documentación de empresa vigente. Lo mismo se comprueba al asignar
 *    personal a la obra (en `fechaDesde`) y al aprobar el parte.
 *
 * Toda la aritmética de horas y coste va en enteros `BigInt`: horas en
 * centésimas (2 decimales) y euros en céntimos. Sin leer el reloj: la fecha
 * de referencia entra siempre como parámetro.
 */

const isoDate = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'Formato de fecha esperado: AAAA-MM-DD');

/* ────────────────────── catálogos ────────────────────── */

export const REQUISITO_PRL_TIPOS = [
  'formacion_prl',
  'reconocimiento_medico',
  'entrega_epi',
  'formacion_especifica',
  'otro',
] as const;
export type RequisitoPrlTipo = (typeof REQUISITO_PRL_TIPOS)[number];

export const REQUISITO_PRL_TIPO_LABELS: Record<RequisitoPrlTipo, string> = {
  formacion_prl: 'Formación PRL (art. 19 LPRL / TPC)',
  reconocimiento_medico: 'Reconocimiento médico (aptitud)',
  entrega_epi: 'Entrega de EPIs',
  formacion_especifica: 'Formación específica del puesto',
  otro: 'Otro requisito',
};

/** Requisitos sin los que un trabajador no puede trabajar en una obra con control activo. */
export const REQUISITOS_PRL_OBLIGATORIOS: readonly RequisitoPrlTipo[] = [
  'formacion_prl',
  'reconocimiento_medico',
  'entrega_epi',
];

/** Documentación de empresa (subcontrata) obligatoria para la habilitación CAE. */
export const DOCUMENTOS_CAE_EMPRESA_OBLIGATORIOS: readonly DocumentoPRLType[] =
  ['plan_seguridad', 'seguro_rc', 'certificado_ss'];

/** Ventana de preaviso de caducidad (días): avisa sin bloquear. */
export const PRL_CAE_DIAS_AVISO = 30;

/** Máximo de horas (en centésimas) que un trabajador puede imputar en un día. */
export const MAX_CENTESIMAS_HORA_DIA = 2400n;

export const ASIGNACION_OBRA_ESTADOS = ['activa', 'finalizada'] as const;
export type AsignacionObraEstado = (typeof ASIGNACION_OBRA_ESTADOS)[number];

export const CAE_HABILITACION_ESTADOS = ['habilitada', 'suspendida'] as const;
export type CaeHabilitacionEstado = (typeof CAE_HABILITACION_ESTADOS)[number];

export const ESTADOS_CONTROL_PRL_CAE = [
  'conforme',
  'con_avisos',
  'no_conforme',
] as const;
export type EstadoControlPrlCae = (typeof ESTADOS_CONTROL_PRL_CAE)[number];

export const ESTADO_CONTROL_PRL_CAE_LABELS: Record<
  EstadoControlPrlCae,
  string
> = {
  conforme: 'Conforme',
  con_avisos: 'Con avisos',
  no_conforme: 'No conforme',
};

/** Códigos RFC 7807 (`errorCode`) de la Fase 20. */
export const CODIGOS_ERROR_LABORAL = {
  PRL_NO_CONFORME: 'PRL_DOCUMENTACION_NO_CONFORME',
  CAE_NO_CONFORME: 'CAE_HABILITACION_NO_CONFORME',
  NO_ASIGNADO: 'TRABAJADOR_NO_ASIGNADO_OBRA',
  TRABAJADOR_REQUERIDO: 'PARTE_TRABAJADOR_REQUERIDO',
  HORAS_DIA: 'PARTE_HORAS_DIA_EXCEDIDAS',
  PARTE_APROBADO: 'PARTE_PERSONAL_APROBADO',
  PARTE_YA_APROBADO: 'PARTE_PERSONAL_YA_APROBADO',
  MAQUINARIA_APROBADO: 'PARTE_MAQUINARIA_APROBADO',
  MAQUINARIA_YA_APROBADO: 'PARTE_MAQUINARIA_YA_APROBADO',
  ASIGNACION_DUPLICADA: 'ASIGNACION_OBRA_DUPLICADA',
  ASIGNACION_FINALIZADA: 'ASIGNACION_OBRA_FINALIZADA',
  CAE_DUPLICADA: 'CAE_HABILITACION_DUPLICADA',
  SUBCONTRATA_REQUERIDA: 'TRABAJADOR_SUBCONTRATA_REQUERIDA',
  FECHAS_INVALIDAS: 'PRL_CAE_FECHAS_INVALIDAS',
} as const;

/* ────────────────────── esquemas de entrada ────────────────────── */

function fechasOrdenadas<T extends Record<string, unknown>>(
  desde: keyof T,
  hasta: keyof T,
  mensaje: string,
) {
  return (v: T, ctx: z.RefinementCtx) => {
    const d = v[desde];
    const h = v[hasta];
    if (typeof d === 'string' && typeof h === 'string' && h < d) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: [String(hasta)],
        message: mensaje,
      });
    }
  };
}

const requisitoPrlBase = z.object({
  tipo: z.enum(REQUISITO_PRL_TIPOS),
  /** Obra concreta (formación/EPI específicos); nulo = vale para todas. */
  projectId: z.string().uuid('Obra no válida').nullish(),
  referencia: z.string().trim().max(100).nullish(),
  fechaEmision: isoDate,
  /** Sin caducidad = permanente (p. ej. formación de 60 h del convenio). */
  fechaCaducidad: isoDate.nullish(),
  notas: z.string().trim().max(1000).nullish(),
});

export const requisitoPrlCreateSchema = requisitoPrlBase.superRefine(
  fechasOrdenadas<z.infer<typeof requisitoPrlBase>>(
    'fechaEmision',
    'fechaCaducidad',
    'La caducidad no puede ser anterior a la emisión',
  ),
);
export type RequisitoPrlCreateInput = z.input<typeof requisitoPrlCreateSchema>;

export const requisitoPrlUpdateSchema = z.object({
  referencia: z.string().trim().max(100).nullish(),
  fechaEmision: isoDate.optional(),
  fechaCaducidad: isoDate.nullish(),
  rechazado: z.boolean().optional(),
  notas: z.string().trim().max(1000).nullish(),
});
export type RequisitoPrlUpdateInput = z.input<typeof requisitoPrlUpdateSchema>;

const asignacionBase = z.object({
  trabajadorId: z.string().uuid('Trabajador no válido'),
  fechaDesde: isoDate,
  fechaHasta: isoDate.nullish(),
  notas: z.string().trim().max(1000).nullish(),
});

export const asignacionObraCreateSchema = asignacionBase.superRefine(
  fechasOrdenadas<z.infer<typeof asignacionBase>>(
    'fechaDesde',
    'fechaHasta',
    'La fecha de fin no puede ser anterior a la de inicio',
  ),
);
export type AsignacionObraCreateInput = z.input<
  typeof asignacionObraCreateSchema
>;

export const asignacionObraFinalizarSchema = z.object({
  fechaHasta: isoDate,
});
export type AsignacionObraFinalizarInput = z.input<
  typeof asignacionObraFinalizarSchema
>;

const caeBase = z.object({
  proveedorId: z.string().uuid('Subcontrata no válida'),
  fechaDesde: isoDate,
  fechaHasta: isoDate,
  notas: z.string().trim().max(1000).nullish(),
});

export const caeHabilitacionCreateSchema = caeBase.superRefine(
  fechasOrdenadas<z.infer<typeof caeBase>>(
    'fechaDesde',
    'fechaHasta',
    'La fecha de fin no puede ser anterior a la de inicio',
  ),
);
export type CaeHabilitacionCreateInput = z.input<
  typeof caeHabilitacionCreateSchema
>;

export const caeHabilitacionUpdateSchema = z
  .object({
    estado: z.enum(CAE_HABILITACION_ESTADOS).optional(),
    fechaHasta: isoDate.optional(),
    motivo: z.string().trim().max(500).nullish(),
  })
  .superRefine((v, ctx) => {
    if (v.estado === 'suspendida' && !v.motivo) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['motivo'],
        message: 'Suspender la habilitación CAE exige un motivo',
      });
    }
  });
export type CaeHabilitacionUpdateInput = z.input<
  typeof caeHabilitacionUpdateSchema
>;

export const controlPrlCaeObraSchema = z.object({
  activo: z.boolean(),
});
export type ControlPrlCaeObraInput = z.input<typeof controlPrlCaeObraSchema>;

export const estadoPrlCaeQuerySchema = z.object({
  fecha: isoDate.optional(),
});

/* ────────────────────── DTO ────────────────────── */

export interface RequisitoPrlDto {
  id: string;
  trabajadorId: string;
  projectId: string | null;
  tipo: RequisitoPrlTipo;
  referencia: string | null;
  fechaEmision: string;
  fechaCaducidad: string | null;
  rechazado: boolean;
  notas: string | null;
  version: number;
  createdAt: string;
}

export interface AsignacionObraDto {
  id: string;
  projectId: string;
  trabajadorId: string;
  trabajadorNombre: string | null;
  trabajadorTipo: 'propio' | 'subcontratado' | null;
  proveedorId: string | null;
  fechaDesde: string;
  fechaHasta: string | null;
  estado: AsignacionObraEstado;
  notas: string | null;
  version: number;
  /** Evaluación PRL/CAE en `fechaDesde` en el momento del alta (solo en la respuesta de alta). */
  control?: ResultadoControlPrlCae;
}

export interface CaeHabilitacionDto {
  id: string;
  projectId: string;
  proveedorId: string;
  proveedorNombre: string | null;
  fechaDesde: string;
  fechaHasta: string;
  estado: CaeHabilitacionEstado;
  motivo: string | null;
  notas: string | null;
  version: number;
}

export interface IncidenciaPrlCae {
  codigo: string;
  mensaje: string;
}

export interface ResultadoControlPrlCae {
  estado: EstadoControlPrlCae;
  bloqueos: IncidenciaPrlCae[];
  avisos: IncidenciaPrlCae[];
}

export interface EstadoTrabajadorObraDto {
  asignacionId: string;
  trabajadorId: string;
  trabajadorNombre: string | null;
  trabajadorTipo: 'propio' | 'subcontratado' | null;
  proveedorId: string | null;
  control: ResultadoControlPrlCae;
}

export interface EstadoSubcontrataObraDto {
  proveedorId: string;
  proveedorNombre: string | null;
  habilitacionId: string | null;
  control: ResultadoControlPrlCae;
}

export interface CosteLaboralObraDto {
  partes: number;
  partesAprobados: number;
  horas: number;
  horasAprobadas: number;
  coste: number;
  costeAprobado: number;
}

export interface EstadoPrlCaeObraDto {
  projectId: string;
  fecha: string;
  controlActivo: boolean;
  projectVersion: number;
  trabajadores: EstadoTrabajadorObraDto[];
  subcontratas: EstadoSubcontrataObraDto[];
  costeLaboral: CosteLaboralObraDto;
  resumen: Record<EstadoControlPrlCae, number>;
}

/* ────────────────────── horas y coste en BigInt ────────────────────── */

/** Horas decimales → centésimas de hora (`7.5` → `750n`), half-up exacto. */
export function horasACentesimas(horas: string | number): bigint {
  return toScaled(horas, 2);
}

/** Centésimas de hora → número para los DTO. */
export function centesimasAHoras(c: bigint): number {
  return Number(c) / 100;
}

/**
 * Coste de un parte en céntimos: (h_ord × tarifa_ord + h_extra × tarifa_extra)
 * con horas en centésimas y tarifas en céntimos; un único redondeo half-up al
 * céntimo sobre la suma (sin acumular errores por línea). No muta la entrada.
 */
export function costeParteCentimos(e: {
  ordinaryHours: string | number;
  overtimeHours: string | number;
  ordinaryRate: string | number;
  overtimeRate: string | number;
}): bigint {
  const ord = horasACentesimas(e.ordinaryHours) * toScaled(e.ordinaryRate, 2);
  const ext = horasACentesimas(e.overtimeHours) * toScaled(e.overtimeRate, 2);
  return mulDivRound(ord + ext, 1n, 100n);
}

/** Coste de un parte de maquinaria en céntimos: horas (centésimas) × tarifa, un redondeo. */
export function costeParteMaquinariaCentimos(e: {
  hoursUsed: string | number;
  hourlyRate: string | number;
}): bigint {
  return mulDivRound(
    horasACentesimas(e.hoursUsed) * toScaled(e.hourlyRate, 2),
    1n,
    100n,
  );
}

/**
 * Comprueba que las horas del trabajador en un día (todas las obras) no
 * superen 24 h con el parte nuevo. `existentes` son las centésimas de los
 * partes ya registrados ese día (excluido el que se edita).
 */
export function validarHorasDia(
  existentes: readonly bigint[],
  nuevo: bigint,
  maximo: bigint = MAX_CENTESIMAS_HORA_DIA,
): { ok: boolean; totalCentesimas: bigint; excesoCentesimas: bigint } {
  const total = existentes.reduce((a, b) => a + b, 0n) + nuevo;
  const exceso = total > maximo ? total - maximo : 0n;
  return {
    ok: exceso === 0n,
    totalCentesimas: total,
    excesoCentesimas: exceso,
  };
}

/* ────────────────────── vigencias PRL / CAE ────────────────────── */

export interface RequisitoPrlEvaluable {
  tipo: RequisitoPrlTipo;
  projectId: string | null;
  fechaEmision: string;
  fechaCaducidad: string | null;
  rechazado: boolean;
}

function vigenteEn(
  emision: string,
  caducidad: string | null,
  fecha: string,
): boolean {
  return emision <= fecha && (caducidad === null || caducidad >= fecha);
}

function clasificar(
  bloqueos: IncidenciaPrlCae[],
  avisos: IncidenciaPrlCae[],
): ResultadoControlPrlCae {
  return {
    estado:
      bloqueos.length > 0
        ? 'no_conforme'
        : avisos.length > 0
          ? 'con_avisos'
          : 'conforme',
    bloqueos,
    avisos,
  };
}

/**
 * Documentación PRL de un trabajador en `fecha` para la obra `projectId`.
 * Por cada requisito obligatorio busca un documento no rechazado, aplicable
 * (general o de esa obra) y vigente en la fecha. Falta → bloqueo
 * `PRL_FALTANTE`; solo hay caducados → `PRL_CADUCADO`; el vigente caduca en
 * menos de `diasAviso` → aviso `PRL_PROXIMO_VENCIMIENTO`.
 */
export function evaluarPrlTrabajador(
  docs: readonly RequisitoPrlEvaluable[],
  fecha: string,
  projectId: string | null,
  diasAviso: number = PRL_CAE_DIAS_AVISO,
): ResultadoControlPrlCae {
  const bloqueos: IncidenciaPrlCae[] = [];
  const avisos: IncidenciaPrlCae[] = [];
  for (const tipo of REQUISITOS_PRL_OBLIGATORIOS) {
    const aplicables = docs.filter(
      (d) =>
        d.tipo === tipo &&
        !d.rechazado &&
        (d.projectId === null || d.projectId === projectId),
    );
    const vigentes = aplicables.filter((d) =>
      vigenteEn(d.fechaEmision, d.fechaCaducidad, fecha),
    );
    const etiqueta = REQUISITO_PRL_TIPO_LABELS[tipo];
    if (vigentes.length === 0) {
      const caducado = aplicables.some(
        (d) => d.fechaCaducidad !== null && d.fechaCaducidad < fecha,
      );
      bloqueos.push(
        caducado
          ? {
              codigo: 'PRL_CADUCADO',
              mensaje: `${etiqueta}: caducado en la fecha ${fecha}`,
            }
          : {
              codigo: 'PRL_FALTANTE',
              mensaje: `${etiqueta}: no aportado o no vigente en la fecha ${fecha}`,
            },
      );
      continue;
    }
    // Basta con que uno no caduque pronto (el de mayor vigencia manda).
    const permanente = vigentes.some((d) => d.fechaCaducidad === null);
    if (!permanente) {
      const maxCad = vigentes
        .map((d) => d.fechaCaducidad as string)
        .reduce((a, b) => (a > b ? a : b));
      if (daysBetween(fecha, maxCad) <= diasAviso) {
        avisos.push({
          codigo: 'PRL_PROXIMO_VENCIMIENTO',
          mensaje: `${etiqueta}: caduca el ${maxCad}`,
        });
      }
    }
  }
  return clasificar(bloqueos, avisos);
}

export interface HabilitacionCaeEvaluable {
  estado: CaeHabilitacionEstado;
  fechaDesde: string;
  fechaHasta: string;
}

export interface DocumentoEmpresaEvaluable {
  docType: DocumentoPRLType;
  fechaEmision: string;
  fechaVencimiento: string;
  rechazado: boolean;
}

/**
 * Habilitación CAE de una subcontrata en una obra en `fecha`: la
 * habilitación debe existir, no estar suspendida y cubrir la fecha, y la
 * documentación de empresa obligatoria debe estar vigente en esa fecha.
 */
export function evaluarCaeSubcontrata(e: {
  habilitacion: HabilitacionCaeEvaluable | null;
  documentos: readonly DocumentoEmpresaEvaluable[];
  fecha: string;
  diasAviso?: number;
  /** Fase 27: documentos exigidos (por defecto, los de la Fase 20). */
  obligatorios?: readonly DocumentoPRLType[];
}): ResultadoControlPrlCae {
  const diasAviso = e.diasAviso ?? PRL_CAE_DIAS_AVISO;
  const bloqueos: IncidenciaPrlCae[] = [];
  const avisos: IncidenciaPrlCae[] = [];
  const h = e.habilitacion;
  if (!h) {
    bloqueos.push({
      codigo: 'CAE_SIN_HABILITACION',
      mensaje: 'La subcontrata no está habilitada (CAE) en esta obra',
    });
  } else if (h.estado === 'suspendida') {
    bloqueos.push({
      codigo: 'CAE_SUSPENDIDA',
      mensaje: 'La habilitación CAE de la subcontrata está suspendida',
    });
  } else if (!vigenteEn(h.fechaDesde, h.fechaHasta, e.fecha)) {
    bloqueos.push({
      codigo: 'CAE_HABILITACION_VENCIDA',
      mensaje: `La habilitación CAE (${h.fechaDesde} a ${h.fechaHasta}) no cubre la fecha ${e.fecha}`,
    });
  } else if (daysBetween(e.fecha, h.fechaHasta) <= diasAviso) {
    avisos.push({
      codigo: 'CAE_PROXIMO_VENCIMIENTO',
      mensaje: `La habilitación CAE vence el ${h.fechaHasta}`,
    });
  }
  for (const tipo of e.obligatorios ?? DOCUMENTOS_CAE_EMPRESA_OBLIGATORIOS) {
    const vigentes = e.documentos.filter(
      (d) =>
        d.docType === tipo &&
        !d.rechazado &&
        vigenteEn(d.fechaEmision, d.fechaVencimiento, e.fecha),
    );
    if (vigentes.length === 0) {
      bloqueos.push({
        codigo: 'CAE_DOCUMENTO_EMPRESA',
        mensaje: `Documento de empresa ${tipo} no aportado o no vigente en la fecha ${e.fecha}`,
      });
      continue;
    }
    const maxVto = vigentes
      .map((d) => d.fechaVencimiento)
      .reduce((a, b) => (a > b ? a : b));
    if (daysBetween(e.fecha, maxVto) <= diasAviso) {
      avisos.push({
        codigo: 'CAE_DOCUMENTO_PROXIMO_VENCIMIENTO',
        mensaje: `Documento de empresa ${tipo}: vence el ${maxVto}`,
      });
    }
  }
  return clasificar(bloqueos, avisos);
}

export interface AsignacionEvaluable {
  fechaDesde: string;
  fechaHasta: string | null;
  estado: AsignacionObraEstado;
}

/** ¿Hay una asignación del trabajador a la obra que cubra la fecha? */
export function asignacionCubreFecha(
  asignaciones: readonly AsignacionEvaluable[],
  fecha: string,
): boolean {
  return asignaciones.some(
    (a) =>
      a.fechaDesde <= fecha && (a.fechaHasta === null || a.fechaHasta >= fecha),
  );
}

/**
 * Control combinado de un trabajador en una obra y fecha: PRL propio y, si es
 * de subcontrata, CAE de su empresa. `cae` nulo en personal propio.
 */
export function combinarControlPrlCae(
  ...resultados: (ResultadoControlPrlCae | null)[]
): ResultadoControlPrlCae {
  const bloqueos: IncidenciaPrlCae[] = [];
  const avisos: IncidenciaPrlCae[] = [];
  for (const r of resultados) {
    if (!r) continue;
    bloqueos.push(...r.bloqueos);
    avisos.push(...r.avisos);
  }
  return clasificar(bloqueos, avisos);
}

/** Recuento por estado para el panel (sin mutar la entrada). */
export function resumenControlPrlCae(
  controles: readonly ResultadoControlPrlCae[],
): Record<EstadoControlPrlCae, number> {
  const r: Record<EstadoControlPrlCae, number> = {
    conforme: 0,
    con_avisos: 0,
    no_conforme: 0,
  };
  for (const c of controles) r[c.estado] += 1;
  return r;
}

/** Tipos de documento de empresa admitidos (reexport para la web). */
export const DOCUMENTOS_EMPRESA_TIPOS = DOCUMENTO_PRL_TYPES;
