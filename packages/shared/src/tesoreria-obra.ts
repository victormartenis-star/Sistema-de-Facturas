/**
 * Fase 36 — Tesorería por obra, remesas SEPA de obra y conciliación Norma 43.
 *
 * - Previsión de tesorería y cash-flow neto por obra: cobros de
 *   certificaciones frente a pagos comprometidos a proveedores y
 *   subcontratas, con las retenciones de garantía por separado.
 * - Verificación del fichero `pain.001.001.03`: número de operaciones,
 *   `CtrlSum` al céntimo e IBAN/BIC de ordenante y beneficiarios.
 * - Extracto Norma 43 (cuaderno 43 AEB) exacto: registros 11, 22, 23, 33 y
 *   88 con cuadre de saldos, totales y número de registros.
 * - Conciliación asistida de sus movimientos contra remesas emitidas y
 *   vencimientos de cobro o pago de la obra.
 *
 * Funciones puras, sin base de datos ni reloj. Importes en céntimos BigInt.
 */

import { z } from 'zod';
import { ErrorBanca, bicValido, ibanValido, normalizarIban } from './banca';
import { addDays, daysBetween } from './calculo';

/* ─────────────────────────────── contratos ─────────────────────────────── */

const fecha = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'Formato esperado: AAAA-MM-DD')
  .refine(
    (v) => new Date(`${v}T00:00:00.000Z`).toISOString().slice(0, 10) === v,
    'Fecha no válida',
  );
const centimos = z.string().regex(/^(0|-?[1-9]\d*)$/);
const centimosPositivos = z.string().regex(/^(0|[1-9]\d*)$/);
const version = z.number().int().positive().max(2_147_483_647);

export const MAX_DIAS_PREVISION_OBRA = 366;

export const previsionTesoreriaObraQuerySchema = z
  .object({ desde: fecha, hasta: fecha })
  .strict()
  .refine((q) => q.desde <= q.hasta, {
    message: 'La fecha final no puede ser anterior a la inicial',
    path: ['hasta'],
  })
  .refine((q) => daysBetween(q.desde, q.hasta) < MAX_DIAS_PREVISION_OBRA, {
    message: 'El horizonte máximo es de un año',
    path: ['hasta'],
  });
export type PrevisionTesoreriaObraQuery = z.infer<
  typeof previsionTesoreriaObraQuerySchema
>;

const periodoPrevision = z.object({
  inicio: fecha,
  fin: fecha,
  cobrosCentimos: centimosPositivos,
  pagosProveedoresCentimos: centimosPositivos,
  pagosSubcontratasCentimos: centimosPositivos,
  retencionesCobrarCentimos: centimosPositivos,
  retencionesPagarCentimos: centimosPositivos,
  netoCentimos: centimos,
  acumuladoCentimos: centimos,
});

export const previsionTesoreriaObraDtoSchema = z.object({
  obraId: z.string().uuid(),
  desde: fecha,
  hasta: fecha,
  /** Vencimientos vivos anteriores a `desde`, sumados al primer período. */
  atrasadoNetoCentimos: centimos,
  cobrosCentimos: centimosPositivos,
  pagosProveedoresCentimos: centimosPositivos,
  pagosSubcontratasCentimos: centimosPositivos,
  retencionesCobrarCentimos: centimosPositivos,
  retencionesPagarCentimos: centimosPositivos,
  netoCentimos: centimos,
  periodos: z.array(periodoPrevision),
});
export type PrevisionTesoreriaObraDto = z.infer<
  typeof previsionTesoreriaObraDtoSchema
>;

export const remesaObraCreateSchema = z
  .object({
    bankAccountId: z.string().uuid(),
    fechaEjecucion: fecha,
    vencimientoIds: z
      .array(z.string().uuid())
      .min(1)
      .max(500)
      .refine((v) => new Set(v).size === v.length, 'Vencimientos repetidos'),
    concepto: z.string().trim().min(1).max(100).optional(),
  })
  .strict();
export type RemesaObraCreateInput = z.input<typeof remesaObraCreateSchema>;

export const ESTADOS_REMESA_OBRA = [
  'borrador',
  'generada',
  'remitida',
  'devuelta',
  'anulada',
] as const;

export const remesaObraDtoSchema = z.object({
  id: z.string().uuid(),
  obraId: z.string().uuid(),
  numero: z.string().min(1).max(35),
  cuentaId: z.string().uuid(),
  estado: z.enum(ESTADOS_REMESA_OBRA),
  version,
  fechaEjecucion: fecha,
  totalCentimos: centimosPositivos,
  numeroOperaciones: z.number().int().positive(),
  aprobada: z.boolean(),
  aprobadaPor: z.string().uuid().nullable(),
  ibanOrdenante: z.string().nullable(),
  xmlHash: z
    .string()
    .regex(/^[0-9a-f]{64}$/)
    .nullable(),
  partidas: z.array(
    z.object({
      id: z.string().uuid(),
      vencimientoId: z.string().uuid(),
      endToEndId: z.string().min(1).max(35),
      importeCentimos: centimosPositivos,
      beneficiario: z.string(),
      iban: z.string().nullable(),
    }),
  ),
});
export type RemesaObraDto = z.infer<typeof remesaObraDtoSchema>;

export const importarNorma43Schema = z
  .object({
    bankAccountId: z.string().uuid(),
    contenido: z.string().min(1).max(5_000_000),
  })
  .strict();
export type ImportarNorma43Input = z.input<typeof importarNorma43Schema>;

export const extractoNorma43DtoSchema = z.object({
  id: z.string().uuid(),
  cuentaId: z.string().uuid(),
  version,
  fechaInicial: fecha,
  fechaFinal: fecha,
  saldoInicialCentimos: centimos,
  saldoFinalCentimos: centimos,
  totalDebeCentimos: centimosPositivos,
  totalHaberCentimos: centimosPositivos,
  apuntesDebe: z.number().int().nonnegative(),
  apuntesHaber: z.number().int().nonnegative(),
  movimientos: z.number().int().nonnegative(),
  importados: z.number().int().nonnegative(),
});
export type ExtractoNorma43Dto = z.infer<typeof extractoNorma43DtoSchema>;

export const ESTADOS_CONCILIACION_N43 = [
  'exacta',
  'diferencia',
  'ambigua',
  'sin_candidato',
  'ya_conciliado',
] as const;
export type EstadoConciliacionN43 = (typeof ESTADOS_CONCILIACION_N43)[number];

export const conciliacionNorma43DtoSchema = z.object({
  extractoId: z.string().uuid(),
  version,
  lineas: z.array(
    z.object({
      movimientoId: z.string().uuid(),
      fecha,
      importeCentimos: centimos,
      estado: z.enum(ESTADOS_CONCILIACION_N43),
      tipo: z.enum(['remesa', 'vencimiento']).nullable(),
      documentoId: z.string().uuid().nullable(),
      candidatos: z.array(z.string().uuid()),
      obraId: z.string().uuid().nullable(),
      diferenciaCentimos: centimos,
      aplicada: z.boolean(),
    }),
  ),
  resumen: z.object({
    exactas: z.number().int().nonnegative(),
    conDiferencia: z.number().int().nonnegative(),
    ambiguas: z.number().int().nonnegative(),
    sinCandidato: z.number().int().nonnegative(),
    conciliadoCentimos: centimos,
    diferenciaCentimos: centimos,
  }),
});
export type ConciliacionNorma43Dto = z.infer<
  typeof conciliacionNorma43DtoSchema
>;

/* ───────────────────────── previsión por obra ─────────────────────────── */

export const CLASES_FLUJO_OBRA = [
  'cobro',
  'pago_proveedor',
  'pago_subcontrata',
  'retencion_cobrar',
  'retencion_pagar',
] as const;
export type ClaseFlujoObra = (typeof CLASES_FLUJO_OBRA)[number];

export interface FlujoTesoreriaObra {
  fecha: string;
  /** Magnitud pendiente (≥ 0); el signo lo da la clase. */
  importeCentimos: bigint;
  clase: ClaseFlujoObra;
}

/**
 * Reparto exacto de un importe entre obras por sus bases (resto mayor). Las
 * bases negativas no reciben importe; con todas a cero se reparte a partes
 * iguales. La suma de las cuotas es exactamente `total`.
 */
export function repartirPorObra(
  total: bigint,
  bases: readonly { obraId: string; baseCentimos: bigint }[],
): Map<string, bigint> {
  const pesos = new Map<string, bigint>();
  for (const b of bases)
    pesos.set(b.obraId, (pesos.get(b.obraId) ?? 0n) + b.baseCentimos);
  const obras = [...pesos.keys()].sort();
  if (obras.length === 0) {
    if (total === 0n) return new Map();
    throw new ErrorBanca(
      'TREASURY_ALLOCATION_EMPTY',
      'No hay obras entre las que repartir el importe',
    );
  }
  let w = obras.map((o) => {
    const p = pesos.get(o)!;
    return p > 0n ? p : 0n;
  });
  let suma = w.reduce((a, b) => a + b, 0n);
  if (suma === 0n) {
    w = obras.map(() => 1n);
    suma = BigInt(obras.length);
  }
  const negativo = total < 0n;
  const magnitud = negativo ? -total : total;
  const cuotas = w.map((p) => (magnitud * p) / suma);
  const restos = w.map((p, i) => ({ i, r: (magnitud * p) % suma }));
  let sobrante = magnitud - cuotas.reduce((a, b) => a + b, 0n);
  restos.sort((a, b) => (a.r === b.r ? a.i - b.i : a.r > b.r ? -1 : 1));
  for (const { i } of restos) {
    if (sobrante === 0n) break;
    cuotas[i] += 1n;
    sobrante -= 1n;
  }
  return new Map(obras.map((o, i) => [o, negativo ? -cuotas[i] : cuotas[i]]));
}

const SIGNO_CLASE: Record<ClaseFlujoObra, 1n | -1n> = {
  cobro: 1n,
  retencion_cobrar: 1n,
  pago_proveedor: -1n,
  pago_subcontrata: -1n,
  retencion_pagar: -1n,
};

interface Acumuladores {
  cobro: bigint;
  pago_proveedor: bigint;
  pago_subcontrata: bigint;
  retencion_cobrar: bigint;
  retencion_pagar: bigint;
}

const ceros = (): Acumuladores => ({
  cobro: 0n,
  pago_proveedor: 0n,
  pago_subcontrata: 0n,
  retencion_cobrar: 0n,
  retencion_pagar: 0n,
});

const neto = (a: Acumuladores) =>
  CLASES_FLUJO_OBRA.reduce((s, c) => s + SIGNO_CLASE[c] * a[c], 0n);

/**
 * Previsión semanal por obra entre `desde` y `hasta` (incluidos). Los
 * vencimientos vivos anteriores a `desde` entran en el primer período y se
 * informan como atrasados; los posteriores a `hasta` quedan fuera.
 */
export function previsionTesoreriaObra(p: {
  obraId: string;
  desde: string;
  hasta: string;
  flujos: readonly FlujoTesoreriaObra[];
}): PrevisionTesoreriaObraDto {
  const q = previsionTesoreriaObraQuerySchema.safeParse({
    desde: p.desde,
    hasta: p.hasta,
  });
  if (!q.success)
    throw new ErrorBanca(
      'TREASURY_RANGE_INVALID',
      q.error.issues[0]?.message ?? 'Horizonte no válido',
    );
  const dias = daysBetween(p.desde, p.hasta) + 1;
  const nPeriodos = Math.ceil(dias / 7);
  const periodos = Array.from({ length: nPeriodos }, ceros);
  const totales = ceros();
  const atrasado = ceros();
  for (const f of p.flujos) {
    if (f.importeCentimos < 0n)
      throw new ErrorBanca(
        'TREASURY_FLOW_INVALID',
        'Un flujo previsto no puede tener importe negativo',
      );
    if (f.importeCentimos === 0n || f.fecha > p.hasta) continue;
    const idx =
      f.fecha < p.desde ? 0 : Math.floor(daysBetween(p.desde, f.fecha) / 7);
    periodos[idx][f.clase] += f.importeCentimos;
    totales[f.clase] += f.importeCentimos;
    if (f.fecha < p.desde) atrasado[f.clase] += f.importeCentimos;
  }
  let acumulado = 0n;
  return previsionTesoreriaObraDtoSchema.parse({
    obraId: p.obraId,
    desde: p.desde,
    hasta: p.hasta,
    atrasadoNetoCentimos: neto(atrasado).toString(),
    cobrosCentimos: totales.cobro.toString(),
    pagosProveedoresCentimos: totales.pago_proveedor.toString(),
    pagosSubcontratasCentimos: totales.pago_subcontrata.toString(),
    retencionesCobrarCentimos: totales.retencion_cobrar.toString(),
    retencionesPagarCentimos: totales.retencion_pagar.toString(),
    netoCentimos: neto(totales).toString(),
    periodos: periodos.map((a, i) => {
      const inicio = addDays(p.desde, i * 7);
      const finSemana = addDays(inicio, 6);
      const n = neto(a);
      acumulado += n;
      return {
        inicio,
        fin: finSemana < p.hasta ? finSemana : p.hasta,
        cobrosCentimos: a.cobro.toString(),
        pagosProveedoresCentimos: a.pago_proveedor.toString(),
        pagosSubcontratasCentimos: a.pago_subcontrata.toString(),
        retencionesCobrarCentimos: a.retencion_cobrar.toString(),
        retencionesPagarCentimos: a.retencion_pagar.toString(),
        netoCentimos: n.toString(),
        acumuladoCentimos: acumulado.toString(),
      };
    }),
  });
}

/* ─────────────────────────── remesa de obra ──────────────────────────── */

export interface VencimientoRemesableObra {
  id: string;
  /** Obras a las que imputan las líneas de su factura. */
  obras: readonly string[];
  direccion: 'cobro' | 'pago';
  estado: string;
  facturaAprobada: boolean;
  pendienteCentimos: bigint;
  enRemesaViva: boolean;
}

/**
 * Una remesa de obra (transferencias, `pain.001`) solo admite pagos
 * aprobados y pendientes cuya factura imputa únicamente a esa obra, y nunca
 * un vencimiento que ya esté en otra remesa viva. Devuelve el total exacto.
 */
export function validarVencimientosRemesaObra(
  obraId: string,
  vencimientos: readonly VencimientoRemesableObra[],
): bigint {
  const remesados = vencimientos.filter((v) => v.enRemesaViva);
  if (remesados.length > 0)
    throw new ErrorBanca(
      'SEPA_DUE_IN_REMITTANCE',
      'Algún vencimiento ya está en otra remesa viva',
      { vencimientoIds: remesados.map((v) => v.id) },
    );
  const ajenos = vencimientos.filter(
    (v) => v.obras.length !== 1 || v.obras[0] !== obraId,
  );
  if (ajenos.length > 0)
    throw new ErrorBanca(
      'TREASURY_DUE_OTHER_PROJECT',
      'Algún vencimiento no se imputa en exclusiva a la obra de la remesa',
      { vencimientoIds: ajenos.map((v) => v.id) },
    );
  let total = 0n;
  for (const v of vencimientos) {
    if (
      v.direccion !== 'pago' ||
      v.estado !== 'previsto' ||
      !v.facturaAprobada ||
      v.pendienteCentimos <= 0n
    )
      throw new ErrorBanca(
        'SEPA_DUE_INVALID',
        'Solo se remesan pagos pendientes de facturas aprobadas',
        { vencimientoId: v.id },
      );
    total += v.pendienteCentimos;
  }
  return total;
}

/* ───────────────────────── verificación pain.001 ───────────────────────── */

const decimalSepa = (valor: string, campo: string): bigint => {
  const m = /^(0|[1-9]\d{0,14})\.(\d{2})$/.exec(valor.trim());
  if (!m)
    throw new ErrorBanca(
      'SEPA_XML_INVALID',
      `${campo} no tiene el formato decimal con dos decimales`,
    );
  return BigInt(m[1]) * 100n + BigInt(m[2]);
};

const todas = (xml: string, re: RegExp) =>
  [...xml.matchAll(re)].map((m) => m[1]);

export interface ResumenPain001 {
  mensajeId: string;
  numeroOperaciones: number;
  ctrlSumCentimos: bigint;
  ibanOrdenante: string;
}

/**
 * Comprueba un `pain.001.001.03`: `NbOfTxs` y `CtrlSum` de cabecera y de cada
 * bloque coinciden al céntimo con la suma de `InstdAmt`, e IBAN/BIC de
 * ordenante y beneficiarios son válidos.
 */
export function verificarPain001(xml: string): ResumenPain001 {
  if (!xml.includes('urn:iso:std:iso:20022:tech:xsd:pain.001.001.03'))
    throw new ErrorBanca(
      'SEPA_XML_INVALID',
      'El fichero no es una transferencia pain.001.001.03',
    );
  const cabecera = /<GrpHdr>([\s\S]*?)<\/GrpHdr>/.exec(xml)?.[1];
  if (!cabecera)
    throw new ErrorBanca('SEPA_XML_INVALID', 'Falta la cabecera GrpHdr');
  const mensajeId = /<MsgId>([^<]+)<\/MsgId>/.exec(cabecera)?.[1] ?? '';
  const nbCabecera = Number(
    /<NbOfTxs>(\d+)<\/NbOfTxs>/.exec(cabecera)?.[1] ?? NaN,
  );
  const ctrlCabecera = decimalSepa(
    /<CtrlSum>([^<]+)<\/CtrlSum>/.exec(cabecera)?.[1] ?? '',
    'CtrlSum',
  );
  const bloques = todas(xml, /<PmtInf>([\s\S]*?)<\/PmtInf>/g);
  if (bloques.length === 0)
    throw new ErrorBanca('SEPA_XML_INVALID', 'El fichero no tiene PmtInf');
  let operaciones = 0;
  let suma = 0n;
  let ibanOrdenante = '';
  for (const b of bloques) {
    const importes = todas(b, /<InstdAmt Ccy="EUR">([^<]+)<\/InstdAmt>/g).map(
      (v) => decimalSepa(v, 'InstdAmt'),
    );
    const sumaBloque = importes.reduce((a, x) => a + x, 0n);
    const nb = Number(/<NbOfTxs>(\d+)<\/NbOfTxs>/.exec(b)?.[1] ?? NaN);
    const ctrl = decimalSepa(
      /<CtrlSum>([^<]+)<\/CtrlSum>/.exec(b)?.[1] ?? '',
      'CtrlSum',
    );
    if (nb !== importes.length || ctrl !== sumaBloque)
      throw new ErrorBanca(
        'SEPA_CTRLSUM_MISMATCH',
        'El control de un bloque PmtInf no cuadra con sus operaciones',
        { esperado: sumaBloque.toString(), declarado: ctrl.toString() },
      );
    const dbtr = /<DbtrAcct>\s*<Id>\s*<IBAN>([^<]+)<\/IBAN>/.exec(b)?.[1];
    if (!ibanValido(dbtr))
      throw new ErrorBanca('SEPA_XML_INVALID', 'IBAN ordenante no válido');
    ibanOrdenante = normalizarIban(dbtr);
    for (const iban of todas(b, /<CdtrAcct>\s*<Id>\s*<IBAN>([^<]+)<\/IBAN>/g)) {
      if (!ibanValido(iban))
        throw new ErrorBanca(
          'SEPA_XML_INVALID',
          'IBAN de beneficiario no válido',
        );
    }
    for (const bic of todas(b, /<BIC>([^<]+)<\/BIC>/g)) {
      if (!bicValido(bic))
        throw new ErrorBanca('SEPA_XML_INVALID', 'BIC no válido');
    }
    operaciones += importes.length;
    suma += sumaBloque;
  }
  if (nbCabecera !== operaciones || ctrlCabecera !== suma)
    throw new ErrorBanca(
      'SEPA_CTRLSUM_MISMATCH',
      'NbOfTxs o CtrlSum de cabecera no cuadran con las operaciones',
      { esperado: suma.toString(), declarado: ctrlCabecera.toString() },
    );
  return {
    mensajeId,
    numeroOperaciones: operaciones,
    ctrlSumCentimos: suma,
    ibanOrdenante,
  };
}

/* ──────────────────────────── Norma 43 exacta ──────────────────────────── */

export interface MovimientoNorma43 {
  /** Orden dentro del fichero (desde 0). */
  orden: number;
  oficinaOrigen: string;
  fechaOperacion: string;
  fechaValor: string;
  conceptoComun: string;
  conceptoPropio: string;
  /** Con signo: negativo cargo (debe), positivo abono (haber). */
  importeCentimos: bigint;
  documento: string;
  referencia1: string;
  referencia2: string;
  /** Registros 23 concatenados. */
  concepto: string;
}

export interface CuentaNorma43 {
  entidad: string;
  oficina: string;
  cuenta: string;
  fechaInicial: string;
  fechaFinal: string;
  saldoInicialCentimos: bigint;
  saldoFinalCentimos: bigint;
  divisa: string;
  nombre: string;
  apuntesDebe: number;
  apuntesHaber: number;
  totalDebeCentimos: bigint;
  totalHaberCentimos: bigint;
  movimientos: MovimientoNorma43[];
}

const errorN43 = (linea: number, mensaje: string) =>
  new ErrorBanca('N43_INVALID', `Norma 43, línea ${linea}: ${mensaje}`, {
    linea,
  });

function fechaN43(aammdd: string, linea: number): string {
  if (!/^\d{6}$/.test(aammdd)) throw errorN43(linea, 'fecha no numérica');
  const iso = `20${aammdd.slice(0, 2)}-${aammdd.slice(2, 4)}-${aammdd.slice(4, 6)}`;
  const d = new Date(`${iso}T00:00:00.000Z`);
  if (Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== iso)
    throw errorN43(linea, `fecha ${aammdd} no válida`);
  return iso;
}

function importeN43(campo: string, linea: number): bigint {
  if (!/^\d{14}$/.test(campo)) throw errorN43(linea, 'importe no numérico');
  return BigInt(campo);
}

function signoN43(clave: string, linea: number): 1n | -1n {
  if (clave === '1') return -1n;
  if (clave === '2') return 1n;
  throw errorN43(linea, `clave debe/haber «${clave}» no válida`);
}

/**
 * Extracto Norma 43 exacto. Cada cuenta (registro 11) termina en su registro
 * 33, cuyos apuntes y totales deben coincidir con los registros 22, y el
 * saldo final debe ser saldo inicial + haber − debe. El registro 88 cuenta
 * todos los registros anteriores. Cualquier descuadre lanza `N43_INVALID`.
 */
export function parseNorma43Exacto(texto: string): CuentaNorma43[] {
  const lineas = texto
    .replace(/^\uFEFF/, '')
    .split(/\r?\n/)
    .map((l) => l.replace(/\s+$/, ''))
    .filter((l) => l.length > 0);
  const cuentas: CuentaNorma43[] = [];
  let actual: CuentaNorma43 | null = null;
  let ultimo: MovimientoNorma43 | null = null;
  let orden = 0;
  let fin = false;
  for (let i = 0; i < lineas.length; i++) {
    const n = i + 1;
    if (fin) throw errorN43(n, 'hay registros tras el registro 88');
    const l = lineas[i].padEnd(80, ' ');
    if (l.length !== 80)
      throw errorN43(n, 'el registro no tiene 80 posiciones');
    const tipo = l.slice(0, 2);
    if (tipo === '11') {
      if (actual) throw errorN43(n, 'cuenta sin registro 33 de cierre');
      actual = {
        entidad: l.slice(2, 6),
        oficina: l.slice(6, 10),
        cuenta: l.slice(10, 20),
        fechaInicial: fechaN43(l.slice(20, 26), n),
        fechaFinal: fechaN43(l.slice(26, 32), n),
        saldoInicialCentimos:
          signoN43(l.slice(32, 33), n) * importeN43(l.slice(33, 47), n),
        saldoFinalCentimos: 0n,
        divisa: l.slice(47, 50),
        nombre: l.slice(51, 77).trim(),
        apuntesDebe: 0,
        apuntesHaber: 0,
        totalDebeCentimos: 0n,
        totalHaberCentimos: 0n,
        movimientos: [],
      };
      if (actual.divisa !== '978')
        throw errorN43(n, 'solo se admiten extractos en euros (978)');
      if (actual.fechaFinal < actual.fechaInicial)
        throw errorN43(n, 'fecha final anterior a la inicial');
      ultimo = null;
    } else if (tipo === '22') {
      if (!actual) throw errorN43(n, 'movimiento fuera de una cuenta');
      const importe =
        signoN43(l.slice(27, 28), n) * importeN43(l.slice(28, 42), n);
      if (importe === 0n) throw errorN43(n, 'movimiento de importe cero');
      ultimo = {
        orden: orden++,
        oficinaOrigen: l.slice(6, 10),
        fechaOperacion: fechaN43(l.slice(10, 16), n),
        fechaValor: fechaN43(l.slice(16, 22), n),
        conceptoComun: l.slice(22, 24),
        conceptoPropio: l.slice(24, 27),
        importeCentimos: importe,
        documento: l.slice(42, 52).trim(),
        referencia1: l.slice(52, 64).trim(),
        referencia2: l.slice(64, 80).trim(),
        concepto: '',
      };
      actual.movimientos.push(ultimo);
      if (importe < 0n) {
        actual.apuntesDebe++;
        actual.totalDebeCentimos -= importe;
      } else {
        actual.apuntesHaber++;
        actual.totalHaberCentimos += importe;
      }
    } else if (tipo === '23') {
      if (!ultimo) throw errorN43(n, 'concepto sin movimiento');
      const texto = `${l.slice(4, 42)}${l.slice(42, 80)}`
        .replace(/\s+/g, ' ')
        .trim();
      if (texto) ultimo.concepto = `${ultimo.concepto} ${texto}`.trim();
    } else if (tipo === '24') {
      if (!ultimo) throw errorN43(n, 'equivalencia sin movimiento');
    } else if (tipo === '33') {
      if (!actual) throw errorN43(n, 'cierre sin cuenta');
      const apuntesDebe = Number(l.slice(20, 25));
      const totalDebe = importeN43(l.slice(25, 39), n);
      const apuntesHaber = Number(l.slice(39, 44));
      const totalHaber = importeN43(l.slice(44, 58), n);
      const saldoFinal =
        signoN43(l.slice(58, 59), n) * importeN43(l.slice(59, 73), n);
      if (
        l.slice(2, 20) !== `${actual.entidad}${actual.oficina}${actual.cuenta}`
      )
        throw errorN43(n, 'el cierre no corresponde a la cuenta abierta');
      if (
        apuntesDebe !== actual.apuntesDebe ||
        apuntesHaber !== actual.apuntesHaber ||
        totalDebe !== actual.totalDebeCentimos ||
        totalHaber !== actual.totalHaberCentimos
      )
        throw errorN43(
          n,
          'los totales de control no cuadran con los movimientos',
        );
      if (actual.saldoInicialCentimos + totalHaber - totalDebe !== saldoFinal)
        throw errorN43(n, 'el saldo final no es saldo inicial + haber − debe');
      actual.saldoFinalCentimos = saldoFinal;
      cuentas.push(actual);
      actual = null;
      ultimo = null;
    } else if (tipo === '88') {
      if (actual) throw errorN43(n, 'fin de fichero con una cuenta abierta');
      const registros = Number(l.slice(20, 26));
      if (registros !== i)
        throw errorN43(
          n,
          `el registro 88 declara ${registros} registros y hay ${i}`,
        );
      fin = true;
    } else {
      throw errorN43(n, `tipo de registro «${tipo}» no válido`);
    }
  }
  if (actual) throw errorN43(lineas.length, 'falta el registro 33 de cierre');
  if (!fin) throw errorN43(lineas.length, 'falta el registro 88 de fin');
  if (cuentas.length === 0) throw errorN43(1, 'el fichero no tiene cuentas');
  return cuentas;
}

/** La cuenta del registro 11 (entidad, oficina y cuenta) es la del IBAN español. */
export function cuentaNorma43CoincideIban(
  c: Pick<CuentaNorma43, 'entidad' | 'oficina' | 'cuenta'>,
  iban: string | null | undefined,
): boolean {
  const i = normalizarIban(iban);
  if (!i.startsWith('ES') || i.length !== 24) return false;
  return (
    i.slice(4, 8) === c.entidad &&
    i.slice(8, 12) === c.oficina &&
    i.slice(14, 24) === c.cuenta
  );
}

/* ───────────────────────── conciliación Norma 43 ───────────────────────── */

export interface CandidatoConciliacionObra {
  tipo: 'remesa' | 'vencimiento';
  id: string;
  /** Importe esperado en el extracto, con signo (pago negativo). */
  importeCentimos: bigint;
  fecha: string;
  /** Emisión de la factura: un movimiento anterior no puede liquidarla. */
  desde?: string;
  /** Textos que identifican el documento (número de remesa, factura…). */
  referencias: readonly string[];
  obraId: string | null;
}

export interface MovimientoConciliable {
  id: string;
  fecha: string;
  importeCentimos: bigint;
  texto: string;
  conciliado: boolean;
}

export interface LineaConciliacionObra {
  movimientoId: string;
  estado: EstadoConciliacionN43;
  tipo: 'remesa' | 'vencimiento' | null;
  documentoId: string | null;
  candidatos: string[];
  obraId: string | null;
  /** Movimiento − esperado (0 si cuadra al céntimo). */
  diferenciaCentimos: bigint;
}

const normalizarTexto = (s: string) =>
  s.toUpperCase().replace(/[^A-Z0-9]/g, '');

/**
 * Concilia movimientos contra candidatos, en orden de fecha e id:
 *  1. Si el texto del movimiento cita la referencia de un único candidato
 *     del mismo signo, se enlaza: `exacta` si cuadra al céntimo, si no
 *     `diferencia` con el descuadre.
 *  2. Sin referencia: importe exacto dentro de ±`diasTolerancia`; uno solo
 *     es `exacta`, varios `ambigua`, ninguno `sin_candidato`.
 * Cada candidato se usa una vez. Los movimientos ya conciliados se informan.
 */
export function conciliarMovimientosObra(
  movimientos: readonly MovimientoConciliable[],
  candidatos: readonly CandidatoConciliacionObra[],
  diasTolerancia = 5,
): LineaConciliacionObra[] {
  const usados = new Set<string>();
  const orden = [...movimientos].sort((a, b) =>
    a.fecha === b.fecha ? (a.id < b.id ? -1 : 1) : a.fecha < b.fecha ? -1 : 1,
  );
  const cand = [...candidatos].sort((a, b) =>
    a.fecha === b.fecha ? (a.id < b.id ? -1 : 1) : a.fecha < b.fecha ? -1 : 1,
  );
  const base = (m: MovimientoConciliable): LineaConciliacionObra => ({
    movimientoId: m.id,
    estado: 'sin_candidato',
    tipo: null,
    documentoId: null,
    candidatos: [],
    obraId: null,
    diferenciaCentimos: 0n,
  });
  return orden.map((m) => {
    if (m.conciliado) return { ...base(m), estado: 'ya_conciliado' as const };
    const texto = normalizarTexto(m.texto);
    const mismoSigno = cand.filter(
      (c) =>
        !usados.has(c.id) &&
        (!c.desde || m.fecha >= c.desde) &&
        c.importeCentimos !== 0n &&
        c.importeCentimos < 0n === m.importeCentimos < 0n,
    );
    const porReferencia = mismoSigno.filter((c) =>
      c.referencias.some((r) => {
        const ref = normalizarTexto(r);
        return ref.length >= 4 && texto.includes(ref);
      }),
    );
    const enlazar = (
      c: CandidatoConciliacionObra,
      estado: 'exacta' | 'diferencia',
    ): LineaConciliacionObra => {
      usados.add(c.id);
      return {
        movimientoId: m.id,
        estado,
        tipo: c.tipo,
        documentoId: c.id,
        candidatos: [c.id],
        obraId: c.obraId,
        diferenciaCentimos: m.importeCentimos - c.importeCentimos,
      };
    };
    if (porReferencia.length === 1) {
      const c = porReferencia[0];
      return enlazar(
        c,
        c.importeCentimos === m.importeCentimos ? 'exacta' : 'diferencia',
      );
    }
    const exactos = (porReferencia.length > 1 ? porReferencia : mismoSigno)
      .filter((c) => c.importeCentimos === m.importeCentimos)
      .filter((c) => Math.abs(daysBetween(c.fecha, m.fecha)) <= diasTolerancia);
    if (exactos.length === 1) return enlazar(exactos[0], 'exacta');
    if (exactos.length > 1)
      return {
        ...base(m),
        estado: 'ambigua' as const,
        candidatos: exactos.map((c) => c.id),
      };
    return base(m);
  });
}
