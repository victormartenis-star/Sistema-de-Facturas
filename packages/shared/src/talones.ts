/**
 * Talones y cheques bancarios (SAP Bank Accounting / Check Management,
 * Oracle Payments Check Processing).
 *
 * - Talonarios por cuenta bancaria: rango de números, siguiente número y
 *   estado (activo, agotado, anulado). Los rangos de una cuenta no se solapan
 *   y un número no se repite.
 * - Ciclo del talón: emitido → entregado → cobrado (compensado por el banco);
 *   antes de cobrarse se puede anular o detener; un talón cobrado o entregado
 *   puede volver devuelto (impagado).
 * - Contabilidad sin duplicidades: el talón liquida un vencimiento con
 *   contrapartida 5729 (talones en tránsito); al compensarse, 5729 ↔ 5720.
 *   Anular, detener o devolver revierte lo contabilizado (la compensación y
 *   la liquidación) a la fecha de la operación.
 *
 * Funciones puras, sin base de datos y sin reloj.
 */

import { z } from 'zod';
import { fromCents, sumCents, toCents } from './dinero';
import type { Transiciones } from './maquina-estados';

export const DIRECCIONES_TALON = ['emitido', 'recibido'] as const;
export type DireccionTalon = (typeof DIRECCIONES_TALON)[number];

export const DIRECCION_TALON_LABELS: Record<DireccionTalon, string> = {
  emitido: 'Emitido (pago a proveedor)',
  recibido: 'Recibido (cobro de cliente)',
};

export const ESTADOS_TALON = [
  'emitido',
  'entregado',
  'cobrado',
  'anulado',
  'detenido',
  'devuelto',
] as const;
export type EstadoTalon = (typeof ESTADOS_TALON)[number];

export const ESTADO_TALON_LABELS: Record<EstadoTalon, string> = {
  emitido: 'Emitido',
  entregado: 'Entregado / depositado',
  cobrado: 'Cobrado (compensado)',
  anulado: 'Anulado',
  detenido: 'Detenido (orden de no pago)',
  devuelto: 'Devuelto (impagado)',
};

export const TALON_TRANSITIONS: Transiciones<EstadoTalon> = {
  emitido: ['entregado', 'cobrado', 'anulado'],
  entregado: ['cobrado', 'anulado', 'detenido', 'devuelto'],
  cobrado: ['devuelto'],
  anulado: [],
  detenido: [],
  devuelto: [],
};

export const ESTADOS_TALONARIO = ['activo', 'agotado', 'anulado'] as const;
export type EstadoTalonario = (typeof ESTADOS_TALONARIO)[number];

/** Un talonario se agota al usar su último número o se anula sin usar más. */
export const TALONARIO_TRANSITIONS: Transiciones<EstadoTalonario> = {
  activo: ['agotado', 'anulado'],
  agotado: [],
  anulado: [],
};

/** Subcuenta de talones en tránsito (cheques emitidos o recibidos no compensados). */
export const CUENTA_TALONES_TRANSITO = '5729';

export class ErrorTalon extends Error {
  constructor(
    readonly codigo: string,
    message: string,
  ) {
    super(message);
    this.name = 'ErrorTalon';
  }
}

/** Valida el rango de un talonario y que no se solape con otros de la cuenta. */
export function validarTalonario(
  t: { primero: number; ultimo: number },
  existentes: readonly { primero: number; ultimo: number }[] = [],
): void {
  if (
    !Number.isInteger(t.primero) ||
    !Number.isInteger(t.ultimo) ||
    t.primero < 1 ||
    t.ultimo < t.primero
  ) {
    throw new ErrorTalon(
      'CHECK_BOOK_RANGE_INVALID',
      'El rango del talonario no es válido (primero ≤ último, enteros positivos)',
    );
  }
  if (t.ultimo - t.primero + 1 > 10_000) {
    throw new ErrorTalon(
      'CHECK_BOOK_RANGE_INVALID',
      'Un talonario tiene como máximo 10.000 talones',
    );
  }
  const solapa = existentes.find(
    (e) => t.primero <= e.ultimo && e.primero <= t.ultimo,
  );
  if (solapa) {
    throw new ErrorTalon(
      'CHECK_BOOK_OVERLAP',
      `El rango ${t.primero}–${t.ultimo} se solapa con el talonario ${solapa.primero}–${solapa.ultimo} de la cuenta`,
    );
  }
}

/** Número legible de un talón: prefijo + secuencia con ceros a la izquierda. */
export function numeroTalon(
  prefijo: string,
  secuencia: number,
  digitos = 7,
): string {
  return `${prefijo}${String(secuencia).padStart(digitos, '0')}`;
}

/** Siguiente número del talonario y si queda agotado tras usarlo. */
export function siguienteTalon(t: {
  estado: EstadoTalonario;
  siguiente: number;
  ultimo: number;
}): { secuencia: number; agotadoTras: boolean } {
  if (t.estado === 'anulado') {
    throw new ErrorTalon('CHECK_BOOK_INACTIVE', 'El talonario está anulado');
  }
  if (t.estado === 'agotado' || t.siguiente > t.ultimo) {
    throw new ErrorTalon('CHECK_BOOK_EXHAUSTED', 'El talonario está agotado');
  }
  return { secuencia: t.siguiente, agotadoTras: t.siguiente === t.ultimo };
}

/** Efectos contables de una transición del talón. */
export interface EfectosTalon {
  /** Asiento de compensación 5729 ↔ 5720. */
  compensar: boolean;
  /** Revertir la compensación ya contabilizada. */
  revertirCompensacion: boolean;
  /** Anular la liquidación del vencimiento (la deuda vuelve a quedar viva). */
  anularLiquidacion: boolean;
}

export function efectosTransicionTalon(
  de: EstadoTalon,
  a: EstadoTalon,
): EfectosTalon {
  if (!TALON_TRANSITIONS[de].includes(a)) {
    throw new ErrorTalon(
      'CHECK_INVALID_TRANSITION',
      `Un talón ${ESTADO_TALON_LABELS[de].toLowerCase()} no puede pasar a ${ESTADO_TALON_LABELS[a].toLowerCase()}`,
    );
  }
  return {
    compensar: a === 'cobrado',
    revertirCompensacion: de === 'cobrado' && a === 'devuelto',
    anularLiquidacion: a === 'anulado' || a === 'detenido' || a === 'devuelto',
  };
}

/**
 * Fechas coherentes: la entrega y la compensación no son anteriores a la
 * emisión, y un talón con fecha de pago (diferido) no se compensa antes de
 * ella. Ninguna fecha puede ser futura.
 */
export function validarFechaTalon(x: {
  hoy: string;
  emision: string;
  vencimiento?: string | null;
  fecha: string;
  operacion: 'emitir' | 'entregar' | 'cobrar' | 'anular';
}): void {
  if (x.fecha > x.hoy) {
    throw new ErrorTalon('CHECK_DATE_INVALID', 'La fecha no puede ser futura');
  }
  if (x.operacion !== 'emitir' && x.fecha < x.emision) {
    throw new ErrorTalon(
      'CHECK_DATE_INVALID',
      `La fecha no puede ser anterior a la emisión (${x.emision})`,
    );
  }
  if (x.operacion === 'cobrar' && x.vencimiento && x.fecha < x.vencimiento) {
    throw new ErrorTalon(
      'CHECK_DATE_INVALID',
      `El talón es de fecha ${x.vencimiento}: no se compensa antes`,
    );
  }
}

/** Importe positivo en céntimos exactos. */
export function importeTalon(importe: string | number): bigint {
  const c = toCents(importe);
  if (c <= 0n)
    throw new ErrorTalon(
      'CHECK_AMOUNT_INVALID',
      'El importe del talón debe ser mayor que cero',
    );
  return c;
}

/* ─────────────── talón multi-vencimiento (Fase 14) ─────────────── */

export interface VencimientoTalonEntrada {
  id: string;
  /** Pendiente vivo del vencimiento (importe − liquidado). */
  pendiente: string | number;
  /** Parte del talón aplicada a este vencimiento. */
  importe: string | number;
}

/**
 * Reparto de un talón entre varios vencimientos del mismo tercero (SAP F-58
 * con varias partidas / Oracle Payments con varias facturas): cada parte es
 * positiva y no supera el pendiente de su vencimiento, ningún vencimiento se
 * repite y la suma cuadra **exactamente** con el importe del talón.
 */
export function planTalonVencimientos(x: {
  importe: string | number;
  vencimientos: readonly VencimientoTalonEntrada[];
}): { total: number; lineas: { id: string; importe: number }[] } {
  const total = importeTalon(x.importe);
  if (x.vencimientos.length === 0) {
    throw new ErrorTalon(
      'CHECK_ALLOCATION_MISMATCH',
      'El talón liquida al menos un vencimiento',
    );
  }
  const vistos = new Set<string>();
  let suma = 0n;
  const lineas = x.vencimientos.map((v) => {
    if (vistos.has(v.id)) {
      throw new ErrorTalon(
        'CHECK_DUE_DUPLICATE',
        'Un vencimiento se repite en el talón',
      );
    }
    vistos.add(v.id);
    const c = toCents(v.importe);
    if (c <= 0n) {
      throw new ErrorTalon(
        'CHECK_AMOUNT_INVALID',
        'Cada vencimiento del talón lleva un importe mayor que cero',
      );
    }
    const pendiente = toCents(v.pendiente);
    if (c > pendiente) {
      throw new ErrorTalon(
        'CHECK_DUE_EXCEEDS_OUTSTANDING',
        `Se aplicarían ${fromCents(c)} a un vencimiento con ${fromCents(pendiente > 0n ? pendiente : 0n)} pendientes`,
      );
    }
    suma += c;
    return { id: v.id, importe: fromCents(c) };
  });
  if (suma !== total) {
    throw new ErrorTalon(
      'CHECK_ALLOCATION_MISMATCH',
      `El talón es de ${fromCents(total)} y los vencimientos suman ${fromCents(suma)}`,
    );
  }
  return { total: fromCents(total), lineas };
}

/* ───────────────────── importe en letra (cheques) ───────────────────── */

const UNIDADES = [
  '',
  'uno',
  'dos',
  'tres',
  'cuatro',
  'cinco',
  'seis',
  'siete',
  'ocho',
  'nueve',
];
const DIEZ_A_VEINTINUEVE = [
  'diez',
  'once',
  'doce',
  'trece',
  'catorce',
  'quince',
  'dieciséis',
  'diecisiete',
  'dieciocho',
  'diecinueve',
  'veinte',
  'veintiuno',
  'veintidós',
  'veintitrés',
  'veinticuatro',
  'veinticinco',
  'veintiséis',
  'veintisiete',
  'veintiocho',
  'veintinueve',
];
const DECENAS = [
  '',
  '',
  '',
  'treinta',
  'cuarenta',
  'cincuenta',
  'sesenta',
  'setenta',
  'ochenta',
  'noventa',
];
const CENTENAS = [
  '',
  'ciento',
  'doscientos',
  'trescientos',
  'cuatrocientos',
  'quinientos',
  'seiscientos',
  'setecientos',
  'ochocientos',
  'novecientos',
];

function menorDeMil(n: number): string {
  if (n === 0) return '';
  if (n === 100) return 'cien';
  const c = Math.floor(n / 100);
  const r = n % 100;
  let d = '';
  if (r > 0 && r < 10) d = UNIDADES[r];
  else if (r >= 10 && r < 30) d = DIEZ_A_VEINTINUEVE[r - 10];
  else if (r >= 30) {
    const u = r % 10;
    d = DECENAS[Math.floor(r / 10)] + (u ? ` y ${UNIDADES[u]}` : '');
  }
  return [CENTENAS[c], d].filter(Boolean).join(' ');
}

/** «uno» se apocopa ante sustantivo: un euro, veintiún mil, treinta y un millones. */
function apocope(t: string): string {
  if (t.endsWith('veintiuno')) return `${t.slice(0, -9)}veintiún`;
  if (t.endsWith('uno')) return `${t.slice(0, -3)}un`;
  return t;
}

function menorDeMillon(n: number): string {
  const miles = Math.floor(n / 1000);
  const resto = n % 1000;
  const partes: string[] = [];
  if (miles === 1) partes.push('mil');
  else if (miles > 1) partes.push(`${apocope(menorDeMil(miles))} mil`);
  if (resto > 0) partes.push(apocope(menorDeMil(resto)));
  return partes.join(' ');
}

/**
 * Importe en letra para el talón, en mayúsculas («MIL DOSCIENTOS DIEZ EUROS
 * CON CINCO CÉNTIMOS»). Determinista; hasta 9.999.999.999,99.
 */
export function importeEnLetras(importe: string | number | bigint): string {
  const c = typeof importe === 'bigint' ? importe : toCents(importe);
  if (c < 0n || c > 999_999_999_999n) {
    throw new ErrorTalon(
      'CHECK_AMOUNT_INVALID',
      'Importe fuera del rango imprimible en un talón',
    );
  }
  const euros = Number(c / 100n);
  const cent = Number(c % 100n);
  const millones = Math.floor(euros / 1_000_000);
  const resto = euros % 1_000_000;
  const partes: string[] = [];
  if (millones === 1) partes.push('un millón');
  else if (millones > 1) partes.push(`${menorDeMillon(millones)} millones`);
  if (resto > 0) partes.push(menorDeMillon(resto));
  let texto = partes.length ? partes.join(' ') : 'cero';
  if (millones > 0 && resto === 0) texto += ' de';
  texto += euros === 1 ? ' euro' : ' euros';
  if (cent > 0) {
    texto += ` con ${apocope(menorDeMil(cent))} ${cent === 1 ? 'céntimo' : 'céntimos'}`;
  }
  return texto.toUpperCase();
}

/** Importe con formato español fijo (1.210,00), sin depender de la configuración regional. */
export function formatearImporteEs(importe: string | number | bigint): string {
  const c = typeof importe === 'bigint' ? importe : toCents(importe);
  const neg = c < 0n;
  const abs = neg ? -c : c;
  const entero = (abs / 100n).toString().replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  const dec = (abs % 100n).toString().padStart(2, '0');
  return `${neg ? '-' : ''}${entero},${dec}`;
}

/* ───────────── soporte de impresión / remesa de talones ───────────── */

/** Versión del formato del soporte (cambia si cambia la estructura). */
export const FORMATO_SOPORTE_TALONES = 'DINTEL-TALONES-1';

/** Estados en que un talón emitido puede imprimirse o remesarse. */
export const ESTADOS_TALON_IMPRIMIBLES: readonly EstadoTalon[] = [
  'emitido',
  'entregado',
];

export interface TalonSoporteEntrada {
  numero: string;
  fechaEmision: string;
  fechaPago: string | null;
  beneficiario: string;
  nif: string | null;
  importe: string | number;
  concepto: string | null;
  vencimientos: readonly {
    invoiceNumber: string;
    vencimiento: string;
    importe: string | number;
  }[];
}

export interface TalonSoporteDto {
  numero: string;
  fechaEmision: string;
  fechaPago: string | null;
  beneficiario: string;
  nif: string | null;
  importe: number;
  importeTexto: string;
  importeLetras: string;
  concepto: string | null;
  vencimientos: {
    invoiceNumber: string;
    vencimiento: string;
    importe: number;
  }[];
}

export interface SoporteTalonesContenido {
  formato: typeof FORMATO_SOPORTE_TALONES;
  cuenta: { nombre: string; iban: string | null };
  numeroTalones: number;
  importeTotal: number;
  importeTotalTexto: string;
  talones: TalonSoporteDto[];
  /** CSV (separador `;`, fin de línea CRLF) listo para impresión o remesa interna. */
  csv: string;
}

function campoCsv(v: string): string {
  return /[;"\r\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v;
}

/**
 * Soporte estructurado y **determinista** para imprimir talones o remitirlos
 * al banco: mismos talones → mismo contenido byte a byte (ordenados por
 * número, sin marcas de tiempo, importes con formato fijo). Comprueba que el
 * desglose de vencimientos de cada talón cuadra con su importe.
 */
export function soporteImpresionTalones(x: {
  cuenta: { nombre: string; iban: string | null };
  talones: readonly TalonSoporteEntrada[];
}): SoporteTalonesContenido {
  if (x.talones.length === 0) {
    throw new ErrorTalon(
      'CHECK_PRINT_INVALID',
      'Elige al menos un talón para el soporte',
    );
  }
  const numeros = new Set<string>();
  let total = 0n;
  const talones = [...x.talones]
    .sort((a, b) => (a.numero < b.numero ? -1 : a.numero > b.numero ? 1 : 0))
    .map((t) => {
      if (numeros.has(t.numero)) {
        throw new ErrorTalon(
          'CHECK_PRINT_INVALID',
          `El talón ${t.numero} se repite en el soporte`,
        );
      }
      numeros.add(t.numero);
      const imp = importeTalon(t.importe);
      const desglose = sumCents(t.vencimientos.map((v) => toCents(v.importe)));
      if (desglose !== imp) {
        throw new ErrorTalon(
          'CHECK_ALLOCATION_MISMATCH',
          `El talón ${t.numero} es de ${fromCents(imp)} y su desglose suma ${fromCents(desglose)}`,
        );
      }
      total += imp;
      return {
        numero: t.numero,
        fechaEmision: t.fechaEmision,
        fechaPago: t.fechaPago,
        beneficiario: t.beneficiario,
        nif: t.nif,
        importe: fromCents(imp),
        importeTexto: formatearImporteEs(imp),
        importeLetras: importeEnLetras(imp),
        concepto: t.concepto,
        vencimientos: [...t.vencimientos]
          .sort((a, b) =>
            a.vencimiento === b.vencimiento
              ? a.invoiceNumber < b.invoiceNumber
                ? -1
                : a.invoiceNumber > b.invoiceNumber
                  ? 1
                  : 0
              : a.vencimiento < b.vencimiento
                ? -1
                : 1,
          )
          .map((v) => ({
            invoiceNumber: v.invoiceNumber,
            vencimiento: v.vencimiento,
            importe: fromCents(toCents(v.importe)),
          })),
      };
    });
  const filas = [
    'numero;fecha_emision;fecha_pago;beneficiario;nif;importe;importe_letras;concepto;facturas',
    ...talones.map((t) =>
      [
        t.numero,
        t.fechaEmision,
        t.fechaPago ?? '',
        t.beneficiario,
        t.nif ?? '',
        t.importeTexto,
        t.importeLetras,
        t.concepto ?? '',
        t.vencimientos
          .map((v) => `${v.invoiceNumber}:${formatearImporteEs(v.importe)}`)
          .join('|'),
      ]
        .map(campoCsv)
        .join(';'),
    ),
    `TOTAL;;;;;${formatearImporteEs(total)};${talones.length};;`,
  ];
  return {
    formato: FORMATO_SOPORTE_TALONES,
    cuenta: x.cuenta,
    numeroTalones: talones.length,
    importeTotal: fromCents(total),
    importeTotalTexto: formatearImporteEs(total),
    talones,
    csv: `${filas.join('\r\n')}\r\n`,
  };
}

/* ───────────────────────────── contratos ───────────────────────────── */

const fecha = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'Formato esperado: AAAA-MM-DD');
const motivo = z.string().trim().min(3).max(240);

export const talonarioCreateSchema = z.object({
  bankAccountId: z.string().uuid(),
  prefijo: z
    .string()
    .trim()
    .max(10)
    .regex(/^[A-Z0-9-]*$/i, 'Solo letras, números y guiones')
    .default(''),
  primero: z.number().int().min(1).max(99_999_999),
  ultimo: z.number().int().min(1).max(99_999_999),
});
export type TalonarioCreateInput = z.input<typeof talonarioCreateSchema>;

const importeTalonSchema = z
  .number()
  .finite()
  .positive()
  .max(9_999_999_999.99)
  .refine(
    (n) => Math.abs(Math.round(n * 100) - n * 100) < 1e-6,
    'Como máximo dos decimales',
  );

/**
 * Emitir un talón (pago) o registrar uno recibido (cobro) contra un
 * vencimiento (`vencimientoId`) o contra varios del mismo tercero
 * (`vencimientos`, Fase 14: su suma cuadra con `importe`).
 */
export const talonCreateSchema = z
  .object({
    direccion: z.enum(DIRECCIONES_TALON),
    vencimientoId: z.string().uuid().optional(),
    vencimientos: z
      .array(
        z.object({
          vencimientoId: z.string().uuid(),
          importe: importeTalonSchema,
        }),
      )
      .min(1)
      .max(100)
      .optional(),
    importe: importeTalonSchema,
    fechaEmision: fecha,
    /** Fecha de pago del talón (diferido); sin ella, a la vista. */
    fechaVencimiento: fecha.nullish(),
    /** Emitido: talonario del que sale el número. */
    talonarioId: z.string().uuid().optional(),
    /** Recibido: cuenta donde se deposita y número del cheque del cliente. */
    bankAccountId: z.string().uuid().optional(),
    numero: z.string().trim().min(1).max(30).optional(),
    concepto: z.string().trim().max(240).nullish(),
  })
  .refine(
    (t) =>
      t.direccion === 'emitido'
        ? Boolean(t.talonarioId)
        : Boolean(t.bankAccountId && t.numero),
    {
      message:
        'Un talón emitido sale de un talonario; uno recibido lleva cuenta de depósito y número',
    },
  )
  .refine((t) => !t.fechaVencimiento || t.fechaVencimiento >= t.fechaEmision, {
    path: ['fechaVencimiento'],
    message: 'La fecha de pago no puede ser anterior a la emisión',
  })
  .refine((t) => Boolean(t.vencimientoId) !== Boolean(t.vencimientos), {
    path: ['vencimientos'],
    message: 'Indica un vencimiento (vencimientoId) o varios (vencimientos)',
  });
export type TalonCreateInput = z.input<typeof talonCreateSchema>;

/** Talones emitidos para el soporte de impresión / remesa (misma cuenta). */
export const soporteTalonesQuerySchema = z.object({
  ids: z
    .string()
    .transform((s) =>
      s
        .split(',')
        .map((x) => x.trim())
        .filter(Boolean),
    )
    .pipe(z.array(z.string().uuid()).min(1).max(200)),
});
export type SoporteTalonesQuery = z.infer<typeof soporteTalonesQuerySchema>;

export interface SoporteTalonesDto extends SoporteTalonesContenido {
  bankAccountId: string;
  /** SHA-256 del CSV: identifica el soporte (mismo contenido → misma huella). */
  huella: string;
}

/** Vencimiento que liquida un talón (uno o varios, Fase 14). */
export interface TalonVencimientoDto {
  vencimientoId: string;
  invoiceNumber: string;
  vencimiento: string;
  importe: number;
  liquidacionId: string;
  estadoLiquidacion: 'vigente' | 'anulada';
}

export const talonAccionSchema = z.object({
  accion: z.enum(['entregar', 'cobrar', 'anular', 'detener', 'devolver']),
  fecha,
  motivo: motivo.optional(),
});
export type TalonAccionInput = z.input<typeof talonAccionSchema>;

export const talonesQuerySchema = z.object({
  direccion: z.enum(DIRECCIONES_TALON).optional(),
  estado: z.enum(ESTADOS_TALON).optional(),
  bankAccountId: z.string().uuid().optional(),
  contactId: z.string().uuid().optional(),
});
export type TalonesQuery = z.infer<typeof talonesQuerySchema>;

export interface TalonarioDto {
  id: string;
  bankAccountId: string;
  bankAccountName: string;
  prefijo: string;
  primero: number;
  ultimo: number;
  siguiente: number;
  disponibles: number;
  estado: EstadoTalonario;
  version: number;
}

export interface TalonDto {
  id: string;
  direccion: DireccionTalon;
  numero: string;
  talonarioId: string | null;
  bankAccountId: string;
  contactId: string;
  contactName: string;
  vencimientoId: string;
  invoiceNumber: string;
  importe: number;
  fechaEmision: string;
  fechaVencimiento: string | null;
  fechaEntrega: string | null;
  fechaCobro: string | null;
  fechaBaja: string | null;
  estado: EstadoTalon;
  motivo: string | null;
  concepto: string | null;
  liquidacionId: string | null;
  asientoCompensacionId: string | null;
  /** Vencimientos que liquida (uno o varios). */
  vencimientos: TalonVencimientoDto[];
  version: number;
  /** Marca de impresión o soporte bancario (Fase 25, 0089). */
  impresoEl?: string | null;
  impresiones?: number;
  soporteImpresion?: 'impresion' | 'banco' | null;
  referenciaSoporte?: string | null;
}
