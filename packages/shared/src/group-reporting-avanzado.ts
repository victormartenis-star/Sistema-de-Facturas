/**
 * Group Reporting avanzado (Fase 18): SAP S/4HANA Group Reporting
 * (Intercompany Matching & Reconciliation, Consolidation of Investments) y
 * Oracle FCC, sobre las NOFCAC (RD 1159/2010, modificado por el RD 602/2016).
 *
 * - Casación intragrupo documento a documento (factura del vendedor contra
 *   la recibida por el comprador) con la diferencia del par explicada al
 *   céntimo por clase (importe, corte de periodo, solo en un lado).
 * - Eliminaciones intragrupo aplicadas (persistidas) con huella canónica: la
 *   re-ejecución no duplica (sin cambios / sustituye / anula).
 * - Primera consolidación a valor razonable y amortización (vida útil, 10
 *   años por defecto) y deterioro del fondo de comercio de consolidación.
 * - Estados consolidados con los epígrafes NOFCAC (balance y PyG, modelo
 *   normal) desde los saldos consolidados por cuenta, y su exportación CSV.
 *
 * Todo puro y en céntimos BigInt; no muta las entradas ni lee el reloj.
 */

import { z } from 'zod';
import {
  centsToNumeric,
  fromCents,
  mulDivRound,
  applyPct,
  sumCents,
  toCents,
  toScaled,
} from './dinero';
import {
  CUENTA_RESERVAS_CONSOLIDADAS,
  CUENTA_RESULTADOS_ANTERIORES,
  type AjusteConsolidacion,
  type LineaAjusteConsolidacion,
  type SociedadConsolidable,
} from './calculo';
import { toCsv, type ExportColumn } from './exportacion';
import type { Transiciones } from './maquina-estados';

type Importe = string | number;

const fecha = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'Formato esperado: AAAA-MM-DD');

const importePositivo = z
  .number()
  .finite()
  .positive('El importe debe ser positivo')
  .max(999_999_999_999.99)
  .refine(
    (n) => Math.abs(Math.round(n * 100) - n * 100) < 1e-6,
    'Como máximo dos decimales',
  );

const motivo = z.string().trim().min(3).max(240);

/* ─────────────────────── casación intragrupo ─────────────────────── */

export const CLASES_CASACION_INTRAGRUPO = [
  'casada',
  'diferencia_importe',
  'diferencia_periodo',
  'solo_vendedor',
  'solo_comprador',
] as const;
export type ClaseCasacionIntragrupo =
  (typeof CLASES_CASACION_INTRAGRUPO)[number];

export const CLASE_CASACION_LABELS: Record<ClaseCasacionIntragrupo, string> = {
  casada: 'Casada',
  diferencia_importe: 'Diferencia de importe',
  diferencia_periodo: 'Corte de periodo',
  solo_vendedor: 'Solo registrada por el vendedor',
  solo_comprador: 'Solo registrada por el comprador',
};

/** Factura intragrupo de un lado (venta del vendedor o compra del comprador). */
export interface DocumentoIntragrupo {
  id: string;
  /** Número de la factura del vendedor (en la compra, el del proveedor). */
  numero: string;
  fecha: string;
  /** Base imponible en la moneda funcional del lado. */
  base: Importe;
}

export interface LadoPartidaIntragrupo {
  id: string;
  fecha: string;
  base: number;
}

export interface PartidaCasacionIntragrupo {
  clase: ClaseCasacionIntragrupo;
  /** Número normalizado (solo letras y dígitos, en mayúsculas). */
  numero: string;
  vendedor: LadoPartidaIntragrupo | null;
  comprador: LadoPartidaIntragrupo | null;
  /** Aportación a la diferencia del periodo (ventas − compras). */
  impacto: number;
  explicacion: string;
}

export interface CasacionIntragrupoCalculo {
  ventas: number;
  compras: number;
  /** ventas − compras del periodo: igual a la suma de `impacto`. */
  diferencia: number;
  porClase: Record<
    ClaseCasacionIntragrupo,
    { partidas: number; importe: number }
  >;
  partidas: PartidaCasacionIntragrupo[];
}

export function normalizarNumeroDocumento(numero: string): string {
  return numero.replace(/[^A-Za-z0-9]/g, '').toUpperCase();
}

const ordenDoc = (a: DocumentoIntragrupo, b: DocumentoIntragrupo) =>
  a.fecha < b.fecha
    ? -1
    : a.fecha > b.fecha
      ? 1
      : a.id < b.id
        ? -1
        : a.id > b.id
          ? 1
          : 0;

/**
 * Casación documento a documento de un par vendedor → comprador. Las
 * facturas se emparejan por número normalizado (si se repite, por orden de
 * fecha e id). Se informan las partidas con algún lado en el periodo; la
 * suma de sus `impacto` es exactamente la diferencia ventas − compras del
 * periodo, así que la diferencia queda explicada al céntimo:
 *  - `casada`: ambos lados en el periodo y mismo importe (impacto 0);
 *  - `diferencia_importe`: ambos lados en el periodo con importes distintos;
 *  - `diferencia_periodo`: la contrapartida existe fuera del periodo (corte);
 *  - `solo_vendedor` / `solo_comprador`: sin contrapartida registrada.
 * Los documentos pueden ir en cualquier orden y fuera del periodo (para
 * detectar el corte); no se mutan.
 */
export function casarDocumentosIntragrupo(p: {
  desde: string;
  hasta: string;
  ventas: readonly DocumentoIntragrupo[];
  compras: readonly DocumentoIntragrupo[];
}): CasacionIntragrupoCalculo {
  const enPeriodo = (d: DocumentoIntragrupo) =>
    d.fecha >= p.desde && d.fecha <= p.hasta;
  const agrupar = (docs: readonly DocumentoIntragrupo[]) => {
    const m = new Map<string, DocumentoIntragrupo[]>();
    for (const d of [...docs].sort(ordenDoc)) {
      const k = normalizarNumeroDocumento(d.numero);
      m.set(k, [...(m.get(k) ?? []), d]);
    }
    return m;
  };
  const v = agrupar(p.ventas);
  const c = agrupar(p.compras);
  const numeros = [...new Set([...v.keys(), ...c.keys()])].sort();
  const lado = (d: DocumentoIntragrupo | undefined) =>
    d ? { id: d.id, fecha: d.fecha, base: fromCents(toCents(d.base)) } : null;
  const porClase = Object.fromEntries(
    CLASES_CASACION_INTRAGRUPO.map((k) => [k, { partidas: 0, cents: 0n }]),
  ) as Record<ClaseCasacionIntragrupo, { partidas: number; cents: bigint }>;
  const partidas: PartidaCasacionIntragrupo[] = [];
  let ventas = 0n;
  let compras = 0n;
  for (const numero of numeros) {
    const vs = v.get(numero) ?? [];
    const cs = c.get(numero) ?? [];
    const n = Math.max(vs.length, cs.length);
    for (let i = 0; i < n; i++) {
      const dv = vs[i];
      const dc = cs[i];
      const vIn = dv !== undefined && enPeriodo(dv);
      const cIn = dc !== undefined && enPeriodo(dc);
      if (!vIn && !cIn) continue;
      const bv = vIn ? toCents(dv.base) : 0n;
      const bc = cIn ? toCents(dc.base) : 0n;
      ventas += bv;
      compras += bc;
      const impacto = bv - bc;
      let clase: ClaseCasacionIntragrupo;
      let explicacion: string;
      if (dv && dc && vIn && cIn) {
        if (impacto === 0n) {
          clase = 'casada';
          explicacion = 'Mismo importe en ambas sociedades';
        } else {
          clase = 'diferencia_importe';
          explicacion = `El vendedor registra ${centsToNumeric(bv)} y el comprador ${centsToNumeric(bc)}`;
        }
      } else if (dv && dc) {
        clase = 'diferencia_periodo';
        explicacion = vIn
          ? `El comprador la registra fuera del periodo (${dc.fecha})`
          : `El vendedor la registra fuera del periodo (${dv.fecha})`;
      } else if (dv) {
        clase = 'solo_vendedor';
        explicacion = 'El comprador no ha registrado la factura';
      } else {
        clase = 'solo_comprador';
        explicacion = 'El vendedor no ha registrado la factura';
      }
      porClase[clase].partidas += 1;
      porClase[clase].cents += impacto;
      partidas.push({
        clase,
        numero,
        vendedor: lado(dv),
        comprador: lado(dc),
        impacto: fromCents(impacto),
        explicacion,
      });
    }
  }
  return {
    ventas: fromCents(ventas),
    compras: fromCents(compras),
    diferencia: fromCents(ventas - compras),
    porClase: Object.fromEntries(
      CLASES_CASACION_INTRAGRUPO.map((k) => [
        k,
        {
          partidas: porClase[k].partidas,
          importe: fromCents(porClase[k].cents),
        },
      ]),
    ) as CasacionIntragrupoCalculo['porClase'],
    partidas,
  };
}

/* ─────────────── eliminaciones intragrupo aplicadas ─────────────── */

export const TIPOS_ELIMINACION_INTRAGRUPO = ['operaciones', 'saldos'] as const;
export type TipoEliminacionIntragrupo =
  (typeof TIPOS_ELIMINACION_INTRAGRUPO)[number];

export const ESTADOS_ELIMINACION_INTRAGRUPO = ['aplicada', 'anulada'] as const;
export type EstadoEliminacionIntragrupo =
  (typeof ESTADOS_ELIMINACION_INTRAGRUPO)[number];

/** Una eliminación anulada no revive: se vuelve a aplicar. */
export const ELIMINACION_INTRAGRUPO_TRANSITIONS: Transiciones<EstadoEliminacionIntragrupo> =
  { aplicada: ['anulada'], anulada: [] };

export const ESTADOS_DETERIORO_FONDO_COMERCIO = ['vigente', 'anulado'] as const;
export type EstadoDeterioroFondoComercio =
  (typeof ESTADOS_DETERIORO_FONDO_COMERCIO)[number];
export const DETERIORO_FONDO_COMERCIO_TRANSITIONS: Transiciones<EstadoDeterioroFondoComercio> =
  { vigente: ['anulado'], anulado: [] };

/** Clave natural de una eliminación dentro de un periodo. */
export function claveEliminacionIntragrupo(
  vendedor: string,
  comprador: string,
  tipo: TipoEliminacionIntragrupo,
): string {
  return `${vendedor}|${comprador}|${tipo}`;
}

/**
 * Huella canónica de las líneas de un ajuste (orden y formato estables): dos
 * ejecuciones con los mismos datos dan la misma huella.
 */
export function huellaLineasAjuste(
  lineas: readonly LineaAjusteConsolidacion[],
): string {
  return lineas
    .map(
      (l) =>
        `${l.cuenta}:${centsToNumeric(toCents(l.debe))}:${centsToNumeric(toCents(l.haber))}`,
    )
    .sort()
    .join(';');
}

export interface EliminacionVigente {
  id: string;
  clave: string;
  huella: string;
}

/**
 * Plan idempotente de re-ejecución: lo propuesto que ya está aplicado con la
 * misma huella no se toca; lo que cambió se sustituye (anula + crea); lo
 * aplicado que ya no se propone se anula; lo nuevo se crea.
 */
export function planEliminacionesIntragrupo(
  vigentes: readonly EliminacionVigente[],
  propuestas: readonly { clave: string; huella: string }[],
): {
  crear: string[];
  sustituir: { id: string; clave: string }[];
  sinCambios: { id: string; clave: string }[];
  anular: { id: string; clave: string }[];
} {
  const porClave = new Map(vigentes.map((v) => [v.clave, v]));
  const propuestasClaves = new Set(propuestas.map((p) => p.clave));
  const crear: string[] = [];
  const sustituir: { id: string; clave: string }[] = [];
  const sinCambios: { id: string; clave: string }[] = [];
  for (const p of [...propuestas].sort((a, b) =>
    a.clave < b.clave ? -1 : a.clave > b.clave ? 1 : 0,
  )) {
    const v = porClave.get(p.clave);
    if (!v) crear.push(p.clave);
    else if (v.huella === p.huella)
      sinCambios.push({ id: v.id, clave: v.clave });
    else sustituir.push({ id: v.id, clave: v.clave });
  }
  const anular = vigentes
    .filter((v) => !propuestasClaves.has(v.clave))
    .map((v) => ({ id: v.id, clave: v.clave }))
    .sort((a, b) => (a.clave < b.clave ? -1 : a.clave > b.clave ? 1 : 0));
  return { crear, sustituir, sinCambios, anular };
}

/* ─────────── primera consolidación y fondo de comercio ─────────── */

/** Amortización acumulada del fondo de comercio de consolidación (PGC 2804). */
export const CUENTA_AMORTIZACION_FONDO_COMERCIO = '2804';
/** Deterioro de valor del fondo de comercio de consolidación (PGC 2904). */
export const CUENTA_DETERIORO_FONDO_COMERCIO = '2904';
/** Amortización del inmovilizado intangible (PGC 680). */
export const CUENTA_GASTO_AMORTIZACION_FONDO_COMERCIO = '6800';
/** Pérdidas por deterioro del inmovilizado intangible (PGC 690). */
export const CUENTA_GASTO_DETERIORO_FONDO_COMERCIO = '6900';
/** Plusvalía (minusvalía) asignada a activos en la toma de control. */
export const CUENTA_AJUSTE_VALOR_RAZONABLE = '2190';
/** Vida útil presunta del fondo de comercio (NOFCAC art. 26, RD 602/2016). */
export const VIDA_UTIL_FONDO_COMERCIO_MESES = 120;

export interface PrimeraConsolidacionCalculo {
  /** PN contable (100 %) + ajuste a valor razonable. */
  patrimonioValorRazonable: number;
  participacionDominante: number;
  sociosExternos: number;
  fondoComercio: number;
  diferenciaNegativa: number;
}

/**
 * Primera consolidación (NOFCAC arts. 22–26) por integración global: los
 * fondos propios a valor razonable (PN contable + plusvalías netas
 * asignadas) se reparten entre la dominante (`pct`) y los socios externos
 * (el resto, por diferencia para que la suma sea exacta). Fondo de comercio =
 * coste − parte de la dominante; si es negativo, diferencia negativa.
 */
export function primeraConsolidacion(e: {
  costeInversion: Importe;
  participacionPct: Importe;
  patrimonioContable: Importe;
  ajusteValorRazonable?: Importe | null;
}): PrimeraConsolidacionCalculo {
  const pct = toScaled(e.participacionPct, 2);
  if (pct <= 0n || pct > 10_000n) {
    throw new RangeError(`Participación no válida: ${e.participacionPct}`);
  }
  const coste = toCents(e.costeInversion);
  if (coste < 0n) throw new RangeError('El coste de la inversión es negativo');
  const pnvr =
    toCents(e.patrimonioContable) + toCents(e.ajusteValorRazonable ?? 0);
  const externos = mulDivRound(pnvr, 10_000n - pct, 10_000n);
  const dominante = pnvr - externos;
  const dif = coste - dominante;
  return {
    patrimonioValorRazonable: fromCents(pnvr),
    participacionDominante: fromCents(dominante),
    sociosExternos: fromCents(externos),
    fondoComercio: fromCents(dif > 0n ? dif : 0n),
    diferenciaNegativa: fromCents(dif < 0n ? -dif : 0n),
  };
}

export interface DeterioroFondoComercio {
  fecha: string;
  importe: Importe;
}

export interface FondoComercioEntrada {
  companyId: string;
  nombre?: string;
  fondoComercio: Importe;
  fechaAdquisicion: string;
  /** null: no se amortiza (consolidaciones anteriores al RD 602/2016). */
  vidaUtilMeses: number | null;
  desde: string;
  hasta: string;
  deterioros: readonly DeterioroFondoComercio[];
}

export interface FondoComercioCalculo {
  companyId: string;
  fondoComercio: number;
  vidaUtilMeses: number | null;
  /** Primer día en que ya está totalmente amortizado. */
  finVidaUtil: string | null;
  amortizacionAnterior: number;
  amortizacionPeriodo: number;
  amortizacionAcumulada: number;
  deterioroAnterior: number;
  deterioroPeriodo: number;
  deterioroAcumulado: number;
  valorNetoInicio: number;
  valorNetoCierre: number;
  /** Deterioros que no caben en el valor neto (no se aplican). */
  excesoDeterioro: number;
  ajustes: AjusteConsolidacion[];
}

const MS_DIA = 86_400_000;
function dia(iso: string): number {
  return (
    Date.UTC(
      Number(iso.slice(0, 4)),
      Number(iso.slice(5, 7)) - 1,
      Number(iso.slice(8, 10)),
    ) / MS_DIA
  );
}
function isoDeDia(n: number): string {
  return new Date(n * MS_DIA).toISOString().slice(0, 10);
}
function sumarMeses(iso: string, meses: number): string {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCMonth(d.getUTCMonth() + meses);
  return d.toISOString().slice(0, 10);
}

/**
 * Amortización lineal por días desde la toma de control y deterioros por
 * fecha; tras un deterioro, el valor neto restante se amortiza en la vida
 * útil que queda. `punto` es el inicio del día (fin del día anterior).
 */
function acumuladoFondoComercio(
  e: FondoComercioEntrada,
  punto: number,
): { amortizacion: bigint; deterioro: bigint; exceso: bigint } {
  const fc = toCents(e.fondoComercio);
  const inicio = dia(e.fechaAdquisicion);
  if (fc <= 0n || punto <= inicio) {
    return { amortizacion: 0n, deterioro: 0n, exceso: 0n };
  }
  const fin =
    e.vidaUtilMeses === null
      ? null
      : dia(sumarMeses(e.fechaAdquisicion, e.vidaUtilMeses));
  let valor = fc;
  let cursor = inicio;
  let amortizacion = 0n;
  let deterioro = 0n;
  let exceso = 0n;
  const tramo = (hasta: number) => {
    if (fin === null || cursor >= fin) return;
    const dias = Math.min(hasta, fin) - cursor;
    if (dias <= 0) return;
    const a = mulDivRound(valor, BigInt(dias), BigInt(fin - cursor));
    amortizacion += a;
    valor -= a;
  };
  const eventos = [...e.deterioros]
    .map((d) => ({ punto: dia(d.fecha) + 1, importe: toCents(d.importe) }))
    .filter((d) => d.punto <= punto)
    .sort((a, b) => a.punto - b.punto);
  for (const ev of eventos) {
    const desdeEv = Math.max(ev.punto, inicio);
    tramo(desdeEv);
    cursor = Math.max(cursor, desdeEv);
    const aplicado = ev.importe > valor ? valor : ev.importe;
    exceso += ev.importe - aplicado;
    deterioro += aplicado;
    valor -= aplicado;
  }
  tramo(punto);
  return { amortizacion, deterioro, exceso };
}

/** Valor neto contable del fondo de comercio al final del día `fecha`. */
export function valorNetoFondoComercio(
  e: Omit<FondoComercioEntrada, 'desde' | 'hasta'>,
  fechaIso: string,
): number {
  const a = acumuladoFondoComercio(
    { ...e, desde: fechaIso, hasta: fechaIso },
    dia(fechaIso) + 1,
  );
  return fromCents(toCents(e.fondoComercio) - a.amortizacion - a.deterioro);
}

function ajusteCuadradoFc(
  concepto: string,
  pares: readonly [string, bigint][],
): AjusteConsolidacion | null {
  const lineas: LineaAjusteConsolidacion[] = [];
  for (const [cuenta, v] of pares) {
    if (v === 0n) continue;
    lineas.push(
      v > 0n
        ? { cuenta, debe: centsToNumeric(v), haber: '0.00' }
        : { cuenta, debe: '0.00', haber: centsToNumeric(-v) },
    );
  }
  if (lineas.length === 0) return null;
  if (sumCents(pares.map(([, v]) => v)) !== 0n) {
    throw new RangeError(`Ajuste de consolidación descuadrado: ${concepto}`);
  }
  return { concepto, origen: 'automatico', lineas };
}

/**
 * Amortización y deterioro del fondo de comercio de consolidación en un
 * periodo: lo anterior a `desde` va contra reservas en sociedades
 * consolidadas (1135); lo del periodo, a resultados (6800 / 6900). Recae
 * solo en la dominante (los socios externos no participan del fondo de
 * comercio, NOFCAC art. 25).
 */
export function amortizacionFondoComercio(
  e: FondoComercioEntrada,
): FondoComercioCalculo {
  if (
    e.vidaUtilMeses !== null &&
    (!Number.isInteger(e.vidaUtilMeses) ||
      e.vidaUtilMeses < 1 ||
      e.vidaUtilMeses > 600)
  ) {
    throw new RangeError(`Vida útil no válida: ${e.vidaUtilMeses}`);
  }
  const fc = toCents(e.fondoComercio);
  if (fc < 0n) throw new RangeError('El fondo de comercio es negativo');
  const antes = acumuladoFondoComercio(e, dia(e.desde));
  const cierre = acumuladoFondoComercio(e, dia(e.hasta) + 1);
  const amortPer = cierre.amortizacion - antes.amortizacion;
  const detPer = cierre.deterioro - antes.deterioro;
  const quien = e.nombre ?? e.companyId;
  const ajustes: AjusteConsolidacion[] = [];
  const anterior = ajusteCuadradoFc(
    `Amortización y deterioro de ejercicios anteriores del fondo de comercio de ${quien}`,
    [
      [CUENTA_RESERVAS_CONSOLIDADAS, antes.amortizacion + antes.deterioro],
      [CUENTA_AMORTIZACION_FONDO_COMERCIO, -antes.amortizacion],
      [CUENTA_DETERIORO_FONDO_COMERCIO, -antes.deterioro],
    ],
  );
  if (anterior) ajustes.push(anterior);
  const periodo = ajusteCuadradoFc(
    `Amortización y deterioro del periodo del fondo de comercio de ${quien}`,
    [
      [CUENTA_GASTO_AMORTIZACION_FONDO_COMERCIO, amortPer],
      [CUENTA_GASTO_DETERIORO_FONDO_COMERCIO, detPer],
      [CUENTA_AMORTIZACION_FONDO_COMERCIO, -amortPer],
      [CUENTA_DETERIORO_FONDO_COMERCIO, -detPer],
    ],
  );
  if (periodo) ajustes.push(periodo);
  return {
    companyId: e.companyId,
    fondoComercio: fromCents(fc),
    vidaUtilMeses: e.vidaUtilMeses,
    finVidaUtil:
      e.vidaUtilMeses === null
        ? null
        : isoDeDia(dia(sumarMeses(e.fechaAdquisicion, e.vidaUtilMeses))),
    amortizacionAnterior: fromCents(antes.amortizacion),
    amortizacionPeriodo: fromCents(amortPer),
    amortizacionAcumulada: fromCents(cierre.amortizacion),
    deterioroAnterior: fromCents(antes.deterioro),
    deterioroPeriodo: fromCents(detPer),
    deterioroAcumulado: fromCents(cierre.deterioro),
    valorNetoInicio: fromCents(fc - antes.amortizacion - antes.deterioro),
    valorNetoCierre: fromCents(fc - cierre.amortizacion - cierre.deterioro),
    excesoDeterioro: fromCents(cierre.exceso),
    ajustes,
  };
}

/* ────────────────── saldos consolidados por cuenta ────────────────── */

export interface SaldoConsolidadoCuenta {
  codigo: string;
  /** Saldo deudor consolidado (debe − haber). */
  saldoDeudor: number;
  /** Parte aportada por la dominante. */
  dominante: number;
  /** Parte aportada por las dependientes (integradas). */
  dependientes: number;
  /** Parte de los ajustes y eliminaciones de consolidación. */
  ajustes: number;
}

/**
 * Saldo deudor consolidado por cuenta con el mismo criterio que
 * `consolidarEstados` (global al 100 %, proporcional a su % con el redondeo
 * a 1200; la puesta en equivalencia solo entra por sus ajustes), separando
 * lo que aporta la dominante, las dependientes y los ajustes.
 */
export function saldosConsolidadosPorCuenta(p: {
  sociedades: readonly SociedadConsolidable[];
  ajustes: readonly AjusteConsolidacion[];
  dominanteId: string;
}): SaldoConsolidadoCuenta[] {
  const acc = new Map<string, { dom: bigint; dep: bigint; aj: bigint }>();
  const fila = (codigo: string) => {
    let f = acc.get(codigo);
    if (!f) {
      f = { dom: 0n, dep: 0n, aj: 0n };
      acc.set(codigo, f);
    }
    return f;
  };
  for (const s of p.sociedades) {
    if (s.metodo === 'puesta_equivalencia') continue;
    const proporcional = s.metodo === 'proporcional';
    const esDominante = s.companyId === p.dominanteId;
    let suma = 0n;
    const sumar = (codigo: string, v: bigint) => {
      const f = fila(codigo);
      if (esDominante) f.dom += v;
      else f.dep += v;
    };
    for (const c of s.saldos) {
      const original = toCents(c.saldoDeudor);
      const v = proporcional
        ? applyPct(original, s.participacionPct)
        : original;
      suma += v;
      sumar(c.codigo, v);
    }
    if (proporcional && suma !== 0n) sumar(CUENTA_RESULTADOS_ANTERIORES, -suma);
  }
  for (const a of p.ajustes) {
    for (const l of a.lineas) {
      fila(l.cuenta).aj += toCents(l.debe) - toCents(l.haber);
    }
  }
  return [...acc.entries()]
    .map(([codigo, f]) => ({ codigo, ...f, total: f.dom + f.dep + f.aj }))
    .filter(
      (f) => f.total !== 0n || f.dom !== 0n || f.dep !== 0n || f.aj !== 0n,
    )
    .sort((a, b) => (a.codigo < b.codigo ? -1 : a.codigo > b.codigo ? 1 : 0))
    .map((f) => ({
      codigo: f.codigo,
      saldoDeudor: fromCents(f.total),
      dominante: fromCents(f.dom),
      dependientes: fromCents(f.dep),
      ajustes: fromCents(f.aj),
    }));
}

/* ─────────────────────── estados NOFCAC ─────────────────────── */

export type SeccionNofcac = 'activo' | 'patrimonio_pasivo' | 'pyg';

interface DefEpigrafe {
  clave: string;
  texto: string;
  nivel: number;
  /** Prefijos de cuenta (gana el más largo entre todas las secciones). */
  prefijos?: readonly string[];
  /** Epígrafe del otro lado si el saldo es de signo contrario. */
  alternativa?: string;
  /** Subtotal: suma de los epígrafes listados (con su signo). */
  suma?: readonly string[];
}

/** Balance consolidado (NOFCAC, modelo normal): activo. */
const ACTIVO: readonly DefEpigrafe[] = [
  {
    clave: 'A',
    texto: 'A) ACTIVO NO CORRIENTE',
    nivel: 0,
    suma: ['A.I', 'A.II', 'A.III', 'A.IV', 'A.V', 'A.VI'],
  },
  {
    clave: 'A.I',
    texto: 'I. Inmovilizado intangible',
    nivel: 1,
    suma: ['A.I.1', 'A.I.2'],
  },
  {
    clave: 'A.I.1',
    texto: '1. Fondo de comercio de consolidación',
    nivel: 2,
    prefijos: ['2040', '2804', '2904'],
  },
  {
    clave: 'A.I.2',
    texto: '2. Otro inmovilizado intangible',
    nivel: 2,
    prefijos: ['20', '280', '290'],
  },
  {
    clave: 'A.II',
    texto: 'II. Inmovilizado material',
    nivel: 1,
    prefijos: ['21', '23', '281', '291'],
  },
  {
    clave: 'A.III',
    texto: 'III. Inversiones inmobiliarias',
    nivel: 1,
    prefijos: ['22', '282', '292'],
  },
  {
    clave: 'A.IV',
    texto: 'IV. Inversiones en empresas del grupo y asociadas a largo plazo',
    nivel: 1,
    suma: ['A.IV.1', 'A.IV.2'],
  },
  {
    clave: 'A.IV.1',
    texto: '1. Participaciones puestas en equivalencia',
    nivel: 2,
    prefijos: ['2400'],
  },
  {
    clave: 'A.IV.2',
    texto: '2. Otras inversiones',
    nivel: 2,
    prefijos: ['24', '293', '294'],
  },
  {
    clave: 'A.V',
    texto: 'V. Inversiones financieras a largo plazo',
    nivel: 1,
    prefijos: ['25', '26', '295', '296', '297', '298'],
  },
  {
    clave: 'A.VI',
    texto: 'VI. Activos por impuesto diferido',
    nivel: 1,
    prefijos: ['474'],
  },
  {
    clave: 'B',
    texto: 'B) ACTIVO CORRIENTE',
    nivel: 0,
    suma: ['B.I', 'B.II', 'B.III', 'B.IV', 'B.V', 'B.VI', 'B.VII', 'B.X'],
  },
  {
    clave: 'B.I',
    texto: 'I. Activos no corrientes mantenidos para la venta',
    nivel: 1,
    prefijos: ['580', '581', '582', '583', '584', '599'],
  },
  { clave: 'B.II', texto: 'II. Existencias', nivel: 1, prefijos: ['3', '407'] },
  {
    clave: 'B.III',
    texto: 'III. Deudores comerciales y otras cuentas a cobrar',
    nivel: 1,
    prefijos: [
      '43',
      '44',
      '460',
      '470',
      '471',
      '472',
      '473',
      '544',
      '5580',
      '490',
      '493',
    ],
  },
  {
    clave: 'B.IV',
    texto: 'IV. Inversiones en empresas del grupo y asociadas a corto plazo',
    nivel: 1,
    prefijos: ['530', '532', '533', '534', '535', '539', '593', '594'],
  },
  {
    clave: 'B.V',
    texto: 'V. Inversiones financieras a corto plazo',
    nivel: 1,
    prefijos: ['54', '565', '566', '595', '596', '597', '598'],
  },
  {
    clave: 'B.VI',
    texto: 'VI. Periodificaciones a corto plazo',
    nivel: 1,
    prefijos: ['480', '567'],
  },
  {
    clave: 'B.VII',
    texto: 'VII. Efectivo y otros activos líquidos equivalentes',
    nivel: 1,
    prefijos: ['57'],
  },
  { clave: 'B.X', texto: 'Partidas deudoras sin clasificar', nivel: 1 },
  { clave: 'TA', texto: 'TOTAL ACTIVO (A + B)', nivel: 0, suma: ['A', 'B'] },
];

/** Balance consolidado (NOFCAC, modelo normal): patrimonio neto y pasivo. */
const PATRIMONIO_PASIVO: readonly DefEpigrafe[] = [
  {
    clave: 'PN',
    texto: 'A) PATRIMONIO NETO',
    nivel: 0,
    suma: ['PN.A1', 'PN.A2', 'PN.A3', 'PN.A4'],
  },
  {
    clave: 'PN.A1',
    texto: 'A-1) Fondos propios',
    nivel: 1,
    suma: [
      'PN.A1.I',
      'PN.A1.II',
      'PN.A1.III',
      'PN.A1.IV',
      'PN.A1.V',
      'PN.A1.VI',
      'PN.A1.VII',
      'PN.A1.VIII',
      'PN.A1.IX',
      'PN.A1.X',
    ],
  },
  { clave: 'PN.A1.I', texto: 'I. Capital', nivel: 2, prefijos: ['10'] },
  {
    clave: 'PN.A1.II',
    texto: 'II. Prima de emisión',
    nivel: 2,
    prefijos: ['110'],
  },
  {
    clave: 'PN.A1.III',
    texto: 'III. Reservas',
    nivel: 2,
    prefijos: ['11', '12'],
  },
  {
    clave: 'PN.A1.IV',
    texto: 'IV. Reservas en sociedades consolidadas',
    nivel: 2,
    prefijos: ['1135'],
  },
  {
    clave: 'PN.A1.V',
    texto: 'V. Reservas en sociedades puestas en equivalencia',
    nivel: 2,
    prefijos: ['1136'],
  },
  {
    clave: 'PN.A1.VI',
    texto: 'VI. (Acciones y participaciones de la sociedad dominante)',
    nivel: 2,
    prefijos: ['108', '109'],
  },
  {
    clave: 'PN.A1.VII',
    texto: 'VII. Otras aportaciones de socios',
    nivel: 2,
    prefijos: ['118'],
  },
  {
    clave: 'PN.A1.VIII',
    texto: 'VIII. Resultado del ejercicio atribuido a la sociedad dominante',
    nivel: 2,
  },
  {
    clave: 'PN.A1.IX',
    texto: 'IX. (Dividendo a cuenta)',
    nivel: 2,
    prefijos: ['557'],
  },
  {
    clave: 'PN.A1.X',
    texto: 'X. Otros instrumentos de patrimonio neto',
    nivel: 2,
    prefijos: ['111'],
  },
  {
    clave: 'PN.A2',
    texto: 'A-2) Ajustes por cambios de valor',
    nivel: 1,
    suma: ['PN.A2.I', 'PN.A2.II'],
  },
  {
    clave: 'PN.A2.I',
    texto: 'I. Diferencia de conversión',
    nivel: 2,
    prefijos: ['135'],
  },
  {
    clave: 'PN.A2.II',
    texto: 'II. Otros ajustes por cambios de valor',
    nivel: 2,
    prefijos: ['133', '134', '136', '137'],
  },
  {
    clave: 'PN.A3',
    texto: 'A-3) Subvenciones, donaciones y legados recibidos',
    nivel: 1,
    prefijos: ['130', '131', '132'],
  },
  {
    clave: 'PN.A4',
    texto: 'A-4) Socios externos',
    nivel: 1,
    prefijos: ['116'],
  },
  {
    clave: 'PNC',
    texto: 'B) PASIVO NO CORRIENTE',
    nivel: 0,
    suma: ['PNC.I', 'PNC.II', 'PNC.III', 'PNC.IV', 'PNC.V'],
  },
  {
    clave: 'PNC.I',
    texto: 'I. Provisiones a largo plazo',
    nivel: 1,
    prefijos: ['14'],
  },
  {
    clave: 'PNC.II',
    texto: 'II. Deudas a largo plazo',
    nivel: 1,
    prefijos: ['15', '17', '18'],
  },
  {
    clave: 'PNC.III',
    texto: 'III. Deudas con empresas del grupo y asociadas a largo plazo',
    nivel: 1,
    prefijos: ['16'],
  },
  {
    clave: 'PNC.IV',
    texto: 'IV. Pasivos por impuesto diferido',
    nivel: 1,
    prefijos: ['479'],
  },
  {
    clave: 'PNC.V',
    texto: 'V. Periodificaciones a largo plazo',
    nivel: 1,
    prefijos: ['181'],
  },
  {
    clave: 'PC',
    texto: 'C) PASIVO CORRIENTE',
    nivel: 0,
    suma: ['PC.I', 'PC.II', 'PC.III', 'PC.IV', 'PC.V', 'PC.VI', 'PC.X'],
  },
  {
    clave: 'PC.I',
    texto:
      'I. Pasivos vinculados con activos no corrientes mantenidos para la venta',
    nivel: 1,
    prefijos: ['585', '586', '587', '588', '589'],
  },
  {
    clave: 'PC.II',
    texto: 'II. Provisiones a corto plazo',
    nivel: 1,
    prefijos: ['499', '529'],
  },
  {
    clave: 'PC.III',
    texto: 'III. Deudas a corto plazo',
    nivel: 1,
    prefijos: ['50', '52', '55', '560', '561', '569'],
    alternativa: 'B.V',
  },
  {
    clave: 'PC.IV',
    texto: 'IV. Deudas con empresas del grupo y asociadas a corto plazo',
    nivel: 1,
    prefijos: ['51'],
  },
  {
    clave: 'PC.V',
    texto: 'V. Acreedores comerciales y otras cuentas a pagar',
    nivel: 1,
    prefijos: ['40', '41', '438', '465', '466', '475', '476', '477'],
  },
  {
    clave: 'PC.VI',
    texto: 'VI. Periodificaciones a corto plazo',
    nivel: 1,
    prefijos: ['485', '568'],
  },
  { clave: 'PC.X', texto: 'Partidas acreedoras sin clasificar', nivel: 1 },
  {
    clave: 'TPNP',
    texto: 'TOTAL PATRIMONIO NETO Y PASIVO (A + B + C)',
    nivel: 0,
    suma: ['PN', 'PNC', 'PC'],
  },
];

/** Cuenta de pérdidas y ganancias consolidada (NOFCAC, modelo normal). */
const PYG: readonly DefEpigrafe[] = [
  {
    clave: 'P.1',
    texto: '1. Importe neto de la cifra de negocios',
    nivel: 1,
    prefijos: ['70'],
  },
  {
    clave: 'P.2',
    texto:
      '2. Variación de existencias de productos terminados y en curso de fabricación',
    nivel: 1,
    prefijos: ['71', '6930', '7930'],
  },
  {
    clave: 'P.3',
    texto: '3. Trabajos realizados por el grupo para su activo',
    nivel: 1,
    prefijos: ['73'],
  },
  {
    clave: 'P.4',
    texto: '4. Aprovisionamientos',
    nivel: 1,
    prefijos: ['60', '61', '693', '793'],
  },
  {
    clave: 'P.5',
    texto: '5. Otros ingresos de explotación',
    nivel: 1,
    prefijos: ['74', '75'],
  },
  { clave: 'P.6', texto: '6. Gastos de personal', nivel: 1, prefijos: ['64'] },
  {
    clave: 'P.7',
    texto: '7. Otros gastos de explotación',
    nivel: 1,
    prefijos: ['62', '63', '65', '694', '695', '794', '7954'],
  },
  {
    clave: 'P.8',
    texto: '8. Amortización del inmovilizado',
    nivel: 1,
    prefijos: ['68'],
  },
  {
    clave: 'P.9',
    texto:
      '9. Imputación de subvenciones de inmovilizado no financiero y otras',
    nivel: 1,
    prefijos: ['746'],
  },
  {
    clave: 'P.10',
    texto: '10. Excesos de provisiones',
    nivel: 1,
    prefijos: ['795'],
  },
  {
    clave: 'P.11',
    texto: '11. Deterioro y resultado por enajenaciones del inmovilizado',
    nivel: 1,
    prefijos: [
      '67',
      '690',
      '691',
      '692',
      '770',
      '771',
      '772',
      '790',
      '791',
      '792',
    ],
  },
  {
    clave: 'P.12',
    texto:
      '12. Diferencia negativa de consolidación de sociedades consolidadas',
    nivel: 1,
    prefijos: ['774'],
  },
  {
    clave: 'P.13',
    texto: '13. Otros resultados',
    nivel: 1,
    prefijos: ['678', '778'],
  },
  { clave: 'P.X', texto: 'Otras partidas sin clasificar', nivel: 1 },
  {
    clave: 'P.A1',
    texto: 'A.1) RESULTADO DE EXPLOTACIÓN (1 a 13)',
    nivel: 0,
    suma: [
      'P.1',
      'P.2',
      'P.3',
      'P.4',
      'P.5',
      'P.6',
      'P.7',
      'P.8',
      'P.9',
      'P.10',
      'P.11',
      'P.12',
      'P.13',
      'P.X',
    ],
  },
  {
    clave: 'P.14',
    texto: '14. Ingresos financieros',
    nivel: 1,
    prefijos: ['76'],
  },
  {
    clave: 'P.15',
    texto: '15. Gastos financieros',
    nivel: 1,
    prefijos: ['66'],
  },
  {
    clave: 'P.16',
    texto: '16. Variación de valor razonable en instrumentos financieros',
    nivel: 1,
    prefijos: ['663', '763'],
  },
  {
    clave: 'P.17',
    texto: '17. Diferencias de cambio',
    nivel: 1,
    prefijos: ['668', '768'],
  },
  {
    clave: 'P.18',
    texto:
      '18. Deterioro y resultado por enajenaciones de instrumentos financieros',
    nivel: 1,
    prefijos: [
      '666',
      '667',
      '673',
      '675',
      '696',
      '697',
      '698',
      '699',
      '766',
      '773',
      '775',
      '796',
      '797',
      '798',
      '799',
    ],
  },
  {
    clave: 'P.A2',
    texto: 'A.2) RESULTADO FINANCIERO (14 a 18)',
    nivel: 0,
    suma: ['P.14', 'P.15', 'P.16', 'P.17', 'P.18'],
  },
  {
    clave: 'P.19',
    texto:
      '19. Participación en beneficios (pérdidas) de sociedades puestas en equivalencia',
    nivel: 1,
    prefijos: ['7609'],
  },
  {
    // Fase 23: cuenta 6965 (CUENTA_DETERIORO_PUESTA_EQUIVALENCIA).
    clave: 'P.19D',
    texto:
      '19 bis. Deterioro y resultado por pérdida de influencia significativa de participaciones puestas en equivalencia',
    nivel: 1,
    prefijos: ['6965', '7965'],
  },
  {
    clave: 'P.A3',
    texto: 'A.3) RESULTADO ANTES DE IMPUESTOS (A.1 + A.2 + 19 + 19 bis)',
    nivel: 0,
    suma: ['P.A1', 'P.A2', 'P.19', 'P.19D'],
  },
  {
    clave: 'P.20',
    texto: '20. Impuestos sobre beneficios',
    nivel: 1,
    prefijos: ['630', '633', '638'],
  },
  {
    clave: 'P.A4',
    texto:
      'A.4) RESULTADO DEL EJERCICIO PROCEDENTE DE OPERACIONES CONTINUADAS (A.3 + 20)',
    nivel: 0,
    suma: ['P.A3', 'P.20'],
  },
  {
    clave: 'P.A5',
    texto: 'A.5) RESULTADO CONSOLIDADO DEL EJERCICIO',
    nivel: 0,
    suma: ['P.A4'],
  },
  {
    clave: 'P.A5.1',
    texto: 'Resultado atribuido a la sociedad dominante',
    nivel: 1,
  },
  { clave: 'P.A5.2', texto: 'Resultado atribuido a socios externos', nivel: 1 },
];

const SECCION_DE = new Map<string, SeccionNofcac>([
  ...ACTIVO.map((d) => [d.clave, 'activo'] as const),
  ...PATRIMONIO_PASIVO.map((d) => [d.clave, 'patrimonio_pasivo'] as const),
  ...PYG.map((d) => [d.clave, 'pyg'] as const),
]);

/** Reglas de balance (grupos 1–5) y de PyG (6–7), por prefijo. */
function reglas(defs: readonly DefEpigrafe[]) {
  return defs.flatMap((d) =>
    (d.prefijos ?? []).map((prefijo) => ({ prefijo, def: d })),
  );
}
const REGLAS_BALANCE = [...reglas(ACTIVO), ...reglas(PATRIMONIO_PASIVO)];
const REGLAS_PYG = reglas(PYG);

function reglaDe(codigo: string): DefEpigrafe | null {
  const lista = /^[67]/.test(codigo) ? REGLAS_PYG : REGLAS_BALANCE;
  let mejor: { prefijo: string; def: DefEpigrafe } | null = null;
  for (const r of lista) {
    if (
      codigo.startsWith(r.prefijo) &&
      (!mejor || r.prefijo.length > mejor.prefijo.length)
    ) {
      mejor = r;
    }
  }
  return mejor?.def ?? null;
}

/** Cuentas de fondos propios propias de cada sociedad (capital, reservas…). */
function esFondosPropiosSociedad(codigo: string): boolean {
  return (
    /^1[012]/.test(codigo) &&
    !codigo.startsWith('1135') &&
    !codigo.startsWith('1136') &&
    !codigo.startsWith('116')
  );
}

export interface LineaNofcac {
  clave: string;
  texto: string;
  nivel: number;
  importe: number;
  /** Detalle por cuenta de los epígrafes hoja (vacío en subtotales). */
  cuentas: { codigo: string; importe: number }[];
  subtotal: boolean;
}

export interface EstadosNofcacCalculo {
  activo: LineaNofcac[];
  patrimonioNetoPasivo: LineaNofcac[];
  pyg: LineaNofcac[];
  totales: {
    activo: number;
    patrimonioNeto: number;
    pasivoNoCorriente: number;
    pasivoCorriente: number;
    patrimonioNetoPasivo: number;
    resultadoConsolidado: number;
    resultadoDominante: number;
    resultadoSociosExternos: number;
    sociosExternos: number;
  };
  /** Activo = patrimonio neto + pasivo. */
  cuadraBalance: boolean;
  /** El A.5 de la PyG es el resultado de las cuentas 6 y 7. */
  cuadraPyg: boolean;
  /** Cuentas sin epígrafe NOFCAC (van a las partidas sin clasificar). */
  sinClasificar: { codigo: string; saldoDeudor: number }[];
}

/**
 * Balance y PyG consolidados con los epígrafes de las NOFCAC (modelo normal).
 * Cada cuenta va al epígrafe del prefijo más largo; los saldos de signo
 * contrario de las cuentas bilaterales (55x) van al otro lado. Activo y
 * gastos-ingresos se muestran con su signo natural (pasivo y PN en
 * positivo; gastos en negativo).
 *
 * Patrimonio neto consolidado: el capital y las reservas de las dependientes
 * y las eliminaciones que les afectan se presentan en «Reservas en
 * sociedades consolidadas»; la parte de los socios externos de las
 * dependientes sin eliminación inversión–PN se reclasifica a A-4, que suma
 * además el resultado atribuido a socios externos.
 */
export function estadosNofcac(e: {
  cuentas: readonly SaldoConsolidadoCuenta[];
  resultadoSociosExternos: Importe;
  /** PN de socios externos que sigue en las reservas (sin eliminación). */
  reclasificacionSociosExternos: Importe;
}): EstadosNofcacCalculo {
  const hojas = new Map<string, bigint>();
  const detalle = new Map<string, Map<string, bigint>>();
  const sumar = (clave: string, codigo: string | null, v: bigint) => {
    hojas.set(clave, (hojas.get(clave) ?? 0n) + v);
    if (codigo === null || v === 0n) return;
    let d = detalle.get(clave);
    if (!d) {
      d = new Map();
      detalle.set(clave, d);
    }
    d.set(codigo, (d.get(codigo) ?? 0n) + v);
  };
  const sinClasificar: { codigo: string; saldoDeudor: number }[] = [];
  let resultado = 0n;
  for (const c of e.cuentas) {
    const deudor = toCents(c.saldoDeudor);
    if (deudor === 0n) continue;
    if (/^[67]/.test(c.codigo)) {
      resultado -= deudor;
      const def = reglaDe(c.codigo);
      if (!def)
        sinClasificar.push({
          codigo: c.codigo,
          saldoDeudor: fromCents(deudor),
        });
      sumar(def?.clave ?? 'P.X', c.codigo, -deudor);
      continue;
    }
    let def = reglaDe(c.codigo);
    if (!def) {
      sinClasificar.push({ codigo: c.codigo, saldoDeudor: fromCents(deudor) });
      if (deudor > 0n) sumar('B.X', c.codigo, deudor);
      else sumar('PC.X', c.codigo, -deudor);
      continue;
    }
    if (esFondosPropiosSociedad(c.codigo)) {
      // Lo de las dependientes y sus eliminaciones, a reservas consolidadas.
      const consolidadas = toCents(c.dependientes) + toCents(c.ajustes);
      const propia = deudor - consolidadas;
      sumar(def.clave, c.codigo, -propia);
      sumar('PN.A1.IV', c.codigo, -consolidadas);
      continue;
    }
    const enActivo = SECCION_DE.get(def.clave) === 'activo';
    const alternativa = def.alternativa;
    if (alternativa && (enActivo ? deudor < 0n : deudor > 0n)) {
      def = [...ACTIVO, ...PATRIMONIO_PASIVO].find(
        (d) => d.clave === alternativa,
      )!;
    }
    const activo = SECCION_DE.get(def.clave) === 'activo';
    sumar(def.clave, c.codigo, activo ? deudor : -deudor);
  }
  const extResultado = toCents(e.resultadoSociosExternos);
  const reclasificacion = toCents(e.reclasificacionSociosExternos);
  sumar('PN.A1.IV', null, -reclasificacion);
  sumar('PN.A4', null, reclasificacion + extResultado);
  sumar('PN.A1.VIII', null, resultado - extResultado);
  sumar('P.A5.1', null, resultado - extResultado);
  sumar('P.A5.2', null, extResultado);

  const construir = (defs: readonly DefEpigrafe[]): LineaNofcac[] => {
    const valores = new Map<string, bigint>();
    const valor = (clave: string): bigint => {
      const ya = valores.get(clave);
      if (ya !== undefined) return ya;
      const d = defs.find((x) => x.clave === clave);
      const v = d?.suma
        ? sumCents(d.suma.map((k) => valor(k)))
        : (hojas.get(clave) ?? 0n);
      valores.set(clave, v);
      return v;
    };
    return defs
      .filter(
        (d) =>
          !(
            d.clave.endsWith('.X') &&
            (hojas.get(d.clave) ?? 0n) === 0n &&
            !detalle.has(d.clave)
          ),
      )
      .map((d) => ({
        clave: d.clave,
        texto: d.texto,
        nivel: d.nivel,
        importe: fromCents(valor(d.clave)),
        cuentas: [...(detalle.get(d.clave)?.entries() ?? [])]
          .filter(([, v]) => v !== 0n)
          .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
          .map(([codigo, v]) => ({ codigo, importe: fromCents(v) })),
        subtotal: d.suma !== undefined,
      }));
  };
  const activo = construir(ACTIVO);
  const pnp = construir(PATRIMONIO_PASIVO);
  const pyg = construir(PYG);
  const de = (ls: LineaNofcac[], clave: string) =>
    toCents(ls.find((l) => l.clave === clave)?.importe ?? 0);
  const totalActivo = de(activo, 'TA');
  const totalPnp = de(pnp, 'TPNP');
  const a5 = de(pyg, 'P.A5');
  return {
    activo,
    patrimonioNetoPasivo: pnp,
    pyg,
    totales: {
      activo: fromCents(totalActivo),
      patrimonioNeto: fromCents(de(pnp, 'PN')),
      pasivoNoCorriente: fromCents(de(pnp, 'PNC')),
      pasivoCorriente: fromCents(de(pnp, 'PC')),
      patrimonioNetoPasivo: fromCents(totalPnp),
      resultadoConsolidado: fromCents(a5),
      resultadoDominante: fromCents(resultado - extResultado),
      resultadoSociosExternos: fromCents(extResultado),
      sociosExternos: fromCents(de(pnp, 'PN.A4')),
    },
    cuadraBalance: totalActivo === totalPnp,
    cuadraPyg: a5 === resultado,
    sinClasificar: sinClasificar.sort((a, b) =>
      a.codigo < b.codigo ? -1 : a.codigo > b.codigo ? 1 : 0,
    ),
  };
}

const COLUMNAS_NOFCAC: ExportColumn<{
  estado: string;
  clave: string;
  epigrafe: string;
  cuenta: string | null;
  importe: number;
}>[] = [
  { key: 'estado', header: 'estado', type: 'texto', value: (r) => r.estado },
  { key: 'clave', header: 'clave', type: 'texto', value: (r) => r.clave },
  {
    key: 'epigrafe',
    header: 'epigrafe',
    type: 'texto',
    value: (r) => r.epigrafe,
  },
  { key: 'cuenta', header: 'cuenta', type: 'texto', value: (r) => r.cuenta },
  {
    key: 'importe',
    header: 'importe',
    type: 'importe',
    value: (r) => r.importe,
  },
];

/**
 * CSV determinista de los estados NOFCAC (`;`, CRLF, BOM UTF-8): una fila
 * por epígrafe y, debajo de cada hoja, una por cuenta. Sin marcas de tiempo:
 * los mismos saldos dan los mismos bytes.
 */
export function estadosNofcacACsv(
  e: Pick<EstadosNofcacCalculo, 'activo' | 'patrimonioNetoPasivo' | 'pyg'>,
  meta: { grupo: string; desde: string; hasta: string; moneda: string },
): string {
  const filas: {
    estado: string;
    clave: string;
    epigrafe: string;
    cuenta: string | null;
    importe: number;
  }[] = [];
  const cab = (clave: string, epigrafe: string) =>
    filas.push({
      estado: 'identificacion',
      clave,
      epigrafe,
      cuenta: null,
      importe: 0,
    });
  cab('grupo', meta.grupo);
  cab('periodo', `${meta.desde}/${meta.hasta}`);
  cab('moneda', meta.moneda);
  cab('marco', 'NOFCAC RD 1159/2010');
  const volcar = (estado: string, ls: readonly LineaNofcac[]) => {
    for (const l of ls) {
      filas.push({
        estado,
        clave: l.clave,
        epigrafe: l.texto,
        cuenta: null,
        importe: l.importe,
      });
      for (const c of l.cuentas) {
        filas.push({
          estado,
          clave: l.clave,
          epigrafe: l.texto,
          cuenta: c.codigo,
          importe: c.importe,
        });
      }
    }
  };
  volcar('balance_activo', e.activo);
  volcar('balance_patrimonio_neto_pasivo', e.patrimonioNetoPasivo);
  volcar('perdidas_ganancias', e.pyg);
  return toCsv(COLUMNAS_NOFCAC, filas, { decimal: 'coma' });
}

/* ───────────────────── contratos de la API ───────────────────── */

export const aplicarEliminacionesSchema = z
  .object({ desde: fecha, hasta: fecha })
  .refine((p) => p.desde <= p.hasta, {
    path: ['hasta'],
    message: '`hasta` no puede ser anterior a `desde`',
  });
export type AplicarEliminacionesInput = z.input<
  typeof aplicarEliminacionesSchema
>;

export const anularEliminacionIntragrupoSchema = z.object({ motivo });
export type AnularEliminacionIntragrupoInput = z.input<
  typeof anularEliminacionIntragrupoSchema
>;

export const deterioroFondoComercioCreateSchema = z.object({
  companyId: z.string().uuid(),
  fecha,
  importe: importePositivo,
  motivo,
});
export type DeterioroFondoComercioCreateInput = z.input<
  typeof deterioroFondoComercioCreateSchema
>;

export const anularDeterioroFondoComercioSchema = z.object({ motivo });
export type AnularDeterioroFondoComercioInput = z.input<
  typeof anularDeterioroFondoComercioSchema
>;

export const exportarNofcacQuerySchema = z
  .object({
    desde: fecha,
    hasta: fecha,
    formato: z.enum(['csv', 'json']).default('csv'),
    /**
     * `basico`: balance y PyG (formato de la Fase 18). `completo` (Fase 23):
     * además comparativa, ECPN, EFE y memoria consolidada.
     */
    alcance: z.enum(['basico', 'completo']).default('basico'),
  })
  .refine((p) => p.desde <= p.hasta, {
    path: ['hasta'],
    message: '`hasta` no puede ser anterior a `desde`',
  });
export type ExportarNofcacQuery = z.infer<typeof exportarNofcacQuerySchema>;

export interface ParCasacionIntragrupoDto extends CasacionIntragrupoCalculo {
  vendedor: string;
  vendedorNombre: string;
  comprador: string;
  compradorNombre: string;
  /** Moneda funcional de cada lado (la casación no convierte). */
  monedaVendedor: string;
  monedaComprador: string;
}

export interface CasacionIntragrupoDto {
  grupoId: string;
  desde: string;
  hasta: string;
  pares: ParCasacionIntragrupoDto[];
  /** Algún par con diferencia (descuadre explicado por clase). */
  conDiferencias: boolean;
}

export interface EliminacionIntragrupoDto {
  id: string;
  desde: string;
  hasta: string;
  vendedor: string;
  comprador: string;
  tipo: TipoEliminacionIntragrupo;
  importe: number;
  diferencia: number;
  lineas: { cuenta: string; debe: number; haber: number }[];
  estado: EstadoEliminacionIntragrupo;
  motivoAnulacion: string | null;
  aplicadaEn: string;
  version: number;
}

export interface AplicacionEliminacionesDto {
  grupoId: string;
  desde: string;
  hasta: string;
  creadas: number;
  sustituidas: number;
  sinCambios: number;
  anuladas: number;
  eliminaciones: EliminacionIntragrupoDto[];
}

export interface DeterioroFondoComercioDto {
  id: string;
  companyId: string;
  fecha: string;
  importe: number;
  motivo: string;
  estado: 'vigente' | 'anulado';
  motivoAnulacion: string | null;
  version: number;
}

export interface FondoComercioSociedadDto extends Omit<
  FondoComercioCalculo,
  'ajustes'
> {
  nombre: string;
  fechaAdquisicion: string;
  participacionPct: number;
  costeInversion: number;
  /** Plusvalías netas asignadas (moneda funcional de la dependiente). */
  ajusteValorRazonable: number;
  /** PN a la toma de control a valor razonable (moneda de presentación). */
  patrimonioValorRazonable: number;
  diferenciaNegativa: number;
  sociosExternosAdquisicion: number;
  deterioros: DeterioroFondoComercioDto[];
}

export interface FondoComercioGrupoDto {
  grupoId: string;
  desde: string;
  hasta: string;
  sociedades: FondoComercioSociedadDto[];
  totales: {
    fondoComercio: number;
    amortizacionPeriodo: number;
    deterioroPeriodo: number;
    valorNetoCierre: number;
    diferenciaNegativa: number;
    sociosExternos: number;
  };
}

export interface EstadosNofcacDto extends EstadosNofcacCalculo {
  grupoId: string;
  grupo: string;
  desde: string;
  hasta: string;
  monedaPresentacion: string;
  cerrado: boolean;
  /** Avisos de presentación (p. ej. dependientes sin eliminación inversión–PN). */
  avisos: string[];
}
