/**
 * Opción 1 — Aplicación de cobros (cash application) a vencimientos y
 * facturas por obra.
 *
 * Reglas de negocio (importes en céntimos `BigInt`, sin flotantes):
 *  1. Un cobro recibido se reparte entre vencimientos de cobro del mismo
 *     cliente. Cada asignación lleva el importe cobrado y, opcionalmente, una
 *     diferencia admitida (comisión que descuenta el cliente) que se liquida
 *     contra gastos bancarios. Importe + diferencia nunca supera el pendiente
 *     del vencimiento.
 *  2. La suma de importes cobrados nunca supera el cobro recibido; lo que
 *     sobra (remanente) queda como anticipo del cliente al aplicar.
 *  3. La diferencia por línea está acotada: como máximo el 1 % del pendiente
 *     (mínimo 1,00 €) y nunca más de 50,00 €.
 *  4. Propuesta determinista: primero los vencimientos cuya factura cita el
 *     cobro (referencia), después por fecha de vencimiento y, a igualdad, por
 *     id; cada uno recibe lo que quede, hasta su pendiente.
 *  5. Un cobro aplicado no se edita: se revierte (anula sus liquidaciones,
 *     asientos y el anticipo del remanente, si no se ha usado).
 */
import { z } from 'zod';

export class ErrorAplicacionCobro extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly detalle?: Record<string, unknown>,
  ) {
    super(message);
    this.name = 'ErrorAplicacionCobro';
  }
}

/** Códigos de conflicto de estado (409); el resto son 422. */
export const CODIGOS_CONFLICTO_APLICACION_COBRO = [
  'CASH_APP_NOT_DRAFT',
  'CASH_APP_NOT_APPLIED',
  'CASH_APP_ADVANCE_APPLIED',
  'CASH_APP_DUE_SETTLED',
  'CASH_APP_DUE_OTHER_PROJECT',
  'CASH_APP_BANK_TX_IN_USE',
  'CASH_APP_DUE_IN_REMITTANCE',
] as const;

export const ESTADOS_COBRO_RECIBIDO = [
  'borrador',
  'aplicado',
  'revertido',
  'anulado',
] as const;
export type EstadoCobroRecibido = (typeof ESTADOS_COBRO_RECIBIDO)[number];

/** Cuenta contra la que se liquidan las diferencias admitidas. */
export const CUENTA_DIFERENCIAS_COBRO = '6260';
export const DIFERENCIA_COBRO_MINIMA = 100n;
export const DIFERENCIA_COBRO_MAXIMA = 5_000n;

/* ─────────────────────────────── contratos ─────────────────────────────── */

const fecha = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'Formato esperado: AAAA-MM-DD')
  .refine(
    (v) => new Date(`${v}T00:00:00.000Z`).toISOString().slice(0, 10) === v,
    'Fecha no válida',
  );
const centimos = z.string().regex(/^(0|-?[1-9]\d*)$/);
const centimosPositivos = z
  .string()
  .regex(/^[1-9]\d{0,14}$/, 'Céntimos enteros positivos en texto');
const centimosNoNegativos = z
  .string()
  .regex(/^(0|[1-9]\d{0,14})$/, 'Céntimos enteros no negativos en texto');
const version = z.number().int().positive().max(2_147_483_647);

export const asignacionCobroSchema = z
  .object({
    vencimientoId: z.string().uuid(),
    importeCentimos: centimosNoNegativos,
    diferenciaCentimos: centimosNoNegativos.default('0'),
  })
  .refine(
    (a) => BigInt(a.importeCentimos) + BigInt(a.diferenciaCentimos) > 0n,
    { message: 'La asignación debe tener importe o diferencia' },
  );
export type AsignacionCobroInput = z.input<typeof asignacionCobroSchema>;

export const cobroRecibidoCreateSchema = z
  .object({
    contactId: z.string().uuid(),
    projectId: z.string().uuid().nullish(),
    bankAccountId: z.string().uuid(),
    bankTransactionId: z.string().uuid().nullish(),
    fecha,
    importeCentimos: centimosPositivos,
    referencia: z.string().trim().max(80).nullish(),
    notas: z.string().trim().max(1000).nullish(),
    asignaciones: z.array(asignacionCobroSchema).max(200).default([]),
  })
  .superRefine((v, ctx) => {
    const ids = v.asignaciones.map((a) => a.vencimientoId);
    if (new Set(ids).size !== ids.length) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['asignaciones'],
        message: 'Un vencimiento solo puede asignarse una vez por cobro',
      });
    }
  });
export type CobroRecibidoCreateInput = z.input<
  typeof cobroRecibidoCreateSchema
>;
export type CobroRecibidoCreate = z.output<typeof cobroRecibidoCreateSchema>;

export const cobroRecibidoRevertirSchema = z.object({
  motivo: z.string().trim().min(5).max(240),
});

export const propuestaAplicacionQuerySchema = z.object({
  contactId: z.string().uuid(),
  importeCentimos: centimosPositivos,
  obraId: z.string().uuid().optional(),
  /** Referencias del cobro (p. ej. números de factura citados), separadas por comas. */
  referencias: z
    .string()
    .max(500)
    .optional()
    .transform((s) =>
      (s ?? '')
        .split(',')
        .map((x) => x.trim())
        .filter(Boolean),
    ),
});
export type PropuestaAplicacionQuery = z.output<
  typeof propuestaAplicacionQuerySchema
>;

const lineaDto = z.object({
  vencimientoId: z.string().uuid(),
  facturaId: z.string().uuid(),
  numeroFactura: z.string(),
  projectId: z.string().uuid().nullable(),
  fechaVencimiento: z.string(),
  pendienteCentimos: centimos,
  importeCentimos: centimos,
  diferenciaCentimos: centimos,
  pendienteRestanteCentimos: centimos,
});

export const propuestaAplicacionDtoSchema = z.object({
  contactId: z.string().uuid(),
  importeCentimos: centimos,
  aplicadoCentimos: centimos,
  remanenteCentimos: centimos,
  lineas: z.array(lineaDto),
});
export type PropuestaAplicacionDto = z.infer<
  typeof propuestaAplicacionDtoSchema
>;

export const cobroRecibidoDtoSchema = z.object({
  id: z.string().uuid(),
  contactId: z.string().uuid(),
  projectId: z.string().uuid().nullable(),
  bankAccountId: z.string().uuid(),
  bankTransactionId: z.string().uuid().nullable(),
  fecha: z.string(),
  estado: z.enum(ESTADOS_COBRO_RECIBIDO),
  importeCentimos: centimos,
  aplicadoCentimos: centimos,
  diferenciaCentimos: centimos,
  remanenteCentimos: centimos,
  anticipoId: z.string().uuid().nullable(),
  referencia: z.string().nullable(),
  notas: z.string().nullable(),
  asignaciones: z.array(
    lineaDto.extend({
      id: z.string().uuid(),
      posicion: z.number().int(),
      liquidacionId: z.string().uuid().nullable(),
      liquidacionDiferenciaId: z.string().uuid().nullable(),
    }),
  ),
  aplicadoEn: z.string().nullable(),
  revertidoEn: z.string().nullable(),
  motivoReversion: z.string().nullable(),
  version,
});
export type CobroRecibidoDto = z.infer<typeof cobroRecibidoDtoSchema>;

/* ─────────────────────────── funciones puras ─────────────────────────── */

export interface VencimientoAplicable {
  id: string;
  /** Pendiente vivo del vencimiento (importe − liquidado), en céntimos. */
  pendiente: bigint;
  fechaVencimiento: string;
  /** Número de factura (para casar con las referencias del cobro). */
  referencia?: string | null;
}

/** Diferencia máxima admitida en una línea con ese pendiente. */
export function toleranciaDiferenciaCobro(pendiente: bigint): bigint {
  const uno = (pendiente + 50n) / 100n;
  const base = uno < DIFERENCIA_COBRO_MINIMA ? DIFERENCIA_COBRO_MINIMA : uno;
  return base > DIFERENCIA_COBRO_MAXIMA ? DIFERENCIA_COBRO_MAXIMA : base;
}

/** Propuesta determinista de reparto (regla 4). */
export function proponerAplicacionCobro(p: {
  importe: bigint;
  vencimientos: readonly VencimientoAplicable[];
  referencias?: readonly string[];
}): {
  lineas: { vencimientoId: string; importe: bigint }[];
  aplicado: bigint;
  remanente: bigint;
} {
  if (p.importe <= 0n)
    throw new ErrorAplicacionCobro(
      'CASH_APP_AMOUNT_INVALID',
      'El cobro debe ser positivo',
    );
  const refs = new Set((p.referencias ?? []).map((r) => r.toUpperCase()));
  const citado = (v: VencimientoAplicable) =>
    v.referencia && refs.has(v.referencia.toUpperCase()) ? 0 : 1;
  const orden = [...p.vencimientos]
    .filter((v) => v.pendiente > 0n)
    .sort(
      (a, b) =>
        citado(a) - citado(b) ||
        a.fechaVencimiento.localeCompare(b.fechaVencimiento) ||
        a.id.localeCompare(b.id),
    );
  let resto = p.importe;
  const lineas: { vencimientoId: string; importe: bigint }[] = [];
  for (const v of orden) {
    if (resto === 0n) break;
    const importe = v.pendiente < resto ? v.pendiente : resto;
    lineas.push({ vencimientoId: v.id, importe });
    resto -= importe;
  }
  return { lineas, aplicado: p.importe - resto, remanente: resto };
}

export interface ResultadoAplicacionCobro {
  lineas: {
    vencimientoId: string;
    pendiente: bigint;
    importe: bigint;
    diferencia: bigint;
    pendienteRestante: bigint;
  }[];
  aplicado: bigint;
  diferencias: bigint;
  remanente: bigint;
}

/**
 * Valida una aplicación contra los pendientes vigentes (reglas 1 a 3) y
 * devuelve aplicado, diferencias, remanente y el pendiente que queda en cada
 * vencimiento. Lanza `ErrorAplicacionCobro`.
 */
export function validarAplicacionCobro(p: {
  importe: bigint;
  lineas: readonly {
    vencimientoId: string;
    importe: bigint;
    diferencia: bigint;
  }[];
  pendientes: ReadonlyMap<string, bigint>;
}): ResultadoAplicacionCobro {
  if (p.importe <= 0n)
    throw new ErrorAplicacionCobro(
      'CASH_APP_AMOUNT_INVALID',
      'El cobro debe ser positivo',
    );
  const vistos = new Set<string>();
  const lineas = p.lineas.map((l) => {
    if (vistos.has(l.vencimientoId))
      throw new ErrorAplicacionCobro(
        'CASH_APP_DUPLICATE_DUE',
        'Un vencimiento solo puede asignarse una vez por cobro',
        { vencimientoId: l.vencimientoId },
      );
    vistos.add(l.vencimientoId);
    if (l.importe < 0n || l.diferencia < 0n || l.importe + l.diferencia === 0n)
      throw new ErrorAplicacionCobro(
        'CASH_APP_LINE_INVALID',
        'La asignación debe tener importe o diferencia positivos',
        { vencimientoId: l.vencimientoId },
      );
    const pendiente = p.pendientes.get(l.vencimientoId);
    if (pendiente === undefined || pendiente <= 0n)
      throw new ErrorAplicacionCobro(
        'CASH_APP_DUE_SETTLED',
        'El vencimiento no tiene importe pendiente de cobro',
        { vencimientoId: l.vencimientoId },
      );
    if (l.importe + l.diferencia > pendiente)
      throw new ErrorAplicacionCobro(
        'CASH_APP_LINE_EXCEEDS_DUE',
        'La asignación supera el pendiente del vencimiento',
        {
          vencimientoId: l.vencimientoId,
          pendienteCentimos: pendiente.toString(),
        },
      );
    const tolerancia = toleranciaDiferenciaCobro(pendiente);
    if (l.diferencia > tolerancia)
      throw new ErrorAplicacionCobro(
        'CASH_APP_DIFFERENCE_EXCEEDS_TOLERANCE',
        'La diferencia supera la tolerancia admitida',
        {
          vencimientoId: l.vencimientoId,
          toleranciaCentimos: tolerancia.toString(),
        },
      );
    return {
      vencimientoId: l.vencimientoId,
      pendiente,
      importe: l.importe,
      diferencia: l.diferencia,
      pendienteRestante: pendiente - l.importe - l.diferencia,
    };
  });
  const aplicado = lineas.reduce((s, l) => s + l.importe, 0n);
  if (aplicado > p.importe)
    throw new ErrorAplicacionCobro(
      'CASH_APP_EXCEEDS_RECEIPT',
      'Lo asignado supera el cobro recibido',
      { aplicadoCentimos: aplicado.toString() },
    );
  return {
    lineas,
    aplicado,
    diferencias: lineas.reduce((s, l) => s + l.diferencia, 0n),
    remanente: p.importe - aplicado,
  };
}
