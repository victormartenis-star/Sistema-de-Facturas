import { z } from 'zod';
import type { Transiciones } from './maquina-estados';
import { addDays, addMonths } from './calculo';
import { mulDivRound, sumCents } from './dinero';
import type { SEVERIDADES_ALERTA_CIERRE } from './fase56';
import { rangoPeriodoIva } from './periodo-iva';

// Fase 62. IVA, SII y retenciones. Céntimos y puntos básicos en BigInt; los
// tipos, umbrales y plazos legales llegan siempre como argumento (viven en
// `tax_regimes`, por empresa y ejercicio, con su norma).

/* ───────────────────────────── periodos ───────────────────────────── */

export const MODELOS_PERIODICOS = ['303', '349', '111', '115', '123'] as const;
export const MODELOS_ANUALES = ['390', '347', '190', '180', '193'] as const;
export const MODELOS_FISCALES = [
  ...MODELOS_PERIODICOS,
  ...MODELOS_ANUALES,
] as const;
export type ModeloFiscal = (typeof MODELOS_FISCALES)[number];
export const MODELOS_RETENCION = ['111', '115', '123'] as const;
export type ModeloRetencion = (typeof MODELOS_RETENCION)[number];

/** Modelo periódico cuya suma da cada resumen anual. */
export const PERIODICO_DE_ANUAL: Partial<Record<ModeloFiscal, ModeloFiscal>> = {
  '390': '303',
  '190': '111',
  '180': '115',
  '193': '123',
};

export const REGIMENES_IVA = ['pyme', 'gran_empresa'] as const;
export type RegimenIva = (typeof REGIMENES_IVA)[number];
export type TipoPeriodo = 'trimestral' | 'mensual' | 'anual';

export interface PeriodoFiscal {
  codigo: string;
  ejercicio: number;
  tipo: TipoPeriodo;
  desde: string;
  hasta: string;
  /** Último periodo de su ejercicio. */
  ultimo: boolean;
}

/** `2026-T1`, `2026-M03` o `2026`. Lanza Error si no es válido. */
export function periodoFiscal(codigo: string): PeriodoFiscal {
  const m = /^(20\d{2})(?:-(?:(T[1-4])|M(0[1-9]|1[0-2])))?$/.exec(codigo);
  if (!m)
    throw new Error(
      `Periodo fiscal no válido: "${codigo}" (AAAA-T1, AAAA-M01 o AAAA)`,
    );
  const ejercicio = Number(m[1]);
  if (m[2]) {
    const { from, to } = rangoPeriodoIva(codigo);
    return {
      codigo,
      ejercicio,
      tipo: 'trimestral',
      desde: from,
      hasta: to,
      ultimo: m[2] === 'T4',
    };
  }
  if (m[3]) {
    const desde = `${m[1]}-${m[3]}-01`;
    return {
      codigo,
      ejercicio,
      tipo: 'mensual',
      desde,
      hasta: addDays(addMonths(desde, 1), -1),
      ultimo: m[3] === '12',
    };
  }
  return {
    codigo,
    ejercicio,
    tipo: 'anual',
    desde: `${m[1]}-01-01`,
    hasta: `${m[1]}-12-31`,
    ultimo: true,
  };
}

/** Códigos de los periodos de un ejercicio, en orden. */
export function periodosDelEjercicio(
  ejercicio: number,
  tipo: TipoPeriodo,
): string[] {
  if (tipo === 'anual') return [String(ejercicio)];
  return Array.from({ length: tipo === 'mensual' ? 12 : 4 }, (_, i) =>
    tipo === 'mensual'
      ? `${ejercicio}-M${String(i + 1).padStart(2, '0')}`
      : `${ejercicio}-T${i + 1}`,
  );
}

interface RegimenPeriodicidad {
  regimen: RegimenIva;
  sii: boolean;
  devolucionMensual: boolean;
}

/** Gran empresa, SII o devolución mensual liquidan el IVA cada mes. */
export function periodicidadIva(r: RegimenPeriodicidad): TipoPeriodo {
  return r.regimen === 'gran_empresa' || r.sii || r.devolucionMensual
    ? 'mensual'
    : 'trimestral';
}

/**
 * Las retenciones solo son mensuales en una gran empresa: estar en el SII no
 * cambia su periodicidad.
 */
export function periodicidadModelo(
  modelo: ModeloFiscal,
  r: RegimenPeriodicidad,
): TipoPeriodo {
  if ((MODELOS_ANUALES as readonly string[]).includes(modelo)) return 'anual';
  if (modelo === '303' || modelo === '349') return periodicidadIva(r);
  return r.regimen === 'gran_empresa' ? 'mensual' : 'trimestral';
}

/** Régimen que corresponde al volumen del año anterior; nulo sin volumen. */
export function regimenPorVolumen(
  volumenAnterior: bigint | null,
  umbral: bigint,
): RegimenIva | null {
  if (volumenAnterior === null) return null;
  return volumenAnterior > umbral ? 'gran_empresa' : 'pyme';
}

/* ───────────────────────── libro registro de IVA ───────────────────────── */

export const TRATAMIENTOS_IVA = [
  'sujeto',
  'isp',
  'intracomunitaria_bienes',
  'intracomunitaria_servicios',
  'exento',
  'no_sujeto',
] as const;
export type TratamientoIva = (typeof TRATAMIENTOS_IVA)[number];
export const esIntracomunitaria = (t: TratamientoIva) =>
  t === 'intracomunitaria_bienes' || t === 'intracomunitaria_servicios';

export type ClaseFactura = 'compra' | 'venta';

/**
 * Fecha que sitúa la factura en un periodo: devengo en las emitidas y en las
 * autoliquidadas; registro en las demás recibidas (nace el derecho a deducir).
 * Es la misma regla que `erp_fecha_iva` en la base de datos.
 */
export function fechaIva(f: {
  clase: ClaseFactura;
  isp: boolean;
  fechaExpedicion: string;
  fechaOperacion: string | null;
  fechaRegistro: string | null;
}): string {
  return (
    (f.clase === 'venta' || f.isp ? f.fechaOperacion : f.fechaRegistro) ??
    f.fechaExpedicion
  );
}

/** Motivo por el que el tratamiento contradice la factura, o nulo. */
export function incoherenciaTratamiento(f: {
  clase: ClaseFactura;
  isp: boolean;
  cuotaCentimos: bigint;
  tratamiento: TratamientoIva;
}): string | null {
  const { tratamiento: t } = f;
  if (t === 'sujeto')
    return f.isp ? 'Una factura con ISP no lleva IVA repercutido' : null;
  if (t === 'isp')
    return f.isp ? null : 'La factura no está marcada con inversión (ISP)';
  if (f.cuotaCentimos !== 0n)
    return 'El tratamiento elegido no admite cuota en la factura';
  if (esIntracomunitaria(t) && f.clase === 'compra')
    return f.isp
      ? null
      : 'Una adquisición intracomunitaria se autoliquida: marca la factura con ISP';
  return f.isp ? 'Una factura con ISP no es exenta ni no sujeta' : null;
}

export interface FacturaIva {
  facturaId: string;
  numero: string;
  clase: ClaseFactura;
  terceroId: string;
  nif: string | null;
  nombre: string;
  fechaExpedicion: string;
  fechaOperacion: string | null;
  fechaRegistro: string | null;
  /** Nulo: se deduce de la marca de ISP de la factura. */
  tratamiento: TratamientoIva | null;
  isp: boolean;
  rectificativa: boolean;
  bienInversion: boolean;
  baseCentimos: bigint;
  cuotaCentimos: bigint;
  /** Garantía de obra: informativa, no reduce la base ni la cuota. */
  garantiaCentimos: bigint;
  irpfCentimos: bigint;
  lineas: readonly { baseCentimos: bigint; tipoBps: bigint }[];
}

export interface DesgloseIva {
  tipoBps: bigint;
  baseCentimos: bigint;
  /** Cuota que figura en la factura. */
  cuotaCentimos: bigint;
  /** Cuota que declara el destinatario (ISP e intracomunitarias). */
  autoliquidadaCentimos: bigint;
}

export const AVISOS_LIBRO_IVA = [
  'importes_no_cuadran',
  'tratamiento_incoherente',
  'tipo_cero_sin_tratamiento',
  'sin_nif',
] as const;
export type AvisoLibroIva = (typeof AVISOS_LIBRO_IVA)[number];
/** Avisos que impiden cerrar un modelo. */
export const AVISOS_LIBRO_BLOQUEANTES: readonly AvisoLibroIva[] = [
  'importes_no_cuadran',
  'tratamiento_incoherente',
];

export interface AsientoLibroIva extends Omit<FacturaIva, 'lineas'> {
  tratamiento: TratamientoIva;
  fechaIva: string;
  desglose: DesgloseIva[];
  avisos: AvisoLibroIva[];
}

const bps = (cents: bigint, tipo: bigint) => mulDivRound(cents, tipo, 10_000n);

/**
 * Libro de facturas expedidas o recibidas de un periodo: una anotación por
 * factura con la cuota redondeada por tipo. Una rectificativa es una anotación
 * propia con su signo; nunca corrige la original.
 */
export function libroRegistroIva(
  facturas: readonly FacturaIva[],
  periodo: { desde: string; hasta: string },
): AsientoLibroIva[] {
  return facturas
    .map(({ lineas, ...f }) => {
      const tratamiento = f.tratamiento ?? (f.isp ? 'isp' : 'sujeto');
      const porTipo = new Map<bigint, bigint>();
      for (const l of lineas)
        porTipo.set(l.tipoBps, (porTipo.get(l.tipoBps) ?? 0n) + l.baseCentimos);
      const autoliquida =
        f.clase === 'compra' &&
        (tratamiento === 'isp' || esIntracomunitaria(tratamiento));
      const desglose = [...porTipo]
        .sort(([a], [b]) => (a < b ? -1 : 1))
        .map(([tipoBps, baseCentimos]) => ({
          tipoBps,
          baseCentimos,
          cuotaCentimos:
            tratamiento === 'sujeto' ? bps(baseCentimos, tipoBps) : 0n,
          autoliquidadaCentimos: autoliquida ? bps(baseCentimos, tipoBps) : 0n,
        }));
      const avisos: AvisoLibroIva[] = [];
      if (
        sumCents(desglose.map((d) => d.baseCentimos)) !== f.baseCentimos ||
        sumCents(desglose.map((d) => d.cuotaCentimos)) !== f.cuotaCentimos
      )
        avisos.push('importes_no_cuadran');
      if (incoherenciaTratamiento({ ...f, tratamiento }))
        avisos.push('tratamiento_incoherente');
      if (f.tratamiento === null && !f.isp && porTipo.has(0n))
        avisos.push('tipo_cero_sin_tratamiento');
      if (!f.nif) avisos.push('sin_nif');
      return { ...f, tratamiento, fechaIva: fechaIva(f), desglose, avisos };
    })
    .filter((f) => f.fechaIva >= periodo.desde && f.fechaIva <= periodo.hasta)
    .sort((a, b) =>
      `${a.fechaIva}|${a.numero}|${a.facturaId}` <
      `${b.fechaIva}|${b.numero}|${b.facturaId}`
        ? -1
        : 1,
    );
}

/* ───────────────────────────── modelo 303 ───────────────────────────── */

export interface BaseCuota {
  baseCentimos: bigint;
  cuotaCentimos: bigint;
}
export interface Deduccion extends BaseCuota {
  /** Cuota deducible tras aplicar la prorrata. */
  deducibleCentimos: bigint;
}
const CLAVES_DEDUCCION = [
  'corrientes',
  'inversion',
  'intracomunitariasCorrientes',
  'intracomunitariasInversion',
  'rectificaciones',
] as const;
type ClaveDeduccion = (typeof CLAVES_DEDUCCION)[number];
const CLAVES_INFORMATIVAS = [
  'entregasIntracomunitarias',
  'noSujetas',
  'ispEmitidas',
  'exentas',
] as const;
type ClaveInformativa = (typeof CLAVES_INFORMATIVAS)[number];

export interface OperacionesIva {
  devengado: {
    porTipo: (BaseCuota & { tipoBps: bigint })[];
    intracomunitarias: BaseCuota;
    isp: BaseCuota;
    rectificaciones: BaseCuota;
    totalCentimos: bigint;
  };
  deducible: Record<ClaveDeduccion, Deduccion> & {
    soportadoCentimos: bigint;
    /** Ajuste anual al aplicar la prorrata definitiva. */
    regularizacionProrrataCentimos: bigint;
    totalCentimos: bigint;
  };
  /** Solo bases, sin cuota. */
  informativas: Record<ClaveInformativa, bigint>;
  /** Cuotas que deben estar en el mayor: la autoliquidación no se contabiliza. */
  contable: { cuota477Centimos: bigint; cuota472Centimos: bigint };
  resultadoPrevioCentimos: bigint;
}
export interface Borrador303 extends OperacionesIva {
  compensacion: {
    pendienteCentimos: bigint;
    aplicadaCentimos: bigint;
    siguienteCentimos: bigint;
  };
  resultado: {
    ingresarCentimos: bigint;
    compensarCentimos: bigint;
    devolverCentimos: bigint;
  };
}

const ceroBC = (): BaseCuota => ({ baseCentimos: 0n, cuotaCentimos: 0n });
const sumarBC = (a: BaseCuota, b: BaseCuota) => {
  a.baseCentimos += b.baseCentimos;
  a.cuotaCentimos += b.cuotaCentimos;
};

/**
 * Borrador del 303 desde los dos libros. La autoliquidación (ISP e
 * intracomunitarias) suma a la vez en devengado y en deducible.
 */
export function borrador303(p: {
  libro: readonly AsientoLibroIva[];
  prorrataBps: bigint;
  /** Solo en el último periodo del ejercicio: regulariza los anteriores. */
  prorrataDefinitivaBps?: bigint | null;
  /** Soportado y deducido en los periodos ya cerrados del ejercicio. */
  acumulado?: { soportadoCentimos: bigint; deducidoCentimos: bigint };
  pendienteCentimos: bigint;
  solicitaDevolucion: boolean;
}): Borrador303 {
  const porTipo = new Map<bigint, BaseCuota>();
  const intracomunitarias = ceroBC();
  const isp = ceroBC();
  const rectificaciones = ceroBC();
  const soportado = Object.fromEntries(
    CLAVES_DEDUCCION.map((c) => [c, ceroBC()]),
  ) as Record<ClaveDeduccion, BaseCuota>;
  const informativas = Object.fromEntries(
    CLAVES_INFORMATIVAS.map((c) => [c, 0n]),
  ) as Record<ClaveInformativa, bigint>;
  let cuota477Centimos = 0n;
  let cuota472Centimos = 0n;

  for (const f of p.libro) {
    const t = f.tratamiento;
    for (const d of f.desglose) {
      const bc = {
        baseCentimos: d.baseCentimos,
        cuotaCentimos: d.cuotaCentimos + d.autoliquidadaCentimos,
      };
      if (f.clase === 'venta') {
        cuota477Centimos += d.cuotaCentimos;
        if (t === 'sujeto') {
          if (f.rectificativa) sumarBC(rectificaciones, bc);
          else {
            const g = porTipo.get(d.tipoBps) ?? ceroBC();
            sumarBC(g, bc);
            porTipo.set(d.tipoBps, g);
          }
        } else if (t === 'isp') informativas.ispEmitidas += d.baseCentimos;
        else if (t === 'exento') informativas.exentas += d.baseCentimos;
        else if (esIntracomunitaria(t))
          informativas.entregasIntracomunitarias += d.baseCentimos;
        else informativas.noSujetas += d.baseCentimos;
        continue;
      }
      cuota472Centimos += d.cuotaCentimos;
      if (t === 'exento' || t === 'no_sujeto') continue;
      const intra = esIntracomunitaria(t);
      if (intra) sumarBC(intracomunitarias, bc);
      else if (t === 'isp') sumarBC(isp, bc);
      const clave: ClaveDeduccion = f.rectificativa
        ? 'rectificaciones'
        : intra
          ? f.bienInversion
            ? 'intracomunitariasInversion'
            : 'intracomunitariasCorrientes'
          : f.bienInversion
            ? 'inversion'
            : 'corrientes';
      sumarBC(soportado[clave], bc);
    }
  }

  const grupos = [...porTipo]
    .sort(([a], [b]) => (a < b ? -1 : 1))
    .map(([tipoBps, g]) => ({ tipoBps, ...g }));
  const totalDevengado = sumCents(
    [...grupos, intracomunitarias, isp, rectificaciones].map(
      (g) => g.cuotaCentimos,
    ),
  );
  const deducciones = Object.fromEntries(
    CLAVES_DEDUCCION.map((c) => [
      c,
      {
        ...soportado[c],
        deducibleCentimos: bps(soportado[c].cuotaCentimos, p.prorrataBps),
      },
    ]),
  ) as Record<ClaveDeduccion, Deduccion>;
  const soportadoCentimos = sumCents(
    CLAVES_DEDUCCION.map((c) => deducciones[c].cuotaCentimos),
  );
  const deducido = sumCents(
    CLAVES_DEDUCCION.map((c) => deducciones[c].deducibleCentimos),
  );
  const acumulado = p.acumulado ?? {
    soportadoCentimos: 0n,
    deducidoCentimos: 0n,
  };
  const regularizacionProrrataCentimos =
    p.prorrataDefinitivaBps == null
      ? 0n
      : bps(
          acumulado.soportadoCentimos + soportadoCentimos,
          p.prorrataDefinitivaBps,
        ) -
        acumulado.deducidoCentimos -
        deducido;
  const totalDeducible = deducido + regularizacionProrrataCentimos;

  const previo = totalDevengado - totalDeducible;
  const pendiente = p.pendienteCentimos;
  const positivo = previo > 0n ? previo : 0n;
  // Al pedir la devolución se incorpora todo el saldo pendiente.
  const aplicadaCentimos = p.solicitaDevolucion
    ? pendiente
    : pendiente < positivo
      ? pendiente
      : positivo;
  const neto = previo - aplicadaCentimos;
  const aFavor = neto < 0n ? -neto : 0n;
  const compensarCentimos = p.solicitaDevolucion ? 0n : aFavor;
  return {
    devengado: {
      porTipo: grupos,
      intracomunitarias,
      isp,
      rectificaciones,
      totalCentimos: totalDevengado,
    },
    deducible: {
      ...deducciones,
      soportadoCentimos,
      regularizacionProrrataCentimos,
      totalCentimos: totalDeducible,
    },
    informativas,
    contable: { cuota477Centimos, cuota472Centimos },
    resultadoPrevioCentimos: previo,
    compensacion: {
      pendienteCentimos: pendiente,
      aplicadaCentimos,
      siguienteCentimos: pendiente - aplicadaCentimos + compensarCentimos,
    },
    resultado: {
      ingresarCentimos: neto > 0n ? neto : 0n,
      compensarCentimos,
      devolverCentimos: p.solicitaDevolucion ? aFavor : 0n,
    },
  };
}

/**
 * Casillas del 303 con importe. El tipo 0 % y los tipos transitorios quedan
 * sin casilla (nulo): su numeración cambia por ejercicio y la confirma la
 * asesoría.
 */
export function casillas303(
  b: Borrador303,
): { casilla: string | null; concepto: string; importeCentimos: bigint }[] {
  const { devengado: v, deducible: d, informativas: i } = b;
  const ordinarias: Record<string, [string, string]> = {
    '400': ['01', '03'],
    '1000': ['04', '06'],
    '2100': ['07', '09'],
  };
  const par = (
    base: string | null,
    cuota: string | null,
    concepto: string,
    g: { baseCentimos: bigint },
    importe: bigint,
  ) =>
    [
      [base, `${concepto}: base`, g.baseCentimos],
      [cuota, `${concepto}: cuota`, importe],
    ] as [string | null, string, bigint][];
  const filas: [string | null, string, bigint][] = [
    ...v.porTipo.flatMap((g) => {
      const [x, y] = ordinarias[g.tipoBps.toString()] ?? [null, null];
      return par(
        x,
        y,
        `Régimen general al ${Number(g.tipoBps) / 100} %`,
        g,
        g.cuotaCentimos,
      );
    }),
    ...par(
      '10',
      '11',
      'Adquisiciones intracomunitarias',
      v.intracomunitarias,
      v.intracomunitarias.cuotaCentimos,
    ),
    ...par(
      '12',
      '13',
      'Inversión del sujeto pasivo',
      v.isp,
      v.isp.cuotaCentimos,
    ),
    ...par(
      '14',
      '15',
      'Modificación de bases y cuotas',
      v.rectificaciones,
      v.rectificaciones.cuotaCentimos,
    ),
    ['27', 'Total cuota devengada', v.totalCentimos],
    ...(
      [
        ['28', '29', 'Operaciones interiores corrientes', d.corrientes],
        ['30', '31', 'Bienes de inversión interiores', d.inversion],
        [
          '36',
          '37',
          'Adquisiciones intracomunitarias corrientes',
          d.intracomunitariasCorrientes,
        ],
        [
          '38',
          '39',
          'Bienes de inversión intracomunitarios',
          d.intracomunitariasInversion,
        ],
        ['40', '41', 'Rectificación de deducciones', d.rectificaciones],
      ] as const
    ).flatMap(([x, y, c, g]) => par(x, y, c, g, g.deducibleCentimos)),
    ['44', 'Regularización por prorrata', d.regularizacionProrrataCentimos],
    ['45', 'Total a deducir', d.totalCentimos],
    ['46', 'Resultado régimen general', b.resultadoPrevioCentimos],
    ['59', 'Entregas intracomunitarias', i.entregasIntracomunitarias],
    ['120', 'Operaciones no sujetas', i.noSujetas],
    ['122', 'Operaciones con inversión emitidas', i.ispEmitidas],
    [null, 'Operaciones exentas sin derecho a deducir', i.exentas],
    [
      '110',
      'Cuotas pendientes de periodos anteriores',
      b.compensacion.pendienteCentimos,
    ],
    ['78', 'Cuotas aplicadas en el periodo', b.compensacion.aplicadaCentimos],
    [
      '87',
      'Cuotas anteriores pendientes',
      b.compensacion.pendienteCentimos - b.compensacion.aplicadaCentimos,
    ],
    [
      '71',
      'Resultado de la liquidación',
      b.resultadoPrevioCentimos - b.compensacion.aplicadaCentimos,
    ],
    ['72', 'A compensar', b.resultado.compensarCentimos],
    ['73', 'A devolver', b.resultado.devolverCentimos],
  ];
  return filas
    .filter(([, , importe]) => importe !== 0n)
    .map(([casilla, concepto, importeCentimos]) => ({
      casilla,
      concepto,
      importeCentimos,
    }));
}

type ClasificacionIva = Pick<
  AsientoLibroIva,
  'clase' | 'tratamiento' | 'rectificativa' | 'bienInversion'
>;
/** Qué factura y tipo alimenta cada casilla: mismo reparto que `borrador303`. */
const DETALLE_CASILLA: Record<
  string,
  (f: ClasificacionIva, tipoBps: string) => boolean
> = (() => {
  type Regla = (f: ClasificacionIva, tipoBps: string) => boolean;
  const ventas: Regla = (f) =>
    f.clase === 'venta' && f.tratamiento === 'sujeto';
  const alTipo =
    (tipo: string): Regla =>
    (f, t) =>
      ventas(f, t) && !f.rectificativa && t === tipo;
  const intra: Regla = (f) =>
    f.clase === 'compra' && esIntracomunitaria(f.tratamiento);
  const isp: Regla = (f) => f.clase === 'compra' && f.tratamiento === 'isp';
  const deducible: Regla = (f) =>
    f.clase === 'compra' &&
    f.tratamiento !== 'exento' &&
    f.tratamiento !== 'no_sujeto';
  const compra =
    (inversion: boolean, comunitaria: boolean): Regla =>
    (f, t) =>
      deducible(f, t) &&
      !f.rectificativa &&
      f.bienInversion === inversion &&
      esIntracomunitaria(f.tratamiento) === comunitaria;
  const venta =
    (cumple: (t: TratamientoIva) => boolean): Regla =>
    (f) =>
      f.clase === 'venta' && cumple(f.tratamiento);
  const pares: [string[], Regla][] = [
    [['01', '03'], alTipo('400')],
    [['04', '06'], alTipo('1000')],
    [['07', '09'], alTipo('2100')],
    [['10', '11'], intra],
    [['12', '13'], isp],
    [['14', '15'], (f, t) => ventas(f, t) && f.rectificativa],
    [['27'], (f, t) => ventas(f, t) || intra(f, t) || isp(f, t)],
    [['28', '29'], compra(false, false)],
    [['30', '31'], compra(true, false)],
    [['36', '37'], compra(false, true)],
    [['38', '39'], compra(true, true)],
    [['40', '41'], (f, t) => deducible(f, t) && f.rectificativa],
    [['45'], deducible],
    [['59'], venta(esIntracomunitaria)],
    [['120'], venta((t) => t === 'no_sujeto')],
    [['122'], venta((t) => t === 'isp')],
  ];
  return Object.fromEntries(
    pares.flatMap(([cs, regla]) => cs.map((c) => [c, regla])),
  );
})();
/** Las demás casillas son cálculos o saldos: no salen de facturas. */
export const casillaConDetalle = (casilla: string | null): boolean =>
  casilla !== null && casilla in DETALLE_CASILLA;

/** Anotaciones del libro que componen una casilla del 303. */
export function facturasDeCasilla303<
  T extends ClasificacionIva & {
    desglose: readonly { tipoBps: bigint | string }[];
  },
>(libro: readonly T[], casilla: string): T[] {
  const regla = DETALLE_CASILLA[casilla];
  return regla
    ? libro.filter((f) => f.desglose.some((d) => regla(f, String(d.tipoBps))))
    : [];
}

export interface Resumen390 extends OperacionesIva {
  periodos: string[];
  ingresadoCentimos: bigint;
  devueltoCentimos: bigint;
  pendienteFinalCentimos: bigint;
}

/** Resumen anual: exactamente la suma de los 303 declarados, en orden. */
export function resumen390(
  declaraciones: readonly { periodo: string; borrador: Borrador303 }[],
): Resumen390 {
  const bs = declaraciones.map((d) => d.borrador);
  const suma = (f: (b: Borrador303) => bigint) => sumCents(bs.map(f));
  const bc = (f: (b: Borrador303) => BaseCuota): BaseCuota => ({
    baseCentimos: suma((b) => f(b).baseCentimos),
    cuotaCentimos: suma((b) => f(b).cuotaCentimos),
  });
  const tipos = new Map<bigint, BaseCuota>();
  for (const g of bs.flatMap((b) => b.devengado.porTipo)) {
    const x = tipos.get(g.tipoBps) ?? ceroBC();
    sumarBC(x, g);
    tipos.set(g.tipoBps, x);
  }
  return {
    periodos: declaraciones.map((d) => d.periodo),
    devengado: {
      porTipo: [...tipos]
        .sort(([a], [b]) => (a < b ? -1 : 1))
        .map(([tipoBps, g]) => ({ tipoBps, ...g })),
      intracomunitarias: bc((b) => b.devengado.intracomunitarias),
      isp: bc((b) => b.devengado.isp),
      rectificaciones: bc((b) => b.devengado.rectificaciones),
      totalCentimos: suma((b) => b.devengado.totalCentimos),
    },
    deducible: {
      ...(Object.fromEntries(
        CLAVES_DEDUCCION.map((c) => [
          c,
          {
            ...bc((b) => b.deducible[c]),
            deducibleCentimos: suma((b) => b.deducible[c].deducibleCentimos),
          },
        ]),
      ) as Record<ClaveDeduccion, Deduccion>),
      soportadoCentimos: suma((b) => b.deducible.soportadoCentimos),
      regularizacionProrrataCentimos: suma(
        (b) => b.deducible.regularizacionProrrataCentimos,
      ),
      totalCentimos: suma((b) => b.deducible.totalCentimos),
    },
    informativas: Object.fromEntries(
      CLAVES_INFORMATIVAS.map((c) => [c, suma((b) => b.informativas[c])]),
    ) as Record<ClaveInformativa, bigint>,
    contable: {
      cuota477Centimos: suma((b) => b.contable.cuota477Centimos),
      cuota472Centimos: suma((b) => b.contable.cuota472Centimos),
    },
    resultadoPrevioCentimos: suma((b) => b.resultadoPrevioCentimos),
    ingresadoCentimos: suma((b) => b.resultado.ingresarCentimos),
    devueltoCentimos: suma((b) => b.resultado.devolverCentimos),
    pendienteFinalCentimos: bs.at(-1)?.compensacion.siguienteCentimos ?? 0n,
  };
}

/* ─────────────────────────────── asientos ─────────────────────────────── */

export const CUENTAS_FISCALES = {
  ivaRepercutido: '4770',
  ivaSoportado: '4720',
  ivaDeudor: '4700',
  ivaAcreedor: '4750',
  retenciones: '4751',
  ajusteNegativoIva: '6341',
  ajustePositivoIva: '6391',
} as const;

/** Importe con signo: positivo al debe, negativo al haber. */
export interface ApunteFiscal {
  cuenta: string;
  importeCentimos: bigint;
}

function diferenciaApuntes(
  nuevo: ReadonlyMap<string, bigint>,
  anterior: ReadonlyMap<string, bigint>,
): ApunteFiscal[] {
  return [...new Set([...nuevo.keys(), ...anterior.keys()])]
    .map((cuenta) => ({
      cuenta,
      importeCentimos: (nuevo.get(cuenta) ?? 0n) - (anterior.get(cuenta) ?? 0n),
    }))
    .filter((l) => l.importeCentimos !== 0n);
}

/**
 * Liquidación: 477 contra 472, con el resultado en 4750 o 4700 y el IVA no
 * deducible en 6341. Una rectificativa contabiliza solo su diferencia con la
 * declaración anterior.
 */
export function asientoLiquidacionIva(
  b: Borrador303,
  anterior?: Borrador303,
): ApunteFiscal[] {
  const c = CUENTAS_FISCALES;
  const apuntes = (x: Borrador303 | undefined) => {
    const m = new Map<string, bigint>();
    if (!x) return m;
    const noDeducible =
      x.deducible.soportadoCentimos - x.deducible.totalCentimos;
    m.set(c.ivaRepercutido, x.contable.cuota477Centimos);
    m.set(c.ivaSoportado, -x.contable.cuota472Centimos);
    m.set(
      noDeducible >= 0n ? c.ajusteNegativoIva : c.ajustePositivoIva,
      noDeducible,
    );
    m.set(
      c.ivaDeudor,
      x.resultado.ingresarCentimos - x.resultadoPrevioCentimos,
    );
    m.set(c.ivaAcreedor, -x.resultado.ingresarCentimos);
    return m;
  };
  return diferenciaApuntes(apuntes(b), apuntes(anterior));
}

/** Ingreso en Hacienda o cobro de la devolución contra la cuenta de banco. */
export function asientoPagoIva(
  b: Borrador303,
  cuentaBanco: string,
  anterior?: Borrador303,
): ApunteFiscal[] {
  const apuntes = (x: Borrador303 | undefined) => {
    const ingresar = x?.resultado.ingresarCentimos ?? 0n;
    const devolver = x?.resultado.devolverCentimos ?? 0n;
    return new Map([
      [CUENTAS_FISCALES.ivaAcreedor as string, ingresar],
      [CUENTAS_FISCALES.ivaDeudor as string, -devolver],
      [cuentaBanco, devolver - ingresar],
    ]);
  };
  return diferenciaApuntes(apuntes(b), apuntes(anterior));
}

/* ───────────────────────────── retenciones ───────────────────────────── */

export const CLAVES_RETENCION = {
  '111': ['trabajo', 'profesional', 'premio'],
  '115': ['alquiler'],
  '123': ['capital'],
} as const satisfies Record<ModeloRetencion, readonly string[]>;
export type ClaveRetencion =
  (typeof CLAVES_RETENCION)[keyof typeof CLAVES_RETENCION][number];

export interface RetencionIrpf {
  clave: ClaveRetencion;
  /** Nulo en un resumen de nómina sin desglose por perceptor. */
  terceroId: string | null;
  nif: string | null;
  nombre: string | null;
  perceptores: number;
  baseCentimos: bigint;
  retencionCentimos: bigint;
}
export interface GrupoRetencion {
  clave: ClaveRetencion;
  perceptores: number;
  baseCentimos: bigint;
  retencionCentimos: bigint;
}
export interface BorradorRetenciones {
  grupos: GrupoRetencion[];
  baseCentimos: bigint;
  ingresarCentimos: bigint;
}

/** Modelos 111, 115 y 123: percepciones y retenciones por clave. */
export function borradorRetenciones(
  filas: readonly RetencionIrpf[],
): BorradorRetenciones {
  const grupos = new Map<
    ClaveRetencion,
    GrupoRetencion & { terceros: Set<string> }
  >();
  for (const f of filas) {
    const g = grupos.get(f.clave) ?? {
      clave: f.clave,
      perceptores: 0,
      baseCentimos: 0n,
      retencionCentimos: 0n,
      terceros: new Set<string>(),
    };
    g.baseCentimos += f.baseCentimos;
    g.retencionCentimos += f.retencionCentimos;
    // Un tercero con varias facturas es un solo perceptor.
    if (f.terceroId === null) g.perceptores += f.perceptores;
    else if (!g.terceros.has(f.terceroId)) {
      g.terceros.add(f.terceroId);
      g.perceptores += 1;
    }
    grupos.set(f.clave, g);
  }
  const lista = [...grupos.values()]
    .map(({ terceros: _t, ...g }) => g)
    .sort((a, b) => (a.clave < b.clave ? -1 : 1));
  return {
    grupos: lista,
    baseCentimos: sumCents(lista.map((g) => g.baseCentimos)),
    ingresarCentimos: sumCents(lista.map((g) => g.retencionCentimos)),
  };
}

export interface ResumenRetenciones {
  perceptores: Omit<RetencionIrpf, 'perceptores'>[];
  /** Resúmenes de nómina sin perceptor: impiden el detalle del anual. */
  sinPerceptor: GrupoRetencion[];
  baseCentimos: bigint;
  retencionCentimos: bigint;
}

/** Resúmenes anuales 190, 180 y 193: un registro por perceptor y clave. */
export function resumenAnualRetenciones(
  filas: readonly RetencionIrpf[],
): ResumenRetenciones {
  const m = new Map<string, Omit<RetencionIrpf, 'perceptores'>>();
  for (const { perceptores: _p, ...f } of filas) {
    if (f.terceroId === null) continue;
    const k = `${f.clave}|${f.terceroId}`;
    const g = m.get(k);
    if (g) {
      g.baseCentimos += f.baseCentimos;
      g.retencionCentimos += f.retencionCentimos;
    } else m.set(k, { ...f });
  }
  const total = borradorRetenciones(filas);
  return {
    perceptores: [...m.entries()]
      .sort(([a], [b]) => (a < b ? -1 : 1))
      .map(([, g]) => g),
    sinPerceptor: borradorRetenciones(filas.filter((f) => f.terceroId === null))
      .grupos,
    baseCentimos: total.baseCentimos,
    retencionCentimos: total.ingresarCentimos,
  };
}

export function asientoPagoRetenciones(
  b: BorradorRetenciones,
  cuentaBanco: string,
  anterior?: BorradorRetenciones,
): ApunteFiscal[] {
  const total = b.ingresarCentimos - (anterior?.ingresarCentimos ?? 0n);
  return total === 0n
    ? []
    : [
        { cuenta: CUENTAS_FISCALES.retenciones, importeCentimos: total },
        { cuenta: cuentaBanco, importeCentimos: -total },
      ];
}

/* ─────────────────────────── modelos 347 y 349 ─────────────────────────── */

export interface Operacion347 {
  /** A: compras; B: ventas. */
  clave: 'A' | 'B';
  terceroId: string;
  nif: string | null;
  nombre: string;
  trimestresCentimos: [bigint, bigint, bigint, bigint];
  totalCentimos: bigint;
}

/**
 * Terceros cuyo total anual con IVA supera el umbral, por trimestres. Quedan
 * fuera las operaciones ya informadas en el 349 y las sujetas a retención.
 */
export function operaciones347(
  libro: readonly AsientoLibroIva[],
  umbral: bigint,
): Operacion347[] {
  const m = new Map<string, Operacion347>();
  for (const f of libro) {
    if (esIntracomunitaria(f.tratamiento) || f.irpfCentimos !== 0n) continue;
    const clave = f.clase === 'compra' ? 'A' : 'B';
    const k = `${clave}|${f.terceroId}`;
    const o = m.get(k) ?? {
      clave,
      terceroId: f.terceroId,
      nif: f.nif,
      nombre: f.nombre,
      trimestresCentimos: [0n, 0n, 0n, 0n],
      totalCentimos: 0n,
    };
    const importe = f.baseCentimos + f.cuotaCentimos;
    o.trimestresCentimos[
      Math.floor((Number(f.fechaIva.slice(5, 7)) - 1) / 3)
    ] += importe;
    o.totalCentimos += importe;
    m.set(k, o);
  }
  return [...m.entries()]
    .filter(([, o]) => o.totalCentimos > umbral || -o.totalCentimos > umbral)
    .sort(([a], [b]) => (a < b ? -1 : 1))
    .map(([, o]) => o);
}

export interface Operacion349 {
  /** E entrega, A adquisición, S servicio prestado, I servicio recibido. */
  clave: 'E' | 'A' | 'S' | 'I';
  terceroId: string;
  nif: string | null;
  nombre: string;
  baseCentimos: bigint;
}

export function operaciones349(
  libro: readonly AsientoLibroIva[],
): Operacion349[] {
  const m = new Map<string, Operacion349>();
  for (const f of libro) {
    if (!esIntracomunitaria(f.tratamiento)) continue;
    const bienes = f.tratamiento === 'intracomunitaria_bienes';
    const clave =
      f.clase === 'venta' ? (bienes ? 'E' : 'S') : bienes ? 'A' : 'I';
    const k = `${clave}|${f.terceroId}`;
    const o = m.get(k) ?? {
      clave,
      terceroId: f.terceroId,
      nif: f.nif,
      nombre: f.nombre,
      baseCentimos: 0n,
    };
    o.baseCentimos += f.baseCentimos;
    m.set(k, o);
  }
  return [...m.entries()]
    .sort(([a], [b]) => (a < b ? -1 : 1))
    .map(([, o]) => o);
}

/* ───────────────────────── SII y conciliación ───────────────────────── */

/**
 * Fecha límite de remisión al SII: N días hábiles desde la expedición (o el
 * registro de la recibida) y, como tope, un día fijo del mes siguiente al de
 * la liquidación. No cuentan sábados, domingos ni los festivos indicados.
 */
export function plazoSii(p: {
  fecha: string;
  fechaIva: string;
  diasHabiles: number;
  diaTope: number;
  festivos: readonly string[];
}): string {
  let limite = p.fecha;
  for (let quedan = p.diasHabiles; quedan > 0;) {
    limite = addDays(limite, 1);
    const dia = new Date(`${limite}T00:00:00Z`).getUTCDay();
    if (dia !== 0 && dia !== 6 && !p.festivos.includes(limite)) quedan -= 1;
  }
  const mes = addMonths(`${p.fechaIva.slice(0, 7)}-01`, 1);
  const tope = `${mes.slice(0, 8)}${String(p.diaTope).padStart(2, '0')}`;
  return limite < tope ? limite : tope;
}

export interface FilaConciliacionFiscal {
  cuenta: string;
  /** Según libros y declaraciones, con signo deudor positivo. */
  fiscalCentimos: bigint;
  contableCentimos: bigint;
  diferenciaCentimos: bigint;
}

/** Libros y declaraciones frente al mayor, cuenta a cuenta. */
export function conciliarIvaContable(
  fiscal: Readonly<Record<string, bigint>>,
  contable: Readonly<Record<string, bigint>>,
): { filas: FilaConciliacionFiscal[]; cuadra: boolean } {
  const filas = Object.keys(fiscal)
    .sort()
    .map((cuenta) => {
      const c = contable[cuenta] ?? 0n;
      return {
        cuenta,
        fiscalCentimos: fiscal[cuenta],
        contableCentimos: c,
        diferenciaCentimos: c - fiscal[cuenta],
      };
    });
  return { filas, cuadra: filas.every((f) => f.diferenciaCentimos === 0n) };
}

/* ─────────────────────────── alertas fiscales ─────────────────────────── */

export const CODIGOS_ALERTA_FISCAL = [
  'sin_regimen',
  'plazo_vencido',
  'vencimiento_proximo',
  'sin_fecha_limite',
  'pendiente_presentar',
  'rectificativa_abierta',
  'iva_no_cuadra',
  'sii_fuera_de_plazo',
  'sii_rechazada',
] as const;
export interface AlertaFiscal {
  codigo: (typeof CODIGOS_ALERTA_FISCAL)[number];
  severidad: (typeof SEVERIDADES_ALERTA_CIERRE)[number];
  detalle: string;
  /** Modelo y periodo, o número de factura, a los que se refiere. */
  referencias: string[];
}

/** Alertas de un ejercicio. No guarda estado: se calculan al consultar. */
export function alertasFiscales(p: {
  conRegimen: boolean;
  diasAviso: number;
  vencimientos: readonly {
    modelo: string;
    periodo: string;
    limite: string | null;
    estado: string;
    rectificativa: boolean;
    diasRestantes: number | null;
    vencido: boolean;
  }[];
  /** Periodos terminados con 472 o 477 sin cuadrar ni explicar. */
  descuadres: readonly string[];
  /** Facturas sin remitir con el plazo del SII vencido. */
  siiFueraDePlazo: readonly string[];
  siiRechazadas: readonly string[];
}): AlertaFiscal[] {
  if (!p.conRegimen)
    return [
      {
        codigo: 'sin_regimen',
        severidad: 'aviso',
        detalle: 'Falta confirmar el régimen fiscal del ejercicio',
        referencias: [],
      },
    ];
  const salida: AlertaFiscal[] = [];
  const anotar = (
    codigo: AlertaFiscal['codigo'],
    severidad: AlertaFiscal['severidad'],
    detalle: string,
    referencias: readonly string[],
  ) => {
    if (referencias.length)
      salida.push({
        codigo,
        severidad,
        detalle,
        referencias: [...referencias],
      });
  };
  type Vencimiento = (typeof p.vencimientos)[number];
  const cuales = (cumple: (v: Vencimiento) => boolean) =>
    p.vencimientos.filter(cumple).map((v) => `${v.modelo} · ${v.periodo}`);
  const pendiente = (v: Vencimiento) =>
    v.estado !== 'presentado' && !v.rectificativa;
  anotar(
    'plazo_vencido',
    'critica',
    'Modelos sin presentar con el plazo vencido',
    cuales((v) => v.vencido),
  );
  anotar(
    'vencimiento_proximo',
    'aviso',
    `Modelos sin presentar que vencen en ${p.diasAviso} días o menos`,
    cuales(
      (v) =>
        pendiente(v) &&
        v.diasRestantes !== null &&
        v.diasRestantes >= 0 &&
        v.diasRestantes <= p.diasAviso,
    ),
  );
  anotar(
    'sii_fuera_de_plazo',
    'critica',
    'Facturas sin remitir al SII con el plazo vencido',
    p.siiFueraDePlazo,
  );
  anotar(
    'sii_rechazada',
    'critica',
    'Facturas rechazadas por el SII o con error de envío',
    p.siiRechazadas,
  );
  anotar(
    'iva_no_cuadra',
    'aviso',
    'Los libros de IVA no cuadran con las cuentas 472 y 477',
    p.descuadres,
  );
  anotar(
    'pendiente_presentar',
    'info',
    'Modelos cerrados: debe presentarlos otra persona',
    cuales((v) => v.estado === 'revisado'),
  );
  anotar(
    'rectificativa_abierta',
    'aviso',
    'Rectificativas abiertas sin presentar',
    cuales((v) => v.rectificativa && v.estado !== 'presentado'),
  );
  anotar(
    'sin_fecha_limite',
    'info',
    'Modelos sin fecha límite en el calendario del ejercicio',
    cuales((v) => pendiente(v) && v.limite === null),
  );
  return salida;
}

/* ───────────────────────────── entradas Zod ───────────────────────────── */

export const ESTADOS_DECLARACION = [
  'borrador',
  'revisado',
  'presentado',
] as const;
export type EstadoDeclaracion = (typeof ESTADOS_DECLARACION)[number];
/** Lo presentado se corrige con una rectificativa, no se reabre. */
export const DECLARACION_TRANSITIONS: Transiciones<EstadoDeclaracion> = {
  borrador: ['revisado'],
  revisado: ['presentado', 'borrador'],
  presentado: [],
};

const MAX = 99_999_999_999_999n;
const centimos = z
  .string()
  .regex(/^-?(0|[1-9]\d{0,14})$/, 'Céntimos: entero en texto')
  .refine((v) => BigInt(v) <= MAX && BigInt(v) >= -MAX, 'Importe excesivo');
const noNegativo = centimos.refine(
  (v) => BigInt(v) >= 0n,
  'El importe no puede ser negativo',
);
const fecha = z.string().date();
const texto = (max: number) => z.string().trim().min(3).max(max);
const puntos = z.number().int().min(0).max(10_000);
const esPeriodo = (v: string) => {
  try {
    periodoFiscal(v);
    return true;
  } catch {
    return false;
  }
};
export const periodoFiscalSchema = z
  .string()
  .refine(esPeriodo, 'Periodo no válido: AAAA-T1, AAAA-M01 o AAAA');
export const modeloFiscalSchema = z.enum(MODELOS_FISCALES);
export const ejercicio62Schema = z.coerce.number().int().min(2000).max(2099);

export const regimenFiscalSchema = z
  .object({
    regimen: z.enum(REGIMENES_IVA),
    sii: z.boolean(),
    devolucionMensual: z.boolean().default(false),
    prorrataBps: puntos,
    prorrataDefinitivaBps: puntos.nullable().default(null),
    /** Saldo a compensar anterior al primer 303 del ERP. */
    compensacionInicialCentimos: noNegativo.default('0'),
    umbralGranEmpresaCentimos: noNegativo,
    volumenAnteriorCentimos: noNegativo.nullable().default(null),
    umbral347Centimos: noNegativo,
    siiDiasHabiles: z.number().int().min(1).max(60),
    siiDiaTope: z.number().int().min(1).max(28),
    festivos: z
      .array(fecha)
      .max(60)
      .default([])
      .refine((f) => new Set(f).size === f.length, 'Festivos repetidos'),
    /** Fecha límite de cada declaración, según el calendario del ejercicio. */
    calendario: z
      .array(
        z
          .object({
            modelo: modeloFiscalSchema,
            periodo: periodoFiscalSchema,
            limite: fecha,
          })
          .strict()
          .refine(
            (c) =>
              !esPeriodo(c.periodo) ||
              c.limite > periodoFiscal(c.periodo).hasta,
            'El límite debe ser posterior al fin del periodo',
          ),
      )
      .max(80)
      .default([])
      .refine(
        (c) =>
          new Set(c.map((x) => `${x.modelo}|${x.periodo}`)).size === c.length,
        'Plazos repetidos',
      ),
    norma: texto(240),
  })
  .strict()
  .refine(
    (r) => !r.devolucionMensual || r.sii,
    'La devolución mensual exige estar en el SII',
  );
export type RegimenFiscalInput = z.infer<typeof regimenFiscalSchema>;

export const datosFiscalesFacturaSchema = z
  .object({
    tratamiento: z.enum(TRATAMIENTOS_IVA),
    fechaOperacion: fecha.nullable().default(null),
    fechaRegistro: fecha.nullable().default(null),
    bienInversion: z.boolean().default(false),
  })
  .strict();
export type DatosFiscalesFacturaInput = z.infer<
  typeof datosFiscalesFacturaSchema
>;

export const retencionIrpfSchema = z
  .object({
    modelo: z.enum(MODELOS_RETENCION),
    clave: z.string(),
    fecha,
    facturaId: z.string().uuid().nullable().default(null),
    terceroId: z.string().uuid().nullable().default(null),
    perceptores: z.number().int().min(1).max(100_000).default(1),
    baseCentimos: centimos,
    retencionCentimos: centimos,
    referencia: texto(240),
  })
  .strict()
  .refine(
    (r) => (CLAVES_RETENCION[r.modelo] as readonly string[]).includes(r.clave),
    { message: 'La clave no corresponde al modelo', path: ['clave'] },
  )
  .refine((r) => r.facturaId === null || r.terceroId !== null, {
    message: 'Una retención de factura necesita su tercero',
    path: ['terceroId'],
  })
  .refine((r) => r.terceroId === null || r.perceptores === 1, {
    message: 'Con tercero hay un solo perceptor',
    path: ['perceptores'],
  })
  .refine((r) => r.terceroId !== null || r.clave === 'trabajo', {
    message: 'Solo el resumen de nómina puede ir sin tercero',
    path: ['terceroId'],
  })
  .refine(
    (r) => {
      const b = BigInt(r.baseCentimos);
      const x = BigInt(r.retencionCentimos);
      // Mismo signo que la base y nunca mayor que ella.
      return b > 0n ? x >= 0n && x <= b : b < 0n && x <= 0n && x >= b;
    },
    {
      message: 'La retención no es coherente con su base',
      path: ['retencionCentimos'],
    },
  );
export type RetencionIrpfInput = z.infer<typeof retencionIrpfSchema>;

export const motivo62Schema = z.object({ motivo: texto(500) }).strict();
export type Motivo62Input = z.infer<typeof motivo62Schema>;

export const consultaModeloSchema = z
  .object({
    devolucion: z
      .enum(['true', 'false'])
      .default('false')
      .transform((v) => v === 'true'),
  })
  .strict();
export type ConsultaModelo = z.infer<typeof consultaModeloSchema>;

export const cerrarModeloSchema = z
  .object({
    /** Huella del borrador revisado: si cambió algo, el cierre se rechaza. */
    huella: z.string().regex(/^[0-9a-f]{64}$/),
    devolucion: z.boolean().default(false),
    /** Por defecto, el último día del periodo. */
    fechaAsiento: fecha.optional(),
    motivoDescuadre: texto(500).optional(),
  })
  .strict();
export type CerrarModeloInput = z.infer<typeof cerrarModeloSchema>;

export const presentarModeloSchema = z
  .object({ justificante: texto(60), fecha })
  .strict();
export type PresentarModeloInput = z.infer<typeof presentarModeloSchema>;

export const pagoModeloSchema = z
  .object({
    fecha,
    cuenta: z.string().regex(/^57\d{2,10}$/, 'Cuenta de tesorería (57…)'),
  })
  .strict();
export type PagoModeloInput = z.infer<typeof pagoModeloSchema>;

export const periodo62QuerySchema = z
  .object({ periodo: periodoFiscalSchema })
  .strict();
export type Periodo62Query = z.infer<typeof periodo62QuerySchema>;
export const alertasFiscalesQuerySchema = z
  .object({
    ejercicio: ejercicio62Schema,
    /** Antelación con la que avisa un vencimiento. */
    diasAviso: z.coerce.number().int().min(0).max(60).default(5),
  })
  .strict();
export type AlertasFiscalesQuery = z.infer<typeof alertasFiscalesQuerySchema>;
export const libroIvaQuerySchema = z
  .object({
    periodo: periodoFiscalSchema,
    libro: z.enum(['expedidas', 'recibidas', 'bienes_inversion']).optional(),
  })
  .strict();
export type LibroIvaQuery = z.infer<typeof libroIvaQuerySchema>;
export const retencionesQuerySchema = z
  .object({ ejercicio: ejercicio62Schema })
  .strict();
export type RetencionesQuery = z.infer<typeof retencionesQuerySchema>;

/** Retención soportada o practicada: solo se anula. */
export const ESTADOS_RETENCION_FISCAL = ['activa', 'anulada'] as const;
export type EstadoRetencionFiscal = (typeof ESTADOS_RETENCION_FISCAL)[number];
export const RETENCION_FISCAL_TRANSITIONS: Transiciones<EstadoRetencionFiscal> =
  {
    activa: ['anulada'],
    anulada: [],
  };
