/**
 * Opción 3 · Fase 38.1 — Intereses de pólizas de crédito: devengo
 * contabilizado al cierre de mes y previsión de intereses futuros. Reglas
 * puras y deterministas en céntimos `BigInt` y tipos en milésimas de punto
 * porcentual (sin coma flotante).
 *
 *  - Devengo de una póliza en el mes: desde el fin del último periodo de
 *    intereses liquidado (o el inicio de la póliza) hasta el corte incluido,
 *    sobre el dispuesto diario reconstruido con sus movimientos:
 *    intereses = Σ saldo × días × tipo / (100 × base), half-up al céntimo.
 *  - Asiento a fin de mes: 6623 a 5270 por póliza; se revierte el día 1 del
 *    mes siguiente, de modo que la liquidación real del banco (6623 a 5720)
 *    nunca duplica gasto.
 *  - Previsión: el dispuesto actual se mantiene constante hasta el
 *    vencimiento; un tramo por mes natural.
 */
import { z } from 'zod';
import { addDays, daysBetween } from './calculo';
import type { ControlPrevio } from './cierre-mensual';
import type { LineaPropuesta } from './contabilidad';
import { centsToNumeric, mulDivRound } from './dinero';
import {
  finPeriodoLiquidacion,
  type PeriodicidadIntereses,
} from './periodicidad-polizas';

/* ─────────────────────────── constantes ─────────────────────────── */

export const CUENTAS_DEVENGO_INTERESES = {
  /** Intereses de deudas con entidades de crédito. */
  gasto: '6623',
  /** Intereses a corto plazo de deudas con entidades de crédito. */
  acreedora: '5270',
} as const;

export const BASES_DEVENGO_INTERESES = [360, 365] as const;
export type BaseDevengoIntereses = (typeof BASES_DEVENGO_INTERESES)[number];

export const ESTADOS_DEVENGO_INTERESES = [
  'borrador',
  'aprobado',
  'anulado',
] as const;
export type EstadoDevengoIntereses = (typeof ESTADOS_DEVENGO_INTERESES)[number];

export const CODIGOS_ERROR_DEVENGO_INTERESES = [
  'CREDIT_ACCRUAL_NOT_FOUND',
  'CREDIT_ACCRUAL_EXISTS',
  'CREDIT_ACCRUAL_NOT_DRAFT',
  'CREDIT_ACCRUAL_EMPTY',
  'CREDIT_ACCRUAL_STALE',
  'CREDIT_ACCRUAL_UNBALANCED',
  'CREDIT_ACCRUAL_INVALID',
  'SOD_CONFLICT',
] as const;
export type CodigoErrorDevengoIntereses =
  (typeof CODIGOS_ERROR_DEVENGO_INTERESES)[number];

/** Códigos que la API traduce a 409 (el resto 403, 404 o 422). */
export const CODIGOS_CONFLICTO_DEVENGO_INTERESES: readonly CodigoErrorDevengoIntereses[] =
  ['CREDIT_ACCRUAL_EXISTS', 'CREDIT_ACCRUAL_NOT_DRAFT', 'CREDIT_ACCRUAL_STALE'];

export class ErrorDevengoIntereses extends Error {
  constructor(
    readonly code: CodigoErrorDevengoIntereses,
    message: string,
    readonly detalle?: Record<string, unknown>,
  ) {
    super(message);
    this.name = 'ErrorDevengoIntereses';
  }
}

/* ─────────────────────────── tipo de interés ─────────────────────────── */

const TIPO_INTERES_RE = /^(\d{1,3})(?:\.(\d{1,3}))?$/;

/** «4.25» → 4250n (milésimas de punto). Rechaza negativos, > 100 y > 3 decimales. */
export function tipoInteresMilesimas(texto: string): bigint {
  const m = TIPO_INTERES_RE.exec(String(texto).trim());
  if (!m)
    throw new ErrorDevengoIntereses(
      'CREDIT_ACCRUAL_INVALID',
      `Tipo de interés no válido: ${texto}`,
    );
  const v = BigInt(m[1]) * 1000n + BigInt((m[2] ?? '').padEnd(3, '0'));
  if (v > 100_000n)
    throw new ErrorDevengoIntereses(
      'CREDIT_ACCRUAL_INVALID',
      'El tipo de interés no puede superar el 100 %',
    );
  return v;
}

/** 4250n → «4.250». */
export function tipoInteresTexto(milesimas: bigint): string {
  return `${milesimas / 1000n}.${(milesimas % 1000n).toString().padStart(3, '0')}`;
}

/* ─────────────────────────── números y cuota ─────────────────────────── */

export interface EfectoDispuesto {
  fecha: string;
  /** + disposición, − amortización (céntimos). */
  efecto: bigint;
}

export interface NumerosDispuesto {
  /** Σ saldo (céntimos) × días. */
  numeros: bigint;
  dias: number;
  /** Algún tramo reconstruido salía negativo (no devenga). */
  negativo: boolean;
}

/**
 * Números (céntimos·día) del dispuesto entre `desde` (incluido) y `hasta`
 * (excluido), reconstruyendo hacia atrás desde el dispuesto actual: el saldo
 * de un día es el actual menos lo movido después de ese día. Mismo criterio
 * que `liquidacionInteresesPoliza` (Fase 25).
 */
export function numerosDispuesto(p: {
  dispuestoActual: bigint;
  movimientos: readonly EfectoDispuesto[];
  desde: string;
  hasta: string;
}): NumerosDispuesto {
  if (p.hasta <= p.desde)
    throw new ErrorDevengoIntereses(
      'CREDIT_ACCRUAL_INVALID',
      'El periodo de intereses debe terminar después de empezar',
    );
  const efectos = p.movimientos.filter((m) => m.efecto !== 0n);
  const saldoEn = (d: string) =>
    efectos.reduce(
      (s, m) => (m.fecha > d ? s - m.efecto : s),
      p.dispuestoActual,
    );
  const cortes = [
    ...new Set(
      efectos.map((m) => m.fecha).filter((f) => f > p.desde && f < p.hasta),
    ),
  ].sort();
  const limites = [p.desde, ...cortes, p.hasta];
  let numeros = 0n;
  let negativo = false;
  for (let i = 0; i < limites.length - 1; i++) {
    let saldo = saldoEn(limites[i]);
    if (saldo < 0n) {
      negativo = true;
      saldo = 0n;
    }
    numeros += saldo * BigInt(daysBetween(limites[i], limites[i + 1]));
  }
  return { numeros, dias: daysBetween(p.desde, p.hasta), negativo };
}

/** Cuota = números × tipo / (100 × 1000 × base), half-up simétrico al céntimo. */
export function interesesDeNumeros(
  numeros: bigint,
  tipoMilesimas: bigint,
  base: BaseDevengoIntereses,
): bigint {
  return mulDivRound(numeros, tipoMilesimas, BigInt(base) * 100_000n);
}

/* ─────────────────────────── devengo al cierre ─────────────────────────── */

export interface PolizaAlCorte {
  creditLineId: string;
  referencia: string;
  entidad: string;
  /** null = póliza sin tipo de interés pactado. */
  tipoInteres: string | null;
  inicio: string;
  vencimiento: string;
  dispuestoActual: bigint;
  movimientos: readonly EfectoDispuesto[];
  /** Fin (excluido) del último periodo de intereses liquidado vigente. */
  liquidadoHasta: string | null;
  /** Fase 39 (0113): periodicidad pactada; sin ella, mensual. */
  periodicidad?: PeriodicidadIntereses;
}

export interface LineaDevengoIntereses {
  posicion: number;
  creditLineId: string;
  referencia: string;
  entidad: string;
  desde: string;
  /** Excluido. */
  hasta: string;
  dias: number;
  numeros: bigint;
  tipo: string;
  importe: bigint;
  /** Fase 39: fin del periodo pactado en que el banco liquida lo devengado. */
  liquidacionPrevista?: string;
}

export interface CalculoDevengoIntereses {
  lineas: LineaDevengoIntereses[];
  total: bigint;
  polizasSinTipo: string[];
  /** Pólizas con periodo abierto pero cuota cero (sin dispuesto). */
  polizasSinIntereses: number;
  /** Referencias con algún tramo de dispuesto reconstruido negativo. */
  avisos: string[];
}

/**
 * Devengo del mes con corte `corte` (incluido): por póliza, de
 * max(inicio, liquidadoHasta) hasta min(corte + 1, vencimiento + 1). Las
 * pólizas sin tipo se informan aparte; las de cuota cero no generan línea.
 */
export function calcularDevengoIntereses(p: {
  polizas: readonly PolizaAlCorte[];
  corte: string;
  base: BaseDevengoIntereses;
}): CalculoDevengoIntereses {
  const lineas: LineaDevengoIntereses[] = [];
  const polizasSinTipo: string[] = [];
  const avisos: string[] = [];
  let polizasSinIntereses = 0;
  const fin = addDays(p.corte, 1);
  const ordenadas = [...p.polizas].sort((a, b) =>
    a.referencia < b.referencia ? -1 : a.referencia > b.referencia ? 1 : 0,
  );
  for (const pol of ordenadas) {
    const desde =
      pol.liquidadoHasta && pol.liquidadoHasta > pol.inicio
        ? pol.liquidadoHasta
        : pol.inicio;
    const finPoliza = addDays(pol.vencimiento, 1);
    const hasta = fin < finPoliza ? fin : finPoliza;
    if (hasta <= desde) continue;
    if (pol.tipoInteres === null) {
      polizasSinTipo.push(pol.referencia);
      continue;
    }
    const tipo = tipoInteresMilesimas(pol.tipoInteres);
    const n = numerosDispuesto({
      dispuestoActual: pol.dispuestoActual,
      movimientos: pol.movimientos,
      desde,
      hasta,
    });
    if (n.negativo) avisos.push(pol.referencia);
    const importe = interesesDeNumeros(n.numeros, tipo, p.base);
    if (importe <= 0n) {
      polizasSinIntereses++;
      continue;
    }
    lineas.push({
      posicion: lineas.length + 1,
      creditLineId: pol.creditLineId,
      referencia: pol.referencia,
      entidad: pol.entidad,
      desde,
      hasta,
      dias: n.dias,
      numeros: n.numeros,
      tipo: tipoInteresTexto(tipo),
      importe,
      liquidacionPrevista: finPeriodoLiquidacion(
        desde,
        pol.periodicidad ?? 'mensual',
        pol.vencimiento,
      ),
    });
  }
  return {
    lineas,
    total: lineas.reduce((s, l) => s + l.importe, 0n),
    polizasSinTipo,
    polizasSinIntereses,
    avisos,
  };
}

export function exigirDevengoInteresesContabilizable(
  c: CalculoDevengoIntereses,
): void {
  if (c.lineas.length === 0)
    throw new ErrorDevengoIntereses(
      'CREDIT_ACCRUAL_EMPTY',
      'Ninguna póliza tiene intereses pendientes de liquidar al cierre',
    );
}

/** Huella estable de las líneas para detectar cambios entre borrador y aprobación. */
export function firmaDevengoIntereses(
  lineas: readonly Pick<
    LineaDevengoIntereses,
    'creditLineId' | 'desde' | 'hasta' | 'numeros' | 'tipo' | 'importe'
  >[],
): string {
  return lineas
    .map(
      (l) =>
        `${l.creditLineId}:${l.desde}:${l.hasta}:${l.numeros}:${tipoInteresTexto(tipoInteresMilesimas(l.tipo))}:${l.importe}`,
    )
    .sort()
    .join('|');
}

/** Asiento por póliza: 6623 a 5270 (sin dimensión de obra). */
export function asientoDevengoIntereses(
  lineas: readonly Pick<
    LineaDevengoIntereses,
    'referencia' | 'entidad' | 'importe'
  >[],
  concepto: string,
): LineaPropuesta[] {
  const salida: LineaPropuesta[] = [];
  for (const l of lineas) {
    if (l.importe <= 0n) continue;
    const importe = centsToNumeric(l.importe);
    const texto = `${concepto} · ${l.entidad} ${l.referencia}`.slice(0, 240);
    salida.push(
      {
        cuenta: CUENTAS_DEVENGO_INTERESES.gasto,
        debe: importe,
        haber: '0.00',
        projectId: null,
        concepto: texto,
      },
      {
        cuenta: CUENTAS_DEVENGO_INTERESES.acreedora,
        debe: '0.00',
        haber: importe,
        projectId: null,
        concepto: texto,
      },
    );
  }
  return salida;
}

export function validarAprobacionDevengoIntereses(p: {
  estado: EstadoDevengoIntereses;
  preparadoPor: string;
  usuario: string;
  cuadra: boolean;
}): void {
  if (p.estado !== 'borrador')
    throw new ErrorDevengoIntereses(
      'CREDIT_ACCRUAL_NOT_DRAFT',
      'Solo se aprueba un devengo de intereses en borrador',
    );
  if (p.preparadoPor === p.usuario)
    throw new ErrorDevengoIntereses(
      'SOD_CONFLICT',
      'Quien prepara el devengo de intereses no puede aprobarlo',
    );
  if (!p.cuadra)
    throw new ErrorDevengoIntereses(
      'CREDIT_ACCRUAL_UNBALANCED',
      'El asiento del devengo de intereses no cuadra',
    );
}

/* ─────────────────────────── previsión ─────────────────────────── */

export interface TramoPrevisionIntereses {
  creditLineId: string;
  referencia: string;
  /** «AAAA-MM». */
  mes: string;
  desde: string;
  /** Excluido. */
  hasta: string;
  dias: number;
  importe: bigint;
}

/**
 * Intereses futuros por póliza y mes natural desde `desde` (incluido) hasta
 * min(`hasta`, vencimiento + 1) (excluido), con el dispuesto actual constante.
 * Pólizas sin tipo o sin dispuesto no proyectan nada.
 */
export function previsionInteresesPolizas(p: {
  polizas: readonly Pick<
    PolizaAlCorte,
    | 'creditLineId'
    | 'referencia'
    | 'tipoInteres'
    | 'vencimiento'
    | 'dispuestoActual'
  >[];
  desde: string;
  hasta: string;
  base: BaseDevengoIntereses;
}): { tramos: TramoPrevisionIntereses[]; total: bigint } {
  if (p.hasta <= p.desde)
    throw new ErrorDevengoIntereses(
      'CREDIT_ACCRUAL_INVALID',
      'El horizonte de la previsión debe terminar después de empezar',
    );
  const tramos: TramoPrevisionIntereses[] = [];
  const ordenadas = [...p.polizas].sort((a, b) =>
    a.referencia < b.referencia ? -1 : a.referencia > b.referencia ? 1 : 0,
  );
  for (const pol of ordenadas) {
    if (pol.tipoInteres === null || pol.dispuestoActual <= 0n) continue;
    const tipo = tipoInteresMilesimas(pol.tipoInteres);
    const finPoliza = addDays(pol.vencimiento, 1);
    const fin = p.hasta < finPoliza ? p.hasta : finPoliza;
    let desde = p.desde;
    while (desde < fin) {
      const [y, m] = desde.split('-').map(Number);
      const primeroSiguiente =
        m === 12
          ? `${y + 1}-01-01`
          : `${y}-${String(m + 1).padStart(2, '0')}-01`;
      const hasta = primeroSiguiente < fin ? primeroSiguiente : fin;
      const dias = daysBetween(desde, hasta);
      const importe = interesesDeNumeros(
        pol.dispuestoActual * BigInt(dias),
        tipo,
        p.base,
      );
      if (importe > 0n)
        tramos.push({
          creditLineId: pol.creditLineId,
          referencia: pol.referencia,
          mes: desde.slice(0, 7),
          desde,
          hasta,
          dias,
          importe,
        });
      desde = hasta;
    }
  }
  return { tramos, total: tramos.reduce((s, t) => s + t.importe, 0n) };
}

/* ─────────────────────────── contratos ─────────────────────────── */

const centimos = z.string().regex(/^(0|[1-9]\d*)$/);
const fecha = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Fecha AAAA-MM-DD');
const instante = z.string().datetime({ offset: true });
const base = z.union([z.literal(360), z.literal(365)]);

export const devengoInteresesCreateSchema = z
  .object({ base: base.optional() })
  .strict();
export type DevengoInteresesCreateInput = z.infer<
  typeof devengoInteresesCreateSchema
>;

export const devengoInteresesAnularSchema = z
  .object({ motivo: z.string().trim().min(5).max(500) })
  .strict();
export type DevengoInteresesAnularInput = z.infer<
  typeof devengoInteresesAnularSchema
>;

const baseQuery = z.coerce
  .number()
  .refine((b) => b === 360 || b === 365, 'Base 360 o 365')
  .optional();

export const propuestaDevengoInteresesQuerySchema = z
  .object({ base: baseQuery })
  .strict();
export type PropuestaDevengoInteresesQuery = z.infer<
  typeof propuestaDevengoInteresesQuerySchema
>;

export const previsionInteresesQuerySchema = z
  .object({ desde: fecha.optional(), hasta: fecha, base: baseQuery })
  .strict();
export type PrevisionInteresesQuery = z.infer<
  typeof previsionInteresesQuerySchema
>;

export const lineaDevengoInteresesDtoSchema = z.object({
  posicion: z.number().int().positive(),
  creditLineId: z.string().uuid(),
  referencia: z.string(),
  entidad: z.string(),
  desde: fecha,
  hasta: fecha,
  dias: z.number().int().positive(),
  numeros: centimos,
  tipo: z.string(),
  importeCentimos: centimos,
  cuenta: z.literal('6623'),
  contrapartida: z.literal('5270'),
  /** Fase 39: solo en la propuesta (fin del periodo pactado de liquidación). */
  liquidacionPrevista: fecha.optional(),
});
export type LineaDevengoInteresesDto = z.infer<
  typeof lineaDevengoInteresesDtoSchema
>;

export const devengoInteresesDtoSchema = z.object({
  id: z.string().uuid(),
  ejercicio: z.number().int(),
  mes: z.number().int(),
  estado: z.enum(ESTADOS_DEVENGO_INTERESES),
  fechaCorte: fecha,
  fechaReversion: fecha,
  base,
  totalCentimos: centimos,
  lineas: z.array(lineaDevengoInteresesDtoSchema),
  preparadoPor: z.string().uuid(),
  aprobadoPor: z.string().uuid().nullable(),
  aprobadoEn: instante.nullable(),
  asientoId: z.string().uuid().nullable(),
  asientoReversionId: z.string().uuid().nullable(),
  motivoAnulacion: z.string().nullable(),
  version: z.number().int().positive(),
});
export type DevengoInteresesDto = z.infer<typeof devengoInteresesDtoSchema>;

export const propuestaDevengoInteresesDtoSchema = z.object({
  ejercicio: z.number().int(),
  mes: z.number().int(),
  fechaCorte: fecha,
  fechaReversion: fecha,
  base,
  lineas: z.array(lineaDevengoInteresesDtoSchema),
  totalCentimos: centimos,
  polizasSinTipo: z.array(z.string()),
  polizasSinIntereses: z.number().int().nonnegative(),
  avisos: z.array(z.string()),
});
export type PropuestaDevengoInteresesDto = z.infer<
  typeof propuestaDevengoInteresesDtoSchema
>;

export const previsionInteresesDtoSchema = z.object({
  desde: fecha,
  hasta: fecha,
  base,
  tramos: z.array(
    z.object({
      creditLineId: z.string().uuid(),
      referencia: z.string(),
      mes: z.string().regex(/^\d{4}-\d{2}$/),
      desde: fecha,
      hasta: fecha,
      dias: z.number().int().positive(),
      importeCentimos: centimos,
    }),
  ),
  totalCentimos: centimos,
});
export type PrevisionInteresesDto = z.infer<typeof previsionInteresesDtoSchema>;

/** Línea de cálculo → DTO (céntimos en texto). */
export function lineaDevengoInteresesTexto(
  l: LineaDevengoIntereses,
): LineaDevengoInteresesDto {
  return {
    posicion: l.posicion,
    creditLineId: l.creditLineId,
    referencia: l.referencia,
    entidad: l.entidad,
    desde: l.desde,
    hasta: l.hasta,
    dias: l.dias,
    numeros: l.numeros.toString(),
    tipo: l.tipo,
    importeCentimos: l.importe.toString(),
    cuenta: CUENTAS_DEVENGO_INTERESES.gasto,
    contrapartida: CUENTAS_DEVENGO_INTERESES.acreedora,
    ...(l.liquidacionPrevista
      ? { liquidacionPrevista: l.liquidacionPrevista }
      : {}),
  };
}

/* ───────────────────── Fase 38.2: liquidez y cierre ───────────────────── */

/** Salida de caja prevista por intereses de una póliza (céntimos > 0). */
export interface FlujoInteresesPoliza {
  creditLineId: string;
  referencia: string;
  /** Fin del mes (o día de vencimiento) en que el banco liquida. */
  fecha: string;
  importe: bigint;
  /** Parte devengada antes de `desde` aún no liquidada. */
  pendiente: bigint;
}

/**
 * Último día del periodo pactado de liquidación que contiene `iso` (mes
 * natural en 38.2; Fase 39: trimestre, semestre o año), o el vencimiento si
 * es anterior.
 */
function fechaLiquidacion(
  iso: string,
  vencimiento: string,
  periodicidad: PeriodicidadIntereses = 'mensual',
): string {
  return finPeriodoLiquidacion(iso, periodicidad, vencimiento);
}

/**
 * Pagos previstos de intereses de pólizas entre `desde` y `hasta` (ambos
 * incluidos) para la previsión de liquidez: lo devengado y no liquidado
 * hasta la víspera de `desde` (reconstruido con los movimientos) más los
 * intereses futuros por mes natural con el dispuesto actual. El banco
 * liquida al fin del periodo pactado (Fase 39; mes por defecto) o al vencimiento: un tramo cuya liquidación cae
 * después de `hasta` queda fuera. Agrupado por póliza y fecha, en céntimos.
 */
export function flujosInteresesPolizas(p: {
  polizas: readonly PolizaAlCorte[];
  desde: string;
  hasta: string;
  base: BaseDevengoIntereses;
}): { flujos: FlujoInteresesPoliza[]; total: bigint } {
  if (p.hasta < p.desde)
    throw new ErrorDevengoIntereses(
      'CREDIT_ACCRUAL_INVALID',
      'El horizonte de la previsión debe terminar después de empezar',
    );
  const vencimientos = new Map(
    p.polizas.map((x) => [x.creditLineId, x.vencimiento]),
  );
  const periodicidades = new Map(
    p.polizas.map((x) => [x.creditLineId, x.periodicidad ?? 'mensual']),
  );
  const acumulado = new Map<string, FlujoInteresesPoliza>();
  const sumar = (
    creditLineId: string,
    referencia: string,
    fecha: string,
    importe: bigint,
    pendiente: bigint,
  ) => {
    if (fecha > p.hasta || importe <= 0n) return;
    const k = `${creditLineId}|${fecha}`;
    const f = acumulado.get(k) ?? {
      creditLineId,
      referencia,
      fecha,
      importe: 0n,
      pendiente: 0n,
    };
    f.importe += importe;
    f.pendiente += pendiente;
    acumulado.set(k, f);
  };
  const devengado = calcularDevengoIntereses({
    polizas: p.polizas,
    corte: addDays(p.desde, -1),
    base: p.base,
  });
  for (const l of devengado.lineas) {
    const venc = vencimientos.get(l.creditLineId)!;
    // Vencida y sin liquidar: el banco la cobra ya (el primer día).
    const fecha =
      venc < p.desde
        ? p.desde
        : fechaLiquidacion(p.desde, venc, periodicidades.get(l.creditLineId));
    sumar(l.creditLineId, l.referencia, fecha, l.importe, l.importe);
  }
  const futura = previsionInteresesPolizas({
    polizas: p.polizas,
    desde: p.desde,
    hasta: addDays(p.hasta, 1),
    base: p.base,
  });
  for (const t of futura.tramos)
    sumar(
      t.creditLineId,
      t.referencia,
      fechaLiquidacion(
        t.desde,
        vencimientos.get(t.creditLineId)!,
        periodicidades.get(t.creditLineId),
      ),
      t.importe,
      0n,
    );
  const flujos = [...acumulado.values()].sort((a, b) =>
    a.fecha !== b.fecha
      ? a.fecha < b.fecha
        ? -1
        : 1
      : a.referencia < b.referencia
        ? -1
        : a.referencia > b.referencia
          ? 1
          : 0,
  );
  return { flujos, total: flujos.reduce((s, f) => s + f.importe, 0n) };
}

/**
 * Control del checklist de cierre `devengo_intereses_polizas`: si hay
 * intereses de pólizas que devengar al corte, el mes exige un devengo
 * aprobado (o una excepción firmada).
 */
export function controlDevengoInteresesCierre(p: {
  calculo: Pick<CalculoDevengoIntereses, 'lineas' | 'total' | 'polizasSinTipo'>;
  aprobado: { total: bigint } | null;
}): ControlPrevio {
  const sinTipo =
    p.calculo.polizasSinTipo.length > 0
      ? ` · sin tipo pactado: ${p.calculo.polizasSinTipo.join(', ')}`
      : '';
  if (p.aprobado)
    return {
      estado: 'ok',
      detalle: `Devengo de intereses aprobado (${centsToNumeric(p.aprobado.total)} €)`,
      incidencias: 0,
      importe: null,
    };
  if (p.calculo.lineas.length === 0)
    return {
      estado: 'ok',
      detalle: `Sin intereses de pólizas que devengar${sinTipo}`,
      incidencias: 0,
      importe: null,
    };
  return {
    estado: 'pendiente',
    detalle: `${p.calculo.lineas.length} póliza(s) con intereses sin devengar${sinTipo}`,
    incidencias: p.calculo.lineas.length,
    importe: p.calculo.total,
  };
}
