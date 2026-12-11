/**
 * Group Reporting completo (Fase 23): SAP S/4HANA Group Reporting
 * (Intercompany Reconciliation, Consolidation of Investments, Consolidated
 * Financial Statements) y Oracle FCC, sobre las NOFCAC (RD 1159/2010,
 * modificado por el RD 602/2016).
 *
 * - Casación de saldos recíprocos intragrupo documento a documento, con la
 *   diferencia explicada al céntimo: importe, factura de un solo lado y
 *   partidas en tránsito (cobros y pagos por transferencia, remesa, talón,
 *   compensación o aplicación de anticipo), más la reciprocidad de anticipos.
 * - Ajuste de partidas en tránsito (efectivo en tránsito 5790 contra 4300 /
 *   4000), idempotente por huella.
 * - Puesta en equivalencia: amortización de las plusvalías asignadas y del
 *   fondo de comercio implícito, y deterioro de la participación (NOFCAC
 *   arts. 53–56).
 * - Estados NOFCAC completos: comparativa, ECPN, EFE (método indirecto) y
 *   desgloses de la memoria consolidada, con su CSV determinista.
 *
 * Todo puro y en céntimos BigInt; no muta las entradas ni lee el reloj.
 */

import { z } from 'zod';
import {
  centsToNumeric,
  fromCents,
  mulDivRound,
  sumCents,
  toCents,
  toScaled,
} from './dinero';
import {
  CUENTA_PARTICIPACIONES_PUESTA_EQUIVALENCIA,
  CUENTA_RESERVAS_PUESTA_EQUIVALENCIA,
  CUENTA_RESULTADO_PUESTA_EQUIVALENCIA,
  type AjusteConsolidacion,
  type LineaAjusteConsolidacion,
} from './calculo';
import {
  amortizacionFondoComercio,
  normalizarNumeroDocumento,
  type DeterioroFondoComercio,
  type EstadosNofcacCalculo,
  type LineaNofcac,
} from './group-reporting-avanzado';
import { toCsv, type ExportColumn } from './exportacion';
import type { Transiciones } from './maquina-estados';
import type { EstadosConsolidadosDto } from './consolidacion';
import type {
  AjusteTransitoDivisaDto,
  CasacionDivisaDto,
  ClaseCasacionDivisa,
} from './fase40';

type Importe = string | number;

const fecha = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'Formato esperado: AAAA-MM-DD');

/* ─────────────────────────── códigos de error ─────────────────────────── */

export const CODIGOS_ERROR_FASE23 = {
  TRANSITO_MONEDA_DISTINTA: 'IC_TRANSIT_CURRENCY_MISMATCH',
  TRANSITO_NO_ENCONTRADO: 'IC_TRANSIT_ADJUSTMENT_NOT_FOUND',
  TRANSITO_ANULADO: 'IC_TRANSIT_ADJUSTMENT_CANCELLED',
  COMPARATIVA_SIN_DETALLE: 'NOFCAC_COMPARATIVA_SIN_DETALLE',
} as const;

/* ───────────────────── casación de saldos intragrupo ───────────────────── */

export const INSTRUMENTOS_TRANSITO = [
  'transferencia',
  'remesa',
  'talon',
  'compensacion',
  'anticipo',
] as const;
export type InstrumentoTransito = (typeof INSTRUMENTOS_TRANSITO)[number];

export const INSTRUMENTO_TRANSITO_LABELS: Record<InstrumentoTransito, string> =
  {
    transferencia: 'Transferencia o caja',
    remesa: 'Remesa SEPA',
    talon: 'Talón / pagaré',
    compensacion: 'Compensación',
    anticipo: 'Aplicación de anticipo',
  };

export const CLASES_CASACION_SALDOS = [
  'casada',
  'diferencia_importe',
  'solo_vendedor',
  'solo_comprador',
  'cobro_en_transito',
  'pago_en_transito',
] as const;
export type ClaseCasacionSaldos = (typeof CLASES_CASACION_SALDOS)[number];

export const CLASE_CASACION_SALDOS_LABELS: Record<ClaseCasacionSaldos, string> =
  {
    casada: 'Casada',
    diferencia_importe: 'Diferencia de importe de la factura',
    solo_vendedor: 'Factura solo registrada por el vendedor',
    solo_comprador: 'Factura solo registrada por el comprador',
    cobro_en_transito:
      'Cobro en tránsito (pagado y no registrado por el vendedor)',
    pago_en_transito:
      'Pago en tránsito (cobrado y no registrado por el comprador)',
  };

/** Liquidación (cobro o pago) de un vencimiento intragrupo. */
export interface LiquidacionSaldo {
  fecha: string;
  /** Con el signo del vencimiento. */
  importe: Importe;
  instrumento: InstrumentoTransito;
}

/** Factura intragrupo de un lado con su saldo (vencimientos y liquidaciones). */
export interface DocumentoSaldoIntragrupo {
  id: string;
  numero: string;
  fecha: string;
  /** Suma de sus vencimientos (lo que se cobra o paga, IVA incluido). */
  total: Importe;
  liquidaciones: readonly LiquidacionSaldo[];
}

export interface LadoPartidaSaldo {
  id: string;
  fecha: string;
  total: number;
  liquidado: number;
  pendiente: number;
}

export interface PartidaCasacionSaldos {
  clase: ClaseCasacionSaldos;
  /** Número normalizado de la factura. */
  numero: string;
  vendedor: LadoPartidaSaldo | null;
  comprador: LadoPartidaSaldo | null;
  /** Aportación a la diferencia de saldos (cobrar − pagar). */
  impacto: number;
  /** Instrumento del movimiento en tránsito (solo en tránsito). */
  instrumento: InstrumentoTransito | null;
  /** Fecha del último movimiento del lado que sí lo registró. */
  fechaMovimiento: string | null;
  explicacion: string;
}

export interface CasacionSaldosCalculo {
  /** Pendiente de cobro del vendedor frente al comprador. */
  cobrar: number;
  /** Pendiente de pago del comprador frente al vendedor. */
  pagar: number;
  /** cobrar − pagar: igual a la suma de `impacto`. */
  diferencia: number;
  porClase: Record<ClaseCasacionSaldos, { partidas: number; importe: number }>;
  partidas: PartidaCasacionSaldos[];
  /** Total de cobros en tránsito (reduce el crédito del vendedor). */
  cobroEnTransito: number;
  /** Total de pagos en tránsito (reduce la deuda del comprador). */
  pagoEnTransito: number;
  /** Importe en tránsito (en valor absoluto) por instrumento. */
  porInstrumento: Record<InstrumentoTransito, number>;
  /** Anticipos recibidos por el vendedor del comprador, sin aplicar. */
  anticiposRecibidos: number;
  /** Anticipos entregados por el comprador al vendedor, sin aplicar. */
  anticiposEntregados: number;
  /** Recibidos − entregados: anticipos en tránsito o mal registrados. */
  diferenciaAnticipos: number;
  /** La suma de los impactos explica exactamente la diferencia. */
  explicada: boolean;
}

const ordenSaldo = (
  a: DocumentoSaldoIntragrupo,
  b: DocumentoSaldoIntragrupo,
) =>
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
 * Casación de los saldos recíprocos de un par vendedor → comprador a la
 * fecha `hasta`. Las facturas se emparejan por número normalizado (si se
 * repite, por fecha e id); para cada una, su aportación a la diferencia es
 * `pendiente del vendedor − pendiente del comprador`, que se descompone:
 *  - diferencia de importe: total del vendedor − total del comprador;
 *  - en tránsito: liquidado por el comprador − liquidado por el vendedor
 *    (positivo: cobro en tránsito; negativo: pago en tránsito);
 *  - factura de un solo lado: su pendiente.
 * La suma de los impactos es exactamente `cobrar − pagar`. Se ignoran las
 * facturas y liquidaciones posteriores a `hasta`. No muta las entradas.
 */
export function casarSaldosIntragrupo(p: {
  hasta: string;
  vendedor: readonly DocumentoSaldoIntragrupo[];
  comprador: readonly DocumentoSaldoIntragrupo[];
  anticiposRecibidos?: Importe;
  anticiposEntregados?: Importe;
}): CasacionSaldosCalculo {
  const agrupar = (docs: readonly DocumentoSaldoIntragrupo[]) => {
    const m = new Map<string, DocumentoSaldoIntragrupo[]>();
    for (const d of [...docs]
      .filter((x) => x.fecha <= p.hasta)
      .sort(ordenSaldo)) {
      const k = normalizarNumeroDocumento(d.numero);
      m.set(k, [...(m.get(k) ?? []), d]);
    }
    return m;
  };
  const resumen = (d: DocumentoSaldoIntragrupo) => {
    const movs = d.liquidaciones.filter((l) => l.fecha <= p.hasta);
    const total = toCents(d.total);
    const liquidado = sumCents(movs.map((l) => toCents(l.importe)));
    const ultimo = [...movs].sort((a, b) =>
      a.fecha < b.fecha ? -1 : a.fecha > b.fecha ? 1 : 0,
    )[movs.length - 1];
    return { d, total, liquidado, pendiente: total - liquidado, ultimo };
  };
  const lado = (
    r: ReturnType<typeof resumen> | null,
  ): LadoPartidaSaldo | null =>
    r
      ? {
          id: r.d.id,
          fecha: r.d.fecha,
          total: fromCents(r.total),
          liquidado: fromCents(r.liquidado),
          pendiente: fromCents(r.pendiente),
        }
      : null;
  const v = agrupar(p.vendedor);
  const c = agrupar(p.comprador);
  const numeros = [...new Set([...v.keys(), ...c.keys()])].sort();
  const porClase = Object.fromEntries(
    CLASES_CASACION_SALDOS.map((k) => [k, { partidas: 0, cents: 0n }]),
  ) as Record<ClaseCasacionSaldos, { partidas: number; cents: bigint }>;
  const porInstrumento = Object.fromEntries(
    INSTRUMENTOS_TRANSITO.map((k) => [k, 0n]),
  ) as Record<InstrumentoTransito, bigint>;
  const partidas: PartidaCasacionSaldos[] = [];
  let cobrar = 0n;
  let pagar = 0n;
  let cobroTransito = 0n;
  let pagoTransito = 0n;
  const anadir = (
    clase: ClaseCasacionSaldos,
    numero: string,
    rv: ReturnType<typeof resumen> | null,
    rc: ReturnType<typeof resumen> | null,
    impacto: bigint,
    explicacion: string,
    mov: LiquidacionSaldo | undefined = undefined,
  ) => {
    porClase[clase].partidas += 1;
    porClase[clase].cents += impacto;
    partidas.push({
      clase,
      numero,
      vendedor: lado(rv),
      comprador: lado(rc),
      impacto: fromCents(impacto),
      instrumento: mov?.instrumento ?? null,
      fechaMovimiento: mov?.fecha ?? null,
      explicacion,
    });
  };
  for (const numero of numeros) {
    const vs = v.get(numero) ?? [];
    const cs = c.get(numero) ?? [];
    const n = Math.max(vs.length, cs.length);
    for (let i = 0; i < n; i++) {
      const rv = vs[i] ? resumen(vs[i]) : null;
      const rc = cs[i] ? resumen(cs[i]) : null;
      if (rv) cobrar += rv.pendiente;
      if (rc) pagar += rc.pendiente;
      if (rv && rc) {
        const importe = rv.total - rc.total;
        const transito = rc.liquidado - rv.liquidado;
        if (importe !== 0n) {
          anadir(
            'diferencia_importe',
            numero,
            rv,
            rc,
            importe,
            `El vendedor registra ${centsToNumeric(rv.total)} y el comprador ${centsToNumeric(rc.total)}`,
          );
        }
        if (transito > 0n) {
          cobroTransito += transito;
          const mov = rc.ultimo;
          if (mov) porInstrumento[mov.instrumento] += transito;
          anadir(
            'cobro_en_transito',
            numero,
            rv,
            rc,
            transito,
            `El comprador ha pagado ${centsToNumeric(transito)} que el vendedor aún no ha registrado como cobro`,
            mov,
          );
        } else if (transito < 0n) {
          pagoTransito += -transito;
          const mov = rv.ultimo;
          if (mov) porInstrumento[mov.instrumento] += -transito;
          anadir(
            'pago_en_transito',
            numero,
            rv,
            rc,
            transito,
            `El vendedor ha cobrado ${centsToNumeric(-transito)} que el comprador aún no ha registrado como pago`,
            mov,
          );
        }
        if (importe === 0n && transito === 0n) {
          anadir(
            'casada',
            numero,
            rv,
            rc,
            0n,
            'Mismo importe y mismas liquidaciones',
          );
        }
      } else if (rv && rv.pendiente !== 0n) {
        anadir(
          'solo_vendedor',
          numero,
          rv,
          null,
          rv.pendiente,
          'El comprador no ha registrado la factura',
        );
      } else if (rc && rc.pendiente !== 0n) {
        anadir(
          'solo_comprador',
          numero,
          null,
          rc,
          -rc.pendiente,
          'El vendedor no ha registrado la factura',
        );
      }
    }
  }
  const diferencia = cobrar - pagar;
  const explicado = sumCents(partidas.map((x) => toCents(x.impacto)));
  const recibidos = toCents(p.anticiposRecibidos ?? 0);
  const entregados = toCents(p.anticiposEntregados ?? 0);
  return {
    cobrar: fromCents(cobrar),
    pagar: fromCents(pagar),
    diferencia: fromCents(diferencia),
    porClase: Object.fromEntries(
      CLASES_CASACION_SALDOS.map((k) => [
        k,
        {
          partidas: porClase[k].partidas,
          importe: fromCents(porClase[k].cents),
        },
      ]),
    ) as CasacionSaldosCalculo['porClase'],
    partidas,
    cobroEnTransito: fromCents(cobroTransito),
    pagoEnTransito: fromCents(pagoTransito),
    porInstrumento: Object.fromEntries(
      INSTRUMENTOS_TRANSITO.map((k) => [k, fromCents(porInstrumento[k])]),
    ) as Record<InstrumentoTransito, number>,
    anticiposRecibidos: fromCents(recibidos),
    anticiposEntregados: fromCents(entregados),
    diferenciaAnticipos: fromCents(recibidos - entregados),
    explicada: explicado === diferencia,
  };
}

/* ─────────────────────── ajuste de partidas en tránsito ─────────────────────── */

/** Efectivo en tránsito intragrupo (subcuenta de consolidación del grupo 57). */
export const CUENTA_EFECTIVO_TRANSITO_INTRAGRUPO = '5790';

export const ESTADOS_AJUSTE_TRANSITO = ['aplicado', 'anulado'] as const;
export type EstadoAjusteTransito = (typeof ESTADOS_AJUSTE_TRANSITO)[number];
/** Un ajuste anulado no revive: se vuelve a aplicar. */
export const AJUSTE_TRANSITO_TRANSITIONS: Transiciones<EstadoAjusteTransito> = {
  aplicado: ['anulado'],
  anulado: [],
};

/** Clave natural del ajuste de tránsito de un par en un periodo. */
export function claveAjusteTransito(
  vendedor: string,
  comprador: string,
): string {
  return `${vendedor}|${comprador}`;
}

/** Huella canónica (importes y moneda): misma huella, sin cambios. */
export function huellaAjusteTransito(p: {
  cobroEnTransito: Importe;
  pagoEnTransito: Importe;
  moneda: string;
}): string {
  return `${p.moneda}:${centsToNumeric(toCents(p.cobroEnTransito))}:${centsToNumeric(toCents(p.pagoEnTransito))}`;
}

/**
 * Asiento de consolidación de las partidas en tránsito de un par:
 *  - cobro en tránsito (el comprador pagó y el vendedor no lo registró):
 *    efectivo en tránsito (5790) a crédito del vendedor (4300);
 *  - pago en tránsito (el vendedor cobró y el comprador no lo registró):
 *    deuda del comprador (4000) a efectivo en tránsito (5790), que deja de
 *    contar dos veces la tesorería.
 * Null si no hay nada en tránsito. Cuadra por construcción.
 */
export function ajusteTransitoIntragrupo(p: {
  concepto: string;
  cobroEnTransito: Importe;
  pagoEnTransito: Importe;
}): AjusteConsolidacion | null {
  const cobro = toCents(p.cobroEnTransito);
  const pago = toCents(p.pagoEnTransito);
  if (cobro < 0n || pago < 0n) {
    throw new RangeError('Los importes en tránsito no pueden ser negativos');
  }
  const l = (
    cuenta: string,
    debe: bigint,
    haber: bigint,
  ): LineaAjusteConsolidacion => ({
    cuenta,
    debe: centsToNumeric(debe),
    haber: centsToNumeric(haber),
  });
  const lineas: LineaAjusteConsolidacion[] = [];
  if (cobro > 0n) {
    lineas.push(
      l(CUENTA_EFECTIVO_TRANSITO_INTRAGRUPO, cobro, 0n),
      l('4300', 0n, cobro),
    );
  }
  if (pago > 0n) {
    lineas.push(
      l('4000', pago, 0n),
      l(CUENTA_EFECTIVO_TRANSITO_INTRAGRUPO, 0n, pago),
    );
  }
  return lineas.length === 0
    ? null
    : { concepto: p.concepto, origen: 'automatico', lineas };
}

/** Escala un ajuste al % integrado (proporcional) sin descuadrarlo. */
export function escalarAjuste(
  a: AjusteConsolidacion,
  convertir: (cents: bigint) => bigint,
): AjusteConsolidacion {
  // Debe y haber de cada cuenta se escalan por separado y la diferencia de
  // redondeo (si la hay) se lleva a la última línea del haber.
  const lineas = a.lineas.map((x) => ({
    cuenta: x.cuenta,
    debe: convertir(toCents(x.debe)),
    haber: convertir(toCents(x.haber)),
  }));
  const descuadre = sumCents(lineas.map((x) => x.debe - x.haber));
  if (descuadre !== 0n) {
    const ultima =
      [...lineas].reverse().find((x) => x.haber > 0n) ??
      lineas[lineas.length - 1];
    ultima.haber += descuadre;
  }
  return {
    ...a,
    lineas: lineas.map((x) => ({
      cuenta: x.cuenta,
      debe: centsToNumeric(x.debe),
      haber: centsToNumeric(x.haber),
    })),
  };
}

/* ───────────────────────── puesta en equivalencia ───────────────────────── */

/** Deterioro de participaciones puestas en equivalencia (epígrafe 19 bis). */
export const CUENTA_DETERIORO_PUESTA_EQUIVALENCIA = '6965';

export interface PuestaEquivalenciaEntrada {
  companyId: string;
  nombre?: string;
  participacionPct: Importe;
  /** Coste de la participación (moneda de presentación). */
  costeInversion: Importe;
  /** PN contable (100 %) a la toma de influencia, sin plusvalías. */
  patrimonioAdquisicion: Importe;
  /** Plusvalías (minusvalías) netas asignadas (100 %), con signo. */
  plusvalias: Importe;
  fechaAdquisicion: string;
  vidaUtilPlusvaliasMeses: number | null;
  vidaUtilFondoComercioMeses: number | null;
  desde: string;
  hasta: string;
  /** Deterioros de la participación (se imputan al fondo de comercio implícito). */
  deterioros: readonly DeterioroFondoComercio[];
  /** Valor de la participación antes de amortizaciones y deterioros. */
  valorAntesAjustes: Importe;
  /** Participación en el resultado del periodo (antes de amortizaciones). */
  resultadoParticipacion: Importe;
}

export interface PuestaEquivalenciaCalculo {
  companyId: string;
  participacionPct: number;
  costeInversion: number;
  patrimonioAdquisicion: number;
  /** Parte de la dominante en las plusvalías asignadas. */
  plusvaliasAsignadas: number;
  /** Coste − parte en el PN a valor razonable (si es positivo). */
  fondoComercioImplicito: number;
  diferenciaNegativa: number;
  vidaUtilPlusvaliasMeses: number | null;
  vidaUtilFondoComercioMeses: number | null;
  amortizacionPlusvaliasAnterior: number;
  amortizacionPlusvaliasPeriodo: number;
  amortizacionPlusvaliasAcumulada: number;
  amortizacionFondoComercioAnterior: number;
  amortizacionFondoComercioPeriodo: number;
  amortizacionFondoComercioAcumulada: number;
  deterioroAnterior: number;
  deterioroPeriodo: number;
  deterioroAcumulado: number;
  /** Deterioros que no caben en el fondo de comercio implícito neto. */
  excesoDeterioro: number;
  fondoComercioImplicitoNeto: number;
  plusvaliasNetas: number;
  valorAntesAjustes: number;
  /** Valor de la participación al cierre (2400). */
  valorParticipacion: number;
  /** Resultado de la participación antes de amortizaciones (7609 bruto). */
  resultadoParticipacion: number;
  /** Resultado atribuido: participación − amortizaciones − deterioro del periodo. */
  resultadoAtribuido: number;
  ajustes: AjusteConsolidacion[];
}

function ajusteCuadradoPeq(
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
 * Amortización de las plusvalías asignadas y del fondo de comercio implícito
 * de una participación puesta en equivalencia, y su deterioro (NOFCAC arts.
 * 53–56). Lo de ejercicios anteriores a `desde` va contra reservas en
 * sociedades puestas en equivalencia (1136); lo del periodo, contra la
 * participación en resultados (7609) y el deterioro al 6965. Todo reduce la
 * participación (2400). Lineal por días desde la toma de influencia; el
 * deterioro reduce el fondo de comercio implícito y lo que queda se amortiza
 * en la vida útil restante (mismo criterio que el de consolidación).
 */
export function amortizacionPuestaEquivalencia(
  e: PuestaEquivalenciaEntrada,
): PuestaEquivalenciaCalculo {
  const pct = toScaled(e.participacionPct, 2);
  if (pct <= 0n || pct > 10_000n) {
    throw new RangeError(`Participación no válida: ${e.participacionPct}`);
  }
  const coste = toCents(e.costeInversion);
  const pn = toCents(e.patrimonioAdquisicion);
  const vr = toCents(e.plusvalias);
  const plusvalias = mulDivRound(vr, pct, 10_000n);
  const dominante = mulDivRound(pn + vr, pct, 10_000n);
  const dif = coste - dominante;
  const fc = dif > 0n ? dif : 0n;
  const quien = e.nombre ?? e.companyId;
  const base = {
    companyId: e.companyId,
    fechaAdquisicion: e.fechaAdquisicion,
    desde: e.desde,
    hasta: e.hasta,
  };
  // Plusvalías: con signo (una minusvalía amortizada aumenta el valor).
  const signo = plusvalias < 0n ? -1n : 1n;
  const pv =
    e.vidaUtilPlusvaliasMeses !== null && plusvalias !== 0n
      ? amortizacionFondoComercio({
          ...base,
          fondoComercio: fromCents(plusvalias * signo),
          vidaUtilMeses: e.vidaUtilPlusvaliasMeses,
          deterioros: [],
        })
      : null;
  const fcCalc =
    fc > 0n &&
    (e.vidaUtilFondoComercioMeses !== null || e.deterioros.length > 0)
      ? amortizacionFondoComercio({
          ...base,
          fondoComercio: fromCents(fc),
          vidaUtilMeses: e.vidaUtilFondoComercioMeses,
          deterioros: e.deterioros,
        })
      : null;
  const c = (v: number | undefined) => toCents(v ?? 0);
  const pvAnt = c(pv?.amortizacionAnterior) * signo;
  const pvPer = c(pv?.amortizacionPeriodo) * signo;
  const fcAnt = c(fcCalc?.amortizacionAnterior);
  const fcPer = c(fcCalc?.amortizacionPeriodo);
  const detAnt = c(fcCalc?.deterioroAnterior);
  const detPer = c(fcCalc?.deterioroPeriodo);
  const anterior = pvAnt + fcAnt + detAnt;
  const ajustes: AjusteConsolidacion[] = [];
  const a1 = ajusteCuadradoPeq(
    `Amortización y deterioro de ejercicios anteriores de la participación en ${quien}`,
    [
      [CUENTA_RESERVAS_PUESTA_EQUIVALENCIA, anterior],
      [CUENTA_PARTICIPACIONES_PUESTA_EQUIVALENCIA, -anterior],
    ],
  );
  if (a1) ajustes.push(a1);
  const a2 = ajusteCuadradoPeq(
    `Amortización de plusvalías y fondo de comercio implícito y deterioro del periodo de ${quien}`,
    [
      [CUENTA_RESULTADO_PUESTA_EQUIVALENCIA, pvPer + fcPer],
      [CUENTA_DETERIORO_PUESTA_EQUIVALENCIA, detPer],
      [CUENTA_PARTICIPACIONES_PUESTA_EQUIVALENCIA, -(pvPer + fcPer + detPer)],
    ],
  );
  if (a2) ajustes.push(a2);
  const valorAntes = toCents(e.valorAntesAjustes);
  const resultado = toCents(e.resultadoParticipacion);
  const pvAcum = c(pv?.amortizacionAcumulada) * signo;
  return {
    companyId: e.companyId,
    participacionPct: Number(pct) / 100,
    costeInversion: fromCents(coste),
    patrimonioAdquisicion: fromCents(pn),
    plusvaliasAsignadas: fromCents(plusvalias),
    fondoComercioImplicito: fromCents(fc),
    diferenciaNegativa: fromCents(dif < 0n ? -dif : 0n),
    vidaUtilPlusvaliasMeses: e.vidaUtilPlusvaliasMeses,
    vidaUtilFondoComercioMeses: e.vidaUtilFondoComercioMeses,
    amortizacionPlusvaliasAnterior: fromCents(pvAnt),
    amortizacionPlusvaliasPeriodo: fromCents(pvPer),
    amortizacionPlusvaliasAcumulada: fromCents(pvAcum),
    amortizacionFondoComercioAnterior: fromCents(fcAnt),
    amortizacionFondoComercioPeriodo: fromCents(fcPer),
    amortizacionFondoComercioAcumulada: fromCents(
      c(fcCalc?.amortizacionAcumulada),
    ),
    deterioroAnterior: fromCents(detAnt),
    deterioroPeriodo: fromCents(detPer),
    deterioroAcumulado: fromCents(c(fcCalc?.deterioroAcumulado)),
    excesoDeterioro: fromCents(c(fcCalc?.excesoDeterioro)),
    fondoComercioImplicitoNeto: fromCents(
      fcCalc ? c(fcCalc.valorNetoCierre) : fc,
    ),
    plusvaliasNetas: fromCents(plusvalias - pvAcum),
    valorAntesAjustes: fromCents(valorAntes),
    valorParticipacion: fromCents(
      valorAntes - anterior - pvPer - fcPer - detPer,
    ),
    resultadoParticipacion: fromCents(resultado),
    resultadoAtribuido: fromCents(resultado - pvPer - fcPer - detPer),
    ajustes,
  };
}

/* ─────────────────────────── estados NOFCAC completos ─────────────────────────── */

export interface LineaNofcacComparada extends LineaNofcac {
  /** Importe del periodo comparativo; null si no hay comparativa. */
  importeAnterior: number | null;
  variacion: number | null;
}

/** Añade a cada epígrafe su importe del periodo anterior (por clave). */
export function compararLineasNofcac(
  actual: readonly LineaNofcac[],
  anterior: readonly LineaNofcac[] | null,
): LineaNofcacComparada[] {
  const previo = new Map(
    (anterior ?? []).map((l) => [l.clave, toCents(l.importe)]),
  );
  return actual.map((l) => {
    if (!anterior) return { ...l, importeAnterior: null, variacion: null };
    const a = previo.get(l.clave) ?? 0n;
    return {
      ...l,
      importeAnterior: fromCents(a),
      variacion: fromCents(toCents(l.importe) - a),
    };
  });
}

const importeDe = (ls: readonly LineaNofcac[] | null, clave: string): bigint =>
  toCents(ls?.find((l) => l.clave === clave)?.importe ?? 0);

/** Columnas del ECPN consolidado (epígrafes del patrimonio neto NOFCAC). */
export const COLUMNAS_ECPN_CONSOLIDADO = [
  { clave: 'capital', texto: 'Capital', epigrafes: ['PN.A1.I'] },
  { clave: 'prima', texto: 'Prima de emisión', epigrafes: ['PN.A1.II'] },
  {
    clave: 'reservas',
    texto:
      'Reservas (incluidas en sociedades consolidadas y puestas en equivalencia)',
    epigrafes: ['PN.A1.III', 'PN.A1.IV', 'PN.A1.V'],
  },
  {
    clave: 'acciones_propias',
    texto: '(Acciones de la dominante)',
    epigrafes: ['PN.A1.VI'],
  },
  {
    clave: 'otras_aportaciones',
    texto: 'Otras aportaciones y otros instrumentos de patrimonio',
    epigrafes: ['PN.A1.VII', 'PN.A1.X'],
  },
  {
    clave: 'resultado',
    texto: 'Resultado atribuido a la dominante',
    epigrafes: ['PN.A1.VIII'],
  },
  {
    clave: 'dividendo_cuenta',
    texto: '(Dividendo a cuenta)',
    epigrafes: ['PN.A1.IX'],
  },
  {
    clave: 'ajustes_valor',
    texto: 'Ajustes por cambios de valor',
    epigrafes: ['PN.A2'],
  },
  {
    clave: 'subvenciones',
    texto: 'Subvenciones, donaciones y legados',
    epigrafes: ['PN.A3'],
  },
  { clave: 'socios_externos', texto: 'Socios externos', epigrafes: ['PN.A4'] },
] as const;
export type ColumnaEcpnConsolidado =
  (typeof COLUMNAS_ECPN_CONSOLIDADO)[number]['clave'];

export interface FilaEcpnConsolidado {
  clave: string;
  texto: string;
  importes: Record<ColumnaEcpnConsolidado, number>;
  total: number;
  subtotal: boolean;
}

export interface EcpnCalculo {
  columnas: { clave: ColumnaEcpnConsolidado; texto: string }[];
  filas: FilaEcpnConsolidado[];
  /** Hay balance de apertura (si no, el saldo inicial es cero). */
  conApertura: boolean;
  /** Saldo final del ECPN = patrimonio neto del balance consolidado. */
  cuadra: boolean;
}

/**
 * Estado de cambios en el patrimonio neto consolidado (NOFCAC, modelo
 * normal), por diferencia entre el patrimonio neto de apertura y de cierre:
 *  I. Total ingresos y gastos reconocidos: resultado (dominante y socios
 *     externos), variación de los ajustes por cambios de valor (incluida la
 *     diferencia de conversión) y de las subvenciones;
 *  II. Operaciones con socios o propietarios: capital, prima, acciones de la
 *     dominante, otras aportaciones y dividendo a cuenta;
 *  III. Otras variaciones: el resto por columna (distribución del resultado
 *     anterior, variaciones de perímetro y de reservas), de modo que cada
 *     columna concilia al céntimo.
 */
export function ecpnConsolidado(p: {
  cierre: readonly LineaNofcac[];
  apertura: readonly LineaNofcac[] | null;
  resultadoDominante: Importe;
  resultadoSociosExternos: Importe;
}): EcpnCalculo {
  const col = (
    ls: readonly LineaNofcac[] | null,
    k: ColumnaEcpnConsolidado,
  ) => {
    const def = COLUMNAS_ECPN_CONSOLIDADO.find((x) => x.clave === k)!;
    return sumCents(def.epigrafes.map((e) => importeDe(ls, e)));
  };
  const vacio = () =>
    Object.fromEntries(
      COLUMNAS_ECPN_CONSOLIDADO.map((x) => [x.clave, 0n]),
    ) as Record<ColumnaEcpnConsolidado, bigint>;
  const inicial = vacio();
  const final = vacio();
  for (const x of COLUMNAS_ECPN_CONSOLIDADO) {
    inicial[x.clave] = col(p.apertura, x.clave);
    final[x.clave] = col(p.cierre, x.clave);
  }
  const delta = (k: ColumnaEcpnConsolidado) => final[k] - inicial[k];
  const resultado = vacio();
  resultado.resultado = toCents(p.resultadoDominante);
  resultado.socios_externos = toCents(p.resultadoSociosExternos);
  const ajustes = vacio();
  ajustes.ajustes_valor = delta('ajustes_valor');
  const subvenciones = vacio();
  subvenciones.subvenciones = delta('subvenciones');
  const reconocidos = vacio();
  for (const x of COLUMNAS_ECPN_CONSOLIDADO) {
    reconocidos[x.clave] =
      resultado[x.clave] + ajustes[x.clave] + subvenciones[x.clave];
  }
  const socios = vacio();
  for (const k of [
    'capital',
    'prima',
    'acciones_propias',
    'otras_aportaciones',
    'dividendo_cuenta',
  ] as const) {
    socios[k] = delta(k);
  }
  const otras = vacio();
  for (const x of COLUMNAS_ECPN_CONSOLIDADO) {
    otras[x.clave] =
      final[x.clave] -
      inicial[x.clave] -
      reconocidos[x.clave] -
      socios[x.clave];
  }
  const fila = (
    clave: string,
    texto: string,
    v: Record<ColumnaEcpnConsolidado, bigint>,
    subtotal = false,
  ): FilaEcpnConsolidado => ({
    clave,
    texto,
    importes: Object.fromEntries(
      COLUMNAS_ECPN_CONSOLIDADO.map((x) => [x.clave, fromCents(v[x.clave])]),
    ) as Record<ColumnaEcpnConsolidado, number>,
    total: fromCents(
      sumCents(COLUMNAS_ECPN_CONSOLIDADO.map((x) => v[x.clave])),
    ),
    subtotal,
  });
  const pnCierre = importeDe(p.cierre, 'PN');
  return {
    columnas: COLUMNAS_ECPN_CONSOLIDADO.map((x) => ({
      clave: x.clave,
      texto: x.texto,
    })),
    filas: [
      fila('A', 'A) SALDO AL INICIO DEL PERIODO', inicial, true),
      fila(
        'I',
        'I. Total ingresos y gastos consolidados reconocidos',
        reconocidos,
        true,
      ),
      fila('I.1', '1. Resultado consolidado del periodo', resultado),
      fila(
        'I.2',
        '2. Ajustes por cambios de valor (incluida la diferencia de conversión)',
        ajustes,
      ),
      fila('I.3', '3. Subvenciones, donaciones y legados', subvenciones),
      fila('II', 'II. Operaciones con socios o propietarios', socios),
      fila('III', 'III. Otras variaciones del patrimonio neto', otras),
      fila('B', 'B) SALDO AL FINAL DEL PERIODO', final, true),
    ],
    conApertura: p.apertura !== null,
    cuadra:
      sumCents(COLUMNAS_ECPN_CONSOLIDADO.map((x) => final[x.clave])) ===
      pnCierre,
  };
}

export interface LineaEfe {
  clave: string;
  texto: string;
  nivel: number;
  importe: number;
}

export interface EfeCalculo {
  lineas: LineaEfe[];
  explotacion: number;
  inversion: number;
  financiacion: number;
  efectoCambio: number;
  aumentoNeto: number;
  efectivoInicial: number;
  efectivoFinal: number;
  conApertura: boolean;
  /** A + B + C + D = variación del efectivo del balance. */
  cuadra: boolean;
}

/**
 * Estado de flujos de efectivo consolidado por el método indirecto desde el
 * balance de apertura y cierre y la PyG del periodo. Las partidas no
 * monetarias (amortización, deterioros, resultado de la puesta en
 * equivalencia) se ajustan en explotación y se compensan en inversión, de
 * modo que A + B + C + D es exactamente la variación del efectivo cuando los
 * dos balances cuadran.
 */
export function efeConsolidado(p: {
  cierre: Pick<EstadosNofcacCalculo, 'activo' | 'patrimonioNetoPasivo' | 'pyg'>;
  apertura: Pick<
    EstadosNofcacCalculo,
    'activo' | 'patrimonioNetoPasivo'
  > | null;
  resultadoSociosExternos: Importe;
}): EfeCalculo {
  const fin = [...p.cierre.activo, ...p.cierre.patrimonioNetoPasivo];
  const ini = p.apertura
    ? [...p.apertura.activo, ...p.apertura.patrimonioNetoPasivo]
    : null;
  const d = (k: string) => importeDe(fin, k) - importeDe(ini, k);
  const r = (k: string) => importeDe(p.cierre.pyg, k);
  const lineas: LineaEfe[] = [];
  const l = (clave: string, texto: string, v: bigint, nivel = 1) => {
    lineas.push({ clave, texto, nivel, importe: fromCents(v) });
    return v;
  };
  // A) Explotación.
  const antesImpuestos = r('P.A3');
  const amort = -r('P.8');
  const deterioroInm = -r('P.11');
  const peq = -(r('P.19') + r('P.19D'));
  const capitalCorriente =
    -d('B.II') -
    d('B.III') -
    d('B.VI') -
    d('B.X') +
    d('PC.II') +
    d('PC.V') +
    d('PC.VI') +
    d('PC.X');
  const otrosExplotacion = -d('A.VI') + d('PNC.I') + d('PNC.IV') + d('PNC.V');
  const impuestos = r('P.20');
  l('A', 'A) FLUJOS DE EFECTIVO DE LAS ACTIVIDADES DE EXPLOTACIÓN', 0n, 0);
  l('A.1', '1. Resultado consolidado antes de impuestos', antesImpuestos);
  l('A.2', '2. Ajustes del resultado', amort + deterioroInm + peq);
  l('A.2.a', 'a) Amortización del inmovilizado (+)', amort, 2);
  l(
    'A.2.b',
    'b) Deterioro y resultado por enajenaciones del inmovilizado',
    deterioroInm,
    2,
  );
  l('A.2.c', 'c) Resultado de sociedades puestas en equivalencia (−)', peq, 2);
  l('A.3', '3. Cambios en el capital corriente', capitalCorriente);
  l(
    'A.4',
    '4. Otros flujos de explotación (impuestos y otros activos y pasivos)',
    impuestos + otrosExplotacion,
  );
  const A =
    antesImpuestos +
    amort +
    deterioroInm +
    peq +
    capitalCorriente +
    impuestos +
    otrosExplotacion;
  // B) Inversión.
  const inmovilizado =
    -(d('A.I') + d('A.II') + d('A.III')) - amort - deterioroInm;
  const participaciones = -d('A.IV.1') - peq;
  const financieras = -(
    d('A.IV.2') +
    d('A.V') +
    d('B.I') +
    d('B.IV') +
    d('B.V')
  );
  l('B', 'B) FLUJOS DE EFECTIVO DE LAS ACTIVIDADES DE INVERSIÓN', 0n, 0);
  l(
    'B.1',
    '1. Inmovilizado intangible, material e inversiones inmobiliarias',
    inmovilizado,
  );
  l(
    'B.2',
    '2. Participaciones puestas en equivalencia (incluidos dividendos)',
    participaciones,
  );
  l(
    'B.3',
    '3. Otros activos financieros y activos mantenidos para la venta',
    financieras,
  );
  const B = inmovilizado + participaciones + financieras;
  // C) Financiación.
  const resultadoConsolidado = r('P.A5');
  const externos = toCents(p.resultadoSociosExternos);
  const sociosExternos = d('PN.A4') - externos;
  const patrimonio =
    d('PN') - d('PN.A2') - d('PN.A4') - (resultadoConsolidado - externos);
  const deudas =
    d('PNC.II') + d('PNC.III') + d('PC.I') + d('PC.III') + d('PC.IV');
  l('C', 'C) FLUJOS DE EFECTIVO DE LAS ACTIVIDADES DE FINANCIACIÓN', 0n, 0);
  l(
    'C.1',
    '1. Instrumentos de patrimonio y dividendos de la dominante',
    patrimonio,
  );
  l('C.2', '2. Operaciones con socios externos', sociosExternos);
  l('C.3', '3. Instrumentos de pasivo financiero', deudas);
  const C = patrimonio + sociosExternos + deudas;
  // D) Tipos de cambio y ajustes por cambios de valor.
  const D = d('PN.A2');
  l(
    'D',
    'D) EFECTO DE LAS VARIACIONES DE LOS TIPOS DE CAMBIO Y AJUSTES DE VALOR',
    D,
    0,
  );
  const E = A + B + C + D;
  l('E', 'E) AUMENTO / DISMINUCIÓN NETA DEL EFECTIVO (A + B + C + D)', E, 0);
  const efectivoIni = importeDe(ini, 'B.VII');
  const efectivoFin = importeDe(fin, 'B.VII');
  l('E.1', 'Efectivo o equivalentes al comienzo del periodo', efectivoIni);
  l('E.2', 'Efectivo o equivalentes al final del periodo', efectivoFin);
  // Totales de bloque en sus cabeceras.
  const total = new Map([
    ['A', A],
    ['B', B],
    ['C', C],
  ]);
  for (const x of lineas) {
    const t = total.get(x.clave);
    if (t !== undefined) x.importe = fromCents(t);
  }
  return {
    lineas,
    explotacion: fromCents(A),
    inversion: fromCents(B),
    financiacion: fromCents(C),
    efectoCambio: fromCents(D),
    aumentoNeto: fromCents(E),
    efectivoInicial: fromCents(efectivoIni),
    efectivoFinal: fromCents(efectivoFin),
    conApertura: p.apertura !== null,
    cuadra: E === efectivoFin - efectivoIni,
  };
}

/* ─────────────────────────── memoria consolidada ─────────────────────────── */

export interface MemoriaConsolidadaCalculo {
  perimetro: {
    companyId: string;
    nombre: string;
    metodo: string;
    participacionPct: number;
    monedaFuncional: string | null;
    fechaAdquisicion: string | null;
  }[];
  fondoComercio: {
    companyId: string;
    nombre: string;
    fondoComercio: number;
    amortizacionAcumulada: number;
    deterioroAcumulado: number;
    valorNetoCierre: number;
  }[];
  puestaEquivalencia: {
    companyId: string;
    nombre: string;
    participacionPct: number;
    fondoComercioImplicito: number;
    plusvaliasAsignadas: number;
    valorParticipacion: number;
    resultadoAtribuido: number;
  }[];
  sociosExternos: {
    companyId: string;
    nombre: string;
    patrimonio: number;
    resultado: number;
    total: number;
  }[];
  eliminaciones: {
    vendedor: string;
    vendedorNombre: string;
    comprador: string;
    compradorNombre: string;
    ventas: number;
    compras: number;
    diferenciaOperaciones: number;
    cobrar: number;
    pagar: number;
    diferenciaSaldos: number;
  }[];
  conversion: {
    companyId: string;
    nombre: string;
    monedaFuncional: string;
    diferenciaConversion: number;
  }[];
  totales: {
    fondoComercioNeto: number;
    puestaEquivalencia: number;
    sociosExternos: number;
    eliminacionesOperaciones: number;
    eliminacionesSaldos: number;
    diferenciaConversion: number;
    eliminacionesAplicadas: number;
    ajustesTransitoAplicados: number;
  };
}

/**
 * Desgloses de la memoria consolidada (NOFCAC, tercera parte): perímetro y
 * métodos, fondo de comercio, participaciones puestas en equivalencia, socios
 * externos, eliminaciones intragrupo y diferencias de conversión, desde los
 * estados consolidados. Determinista (ordenado por nombre e id).
 */
export function memoriaConsolidada(
  e: Pick<
    EstadosConsolidadosDto,
    | 'sociedades'
    | 'inversionPatrimonio'
    | 'fondoComercioDetalle'
    | 'puestaEquivalenciaDetalle'
    | 'sociosExternos'
    | 'conciliacionIntragrupo'
    | 'conversion'
    | 'eliminacionesAplicadas'
    | 'ajustesTransitoAplicados'
  >,
): MemoriaConsolidadaCalculo {
  const nombre = new Map(e.sociedades.map((s) => [s.companyId, s.nombre]));
  const n = (id: string) => nombre.get(id) ?? id;
  const orden = <T extends { companyId: string }>(xs: T[]) =>
    xs.sort(
      (a, b) =>
        n(a.companyId).localeCompare(n(b.companyId), 'es') ||
        (a.companyId < b.companyId ? -1 : 1),
    );
  const inversion = new Map(
    (e.inversionPatrimonio ?? []).map((i) => [i.companyId, i]),
  );
  const fcDet = new Map(
    (e.fondoComercioDetalle ?? []).map((f) => [f.companyId, f]),
  );
  const fondoComercio = orden(
    (e.inversionPatrimonio ?? [])
      .filter(
        (i) =>
          i.metodo !== 'puesta_equivalencia' && toCents(i.fondoComercio) > 0n,
      )
      .map((i) => {
        const f = fcDet.get(i.companyId);
        return {
          companyId: i.companyId,
          nombre: n(i.companyId),
          fondoComercio: i.fondoComercio,
          amortizacionAcumulada: f?.amortizacionAcumulada ?? 0,
          deterioroAcumulado: f?.deterioroAcumulado ?? 0,
          valorNetoCierre: f?.valorNetoCierre ?? i.fondoComercio,
        };
      }),
  );
  const peqDet = new Map(
    (e.puestaEquivalenciaDetalle ?? []).map((x) => [x.companyId, x]),
  );
  const puestaEquivalencia = orden(
    (e.inversionPatrimonio ?? [])
      .filter((i) => i.metodo === 'puesta_equivalencia')
      .map((i) => {
        const x = peqDet.get(i.companyId);
        return {
          companyId: i.companyId,
          nombre: n(i.companyId),
          participacionPct: i.participacionPct,
          fondoComercioImplicito: x?.fondoComercioImplicito ?? i.fondoComercio,
          plusvaliasAsignadas: x?.plusvaliasAsignadas ?? 0,
          valorParticipacion:
            x?.valorParticipacion ?? i.valorPuestaEquivalencia ?? 0,
          resultadoAtribuido:
            x?.resultadoAtribuido ?? i.resultadoPuestaEquivalencia ?? 0,
        };
      }),
  );
  const sociosExternos = orden(
    e.sociosExternos.porSociedad.map((s) => ({
      companyId: s.companyId,
      nombre: n(s.companyId),
      patrimonio: s.patrimonio,
      resultado: s.resultado,
      total: fromCents(toCents(s.patrimonio) + toCents(s.resultado)),
    })),
  );
  const eliminaciones = e.conciliacionIntragrupo
    .map((c) => ({
      vendedor: c.vendedor,
      vendedorNombre: n(c.vendedor),
      comprador: c.comprador,
      compradorNombre: n(c.comprador),
      ventas: c.ventas,
      compras: c.compras,
      diferenciaOperaciones: c.diferenciaOperaciones,
      cobrar: c.cobrar,
      pagar: c.pagar,
      diferenciaSaldos: c.diferenciaSaldos,
    }))
    .sort((a, b) =>
      `${a.vendedorNombre}|${a.compradorNombre}`.localeCompare(
        `${b.vendedorNombre}|${b.compradorNombre}`,
        'es',
      ),
    );
  const conversion = orden(
    (e.conversion ?? []).map((c) => ({
      companyId: c.companyId,
      nombre: n(c.companyId),
      monedaFuncional: c.monedaFuncional,
      diferenciaConversion: c.diferenciaConversion,
    })),
  );
  const suma = (vs: number[]) => fromCents(sumCents(vs.map((v) => toCents(v))));
  return {
    perimetro: orden(
      e.sociedades.map((s) => ({
        companyId: s.companyId,
        nombre: s.nombre,
        metodo: s.metodo,
        participacionPct: s.participacionPct,
        monedaFuncional: s.monedaFuncional ?? null,
        fechaAdquisicion: inversion.get(s.companyId)?.fechaAdquisicion ?? null,
      })),
    ),
    fondoComercio,
    puestaEquivalencia,
    sociosExternos,
    eliminaciones,
    conversion,
    totales: {
      fondoComercioNeto: suma(fondoComercio.map((f) => f.valorNetoCierre)),
      puestaEquivalencia: suma(
        puestaEquivalencia.map((x) => x.valorParticipacion),
      ),
      sociosExternos: suma(sociosExternos.map((s) => s.total)),
      eliminacionesOperaciones: suma(
        eliminaciones.map((x) => Math.min(x.ventas, x.compras)),
      ),
      eliminacionesSaldos: suma(
        eliminaciones.map((x) => Math.min(x.cobrar, x.pagar)),
      ),
      diferenciaConversion: suma(conversion.map((c) => c.diferenciaConversion)),
      eliminacionesAplicadas: e.eliminacionesAplicadas ?? 0,
      ajustesTransitoAplicados: e.ajustesTransitoAplicados ?? 0,
    },
  };
}

/* ─────────────────────────── exportación completa ─────────────────────────── */

interface FilaExportacionCompleta {
  estado: string;
  clave: string;
  epigrafe: string;
  detalle: string | null;
  importe: number;
  importeAnterior: number | null;
}

const COLUMNAS_COMPLETAS: ExportColumn<FilaExportacionCompleta>[] = [
  { key: 'estado', header: 'estado', type: 'texto', value: (r) => r.estado },
  { key: 'clave', header: 'clave', type: 'texto', value: (r) => r.clave },
  {
    key: 'epigrafe',
    header: 'epigrafe',
    type: 'texto',
    value: (r) => r.epigrafe,
  },
  { key: 'detalle', header: 'detalle', type: 'texto', value: (r) => r.detalle },
  {
    key: 'importe',
    header: 'importe',
    type: 'importe',
    value: (r) => r.importe,
  },
  {
    key: 'importeAnterior',
    header: 'importe_anterior',
    type: 'importe',
    value: (r) => r.importeAnterior,
  },
];

export interface EstadosNofcacCompletosExportables {
  activo: readonly LineaNofcacComparada[];
  patrimonioNetoPasivo: readonly LineaNofcacComparada[];
  pyg: readonly LineaNofcacComparada[];
  ecpn: EcpnCalculo | null;
  efe: EfeCalculo | null;
  memoria: MemoriaConsolidadaCalculo;
}

/**
 * CSV determinista de los estados NOFCAC completos (`;`, CRLF, BOM UTF-8):
 * balance y PyG con la columna comparativa, ECPN (una fila por movimiento y
 * columna), EFE y desgloses de la memoria. Sin marcas de tiempo.
 */
export function estadosNofcacCompletosACsv(
  e: EstadosNofcacCompletosExportables,
  meta: {
    grupo: string;
    desde: string;
    hasta: string;
    moneda: string;
    comparativa: { desde: string; hasta: string } | null;
  },
): string {
  const filas: FilaExportacionCompleta[] = [];
  const push = (
    estado: string,
    clave: string,
    epigrafe: string,
    detalle: string | null,
    importe: number,
    importeAnterior: number | null = null,
  ) =>
    filas.push({ estado, clave, epigrafe, detalle, importe, importeAnterior });
  push('identificacion', 'grupo', meta.grupo, null, 0);
  push('identificacion', 'periodo', `${meta.desde}/${meta.hasta}`, null, 0);
  push(
    'identificacion',
    'comparativa',
    meta.comparativa
      ? `${meta.comparativa.desde}/${meta.comparativa.hasta}`
      : 'sin comparativa',
    null,
    0,
  );
  push('identificacion', 'moneda', meta.moneda, null, 0);
  push('identificacion', 'marco', 'NOFCAC RD 1159/2010', null, 0);
  const volcar = (estado: string, ls: readonly LineaNofcacComparada[]) => {
    for (const l of ls) {
      push(estado, l.clave, l.texto, null, l.importe, l.importeAnterior);
      for (const c of l.cuentas)
        push(estado, l.clave, l.texto, c.codigo, c.importe);
    }
  };
  volcar('balance_activo', e.activo);
  volcar('balance_patrimonio_neto_pasivo', e.patrimonioNetoPasivo);
  volcar('perdidas_ganancias', e.pyg);
  if (e.ecpn) {
    for (const f of e.ecpn.filas) {
      for (const c of e.ecpn.columnas) {
        push('ecpn', f.clave, f.texto, c.clave, f.importes[c.clave]);
      }
      push('ecpn', f.clave, f.texto, 'total', f.total);
    }
  }
  if (e.efe) {
    for (const l of e.efe.lineas)
      push('efe', l.clave, l.texto, null, l.importe);
  }
  const m = e.memoria;
  for (const s of m.perimetro) {
    push(
      'memoria_perimetro',
      s.companyId,
      s.nombre,
      `${s.metodo} ${s.participacionPct}%`,
      s.participacionPct,
    );
  }
  for (const f of m.fondoComercio) {
    push(
      'memoria_fondo_comercio',
      f.companyId,
      f.nombre,
      'valor_neto',
      f.valorNetoCierre,
    );
  }
  for (const x of m.puestaEquivalencia) {
    push(
      'memoria_puesta_equivalencia',
      x.companyId,
      x.nombre,
      'valor_participacion',
      x.valorParticipacion,
    );
  }
  for (const s of m.sociosExternos) {
    push('memoria_socios_externos', s.companyId, s.nombre, 'total', s.total);
  }
  for (const x of m.eliminaciones) {
    push(
      'memoria_eliminaciones',
      `${x.vendedor}|${x.comprador}`,
      `${x.vendedorNombre} → ${x.compradorNombre}`,
      'diferencia_saldos',
      x.diferenciaSaldos,
    );
  }
  for (const c of m.conversion) {
    push(
      'memoria_conversion',
      c.companyId,
      c.nombre,
      c.monedaFuncional,
      c.diferenciaConversion,
    );
  }
  return toCsv(COLUMNAS_COMPLETAS, filas, { decimal: 'coma' });
}

/* ───────────────────────────── contratos de la API ───────────────────────────── */

export const aplicarAjustesTransitoSchema = z
  .object({ desde: fecha, hasta: fecha })
  .refine((p) => p.desde <= p.hasta, {
    path: ['hasta'],
    message: '`hasta` no puede ser anterior a `desde`',
  });
export type AplicarAjustesTransitoInput = z.input<
  typeof aplicarAjustesTransitoSchema
>;

export const anularAjusteTransitoSchema = z.object({
  motivo: z.string().trim().min(3).max(240),
});
export type AnularAjusteTransitoInput = z.input<
  typeof anularAjusteTransitoSchema
>;

export interface AjusteTransitoDto {
  id: string;
  desde: string;
  hasta: string;
  vendedor: string;
  comprador: string;
  moneda: string;
  cobroEnTransito: number;
  pagoEnTransito: number;
  lineas: { cuenta: string; debe: number; haber: number }[];
  partidas: {
    numero: string;
    /** Fase 40: en divisa también `diferencia_cambio`. */
    clase: ClaseCasacionSaldos | ClaseCasacionDivisa;
    instrumento: InstrumentoTransito | null;
    fechaMovimiento: string | null;
    importe: number;
  }[];
  estado: EstadoAjusteTransito;
  motivoAnulacion: string | null;
  aplicadoEn: string;
  version: number;
  /**
   * Fase 40: par con monedas distintas. `cobroEnTransito` va en la moneda
   * del vendedor, `pagoEnTransito` en la del comprador y `lineas` en la de
   * presentación. Null en un par de la misma moneda.
   */
  divisa: AjusteTransitoDivisaDto | null;
}

export interface ParCasacionSaldosDto extends CasacionSaldosCalculo {
  vendedor: string;
  vendedorNombre: string;
  comprador: string;
  compradorNombre: string;
  monedaVendedor: string;
  monedaComprador: string;
  /**
   * Las dos sociedades no comparten moneda. Desde la Fase 40 el par se casa
   * en `divisa` (moneda de presentación, tipos de cierre); los importes de
   * la Fase 23 de este par mezclan monedas y son solo orientativos.
   */
  monedasDistintas: boolean;
  /** Fase 40: casación en moneda de presentación (null si comparten moneda). */
  divisa: CasacionDivisaDto | null;
  /** Fase 40: monedas distintas sin tipo de cierre de consolidación. */
  faltaTipoCierre: boolean;
  /** Ajuste de tránsito que se aplicaría ahora (null si no hay tránsito). */
  propuesta: {
    cobroEnTransito: number;
    pagoEnTransito: number;
    lineas: { cuenta: string; debe: number; haber: number }[];
  } | null;
  /** Ajuste aplicado (persistido) para el par y periodo, si lo hay. */
  aplicado: AjusteTransitoDto | null;
  /** El ajuste aplicado ya no coincide con la casación actual. */
  aplicadoDesfasado: boolean;
}

export interface CasacionSaldosDto {
  grupoId: string;
  desde: string;
  hasta: string;
  pares: ParCasacionSaldosDto[];
  conDiferencias: boolean;
  totales: {
    cobrar: number;
    pagar: number;
    diferencia: number;
    cobroEnTransito: number;
    pagoEnTransito: number;
    diferenciaAnticipos: number;
  };
}

export interface AplicacionAjustesTransitoDto {
  grupoId: string;
  desde: string;
  hasta: string;
  creados: number;
  sustituidos: number;
  sinCambios: number;
  anulados: number;
  /** Eliminaciones de saldos aplicadas que quedaron desfasadas y se anularon. */
  eliminacionesSaldosAnuladas: number;
  ajustes: AjusteTransitoDto[];
}

export interface PuestaEquivalenciaSociedadDto extends Omit<
  PuestaEquivalenciaCalculo,
  'ajustes'
> {
  nombre: string;
  fechaAdquisicion: string;
  deterioros: {
    id: string;
    fecha: string;
    importe: number;
    motivo: string;
    estado: 'vigente' | 'anulado';
    version: number;
  }[];
}

export interface PuestaEquivalenciaGrupoDto {
  grupoId: string;
  desde: string;
  hasta: string;
  sociedades: PuestaEquivalenciaSociedadDto[];
  totales: {
    valorParticipacion: number;
    fondoComercioImplicito: number;
    plusvaliasAsignadas: number;
    amortizacionPeriodo: number;
    deterioroPeriodo: number;
    resultadoAtribuido: number;
  };
}

export interface EstadosNofcacCompletosDto {
  grupoId: string;
  grupo: string;
  desde: string;
  hasta: string;
  monedaPresentacion: string;
  cerrado: boolean;
  activo: LineaNofcacComparada[];
  patrimonioNetoPasivo: LineaNofcacComparada[];
  pyg: LineaNofcacComparada[];
  totales: EstadosNofcacCalculo['totales'];
  cuadraBalance: boolean;
  cuadraPyg: boolean;
  sinClasificar: EstadosNofcacCalculo['sinClasificar'];
  /** Periodo comparativo (ejercicio anterior) y de dónde sale. */
  comparativa: {
    desde: string;
    hasta: string;
    origen: 'cierre' | 'calculo';
    totales: EstadosNofcacCalculo['totales'];
  } | null;
  ecpn: EcpnCalculo;
  efe: EfeCalculo;
  memoria: MemoriaConsolidadaCalculo;
  avisos: string[];
}

/** Mismo periodo un año antes (29-feb → 28-feb). */
export function periodoAnterior(p: { desde: string; hasta: string }): {
  desde: string;
  hasta: string;
} {
  const menosUnAnio = (iso: string) => {
    const y = Number(iso.slice(0, 4)) - 1;
    const md = iso.slice(5);
    const bisiesto = (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0;
    return `${y}-${md === '02-29' && !bisiesto ? '02-28' : md}`;
  };
  return { desde: menosUnAnio(p.desde), hasta: menosUnAnio(p.hasta) };
}

/** Periodo cuyo cierre es el balance de apertura: año anterior hasta `desde − 1`. */
export function periodoApertura(p: { desde: string }): {
  desde: string;
  hasta: string;
} {
  const d = new Date(`${p.desde}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() - 1);
  const hasta = d.toISOString().slice(0, 10);
  return { desde: periodoAnterior({ desde: p.desde, hasta }).desde, hasta };
}
