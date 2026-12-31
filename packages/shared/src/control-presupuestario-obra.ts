/**
 * Opción 2 · Tramo 2 — Control presupuestario por obra, desviaciones y
 * alertas de umbral. Reglas puras y deterministas en céntimos `BigInt`:
 *
 *  vigente       = original (presupuesto activo) + modificaciones aprobadas
 *  comprometido  = Σ pedidos abiertos (pedido − facturado − periodificado
 *                  de ese pedido, sin bajar de 0) + subcontratas pendientes
 *  total         = comprometido + coste real + periodificado del mes
 *  disponible    = vigente − total
 *  desviación    = total − vigente (positiva = sobrecoste), en céntimos y
 *                  en puntos básicos del vigente (half-up simétrico)
 *  consumo (pb)  = total / vigente; nivel por umbrales aviso / crítico.
 *
 * Restar lo periodificado del pedido evita contar dos veces un albarán
 * recibido sin factura (ya está en «periodificado»).
 */
import { z } from 'zod';
import { mulDivRound } from './dinero';
import type { Transiciones } from './maquina-estados';

/* ─────────────────────────── constantes ─────────────────────────── */

export const ESTADOS_MODIFICACION_PRESUPUESTO = [
  'borrador',
  'aprobada',
  'rechazada',
  'anulada',
] as const;
export type EstadoModificacionPresupuesto =
  (typeof ESTADOS_MODIFICACION_PRESUPUESTO)[number];
/** Modificación presupuestaria: solo se decide en borrador; el resto es terminal. */
export const MODIFICACION_PRESUPUESTO_TRANSITIONS: Transiciones<EstadoModificacionPresupuesto> =
  {
    borrador: ['aprobada', 'rechazada', 'anulada'],
    aprobada: [],
    rechazada: [],
    anulada: [],
  };

export const NIVELES_CONTROL_OBRA = [
  'sin_presupuesto',
  'ok',
  'aviso',
  'critico',
] as const;
export type NivelControlObra = (typeof NIVELES_CONTROL_OBRA)[number];

export const ESTADOS_ALERTA_DESVIACION = [
  'abierta',
  'reconocida',
  'resuelta',
] as const;
export type EstadoAlertaDesviacion = (typeof ESTADOS_ALERTA_DESVIACION)[number];
/**
 * Alerta de desviación: se reconoce si está abierta; una foto la resuelve
 * (vuelve bajo el aviso) o la reabre al escalar a crítico (ver `transicionAlerta`).
 */
export const ALERTA_DESVIACION_TRANSITIONS: Transiciones<EstadoAlertaDesviacion> =
  {
    abierta: ['reconocida', 'resuelta'],
    reconocida: ['abierta', 'resuelta'],
    resuelta: [],
  };

/** Sin fila de umbrales: aviso al 90 % y crítico al 100 % del vigente. */
export const UMBRALES_OBRA_POR_DEFECTO = {
  avisoBps: 9_000,
  criticoBps: 10_000,
} as const;

export const CODIGOS_ERROR_CONTROL_OBRA = [
  'BUDGET_MOD_NOT_FOUND',
  'BUDGET_MOD_NOT_DRAFT',
  'BUDGET_MOD_NEGATIVE',
  'BUDGET_MOD_NO_BUDGET',
  'BUDGET_ALERT_NOT_FOUND',
  'BUDGET_ALERT_NOT_OPEN',
  'BUDGET_SNAPSHOT_EXISTS',
  'BUDGET_PERIOD_INVALID',
  'SOD_CONFLICT',
] as const;
export type CodigoErrorControlObra =
  (typeof CODIGOS_ERROR_CONTROL_OBRA)[number];

/** Códigos que la API traduce a 409 (el resto 403, 404 o 422). */
export const CODIGOS_CONFLICTO_CONTROL_OBRA: readonly CodigoErrorControlObra[] =
  ['BUDGET_MOD_NOT_DRAFT', 'BUDGET_ALERT_NOT_OPEN', 'BUDGET_SNAPSHOT_EXISTS'];

export class ErrorControlObra extends Error {
  constructor(
    readonly code: CodigoErrorControlObra,
    message: string,
    readonly detalle?: Record<string, unknown>,
  ) {
    super(message);
    this.name = 'ErrorControlObra';
  }
}

/* ───────────────────────────── cálculo ───────────────────────────── */

export interface CompromisoPedido {
  pedidoId: string;
  importe: bigint;
  /** Facturado contra el pedido (albaranes facturados y líneas directas). */
  ejecutado: bigint;
}

export interface EntradaControlObra {
  original: bigint;
  modificaciones: bigint;
  pedidos: readonly CompromisoPedido[];
  subcontratas: readonly { importe: bigint; ejecutado: bigint }[];
  costeReal: bigint;
  /** Líneas de la periodificación aprobada del mes (con su pedido, si lo hay). */
  periodificado: readonly { pedidoId: string | null; importe: bigint }[];
  certificado: bigint;
  facturado: bigint;
  umbrales: { avisoBps: number; criticoBps: number };
}

export interface ResultadoControlObra {
  original: bigint;
  modificaciones: bigint;
  vigente: bigint;
  comprometido: bigint;
  costeReal: bigint;
  periodificado: bigint;
  total: bigint;
  disponible: bigint;
  desviacion: bigint;
  desviacionBps: bigint | null;
  consumoBps: bigint | null;
  certificado: bigint;
  facturado: bigint;
  nivel: NivelControlObra;
  umbrales: { avisoBps: number; criticoBps: number };
}

const noNegativo = (x: bigint) => (x > 0n ? x : 0n);

export function calcularControlObra(
  e: EntradaControlObra,
): ResultadoControlObra {
  const periodificadoPorPedido = new Map<string, bigint>();
  let periodificado = 0n;
  for (const l of e.periodificado) {
    periodificado += l.importe;
    if (l.pedidoId)
      periodificadoPorPedido.set(
        l.pedidoId,
        (periodificadoPorPedido.get(l.pedidoId) ?? 0n) + l.importe,
      );
  }
  let comprometido = 0n;
  for (const p of e.pedidos)
    comprometido += noNegativo(
      p.importe - p.ejecutado - (periodificadoPorPedido.get(p.pedidoId) ?? 0n),
    );
  for (const s of e.subcontratas)
    comprometido += noNegativo(s.importe - s.ejecutado);
  const vigente = e.original + e.modificaciones;
  const total = comprometido + e.costeReal + periodificado;
  const desviacion = total - vigente;
  const conBase = vigente > 0n;
  const consumoBps = conBase ? mulDivRound(total, 10_000n, vigente) : null;
  return {
    original: e.original,
    modificaciones: e.modificaciones,
    vigente,
    comprometido,
    costeReal: e.costeReal,
    periodificado,
    total,
    disponible: vigente - total,
    desviacion,
    desviacionBps: conBase ? mulDivRound(desviacion, 10_000n, vigente) : null,
    consumoBps,
    certificado: e.certificado,
    facturado: e.facturado,
    nivel: nivelConsumo(consumoBps, e.umbrales),
    umbrales: e.umbrales,
  };
}

export function nivelConsumo(
  consumoBps: bigint | null,
  u: { avisoBps: number; criticoBps: number },
): NivelControlObra {
  if (consumoBps === null) return 'sin_presupuesto';
  if (consumoBps >= BigInt(u.criticoBps)) return 'critico';
  if (consumoBps >= BigInt(u.avisoBps)) return 'aviso';
  return 'ok';
}

/* ──────────────────────── vigente por capítulo ──────────────────────── */

export interface CapituloVigente {
  capitulo: string;
  original: bigint;
  modificaciones: bigint;
  vigente: bigint;
}

const porTexto = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

export function vigentePorCapitulo(
  original: ReadonlyMap<string, bigint>,
  modificaciones: ReadonlyMap<string, bigint>,
): CapituloVigente[] {
  const capitulos = new Set([...original.keys(), ...modificaciones.keys()]);
  return [...capitulos].sort(porTexto).map((capitulo) => {
    const o = original.get(capitulo) ?? 0n;
    const m = modificaciones.get(capitulo) ?? 0n;
    return { capitulo, original: o, modificaciones: m, vigente: o + m };
  });
}

/* ───────────────────── modificaciones presupuestarias ───────────────────── */

export interface LineaModificacion {
  capitulo: string;
  importe: bigint;
}

/**
 * Valida una modificación contra el vigente por capítulo: ningún capítulo
 * puede quedar negativo. Devuelve el delta total con signo.
 */
export function aplicarModificacion(
  capitulos: readonly CapituloVigente[],
  lineas: readonly LineaModificacion[],
): { total: bigint; capitulos: CapituloVigente[] } {
  const vig = new Map(capitulos.map((c) => [c.capitulo, { ...c }]));
  let total = 0n;
  for (const l of lineas) {
    total += l.importe;
    const c = vig.get(l.capitulo) ?? {
      capitulo: l.capitulo,
      original: 0n,
      modificaciones: 0n,
      vigente: 0n,
    };
    c.modificaciones += l.importe;
    c.vigente += l.importe;
    vig.set(l.capitulo, c);
  }
  const negativo = [...vig.values()].find((c) => c.vigente < 0n);
  if (negativo)
    throw new ErrorControlObra(
      'BUDGET_MOD_NEGATIVE',
      `El capítulo ${negativo.capitulo} quedaría con presupuesto vigente negativo`,
      {
        capitulo: negativo.capitulo,
        vigenteCentimos: negativo.vigente.toString(),
      },
    );
  return {
    total,
    capitulos: [...vig.values()].sort((a, b) =>
      porTexto(a.capitulo, b.capitulo),
    ),
  };
}

export function validarDecisionModificacion(p: {
  estado: EstadoModificacionPresupuesto;
  preparadaPor: string;
  usuario: string;
  accion: 'aprobar' | 'rechazar' | 'anular';
}): void {
  if (p.estado !== 'borrador')
    throw new ErrorControlObra(
      'BUDGET_MOD_NOT_DRAFT',
      'Solo se decide una modificación en borrador',
    );
  if (p.accion !== 'anular' && p.preparadaPor === p.usuario)
    throw new ErrorControlObra(
      'SOD_CONFLICT',
      'Quien prepara la modificación presupuestaria no puede aprobarla ni rechazarla',
    );
}

/* ─────────────────────────── alertas ─────────────────────────── */

export type TransicionAlerta =
  | { accion: 'ninguna' }
  | { accion: 'abrir'; nivel: 'aviso' | 'critico' }
  | { accion: 'escalar'; nivel: 'critico' }
  | { accion: 'actualizar' }
  | { accion: 'resolver' };

/**
 * Ciclo de la alerta viva de una obra tras una foto: se abre al cruzar un
 * umbral, escala de aviso a crítico (y vuelve a «abierta»), se actualiza si
 * sigue fuera y se resuelve cuando el consumo vuelve bajo el aviso.
 */
export function transicionAlerta(
  viva: { nivel: 'aviso' | 'critico' } | null,
  nivel: NivelControlObra,
): TransicionAlerta {
  const fuera = nivel === 'aviso' || nivel === 'critico';
  if (!viva) return fuera ? { accion: 'abrir', nivel } : { accion: 'ninguna' };
  if (!fuera) return { accion: 'resolver' };
  if (viva.nivel === 'aviso' && nivel === 'critico')
    return { accion: 'escalar', nivel: 'critico' };
  return { accion: 'actualizar' };
}

export function umbralDeNivel(
  nivel: 'aviso' | 'critico',
  u: { avisoBps: number; criticoBps: number },
): number {
  return nivel === 'critico' ? u.criticoBps : u.avisoBps;
}

/* ─────────────────────────── contratos ─────────────────────────── */

const centimos = z.string().regex(/^(0|[1-9]\d*)$/);
const centimosConSigno = z.string().regex(/^(0|-?[1-9]\d*)$/);
const centimosDistintoDeCero = z
  .string()
  .regex(/^-?[1-9]\d*$/, 'Importe en céntimos distinto de cero')
  .refine((v) => v.replace('-', '').length <= 15, 'Importe fuera de rango');
const instante = z.string().datetime({ offset: true });
const bps = z.number().int().min(1).max(100_000);

export const umbralesObraSchema = z
  .object({ avisoBps: bps, criticoBps: bps })
  .refine((u) => u.avisoBps < u.criticoBps, {
    path: ['criticoBps'],
    message: 'El umbral crítico debe ser mayor que el de aviso',
  });
export type UmbralesObraInput = z.infer<typeof umbralesObraSchema>;

export const lineaModificacionSchema = z.object({
  capitulo: z.string().trim().min(1).max(20),
  descripcion: z.string().trim().max(240).nullish(),
  importeCentimos: centimosDistintoDeCero,
});

export const modificacionPresupuestoCreateSchema = z.object({
  motivo: z.string().trim().min(5).max(500),
  lineas: z.array(lineaModificacionSchema).min(1).max(200),
});
export type ModificacionPresupuestoCreateInput = z.infer<
  typeof modificacionPresupuestoCreateSchema
>;

export const decisionModificacionSchema = z.object({
  motivo: z.string().trim().min(5).max(500).optional(),
});
export const rechazoModificacionSchema = z.object({
  motivo: z.string().trim().min(5).max(500),
});
export type DecisionModificacionInput = z.infer<
  typeof decisionModificacionSchema
>;
export type RechazoModificacionInput = z.infer<
  typeof rechazoModificacionSchema
>;

export const evaluarControlObraSchema = z.object({
  ejercicio: z.number().int().min(2000).max(2100),
  mes: z.number().int().min(1).max(12),
});
export type EvaluarControlObraInput = z.infer<typeof evaluarControlObraSchema>;

export const consultaControlObraSchema = z
  .object({
    ejercicio: z.coerce.number().int().min(2000).max(2100).optional(),
    mes: z.coerce.number().int().min(1).max(12).optional(),
  })
  .refine((q) => (q.ejercicio === undefined) === (q.mes === undefined), {
    message: 'Indica ejercicio y mes juntos',
  });
export type ConsultaControlObraInput = z.infer<
  typeof consultaControlObraSchema
>;

export const reconocerAlertaSchema = z.object({
  nota: z.string().trim().min(5).max(500),
});
export type ReconocerAlertaInput = z.infer<typeof reconocerAlertaSchema>;

const umbralesDto = z.object({ avisoBps: bps, criticoBps: bps });

export const umbralesObraDtoSchema = umbralesDto.extend({
  projectId: z.string().uuid(),
  /** 0: sin fila propia (se aplican los umbrales por defecto). */
  version: z.number().int().min(0),
  porDefecto: z.boolean(),
});
export type UmbralesObraDto = z.infer<typeof umbralesObraDtoSchema>;

export const capituloVigenteDtoSchema = z.object({
  capitulo: z.string(),
  originalCentimos: centimosConSigno,
  modificacionesCentimos: centimosConSigno,
  vigenteCentimos: centimosConSigno,
});

export const modificacionPresupuestoDtoSchema = z.object({
  id: z.string().uuid(),
  projectId: z.string().uuid(),
  budgetId: z.string().uuid(),
  motivo: z.string(),
  estado: z.enum(ESTADOS_MODIFICACION_PRESUPUESTO),
  totalCentimos: centimosConSigno,
  lineas: z.array(
    z.object({
      posicion: z.number().int().positive(),
      capitulo: z.string(),
      descripcion: z.string().nullable(),
      importeCentimos: centimosConSigno,
    }),
  ),
  preparadaPor: z.string().uuid(),
  decididaPor: z.string().uuid().nullable(),
  decididaEn: instante.nullable(),
  motivoDecision: z.string().nullable(),
  creadaEn: instante,
  version: z.number().int().positive(),
});
export type ModificacionPresupuestoDto = z.infer<
  typeof modificacionPresupuestoDtoSchema
>;

export const alertaDesviacionDtoSchema = z.object({
  id: z.string().uuid(),
  projectId: z.string().uuid(),
  snapshotId: z.string().uuid(),
  nivel: z.enum(['aviso', 'critico']),
  estado: z.enum(ESTADOS_ALERTA_DESVIACION),
  observadoBps: centimosConSigno,
  umbralBps: z.number().int(),
  desviacionCentimos: centimosConSigno,
  abiertaEn: instante,
  reconocidaPor: z.string().uuid().nullable(),
  reconocidaEn: instante.nullable(),
  nota: z.string().nullable(),
  resueltaEn: instante.nullable(),
  version: z.number().int().positive(),
});
export type AlertaDesviacionDto = z.infer<typeof alertaDesviacionDtoSchema>;

const cifras = {
  originalCentimos: centimosConSigno,
  modificacionesCentimos: centimosConSigno,
  vigenteCentimos: centimosConSigno,
  comprometidoCentimos: centimos,
  costeRealCentimos: centimosConSigno,
  periodificadoCentimos: centimos,
  totalCentimos: centimosConSigno,
  disponibleCentimos: centimosConSigno,
  desviacionCentimos: centimosConSigno,
  desviacionBps: centimosConSigno.nullable(),
  consumoBps: centimosConSigno.nullable(),
  certificadoCentimos: centimosConSigno,
  facturadoCentimos: centimosConSigno,
  nivel: z.enum(NIVELES_CONTROL_OBRA),
};

export const fotoControlObraDtoSchema = z.object({
  id: z.string().uuid(),
  projectId: z.string().uuid(),
  ejercicio: z.number().int(),
  mes: z.number().int().min(1).max(12),
  fechaCorte: z.string().date(),
  ...cifras,
  umbrales: umbralesDto,
  creadaPor: z.string().uuid(),
  creadaEn: instante,
});
export type FotoControlObraDto = z.infer<typeof fotoControlObraDtoSchema>;

export const evaluacionControlObraDtoSchema = z.object({
  foto: fotoControlObraDtoSchema,
  alerta: alertaDesviacionDtoSchema.nullable(),
  transicion: z.enum(['ninguna', 'abrir', 'escalar', 'actualizar', 'resolver']),
});
export type EvaluacionControlObraDto = z.infer<
  typeof evaluacionControlObraDtoSchema
>;

export const controlObraDtoSchema = z.object({
  projectId: z.string().uuid(),
  fechaCorte: z.string().date(),
  /** Mes cuya periodificación aprobada se suma (null: consulta en vivo). */
  periodo: z
    .object({ ejercicio: z.number().int(), mes: z.number().int() })
    .nullable(),
  ...cifras,
  umbrales: umbralesObraDtoSchema,
  capitulos: z.array(capituloVigenteDtoSchema),
  modificacionesPendientes: z.number().int().min(0),
  alerta: alertaDesviacionDtoSchema.nullable(),
});
export type ControlObraDto = z.infer<typeof controlObraDtoSchema>;

/** `ResultadoControlObra` → cifras del contrato (céntimos en texto). */
export function cifrasControlObra(r: ResultadoControlObra) {
  return {
    originalCentimos: r.original.toString(),
    modificacionesCentimos: r.modificaciones.toString(),
    vigenteCentimos: r.vigente.toString(),
    comprometidoCentimos: r.comprometido.toString(),
    costeRealCentimos: r.costeReal.toString(),
    periodificadoCentimos: r.periodificado.toString(),
    totalCentimos: r.total.toString(),
    disponibleCentimos: r.disponible.toString(),
    desviacionCentimos: r.desviacion.toString(),
    desviacionBps: r.desviacionBps?.toString() ?? null,
    consumoBps: r.consumoBps?.toString() ?? null,
    certificadoCentimos: r.certificado.toString(),
    facturadoCentimos: r.facturado.toString(),
    nivel: r.nivel,
  };
}
