/**
 * Opción 3 · Tramo 1 (Fase 38) — Revaloración contabilizada de los saldos
 * bancarios en divisa al cierre de mes. Reglas puras y deterministas en
 * céntimos `BigInt` y tipos de cambio en escala 6 (sin coma flotante).
 *
 *  - Tipo de cierre: unidades de divisa por 1 EUR (convención BCE), > 0, hasta
 *    7 enteros y 6 decimales; uno por empresa, mes y moneda (≠ EUR).
 *  - Por cuenta en divisa: saldo en divisa al corte (Σ importes originales) y
 *    contravalor histórico (Σ contravalores al importar). Contravalor de cierre
 *    = saldo ÷ tipo, half-up simétrico. Diferencia = cierre − histórico.
 *  - Asiento a fin de mes por cuenta: + 5720 a 7680; − 6680 a 5720. Se
 *    revierte el día 1 del mes siguiente, de modo que cada cierre se valora
 *    siempre frente al histórico (sin acumular revaloraciones).
 */
import { z } from 'zod';
import type { ControlPrevio } from './cierre-mensual';
import type { LineaPropuesta } from './contabilidad';
import { centsToNumeric, mulDivRound } from './dinero';

/* ─────────────────────────── constantes ─────────────────────────── */

export const MONEDA_FUNCIONAL_REVALORACION = 'EUR';
export const ESCALA_TIPO_CIERRE = 1_000_000n;

export const CUENTAS_REVALORACION = {
  /** Bancos e instituciones de crédito c/c vista (moneda extranjera). */
  banco: '5720',
  /** Diferencias positivas de cambio. */
  positivas: '7680',
  /** Diferencias negativas de cambio. */
  negativas: '6680',
} as const;

export const ESTADOS_REVALORACION = [
  'borrador',
  'aprobada',
  'anulada',
] as const;
export type EstadoRevaloracion = (typeof ESTADOS_REVALORACION)[number];

export const CODIGOS_ERROR_REVALORACION = [
  'FX_REVALUATION_NOT_FOUND',
  'FX_REVALUATION_EXISTS',
  'FX_REVALUATION_NOT_DRAFT',
  'FX_REVALUATION_EMPTY',
  'FX_REVALUATION_STALE',
  'FX_REVALUATION_UNBALANCED',
  'FX_RATE_MISSING',
  'FX_RATE_INVALID',
  'FX_RATE_LOCKED',
  'SOD_CONFLICT',
] as const;
export type CodigoErrorRevaloracion =
  (typeof CODIGOS_ERROR_REVALORACION)[number];

/** Códigos que la API traduce a 409 (el resto 403, 404 o 422). */
export const CODIGOS_CONFLICTO_REVALORACION: readonly CodigoErrorRevaloracion[] =
  [
    'FX_REVALUATION_EXISTS',
    'FX_REVALUATION_NOT_DRAFT',
    'FX_REVALUATION_STALE',
    'FX_RATE_LOCKED',
  ];

export class ErrorRevaloracion extends Error {
  constructor(
    readonly code: CodigoErrorRevaloracion,
    message: string,
    readonly detalle?: Record<string, unknown>,
  ) {
    super(message);
    this.name = 'ErrorRevaloracion';
  }
}

/* ─────────────────────────── tipo de cambio ─────────────────────────── */

const TIPO_RE = /^(\d{1,7})(?:\.(\d{1,6}))?$/;

/** «1.0845» → 1084500n (escala 6). Rechaza ≤ 0, signos, exponentes y > 6 decimales. */
export function tipoCierreEscalado(texto: string): bigint {
  const m = TIPO_RE.exec(texto.trim());
  if (!m)
    throw new ErrorRevaloracion(
      'FX_RATE_INVALID',
      `Tipo de cambio no válido: «${texto}» (divisa por 1 EUR, hasta 6 decimales)`,
    );
  const t = BigInt(m[1] + (m[2] ?? '').padEnd(6, '0'));
  if (t <= 0n)
    throw new ErrorRevaloracion(
      'FX_RATE_INVALID',
      'El tipo de cambio debe ser positivo',
    );
  return t;
}

/** Escala 6 → texto canónico con 6 decimales («1.084500»). */
export function tipoCierreTexto(escalado: bigint): string {
  const s = escalado.toString().padStart(7, '0');
  return `${s.slice(0, -6)}.${s.slice(-6)}`;
}

/** Contravalor en céntimos de euro: divisa ÷ tipo, half-up simétrico. */
export function contravalorCierre(
  saldoDivisaCentimos: bigint,
  tipoEscalado: bigint,
): bigint {
  if (tipoEscalado <= 0n)
    throw new ErrorRevaloracion(
      'FX_RATE_INVALID',
      'El tipo de cambio debe ser positivo',
    );
  return mulDivRound(saldoDivisaCentimos, ESCALA_TIPO_CIERRE, tipoEscalado);
}

/* ─────────────────────────── cálculo ─────────────────────────── */

export interface CuentaDivisaAlCorte {
  bankAccountId: string;
  nombre: string;
  moneda: string;
  /** Σ importes originales en divisa hasta el corte (céntimos de divisa). */
  saldoDivisa: bigint;
  /** Σ contravalores en euros al importar hasta el corte (céntimos). */
  contravalorHistorico: bigint;
}

export interface LineaRevaloracion {
  posicion: number;
  bankAccountId: string;
  nombre: string;
  moneda: string;
  saldoDivisa: bigint;
  contravalorHistorico: bigint;
  /** Tipo de cierre canónico (6 decimales). */
  tipo: string;
  contravalorCierre: bigint;
  /** Cierre − histórico: + beneficio (7680), − pérdida (6680). */
  diferencia: bigint;
  cuenta: '7680' | '6680';
}

export interface CalculoRevaloracion {
  lineas: LineaRevaloracion[];
  ganancias: bigint;
  perdidas: bigint;
  neto: bigint;
  /** Cuentas valoradas sin diferencia (no generan línea). */
  cuentasSinDiferencia: number;
  /** Monedas con saldo o contravalor y sin tipo de cierre. */
  monedasSinTipo: string[];
}

const porTexto = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

/**
 * Valora cada cuenta en divisa al tipo de cierre de su moneda. Las cuentas en
 * euros se ignoran; las que no tienen movimientos (saldo y contravalor 0) no
 * exigen tipo. Orden estable: moneda, nombre e id.
 */
export function calcularRevaloracion(p: {
  cuentas: readonly CuentaDivisaAlCorte[];
  tipos: ReadonlyMap<string, string>;
}): CalculoRevaloracion {
  const escalados = new Map<string, bigint>();
  for (const [moneda, tipo] of p.tipos) {
    escalados.set(moneda, tipoCierreEscalado(tipo));
  }
  const sinTipo = new Set<string>();
  const lineas: LineaRevaloracion[] = [];
  let ganancias = 0n;
  let perdidas = 0n;
  let sinDiferencia = 0;
  const cuentas = [...p.cuentas]
    .filter((c) => c.moneda !== MONEDA_FUNCIONAL_REVALORACION)
    .filter((c) => c.saldoDivisa !== 0n || c.contravalorHistorico !== 0n)
    .sort(
      (a, b) =>
        porTexto(a.moneda, b.moneda) ||
        porTexto(a.nombre, b.nombre) ||
        porTexto(a.bankAccountId, b.bankAccountId),
    );
  for (const c of cuentas) {
    const tipo = escalados.get(c.moneda);
    if (tipo === undefined) {
      sinTipo.add(c.moneda);
      continue;
    }
    const cierre = contravalorCierre(c.saldoDivisa, tipo);
    const diferencia = cierre - c.contravalorHistorico;
    if (diferencia === 0n) {
      sinDiferencia += 1;
      continue;
    }
    if (diferencia > 0n) ganancias += diferencia;
    else perdidas -= diferencia;
    lineas.push({
      posicion: lineas.length + 1,
      bankAccountId: c.bankAccountId,
      nombre: c.nombre,
      moneda: c.moneda,
      saldoDivisa: c.saldoDivisa,
      contravalorHistorico: c.contravalorHistorico,
      tipo: tipoCierreTexto(tipo),
      contravalorCierre: cierre,
      diferencia,
      cuenta:
        diferencia > 0n
          ? CUENTAS_REVALORACION.positivas
          : CUENTAS_REVALORACION.negativas,
    });
  }
  return {
    lineas,
    ganancias,
    perdidas,
    neto: ganancias - perdidas,
    cuentasSinDiferencia: sinDiferencia,
    monedasSinTipo: [...sinTipo].sort(),
  };
}

/** Exige tipos para todas las monedas y al menos una diferencia. */
export function exigirRevaloracionContabilizable(c: CalculoRevaloracion): void {
  if (c.monedasSinTipo.length > 0)
    throw new ErrorRevaloracion(
      'FX_RATE_MISSING',
      `Falta el tipo de cierre de: ${c.monedasSinTipo.join(', ')}`,
      { monedas: c.monedasSinTipo },
    );
  if (c.lineas.length === 0)
    throw new ErrorRevaloracion(
      'FX_REVALUATION_EMPTY',
      'Ninguna cuenta en divisa tiene diferencia de cambio al cierre',
    );
}

/** Huella estable de las líneas para detectar cambios entre borrador y aprobación. */
export function firmaRevaloracion(
  lineas: readonly Pick<
    LineaRevaloracion,
    | 'bankAccountId'
    | 'saldoDivisa'
    | 'contravalorHistorico'
    | 'tipo'
    | 'diferencia'
  >[],
): string {
  return lineas
    .map(
      (l) =>
        `${l.bankAccountId}:${l.saldoDivisa}:${l.contravalorHistorico}:${tipoCierreTexto(tipoCierreEscalado(l.tipo))}:${l.diferencia}`,
    )
    .sort()
    .join('|');
}

/** Asiento por cuenta: + 5720 a 7680; − 6680 a 5720 (sin dimensión de obra). */
export function asientoRevaloracion(
  lineas: readonly Pick<
    LineaRevaloracion,
    'nombre' | 'moneda' | 'diferencia'
  >[],
  concepto: string,
): LineaPropuesta[] {
  const salida: LineaPropuesta[] = [];
  for (const l of lineas) {
    if (l.diferencia === 0n) continue;
    const importe = centsToNumeric(
      l.diferencia < 0n ? -l.diferencia : l.diferencia,
    );
    const texto = `${concepto} · ${l.nombre} (${l.moneda})`.slice(0, 240);
    const [debe, haber] =
      l.diferencia > 0n
        ? [CUENTAS_REVALORACION.banco, CUENTAS_REVALORACION.positivas]
        : [CUENTAS_REVALORACION.negativas, CUENTAS_REVALORACION.banco];
    salida.push(
      {
        cuenta: debe,
        debe: importe,
        haber: '0.00',
        projectId: null,
        concepto: texto,
      },
      {
        cuenta: haber,
        debe: '0.00',
        haber: importe,
        projectId: null,
        concepto: texto,
      },
    );
  }
  return salida;
}

export function validarAprobacionRevaloracion(p: {
  estado: EstadoRevaloracion;
  preparadaPor: string;
  usuario: string;
  cuadra: boolean;
}): void {
  if (p.estado !== 'borrador')
    throw new ErrorRevaloracion(
      'FX_REVALUATION_NOT_DRAFT',
      'Solo se aprueba una revaloración en borrador',
    );
  if (p.preparadaPor === p.usuario)
    throw new ErrorRevaloracion(
      'SOD_CONFLICT',
      'Quien prepara la revaloración de divisas no puede aprobarla',
    );
  if (!p.cuadra)
    throw new ErrorRevaloracion(
      'FX_REVALUATION_UNBALANCED',
      'El asiento de la revaloración no cuadra',
    );
}

/* ─────────────────────────── contratos ─────────────────────────── */

const centimos = z.string().regex(/^(0|[1-9]\d*)$/);
const centimosConSigno = z.string().regex(/^(0|-?[1-9]\d*)$/);
const fecha = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const instante = z.string().datetime({ offset: true });
const ejercicio = z.coerce.number().int().min(2000).max(2100);
const mes = z.coerce.number().int().min(1).max(12);
const moneda = z
  .string()
  .regex(/^[A-Z]{3}$/, 'Moneda ISO 4217 en mayúsculas')
  .refine((m) => m !== MONEDA_FUNCIONAL_REVALORACION, 'El euro no se revalora');
const tipoTexto = z
  .string()
  .trim()
  .regex(TIPO_RE, 'Divisa por 1 EUR con hasta 6 decimales')
  .refine((t) => /[1-9]/.test(t), 'El tipo de cambio debe ser positivo');

export const periodoRevaloracionSchema = z.object({ ejercicio, mes });
export type PeriodoRevaloracionInput = z.infer<
  typeof periodoRevaloracionSchema
>;

export const monedaRevaloracionSchema = z.object({ moneda });

export const tipoCierreUpsertSchema = z
  .object({
    tipo: tipoTexto,
    fuente: z.string().trim().min(1).max(120).optional(),
  })
  .strict();
export type TipoCierreUpsertInput = z.infer<typeof tipoCierreUpsertSchema>;

export const revaloracionCreateSchema = z.object({}).strict();
export type RevaloracionCreateInput = z.infer<typeof revaloracionCreateSchema>;

export const revaloracionAnularSchema = z
  .object({ motivo: z.string().trim().min(5).max(500) })
  .strict();
export type RevaloracionAnularInput = z.infer<typeof revaloracionAnularSchema>;

export const tipoCierreDtoSchema = z.object({
  id: z.string().uuid(),
  ejercicio: z.number().int(),
  mes: z.number().int(),
  moneda: z.string(),
  tipo: z.string(),
  fuente: z.string().nullable(),
  fijadoPor: z.string().uuid(),
  actualizadoEn: instante,
  version: z.number().int().positive(),
});
export type TipoCierreDto = z.infer<typeof tipoCierreDtoSchema>;

export const lineaRevaloracionDtoSchema = z.object({
  posicion: z.number().int().positive(),
  bankAccountId: z.string().uuid(),
  nombre: z.string(),
  moneda: z.string(),
  saldoDivisaCentimos: centimosConSigno,
  contravalorHistoricoCentimos: centimosConSigno,
  tipo: z.string(),
  contravalorCierreCentimos: centimosConSigno,
  diferenciaCentimos: centimosConSigno,
  cuenta: z.enum(['7680', '6680']),
});
export type LineaRevaloracionDto = z.infer<typeof lineaRevaloracionDtoSchema>;

export const revaloracionDtoSchema = z.object({
  id: z.string().uuid(),
  ejercicio: z.number().int(),
  mes: z.number().int(),
  estado: z.enum(ESTADOS_REVALORACION),
  fechaCorte: fecha,
  fechaReversion: fecha,
  gananciasCentimos: centimos,
  perdidasCentimos: centimos,
  netoCentimos: centimosConSigno,
  lineas: z.array(lineaRevaloracionDtoSchema),
  preparadaPor: z.string().uuid(),
  aprobadaPor: z.string().uuid().nullable(),
  aprobadaEn: instante.nullable(),
  asientoId: z.string().uuid().nullable(),
  asientoReversionId: z.string().uuid().nullable(),
  motivoAnulacion: z.string().nullable(),
  version: z.number().int().positive(),
});
export type RevaloracionDto = z.infer<typeof revaloracionDtoSchema>;

export const propuestaRevaloracionDtoSchema = z.object({
  ejercicio: z.number().int(),
  mes: z.number().int(),
  fechaCorte: fecha,
  fechaReversion: fecha,
  tipos: z.array(tipoCierreDtoSchema),
  lineas: z.array(lineaRevaloracionDtoSchema),
  gananciasCentimos: centimos,
  perdidasCentimos: centimos,
  netoCentimos: centimosConSigno,
  cuentasSinDiferencia: z.number().int().nonnegative(),
  monedasSinTipo: z.array(z.string()),
});
export type PropuestaRevaloracionDto = z.infer<
  typeof propuestaRevaloracionDtoSchema
>;

/** Línea de cálculo → DTO (céntimos en texto). */
export function lineaRevaloracionTexto(
  l: LineaRevaloracion,
): LineaRevaloracionDto {
  return {
    posicion: l.posicion,
    bankAccountId: l.bankAccountId,
    nombre: l.nombre,
    moneda: l.moneda,
    saldoDivisaCentimos: l.saldoDivisa.toString(),
    contravalorHistoricoCentimos: l.contravalorHistorico.toString(),
    tipo: l.tipo,
    contravalorCierreCentimos: l.contravalorCierre.toString(),
    diferenciaCentimos: l.diferencia.toString(),
    cuenta: l.cuenta,
  };
}

/**
 * Opción 3 · Fase 38.2 — control del checklist de cierre
 * `revaloracion_divisas`: con saldos en divisa que generan diferencia (o sin
 * tipo de cierre para alguna moneda con saldo), el mes exige una
 * revaloración aprobada (o una excepción firmada).
 */
export function controlRevaloracionCierre(p: {
  calculo: Pick<
    CalculoRevaloracion,
    'lineas' | 'ganancias' | 'perdidas' | 'monedasSinTipo'
  >;
  aprobada: { neto: bigint } | null;
}): ControlPrevio {
  if (p.aprobada)
    return {
      estado: 'ok',
      detalle: `Revaloración aprobada (neto ${centsToNumeric(p.aprobada.neto)} €)`,
      incidencias: 0,
      importe: null,
    };
  if (p.calculo.monedasSinTipo.length > 0)
    return {
      estado: 'pendiente',
      detalle: `Falta tipo de cierre para: ${p.calculo.monedasSinTipo.join(', ')}`,
      incidencias: p.calculo.monedasSinTipo.length,
      importe: null,
    };
  if (p.calculo.lineas.length === 0)
    return {
      estado: 'ok',
      detalle: 'Sin saldos en divisa que revalorar',
      incidencias: 0,
      importe: null,
    };
  return {
    estado: 'pendiente',
    detalle: `${p.calculo.lineas.length} cuenta(s) en divisa sin revalorar`,
    incidencias: p.calculo.lineas.length,
    importe: p.calculo.ganancias + p.calculo.perdidas,
  };
}
