/**
 * Opción 3 · Fase 40 — Tránsitos intragrupo en divisa.
 *
 * La Fase 23 casa los saldos recíprocos de un par y ajusta las partidas en
 * tránsito solo si vendedor y comprador comparten moneda funcional. Aquí se
 * casa un par con monedas distintas:
 *  - el tránsito se mide en la moneda nativa del lado que lo debe registrar
 *    (cobro en tránsito en la del vendedor, pago en tránsito en la del
 *    comprador), que es lo que la eliminación de saldos descuenta antes de
 *    convertir;
 *  - todo lo demás se convierte a la moneda de presentación del grupo al tipo
 *    de cierre de cada sociedad, y lo que queda entre facturas casadas es
 *    diferencia de cambio (no se elimina: va a 6680/7680 del consolidado).
 * Todo en céntimos `BigInt`; los tipos, con 8 decimales.
 */
import { z } from 'zod';
import {
  centsToNumeric,
  mulDivRound,
  sumCents,
  toCents,
  toScaled,
} from './dinero';
import type { AjusteConsolidacion, LineaAjusteConsolidacion } from './calculo';
import { normalizarNumeroDocumento } from './group-reporting-avanzado';
import {
  CUENTA_EFECTIVO_TRANSITO_INTRAGRUPO,
  type DocumentoSaldoIntragrupo,
  type InstrumentoTransito,
  type LiquidacionSaldo,
} from './fase23';
import {
  CUENTA_DIFERENCIAS_NEGATIVAS_CAMBIO,
  CUENTA_DIFERENCIAS_POSITIVAS_CAMBIO,
} from './fase25';

/* ─────────────────────────────── constantes ─────────────────────────────── */

export const CODIGOS_ERROR_FASE40 = {
  /** Falta el tipo de cierre de consolidación de alguna moneda del par. */
  TIPO_CIERRE_FALTA: 'FX_RATE_MISSING',
} as const;

export const CLASES_CASACION_DIVISA = [
  'casada',
  'diferencia_cambio',
  'solo_vendedor',
  'solo_comprador',
  'cobro_en_transito',
  'pago_en_transito',
] as const;
export type ClaseCasacionDivisa = (typeof CLASES_CASACION_DIVISA)[number];

export const CLASE_CASACION_DIVISA_LABELS: Record<ClaseCasacionDivisa, string> =
  {
    casada: 'Casada',
    diferencia_cambio: 'Diferencia de cambio (tipos de cierre distintos)',
    solo_vendedor: 'Factura solo registrada por el vendedor',
    solo_comprador: 'Factura solo registrada por el comprador',
    cobro_en_transito:
      'Cobro en tránsito (pagado y no registrado por el vendedor)',
    pago_en_transito:
      'Pago en tránsito (cobrado y no registrado por el comprador)',
  };

const ESCALA_TASA = 10n ** 8n;

/** Tipo (presentación por 1 de la moneda funcional) escalado a 8 decimales. */
export function tasaCierreEscalada(tasa: string | number): bigint {
  const v = toScaled(tasa, 8);
  if (v <= 0n) throw new RangeError(`Tipo de cambio no válido: ${tasa}`);
  return v;
}

/** Céntimos de la moneda funcional → céntimos de presentación (half-up). */
export function convertirCentimos(
  cents: bigint,
  tasa: string | number,
): bigint {
  return mulDivRound(cents, tasaCierreEscalada(tasa), ESCALA_TASA);
}

/* ──────────────────────────────── casación ──────────────────────────────── */

export interface PartidaCasacionDivisa {
  clase: ClaseCasacionDivisa;
  numero: string;
  /** Pendiente del vendedor en su moneda (null si no la registró). */
  vendedorPendienteCentimos: string | null;
  /** Pendiente del comprador en su moneda (null si no la registró). */
  compradorPendienteCentimos: string | null;
  /** Aportación a la diferencia de saldos en moneda de presentación. */
  impactoCentimos: string;
  /** Importe en la moneda nativa del lado que debe registrarlo (tránsito). */
  transitoNativoCentimos: string | null;
  instrumento: InstrumentoTransito | null;
  fechaMovimiento: string | null;
}

export interface CasacionDivisaCalculo {
  tasaVendedor: string;
  tasaComprador: string;
  /** Pendiente de cobro del vendedor en su moneda. */
  cobrarNativoCentimos: string;
  /** Pendiente de pago del comprador en su moneda. */
  pagarNativoCentimos: string;
  /** Ambos convertidos al tipo de cierre de su sociedad. */
  cobrarCentimos: string;
  pagarCentimos: string;
  /** cobrar − pagar en presentación: igual a la suma de los impactos. */
  diferenciaCentimos: string;
  /** Cobros en tránsito en la moneda del vendedor. */
  cobroEnTransitoCentimos: string;
  /** Pagos en tránsito en la moneda del comprador. */
  pagoEnTransitoCentimos: string;
  cobroEnTransitoPresentacionCentimos: string;
  pagoEnTransitoPresentacionCentimos: string;
  /** Facturas de un solo lado (en presentación, con signo). */
  noExplicadoCentimos: string;
  /** Diferencia de cambio del par (en presentación, con signo). */
  diferenciaCambioCentimos: string;
  partidas: PartidaCasacionDivisa[];
}

const ordenDoc = (a: DocumentoSaldoIntragrupo, b: DocumentoSaldoIntragrupo) =>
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
 * Casación de un par con monedas distintas a `hasta`. Las facturas se
 * emparejan por número normalizado como en la Fase 23. Para cada factura
 * casada con totales TV (vendedor) y TC (comprador) y liquidado LV y LC:
 *  - si el comprador ha liquidado una fracción mayor (LC/TC > LV/TV), el
 *    cobro en tránsito es TV·LC/TC − LV en la moneda del vendedor;
 *  - si es el vendedor (LV/TV > LC/TC), el pago en tránsito es
 *    TC·LV/TV − LC en la moneda del comprador;
 *  - el resto de su aportación (en presentación) es diferencia de cambio.
 * La diferencia del par se calcula convirtiendo los pendientes agregados
 * (igual que la eliminación de saldos); el redondeo de convertir factura a
 * factura se lleva a la diferencia de cambio, así la suma de impactos es
 * exactamente la diferencia. No muta las entradas.
 */
export function casarSaldosIntragrupoDivisa(p: {
  hasta: string;
  vendedor: readonly DocumentoSaldoIntragrupo[];
  comprador: readonly DocumentoSaldoIntragrupo[];
  /** Tipo de cierre de la moneda del vendedor ('1' si es la de presentación). */
  tasaVendedor: string;
  tasaComprador: string;
}): CasacionDivisaCalculo {
  const convV = (c: bigint) => convertirCentimos(c, p.tasaVendedor);
  const convC = (c: bigint) => convertirCentimos(c, p.tasaComprador);
  const agrupar = (docs: readonly DocumentoSaldoIntragrupo[]) => {
    const m = new Map<string, DocumentoSaldoIntragrupo[]>();
    for (const d of [...docs]
      .filter((x) => x.fecha <= p.hasta)
      .sort(ordenDoc)) {
      const k = normalizarNumeroDocumento(d.numero);
      m.set(k, [...(m.get(k) ?? []), d]);
    }
    return m;
  };
  const resumen = (d: DocumentoSaldoIntragrupo) => {
    const movs = d.liquidaciones.filter((l) => l.fecha <= p.hasta);
    const total = toCents(d.total);
    const liquidado = sumCents(movs.map((l) => toCents(l.importe)));
    const ultimo: LiquidacionSaldo | undefined = [...movs].sort((a, b) =>
      a.fecha < b.fecha ? -1 : a.fecha > b.fecha ? 1 : 0,
    )[movs.length - 1];
    return { total, liquidado, pendiente: total - liquidado, ultimo };
  };
  const v = agrupar(p.vendedor);
  const c = agrupar(p.comprador);
  const numeros = [...new Set([...v.keys(), ...c.keys()])].sort();
  const partidas: PartidaCasacionDivisa[] = [];
  let cobrarN = 0n;
  let pagarN = 0n;
  let cobroN = 0n;
  let pagoN = 0n;
  let soloP = 0n;
  const txt = (x: bigint | null) => (x === null ? null : x.toString());
  const anadir = (
    clase: ClaseCasacionDivisa,
    numero: string,
    pv: bigint | null,
    pc: bigint | null,
    impacto: bigint,
    transito: bigint | null = null,
    mov?: LiquidacionSaldo,
  ) =>
    partidas.push({
      clase,
      numero,
      vendedorPendienteCentimos: txt(pv),
      compradorPendienteCentimos: txt(pc),
      impactoCentimos: impacto.toString(),
      transitoNativoCentimos: txt(transito),
      instrumento: mov?.instrumento ?? null,
      fechaMovimiento: mov?.fecha ?? null,
    });
  for (const numero of numeros) {
    const vs = v.get(numero) ?? [];
    const cs = c.get(numero) ?? [];
    for (let i = 0; i < Math.max(vs.length, cs.length); i++) {
      const rv = vs[i] ? resumen(vs[i]) : null;
      const rc = cs[i] ? resumen(cs[i]) : null;
      if (rv) cobrarN += rv.pendiente;
      if (rc) pagarN += rc.pendiente;
      if (rv && rc) {
        const impacto = convV(rv.pendiente) - convC(rc.pendiente);
        let transitoP = 0n;
        if (rv.total > 0n && rc.total > 0n) {
          const cruce = rc.liquidado * rv.total - rv.liquidado * rc.total;
          if (cruce > 0n) {
            const t =
              mulDivRound(rv.total, rc.liquidado, rc.total) - rv.liquidado;
            if (t > 0n) {
              cobroN += t;
              transitoP = convV(t);
              anadir(
                'cobro_en_transito',
                numero,
                rv.pendiente,
                rc.pendiente,
                transitoP,
                t,
                rc.ultimo,
              );
            }
          } else if (cruce < 0n) {
            const t =
              mulDivRound(rc.total, rv.liquidado, rv.total) - rc.liquidado;
            if (t > 0n) {
              pagoN += t;
              transitoP = -convC(t);
              anadir(
                'pago_en_transito',
                numero,
                rv.pendiente,
                rc.pendiente,
                transitoP,
                t,
                rv.ultimo,
              );
            }
          }
        }
        const cambio = impacto - transitoP;
        if (cambio !== 0n) {
          anadir(
            'diferencia_cambio',
            numero,
            rv.pendiente,
            rc.pendiente,
            cambio,
          );
        } else if (transitoP === 0n) {
          anadir('casada', numero, rv.pendiente, rc.pendiente, 0n);
        }
      } else if (rv && rv.pendiente !== 0n) {
        const imp = convV(rv.pendiente);
        soloP += imp;
        anadir('solo_vendedor', numero, rv.pendiente, null, imp);
      } else if (rc && rc.pendiente !== 0n) {
        const imp = -convC(rc.pendiente);
        soloP += imp;
        anadir('solo_comprador', numero, null, rc.pendiente, imp);
      }
    }
  }
  const cobrarP = convV(cobrarN);
  const pagarP = convC(pagarN);
  const diferencia = cobrarP - pagarP;
  // Redondeo de convertir factura a factura frente al agregado: a cambio.
  const residuo =
    diferencia - sumCents(partidas.map((x) => BigInt(x.impactoCentimos)));
  if (residuo !== 0n) {
    const ultima = [...partidas]
      .reverse()
      .find((x) => x.clase === 'diferencia_cambio');
    if (ultima) {
      ultima.impactoCentimos = (
        BigInt(ultima.impactoCentimos) + residuo
      ).toString();
    } else {
      anadir(
        'diferencia_cambio',
        '(redondeo de conversión)',
        null,
        null,
        residuo,
      );
    }
  }
  const cobroP = convV(cobroN);
  const pagoP = convC(pagoN);
  return {
    tasaVendedor: String(p.tasaVendedor),
    tasaComprador: String(p.tasaComprador),
    cobrarNativoCentimos: cobrarN.toString(),
    pagarNativoCentimos: pagarN.toString(),
    cobrarCentimos: cobrarP.toString(),
    pagarCentimos: pagarP.toString(),
    diferenciaCentimos: diferencia.toString(),
    cobroEnTransitoCentimos: cobroN.toString(),
    pagoEnTransitoCentimos: pagoN.toString(),
    cobroEnTransitoPresentacionCentimos: cobroP.toString(),
    pagoEnTransitoPresentacionCentimos: pagoP.toString(),
    noExplicadoCentimos: soloP.toString(),
    // Suma de los impactos de cambio = diferencia − tránsitos − un solo lado.
    diferenciaCambioCentimos: (diferencia - cobroP + pagoP - soloP).toString(),
    partidas,
  };
}

/* ─────────────────────────── ajuste de tránsito ─────────────────────────── */

/** Huella canónica del ajuste en divisa: misma huella, sin cambios. */
export function huellaAjusteTransitoDivisa(p: {
  monedaVendedor: string;
  monedaComprador: string;
  tasaVendedor: string;
  tasaComprador: string;
  cobroEnTransitoCentimos: string;
  pagoEnTransitoCentimos: string;
  diferenciaCambioCentimos: string;
}): string {
  const t = (x: string) => tasaCierreEscalada(x).toString();
  return [
    'fx',
    p.monedaVendedor,
    p.monedaComprador,
    t(p.tasaVendedor),
    t(p.tasaComprador),
    BigInt(p.cobroEnTransitoCentimos).toString(),
    BigInt(p.pagoEnTransitoCentimos).toString(),
    BigInt(p.diferenciaCambioCentimos).toString(),
  ].join(':');
}

/**
 * Asiento de consolidación del par en presentación:
 *  - cobro en tránsito: 5790 a 4300 (crédito del vendedor);
 *  - pago en tránsito: 4000 (deuda del comprador) a 5790;
 *  - diferencia de cambio positiva (el crédito convertido supera a la
 *    deuda): 6680 a 4300; negativa: 4000 a 7680.
 * La eliminación de saldos del par descuenta la diferencia de cambio, así
 * que 4300 y 4000 quedan a cero sin pasar por 5550. Null si todo es cero.
 */
export function ajusteTransitoDivisa(p: {
  concepto: string;
  cobroEnTransitoPresentacionCentimos: string;
  pagoEnTransitoPresentacionCentimos: string;
  diferenciaCambioCentimos: string;
}): AjusteConsolidacion | null {
  const cobro = BigInt(p.cobroEnTransitoPresentacionCentimos);
  const pago = BigInt(p.pagoEnTransitoPresentacionCentimos);
  const cambio = BigInt(p.diferenciaCambioCentimos);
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
  if (cambio > 0n) {
    lineas.push(
      l(CUENTA_DIFERENCIAS_NEGATIVAS_CAMBIO, cambio, 0n),
      l('4300', 0n, cambio),
    );
  } else if (cambio < 0n) {
    lineas.push(
      l('4000', -cambio, 0n),
      l(CUENTA_DIFERENCIAS_POSITIVAS_CAMBIO, 0n, -cambio),
    );
  }
  return lineas.length === 0
    ? null
    : { concepto: p.concepto, origen: 'automatico', lineas };
}

/* ─────────────────────────── contratos de la API ─────────────────────────── */

const centimos = z.string().regex(/^-?\d+$/, 'Céntimos enteros en texto');
const centimosNoNegativos = z.string().regex(/^\d+$/, 'Céntimos enteros ≥ 0');
const moneda = z.string().regex(/^[A-Z]{3}$/);
const tasa = z.string().regex(/^\d+(\.\d{1,8})?$/);

export const partidaCasacionDivisaSchema = z
  .object({
    clase: z.enum(CLASES_CASACION_DIVISA),
    numero: z.string(),
    vendedorPendienteCentimos: centimos.nullable(),
    compradorPendienteCentimos: centimos.nullable(),
    impactoCentimos: centimos,
    transitoNativoCentimos: centimosNoNegativos.nullable(),
    instrumento: z
      .enum(['transferencia', 'remesa', 'talon', 'compensacion', 'anticipo'])
      .nullable(),
    fechaMovimiento: z.string().nullable(),
  })
  .strict();

/** Bloque `divisa` de un par de la casación (solo con monedas distintas). */
export const casacionDivisaDtoSchema = z
  .object({
    monedaPresentacion: moneda,
    tasaVendedor: tasa,
    tasaComprador: tasa,
    cobrarNativoCentimos: centimos,
    pagarNativoCentimos: centimos,
    cobrarCentimos: centimos,
    pagarCentimos: centimos,
    diferenciaCentimos: centimos,
    cobroEnTransitoCentimos: centimosNoNegativos,
    pagoEnTransitoCentimos: centimosNoNegativos,
    cobroEnTransitoPresentacionCentimos: centimosNoNegativos,
    pagoEnTransitoPresentacionCentimos: centimosNoNegativos,
    noExplicadoCentimos: centimos,
    diferenciaCambioCentimos: centimos,
    partidas: z.array(partidaCasacionDivisaSchema),
  })
  .strict();
export type CasacionDivisaDto = z.infer<typeof casacionDivisaDtoSchema>;

/** Bloque `divisa` de un ajuste de tránsito aplicado (null en la Fase 23). */
export const ajusteTransitoDivisaDtoSchema = z
  .object({
    monedaVendedor: moneda,
    monedaComprador: moneda,
    monedaPresentacion: moneda,
    tasaVendedor: tasa,
    tasaComprador: tasa,
    /** Cobro en tránsito en la moneda del vendedor. */
    cobroEnTransitoCentimos: centimosNoNegativos,
    /** Pago en tránsito en la moneda del comprador. */
    pagoEnTransitoCentimos: centimosNoNegativos,
    diferenciaCambioCentimos: centimos,
  })
  .strict();
export type AjusteTransitoDivisaDto = z.infer<
  typeof ajusteTransitoDivisaDtoSchema
>;
