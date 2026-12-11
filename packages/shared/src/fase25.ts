/**
 * Fase 25 — Tesorería y banca en tiempo real (SAP S/4HANA Bank Accounting:
 * Electronic Bank Statement camt.052/053/054, Foreign Currency Valuation,
 * reglas de conciliación automática y Credit Facilities; Oracle Fusion Cash
 * Management: intraday statements, autoreconciliation rules y bank-originated
 * transactions).
 *
 * - `parseCamtIso`: extractos intradía (camt.052 BkToCstmrAcctRpt), de cierre
 *   (camt.053 BkToCstmrStmt) y avisos de abono/adeudo (camt.054
 *   BkToCstmrDbtCdtNtfctn) en la moneda de la cuenta, con clave de
 *   deduplicación por apunte (referencia del banco o fecha+importe+concepto).
 * - Multidivisa: contravalor en euros con el tipo BCE (divisa por 1 EUR),
 *   diferencias de cambio al conciliar (668 / 768) y valoración de saldos.
 * - Conciliación automática por reglas con prioridad, tolerancia, ventana de
 *   fechas (fecha valor), referencia y NIF/tercero; lo ambiguo queda asistido.
 * - Pólizas de crédito: asientos de disposición, amortización, intereses y
 *   comisiones, dispuesto resultante y liquidación de intereses por tramos.
 *
 * Funciones puras, sin base de datos y sin reloj. Importes en céntimos BigInt.
 */

import { z } from 'zod';
import { ErrorBanca, type CandidatoConciliacion } from './banca';
import {
  nodoXml,
  nodosXml,
  parsearXml,
  textoXml,
  type NodoXml,
} from './banca-electronica';
import { daysBetween } from './calculo';
import {
  centsToNumeric,
  fromCents,
  mulDivRound,
  toCents,
  toScaled,
} from './dinero';

type Importe = string | number;

/* ─────────────────────── camt.052 / camt.053 / camt.054 ─────────────────────── */

export const TIPOS_CAMT = ['camt052', 'camt053', 'camt054'] as const;
export type TipoCamt = (typeof TIPOS_CAMT)[number];

export const TIPO_CAMT_LABELS: Record<TipoCamt, string> = {
  camt052: 'Extracto intradía (camt.052)',
  camt053: 'Extracto de cierre (camt.053)',
  camt054: 'Aviso de abono o adeudo (camt.054)',
};

const ESTRUCTURA_CAMT: Record<TipoCamt, { raiz: string; bloque: string }> = {
  camt052: { raiz: 'BkToCstmrAcctRpt', bloque: 'Rpt' },
  camt053: { raiz: 'BkToCstmrStmt', bloque: 'Stmt' },
  camt054: { raiz: 'BkToCstmrDbtCdtNtfctn', bloque: 'Ntfctn' },
};

/** Saldos que abren y cierran un bloque (intradía: ITBD = saldo provisional contabilizado). */
const SALDOS_APERTURA = ['OPBD', 'PRCD'];
const SALDOS_CIERRE = ['CLBD', 'ITBD'];

export interface MovimientoCamtIso {
  transactionDate: string;
  valueDate: string | null;
  /** Con signo, en la moneda de la cuenta (`AAAA.CC`). */
  importe: string;
  concept: string;
  bankReference: string | null;
  endToEndId: string | null;
  contraparte: string | null;
  nifContraparte: string | null;
  /** Clave de deduplicación del apunte. */
  clave: string;
}

export interface BloqueCamt {
  id: string;
  iban: string | null;
  moneda: string;
  saldoApertura: string | null;
  saldoCierre: string | null;
  fechaSaldo: string | null;
  movimientos: MovimientoCamtIso[];
  /** Apuntes no contabilizados (PDNG, INFO): no se importan. */
  omitidos: number;
}

export interface CamtIso {
  tipo: TipoCamt;
  mensajeId: string;
  bloques: BloqueCamt[];
  /** Apuntes repetidos dentro del propio fichero (misma clave). */
  duplicadosEnFichero: number;
}

const invalido = (m: string) => new ErrorBanca('BANK_STATEMENT_INVALID', m);

/** Tipo de mensaje por su elemento raíz (Document/…). */
export function detectarTipoCamt(xml: string): TipoCamt {
  return tipoDeDocumento(parsearXml(xml));
}

function tipoDeDocumento(doc: NodoXml): TipoCamt {
  if (doc.nombre === 'Document') {
    for (const t of TIPOS_CAMT) {
      if (nodoXml(doc, ESTRUCTURA_CAMT[t].raiz)) return t;
    }
  }
  throw invalido(
    'No es un mensaje camt.052, camt.053 ni camt.054 (falta Document/BkToCstmrAcctRpt, BkToCstmrStmt o BkToCstmrDbtCdtNtfctn)',
  );
}

const fechaDe = (n: NodoXml | undefined): string | null => {
  const t = textoXml(n, 'Dt') ?? textoXml(n, 'DtTm');
  return t && /^\d{4}-\d{2}-\d{2}/.test(t) ? t.slice(0, 10) : null;
};

function importeDe(n: NodoXml | undefined, donde: string): bigint {
  const t = n?.texto.trim() ?? '';
  if (!/^\d{1,13}(\.\d{1,2})?$/.test(t)) {
    throw invalido(`Importe no válido en ${donde}: «${t}»`);
  }
  return toCents(t);
}

function conSigno(ind: string | null, c: bigint, donde: string): bigint {
  if (ind === 'CRDT') return c;
  if (ind === 'DBIT') return -c;
  throw invalido(`CdtDbtInd no válido en ${donde}: «${ind ?? ''}»`);
}

const MONEDA = /^[A-Z]{3}$/;

/** Parte relacionada: `Dbtr/Nm` (v2) o `Dbtr/Pty/Nm` (v8). */
function parte(tx: NodoXml | undefined, rol: 'Dbtr' | 'Cdtr') {
  const p = nodoXml(tx, 'RltdPties', rol);
  const pty = nodoXml(p, 'Pty') ?? p;
  const nombre = textoXml(p, 'Nm') ?? textoXml(pty, 'Nm');
  const id =
    textoXml(pty, 'Id', 'OrgId', 'Othr', 'Id') ??
    textoXml(pty, 'Id', 'PrvtId', 'Othr', 'Id');
  return { nombre, id: id ? id.replace(/[\s.-]+/g, '').toUpperCase() : null };
}

/** Clave de deduplicación: la referencia del banco o fecha+importe+concepto. */
export function claveMovimientoBanco(m: {
  transactionDate: string;
  importe: Importe;
  concept: string;
  bankReference: string | null;
}): string {
  return m.bankReference
    ? `ref:${m.bankReference}`
    : `${m.transactionDate}|${centsToNumeric(toCents(m.importe))}|${m.concept}`;
}

/**
 * camt.052 / camt.053 / camt.054 → apuntes contabilizados (`BOOK`) en la
 * moneda de la cuenta. Determinista: mismo fichero, mismos apuntes en el mismo
 * orden. El concepto se compone igual que en `parseCamt053` (Fase 15) para que
 * un apunte intradía y el mismo apunte en el extracto de cierre coincidan.
 * Comprueba apertura + apuntes = saldo final cuando el bloque trae ambos y
 * descarta los repetidos dentro del fichero.
 */
export function parseCamtIso(
  xml: string,
  opciones: { tipo?: TipoCamt } = {},
): CamtIso {
  const doc = parsearXml(xml);
  const tipo = tipoDeDocumento(doc);
  if (opciones.tipo && opciones.tipo !== tipo) {
    throw invalido(
      `Se esperaba ${TIPO_CAMT_LABELS[opciones.tipo]} y el fichero es ${TIPO_CAMT_LABELS[tipo]}`,
    );
  }
  const { raiz: nombreRaiz, bloque } = ESTRUCTURA_CAMT[tipo];
  const raiz = nodoXml(doc, nombreRaiz)!;
  const mensajeId = textoXml(raiz, 'GrpHdr', 'MsgId') ?? '';
  const nodos = nodosXml(raiz, bloque);
  if (nodos.length === 0) {
    throw invalido(`El mensaje no trae ningún ${bloque}`);
  }
  const vistas = new Set<string>();
  let duplicadosEnFichero = 0;
  const bloques = nodos.map((s, k): BloqueCamt => {
    const id = textoXml(s, 'Id') ?? `${mensajeId}#${k + 1}`;
    const acct = nodoXml(s, 'Acct');
    const iban = textoXml(acct, 'Id', 'IBAN');
    const primerImporte =
      nodosXml(s, 'Bal').map((b) => nodoXml(b, 'Amt'))[0] ??
      nodosXml(s, 'Ntry').map((e) => nodoXml(e, 'Amt'))[0];
    const moneda = (
      textoXml(acct, 'Ccy') ??
      primerImporte?.atributos.Ccy ??
      'EUR'
    ).toUpperCase();
    if (!MONEDA.test(moneda)) {
      throw invalido(`Moneda no válida en ${id}: «${moneda}»`);
    }
    const monedaDe = (n: NodoXml | undefined, donde: string) => {
      const ccy = n?.atributos.Ccy;
      if (ccy && ccy.toUpperCase() !== moneda) {
        throw new ErrorBanca(
          'BANK_STATEMENT_CURRENCY_MISMATCH',
          `${donde} está en ${ccy} y la cuenta del bloque ${id} en ${moneda}`,
        );
      }
    };
    let apertura: bigint | null = null;
    let cierre: bigint | null = null;
    let fechaSaldo: string | null = null;
    for (const b of nodosXml(s, 'Bal')) {
      const t =
        textoXml(b, 'Tp', 'CdOrPrtry', 'Cd') ??
        textoXml(b, 'Tp', 'CdOrPrtry', 'Prtry');
      const esApertura = t !== null && SALDOS_APERTURA.includes(t);
      const esCierre = t !== null && SALDOS_CIERRE.includes(t);
      if (!esApertura && !esCierre) continue;
      const amt = nodoXml(b, 'Amt');
      monedaDe(amt, `El saldo ${t}`);
      const v = conSigno(
        textoXml(b, 'CdtDbtInd'),
        importeDe(amt, `el saldo ${t}`),
        `el saldo ${t}`,
      );
      if (esApertura) {
        if (apertura === null) apertura = v;
      } else {
        // El último saldo de cierre o intradía es el vigente.
        cierre = v;
        fechaSaldo = fechaDe(nodoXml(b, 'Dt'));
      }
    }
    let omitidos = 0;
    let suma = 0n;
    const movimientos: MovimientoCamtIso[] = [];
    for (const [j, e] of nodosXml(s, 'Ntry').entries()) {
      const donde = `el apunte ${j + 1} de ${id}`;
      const sts = textoXml(e, 'Sts', 'Cd') ?? textoXml(e, 'Sts');
      if (sts !== 'BOOK') {
        omitidos++;
        continue;
      }
      const amt = nodoXml(e, 'Amt');
      monedaDe(amt, `El importe de ${donde}`);
      const c = conSigno(
        textoXml(e, 'CdtDbtInd'),
        importeDe(amt, donde),
        donde,
      );
      suma += c;
      const contable = fechaDe(nodoXml(e, 'BookgDt'));
      const valor = fechaDe(nodoXml(e, 'ValDt'));
      const fecha = contable ?? valor;
      if (!fecha) throw invalido(`Falta la fecha contable en ${donde}`);
      const tx = nodoXml(e, 'NtryDtls', 'TxDtls');
      const e2e = textoXml(tx, 'Refs', 'EndToEndId');
      const e2eUtil = e2e && e2e !== 'NOTPROVIDED' ? e2e : null;
      const ref =
        textoXml(e, 'AcctSvcrRef') ??
        textoXml(e, 'NtryRef') ??
        textoXml(tx, 'Refs', 'AcctSvcrRef') ??
        e2eUtil;
      const ustrd = nodosXml(nodoXml(tx, 'RmtInf'), 'Ustrd')
        .map((u) => u.texto.trim())
        .filter(Boolean)
        .join(' ');
      const contraparte = parte(tx, c >= 0n ? 'Dbtr' : 'Cdtr');
      const base =
        [ustrd || textoXml(e, 'AddtlNtryInf'), contraparte.nombre]
          .filter(Boolean)
          .join(' · ') ||
        textoXml(e, 'BkTxCd', 'Prtry', 'Cd') ||
        'Movimiento';
      const reverso = textoXml(e, 'RvslInd') === 'true' ? 'Retrocesión: ' : '';
      const concept = [
        `${reverso}${base}`,
        e2eUtil ? `E2E ${e2eUtil}` : null,
        ref && ref !== e2eUtil ? `Ref ${ref}` : null,
      ]
        .filter(Boolean)
        .join(' · ')
        .slice(0, 500);
      const m: MovimientoCamtIso = {
        transactionDate: fecha,
        valueDate: valor,
        importe: centsToNumeric(c),
        concept,
        bankReference: ref,
        endToEndId: e2eUtil,
        contraparte: contraparte.nombre,
        nifContraparte: contraparte.id,
        clave: '',
      };
      m.clave = claveMovimientoBanco(m);
      if (vistas.has(m.clave)) {
        duplicadosEnFichero++;
        continue;
      }
      vistas.add(m.clave);
      movimientos.push(m);
    }
    if (apertura !== null && cierre !== null && apertura + suma !== cierre) {
      throw new ErrorBanca(
        'BANK_STATEMENT_BALANCE_MISMATCH',
        `El bloque ${id} no cuadra: apertura ${centsToNumeric(apertura)} + apuntes ${centsToNumeric(suma)} ≠ saldo ${centsToNumeric(cierre)}`,
      );
    }
    return {
      id,
      iban: iban ? iban.replace(/\s+/g, '').toUpperCase() : null,
      moneda,
      saldoApertura: apertura === null ? null : centsToNumeric(apertura),
      saldoCierre: cierre === null ? null : centsToNumeric(cierre),
      fechaSaldo,
      movimientos,
      omitidos,
    };
  });
  const monedas = new Set(bloques.map((b) => b.moneda));
  if (monedas.size > 1) {
    throw new ErrorBanca(
      'BANK_STATEMENT_CURRENCY_MISMATCH',
      `El mensaje mezcla monedas (${[...monedas].sort().join(', ')}): importa cada cuenta por separado`,
    );
  }
  return { tipo, mensajeId, bloques, duplicadosEnFichero };
}

/* ───────────────────────────── multidivisa ───────────────────────────── */

export const MONEDA_FUNCIONAL = 'EUR';

/** Escala del tipo de cambio: 6 decimales (divisa por 1 EUR, convención BCE). */
const ESCALA_TIPO = 1_000_000n;

function tipoEscalado(tipoCambio: Importe): bigint {
  let t: bigint;
  try {
    t = toScaled(tipoCambio, 6);
  } catch {
    throw new ErrorBanca(
      'BANK_FX_RATE_INVALID',
      `Tipo de cambio no válido: ${tipoCambio}`,
    );
  }
  if (t <= 0n) {
    throw new ErrorBanca(
      'BANK_FX_RATE_INVALID',
      'El tipo de cambio debe ser positivo',
    );
  }
  return t;
}

/**
 * Contravalor en euros (céntimos) de un importe en `moneda` con el tipo
 * «unidades de divisa por 1 EUR»: eur = divisa ÷ tipo, redondeo half-up.
 * En euros, el mismo importe (el tipo se ignora).
 */
export function contravalorEur(
  importe: Importe,
  moneda: string,
  tipoCambio: Importe | null | undefined,
): bigint {
  const c = toCents(importe);
  if (moneda === MONEDA_FUNCIONAL) return c;
  if (tipoCambio === null || tipoCambio === undefined) {
    throw new ErrorBanca(
      'BANK_FX_RATE_REQUIRED',
      `La cuenta opera en ${moneda}: indica el tipo de cambio (${moneda} por 1 EUR)`,
    );
  }
  return mulDivRound(c, ESCALA_TIPO, tipoEscalado(tipoCambio));
}

/** Diferencia máxima de cambio que se admite al conciliar: 10 % del documento. */
export const DIFERENCIA_CAMBIO_MAX_PCT = 10n;

/**
 * Cuadre de un movimiento en divisa (contravalor en euros) con un documento
 * en euros: el documento se liquida por su importe y la diferencia entre lo
 * que el banco movió y lo esperado (documento con su signo, menos la
 * comisión) es diferencia de cambio: positiva = beneficio (768), negativa =
 * pérdida (668). Más del 10 % del documento no se admite.
 */
export function planDiferenciaCambio(p: {
  movimientoEur: Importe;
  signoEsperado: 1 | -1;
  objetivo: Importe;
  comision?: Importe;
}): { bruto: bigint; comision: bigint; diferencia: bigint } {
  const mov = toCents(p.movimientoEur);
  if (mov === 0n || (mov > 0n ? 1 : -1) !== p.signoEsperado) {
    throw new ErrorBanca(
      'BANK_MOVEMENT_DIRECTION_MISMATCH',
      p.signoEsperado > 0
        ? 'Un cargo no puede conciliar un cobro'
        : 'Un abono no puede conciliar un pago',
    );
  }
  const comision = toCents(p.comision ?? 0);
  const objetivo = toCents(p.objetivo);
  if (comision < 0n || objetivo <= 0n) {
    throw new ErrorBanca(
      'BANK_FEE_INVALID',
      'La comisión no puede ser negativa y el documento debe tener importe',
    );
  }
  const esperado = BigInt(p.signoEsperado) * objetivo - comision;
  const diferencia = mov - esperado;
  const abs = diferencia < 0n ? -diferencia : diferencia;
  if (abs * 100n > objetivo * DIFERENCIA_CAMBIO_MAX_PCT) {
    throw new ErrorBanca(
      'BANK_FX_DIFFERENCE_EXCESSIVE',
      `La diferencia de cambio (${centsToNumeric(diferencia)} €) supera el ${DIFERENCIA_CAMBIO_MAX_PCT} % del documento (${centsToNumeric(objetivo)} €)`,
      { diferencia: centsToNumeric(diferencia) },
    );
  }
  return { bruto: objetivo, comision, diferencia };
}

export const CUENTA_DIFERENCIAS_NEGATIVAS_CAMBIO = '6680';
export const CUENTA_DIFERENCIAS_POSITIVAS_CAMBIO = '7680';

interface LineaAsiento {
  cuenta: string;
  debe: string;
  haber: string;
  projectId: null;
  concepto: string;
}

const linea = (
  cuenta: string,
  debe: bigint,
  haber: bigint,
  concepto: string,
): LineaAsiento => ({
  cuenta,
  debe: centsToNumeric(debe),
  haber: centsToNumeric(haber),
  projectId: null,
  concepto,
});

/** Diferencia de cambio realizada: + 5720 a 7680; − 6680 a 5720. */
export function asientoDiferenciaCambio(
  diferencia: Importe,
  concepto: string,
): LineaAsiento[] {
  const d = toCents(diferencia);
  if (d === 0n) return [];
  if (d > 0n) {
    return [
      linea('5720', d, 0n, concepto),
      linea(CUENTA_DIFERENCIAS_POSITIVAS_CAMBIO, 0n, d, concepto),
    ];
  }
  return [
    linea(CUENTA_DIFERENCIAS_NEGATIVAS_CAMBIO, -d, 0n, concepto),
    linea('5720', 0n, -d, concepto),
  ];
}

export interface PosicionCuentaDivisa {
  bankAccountId: string;
  nombre: string;
  moneda: string;
  /** Saldo de los movimientos importados en la divisa. */
  saldoDivisa: Importe;
  /** Su contravalor histórico (suma de los contravalores al importar). */
  saldoEurHistorico: Importe;
}

export interface ValoracionCuentaDivisaDto {
  bankAccountId: string;
  nombre: string;
  moneda: string;
  saldoDivisa: number;
  saldoEurHistorico: number;
  tipoCambio: number | null;
  saldoEurActual: number | null;
  /** Actual − histórico: + beneficio latente, − pérdida latente. */
  diferenciaLatente: number | null;
}

export interface PosicionDivisasDto {
  cuentas: ValoracionCuentaDivisaDto[];
  diferenciaLatenteTotal: number;
  /** Monedas sin tipo de cambio indicado (no se valoran). */
  monedasSinTipo: string[];
}

/**
 * Valoración de los saldos en divisa al tipo indicado (Foreign Currency
 * Valuation sin contabilizar): contravalor actual y diferencia latente frente
 * al histórico. Sin tipo para una moneda, esa cuenta no se valora.
 */
export function valorarPosicionDivisas(
  cuentas: readonly PosicionCuentaDivisa[],
  tipos: Readonly<Record<string, Importe>>,
): PosicionDivisasDto {
  let total = 0n;
  const sinTipo = new Set<string>();
  const salida = [...cuentas]
    .sort(
      (a, b) =>
        a.moneda.localeCompare(b.moneda) ||
        a.nombre.localeCompare(b.nombre) ||
        a.bankAccountId.localeCompare(b.bankAccountId),
    )
    .map((c): ValoracionCuentaDivisaDto => {
      const historico = toCents(c.saldoEurHistorico);
      const tipo = tipos[c.moneda];
      if (tipo === undefined && c.moneda !== MONEDA_FUNCIONAL) {
        sinTipo.add(c.moneda);
        return {
          bankAccountId: c.bankAccountId,
          nombre: c.nombre,
          moneda: c.moneda,
          saldoDivisa: fromCents(toCents(c.saldoDivisa)),
          saldoEurHistorico: fromCents(historico),
          tipoCambio: null,
          saldoEurActual: null,
          diferenciaLatente: null,
        };
      }
      const actual = contravalorEur(c.saldoDivisa, c.moneda, tipo ?? 1);
      const dif = actual - historico;
      total += dif;
      return {
        bankAccountId: c.bankAccountId,
        nombre: c.nombre,
        moneda: c.moneda,
        saldoDivisa: fromCents(toCents(c.saldoDivisa)),
        saldoEurHistorico: fromCents(historico),
        tipoCambio:
          c.moneda === MONEDA_FUNCIONAL ? 1 : Number(String(tipo ?? 1)),
        saldoEurActual: fromCents(actual),
        diferenciaLatente: fromCents(dif),
      };
    });
  return {
    cuentas: salida,
    diferenciaLatenteTotal: fromCents(total),
    monedasSinTipo: [...sinTipo].sort(),
  };
}

/** «USD:1.0845,GBP:0.8571» → { USD: '1.0845', GBP: '0.8571' }. */
export function parsearTiposCambio(
  texto: string | undefined,
): Record<string, string> {
  const salida: Record<string, string> = {};
  for (const parteTexto of (texto ?? '').split(',')) {
    const t = parteTexto.trim();
    if (!t) continue;
    const m = /^([A-Za-z]{3})\s*[:=]\s*(\d{1,7}(?:\.\d{1,6})?)$/.exec(t);
    if (!m) {
      throw new ErrorBanca(
        'BANK_FX_RATE_INVALID',
        `Tipo de cambio no válido: «${t}» (usa MONEDA:tipo, p. ej. USD:1.0845)`,
      );
    }
    tipoEscalado(m[2]);
    salida[m[1].toUpperCase()] = m[2];
  }
  return salida;
}

/* ──────────────────── conciliación automática por reglas ──────────────────── */

export type TipoCandidatoAuto = CandidatoConciliacion['tipo'];

export const TIPOS_CANDIDATO_AUTO = [
  'vencimiento',
  'liquidacion',
  'remesa',
  'devolucion',
  'talon',
] as const satisfies readonly TipoCandidatoAuto[];

export interface ReglaConciliacionEntrada {
  id: string;
  nombre: string;
  prioridad: number;
  /** Diferencia máxima (comisión) que se admite, en euros. */
  toleranciaImporte: Importe;
  ventanaDias: number;
  puntuacionMinima: number;
  exigirReferencia: boolean;
  /** Exige NIF o nombre del tercero en el apunte. */
  exigirTercero: boolean;
  tipos: readonly TipoCandidatoAuto[];
}

export interface MovimientoAutoEntrada {
  id: string;
  /** Contravalor en euros, con signo. */
  importe: Importe;
  fecha: string;
  fechaValor?: string | null;
  concepto: string;
  referencia?: string | null;
  nifContraparte?: string | null;
  /** Moneda original del apunte (null o EUR: euros). */
  moneda?: string | null;
}

export interface CandidatoAutoEntrada extends CandidatoConciliacion {
  nif?: string | null;
}

export interface EmparejamientoAuto {
  movimientoId: string;
  reglaId: string;
  reglaNombre: string;
  tipo: TipoCandidatoAuto;
  documentoId: string;
  descripcion: string;
  puntuacion: number;
  /** Comisión a contabilizar (≥ 0) al conciliar en euros. */
  comision: number;
  /** Diferencia de cambio estimada (movimientos en divisa). */
  diferenciaCambio: number;
  diasDiferencia: number;
  motivos: string[];
}

export type MotivoAsistido = 'ambiguo' | 'bajo_umbral';

export interface MovimientoAsistido {
  movimientoId: string;
  motivo: MotivoAsistido;
  candidatos: {
    tipo: TipoCandidatoAuto;
    documentoId: string;
    puntuacion: number;
    descripcion: string;
  }[];
}

export interface PlanConciliacionAutomatica {
  emparejamientos: EmparejamientoAuto[];
  asistidos: MovimientoAsistido[];
  sinCandidato: string[];
}

function plano(s: string | null | undefined): string {
  return (s ?? '')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, ' ')
    .trim();
}

interface Puntuacion {
  puntuacion: number;
  cuadra: boolean;
  comision: bigint;
  diferenciaCambio: bigint;
  dias: number;
  referencia: boolean;
  tercero: boolean;
  motivos: string[];
}

/**
 * Puntuación de 0 a 100 de un candidato: importe (50 exacto; 25 con comisión
 * dentro de la tolerancia o, en divisa, dentro del margen de cambio), fecha
 * valor en la ventana (hasta 20), referencia en el concepto (25) y NIF (10) o
 * nombre del tercero (5).
 */
export function puntuarCandidatoAuto(
  mov: MovimientoAutoEntrada,
  c: CandidatoAutoEntrada,
  regla: Pick<ReglaConciliacionEntrada, 'toleranciaImporte' | 'ventanaDias'>,
): Puntuacion | null {
  const m = toCents(mov.importe);
  const signo = m >= 0n ? 1 : -1;
  if (c.signo !== signo || m === 0n) return null;
  const esperado = toCents(c.importe);
  if (esperado <= 0n) return null;
  const abs = m < 0n ? -m : m;
  const enDivisa = !!mov.moneda && mov.moneda !== MONEDA_FUNCIONAL;
  const texto = ` ${plano(`${mov.concepto} ${mov.referencia ?? ''}`)} `;
  const motivos: string[] = [];
  let puntos = 0;
  let cuadra = false;
  let comision = 0n;
  let diferenciaCambio = 0n;
  if (enDivisa) {
    const dif = BigInt(c.signo) * (m - BigInt(c.signo) * esperado);
    const d = dif < 0n ? -dif : dif;
    if (d * 100n <= esperado * DIFERENCIA_CAMBIO_MAX_PCT) {
      cuadra = true;
      diferenciaCambio = m - BigInt(c.signo) * esperado;
      puntos += d === 0n ? 50 : 25;
      motivos.push(
        d === 0n
          ? 'contravalor exacto'
          : `contravalor con diferencia de cambio de ${centsToNumeric(diferenciaCambio)} €`,
      );
    }
  } else {
    const com = c.signo > 0 ? esperado - abs : abs - esperado;
    if (com === 0n) {
      cuadra = true;
      puntos += 50;
      motivos.push('importe exacto');
    } else if (com > 0n && com <= toCents(regla.toleranciaImporte)) {
      cuadra = true;
      comision = com;
      puntos += 25;
      motivos.push(`importe con comisión de ${centsToNumeric(com)} €`);
    }
  }
  const fecha = mov.fechaValor ?? mov.fecha;
  const dias = Math.abs(daysBetween(c.fecha, fecha));
  if (dias <= regla.ventanaDias) {
    puntos += Math.round(20 * (1 - dias / (regla.ventanaDias + 1)));
    motivos.push(
      dias === 0 ? 'misma fecha valor' : `${dias} día(s) de diferencia`,
    );
  }
  const ref = c.referencias
    .map(plano)
    .find((r) => r.length >= 4 && texto.includes(r));
  if (ref) {
    puntos += 25;
    motivos.push(`referencia ${ref} en el concepto`);
  }
  const nifMov = plano(mov.nifContraparte).replace(/ /g, '');
  const nifCand = plano(c.nif).replace(/ /g, '');
  const nif =
    nifCand.length >= 5 &&
    (nifMov === nifCand || texto.replace(/ /g, '').includes(nifCand));
  const palabras = plano(c.tercero)
    .split(' ')
    .filter((p) => p.length >= 4);
  const nombre = palabras.some((p) => texto.includes(` ${p} `));
  if (nif) {
    puntos += 10;
    motivos.push('NIF del tercero');
  } else if (nombre) {
    puntos += 5;
    motivos.push('tercero en el concepto');
  }
  return {
    puntuacion: Math.min(100, puntos),
    cuadra,
    comision,
    diferenciaCambio,
    dias,
    referencia: !!ref,
    tercero: nif || nombre,
    motivos,
  };
}

const claveCandidato = (c: { tipo: string; id: string }) => `${c.tipo}:${c.id}`;

/**
 * Plan de conciliación automática (sin efectos): las reglas activas se
 * aplican por prioridad; en cada pasada un movimiento se empareja solo si su
 * mejor candidato elegible es único (sin empate) y no es también el mejor de
 * otro movimiento. Un documento se usa una sola vez. Lo que no se empareja con
 * candidatos posibles queda asistido (ambiguo o bajo el umbral). Determinista.
 */
export function planConciliacionAutomatica(p: {
  movimientos: readonly MovimientoAutoEntrada[];
  candidatos: readonly CandidatoAutoEntrada[];
  reglas: readonly ReglaConciliacionEntrada[];
}): PlanConciliacionAutomatica {
  const reglas = [...p.reglas].sort(
    (a, b) =>
      a.prioridad - b.prioridad || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0),
  );
  const movimientos = [...p.movimientos].sort(
    (a, b) =>
      (a.fecha < b.fecha ? -1 : a.fecha > b.fecha ? 1 : 0) ||
      (a.id < b.id ? -1 : a.id > b.id ? 1 : 0),
  );
  const usados = new Set<string>();
  const emparejados = new Map<string, EmparejamientoAuto>();
  const ambiguos = new Set<string>();

  for (const regla of reglas) {
    const mejores = new Map<
      string,
      { c: CandidatoAutoEntrada; s: Puntuacion }
    >();
    for (const mov of movimientos) {
      if (emparejados.has(mov.id)) continue;
      const elegibles: { c: CandidatoAutoEntrada; s: Puntuacion }[] = [];
      for (const c of p.candidatos) {
        if (!regla.tipos.includes(c.tipo) || usados.has(claveCandidato(c)))
          continue;
        const s = puntuarCandidatoAuto(mov, c, regla);
        if (
          !s ||
          !s.cuadra ||
          s.dias > regla.ventanaDias ||
          s.puntuacion < regla.puntuacionMinima ||
          (regla.exigirReferencia && !s.referencia) ||
          (regla.exigirTercero && !s.tercero)
        )
          continue;
        elegibles.push({ c, s });
      }
      if (elegibles.length === 0) continue;
      elegibles.sort(
        (a, b) =>
          b.s.puntuacion - a.s.puntuacion ||
          a.s.dias - b.s.dias ||
          (claveCandidato(a.c) < claveCandidato(b.c) ? -1 : 1),
      );
      const [primero, segundo] = elegibles;
      if (
        segundo &&
        segundo.s.puntuacion === primero.s.puntuacion &&
        segundo.s.dias === primero.s.dias
      ) {
        ambiguos.add(mov.id);
        continue;
      }
      mejores.set(mov.id, primero);
    }
    // Un mismo documento no puede ser el mejor de dos movimientos.
    const porDocumento = new Map<string, string[]>();
    for (const [movId, { c }] of mejores) {
      const k = claveCandidato(c);
      porDocumento.set(k, [...(porDocumento.get(k) ?? []), movId]);
    }
    for (const [movId, { c, s }] of mejores) {
      const k = claveCandidato(c);
      if ((porDocumento.get(k) ?? []).length > 1) {
        ambiguos.add(movId);
        continue;
      }
      usados.add(k);
      ambiguos.delete(movId);
      emparejados.set(movId, {
        movimientoId: movId,
        reglaId: regla.id,
        reglaNombre: regla.nombre,
        tipo: c.tipo,
        documentoId: c.id,
        descripcion: c.descripcion,
        puntuacion: s.puntuacion,
        comision: fromCents(s.comision),
        diferenciaCambio: fromCents(s.diferenciaCambio),
        diasDiferencia: s.dias,
        motivos: s.motivos,
      });
    }
  }

  const asistidos: MovimientoAsistido[] = [];
  const sinCandidato: string[] = [];
  const reglaAmplia = {
    toleranciaImporte: Math.max(
      0,
      ...p.reglas.map((r) => Number(r.toleranciaImporte)),
    ),
    ventanaDias: Math.max(30, ...p.reglas.map((r) => r.ventanaDias)),
  };
  for (const mov of movimientos) {
    if (emparejados.has(mov.id)) continue;
    const posibles = p.candidatos
      .filter((c) => !usados.has(claveCandidato(c)))
      .map((c) => ({ c, s: puntuarCandidatoAuto(mov, c, reglaAmplia) }))
      .filter(
        (x): x is { c: CandidatoAutoEntrada; s: Puntuacion } =>
          !!x.s && (x.s.cuadra || x.s.referencia) && x.s.puntuacion >= 40,
      )
      .sort(
        (a, b) =>
          b.s.puntuacion - a.s.puntuacion ||
          (claveCandidato(a.c) < claveCandidato(b.c) ? -1 : 1),
      )
      .slice(0, 5);
    if (posibles.length === 0) {
      sinCandidato.push(mov.id);
      continue;
    }
    asistidos.push({
      movimientoId: mov.id,
      motivo: ambiguos.has(mov.id) ? 'ambiguo' : 'bajo_umbral',
      candidatos: posibles.map(({ c, s }) => ({
        tipo: c.tipo,
        documentoId: c.id,
        puntuacion: s.puntuacion,
        descripcion: c.descripcion,
      })),
    });
  }
  return {
    emparejamientos: movimientos
      .map((m) => emparejados.get(m.id))
      .filter((e): e is EmparejamientoAuto => !!e),
    asistidos,
    sinCandidato,
  };
}

/* ──────────────────────────── pólizas de crédito ──────────────────────────── */

export const TIPOS_MOVIMIENTO_POLIZA = [
  'disposicion',
  'amortizacion',
  'intereses',
  'comision',
] as const;
export type TipoMovimientoPoliza = (typeof TIPOS_MOVIMIENTO_POLIZA)[number];

export const TIPO_MOVIMIENTO_POLIZA_LABELS: Record<
  TipoMovimientoPoliza,
  string
> = {
  disposicion: 'Disposición',
  amortizacion: 'Amortización (reintegro)',
  intereses: 'Liquidación de intereses',
  comision: 'Comisión',
};

export const CUENTA_CREDITO_DISPUESTO = '5201';
export const CUENTA_INTERESES_CREDITO = '6623';
export const CUENTA_COMISIONES_CREDITO = '6260';

/**
 * Asiento de un movimiento de póliza (contra la cuenta corriente 5720):
 * disposición 5720 a 5201; amortización 5201 a 5720; intereses 6623 a 5720;
 * comisión 6260 a 5720.
 */
export function asientoMovimientoPoliza(
  tipo: TipoMovimientoPoliza,
  importe: Importe,
  concepto: string,
): LineaAsiento[] {
  const c = toCents(importe);
  if (c <= 0n) {
    throw new ErrorBanca(
      'CREDIT_MOVEMENT_INVALID',
      'El importe del movimiento debe ser positivo',
    );
  }
  const [debe, haber] =
    tipo === 'disposicion'
      ? ['5720', CUENTA_CREDITO_DISPUESTO]
      : tipo === 'amortizacion'
        ? [CUENTA_CREDITO_DISPUESTO, '5720']
        : tipo === 'intereses'
          ? [CUENTA_INTERESES_CREDITO, '5720']
          : [CUENTA_COMISIONES_CREDITO, '5720'];
  return [linea(debe, c, 0n, concepto), linea(haber, 0n, c, concepto)];
}

/** Efecto en el dispuesto: + disposición, − amortización, 0 el resto. */
export function efectoDispuesto(
  tipo: TipoMovimientoPoliza,
  importe: Importe,
): bigint {
  const c = toCents(importe);
  return tipo === 'disposicion' ? c : tipo === 'amortizacion' ? -c : 0n;
}

/**
 * Dispuesto tras registrar (o, con `anular`, tras revertir) un movimiento:
 * nunca por encima del límite ni por debajo de cero.
 */
export function dispuestoTras(p: {
  limite: Importe;
  dispuesto: Importe;
  tipo: TipoMovimientoPoliza;
  importe: Importe;
  anular?: boolean;
}): bigint {
  const limite = toCents(p.limite);
  const actual = toCents(p.dispuesto);
  const efecto = efectoDispuesto(p.tipo, p.importe);
  const nuevo = actual + (p.anular ? -efecto : efecto);
  if (nuevo > limite) {
    throw new ErrorBanca(
      'CREDIT_LINE_LIMIT_EXCEEDED',
      `El dispuesto quedaría en ${centsToNumeric(nuevo)} € y el límite es ${centsToNumeric(limite)} €`,
    );
  }
  if (nuevo < 0n) {
    throw new ErrorBanca(
      'CREDIT_LINE_REPAYMENT_EXCEEDED',
      `No se puede reintegrar más de lo dispuesto (${centsToNumeric(actual)} €)`,
    );
  }
  return nuevo;
}

export interface TramoInteresesDto {
  desde: string;
  /** Exclusivo. */
  hasta: string;
  dias: number;
  saldo: number;
}

export interface InteresesPolizaDto {
  desde: string;
  hasta: string;
  dias: number;
  tipoInteresPct: number;
  base: 360 | 365;
  /** Σ saldo × días (en euros·día). */
  numeros: string;
  intereses: number;
  tramos: TramoInteresesDto[];
  /** Hubo tramos con saldo reconstruido negativo (dispuesto informado a mano). */
  aviso: string | null;
}

/**
 * Liquidación de intereses de una póliza entre `desde` (incluido) y `hasta`
 * (excluido) sobre el dispuesto diario reconstruido hacia atrás desde el
 * actual con los movimientos vigentes (cada uno cuenta desde su fecha):
 * intereses = Σ saldo × días × tipo / (100 × base), half-up al céntimo.
 */
export function liquidacionInteresesPoliza(p: {
  dispuestoActual: Importe;
  movimientos: readonly {
    fecha: string;
    tipo: TipoMovimientoPoliza;
    importe: Importe;
  }[];
  desde: string;
  hasta: string;
  tipoInteresPct: Importe;
  base?: 360 | 365;
}): InteresesPolizaDto {
  const base = p.base ?? 360;
  if (p.hasta <= p.desde) {
    throw new ErrorBanca(
      'CREDIT_INTEREST_PERIOD_INVALID',
      'El período de intereses debe terminar después de empezar',
    );
  }
  const tipo = toScaled(p.tipoInteresPct, 3);
  if (tipo < 0n) {
    throw new ErrorBanca(
      'CREDIT_INTEREST_PERIOD_INVALID',
      'El tipo de interés no puede ser negativo',
    );
  }
  const actual = toCents(p.dispuestoActual);
  const efectos = p.movimientos
    .map((m) => ({ fecha: m.fecha, e: efectoDispuesto(m.tipo, m.importe) }))
    .filter((m) => m.e !== 0n);
  /** Saldo del día `d`: el actual menos lo movido después de `d`. */
  const saldoEn = (d: string) =>
    efectos.reduce((s, m) => (m.fecha > d ? s - m.e : s), actual);
  const cortes = [
    ...new Set(
      efectos.map((m) => m.fecha).filter((f) => f > p.desde && f < p.hasta),
    ),
  ].sort();
  const limites = [p.desde, ...cortes, p.hasta];
  let numeros = 0n;
  let negativo = false;
  const tramos: TramoInteresesDto[] = [];
  for (let i = 0; i < limites.length - 1; i++) {
    const desde = limites[i];
    const hasta = limites[i + 1];
    const dias = daysBetween(desde, hasta);
    let saldo = saldoEn(desde);
    if (saldo < 0n) {
      negativo = true;
      saldo = 0n;
    }
    numeros += saldo * BigInt(dias);
    tramos.push({ desde, hasta, dias, saldo: fromCents(saldo) });
  }
  const intereses = mulDivRound(numeros, tipo, BigInt(base) * 100_000n);
  return {
    desde: p.desde,
    hasta: p.hasta,
    dias: daysBetween(p.desde, p.hasta),
    tipoInteresPct: Number(String(p.tipoInteresPct)),
    base,
    numeros: centsToNumeric(numeros),
    intereses: fromCents(intereses),
    tramos,
    aviso: negativo
      ? 'El dispuesto reconstruido sale negativo en algún tramo (dispuesto informado a mano): ese tramo no devenga intereses'
      : null,
  };
}

/* ─────────────────────────── talones: impresión ─────────────────────────── */

export const SOPORTES_TALON = ['impresion', 'banco'] as const;
export type SoporteTalon = (typeof SOPORTES_TALON)[number];

export const SOPORTE_TALON_LABELS: Record<SoporteTalon, string> = {
  impresion: 'Impreso',
  banco: 'Entregado al banco en soporte',
};

/* ──────────────────────────── contratos (Zod) ──────────────────────────── */

const fecha = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Fecha AAAA-MM-DD');
const importePositivo = z
  .number()
  .finite()
  .positive('El importe debe ser positivo')
  .max(9_999_999_999.99)
  .refine(
    (n) => Math.abs(Math.round(n * 100) - n * 100) < 1e-6,
    'Como máximo dos decimales',
  );
const tipoCambio = z
  .number()
  .finite()
  .positive('El tipo de cambio debe ser positivo')
  .max(1_000_000)
  .refine(
    (n) => Math.abs(Math.round(n * 1e6) - n * 1e6) < 1e-3,
    'Como máximo seis decimales',
  );

export const importarCamtIsoSchema = z.object({
  bankAccountId: z.string().uuid(),
  xml: z.string().min(20).max(5_000_000),
  /** Tipo esperado; si falta, se detecta por el elemento raíz. */
  tipo: z.enum(TIPOS_CAMT).optional(),
  /** Divisa por 1 EUR: obligatorio si la cuenta no opera en euros. */
  tipoCambio: tipoCambio.optional(),
});
export type ImportarCamtIsoInput = z.input<typeof importarCamtIsoSchema>;

const tiposAuto = z
  .array(z.enum(TIPOS_CANDIDATO_AUTO))
  .min(1, 'Indica al menos un tipo de documento')
  .max(5);

const reglaBase = {
  nombre: z.string().trim().min(3).max(80),
  bankAccountId: z.string().uuid().nullish(),
  prioridad: z.number().int().min(1).max(999),
  toleranciaImporte: z
    .number()
    .finite()
    .min(0)
    .max(1000)
    .refine(
      (n) => Math.abs(Math.round(n * 100) - n * 100) < 1e-6,
      'Como máximo dos decimales',
    ),
  ventanaDias: z.number().int().min(0).max(90),
  puntuacionMinima: z.number().int().min(40).max(100),
  exigirReferencia: z.boolean(),
  exigirTercero: z.boolean(),
  tipos: tiposAuto,
  activa: z.boolean(),
};

export const reglaConciliacionCreateSchema = z.object({
  ...reglaBase,
  prioridad: reglaBase.prioridad.default(100),
  toleranciaImporte: reglaBase.toleranciaImporte.default(0),
  ventanaDias: reglaBase.ventanaDias.default(7),
  puntuacionMinima: reglaBase.puntuacionMinima.default(75),
  exigirReferencia: reglaBase.exigirReferencia.default(false),
  exigirTercero: reglaBase.exigirTercero.default(false),
  tipos: tiposAuto.default([...TIPOS_CANDIDATO_AUTO]),
  activa: reglaBase.activa.default(true),
});
export type ReglaConciliacionCreateInput = z.input<
  typeof reglaConciliacionCreateSchema
>;

export const reglaConciliacionUpdateSchema = z
  .object({
    nombre: reglaBase.nombre.optional(),
    prioridad: reglaBase.prioridad.optional(),
    toleranciaImporte: reglaBase.toleranciaImporte.optional(),
    ventanaDias: reglaBase.ventanaDias.optional(),
    puntuacionMinima: reglaBase.puntuacionMinima.optional(),
    exigirReferencia: reglaBase.exigirReferencia.optional(),
    exigirTercero: reglaBase.exigirTercero.optional(),
    tipos: tiposAuto.optional(),
    activa: reglaBase.activa.optional(),
  })
  .refine((u) => Object.values(u).some((v) => v !== undefined), {
    message: 'Indica algún cambio',
  });
export type ReglaConciliacionUpdateInput = z.input<
  typeof reglaConciliacionUpdateSchema
>;

export const conciliacionAutomaticaSchema = z.object({
  bankAccountId: z.string().uuid(),
  /** Solo calcula el plan, sin conciliar. */
  simular: z.boolean().default(false),
  /** Solo movimientos con fecha ≤ `hasta`. */
  hasta: fecha.optional(),
  /** Limita la ejecución a estas reglas (por defecto, todas las activas). */
  reglaIds: z.array(z.string().uuid()).max(50).optional(),
});
export type ConciliacionAutomaticaInput = z.input<
  typeof conciliacionAutomaticaSchema
>;

export const posicionDivisasQuerySchema = z.object({
  /** «USD:1.0845,GBP:0.8571» (divisa por 1 EUR). */
  tipos: z.string().trim().max(400).optional(),
});
export type PosicionDivisasQuery = z.infer<typeof posicionDivisasQuerySchema>;

export const movimientoPolizaSchema = z
  .object({
    tipo: z.enum(TIPOS_MOVIMIENTO_POLIZA),
    fecha,
    /** Obligatorio salvo en intereses (si falta, se calcula). */
    importe: importePositivo.optional(),
    periodoDesde: fecha.optional(),
    periodoHasta: fecha.optional(),
    /** Base de cálculo de los intereses (actual/360 por defecto). */
    base: z.union([z.literal(360), z.literal(365)]).optional(),
    concepto: z.string().trim().max(200).optional(),
    /**
     * Fase 39: liquidar el siguiente periodo pactado de la póliza (desde la
     * última liquidación hasta el fin del mes/trimestre/semestre/año o el
     * vencimiento); excluye `periodoDesde`/`periodoHasta`.
     */
    periodoPactado: z.literal(true).optional(),
  })
  .refine((m) => m.tipo === 'intereses' || m.importe !== undefined, {
    path: ['importe'],
    message: 'Indica el importe',
  })
  .refine(
    (m) =>
      m.tipo !== 'intereses' ||
      (m.periodoPactado === true
        ? m.periodoDesde === undefined && m.periodoHasta === undefined
        : m.periodoDesde !== undefined &&
          m.periodoHasta !== undefined &&
          m.periodoHasta > m.periodoDesde),
    {
      path: ['periodoHasta'],
      message: 'Los intereses llevan su período (desde < hasta)',
    },
  )
  .refine(
    (m) =>
      m.tipo === 'intereses' ||
      (m.periodoDesde === undefined &&
        m.periodoHasta === undefined &&
        m.periodoPactado === undefined),
    { path: ['periodoDesde'], message: 'Solo los intereses llevan período' },
  );
export type MovimientoPolizaInput = z.input<typeof movimientoPolizaSchema>;

export const anularMovimientoPolizaSchema = z.object({
  motivo: z.string().trim().min(3).max(240),
  /** Fecha del contraasiento (por defecto, la del movimiento). */
  fecha: fecha.optional(),
});
export type AnularMovimientoPolizaInput = z.input<
  typeof anularMovimientoPolizaSchema
>;

export const interesesPolizaQuerySchema = z
  .object({
    desde: fecha,
    hasta: fecha,
    base: z.coerce
      .number()
      .refine((b) => b === 360 || b === 365, 'Base 360 o 365')
      .optional(),
  })
  .refine((q) => q.hasta > q.desde, {
    path: ['hasta'],
    message: 'El período termina después de empezar',
  });
export type InteresesPolizaQuery = z.infer<typeof interesesPolizaQuerySchema>;

export const marcarImpresionTalonesSchema = z
  .object({
    talones: z
      .array(
        z.object({
          id: z.string().uuid(),
          /** Versión leída (control optimista por talón). */
          version: z.number().int().positive().optional(),
        }),
      )
      .min(1)
      .max(200),
    soporte: z.enum(SOPORTES_TALON).default('impresion'),
    /** Referencia del soporte entregado al banco o del lote de impresión. */
    referencia: z.string().trim().max(60).optional(),
    /** Volver a marcar talones ya impresos (exige motivo). */
    reimpresion: z.boolean().default(false),
    motivo: z.string().trim().min(3).max(240).optional(),
  })
  .refine((m) => !m.reimpresion || !!m.motivo, {
    path: ['motivo'],
    message: 'Una reimpresión exige motivo',
  })
  .refine(
    (m) => new Set(m.talones.map((t) => t.id)).size === m.talones.length,
    { path: ['talones'], message: 'Talones repetidos' },
  );
export type MarcarImpresionTalonesInput = z.input<
  typeof marcarImpresionTalonesSchema
>;

/* ────────────────────────────────── DTO ────────────────────────────────── */

export interface ImportacionCamtIsoDto {
  statementId: string;
  tipo: TipoCamt;
  /** Ya se había importado este mismo fichero (huella SHA-256). */
  duplicado: boolean;
  mensajeId: string;
  moneda: string;
  tipoCambio: number | null;
  bloques: number;
  total: number;
  imported: number;
  /** Ya importados antes (misma referencia o fecha+importe+concepto). */
  duplicates: number;
  duplicadosEnFichero: number;
  omitidos: number;
  saldoCierre: number | null;
}

export interface ReglaConciliacionDto {
  id: string;
  nombre: string;
  bankAccountId: string | null;
  prioridad: number;
  toleranciaImporte: number;
  ventanaDias: number;
  puntuacionMinima: number;
  exigirReferencia: boolean;
  exigirTercero: boolean;
  tipos: TipoCandidatoAuto[];
  activa: boolean;
  version: number;
}

export interface ResultadoMovimientoAuto extends EmparejamientoAuto {
  estado: 'conciliado' | 'simulado' | 'error';
  errorCode?: string;
  mensaje?: string;
}

export interface ResultadoConciliacionAutomaticaDto {
  bankAccountId: string;
  simulado: boolean;
  reglas: number;
  movimientos: number;
  conciliados: number;
  errores: number;
  resultados: ResultadoMovimientoAuto[];
  asistidos: MovimientoAsistido[];
  sinCandidato: string[];
}

export interface MovimientoPolizaDto {
  id: string;
  creditLineId: string;
  tipo: TipoMovimientoPoliza;
  fecha: string;
  importe: number;
  periodoDesde: string | null;
  periodoHasta: string | null;
  concepto: string;
  asientoId: string | null;
  estado: 'vigente' | 'anulado';
  anuladoEl: string | null;
  motivoAnulacion: string | null;
  dispuestoTras: number;
  version: number;
  creadoEl: string;
}

export interface MarcaImpresionTalonDto {
  id: string;
  numero: string;
  impresoEl: string;
  impresiones: number;
  soporte: SoporteTalon;
  referencia: string | null;
  version: number;
}

export interface MarcaImpresionTalonesDto {
  bankAccountId: string;
  soporte: SoporteTalon;
  /** Huella SHA-256 del soporte (la misma que `GET /tesoreria/soporte-talones`). */
  huella: string;
  talones: MarcaImpresionTalonDto[];
}
