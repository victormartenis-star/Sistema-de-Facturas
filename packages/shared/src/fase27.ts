import { z } from 'zod';
import { fromCents, mulDivRound, toCents } from './dinero';
import {
  DOCUMENTOS_CAE_EMPRESA_OBLIGATORIOS,
  PRL_CAE_DIAS_AVISO,
  centesimasAHoras,
  horasACentesimas,
  type IncidenciaPrlCae,
  type ResultadoControlPrlCae,
} from './laboral';
import type { DocumentoPRLType } from './proveedores';

/**
 * Fase 27 — Gestión laboral, PRL/CAE operativa en obra y control de
 * subcontratas (equivalente a SAP CATS + EHS Contractor Safety y Oracle Time
 * and Labor + Subcontractor Management).
 *
 * Reglas de negocio explícitas:
 *  1. Modo de control PRL/CAE configurable por empresa y por acción (imputar
 *     horas, aprobar partes, asignar personal, aprobar certificaciones de
 *     subcontrata): `obra` (hereda el interruptor `projects.control_prl_cae`
 *     de la Fase 20: bloquea si está activo y no hace nada si no), `aviso`
 *     (nunca bloquea, deja una alerta trazable) o `bloqueo` (bloquea siempre
 *     con RFC 7807 y deja la alerta del intento).
 *  2. Un parte de personal de un trabajador de subcontrata cuya empresa tiene
 *     contrato de subcontrata en la obra NO es coste de la obra: el coste
 *     llega por la certificación (y su factura). Se clasifica al aprobarlo
 *     (`imputacion_coste = certificacion_subcontrata`) y solo informa horas.
 *     Así el importe nunca se cuenta dos veces.
 *  3. Al aprobar una certificación de subcontrata, sus partes aprobados del
 *     período quedan vinculados a ella (trazabilidad de horas certificadas);
 *     al anularla se desvinculan. Vincular no cambia el coste de ningún
 *     período (ni abierto ni cerrado).
 *  4. Los repartos analíticos por horas solo pesan partes APROBADOS.
 *
 * Horas en centésimas y dinero en céntimos (`BigInt`); sin leer el reloj.
 */

const isoDate = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'Formato de fecha esperado: AAAA-MM-DD');

/* ────────────────────── catálogos ────────────────────── */

export const MODOS_CONTROL_PRL_CAE = ['obra', 'aviso', 'bloqueo'] as const;
export type ModoControlPrlCae = (typeof MODOS_CONTROL_PRL_CAE)[number];

export const MODO_CONTROL_PRL_CAE_LABELS: Record<ModoControlPrlCae, string> = {
  obra: 'Según la obra (bloquea si su control está activo)',
  aviso: 'Solo aviso trazable',
  bloqueo: 'Bloqueo en todas las obras',
};

/** Modo ya resuelto contra el interruptor de la obra. */
export type ModoEfectivoPrlCae = 'ninguno' | 'aviso' | 'bloqueo';

export const ACCIONES_CONTROL_PRL_CAE = [
  'parte_personal',
  'aprobacion_parte',
  'asignacion',
  'certificacion_subcontrata',
] as const;
export type AccionControlPrlCae = (typeof ACCIONES_CONTROL_PRL_CAE)[number];

export const ACCION_CONTROL_PRL_CAE_LABELS: Record<
  AccionControlPrlCae,
  string
> = {
  parte_personal: 'Imputación de horas',
  aprobacion_parte: 'Aprobación de parte',
  asignacion: 'Asignación a obra',
  certificacion_subcontrata: 'Certificación de subcontrata',
};

export const RESULTADOS_ALERTA_PRL_CAE = [
  'bloqueado',
  'permitido_con_aviso',
] as const;
export type ResultadoAlertaPrlCae = (typeof RESULTADOS_ALERTA_PRL_CAE)[number];

export const ESTADOS_ALERTA_PRL_CAE = ['abierta', 'revisada'] as const;
export type EstadoAlertaPrlCae = (typeof ESTADOS_ALERTA_PRL_CAE)[number];

export const IMPUTACIONES_COSTE_PARTE = [
  'obra',
  'certificacion_subcontrata',
] as const;
export type ImputacionCosteParte = (typeof IMPUTACIONES_COSTE_PARTE)[number];

/** Documentos de cotización (TC1/RLC y TC2/RNT) exigibles por configuración. */
export const DOCUMENTOS_CAE_COTIZACION: readonly DocumentoPRLType[] = [
  'tc1',
  'tc2',
];

/** Códigos RFC 7807 (`errorCode`) de la Fase 27. */
export const CODIGOS_ERROR_FASE27 = {
  CERT_NO_CONFORME: 'CERT_SUBCONTRATA_PRL_CAE_NO_CONFORME',
  ALERTA_REVISADA: 'PRL_CAE_ALERTA_YA_REVISADA',
  ALERTA_NO_ENCONTRADA: 'PRL_CAE_ALERTA_NO_ENCONTRADA',
  CONFIG_INVALIDA: 'PRL_CAE_CONFIG_INVALIDA',
} as const;

/* ────────────────────── configuración y decisión ────────────────────── */

export interface ConfiguracionPrlCae {
  modoPartes: ModoControlPrlCae;
  modoAsignaciones: ModoControlPrlCae;
  modoCertificaciones: ModoControlPrlCae;
  exigirTc: boolean;
  diasAviso: number;
}

/** Sin configuración guardada se reproduce exactamente la Fase 20. */
export const CONFIG_PRL_CAE_DEFECTO: Readonly<ConfiguracionPrlCae> = {
  modoPartes: 'obra',
  modoAsignaciones: 'obra',
  modoCertificaciones: 'obra',
  exigirTc: false,
  diasAviso: PRL_CAE_DIAS_AVISO,
};

/** Modo configurado de una acción. */
export function modoDeAccion(
  config: ConfiguracionPrlCae,
  accion: AccionControlPrlCae,
): ModoControlPrlCae {
  if (accion === 'asignacion') return config.modoAsignaciones;
  if (accion === 'certificacion_subcontrata') return config.modoCertificaciones;
  return config.modoPartes;
}

/** `obra` hereda el interruptor de la obra; `aviso`/`bloqueo` mandan siempre. */
export function resolverModoControl(
  modo: ModoControlPrlCae,
  controlObra: boolean,
): ModoEfectivoPrlCae {
  if (modo === 'obra') return controlObra ? 'bloqueo' : 'ninguno';
  return modo;
}

export interface DecisionControlPrlCae {
  permitido: boolean;
  /** Alerta a registrar (nula si no procede). */
  alerta: ResultadoAlertaPrlCae | null;
}

/**
 * Decide qué hacer con una evaluación PRL/CAE: solo `no_conforme` cuenta
 * (los avisos de próximo vencimiento nunca bloquean ni generan alerta).
 */
export function decidirControlPrlCae(
  modo: ModoEfectivoPrlCae,
  control: ResultadoControlPrlCae,
): DecisionControlPrlCae {
  if (modo === 'ninguno' || control.estado !== 'no_conforme') {
    return { permitido: true, alerta: null };
  }
  return modo === 'bloqueo'
    ? { permitido: false, alerta: 'bloqueado' }
    : { permitido: true, alerta: 'permitido_con_aviso' };
}

/** Documentación de empresa exigida para la CAE (TC1/TC2 solo si se configura). */
export function documentosCaeObligatorios(
  exigirTc: boolean,
): readonly DocumentoPRLType[] {
  return exigirTc
    ? [...DOCUMENTOS_CAE_EMPRESA_OBLIGATORIOS, ...DOCUMENTOS_CAE_COTIZACION]
    : DOCUMENTOS_CAE_EMPRESA_OBLIGATORIOS;
}

/**
 * Fechas en las que se controla una certificación: el final del período
 * ejecutado (la CAE debe cubrir la ejecución) y la fecha de certificación
 * (la documentación debe seguir vigente al certificar). Sin duplicados.
 */
export function fechasControlCertificacion(c: {
  fecha: string;
  periodoHasta: string;
}): string[] {
  return [...new Set([c.periodoHasta, c.fecha])].sort();
}

/* ────────────────────── imputación de partes ────────────────────── */

export interface ParteImputable {
  id: string;
  trabajadorId: string | null;
  trabajadorNombre?: string | null;
  trabajadorTipo: 'propio' | 'subcontratado' | null;
  proveedorId: string | null;
  phaseId: string | null;
  workDate: string;
  ordinaryHours: string | number;
  overtimeHours: string | number;
  totalCost: string | number;
  aprobado: boolean;
  imputacionCoste: ImputacionCosteParte;
  certSubcontrataId: string | null;
}

/**
 * Clasifica el coste de un parte al aprobarlo: trabajador de una subcontrata
 * con contrato de subcontrata vivo en la obra → lo cubre la certificación.
 */
export function clasificarImputacionParte(
  t: { tipo: 'propio' | 'subcontratado' | null; proveedorId: string | null },
  proveedoresConContrato: ReadonlySet<string>,
): ImputacionCosteParte {
  return t.tipo === 'subcontratado' &&
    t.proveedorId !== null &&
    proveedoresConContrato.has(t.proveedorId)
    ? 'certificacion_subcontrata'
    : 'obra';
}

/** Horas del parte en centésimas. */
export function centesimasParte(
  p: Pick<ParteImputable, 'ordinaryHours' | 'overtimeHours'>,
): bigint {
  return horasACentesimas(p.ordinaryHours) + horasACentesimas(p.overtimeHours);
}

export interface TotalesLaborales {
  partes: number;
  centesimas: bigint;
  centimos: bigint;
}

const vacio = (): TotalesLaborales => ({
  partes: 0,
  centesimas: 0n,
  centimos: 0n,
});

function sumar(t: TotalesLaborales, p: ParteImputable): TotalesLaborales {
  return {
    partes: t.partes + 1,
    centesimas: t.centesimas + centesimasParte(p),
    centimos: t.centimos + toCents(p.totalCost),
  };
}

export interface AgregadoImputacionLaboral {
  aprobado: TotalesLaborales;
  pendiente: TotalesLaborales;
  propio: { aprobado: TotalesLaborales; pendiente: TotalesLaborales };
  subcontrata: { aprobado: TotalesLaborales; pendiente: TotalesLaborales };
  /** Aprobado y de coste de obra: lo único que suma al coste real (AC). */
  costeImputableObra: bigint;
  /** Aprobado y cubierto por certificación: informativo, nunca se suma. */
  costeCubiertoCertificacion: bigint;
  porPartida: Map<string | null, { centesimas: bigint; centimos: bigint }>;
  porSubcontrata: Map<
    string,
    {
      aprobadas: bigint;
      pendientes: bigint;
      vinculadas: bigint;
      centimos: bigint;
    }
  >;
}

/**
 * Agrega partes separando aprobados/pendientes, propios/subcontrata, coste
 * imputable a la obra y coste cubierto por certificación. No muta la entrada.
 */
export function agregarImputacionLaboral(
  partes: readonly ParteImputable[],
): AgregadoImputacionLaboral {
  const r: AgregadoImputacionLaboral = {
    aprobado: vacio(),
    pendiente: vacio(),
    propio: { aprobado: vacio(), pendiente: vacio() },
    subcontrata: { aprobado: vacio(), pendiente: vacio() },
    costeImputableObra: 0n,
    costeCubiertoCertificacion: 0n,
    porPartida: new Map(),
    porSubcontrata: new Map(),
  };
  for (const p of partes) {
    const clave = p.aprobado ? 'aprobado' : 'pendiente';
    r[clave] = sumar(r[clave], p);
    const origen =
      p.trabajadorTipo === 'subcontratado' ? 'subcontrata' : 'propio';
    r[origen] = { ...r[origen], [clave]: sumar(r[origen][clave], p) };
    const h = centesimasParte(p);
    const c = toCents(p.totalCost);
    if (p.aprobado) {
      if (p.imputacionCoste === 'obra') {
        r.costeImputableObra += c;
        const prev = r.porPartida.get(p.phaseId) ?? {
          centesimas: 0n,
          centimos: 0n,
        };
        r.porPartida.set(p.phaseId, {
          centesimas: prev.centesimas + h,
          centimos: prev.centimos + c,
        });
      } else {
        r.costeCubiertoCertificacion += c;
      }
    }
    if (p.trabajadorTipo === 'subcontratado' && p.proveedorId) {
      const s = r.porSubcontrata.get(p.proveedorId) ?? {
        aprobadas: 0n,
        pendientes: 0n,
        vinculadas: 0n,
        centimos: 0n,
      };
      r.porSubcontrata.set(p.proveedorId, {
        aprobadas: s.aprobadas + (p.aprobado ? h : 0n),
        pendientes: s.pendientes + (p.aprobado ? 0n : h),
        vinculadas: s.vinculadas + (p.certSubcontrataId ? h : 0n),
        centimos: s.centimos + c,
      });
    }
  }
  return r;
}

/**
 * Partes que una certificación de subcontrata puede vincular: aprobados,
 * cubiertos por certificación, del personal de esa subcontrata, dentro del
 * período certificado y aún sin vincular (un parte nunca se certifica dos
 * veces).
 */
export function seleccionarPartesCertificables(
  partes: readonly ParteImputable[],
  c: { proveedorId: string; periodoDesde: string; periodoHasta: string },
): ParteImputable[] {
  return partes.filter(
    (p) =>
      p.aprobado &&
      p.imputacionCoste === 'certificacion_subcontrata' &&
      p.proveedorId === c.proveedorId &&
      p.certSubcontrataId === null &&
      p.workDate >= c.periodoDesde &&
      p.workDate <= c.periodoHasta,
  );
}

export interface ValidacionActividadCertificacion {
  /** Importe del período / horas aprobadas, en céntimos por hora (null sin horas). */
  precioHoraImplicitoCentimos: bigint | null;
  avisos: IncidenciaPrlCae[];
}

/**
 * Contraste de la certificación con la actividad laboral registrada (solo
 * avisos: la certificación mide producción, no horas).
 */
export function validarActividadCertificacion(e: {
  importePeriodoCentimos: bigint;
  centesimasAprobadas: bigint;
  costePartesCentimos: bigint;
  partesPendientes: number;
}): ValidacionActividadCertificacion {
  const avisos: IncidenciaPrlCae[] = [];
  if (e.importePeriodoCentimos > 0n && e.centesimasAprobadas === 0n) {
    avisos.push({
      codigo: 'CERT_SIN_ACTIVIDAD_LABORAL',
      mensaje:
        'Se certifica importe sin horas aprobadas del personal de la subcontrata en el período',
    });
  }
  if (e.partesPendientes > 0) {
    avisos.push({
      codigo: 'CERT_PARTES_PENDIENTES',
      mensaje: `Hay ${e.partesPendientes} parte(s) del período sin aprobar: no se vinculan a la certificación`,
    });
  }
  if (
    e.importePeriodoCentimos > 0n &&
    e.costePartesCentimos > e.importePeriodoCentimos
  ) {
    avisos.push({
      codigo: 'CERT_COSTE_PARTES_SUPERA_IMPORTE',
      mensaje: `El coste informativo de los partes (${fromCents(e.costePartesCentimos)} €) supera el importe certificado del período (${fromCents(e.importePeriodoCentimos)} €)`,
    });
  }
  return {
    precioHoraImplicitoCentimos:
      e.centesimasAprobadas > 0n
        ? mulDivRound(e.importePeriodoCentimos, 100n, e.centesimasAprobadas)
        : null,
    avisos,
  };
}

/* ────────────────────── esquemas de entrada ────────────────────── */

export const configPrlCaeUpdateSchema = z
  .object({
    modoPartes: z.enum(MODOS_CONTROL_PRL_CAE).optional(),
    modoAsignaciones: z.enum(MODOS_CONTROL_PRL_CAE).optional(),
    modoCertificaciones: z.enum(MODOS_CONTROL_PRL_CAE).optional(),
    exigirTc: z.boolean().optional(),
    diasAviso: z.number().int().min(0).max(365).optional(),
  })
  .refine((v) => Object.values(v).some((x) => x !== undefined), {
    message: 'Indica al menos un campo de configuración',
  });
export type ConfigPrlCaeUpdateInput = z.input<typeof configPrlCaeUpdateSchema>;

export const alertasPrlCaeQuerySchema = z.object({
  projectId: z.string().uuid().optional(),
  estado: z.enum(ESTADOS_ALERTA_PRL_CAE).optional(),
  accion: z.enum(ACCIONES_CONTROL_PRL_CAE).optional(),
  desde: isoDate.optional(),
  hasta: isoDate.optional(),
  limite: z.coerce.number().int().min(1).max(500).default(100),
});
export type AlertasPrlCaeQuery = z.input<typeof alertasPrlCaeQuerySchema>;

export const alertaPrlCaeRevisarSchema = z.object({
  nota: z.string().trim().min(1).max(1000),
});
export type AlertaPrlCaeRevisarInput = z.input<
  typeof alertaPrlCaeRevisarSchema
>;

export const imputacionLaboralQuerySchema = z
  .object({
    desde: isoDate.optional(),
    hasta: isoDate.optional(),
  })
  .refine((v) => !v.desde || !v.hasta || v.desde <= v.hasta, {
    message: 'El inicio no puede ser posterior al final',
    path: ['hasta'],
  });
export type ImputacionLaboralQuery = z.input<
  typeof imputacionLaboralQuerySchema
>;

/* ────────────────────── DTO ────────────────────── */

export interface ConfiguracionPrlCaeDto extends ConfiguracionPrlCae {
  /** 0 = valores por defecto (aún sin guardar). */
  version: number;
  updatedAt: string | null;
}

export interface AlertaPrlCaeDto {
  id: string;
  projectId: string;
  projectCodigo: string | null;
  accion: AccionControlPrlCae;
  entidadId: string | null;
  trabajadorId: string | null;
  trabajadorNombre: string | null;
  proveedorId: string | null;
  proveedorNombre: string | null;
  fecha: string;
  modo: 'aviso' | 'bloqueo';
  resultado: ResultadoAlertaPrlCae;
  estado: EstadoAlertaPrlCae;
  incidencias: IncidenciaPrlCae[];
  nota: string | null;
  createdAt: string;
  revisadaAt: string | null;
  version: number;
}

export interface TotalesLaboralesDto {
  partes: number;
  horas: number;
  coste: number;
}

export function totalesDto(t: TotalesLaborales): TotalesLaboralesDto {
  return {
    partes: t.partes,
    horas: centesimasAHoras(t.centesimas),
    coste: fromCents(t.centimos),
  };
}

export interface ImputacionLaboralObraDto {
  projectId: string;
  desde: string | null;
  hasta: string | null;
  aprobado: TotalesLaboralesDto;
  pendiente: TotalesLaboralesDto;
  propio: { aprobado: TotalesLaboralesDto; pendiente: TotalesLaboralesDto };
  subcontrata: {
    aprobado: TotalesLaboralesDto;
    pendiente: TotalesLaboralesDto;
  };
  costeImputableObra: number;
  costeCubiertoCertificacion: number;
  porPartida: {
    phaseId: string | null;
    phaseCode: string | null;
    horasAprobadas: number;
    costeImputable: number;
  }[];
  porSubcontrata: {
    proveedorId: string;
    proveedorNombre: string | null;
    horasAprobadas: number;
    horasPendientes: number;
    horasVinculadas: number;
    costeInformativo: number;
  }[];
}

export interface ActividadLaboralCertDto {
  certificacionId: string;
  contratoId: string;
  projectId: string;
  proveedorId: string;
  periodoDesde: string;
  periodoHasta: string;
  estadoCertificacion: string;
  importePeriodo: number;
  /** Vinculados (certificación aprobada) o candidatos (borrador). */
  partesVinculados: number;
  partesCandidatos: number;
  horasAprobadas: number;
  horasPendientes: number;
  partesPendientes: number;
  costeInformativo: number;
  precioHoraImplicito: number | null;
  trabajadores: {
    trabajadorId: string;
    nombre: string | null;
    horas: number;
  }[];
  modoControl: ModoEfectivoPrlCae;
  control: ResultadoControlPrlCae;
  avisos: IncidenciaPrlCae[];
}
