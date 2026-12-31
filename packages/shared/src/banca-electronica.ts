/**
 * Banca electrónica avanzada (Fase 15) — SAP Electronic Bank Statement
 * (camt.053), SEPA Status Reports (pain.002) y Cash Positioning con líneas de
 * crédito y escenarios; Oracle Bank Statement Parsing, Payments Status y Cash
 * Forecasting Scenarios.
 *
 * - Lector XML mínimo y determinista (sin dependencias, sin DTD ni entidades
 *   externas: un `<!DOCTYPE` se rechaza, no hay XXE posible).
 * - `parseCamt053`: extractos ISO 20022 BkToCstmrStmt (camt.053.001.02 a .08):
 *   solo apuntes contabilizados (`BOOK`), en euros, con su referencia del
 *   banco; comprueba que apertura + movimientos = cierre.
 * - `parsePain002`: informes de estado de remesas (CstmrPmtStsRpt) por
 *   partida (EndToEndId) o por grupo, y `planEstadoRemesa` decide qué
 *   partidas se aceptan o se rechazan (las rechazadas se devuelven).
 * - Liquidez: escenarios (optimista, base, pesimista) y líneas de crédito
 *   (pólizas): disponible por día y devolución de lo dispuesto al vencer.
 *
 * Funciones puras, sin base de datos y sin reloj. Importes en céntimos BigInt.
 */

import { z } from 'zod';
import {
  ErrorBanca,
  normalizarHorizontes,
  proyectarLiquidez,
  type CategoriaLiquidez,
  type FlujoLiquidez,
  type HorizonteLiquidez,
} from './banca';
import { addDays } from './calculo';
import {
  periodicidadInteresesSchema,
  type PeriodicidadIntereses,
} from './periodicidad-polizas';
import { centsToNumeric, fromCents, mulDivRound, toCents } from './dinero';

type Importe = string | number;

/* ─────────────────────────── lector XML mínimo ─────────────────────────── */

export interface NodoXml {
  /** Nombre local, sin prefijo de espacio de nombres. */
  nombre: string;
  atributos: Record<string, string>;
  hijos: NodoXml[];
  texto: string;
}

const ENTIDADES: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
};

function decodificar(s: string): string {
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e: string) => {
    if (e[0] === '#') {
      const n =
        e[1] === 'x' || e[1] === 'X'
          ? parseInt(e.slice(2), 16)
          : parseInt(e.slice(1), 10);
      return Number.isFinite(n) ? String.fromCodePoint(n) : m;
    }
    return ENTIDADES[e] ?? m;
  });
}

const local = (n: string) => n.slice(n.indexOf(':') + 1);

/** Marca de orden de bytes (U+FEFF) que algunos bancos anteponen al XML. */
const BOM = String.fromCharCode(0xfeff);

function xmlInvalido(detalle: string): ErrorBanca {
  return new ErrorBanca('BANK_XML_INVALID', `XML no válido: ${detalle}`);
}

/** Árbol del documento; lanza `BANK_XML_INVALID` si está mal formado. */
export function parsearXml(xml: string): NodoXml {
  const src = xml.startsWith(BOM) ? xml.slice(1) : xml;
  const raiz: NodoXml = { nombre: '#doc', atributos: {}, hijos: [], texto: '' };
  const pila: NodoXml[] = [raiz];
  const tag =
    /<(\/?)([A-Za-z_][\w.:-]*)((?:\s+[A-Za-z_][\w.:-]*\s*=\s*(?:"[^"]*"|'[^']*'))*)\s*(\/?)>/y;
  const attr = /([A-Za-z_][\w.:-]*)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
  let i = 0;
  while (i < src.length) {
    const lt = src.indexOf('<', i);
    const actual = pila[pila.length - 1];
    if (lt === -1) {
      if (src.slice(i).trim()) actual.texto += decodificar(src.slice(i));
      break;
    }
    if (lt > i) actual.texto += decodificar(src.slice(i, lt));
    if (src.startsWith('<?', lt)) {
      const fin = src.indexOf('?>', lt);
      if (fin === -1) throw xmlInvalido('declaración sin cerrar');
      i = fin + 2;
      continue;
    }
    if (src.startsWith('<!--', lt)) {
      const fin = src.indexOf('-->', lt);
      if (fin === -1) throw xmlInvalido('comentario sin cerrar');
      i = fin + 3;
      continue;
    }
    if (src.startsWith('<![CDATA[', lt)) {
      const fin = src.indexOf(']]>', lt);
      if (fin === -1) throw xmlInvalido('CDATA sin cerrar');
      actual.texto += src.slice(lt + 9, fin);
      i = fin + 3;
      continue;
    }
    if (src.startsWith('<!', lt)) {
      throw xmlInvalido('no se admiten DOCTYPE ni entidades');
    }
    tag.lastIndex = lt;
    const m = tag.exec(src);
    if (!m) throw xmlInvalido(`etiqueta mal formada en la posición ${lt}`);
    const [entera, cierre, nombre, atributos, autocierre] = m;
    if (cierre) {
      if (pila.length < 2 || local(nombre) !== actual.nombre) {
        throw xmlInvalido(`cierre inesperado </${nombre}>`);
      }
      actual.texto = actual.texto.trim();
      pila.pop();
    } else {
      const nodo: NodoXml = {
        nombre: local(nombre),
        atributos: {},
        hijos: [],
        texto: '',
      };
      for (const a of atributos.matchAll(attr)) {
        nodo.atributos[local(a[1])] = decodificar(a[2] ?? a[3] ?? '');
      }
      actual.hijos.push(nodo);
      if (!autocierre) pila.push(nodo);
    }
    i = lt + entera.length;
  }
  if (pila.length !== 1) throw xmlInvalido('etiquetas sin cerrar');
  const [documento] = raiz.hijos;
  if (!documento || raiz.hijos.length !== 1) {
    throw xmlInvalido('debe haber un único elemento raíz');
  }
  return documento;
}

/** Primer descendiente por la ruta de nombres locales. */
export function nodoXml(
  n: NodoXml | undefined,
  ...ruta: string[]
): NodoXml | undefined {
  let actual = n;
  for (const p of ruta) {
    actual = actual?.hijos.find((h) => h.nombre === p);
    if (!actual) return undefined;
  }
  return actual;
}

/** Hijos directos con ese nombre. */
export function nodosXml(n: NodoXml | undefined, nombre: string): NodoXml[] {
  return n ? n.hijos.filter((h) => h.nombre === nombre) : [];
}

/** Texto del descendiente (recortado) o null. */
export function textoXml(
  n: NodoXml | undefined,
  ...ruta: string[]
): string | null {
  const t = nodoXml(n, ...ruta)?.texto.trim();
  return t ? t : null;
}

/* ───────────────────────────── camt.053 ───────────────────────────── */

export interface MovimientoCamt {
  /** Fecha contable (BookgDt); si falta, la valor. */
  transactionDate: string;
  valueDate: string | null;
  /** Con signo: + abono (CRDT), − cargo (DBIT). */
  amount: number;
  concept: string;
  balanceAfter: null;
  /** AcctSvcrRef, o NtryRef, o EndToEndId. */
  bankReference: string | null;
  endToEndId: string | null;
}

export interface ExtractoCamt {
  id: string;
  iban: string | null;
  moneda: string;
  saldoApertura: number | null;
  saldoCierre: number | null;
  fechaCierre: string | null;
  movimientos: MovimientoCamt[];
  /** Apuntes no contabilizados (PDNG, INFO): no se importan. */
  omitidos: number;
}

export interface Camt053 {
  mensajeId: string;
  extractos: ExtractoCamt[];
}

const fechaDe = (n: NodoXml | undefined): string | null => {
  const t = textoXml(n, 'Dt') ?? textoXml(n, 'DtTm');
  return t && /^\d{4}-\d{2}-\d{2}/.test(t) ? t.slice(0, 10) : null;
};

function importeCamt(n: NodoXml | undefined, donde: string): bigint {
  const t = n?.texto.trim() ?? '';
  if (!/^\d{1,13}(\.\d{1,2})?$/.test(t)) {
    throw new ErrorBanca(
      'BANK_STATEMENT_INVALID',
      `Importe no válido en ${donde}: «${t}»`,
    );
  }
  return toCents(t);
}

function monedaEur(n: NodoXml | undefined, donde: string): void {
  const ccy = n?.atributos.Ccy;
  if (ccy && ccy !== 'EUR') {
    throw new ErrorBanca(
      'BANK_STATEMENT_CURRENCY_UNSUPPORTED',
      `Solo se importan extractos en euros (${donde} en ${ccy})`,
    );
  }
}

const signo = (ind: string | null, c: bigint, donde: string): bigint => {
  if (ind === 'CRDT') return c;
  if (ind === 'DBIT') return -c;
  throw new ErrorBanca(
    'BANK_STATEMENT_INVALID',
    `CdtDbtInd no válido en ${donde}: «${ind ?? ''}»`,
  );
};

/**
 * Extracto camt.053 → movimientos. Determinista: mismo fichero, mismos
 * movimientos en el mismo orden. El concepto incluye la referencia del banco
 * para que dos apuntes iguales del mismo día no colisionen.
 */
export function parseCamt053(xml: string): Camt053 {
  const doc = parsearXml(xml);
  const raiz = doc.nombre === 'Document' ? nodoXml(doc, 'BkToCstmrStmt') : null;
  if (!raiz) {
    throw new ErrorBanca(
      'BANK_STATEMENT_INVALID',
      'No es un extracto camt.053 (falta Document/BkToCstmrStmt)',
    );
  }
  const mensajeId = textoXml(raiz, 'GrpHdr', 'MsgId') ?? '';
  const stmts = nodosXml(raiz, 'Stmt');
  if (stmts.length === 0) {
    throw new ErrorBanca(
      'BANK_STATEMENT_INVALID',
      'El extracto no trae ningún Stmt',
    );
  }
  const extractos = stmts.map((s, k): ExtractoCamt => {
    const id = textoXml(s, 'Id') ?? `${mensajeId}#${k + 1}`;
    const acct = nodoXml(s, 'Acct');
    const iban = textoXml(acct, 'Id', 'IBAN');
    const moneda = textoXml(acct, 'Ccy') ?? 'EUR';
    if (moneda !== 'EUR') {
      throw new ErrorBanca(
        'BANK_STATEMENT_CURRENCY_UNSUPPORTED',
        `Solo se importan extractos en euros (cuenta en ${moneda})`,
      );
    }
    let apertura: bigint | null = null;
    let cierre: bigint | null = null;
    let fechaCierre: string | null = null;
    for (const b of nodosXml(s, 'Bal')) {
      const tipo =
        textoXml(b, 'Tp', 'CdOrPrtry', 'Cd') ??
        textoXml(b, 'Tp', 'CdOrPrtry', 'Prtry');
      if (tipo !== 'OPBD' && tipo !== 'CLBD') continue;
      const amt = nodoXml(b, 'Amt');
      monedaEur(amt, `el saldo ${tipo}`);
      const v = signo(
        textoXml(b, 'CdtDbtInd'),
        importeCamt(amt, `el saldo ${tipo}`),
        `el saldo ${tipo}`,
      );
      if (tipo === 'OPBD') apertura = v;
      else {
        cierre = v;
        fechaCierre = fechaDe(nodoXml(b, 'Dt'));
      }
    }
    let omitidos = 0;
    let suma = 0n;
    const movimientos: MovimientoCamt[] = [];
    for (const [j, e] of nodosXml(s, 'Ntry').entries()) {
      const donde = `el apunte ${j + 1} de ${id}`;
      const sts = textoXml(e, 'Sts', 'Cd') ?? textoXml(e, 'Sts');
      if (sts !== 'BOOK') {
        omitidos++;
        continue;
      }
      const amt = nodoXml(e, 'Amt');
      monedaEur(amt, donde);
      const c = signo(textoXml(e, 'CdtDbtInd'), importeCamt(amt, donde), donde);
      suma += c;
      const contable = fechaDe(nodoXml(e, 'BookgDt'));
      const valor = fechaDe(nodoXml(e, 'ValDt'));
      const fecha = contable ?? valor;
      if (!fecha) {
        throw new ErrorBanca(
          'BANK_STATEMENT_INVALID',
          `Falta la fecha contable en ${donde}`,
        );
      }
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
      const contraparte =
        c >= 0n
          ? textoXml(tx, 'RltdPties', 'Dbtr', 'Nm')
          : textoXml(tx, 'RltdPties', 'Cdtr', 'Nm');
      const base =
        [ustrd || textoXml(e, 'AddtlNtryInf'), contraparte]
          .filter(Boolean)
          .join(' · ') ||
        textoXml(e, 'BkTxCd', 'Prtry', 'Cd') ||
        'Movimiento';
      const reverso = textoXml(e, 'RvslInd') === 'true' ? 'Retrocesión: ' : '';
      const concepto = [
        `${reverso}${base}`,
        e2eUtil ? `E2E ${e2eUtil}` : null,
        ref && ref !== e2eUtil ? `Ref ${ref}` : null,
      ]
        .filter(Boolean)
        .join(' · ');
      movimientos.push({
        transactionDate: fecha,
        valueDate: valor,
        amount: fromCents(c),
        concept: concepto.slice(0, 500),
        balanceAfter: null,
        bankReference: ref,
        endToEndId: e2eUtil,
      });
    }
    if (apertura !== null && cierre !== null && apertura + suma !== cierre) {
      throw new ErrorBanca(
        'BANK_STATEMENT_BALANCE_MISMATCH',
        `El extracto ${id} no cuadra: apertura ${centsToNumeric(apertura)} + movimientos ${centsToNumeric(suma)} ≠ cierre ${centsToNumeric(cierre)}`,
      );
    }
    return {
      id,
      iban: iban ? iban.replace(/\s+/g, '').toUpperCase() : null,
      moneda,
      saldoApertura: apertura === null ? null : fromCents(apertura),
      saldoCierre: cierre === null ? null : fromCents(cierre),
      fechaCierre,
      movimientos,
      omitidos,
    };
  });
  return { mensajeId, extractos };
}

/* ───────────────────────────── pain.002 ───────────────────────────── */

export const ESTADOS_BANCO_ACEPTADA = [
  'ACCP',
  'ACSC',
  'ACSP',
  'ACTC',
  'ACWC',
] as const;
export const ESTADOS_BANCO_PARTIDA = [
  ...ESTADOS_BANCO_ACEPTADA,
  'PDNG',
  'RJCT',
] as const;
export type EstadoBancoPartida = (typeof ESTADOS_BANCO_PARTIDA)[number];

export const ESTADO_BANCO_LABELS: Record<EstadoBancoPartida, string> = {
  ACCP: 'Aceptada',
  ACSC: 'Liquidada',
  ACSP: 'Aceptada en curso',
  ACTC: 'Validada técnicamente',
  ACWC: 'Aceptada con cambios',
  PDNG: 'Pendiente',
  RJCT: 'Rechazada',
};

/** Códigos de motivo SEPA más frecuentes (ISO 20022 ExternalStatusReason). */
export const MOTIVOS_SEPA: Record<string, string> = {
  AC01: 'IBAN incorrecto',
  AC04: 'Cuenta cancelada',
  AC06: 'Cuenta bloqueada',
  AG01: 'Operación no permitida en la cuenta',
  AG02: 'Código de operación no válido',
  AM04: 'Fondos insuficientes',
  AM05: 'Operación duplicada',
  BE05: 'Acreedor no reconocido',
  FF01: 'Formato del fichero no válido',
  MD01: 'Sin mandato',
  MD02: 'Datos del mandato incorrectos',
  MD06: 'Devolución solicitada por el deudor',
  MD07: 'Deudor fallecido',
  MS02: 'Motivo no especificado (cliente)',
  MS03: 'Motivo no especificado (entidad)',
  RC01: 'BIC incorrecto',
  RR04: 'Motivo regulatorio',
  SL01: 'Servicio específico del banco',
};

export interface EstadoPartidaPain002 {
  endToEndId: string;
  estado: EstadoBancoPartida;
  motivo: string | null;
}

export interface Pain002 {
  mensajeId: string;
  fecha: string | null;
  mensajeOriginalId: string;
  tipoMensajeOriginal: string | null;
  /** Estado de grupo (ACCP, RJCT, PART…) o null. */
  estadoGrupo: string | null;
  motivoGrupo: string | null;
  partidas: EstadoPartidaPain002[];
}

const ESTADOS_GRUPO = [...ESTADOS_BANCO_PARTIDA, 'PART', 'RCVD'] as const;

function motivoDe(n: NodoXml | undefined): string | null {
  const infos = nodosXml(n, 'StsRsnInf');
  if (infos.length === 0) return null;
  const partes = infos.map((i) => {
    const cd = textoXml(i, 'Rsn', 'Cd') ?? textoXml(i, 'Rsn', 'Prtry') ?? null;
    const extra = nodosXml(i, 'AddtlInf')
      .map((a) => a.texto.trim())
      .filter(Boolean)
      .join(' ');
    const etiqueta = cd && MOTIVOS_SEPA[cd] ? `${cd} ${MOTIVOS_SEPA[cd]}` : cd;
    return [etiqueta, extra].filter(Boolean).join(': ');
  });
  const t = partes.filter(Boolean).join(' / ');
  return t ? t.slice(0, 240) : null;
}

function estadoValido<T extends readonly string[]>(
  lista: T,
  v: string | null,
  donde: string,
): T[number] | null {
  if (v === null) return null;
  if (!(lista as readonly string[]).includes(v)) {
    throw new ErrorBanca(
      'SEPA_STATUS_REPORT_INVALID',
      `Estado «${v}» no reconocido en ${donde}`,
    );
  }
  return v as T[number];
}

/**
 * Informe de estado pain.002 (CstmrPmtStsRpt, .001.03 a .001.10). El estado
 * de una partida es el de su TxInfAndSts; si no lo trae, hereda el del
 * bloque de pago (OrgnlPmtInfAndSts) o el del grupo, que se aplica a todas.
 */
export function parsePain002(xml: string): Pain002 {
  const doc = parsearXml(xml);
  const raiz =
    doc.nombre === 'Document' ? nodoXml(doc, 'CstmrPmtStsRpt') : null;
  if (!raiz) {
    throw new ErrorBanca(
      'SEPA_STATUS_REPORT_INVALID',
      'No es un informe pain.002 (falta Document/CstmrPmtStsRpt)',
    );
  }
  const grp = nodoXml(raiz, 'OrgnlGrpInfAndSts');
  const mensajeOriginalId = textoXml(grp, 'OrgnlMsgId');
  if (!mensajeOriginalId) {
    throw new ErrorBanca(
      'SEPA_STATUS_REPORT_INVALID',
      'Falta OrgnlGrpInfAndSts/OrgnlMsgId',
    );
  }
  const estadoGrupo = estadoValido(
    ESTADOS_GRUPO,
    textoXml(grp, 'GrpSts'),
    'el grupo',
  );
  const motivoGrupo = motivoDe(grp);
  const partidas: EstadoPartidaPain002[] = [];
  const vistos = new Map<string, EstadoBancoPartida>();
  for (const pmt of nodosXml(raiz, 'OrgnlPmtInfAndSts')) {
    const pmtSts = estadoValido(
      ESTADOS_GRUPO,
      textoXml(pmt, 'PmtInfSts'),
      'el bloque de pago',
    );
    const pmtMotivo = motivoDe(pmt);
    for (const tx of nodosXml(pmt, 'TxInfAndSts')) {
      const e2e = textoXml(tx, 'OrgnlEndToEndId');
      if (!e2e) {
        throw new ErrorBanca(
          'SEPA_STATUS_REPORT_INVALID',
          'Una partida no trae OrgnlEndToEndId',
        );
      }
      const heredado =
        pmtSts && pmtSts !== 'PART' && pmtSts !== 'RCVD'
          ? pmtSts
          : estadoGrupo && estadoGrupo !== 'PART' && estadoGrupo !== 'RCVD'
            ? estadoGrupo
            : null;
      const estado =
        estadoValido(
          ESTADOS_BANCO_PARTIDA,
          textoXml(tx, 'TxSts'),
          `la partida ${e2e}`,
        ) ?? heredado;
      if (!estado) {
        throw new ErrorBanca(
          'SEPA_STATUS_REPORT_INVALID',
          `La partida ${e2e} no trae estado`,
        );
      }
      const previo = vistos.get(e2e);
      if (previo && previo !== estado) {
        throw new ErrorBanca(
          'SEPA_STATUS_REPORT_INVALID',
          `La partida ${e2e} aparece con estados contradictorios`,
        );
      }
      if (previo) continue;
      vistos.set(e2e, estado);
      partidas.push({
        endToEndId: e2e,
        estado,
        motivo: motivoDe(tx) ?? pmtMotivo ?? motivoGrupo,
      });
    }
  }
  const fecha = textoXml(raiz, 'GrpHdr', 'CreDtTm');
  return {
    mensajeId: textoXml(raiz, 'GrpHdr', 'MsgId') ?? '',
    fecha:
      fecha && /^\d{4}-\d{2}-\d{2}/.test(fecha) ? fecha.slice(0, 10) : null,
    mensajeOriginalId,
    tipoMensajeOriginal: textoXml(grp, 'OrgnlMsgNmId'),
    estadoGrupo,
    motivoGrupo,
    partidas,
  };
}

export type AccionEstadoPartida =
  'aceptar' | 'rechazar' | 'pendiente' | 'sin_cambios';

export interface LineaPlanEstado {
  partidaId: string;
  endToEndId: string;
  estado: EstadoBancoPartida;
  motivo: string | null;
  accion: AccionEstadoPartida;
  /** Aviso no bloqueante (p. ej. aceptada una partida ya devuelta). */
  aviso: string | null;
}

/**
 * Qué hacer con cada partida de la remesa según el informe: las rechazadas
 * se devuelven (anulando su liquidación), las aceptadas y pendientes solo
 * anotan su estado. Un EndToEndId que no es de la remesa invalida el informe
 * entero (atomicidad). Un estado de grupo sin detalle se aplica a todas.
 */
export function planEstadoRemesa(x: {
  numeroRemesa: string;
  informe: Pain002;
  partidas: readonly { id: string; endToEndId: string; estado: string }[];
}): { lineas: LineaPlanEstado[] } {
  if (x.informe.mensajeOriginalId !== x.numeroRemesa) {
    throw new ErrorBanca(
      'SEPA_STATUS_REPORT_MISMATCH',
      `El informe es de la remesa ${x.informe.mensajeOriginalId}, no de ${x.numeroRemesa}`,
    );
  }
  const porE2e = new Map(x.partidas.map((p) => [p.endToEndId, p]));
  let estados = x.informe.partidas;
  if (estados.length === 0) {
    const g = x.informe.estadoGrupo;
    if (!g || g === 'PART' || g === 'RCVD') {
      throw new ErrorBanca(
        'SEPA_STATUS_REPORT_INVALID',
        'El informe no trae estado de partidas ni un estado de grupo aplicable',
      );
    }
    estados = x.partidas
      .filter((p) => p.estado !== 'excluida')
      .map((p) => ({
        endToEndId: p.endToEndId,
        estado: g as EstadoBancoPartida,
        motivo: x.informe.motivoGrupo,
      }));
  }
  const desconocidas = estados
    .filter((e) => !porE2e.has(e.endToEndId))
    .map((e) => e.endToEndId);
  if (desconocidas.length > 0) {
    throw new ErrorBanca(
      'SEPA_STATUS_REPORT_UNKNOWN_ITEM',
      `Partidas que no son de la remesa: ${desconocidas.slice(0, 5).join(', ')}`,
      { endToEndIds: desconocidas },
    );
  }
  const lineas = estados
    .map((e): LineaPlanEstado => {
      const p = porE2e.get(e.endToEndId)!;
      const rechazo = e.estado === 'RJCT';
      let accion: AccionEstadoPartida = rechazo
        ? 'rechazar'
        : e.estado === 'PDNG'
          ? 'pendiente'
          : 'aceptar';
      let aviso: string | null = null;
      if (p.estado === 'excluida') {
        accion = 'sin_cambios';
        aviso = 'La partida estaba excluida de la remesa';
      } else if (p.estado === 'devuelta') {
        accion = 'sin_cambios';
        aviso = rechazo
          ? 'La partida ya estaba devuelta'
          : 'El banco la da por buena, pero ya estaba devuelta: revísala';
      }
      return {
        partidaId: p.id,
        endToEndId: e.endToEndId,
        estado: e.estado,
        motivo: e.motivo,
        accion,
        aviso,
      };
    })
    .sort((a, b) => (a.endToEndId < b.endToEndId ? -1 : 1));
  return { lineas };
}

/* ────────────────── liquidez: líneas de crédito y escenarios ────────────────── */

export interface LineaCreditoEntrada {
  id: string;
  limite: Importe;
  dispuesto: Importe;
  inicio: string;
  vencimiento: string;
  activa: boolean;
}

/** Disponible (límite − dispuesto) de las pólizas vigentes en la fecha. */
export function disponibleCreditoEn(
  lineas: readonly LineaCreditoEntrada[],
  fecha: string,
): bigint {
  let total = 0n;
  for (const l of lineas) {
    if (!l.activa || fecha < l.inicio || fecha >= l.vencimiento) continue;
    const d = toCents(l.limite) - toCents(l.dispuesto);
    if (d > 0n) total += d;
  }
  return total;
}

/** Devolución de lo dispuesto de cada póliza que vence dentro del periodo. */
export function flujosVencimientoCredito(
  lineas: readonly LineaCreditoEntrada[],
  desde: string,
  hasta: string,
): FlujoLiquidez[] {
  return lineas
    .filter(
      (l) =>
        l.activa &&
        l.vencimiento >= desde &&
        l.vencimiento <= hasta &&
        toCents(l.dispuesto) > 0n,
    )
    .map((l) => ({
      fecha: l.vencimiento,
      importe: centsToNumeric(-toCents(l.dispuesto)),
      categoria: 'polizas' as CategoriaLiquidez,
    }));
}

export const ESCENARIOS_LIQUIDEZ = ['optimista', 'base', 'pesimista'] as const;
export type EscenarioLiquidez = (typeof ESCENARIOS_LIQUIDEZ)[number];

export const ESCENARIO_LIQUIDEZ_LABELS: Record<EscenarioLiquidez, string> = {
  optimista: 'Optimista',
  base: 'Base',
  pesimista: 'Pesimista',
};

export interface ParametrosEscenario {
  /** % de los cobros previstos (cartera y certificaciones) que se cobra. */
  cobrosPct: number;
  /** Días de retraso de esos cobros. */
  retrasoCobrosDias: number;
  /** % de los pedidos comprometidos que llega a pagarse. */
  comprasPct: number;
}

const CATEGORIAS_COBRO: readonly CategoriaLiquidez[] = [
  'cobros',
  'certificaciones',
];

const pctBp = (pct: number): bigint => BigInt(Math.round(pct * 100));

/**
 * Flujos del escenario (nueva lista, sin mutar la entrada): los cobros
 * previstos se cobran al `cobrosPct` con `retrasoCobrosDias` de retraso y
 * los pedidos comprometidos se pagan al `comprasPct`. El resto, igual.
 */
export function aplicarEscenario(
  flujos: readonly FlujoLiquidez[],
  p: ParametrosEscenario,
): FlujoLiquidez[] {
  return flujos.map((f) => {
    const c = toCents(f.importe);
    if (CATEGORIAS_COBRO.includes(f.categoria) && c > 0n) {
      return {
        fecha:
          p.retrasoCobrosDias > 0
            ? addDays(f.fecha, p.retrasoCobrosDias)
            : f.fecha,
        importe: centsToNumeric(mulDivRound(c, pctBp(p.cobrosPct), 10_000n)),
        categoria: f.categoria,
      };
    }
    if (f.categoria === 'compras' && c < 0n) {
      return {
        fecha: f.fecha,
        importe: centsToNumeric(mulDivRound(c, pctBp(p.comprasPct), 10_000n)),
        categoria: f.categoria,
      };
    }
    return { ...f };
  });
}

export interface HorizonteEscenarioDto extends HorizonteLiquidez {
  /** Disponible de pólizas al final del horizonte. */
  creditoDisponible: number;
  /** Mínimo día a día de saldo + crédito disponible. */
  liquidezMinima: number;
  fechaLiquidezMinima: string;
  /** El saldo baja de cero pero el crédito disponible lo cubre. */
  cubiertaConCredito: boolean;
  /** Ni con el crédito disponible: falta liquidez. */
  tensionConCredito: boolean;
}

export interface EscenarioLiquidezDto {
  escenario: EscenarioLiquidez;
  parametros: ParametrosEscenario;
  horizontes: HorizonteEscenarioDto[];
}

/**
 * Proyección por escenario con las pólizas: el saldo de cada día se compara
 * con el crédito disponible ese día (las pólizas dejan de contar al vencer y
 * su dispuesto se devuelve como salida `polizas`, que debe venir en
 * `flujos`). Determinista y sin mutar las entradas.
 */
export function escenariosLiquidez(p: {
  desde: string;
  horizontes: readonly number[];
  saldoInicial: Importe;
  flujos: readonly FlujoLiquidez[];
  lineasCredito: readonly LineaCreditoEntrada[];
  parametros: Record<EscenarioLiquidez, ParametrosEscenario>;
}): EscenarioLiquidezDto[] {
  const horizontes = normalizarHorizontes(p.horizontes);
  const maximo = horizontes[horizontes.length - 1];
  const inicial = toCents(p.saldoInicial);
  const credito: bigint[] = [];
  for (let d = 0; d <= maximo; d++) {
    credito.push(disponibleCreditoEn(p.lineasCredito, addDays(p.desde, d)));
  }
  return ESCENARIOS_LIQUIDEZ.map((escenario) => {
    const parametros = p.parametros[escenario];
    const flujos = aplicarEscenario(p.flujos, parametros);
    const proy = proyectarLiquidez({
      desde: p.desde,
      horizontes,
      saldoInicial: p.saldoInicial,
      flujos,
    });
    const fin = addDays(p.desde, maximo);
    const porDia = new Map<string, bigint>();
    for (const f of flujos) {
      const fecha = f.fecha < p.desde ? p.desde : f.fecha;
      if (fecha > fin) continue;
      porDia.set(fecha, (porDia.get(fecha) ?? 0n) + toCents(f.importe));
    }
    const salida = proy.horizontes.map((h): HorizonteEscenarioDto => {
      let saldo = inicial;
      let minimo: bigint | null = null;
      let fechaMinimo = p.desde;
      for (let d = 0; d <= h.dias; d++) {
        const dia = addDays(p.desde, d);
        saldo += porDia.get(dia) ?? 0n;
        const liquidez = saldo + credito[d];
        if (minimo === null || liquidez < minimo) {
          minimo = liquidez;
          fechaMinimo = dia;
        }
      }
      const liqMin = minimo ?? inicial;
      return {
        ...h,
        creditoDisponible: fromCents(credito[h.dias]),
        liquidezMinima: fromCents(liqMin),
        fechaLiquidezMinima: fechaMinimo,
        cubiertaConCredito: h.tension && liqMin >= 0n,
        tensionConCredito: liqMin < 0n,
      };
    });
    return { escenario, parametros: { ...parametros }, horizontes: salida };
  });
}

/* ──────────────────────────── contratos (Zod) ──────────────────────────── */

const fecha = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Fecha AAAA-MM-DD');
/** Ficheros XML enviados como texto (JSON): hasta ~5 MB. */
const xmlTexto = z.string().min(20).max(5_000_000);

export const importarCamtSchema = z.object({
  bankAccountId: z.string().uuid(),
  xml: xmlTexto,
});
export type ImportarCamtInput = z.input<typeof importarCamtSchema>;

export const estadoRemesaSchema = z.object({
  xml: xmlTexto,
  /** Fecha contable de las devoluciones (por defecto, la del informe). */
  fecha: fecha.optional(),
});
export type EstadoRemesaInput = z.input<typeof estadoRemesaSchema>;

const importeLinea = z
  .number()
  .finite()
  .min(0)
  .max(9_999_999_999.99)
  .refine(
    (n) => Math.abs(Math.round(n * 100) - n * 100) < 1e-6,
    'Como máximo dos decimales',
  );
const pct = z.number().finite().min(0).max(200);

export const lineaCreditoCreateSchema = z
  .object({
    entidad: z.string().trim().min(2).max(120),
    referencia: z.string().trim().min(1).max(40),
    bankAccountId: z.string().uuid().nullish(),
    limite: importeLinea.refine((n) => n > 0, 'El límite debe ser positivo'),
    dispuesto: importeLinea.default(0),
    inicio: fecha,
    vencimiento: fecha,
    tipoInteresPct: z.number().finite().min(0).max(100).nullish(),
    /** Fase 39 (0113): periodicidad pactada de liquidación (mensual por defecto). */
    periodicidadIntereses: periodicidadInteresesSchema.optional(),
  })
  .refine((l) => l.vencimiento > l.inicio, {
    path: ['vencimiento'],
    message: 'El vencimiento es posterior al inicio',
  })
  .refine((l) => l.dispuesto <= l.limite, {
    path: ['dispuesto'],
    message: 'Lo dispuesto no supera el límite',
  });
export type LineaCreditoCreateInput = z.input<typeof lineaCreditoCreateSchema>;

export const lineaCreditoUpdateSchema = z
  .object({
    limite: importeLinea.refine((n) => n > 0).optional(),
    dispuesto: importeLinea.optional(),
    vencimiento: fecha.optional(),
    tipoInteresPct: z.number().finite().min(0).max(100).nullish(),
    /** Fase 39 (0113): periodicidad pactada de liquidación. */
    periodicidadIntereses: periodicidadInteresesSchema.optional(),
    /** Cancelar la póliza (exige dispuesto cero). */
    cancelar: z
      .object({ fecha, motivo: z.string().trim().min(3).max(240) })
      .optional(),
  })
  .refine((u) => Object.values(u).some((v) => v !== undefined), {
    message: 'Indica algún cambio',
  });
export type LineaCreditoUpdateInput = z.input<typeof lineaCreditoUpdateSchema>;

export const configuracionLiquidezSchema = z.object({
  /** Horizontes por defecto, p. ej. «7,30,60,90,180». */
  horizontes: z.string().trim().max(60),
  plazoCobroDias: z.number().int().min(0).max(365),
  plazoPagoDias: z.number().int().min(0).max(365),
  pesimistaCobrosPct: pct.max(100),
  pesimistaRetrasoDias: z.number().int().min(0).max(365),
  optimistaComprasPct: pct.max(100),
  /** Fase 38.2: restar los intereses previstos de las pólizas (por defecto sí). */
  interesesPolizas: z.boolean().default(true),
});
export type ConfiguracionLiquidezInput = z.input<
  typeof configuracionLiquidezSchema
>;

export const CONFIGURACION_LIQUIDEZ_DEFECTO = {
  horizontes: '7,30,60,90',
  plazoCobroDias: 60,
  plazoPagoDias: 60,
  pesimistaCobrosPct: 80,
  pesimistaRetrasoDias: 30,
  optimistaComprasPct: 90,
  interesesPolizas: true,
} as const;

/** Parámetros de los tres escenarios a partir de la configuración. */
export function parametrosEscenarios(c: {
  pesimistaCobrosPct: number;
  pesimistaRetrasoDias: number;
  optimistaComprasPct: number;
}): Record<EscenarioLiquidez, ParametrosEscenario> {
  return {
    optimista: {
      cobrosPct: 100,
      retrasoCobrosDias: 0,
      comprasPct: c.optimistaComprasPct,
    },
    base: { cobrosPct: 100, retrasoCobrosDias: 0, comprasPct: 100 },
    pesimista: {
      cobrosPct: c.pesimistaCobrosPct,
      retrasoCobrosDias: c.pesimistaRetrasoDias,
      comprasPct: 100,
    },
  };
}

/** Configuración válida (horizontes normalizados) o error LIQ_HORIZON_INVALID. */
export function validarConfiguracionLiquidez(
  c: ConfiguracionLiquidezInput,
): ConfiguracionLiquidezInput & { horizontes: string } {
  const d = configuracionLiquidezSchema.parse(c);
  return { ...d, horizontes: normalizarHorizontes(d.horizontes).join(',') };
}

/* ────────────────────────────────── DTO ────────────────────────────────── */

export interface ImportacionCamtDto {
  statementId: string;
  /** Ya se había importado este mismo fichero (huella SHA-256). */
  duplicado: boolean;
  mensajeId: string;
  extractos: number;
  total: number;
  imported: number;
  duplicates: number;
  omitidos: number;
  saldoCierre: number | null;
}

export interface InformeEstadoRemesaDto {
  id: string;
  remesaId: string;
  mensajeId: string;
  mensajeOriginalId: string;
  estadoGrupo: string | null;
  fecha: string;
  aceptadas: number;
  rechazadas: number;
  pendientes: number;
  devueltas: number;
  huella: string;
  creadoEl: string;
  lineas?: LineaPlanEstado[];
}

export interface ResultadoEstadoRemesaDto {
  duplicado: boolean;
  informe: InformeEstadoRemesaDto;
}

export interface LineaCreditoDto {
  id: string;
  entidad: string;
  referencia: string;
  bankAccountId: string | null;
  limite: number;
  dispuesto: number;
  disponible: number;
  inicio: string;
  vencimiento: string;
  tipoInteresPct: number | null;
  /** Fase 39 (0113): periodicidad pactada de liquidación de intereses. */
  periodicidadIntereses: PeriodicidadIntereses;
  activa: boolean;
  canceladaEl: string | null;
  motivoCancelacion: string | null;
  version: number;
}

export interface ConfiguracionLiquidezDto {
  horizontes: string;
  plazoCobroDias: number;
  plazoPagoDias: number;
  pesimistaCobrosPct: number;
  pesimistaRetrasoDias: number;
  optimistaComprasPct: number;
  interesesPolizas: boolean;
  /** 0 si aún no se ha guardado (valores por defecto). */
  version: number;
}

export interface CreditoLiquidezDto {
  lineas: LineaCreditoDto[];
  limiteTotal: number;
  dispuestoTotal: number;
  disponibleHoy: number;
}
