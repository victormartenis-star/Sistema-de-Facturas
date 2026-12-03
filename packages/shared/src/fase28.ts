import { z } from 'zod';
import { addDays, computeRetention, computeVatBreakdown } from './calculo';
import { centsToNumeric, fromCents, toCents } from './dinero';
import type { RectificationMotive } from './invoices';
import {
  PAYMENT_INSTRUMENTS,
  type MilestoneDirection,
  type PaymentInstrument,
} from './treasury';

/**
 * Fase 28 — Facturación electrónica (Facturae), registro fiscal SII /
 * VeriFactu con huella encadenada y cobros/pagos automatizados (equivalente a
 * SAP Document and Reporting Compliance + Cash Application y Oracle Fusion
 * E-Invoicing + Payables/Receivables automation).
 *
 * Reglas de negocio explícitas:
 *  1. Antes de emitir una e-factura se valida su estructura y sus importes
 *     en céntimos (`BigInt`): NIF con dígito de control, número ≤ 20
 *     caracteres, líneas, desglose de IVA por tipo, ISP, retención y total.
 *     Con errores no se genera (422 `EFACTURA_NO_VALIDA`).
 *  2. Una factura tiene como mucho una e-factura viva (`generada`,
 *     `enviada` o `aceptada`). Tras un rechazo o una anulación se emite otra.
 *  3. El registro fiscal VeriFactu se encadena por ORDEN DE REGISTRO (no por
 *     fecha de emisión): la huella SHA-256 (hexadecimal en mayúsculas) de
 *     cada registro incluye la del anterior. Nunca se recalcula ni se borra;
 *     un rechazo se corrige con un registro de subsanación que se encadena
 *     al final. El SII no lleva huella, pero sí estados y reintentos.
 *  4. Registrar no toca asientos, facturas ni períodos: es un libro aparte.
 *  5. La liquidación automática selecciona vencimientos vivos por dirección,
 *     medio, horizonte, importe máximo y obra, de forma determinista, y nunca
 *     liquida más que el saldo vivo (un reintento no duplica nada).
 *
 * Funciones puras, sin reloj (la fecha entra como parámetro) y sin Node: el
 * SHA-256 está implementado aquí para que API y web calculen lo mismo.
 */

const isoDate = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'Formato de fecha esperado: AAAA-MM-DD');

/* ────────────────────── códigos RFC 7807 ────────────────────── */

export const CODIGOS_ERROR_FASE28 = {
  EFACTURA_NO_VALIDA: 'EFACTURA_NO_VALIDA',
  EFACTURA_NO_ENCONTRADA: 'EFACTURA_NO_ENCONTRADA',
  EFACTURA_TRANSICION_INVALIDA: 'EFACTURA_TRANSICION_INVALIDA',
  REGISTRO_NO_ENCONTRADO: 'REGISTRO_FISCAL_NO_ENCONTRADO',
  REGISTRO_DUPLICADO: 'REGISTRO_FISCAL_DUPLICADO',
  REGISTRO_TRANSICION_INVALIDA: 'REGISTRO_FISCAL_TRANSICION_INVALIDA',
  REGISTRO_FACTURA_NO_EMITIDA: 'REGISTRO_FISCAL_FACTURA_NO_EMITIDA',
  REGISTRO_SISTEMA_INVALIDO: 'REGISTRO_FISCAL_SISTEMA_INVALIDO',
  REGISTRO_NIF_REQUERIDO: 'REGISTRO_FISCAL_NIF_REQUERIDO',
  REGISTRO_RECTIFICATIVA_SIN_MOTIVO: 'REGISTRO_FISCAL_RECTIFICATIVA_SIN_MOTIVO',
  REGISTRO_CADENA_ROTA: 'REGISTRO_FISCAL_CADENA_ROTA',
  LIQ_REGLA_NO_ENCONTRADA: 'LIQ_AUTO_REGLA_NO_ENCONTRADA',
  LIQ_REGLA_INACTIVA: 'LIQ_AUTO_REGLA_INACTIVA',
  LIQ_REGLA_DUPLICADA: 'LIQ_AUTO_REGLA_DUPLICADA',
  LIQ_YA_EJECUTADA: 'LIQ_AUTO_YA_EJECUTADA',
  LIQ_FECHA_FUTURA: 'LIQ_AUTO_FECHA_FUTURA',
  LIQ_EJECUCION_NO_ENCONTRADA: 'LIQ_AUTO_EJECUCION_NO_ENCONTRADA',
  LIQ_CUENTA_INVALIDA: 'LIQ_AUTO_CUENTA_INVALIDA',
} as const;

export interface IncidenciaFase28 {
  codigo: string;
  mensaje: string;
}

/* ────────────────────── NIF / NIE / CIF ────────────────────── */

const LETRAS_DNI = 'TRWAGMYFPDXBNJZSQVHLCKE';
const LETRAS_CONTROL_CIF = 'JABCDEFGHI';

/** Normaliza un NIF: mayúsculas, sin espacios, guiones ni prefijo `ES`. */
export function normalizarNif(nif: string): string {
  const limpio = nif.toUpperCase().replace(/[\s.-]/g, '');
  return limpio.startsWith('ES') && limpio.length === 11
    ? limpio.slice(2)
    : limpio;
}

/** Valida NIF (DNI), NIE o CIF español con su dígito o letra de control. */
export function nifValido(nif: string | null | undefined): boolean {
  if (!nif) return false;
  const n = normalizarNif(nif);
  if (/^\d{8}[A-Z]$/.test(n)) {
    return LETRAS_DNI[Number(n.slice(0, 8)) % 23] === n[8];
  }
  if (/^[XYZ]\d{7}[A-Z]$/.test(n)) {
    const num = `${'XYZ'.indexOf(n[0]!)}${n.slice(1, 8)}`;
    return LETRAS_DNI[Number(num) % 23] === n[8];
  }
  if (/^[ABCDEFGHJNPQRSUVW]\d{7}[0-9A-J]$/.test(n)) {
    const d = n.slice(1, 8).split('').map(Number);
    let suma = 0;
    d.forEach((x, i) => {
      if (i % 2 === 1) suma += x;
      else {
        const doble = x * 2;
        suma += Math.floor(doble / 10) + (doble % 10);
      }
    });
    const control = (10 - (suma % 10)) % 10;
    const ultimo = n[8]!;
    const letra = LETRAS_CONTROL_CIF[control]!;
    if ('PQRSNW'.includes(n[0]!)) return ultimo === letra;
    if ('ABEH'.includes(n[0]!)) return ultimo === String(control);
    return ultimo === String(control) || ultimo === letra;
  }
  return false;
}

/* ────────────────────── e-factura: validación ────────────────────── */

export const ESTADOS_EFACTURA = [
  'generada',
  'enviada',
  'aceptada',
  'rechazada',
  'anulada',
] as const;
export type EstadoEFactura = (typeof ESTADOS_EFACTURA)[number];

export const ESTADO_EFACTURA_LABELS: Record<EstadoEFactura, string> = {
  generada: 'Generada',
  enviada: 'Enviada',
  aceptada: 'Aceptada',
  rechazada: 'Rechazada',
  anulada: 'Anulada',
};

/** Estados en los que una e-factura impide generar otra para la misma factura. */
export const ESTADOS_EFACTURA_VIVOS: readonly EstadoEFactura[] = [
  'generada',
  'enviada',
  'aceptada',
];

const TRANSICIONES_EFACTURA: Record<EstadoEFactura, readonly EstadoEFactura[]> =
  {
    generada: ['enviada', 'anulada'],
    enviada: ['aceptada', 'rechazada'],
    aceptada: [],
    rechazada: [],
    anulada: [],
  };

export function puedeTransitarEFactura(
  desde: EstadoEFactura,
  hacia: EstadoEFactura,
): boolean {
  return TRANSICIONES_EFACTURA[desde].includes(hacia);
}

export const CANALES_EFACTURA = ['face', 'email', 'portal', 'otro'] as const;
export type CanalEFactura = (typeof CANALES_EFACTURA)[number];

export const CANAL_EFACTURA_LABELS: Record<CanalEFactura, string> = {
  face: 'FACe (AAPP)',
  email: 'Correo electrónico',
  portal: 'Portal del cliente',
  otro: 'Otro',
};

export const FORMATO_EFACTURA = 'facturae_3_2_2' as const;

/** Estados de factura que ya están emitidos (admiten e-factura y registro). */
export const ESTADOS_FACTURA_EMITIDA = [
  'aprobada',
  'pagada',
  'rectificada',
] as const;

export interface EntradaValidacionEFactura {
  kind: 'venta' | 'compra';
  status: string;
  invoiceNumber: string;
  issueDate: string;
  /** Fecha de hoy (AAAA-MM-DD): la validación no lee el reloj. */
  hoy: string;
  emisor: { nif: string | null; nombre: string };
  receptor: { nif: string | null; nombre: string };
  lineas: readonly {
    descripcion: string;
    base: string | number;
    vatPct: string | number;
  }[];
  isp: boolean;
  base: string | number;
  cuota: string | number;
  total: string | number;
  retencionPct: string | number;
  retencion: string | number;
  rectificativa: null | { reasonCode: string | null; tipo: string | null };
  firmaConfigurada: boolean;
  direccionEstructurada: boolean;
}

export interface ResultadoValidacionEFactura {
  valida: boolean;
  errores: IncidenciaFase28[];
  avisos: IncidenciaFase28[];
  /** Importes recalculados en céntimos a partir de las líneas. */
  calculado: {
    baseCentimos: bigint;
    cuotaCentimos: bigint;
    totalCentimos: bigint;
    retencionCentimos: bigint;
  };
}

/** Facturae 3.2.2 admite como mucho 20 caracteres en `InvoiceNumber`. */
export const FACTURAE_MAX_NUMERO = 20;

/**
 * Validación previa de una e-factura (estructura y cuadre en céntimos). Sin
 * efectos: solo devuelve errores (bloquean) y avisos (informativos).
 */
export function validarEFactura(
  e: EntradaValidacionEFactura,
): ResultadoValidacionEFactura {
  const errores: IncidenciaFase28[] = [];
  const avisos: IncidenciaFase28[] = [];
  const err = (codigo: string, mensaje: string) =>
    errores.push({ codigo, mensaje });

  if (e.kind !== 'venta') {
    err(
      'EFACTURA_NO_VENTA',
      'Solo se emite e-factura de las facturas de venta de la empresa',
    );
  }
  if (!(ESTADOS_FACTURA_EMITIDA as readonly string[]).includes(e.status)) {
    err(
      'EFACTURA_ESTADO_NO_EMITIDA',
      `La factura está en «${e.status}»: solo se emiten facturas aprobadas, pagadas o rectificadas`,
    );
  }
  if (!nifValido(e.emisor.nif)) {
    err(
      'EFACTURA_NIF_EMISOR_INVALIDO',
      `El NIF de la empresa («${e.emisor.nif ?? ''}») falta o no supera el dígito de control`,
    );
  }
  if (!nifValido(e.receptor.nif)) {
    err(
      'EFACTURA_NIF_RECEPTOR_INVALIDO',
      `El NIF del cliente «${e.receptor.nombre}» («${e.receptor.nif ?? ''}») falta o no supera el dígito de control`,
    );
  }
  const numero = e.invoiceNumber.trim();
  if (numero.length === 0 || numero.length > FACTURAE_MAX_NUMERO) {
    err(
      'EFACTURA_NUMERO_INVALIDO',
      `El número de factura debe tener entre 1 y ${FACTURAE_MAX_NUMERO} caracteres`,
    );
  }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(e.issueDate) || e.issueDate > e.hoy) {
    err(
      'EFACTURA_FECHA_INVALIDA',
      'La fecha de expedición no es válida o es posterior a hoy',
    );
  }
  if (e.lineas.length === 0) {
    err('EFACTURA_SIN_LINEAS', 'La factura no tiene líneas');
  }
  if (e.lineas.some((l) => l.descripcion.trim().length === 0)) {
    err('EFACTURA_LINEA_SIN_DESCRIPCION', 'Hay líneas sin descripción');
  }

  const desglose = computeVatBreakdown(
    e.lineas.map((l) => ({
      baseAmount: Number(l.base),
      vatPct: Number(l.vatPct),
    })),
    e.isp,
  );
  const baseCentimos = toCents(desglose.baseAmount);
  const cuotaCentimos = toCents(desglose.vatAmount);
  const totalCentimos = baseCentimos + cuotaCentimos;
  const retencionCentimos = toCents(
    computeRetention(desglose.baseAmount, e.retencionPct),
  );
  if (toCents(e.base) !== baseCentimos) {
    err(
      'EFACTURA_BASE_DESCUADRADA',
      `La base (${centsToNumeric(toCents(e.base))}) no cuadra con la suma de las líneas (${centsToNumeric(baseCentimos)})`,
    );
  }
  if (e.isp && toCents(e.cuota) !== 0n) {
    err(
      'EFACTURA_ISP_CON_CUOTA',
      'Con inversión del sujeto pasivo la cuota repercutida debe ser cero',
    );
  } else if (toCents(e.cuota) !== cuotaCentimos) {
    err(
      'EFACTURA_CUOTA_DESCUADRADA',
      `La cuota (${centsToNumeric(toCents(e.cuota))}) no cuadra con el desglose por tipo (${centsToNumeric(cuotaCentimos)})`,
    );
  }
  if (toCents(e.total) !== toCents(e.base) + toCents(e.cuota)) {
    err('EFACTURA_TOTAL_DESCUADRADO', 'El total no es la base más la cuota');
  }
  if (toCents(e.retencion) !== retencionCentimos) {
    err(
      'EFACTURA_RETENCION_DESCUADRADA',
      `La retención (${centsToNumeric(toCents(e.retencion))}) no es el ${String(e.retencionPct)} % de la base (${centsToNumeric(retencionCentimos)})`,
    );
  }
  if (
    e.rectificativa &&
    (!e.rectificativa.reasonCode || !e.rectificativa.tipo)
  ) {
    err(
      'EFACTURA_RECTIFICATIVA_INCOMPLETA',
      'La rectificativa necesita código de motivo Facturae y tipo S/I',
    );
  }
  if (!e.direccionEstructurada) {
    avisos.push({
      codigo: 'EFACTURA_DIRECCION_RELLENO',
      mensaje:
        'Empresa y clientes no tienen dirección fiscal estructurada: Facturae lleva una dirección de relleno',
    });
  }
  if (!e.firmaConfigurada) {
    avisos.push({
      codigo: 'EFACTURA_SIN_FIRMA',
      mensaje:
        'No hay certificado configurado: el XML se genera sin firma XAdES (FACe lo rechazaría)',
    });
  }
  return {
    valida: errores.length === 0,
    errores,
    avisos,
    calculado: {
      baseCentimos,
      cuotaCentimos,
      totalCentimos,
      retencionCentimos,
    },
  };
}

/* ────────────────────── SHA-256 puro (UTF-8) ────────────────────── */

const K256 = [
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1,
  0x923f82a4, 0xab1c5ed5, 0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3,
  0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174, 0xe49b69c1, 0xefbe4786,
  0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147,
  0x06ca6351, 0x14292967, 0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13,
  0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85, 0xa2bfe8a1, 0xa81a664b,
  0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a,
  0x5b9cca4f, 0x682e6ff3, 0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208,
  0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
];

/** Bytes UTF-8 de un texto (los sustitutos sueltos se codifican como U+FFFD). */
export function bytesUtf8(texto: string): number[] {
  const out: number[] = [];
  for (const ch of texto) {
    let cp = ch.codePointAt(0)!;
    if (cp >= 0xd800 && cp <= 0xdfff) cp = 0xfffd;
    if (cp < 0x80) out.push(cp);
    else if (cp < 0x800) out.push(0xc0 | (cp >> 6), 0x80 | (cp & 63));
    else if (cp < 0x10000)
      out.push(0xe0 | (cp >> 12), 0x80 | ((cp >> 6) & 63), 0x80 | (cp & 63));
    else
      out.push(
        0xf0 | (cp >> 18),
        0x80 | ((cp >> 12) & 63),
        0x80 | ((cp >> 6) & 63),
        0x80 | (cp & 63),
      );
  }
  return out;
}

function rotr(x: number, n: number): number {
  return (x >>> n) | (x << (32 - n));
}

/** SHA-256 (FIPS 180-4) del texto en UTF-8, en hexadecimal en minúsculas. */
export function sha256Hex(texto: string): string {
  const bytes = bytesUtf8(texto);
  const longitud = bytes.length;
  const bits = BigInt(longitud) * 8n;
  const total = Math.ceil((longitud + 9) / 64) * 64;
  const m = new Uint8Array(total);
  m.set(bytes);
  m[longitud] = 0x80;
  for (let i = 0; i < 8; i++) {
    m[total - 1 - i] = Number((bits >> BigInt(8 * i)) & 0xffn);
  }
  const h = [
    0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c,
    0x1f83d9ab, 0x5be0cd19,
  ];
  const w = new Array<number>(64);
  for (let off = 0; off < total; off += 64) {
    for (let t = 0; t < 16; t++) {
      const i = off + 4 * t;
      w[t] =
        ((m[i]! << 24) | (m[i + 1]! << 16) | (m[i + 2]! << 8) | m[i + 3]!) >>>
        0;
    }
    for (let t = 16; t < 64; t++) {
      const a = w[t - 15]!;
      const b = w[t - 2]!;
      const s0 = rotr(a, 7) ^ rotr(a, 18) ^ (a >>> 3);
      const s1 = rotr(b, 17) ^ rotr(b, 19) ^ (b >>> 10);
      w[t] = (w[t - 16]! + s0 + w[t - 7]! + s1) >>> 0;
    }
    let [a, b, c, d, e, f, g, hh] = h as [
      number,
      number,
      number,
      number,
      number,
      number,
      number,
      number,
    ];
    for (let t = 0; t < 64; t++) {
      const s1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
      const ch = (e & f) ^ (~e & g);
      const t1 = (hh + s1 + ch + K256[t]! + w[t]!) >>> 0;
      const s0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const t2 = (s0 + maj) >>> 0;
      hh = g;
      g = f;
      f = e;
      e = (d + t1) >>> 0;
      d = c;
      c = b;
      b = a;
      a = (t1 + t2) >>> 0;
    }
    h[0] = (h[0]! + a) >>> 0;
    h[1] = (h[1]! + b) >>> 0;
    h[2] = (h[2]! + c) >>> 0;
    h[3] = (h[3]! + d) >>> 0;
    h[4] = (h[4]! + e) >>> 0;
    h[5] = (h[5]! + f) >>> 0;
    h[6] = (h[6]! + g) >>> 0;
    h[7] = (h[7]! + hh) >>> 0;
  }
  return h.map((x) => x.toString(16).padStart(8, '0')).join('');
}

/* ────────────────────── registro fiscal SII / VeriFactu ────────────────────── */

export const SISTEMAS_FISCALES = ['verifactu', 'sii'] as const;
export type SistemaFiscal = (typeof SISTEMAS_FISCALES)[number];

export const SISTEMA_FISCAL_LABELS: Record<SistemaFiscal, string> = {
  verifactu: 'VeriFactu',
  sii: 'SII',
};

export const LIBROS_FISCALES = ['emitidas', 'recibidas'] as const;
export type LibroFiscal = (typeof LIBROS_FISCALES)[number];

export const TIPOS_REGISTRO_FISCAL = ['alta', 'subsanacion'] as const;
export type TipoRegistroFiscal = (typeof TIPOS_REGISTRO_FISCAL)[number];

export const TIPOS_FACTURA_FISCAL = ['F1', 'R1', 'R2', 'R3', 'R4'] as const;
export type TipoFacturaFiscal = (typeof TIPOS_FACTURA_FISCAL)[number];

export const ESTADOS_REGISTRO_FISCAL = [
  'pendiente',
  'remitido',
  'aceptado',
  'aceptado_con_errores',
  'rechazado',
  'error_envio',
  'subsanado',
] as const;
export type EstadoRegistroFiscal = (typeof ESTADOS_REGISTRO_FISCAL)[number];

export const ESTADO_REGISTRO_FISCAL_LABELS: Record<
  EstadoRegistroFiscal,
  string
> = {
  pendiente: 'Pendiente de remitir',
  remitido: 'Remitido',
  aceptado: 'Aceptado',
  aceptado_con_errores: 'Aceptado con errores',
  rechazado: 'Rechazado',
  error_envio: 'Error de envío',
  subsanado: 'Subsanado',
};

const TRANSICIONES_REGISTRO: Record<
  EstadoRegistroFiscal,
  readonly EstadoRegistroFiscal[]
> = {
  pendiente: ['remitido'],
  remitido: ['aceptado', 'aceptado_con_errores', 'rechazado', 'error_envio'],
  error_envio: ['remitido'],
  rechazado: ['subsanado'],
  aceptado_con_errores: ['subsanado'],
  aceptado: [],
  subsanado: [],
};

export function puedeTransitarRegistro(
  desde: EstadoRegistroFiscal,
  hacia: EstadoRegistroFiscal,
): boolean {
  return TRANSICIONES_REGISTRO[desde].includes(hacia);
}

/** Respuestas de la AEAT (o del transporte) que se registran sobre un remitido. */
export const RESULTADOS_RESPUESTA_FISCAL = [
  'aceptado',
  'aceptado_con_errores',
  'rechazado',
  'error_envio',
] as const;
export type ResultadoRespuestaFiscal =
  (typeof RESULTADOS_RESPUESTA_FISCAL)[number];

/** Huella anterior del primer registro de la cadena. */
export const HUELLA_GENESIS_FISCAL = '';

/** F1 para una factura normal; R1-R4 según el motivo de la rectificativa. */
export function tipoFacturaFiscal(f: {
  rectificativa: boolean;
  motivo: RectificationMotive | null;
}): TipoFacturaFiscal | null {
  if (!f.rectificativa) return 'F1';
  return f.motivo ?? null;
}

/** Importe con dos decimales y punto, con signo (formato del registro). */
export function importeFiscal(centimos: bigint): string {
  return centsToNumeric(centimos);
}

/** `AAAA-MM-DD` → `DD-MM-AAAA` (formato de fechas del registro). */
export function fechaFiscal(iso: string): string {
  const [y, m, d] = iso.split('-');
  return `${d}-${m}-${y}`;
}

/** Marca de tiempo con huso (`2026-12-03T10:15:00+00:00`), sin milisegundos. */
export function fechaHoraHuso(instante: Date): string {
  return instante.toISOString().replace(/\.\d{3}Z$/, '+00:00');
}

export interface DatosHuellaAlta {
  nifEmisor: string;
  numSerie: string;
  /** AAAA-MM-DD */
  fechaExpedicion: string;
  tipoFactura: TipoFacturaFiscal;
  cuotaTotalCentimos: bigint;
  importeTotalCentimos: bigint;
  fechaHoraHuso: string;
}

/** Cadena canónica del registro de alta (pares `clave=valor` unidos por `&`). */
export function cadenaCanonicaAlta(
  d: DatosHuellaAlta,
  huellaAnterior: string,
): string {
  return [
    `IDEmisorFactura=${normalizarNif(d.nifEmisor)}`,
    `NumSerieFactura=${d.numSerie.trim()}`,
    `FechaExpedicionFactura=${fechaFiscal(d.fechaExpedicion)}`,
    `TipoFactura=${d.tipoFactura}`,
    `CuotaTotal=${importeFiscal(d.cuotaTotalCentimos)}`,
    `ImporteTotal=${importeFiscal(d.importeTotalCentimos)}`,
    `Huella=${huellaAnterior}`,
    `FechaHoraHusoGenRegistro=${d.fechaHoraHuso}`,
  ].join('&');
}

/** Huella SHA-256 del registro de alta, en hexadecimal en MAYÚSCULAS. */
export function huellaRegistroAlta(
  d: DatosHuellaAlta,
  huellaAnterior: string,
): string {
  return sha256Hex(cadenaCanonicaAlta(d, huellaAnterior)).toUpperCase();
}

export interface RegistroCadena {
  id: string;
  secuencia: number;
  huella: string;
  huellaAnterior: string;
  datos: DatosHuellaAlta;
}

export interface VerificacionCadenaFiscal {
  integra: boolean;
  registros: number;
  ultimaHuella: string;
  rotoEn: null | {
    id: string;
    secuencia: number;
    motivo: 'HUELLA_ANTERIOR' | 'HUELLA' | 'SECUENCIA';
  };
}

/**
 * Recorre la cadena en orden de secuencia y recalcula cada huella: detecta un
 * eslabón cuya huella anterior no es la del registro previo, una huella que
 * no corresponde a sus datos o un salto de secuencia.
 */
export function verificarCadenaFiscal(
  registros: readonly RegistroCadena[],
): VerificacionCadenaFiscal {
  const orden = [...registros].sort((a, b) => a.secuencia - b.secuencia);
  let anterior = HUELLA_GENESIS_FISCAL;
  for (let i = 0; i < orden.length; i++) {
    const r = orden[i]!;
    const roto = (motivo: 'HUELLA_ANTERIOR' | 'HUELLA' | 'SECUENCIA') => ({
      integra: false,
      registros: orden.length,
      ultimaHuella: anterior,
      rotoEn: { id: r.id, secuencia: r.secuencia, motivo },
    });
    if (r.secuencia !== i + 1) return roto('SECUENCIA');
    if (r.huellaAnterior !== anterior) return roto('HUELLA_ANTERIOR');
    if (huellaRegistroAlta(r.datos, anterior) !== r.huella)
      return roto('HUELLA');
    anterior = r.huella;
  }
  return {
    integra: true,
    registros: orden.length,
    ultimaHuella: anterior,
    rotoEn: null,
  };
}

/* ────────────────────── liquidación automática ────────────────────── */

export const ESTADOS_EJECUCION_LIQ_AUTO = [
  'en_curso',
  'completada',
  'con_omisiones',
] as const;
export type EstadoEjecucionLiqAuto =
  (typeof ESTADOS_EJECUCION_LIQ_AUTO)[number];

export const HORIZONTE_MAX_LIQ_AUTO = 90;

export interface ReglaLiquidacionAuto {
  direccion: MilestoneDirection;
  paymentInstrument: PaymentInstrument | null;
  importeMaximoCentimos: bigint | null;
  horizonteDias: number;
  incluirRetenciones: boolean;
  projectId: string | null;
}

export interface VencimientoCandidato {
  id: string;
  invoiceId: string;
  direction: MilestoneDirection;
  kind: string;
  paymentInstrument: string;
  dueDate: string;
  amount: string | number;
  settledAmount: string | number;
  status: string;
  invoiceStatus: string;
  projectIds: readonly (string | null)[];
}

export interface SeleccionLiquidacionAuto {
  fechaLimite: string;
  seleccionados: {
    milestoneId: string;
    invoiceId: string;
    dueDate: string;
    /** Magnitud (positiva) a cobrar o pagar: todo el saldo vivo. */
    importeCentimos: bigint;
  }[];
  omitidos: { milestoneId: string; codigo: string; motivo: string }[];
  totalCentimos: bigint;
}

const FACTURA_LIQUIDABLE = ['aprobada', 'pagada', 'rectificada'];

/**
 * Vencimientos que una regla liquidaría en `fecha`: vivos, de su dirección,
 * con vencimiento hasta `fecha + horizonte`, de su medio y obra (si los
 * fija), solo ordinarios salvo que incluya retenciones y visibles para el
 * usuario. Omite (con motivo) los que superan el importe máximo, los de
 * saldo negativo (devoluciones de rectificativas: nunca automáticas) y los
 * de facturas no liquidables. Orden determinista: vencimiento e id.
 */
export function seleccionarVencimientosAuto(
  vencimientos: readonly VencimientoCandidato[],
  regla: ReglaLiquidacionAuto,
  ctx: { fecha: string; obrasAccesibles: readonly string[] | null },
): SeleccionLiquidacionAuto {
  const fechaLimite = addDays(ctx.fecha, regla.horizonteDias);
  const seleccionados: SeleccionLiquidacionAuto['seleccionados'] = [];
  const omitidos: SeleccionLiquidacionAuto['omitidos'] = [];
  const orden = [...vencimientos].sort((a, b) =>
    a.dueDate === b.dueDate
      ? a.id.localeCompare(b.id)
      : a.dueDate.localeCompare(b.dueDate),
  );
  for (const v of orden) {
    if (v.direction !== regla.direccion || v.status !== 'previsto') continue;
    if (v.dueDate > fechaLimite) continue;
    if (
      regla.paymentInstrument &&
      v.paymentInstrument !== regla.paymentInstrument
    )
      continue;
    if (v.kind === 'retencion' && !regla.incluirRetenciones) continue;
    if (regla.projectId && !v.projectIds.includes(regla.projectId)) continue;
    if (
      ctx.obrasAccesibles !== null &&
      !v.projectIds.some((p) => p !== null && ctx.obrasAccesibles!.includes(p))
    )
      continue;
    const pendiente = toCents(v.amount) - toCents(v.settledAmount);
    if (pendiente === 0n) continue;
    if (!FACTURA_LIQUIDABLE.includes(v.invoiceStatus)) {
      omitidos.push({
        milestoneId: v.id,
        codigo: 'FACTURA_NO_LIQUIDABLE',
        motivo: `La factura está en «${v.invoiceStatus}»`,
      });
      continue;
    }
    if (pendiente < 0n) {
      omitidos.push({
        milestoneId: v.id,
        codigo: 'VENCIMIENTO_NEGATIVO',
        motivo:
          'Saldo negativo (devolución de una rectificativa): se liquida a mano',
      });
      continue;
    }
    if (
      regla.importeMaximoCentimos !== null &&
      pendiente > regla.importeMaximoCentimos
    ) {
      omitidos.push({
        milestoneId: v.id,
        codigo: 'IMPORTE_SUPERA_MAXIMO',
        motivo: `Saldo ${centsToNumeric(pendiente)} € mayor que el máximo de la regla (${centsToNumeric(regla.importeMaximoCentimos)} €)`,
      });
      continue;
    }
    seleccionados.push({
      milestoneId: v.id,
      invoiceId: v.invoiceId,
      dueDate: v.dueDate,
      importeCentimos: pendiente,
    });
  }
  return {
    fechaLimite,
    seleccionados,
    omitidos,
    totalCentimos: seleccionados.reduce((s, x) => s + x.importeCentimos, 0n),
  };
}

/** La liquidación se fecha el día de la ejecución: nunca en el futuro. */
export function fechaEjecucionInvalida(
  fecha: string,
  hoy: string,
): IncidenciaFase28 | null {
  return fecha > hoy
    ? {
        codigo: CODIGOS_ERROR_FASE28.LIQ_FECHA_FUTURA,
        mensaje: 'No se cobra ni se paga con fecha futura',
      }
    : null;
}

/* ────────────────────── esquemas de entrada ────────────────────── */

export const efacturaEnvioSchema = z.object({
  canal: z.enum(CANALES_EFACTURA),
  referencia: z.string().trim().min(1).max(120),
});
export type EFacturaEnvioInput = z.input<typeof efacturaEnvioSchema>;

export const efacturaAcuseSchema = z
  .object({
    resultado: z.enum(['aceptada', 'rechazada']),
    referencia: z.string().trim().min(1).max(120).optional(),
    motivo: z.string().trim().min(1).max(500).optional(),
  })
  .refine((v) => v.resultado === 'aceptada' || Boolean(v.motivo), {
    message: 'El rechazo exige motivo',
    path: ['motivo'],
  });
export type EFacturaAcuseInput = z.input<typeof efacturaAcuseSchema>;

export const efacturaAnularSchema = z.object({
  motivo: z.string().trim().min(5).max(500),
});
export type EFacturaAnularInput = z.input<typeof efacturaAnularSchema>;

export const efacturasQuerySchema = z.object({
  estado: z.enum(ESTADOS_EFACTURA).optional(),
  invoiceId: z.string().uuid().optional(),
  limite: z.coerce.number().int().min(1).max(500).default(100),
});
export type EFacturasQuery = z.input<typeof efacturasQuerySchema>;

export const registroFiscalCreateSchema = z.object({
  invoiceId: z.string().uuid(),
  sistema: z.enum(SISTEMAS_FISCALES),
});
export type RegistroFiscalCreateInput = z.input<
  typeof registroFiscalCreateSchema
>;

export const registroFiscalRespuestaSchema = z
  .object({
    resultado: z.enum(RESULTADOS_RESPUESTA_FISCAL),
    codigo: z.string().trim().min(1).max(20).optional(),
    descripcion: z.string().trim().min(1).max(500).optional(),
    csv: z.string().trim().min(1).max(64).optional(),
  })
  .refine((v) => v.resultado === 'aceptado' || Boolean(v.descripcion), {
    message:
      'Un rechazo, aceptación con errores o error de envío exige descripción',
    path: ['descripcion'],
  });
export type RegistroFiscalRespuestaInput = z.input<
  typeof registroFiscalRespuestaSchema
>;

export const registrosFiscalesQuerySchema = z.object({
  sistema: z.enum(SISTEMAS_FISCALES).optional(),
  estado: z.enum(ESTADOS_REGISTRO_FISCAL).optional(),
  invoiceId: z.string().uuid().optional(),
  limite: z.coerce.number().int().min(1).max(500).default(100),
});
export type RegistrosFiscalesQuery = z.input<
  typeof registrosFiscalesQuerySchema
>;

const importePositivo = z
  .number()
  .positive()
  .max(1_000_000_000)
  .refine((n) => Math.abs(n * 100 - Math.round(n * 100)) < 1e-6, {
    message: 'Importe en euros con dos decimales',
  });

export const reglaLiquidacionAutoCreateSchema = z.object({
  nombre: z.string().trim().min(1).max(80),
  direccion: z.enum(['cobro', 'pago']),
  paymentInstrument: z.enum(PAYMENT_INSTRUMENTS).nullable().optional(),
  bankAccountId: z.string().uuid(),
  projectId: z.string().uuid().nullable().optional(),
  importeMaximo: importePositivo.nullable().optional(),
  horizonteDias: z.number().int().min(0).max(HORIZONTE_MAX_LIQ_AUTO).default(0),
  incluirRetenciones: z.boolean().default(false),
  activa: z.boolean().default(true),
});
export type ReglaLiquidacionAutoCreateInput = z.input<
  typeof reglaLiquidacionAutoCreateSchema
>;

export const reglaLiquidacionAutoUpdateSchema = z
  .object({
    nombre: z.string().trim().min(1).max(80).optional(),
    paymentInstrument: z.enum(PAYMENT_INSTRUMENTS).nullable().optional(),
    bankAccountId: z.string().uuid().optional(),
    projectId: z.string().uuid().nullable().optional(),
    importeMaximo: importePositivo.nullable().optional(),
    horizonteDias: z
      .number()
      .int()
      .min(0)
      .max(HORIZONTE_MAX_LIQ_AUTO)
      .optional(),
    incluirRetenciones: z.boolean().optional(),
    activa: z.boolean().optional(),
  })
  .refine((v) => Object.values(v).some((x) => x !== undefined), {
    message: 'Indica al menos un campo',
  });
export type ReglaLiquidacionAutoUpdateInput = z.input<
  typeof reglaLiquidacionAutoUpdateSchema
>;

export const ejecucionLiquidacionAutoSchema = z.object({ fecha: isoDate });
export type EjecucionLiquidacionAutoInput = z.input<
  typeof ejecucionLiquidacionAutoSchema
>;

/* ────────────────────── DTO ────────────────────── */

export interface ValidacionEFacturaDto {
  invoiceId: string;
  valida: boolean;
  errores: IncidenciaFase28[];
  avisos: IncidenciaFase28[];
  calculado: {
    base: number;
    cuota: number;
    total: number;
    retencion: number;
  };
}

export function validacionEFacturaDto(
  invoiceId: string,
  r: ResultadoValidacionEFactura,
): ValidacionEFacturaDto {
  return {
    invoiceId,
    valida: r.valida,
    errores: r.errores,
    avisos: r.avisos,
    calculado: {
      base: fromCents(r.calculado.baseCentimos),
      cuota: fromCents(r.calculado.cuotaCentimos),
      total: fromCents(r.calculado.totalCentimos),
      retencion: fromCents(r.calculado.retencionCentimos),
    },
  };
}

export interface EFacturaDto {
  id: string;
  invoiceId: string;
  invoiceNumber: string;
  contactName: string | null;
  formato: typeof FORMATO_EFACTURA;
  numeroEmision: number;
  estado: EstadoEFactura;
  xmlSha256: string;
  bytes: number;
  firmada: boolean;
  xsdValida: boolean | null;
  avisos: IncidenciaFase28[];
  canal: CanalEFactura | null;
  referenciaEnvio: string | null;
  enviadaAt: string | null;
  referenciaAcuse: string | null;
  acuseAt: string | null;
  motivo: string | null;
  createdAt: string;
  version: number;
  /** true si la generación devolvió una e-factura viva ya existente. */
  reutilizada?: boolean;
}

export interface RegistroFiscalDto {
  id: string;
  invoiceId: string;
  invoiceNumber: string;
  sistema: SistemaFiscal;
  libro: LibroFiscal;
  tipoRegistro: TipoRegistroFiscal;
  tipoFactura: TipoFacturaFiscal;
  secuencia: number;
  huella: string | null;
  huellaAnterior: string | null;
  fechaHoraHuso: string;
  nifEmisor: string;
  nifContraparte: string | null;
  fechaExpedicion: string;
  base: number;
  cuota: number;
  importeTotal: number;
  estado: EstadoRegistroFiscal;
  intentos: number;
  codigoRespuesta: string | null;
  descripcionRespuesta: string | null;
  csv: string | null;
  remitidoAt: string | null;
  respuestaAt: string | null;
  subsanaId: string | null;
  createdAt: string;
  version: number;
}

export interface VerificacionCadenaFiscalDto {
  sistema: 'verifactu';
  integra: boolean;
  registros: number;
  ultimaHuella: string;
  rotoEn: VerificacionCadenaFiscal['rotoEn'];
}

export interface ReglaLiquidacionAutoDto {
  id: string;
  nombre: string;
  direccion: MilestoneDirection;
  paymentInstrument: PaymentInstrument | null;
  bankAccountId: string;
  bankAccountName: string | null;
  projectId: string | null;
  importeMaximo: number | null;
  horizonteDias: number;
  incluirRetenciones: boolean;
  activa: boolean;
  version: number;
  updatedAt: string;
}

export interface PartidaLiquidacionAutoDto {
  milestoneId: string;
  invoiceId: string;
  dueDate: string;
  importe: number;
  settlementId?: string;
}

export interface SimulacionLiquidacionAutoDto {
  reglaId: string;
  fecha: string;
  fechaLimite: string;
  seleccionados: PartidaLiquidacionAutoDto[];
  omitidos: { milestoneId: string; codigo: string; motivo: string }[];
  total: number;
}

export interface EjecucionLiquidacionAutoDto {
  id: string;
  reglaId: string;
  reglaNombre: string | null;
  fecha: string;
  estado: EstadoEjecucionLiqAuto;
  liquidadas: number;
  omitidas: number;
  importeTotal: number;
  partidas: PartidaLiquidacionAutoDto[];
  omitidos: { milestoneId: string; codigo: string; motivo: string }[];
  createdAt: string;
  finalizadaAt: string | null;
  version: number;
}
