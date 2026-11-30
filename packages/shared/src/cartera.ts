/**
 * Cartera de clientes y proveedores (subledgers AR / AP): partidas abiertas
 * por tercero y documento, antigüedad de saldos por tramos, imputación de
 * cobros, pagos y anticipos, compensación cobro ↔ pago y conciliación por
 * tercero frente al mayor. Al estilo de SAP FI-AR / FI-AP (FBL5N / FBL1N,
 * F-32 / F-44) y Oracle Receivables / Payables.
 *
 * Funciones puras en céntimos `BigInt`, sin base de datos y sin reloj: la
 * fecha de corte entra siempre como parámetro.
 */

import { z } from 'zod';
import { fromCents, sumCents, toCents } from './dinero';

type Importe = string | number;

/* ───────────────────────────── catálogos ───────────────────────────── */

export const TIPOS_CARTERA = ['clientes', 'proveedores'] as const;
export type TipoCartera = (typeof TIPOS_CARTERA)[number];

/** Dirección del vencimiento de cada cartera. */
export const DIRECCION_CARTERA: Record<TipoCartera, 'cobro' | 'pago'> = {
  clientes: 'cobro',
  proveedores: 'pago',
};

export const TRAMOS_ANTIGUEDAD = [
  'al_corriente',
  'd1_30',
  'd31_60',
  'd61_90',
  'mas_90',
] as const;
export type TramoAntiguedad = (typeof TRAMOS_ANTIGUEDAD)[number];

export const TRAMO_ANTIGUEDAD_LABELS: Record<TramoAntiguedad, string> = {
  al_corriente: 'Al corriente',
  d1_30: '1–30 días',
  d31_60: '31–60 días',
  d61_90: '61–90 días',
  mas_90: 'Más de 90 días',
};

/** Origen de una liquidación: caja (tesorería) o no monetaria. */
export const ORIGENES_LIQUIDACION = [
  'tesoreria',
  'anticipo',
  'compensacion',
] as const;
export type OrigenLiquidacion = (typeof ORIGENES_LIQUIDACION)[number];

export const ESTADOS_DOCUMENTO_CARTERA = ['vigente', 'anulado'] as const;
export type EstadoDocumentoCartera = (typeof ESTADOS_DOCUMENTO_CARTERA)[number];

/** Anticipo o compensación: solo se anula (terminal). */
export const DOCUMENTO_CARTERA_TRANSITIONS: Record<
  EstadoDocumentoCartera,
  readonly EstadoDocumentoCartera[]
> = { vigente: ['anulado'], anulado: [] };

/* ───────────────────────────── reglas ───────────────────────────── */

/** Días entre dos fechas ISO (b − a), sin zonas horarias. */
export function diasEntre(a: string, b: string): number {
  const ms = Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`);
  return Math.round(ms / 86_400_000);
}

/** Tramo de antigüedad según los días vencidos (≤ 0: al corriente). */
export function tramoAntiguedad(diasVencido: number): TramoAntiguedad {
  if (diasVencido <= 0) return 'al_corriente';
  if (diasVencido <= 30) return 'd1_30';
  if (diasVencido <= 60) return 'd31_60';
  if (diasVencido <= 90) return 'd61_90';
  return 'mas_90';
}

export interface PartidaEntrada {
  id: string;
  contactId: string;
  contactName: string;
  invoiceId: string;
  invoiceNumber: string;
  kind: 'ordinario' | 'retencion';
  vencimiento: string;
  importe: Importe;
  /** Liquidado vigente hasta la fecha de corte (caja, anticipos y compensaciones). */
  liquidado: Importe;
}

export interface PartidaAbiertaDto {
  id: string;
  contactId: string;
  contactName: string;
  invoiceId: string;
  invoiceNumber: string;
  kind: 'ordinario' | 'retencion';
  vencimiento: string;
  importe: number;
  liquidado: number;
  pendiente: number;
  diasVencido: number;
  tramo: TramoAntiguedad;
}

/**
 * Partidas abiertas a la fecha: pendiente = importe − liquidado ≠ 0 (los
 * saldos de signo contrario —abonos, sobrecobros— se conservan). Orden:
 * tercero, vencimiento y documento.
 */
export function partidasAbiertas(
  partidas: readonly PartidaEntrada[],
  fecha: string,
): PartidaAbiertaDto[] {
  return partidas
    .map((p) => {
      const pendiente = toCents(p.importe) - toCents(p.liquidado);
      const diasVencido = diasEntre(p.vencimiento, fecha);
      return {
        id: p.id,
        contactId: p.contactId,
        contactName: p.contactName,
        invoiceId: p.invoiceId,
        invoiceNumber: p.invoiceNumber,
        kind: p.kind,
        vencimiento: p.vencimiento,
        importe: fromCents(toCents(p.importe)),
        liquidado: fromCents(toCents(p.liquidado)),
        pendiente: fromCents(pendiente),
        diasVencido,
        tramo: tramoAntiguedad(diasVencido),
        _p: pendiente,
      };
    })
    .filter((p) => p._p !== 0n)
    .sort(
      (a, b) =>
        a.contactName.localeCompare(b.contactName) ||
        a.contactId.localeCompare(b.contactId) ||
        a.vencimiento.localeCompare(b.vencimiento) ||
        a.invoiceNumber.localeCompare(b.invoiceNumber) ||
        a.id.localeCompare(b.id),
    )
    .map(({ _p, ...p }) => p);
}

export type ImportesPorTramo = Record<TramoAntiguedad, number>;

export interface AntiguedadTerceroDto {
  contactId: string;
  contactName: string;
  tramos: ImportesPorTramo;
  /** Retención de garantía pendiente (incluida en los tramos por su liberación). */
  retencion: number;
  vencido: number;
  total: number;
  partidas: number;
}

export interface AntiguedadDto {
  tipo: TipoCartera;
  fecha: string;
  terceros: AntiguedadTerceroDto[];
  totales: Omit<AntiguedadTerceroDto, 'contactId' | 'contactName'>;
}

const tramosCero = (): Record<TramoAntiguedad, bigint> => ({
  al_corriente: 0n,
  d1_30: 0n,
  d31_60: 0n,
  d61_90: 0n,
  mas_90: 0n,
});

/**
 * Antigüedad de saldos por tercero y tramo, en céntimos exactos: la suma de
 * los tramos de cada tercero es su total y la de los terceros, el total
 * general (lo comprueba un test).
 */
export function antiguedadSaldos(
  tipo: TipoCartera,
  fecha: string,
  partidas: readonly PartidaAbiertaDto[],
): AntiguedadDto {
  const porTercero = new Map<
    string,
    {
      contactName: string;
      tramos: Record<TramoAntiguedad, bigint>;
      retencion: bigint;
      partidas: number;
    }
  >();
  for (const p of partidas) {
    const t = porTercero.get(p.contactId) ?? {
      contactName: p.contactName,
      tramos: tramosCero(),
      retencion: 0n,
      partidas: 0,
    };
    const c = toCents(p.pendiente);
    t.tramos[p.tramo] += c;
    if (p.kind === 'retencion') t.retencion += c;
    t.partidas += 1;
    porTercero.set(p.contactId, t);
  }
  const salida = (
    tr: Record<TramoAntiguedad, bigint>,
    retencion: bigint,
    n: number,
  ) => {
    const total = sumCents(TRAMOS_ANTIGUEDAD.map((k) => tr[k]));
    return {
      tramos: Object.fromEntries(
        TRAMOS_ANTIGUEDAD.map((k) => [k, fromCents(tr[k])]),
      ) as ImportesPorTramo,
      retencion: fromCents(retencion),
      vencido: fromCents(total - tr.al_corriente),
      total: fromCents(total),
      partidas: n,
    };
  };
  const terceros = [...porTercero.entries()]
    .map(([contactId, t]) => ({
      contactId,
      contactName: t.contactName,
      ...salida(t.tramos, t.retencion, t.partidas),
    }))
    .sort(
      (a, b) =>
        a.contactName.localeCompare(b.contactName) ||
        a.contactId.localeCompare(b.contactId),
    );
  const tot = tramosCero();
  let ret = 0n;
  let n = 0;
  for (const t of porTercero.values()) {
    for (const k of TRAMOS_ANTIGUEDAD) tot[k] += t.tramos[k];
    ret += t.retencion;
    n += t.partidas;
  }
  return { tipo, fecha, terceros, totales: salida(tot, ret, n) };
}

export class ErrorCartera extends Error {
  constructor(
    readonly codigo:
      | 'AR_AP_ALLOCATION_INVALID'
      | 'AR_AP_ALLOCATION_EXCEEDS_ITEM'
      | 'AR_AP_ALLOCATION_EXCEEDS_AVAILABLE'
      | 'AR_AP_ITEM_NOT_OPEN'
      | 'AR_AP_ITEM_NOT_FOUND'
      | 'AR_AP_NETTING_UNBALANCED',
    message: string,
  ) {
    super(message);
    this.name = 'ErrorCartera';
  }
}

export interface PartidaImputable {
  id: string;
  vencimiento: string;
  /** Pendiente actual (positivo para imputar). */
  pendiente: Importe;
}

export interface Imputacion {
  vencimientoId: string;
  importe: number;
}

/**
 * Imputa un importe disponible (cobro, pago, anticipo o compensación) a
 * partidas abiertas. Con `explicitas`, valida cada una (partida conocida y
 * abierta, importe > 0 sin superar su pendiente, sin repetir) y que el total
 * no supere el disponible. Sin ellas, reparte por antigüedad (vencimiento
 * más antiguo primero, como la compensación automática de SAP F.13) hasta
 * agotar el disponible. Nunca deja una partida con signo contrario.
 */
export function imputarPartidas(x: {
  disponible: Importe;
  partidas: readonly PartidaImputable[];
  explicitas?: readonly { vencimientoId: string; importe: Importe }[];
}): Imputacion[] {
  const disponible = toCents(x.disponible);
  if (disponible <= 0n) {
    throw new ErrorCartera(
      'AR_AP_ALLOCATION_INVALID',
      'El importe a imputar debe ser mayor que cero',
    );
  }
  const porId = new Map(x.partidas.map((p) => [p.id, p]));
  if (x.explicitas && x.explicitas.length > 0) {
    const vistos = new Set<string>();
    let total = 0n;
    const out: Imputacion[] = [];
    for (const e of x.explicitas) {
      const p = porId.get(e.vencimientoId);
      if (!p) {
        throw new ErrorCartera(
          'AR_AP_ITEM_NOT_FOUND',
          `La partida ${e.vencimientoId} no es de este tercero o no está abierta`,
        );
      }
      if (vistos.has(e.vencimientoId)) {
        throw new ErrorCartera(
          'AR_AP_ALLOCATION_INVALID',
          'Una partida no se imputa dos veces en la misma operación',
        );
      }
      vistos.add(e.vencimientoId);
      const c = toCents(e.importe);
      const pend = toCents(p.pendiente);
      if (pend <= 0n) {
        throw new ErrorCartera(
          'AR_AP_ITEM_NOT_OPEN',
          'La partida no tiene pendiente que saldar',
        );
      }
      if (c <= 0n) {
        throw new ErrorCartera(
          'AR_AP_ALLOCATION_INVALID',
          'Cada imputación debe ser mayor que cero',
        );
      }
      if (c > pend) {
        throw new ErrorCartera(
          'AR_AP_ALLOCATION_EXCEEDS_ITEM',
          `La imputación (${fromCents(c)}) supera el pendiente de la partida (${fromCents(pend)})`,
        );
      }
      total += c;
      out.push({ vencimientoId: e.vencimientoId, importe: fromCents(c) });
    }
    if (total > disponible) {
      throw new ErrorCartera(
        'AR_AP_ALLOCATION_EXCEEDS_AVAILABLE',
        `Se imputan ${fromCents(total)} y solo hay ${fromCents(disponible)} disponibles`,
      );
    }
    return out;
  }
  let resto = disponible;
  const out: Imputacion[] = [];
  const ordenadas = [...x.partidas]
    .filter((p) => toCents(p.pendiente) > 0n)
    .sort(
      (a, b) =>
        a.vencimiento.localeCompare(b.vencimiento) || a.id.localeCompare(b.id),
    );
  for (const p of ordenadas) {
    if (resto === 0n) break;
    const c = toCents(p.pendiente) < resto ? toCents(p.pendiente) : resto;
    out.push({ vencimientoId: p.id, importe: fromCents(c) });
    resto -= c;
  }
  if (out.length === 0) {
    throw new ErrorCartera(
      'AR_AP_ITEM_NOT_OPEN',
      'No hay partidas abiertas a las que imputar',
    );
  }
  return out;
}

/**
 * Plan de una compensación cobro ↔ pago de un mismo tercero (cliente y
 * proveedor a la vez): el importe es el indicado o, por defecto, el menor de
 * los dos pendientes; cada lado se imputa por antigüedad (o explícitamente) y
 * ambos lados suman exactamente el importe compensado.
 */
export function planCompensacion(x: {
  importe?: Importe | null;
  cobros: readonly PartidaImputable[];
  pagos: readonly PartidaImputable[];
  explicitasCobros?: readonly { vencimientoId: string; importe: Importe }[];
  explicitasPagos?: readonly { vencimientoId: string; importe: Importe }[];
}): { importe: number; cobros: Imputacion[]; pagos: Imputacion[] } {
  const total = (ps: readonly PartidaImputable[]) =>
    sumCents(ps.map((p) => toCents(p.pendiente)).filter((c) => c > 0n));
  const maximo = (() => {
    const a = total(x.cobros);
    const b = total(x.pagos);
    return a < b ? a : b;
  })();
  if (maximo <= 0n) {
    throw new ErrorCartera(
      'AR_AP_ITEM_NOT_OPEN',
      'El tercero no tiene a la vez partidas a cobrar y a pagar abiertas',
    );
  }
  const importe =
    x.importe === undefined || x.importe === null ? maximo : toCents(x.importe);
  if (importe <= 0n) {
    throw new ErrorCartera(
      'AR_AP_ALLOCATION_INVALID',
      'El importe a compensar debe ser mayor que cero',
    );
  }
  if (importe > maximo) {
    throw new ErrorCartera(
      'AR_AP_ALLOCATION_EXCEEDS_AVAILABLE',
      `Como máximo se compensan ${fromCents(maximo)} (el menor de los dos pendientes)`,
    );
  }
  const lado = (
    partidas: readonly PartidaImputable[],
    explicitas?: readonly { vencimientoId: string; importe: Importe }[],
  ) => {
    const imp = imputarPartidas({
      disponible: fromCents(importe),
      partidas,
      explicitas,
    });
    const suma = sumCents(imp.map((i) => toCents(i.importe)));
    if (suma !== importe) {
      throw new ErrorCartera(
        'AR_AP_NETTING_UNBALANCED',
        `Un lado de la compensación suma ${fromCents(suma)} y se compensan ${fromCents(importe)}`,
      );
    }
    return imp;
  };
  return {
    importe: fromCents(importe),
    cobros: lado(x.cobros, x.explicitasCobros),
    pagos: lado(x.pagos, x.explicitasPagos),
  };
}

export interface ConciliacionTerceroDto {
  /** null = apuntes del mayor sin tercero (manuales). */
  contactId: string | null;
  contactName: string;
  /** Auxiliar: partidas abiertas ordinarias + retenciones − anticipos pendientes. */
  ordinario: number;
  retencion: number;
  anticipos: number;
  auxiliar: number;
  mayor: number;
  diferencia: number;
  cuadra: boolean;
}

/**
 * Conciliación auxiliar ↔ mayor por tercero (SAP FBL5N/FBL1N frente a FAGLB03
 * por partner; Oracle Receivables/Payables to GL reconciliation). El auxiliar
 * neto es ordinario + retención − anticipos pendientes de aplicar (en la
 * orientación de la cartera: deudor en clientes, acreedor en proveedores); el
 * mayor, el saldo de 430x/438x (o 400x/407x) con ese tercero en la línea.
 * Los apuntes sin tercero quedan en una fila propia, que solo cuadra a cero.
 */
export function conciliarTerceros(
  auxiliar: readonly {
    contactId: string;
    contactName: string;
    ordinario: Importe;
    retencion: Importe;
    anticipos: Importe;
  }[],
  mayor: readonly {
    contactId: string | null;
    contactName?: string;
    saldo: Importe;
  }[],
): { terceros: ConciliacionTerceroDto[]; cuadra: boolean; descuadres: number } {
  const filas = new Map<
    string,
    {
      contactId: string | null;
      contactName: string;
      ord: bigint;
      ret: bigint;
      ant: bigint;
      mayor: bigint;
    }
  >();
  const clave = (id: string | null) => id ?? '∅';
  for (const a of auxiliar) {
    const f = filas.get(clave(a.contactId)) ?? {
      contactId: a.contactId,
      contactName: a.contactName,
      ord: 0n,
      ret: 0n,
      ant: 0n,
      mayor: 0n,
    };
    f.ord += toCents(a.ordinario);
    f.ret += toCents(a.retencion);
    f.ant += toCents(a.anticipos);
    filas.set(clave(a.contactId), f);
  }
  for (const m of mayor) {
    const f = filas.get(clave(m.contactId)) ?? {
      contactId: m.contactId,
      contactName:
        m.contactId === null
          ? 'Sin tercero (apuntes manuales)'
          : (m.contactName ?? ''),
      ord: 0n,
      ret: 0n,
      ant: 0n,
      mayor: 0n,
    };
    f.mayor += toCents(m.saldo);
    filas.set(clave(m.contactId), f);
  }
  const terceros = [...filas.values()]
    .map((f) => {
      const aux = f.ord + f.ret - f.ant;
      return {
        contactId: f.contactId,
        contactName: f.contactName,
        ordinario: fromCents(f.ord),
        retencion: fromCents(f.ret),
        anticipos: fromCents(f.ant),
        auxiliar: fromCents(aux),
        mayor: fromCents(f.mayor),
        diferencia: fromCents(f.mayor - aux),
        cuadra: f.mayor === aux,
      };
    })
    .filter((t) => t.contactId !== null || t.mayor !== 0 || t.auxiliar !== 0)
    .sort((a, b) =>
      a.contactId === null
        ? 1
        : b.contactId === null
          ? -1
          : a.contactName.localeCompare(b.contactName) ||
            a.contactId.localeCompare(b.contactId),
    );
  const descuadres = terceros.filter((t) => !t.cuadra).length;
  return { terceros, cuadra: descuadres === 0, descuadres };
}

/* ─────────────── detalle de cobros y pagos en el EFE ───────────────
 * El EFE indirecto cuadra con la variación de 57x por partida doble. Este
 * detalle reparte esa misma variación según el origen de cada apunte de
 * tesorería (cobros de clientes y anticipos recibidos, pagos a proveedores y
 * anticipos entregados, otros), de modo que la suma es exactamente la
 * variación de 57x por construcción.
 */

export interface CobrosPagosEfe {
  cobrosClientes: number;
  pagosProveedores: number;
  otros: number;
  total: number;
  /** total = variación de 57x del EFE. */
  cuadra: boolean;
}

export function cobrosPagosEfe(
  filas: readonly {
    origen: string;
    tipo: 'cobro' | 'pago' | null;
    importe: Importe;
  }[],
  variacionEfectivo: Importe,
): CobrosPagosEfe {
  let cobros = 0n;
  let pagos = 0n;
  let total = 0n;
  for (const f of filas) {
    const c = toCents(f.importe);
    total += c;
    if (
      f.origen === 'cobro' ||
      (f.origen === 'anticipo' && f.tipo === 'cobro')
    ) {
      cobros += c;
    } else if (
      f.origen === 'pago' ||
      (f.origen === 'anticipo' && f.tipo === 'pago')
    ) {
      pagos += c;
    }
  }
  return {
    cobrosClientes: fromCents(cobros),
    pagosProveedores: fromCents(pagos),
    otros: fromCents(total - cobros - pagos),
    total: fromCents(total),
    cuadra: total === toCents(variacionEfectivo),
  };
}

/* ───────────────────────────── contratos ───────────────────────────── */

const fecha = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'Formato esperado: AAAA-MM-DD');
const importe = z
  .number()
  .finite()
  .max(9_999_999_999.99)
  .refine(
    (n) => Math.abs(Math.round(n * 100) - n * 100) < 1e-6,
    'Como máximo dos decimales',
  );
const importePositivo = importe.refine((n) => n > 0, 'Debe ser mayor que cero');
const imputacion = z.object({
  vencimientoId: z.string().uuid(),
  importe: importePositivo,
});
const motivo = z.string().trim().min(3).max(240);

export const carteraQuerySchema = z.object({
  tipo: z.enum(TIPOS_CARTERA),
  fecha: fecha.optional(),
  contactId: z.string().uuid().optional(),
  projectId: z.string().uuid().optional(),
  soloVencidas: z
    .enum(['true', 'false'])
    .transform((v) => v === 'true')
    .optional(),
});
export type CarteraQuery = z.infer<typeof carteraQuerySchema>;

export const conciliacionCarteraQuerySchema = z.object({
  tipo: z.enum(TIPOS_CARTERA),
  fecha: fecha.optional(),
});
export type ConciliacionCarteraQuery = z.infer<
  typeof conciliacionCarteraQuerySchema
>;

export const anticipoCreateSchema = z.object({
  tipo: z.enum(TIPOS_CARTERA),
  contactId: z.string().uuid(),
  projectId: z.string().uuid().nullish(),
  importe: importePositivo,
  fecha,
  bankAccountId: z.string().uuid().nullish(),
  referencia: z.string().trim().max(80).nullish(),
  notas: z.string().trim().max(2000).nullish(),
});
export type AnticipoCreateInput = z.input<typeof anticipoCreateSchema>;

export const anticipoAplicarSchema = z.object({
  fecha,
  /** Sin imputaciones: por antigüedad hasta agotar el anticipo. */
  imputaciones: z.array(imputacion).max(200).optional(),
  importe: importePositivo.optional(),
});
export type AnticipoAplicarInput = z.input<typeof anticipoAplicarSchema>;

export const anticiposQuerySchema = z.object({
  tipo: z.enum(TIPOS_CARTERA).optional(),
  contactId: z.string().uuid().optional(),
  estado: z.enum(ESTADOS_DOCUMENTO_CARTERA).optional(),
});
export type AnticiposQuery = z.infer<typeof anticiposQuerySchema>;

export const compensacionCreateSchema = z.object({
  contactId: z.string().uuid(),
  fecha,
  /** Por defecto, el menor de los pendientes a cobrar y a pagar. */
  importe: importePositivo.optional(),
  cobros: z.array(imputacion).max(200).optional(),
  pagos: z.array(imputacion).max(200).optional(),
  notas: z.string().trim().max(2000).nullish(),
});
export type CompensacionCreateInput = z.input<typeof compensacionCreateSchema>;

export const documentoCarteraAnularSchema = z.object({ motivo });
export type DocumentoCarteraAnularInput = z.input<
  typeof documentoCarteraAnularSchema
>;

export interface AnticipoDto {
  id: string;
  tipo: TipoCartera;
  contactId: string;
  contactName: string;
  projectId: string | null;
  fecha: string;
  importe: number;
  aplicado: number;
  disponible: number;
  estado: EstadoDocumentoCartera;
  referencia: string | null;
  asientoId: string | null;
  contraAsientoId: string | null;
  motivoAnulacion: string | null;
  aplicaciones: {
    liquidacionId: string;
    vencimientoId: string;
    invoiceNumber: string;
    fecha: string;
    importe: number;
    estado: 'vigente' | 'anulada';
  }[];
  version: number;
}

export interface CompensacionDto {
  id: string;
  contactId: string;
  contactName: string;
  fecha: string;
  importe: number;
  estado: EstadoDocumentoCartera;
  notas: string | null;
  motivoAnulacion: string | null;
  lineas: {
    liquidacionId: string;
    vencimientoId: string;
    direccion: 'cobro' | 'pago';
    invoiceNumber: string;
    importe: number;
    estado: 'vigente' | 'anulada';
  }[];
  version: number;
}

export interface PartidasCarteraDto {
  tipo: TipoCartera;
  fecha: string;
  partidas: PartidaAbiertaDto[];
  total: number;
}

export interface ConciliacionCarteraDto {
  tipo: TipoCartera;
  fecha: string;
  cuentas: string;
  terceros: ConciliacionTerceroDto[];
  cuadra: boolean;
  descuadres: number;
}

/* ─────────────── Fase 12: retenciones como partidas abiertas ───────────────
 * Las retenciones de garantía (vencimientos `retencion`: 4301 clientes,
 * 4001 proveedores y subcontratas) ya son partidas de la cartera; aquí se
 * clasifican por estado sin duplicar importes: la vista de retenciones es un
 * subconjunto de las partidas, con la liberación del Project System.
 */

export const ESTADOS_RETENCION = [
  'en_garantia',
  'vencida',
  'liberada',
  'sustituida_aval',
  'liquidada',
] as const;
export type EstadoRetencion = (typeof ESTADOS_RETENCION)[number];

export const ESTADO_RETENCION_LABELS: Record<EstadoRetencion, string> = {
  en_garantia: 'En plazo de garantía',
  vencida: 'Garantía vencida (exigible)',
  liberada: 'Liberada por hito',
  sustituida_aval: 'Sustituida por aval',
  liquidada: 'Liquidada',
};

/**
 * Estado de una retención a la fecha. Una liberación vigente (por hito o por
 * aval) prevalece sobre el plazo: la retención es exigible aunque la
 * garantía no haya vencido. Liquidada si no queda pendiente.
 */
export function estadoRetencion(p: {
  pendiente: Importe;
  vencimiento: string;
  fecha: string;
  liberacion: 'hito' | 'aval' | null;
}): EstadoRetencion {
  if (toCents(p.pendiente) === 0n) return 'liquidada';
  if (p.liberacion === 'aval') return 'sustituida_aval';
  if (p.liberacion === 'hito') return 'liberada';
  return p.vencimiento <= p.fecha ? 'vencida' : 'en_garantia';
}

export interface RetencionCarteraDto {
  id: string;
  contactId: string;
  contactName: string;
  invoiceId: string;
  invoiceNumber: string;
  projectId: string | null;
  projectCode: string | null;
  vencimiento: string;
  /** Vencimiento de la garantía antes de la liberación (si la hay). */
  vencimientoOriginal: string;
  importe: number;
  liquidado: number;
  pendiente: number;
  estado: EstadoRetencion;
  /** Exigible a la fecha: vencida, liberada o sustituida. */
  exigible: boolean;
  diasVencido: number;
  tramo: TramoAntiguedad;
  liberacion: {
    releaseId: string;
    tipo: 'hito' | 'aval';
    fecha: string;
    avalId: string | null;
  } | null;
}

export interface RetencionesCarteraDto {
  tipo: TipoCartera;
  fecha: string;
  cuenta: '4301' | '4001';
  retenciones: RetencionCarteraDto[];
  /** Pendiente por estado (la suma es `total`). */
  porEstado: Record<EstadoRetencion, number>;
  exigible: number;
  noExigible: number;
  /** Igual al pendiente `retencion` de las partidas abiertas. */
  total: number;
}

/** Totales por estado de las retenciones, exactos en céntimos. */
export function resumenRetenciones(
  rs: readonly { estado: EstadoRetencion; pendiente: Importe }[],
): Pick<
  RetencionesCarteraDto,
  'porEstado' | 'exigible' | 'noExigible' | 'total'
> {
  const por: Record<EstadoRetencion, bigint> = {
    en_garantia: 0n,
    vencida: 0n,
    liberada: 0n,
    sustituida_aval: 0n,
    liquidada: 0n,
  };
  for (const r of rs) por[r.estado] += toCents(r.pendiente);
  const exigible = por.vencida + por.liberada + por.sustituida_aval;
  return {
    porEstado: Object.fromEntries(
      ESTADOS_RETENCION.map((e) => [e, fromCents(por[e])]),
    ) as Record<EstadoRetencion, number>,
    exigible: fromCents(exigible),
    noExigible: fromCents(por.en_garantia),
    total: fromCents(sumCents(Object.values(por))),
  };
}

export const retencionesCarteraQuerySchema = z.object({
  tipo: z.enum(TIPOS_CARTERA),
  fecha: fecha.optional(),
  contactId: z.string().uuid().optional(),
  projectId: z.string().uuid().optional(),
  estado: z.enum(ESTADOS_RETENCION).optional(),
  incluirLiquidadas: z
    .enum(['true', 'false'])
    .transform((v) => v === 'true')
    .optional(),
});
export type RetencionesCarteraQuery = z.infer<
  typeof retencionesCarteraQuerySchema
>;

/* ─────────────── Fase 12: conciliación por tercero y factura ───────────────
 * SAP FBL5N/FBL1N con conciliación auxiliar ↔ mayor por documento: cada
 * apunte de 430x/400x (incluidas 4301/4001) se atribuye a su factura por el
 * origen del asiento (la factura o la liquidación de uno de sus vencimientos,
 * y los contra-asientos al documento anulado). Lo no atribuible (saldos de
 * apertura, asientos manuales, 4309) queda «sin documento» por tercero, de
 * modo que la suma por tercero cuadra con la conciliación por tercero.
 */

export interface DocumentoConciliacionEntrada {
  invoiceId: string;
  invoiceNumber: string;
  contactId: string;
  contactName: string;
  fecha: string;
  vencimientos: readonly {
    kind: 'ordinario' | 'retencion';
    importe: Importe;
    /** Liquidado vigente a la fecha, por origen. */
    tesoreria: Importe;
    anticipo: Importe;
    compensacion: Importe;
  }[];
}

export interface DocumentoConciliadoDto {
  invoiceId: string;
  invoiceNumber: string;
  contactId: string;
  contactName: string;
  fecha: string;
  /** Total de los vencimientos (ordinario + retención). */
  importe: number;
  retenido: number;
  cobradoPagado: number;
  anticiposAplicados: number;
  compensado: number;
  pendienteOrdinario: number;
  pendienteRetencion: number;
  /** Auxiliar: pendiente total del documento. */
  pendiente: number;
  /** Mayor: saldo atribuido al documento en 430x / 400x. */
  mayor: number;
  diferencia: number;
  cuadra: boolean;
}

export interface TerceroDocumentosDto {
  contactId: string | null;
  contactName: string;
  documentos: DocumentoConciliadoDto[];
  /** Saldo del mayor no atribuible a ninguna factura. */
  sinDocumento: number;
  auxiliar: number;
  mayor: number;
  diferencia: number;
  cuadra: boolean;
}

export interface ConciliacionDocumentosDto {
  tipo: TipoCartera;
  fecha: string;
  cuentas: string;
  terceros: TerceroDocumentosDto[];
  documentosDescuadrados: number;
  /** Solo documentos con pendiente o descuadre (salvo `incluirSaldados`). */
  totales: { auxiliar: number; mayor: number; diferencia: number };
  cuadra: boolean;
}

/**
 * Concilia documento a documento. El mayor llega por documento
 * (`invoiceId`) o sin documento (null) y por tercero; los saldos de signo
 * contrario se respetan. Pura, en céntimos exactos.
 */
export function conciliarDocumentos(p: {
  documentos: readonly DocumentoConciliacionEntrada[];
  mayor: readonly {
    invoiceId: string | null;
    contactId: string | null;
    contactName?: string;
    saldo: Importe;
  }[];
  incluirSaldados?: boolean;
}): Omit<ConciliacionDocumentosDto, 'tipo' | 'fecha' | 'cuentas'> {
  const mayorDoc = new Map<string, bigint>();
  const sinDoc = new Map<string, { nombre: string; v: bigint }>();
  const nombreTercero = new Map<string, string>();
  for (const d of p.documentos) nombreTercero.set(d.contactId, d.contactName);
  for (const m of p.mayor) {
    const v = toCents(m.saldo);
    if (m.invoiceId) {
      mayorDoc.set(m.invoiceId, (mayorDoc.get(m.invoiceId) ?? 0n) + v);
    } else {
      const k = m.contactId ?? '';
      const f = sinDoc.get(k) ?? {
        nombre: m.contactName ?? nombreTercero.get(k) ?? 'Sin tercero',
        v: 0n,
      };
      f.v += v;
      sinDoc.set(k, f);
    }
  }
  const terceros = new Map<
    string,
    {
      contactName: string;
      documentos: DocumentoConciliadoDto[];
      aux: bigint;
      may: bigint;
    }
  >();
  const tercero = (id: string, nombre: string) => {
    const t = terceros.get(id) ?? {
      contactName: nombre,
      documentos: [],
      aux: 0n,
      may: 0n,
    };
    terceros.set(id, t);
    return t;
  };
  let descuadrados = 0;
  for (const d of p.documentos) {
    let importe = 0n;
    let retenido = 0n;
    let tes = 0n;
    let ant = 0n;
    let comp = 0n;
    let pendOrd = 0n;
    let pendRet = 0n;
    for (const v of d.vencimientos) {
      const imp = toCents(v.importe);
      const liq =
        toCents(v.tesoreria) + toCents(v.anticipo) + toCents(v.compensacion);
      importe += imp;
      tes += toCents(v.tesoreria);
      ant += toCents(v.anticipo);
      comp += toCents(v.compensacion);
      if (v.kind === 'retencion') {
        retenido += imp;
        pendRet += imp - liq;
      } else pendOrd += imp - liq;
    }
    const pendiente = pendOrd + pendRet;
    const mayor = mayorDoc.get(d.invoiceId) ?? 0n;
    mayorDoc.delete(d.invoiceId);
    const dif = mayor - pendiente;
    const t = tercero(d.contactId, d.contactName);
    t.aux += pendiente;
    t.may += mayor;
    if (dif !== 0n) descuadrados += 1;
    if (!p.incluirSaldados && pendiente === 0n && dif === 0n) continue;
    t.documentos.push({
      invoiceId: d.invoiceId,
      invoiceNumber: d.invoiceNumber,
      contactId: d.contactId,
      contactName: d.contactName,
      fecha: d.fecha,
      importe: fromCents(importe),
      retenido: fromCents(retenido),
      cobradoPagado: fromCents(tes),
      anticiposAplicados: fromCents(ant),
      compensado: fromCents(comp),
      pendienteOrdinario: fromCents(pendOrd),
      pendienteRetencion: fromCents(pendRet),
      pendiente: fromCents(pendiente),
      mayor: fromCents(mayor),
      diferencia: fromCents(dif),
      cuadra: dif === 0n,
    });
  }
  // Apuntes atribuidos a facturas que no están en el auxiliar (anuladas,
  // borradas o fuera de alcance): también son mayor sin documento vivo.
  // Sin el tercero de la factura, se agregan como «sin documento» global.
  for (const [, v] of mayorDoc) {
    const f = sinDoc.get('') ?? { nombre: 'Sin tercero', v: 0n };
    f.v += v;
    sinDoc.set('', f);
  }
  for (const [k, f] of sinDoc) tercero(k, f.nombre);
  let tAux = 0n;
  let tMay = 0n;
  const lista: TerceroDocumentosDto[] = [...terceros.entries()]
    .map(([id, t]) => {
      const sd = sinDoc.get(id)?.v ?? 0n;
      const may = t.may + sd;
      tAux += t.aux;
      tMay += may;
      return {
        contactId: id === '' ? null : id,
        contactName: t.contactName,
        documentos: t.documentos.sort((a, b) =>
          a.fecha === b.fecha
            ? a.invoiceNumber.localeCompare(b.invoiceNumber)
            : a.fecha.localeCompare(b.fecha),
        ),
        sinDocumento: fromCents(sd),
        auxiliar: fromCents(t.aux),
        mayor: fromCents(may),
        diferencia: fromCents(may - t.aux),
        cuadra: may === t.aux,
      };
    })
    .filter(
      (t) =>
        p.incluirSaldados ||
        t.documentos.length > 0 ||
        t.sinDocumento !== 0 ||
        t.auxiliar !== 0 ||
        !t.cuadra,
    )
    .sort((a, b) => a.contactName.localeCompare(b.contactName));
  return {
    terceros: lista,
    documentosDescuadrados: descuadrados,
    totales: {
      auxiliar: fromCents(tAux),
      mayor: fromCents(tMay),
      diferencia: fromCents(tMay - tAux),
    },
    cuadra: tMay === tAux && descuadrados === 0,
  };
}

export const conciliacionDocumentosQuerySchema = z.object({
  tipo: z.enum(TIPOS_CARTERA),
  fecha: fecha.optional(),
  contactId: z.string().uuid().optional(),
  incluirSaldados: z
    .enum(['true', 'false'])
    .transform((v) => v === 'true')
    .optional(),
});
export type ConciliacionDocumentosQuery = z.infer<
  typeof conciliacionDocumentosQuerySchema
>;
