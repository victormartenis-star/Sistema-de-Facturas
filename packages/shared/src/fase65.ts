/**
 * Fase 65. Rentabilidad integral por obra y comité mensual. Reglas puras:
 * importes en céntimos `BigInt`, porcentajes en puntos básicos enteros y
 * fechas o meses como parámetro. Las magnitudes salen del cuadro de márgenes,
 * de la obra en curso y del EVM: aquí solo se combinan.
 */
import { z } from 'zod';
import { addMonths } from './calculo';
import { mulDivRound, repartirCents } from './dinero';
import type { Transiciones } from './maquina-estados';
import type { ProjectStatus } from './projects';

export const TIPOLOGIAS_OBRA = [
  'residencial',
  'rehabilitacion',
  'mantenimiento',
  'obra_civil',
  'industrial',
  'otra',
] as const;
export type TipologiaObra = (typeof TIPOLOGIAS_OBRA)[number];
export const NOMBRE_TIPOLOGIA_OBRA: Record<TipologiaObra, string> = {
  residencial: 'Residencial',
  rehabilitacion: 'Rehabilitación',
  mantenimiento: 'Mantenimiento',
  obra_civil: 'Obra civil',
  industrial: 'Industrial',
  otra: 'Otra',
};

export const ESCALONES_CASCADA = [
  'estudio',
  'contratado',
  'objetivo',
  'real',
  'fin_obra',
] as const;
export type EscalonCascada = (typeof ESCALONES_CASCADA)[number];

export const TIPOS_RIESGO_OBRA = [
  'perdida_prevista',
  'margen_bajo_objetivo',
  'desviacion_coste',
  'cpi_bajo',
  'spi_bajo',
  'produccion_sin_certificar',
  'cobro_atascado',
  'retenciones_atascadas',
  'modificados_pendientes',
] as const;
export type TipoRiesgoObra = (typeof TIPOS_RIESGO_OBRA)[number];
export type SeveridadRiesgoObra = 'alta' | 'media';
export const ESTADOS_RIESGO_OBRA = [
  'abierta',
  'reconocida',
  'resuelta',
] as const;
export type EstadoRiesgoObra = (typeof ESTADOS_RIESGO_OBRA)[number];
/** Un aviso reconocido sigue vivo hasta que deja de cumplirse. */
export const RIESGO_OBRA_TRANSITIONS: Transiciones<EstadoRiesgoObra> = {
  abierta: ['reconocida', 'resuelta'],
  reconocida: ['resuelta'],
  resuelta: [],
};

export const ESTADOS_CIERRE_OBRA = ['borrador', 'aprobada'] as const;
export type EstadoCierreObra = (typeof ESTADOS_CIERRE_OBRA)[number];
export const CIERRE_OBRA_TRANSITIONS: Transiciones<EstadoCierreObra> = {
  borrador: ['aprobada'],
  aprobada: [],
};

/**
 * Ciclo de vida de la obra. Hoy solo lo aplica la aprobación de la ficha de
 * cierre (finalizada → garantía); la edición de la obra aún no lo usa.
 */
export const OBRA_TRANSITIONS: Transiciones<ProjectStatus> = {
  oferta: ['adjudicada', 'cerrada'],
  adjudicada: ['en_curso', 'cerrada'],
  en_curso: ['pausada', 'finalizada'],
  pausada: ['en_curso', 'finalizada'],
  finalizada: ['garantia', 'cerrada'],
  garantia: ['cerrada'],
  cerrada: [],
};

/** Umbrales del Anexo B. Índices EVM en escala ×10 000. */
export const UMBRALES_RIESGO_OBRA = {
  indiceEvmMinimo: 9_500n,
  diasSinCertificar: 60,
  diasCobroVencido: 90,
} as const;

export const CODIGOS_ERROR_FASE65 = {
  PERIODO_FUTURO: 'ECONOMY_PERIOD_IN_FUTURE',
  COMITE_CONGELADO: 'COMMITTEE_ALREADY_FROZEN',
  CIERRE_APROBADO: 'CLOSEOUT_ALREADY_APPROVED',
  OBRA_NO_TERMINADA: 'PROJECT_NOT_FINISHED',
  RIESGO_NO_ABIERTO: 'RISK_FLAG_NOT_OPEN',
} as const;

const DIEZ_MIL = 10_000n;
const max0 = (v: bigint) => (v > 0n ? v : 0n);

/** Margen sobre la venta en puntos básicos; null sin venta positiva. */
export function margenPb(margen: bigint, venta: bigint | null): number | null {
  if (venta === null || venta <= 0n) return null;
  return Number(mulDivRound(margen, DIEZ_MIL, venta));
}

/* ───────────────────────── cascada de margen ───────────────────────── */

export interface EntradaCascada {
  ventaOferta: bigint | null;
  costeEstudio: bigint | null;
  contrato: bigint | null;
  /** Presupuesto de coste con las modificaciones aprobadas; 0 si no hay. */
  presupuestoCoste: bigint;
  ejecutada: bigint;
  costeReal: bigint;
  costeEac: bigint;
}

export interface EscalonMargen {
  escalon: EscalonCascada;
  venta: bigint | null;
  coste: bigint | null;
  margen: bigint | null;
  margenPb: number | null;
  /** Diferencia de margen en pb con el escalón anterior que lo tenga. */
  saltoPb: number | null;
}

/**
 * Estudio (oferta) → contratado → objetivo (presupuesto de coste, el «margen
 * previsto» del cuadro de márgenes) → real a origen → fin de obra (coste
 * estimado al cierre, el «margen proyectado»). El real va sobre la producción
 * ejecutada; los demás, sobre la venta de su escalón.
 */
export function cascadaMargenObra(e: EntradaCascada): EscalonMargen[] {
  const pares: [EscalonCascada, bigint | null, bigint | null][] = [
    ['estudio', e.ventaOferta, e.costeEstudio],
    ['contratado', e.contrato, e.costeEstudio],
    [
      'objetivo',
      e.contrato,
      e.presupuestoCoste > 0n ? e.presupuestoCoste : null,
    ],
    ['real', e.ejecutada, e.costeReal],
    ['fin_obra', e.contrato, e.costeEac],
  ];
  let anterior: number | null = null;
  return pares.map(([escalon, venta, coste]) => {
    const margen = venta === null || coste === null ? null : venta - coste;
    const pb = margen === null ? null : margenPb(margen, venta);
    const salto = pb === null || anterior === null ? null : pb - anterior;
    if (pb !== null) anterior = pb;
    return { escalon, venta, coste, margen, margenPb: pb, saltoPb: salto };
  });
}

/* ───────────────────────────── curvas ───────────────────────────── */

export interface PuntoCurva {
  periodo: string;
  ejecutada: bigint;
  certificada: bigint;
  facturada: bigint;
  cobrada: bigint;
}

export interface PuntoCurvaObra extends PuntoCurva {
  /** Ejecutado y aún no facturado (4309). */
  obraEnCurso: bigint;
  /** Facturado por delante de lo ejecutado (4389). */
  anticipo: bigint;
  /** Producción del mes: lo ejecutado a origen menos el mes anterior. */
  ejecutadaMes: bigint;
}

/** Las cuatro curvas a origen por mes, ordenadas, con sus diferencias. */
/** `inicial`: ejecutada a origen antes del primer mes, para que ese mes no la sume. */
export function curvasObra(
  puntos: readonly PuntoCurva[],
  inicial = 0n,
): PuntoCurvaObra[] {
  const orden = [...puntos].sort((a, b) => a.periodo.localeCompare(b.periodo));
  return orden.map((p, i) => ({
    ...p,
    obraEnCurso: max0(p.ejecutada - p.facturada),
    anticipo: max0(p.facturada - p.ejecutada),
    ejecutadaMes: p.ejecutada - (i === 0 ? inicial : orden[i - 1]!.ejecutada),
  }));
}

/* ───────────────────────────── cartera ───────────────────────────── */

export interface CarteraObra {
  /** Null sin contrato: no se sabe qué falta por ejecutar. */
  pendiente: bigint | null;
  /** Parte del margen a fin de obra que corresponde a lo pendiente. */
  margenPendiente: bigint | null;
  calendario: { periodo: string; importe: bigint }[];
}

/**
 * Pendiente de ejecutar y su reparto lineal desde el mes siguiente al corte
 * hasta el fin previsto. Sin fin previsto, o si ya pasó, todo va al mes
 * siguiente. Una obra terminada ya no tiene cartera. El margen pendiente sale
 * de importes exactos (pendiente × margen / contrato) y el reparto no pierde
 * céntimos.
 */
export function carteraObra(p: {
  contrato: bigint | null;
  ejecutada: bigint;
  costeEac: bigint;
  terminada: boolean;
  periodoCorte: string;
  finPrevisto: string | null;
}): CarteraObra {
  if (p.contrato === null) {
    return { pendiente: null, margenPendiente: null, calendario: [] };
  }
  const pendiente = p.terminada ? 0n : max0(p.contrato - p.ejecutada);
  const margenPendiente =
    p.contrato > 0n
      ? mulDivRound(pendiente, p.contrato - p.costeEac, p.contrato)
      : 0n;
  if (pendiente === 0n) return { pendiente, margenPendiente, calendario: [] };
  const primero = mesSiguiente(p.periodoCorte);
  const ultimo =
    p.finPrevisto && p.finPrevisto.slice(0, 7) > primero
      ? p.finPrevisto.slice(0, 7)
      : primero;
  const meses: string[] = [];
  for (let m = primero; m <= ultimo; m = mesSiguiente(m)) meses.push(m);
  const partes = repartirCents(
    pendiente,
    meses.map(() => 1n),
  );
  return {
    pendiente,
    margenPendiente,
    calendario: meses.map((periodo, i) => ({ periodo, importe: partes[i]! })),
  };
}

export function mesSiguiente(periodo: string): string {
  return addMonths(`${periodo}-01`, 1).slice(0, 7);
}

/**
 * Meses de cartera: cartera pendiente entre la producción media mensual de
 * los doce meses anteriores, en centésimas (250 = 2,50 meses). Null sin
 * producción.
 */
export function mesesCartera(
  cartera: bigint,
  produccionDoceMeses: bigint,
): number | null {
  if (produccionDoceMeses <= 0n) return null;
  return Number(mulDivRound(cartera, 1_200n, produccionDoceMeses));
}

/* ───────────────────────────── riesgos ───────────────────────────── */

export interface EntradaRiesgoObra {
  contrato: bigint | null;
  presupuestoCoste: bigint;
  costeEac: bigint;
  /** Objetivo de margen de la obra o, sin él, el margen del presupuesto. */
  objetivoPb: number | null;
  cpi: bigint | null;
  spi: bigint | null;
  /** Fecha de la certificación sin facturar más antigua. */
  certificacionPendienteDesde: string | null;
  cobroVencido: { importe: bigint; desde: string | null };
  retencionesVencidas: bigint;
  modificadosPendientes: { numero: number; importe: bigint };
  /** Provisión necesaria según `calcularProvisionPerdidas`. */
  provisionNecesaria: bigint;
  hoy: string;
}

export interface RiesgoObra {
  tipo: TipoRiesgoObra;
  severidad: SeveridadRiesgoObra;
  valor: string;
  umbral: string;
  detalle: Record<string, string | number | null>;
}

const dias = (desde: string, hasta: string) =>
  Math.round(
    (Date.parse(`${hasta}T00:00:00Z`) - Date.parse(`${desde}T00:00:00Z`)) /
      86_400_000,
  );

/** Avisos de obra en riesgo del Anexo B, con valor y umbral exactos. */
export function indicadorRiesgoObra(e: EntradaRiesgoObra): RiesgoObra[] {
  const r: RiesgoObra[] = [];
  const margen = e.contrato === null ? null : e.contrato - e.costeEac;
  const pb = margen === null ? null : margenPb(margen, e.contrato);
  if (margen !== null && margen < 0n) {
    r.push({
      tipo: 'perdida_prevista',
      severidad: 'alta',
      valor: margen.toString(),
      umbral: '0',
      detalle: {
        perdidaCentimos: (-margen).toString(),
        provisionNecesariaCentimos: e.provisionNecesaria.toString(),
      },
    });
  } else if (pb !== null && e.objetivoPb !== null && pb < e.objetivoPb) {
    r.push({
      tipo: 'margen_bajo_objetivo',
      severidad: 'alta',
      valor: String(pb),
      umbral: String(e.objetivoPb),
      detalle: { margenPrevistoCentimos: margen!.toString() },
    });
  }
  if (e.presupuestoCoste > 0n && e.costeEac > e.presupuestoCoste) {
    r.push({
      tipo: 'desviacion_coste',
      severidad: 'media',
      valor: (e.costeEac - e.presupuestoCoste).toString(),
      umbral: '0',
      detalle: {
        presupuestoCentimos: e.presupuestoCoste.toString(),
        costeEacCentimos: e.costeEac.toString(),
      },
    });
  }
  for (const [tipo, indice] of [
    ['cpi_bajo', e.cpi],
    ['spi_bajo', e.spi],
  ] as const) {
    if (indice !== null && indice < UMBRALES_RIESGO_OBRA.indiceEvmMinimo) {
      r.push({
        tipo,
        severidad: 'media',
        valor: indice.toString(),
        umbral: UMBRALES_RIESGO_OBRA.indiceEvmMinimo.toString(),
        detalle: { escala: 10_000 },
      });
    }
  }
  if (e.certificacionPendienteDesde) {
    const d = dias(e.certificacionPendienteDesde, e.hoy);
    if (d > UMBRALES_RIESGO_OBRA.diasSinCertificar) {
      r.push({
        tipo: 'produccion_sin_certificar',
        severidad: 'media',
        valor: String(d),
        umbral: String(UMBRALES_RIESGO_OBRA.diasSinCertificar),
        detalle: { desde: e.certificacionPendienteDesde },
      });
    }
  }
  if (e.cobroVencido.importe > 0n && e.cobroVencido.desde) {
    r.push({
      tipo: 'cobro_atascado',
      severidad: 'media',
      valor: e.cobroVencido.importe.toString(),
      umbral: String(UMBRALES_RIESGO_OBRA.diasCobroVencido),
      detalle: { vencidoDesde: e.cobroVencido.desde },
    });
  }
  if (e.retencionesVencidas > 0n) {
    r.push({
      tipo: 'retenciones_atascadas',
      severidad: 'media',
      valor: e.retencionesVencidas.toString(),
      umbral: '0',
      detalle: {},
    });
  }
  if (e.modificadosPendientes.numero > 0) {
    r.push({
      tipo: 'modificados_pendientes',
      severidad: 'media',
      valor: String(e.modificadosPendientes.numero),
      umbral: '0',
      detalle: {
        importeEstimadoCentimos: e.modificadosPendientes.importe.toString(),
      },
    });
  }
  return r;
}

/* ─────────────────── rentabilidad por tipología y cliente ─────────────────── */

export interface ObraRentabilidad {
  tipologia: TipologiaObra | null;
  clienteId: string | null;
  contrato: bigint;
  costeEac: bigint;
}

export interface GrupoRentabilidad {
  clave: string;
  obras: number;
  contrato: bigint;
  costeEac: bigint;
  margen: bigint;
  margenPb: number | null;
}

function agrupar(
  obras: readonly ObraRentabilidad[],
  clave: (o: ObraRentabilidad) => string,
): GrupoRentabilidad[] {
  const m = new Map<string, GrupoRentabilidad>();
  for (const o of obras) {
    const k = clave(o);
    const g = m.get(k) ?? {
      clave: k,
      obras: 0,
      contrato: 0n,
      costeEac: 0n,
      margen: 0n,
      margenPb: null,
    };
    g.obras += 1;
    g.contrato += o.contrato;
    g.costeEac += o.costeEac;
    g.margen = g.contrato - g.costeEac;
    m.set(k, g);
  }
  return [...m.values()]
    .map((g) => ({ ...g, margenPb: margenPb(g.margen, g.contrato) }))
    .sort((a, b) => a.clave.localeCompare(b.clave));
}

/**
 * Margen previsto (contrato − coste a fin de obra) por tipología y por
 * cliente. Las obras sin dato van a `sin_tipologia` o `sin_cliente`, así que
 * cada reparto suma lo mismo que el total.
 */
export function margenPorTipologia(obras: readonly ObraRentabilidad[]) {
  const total = agrupar(obras, () => 'total')[0] ?? {
    clave: 'total',
    obras: 0,
    contrato: 0n,
    costeEac: 0n,
    margen: 0n,
    margenPb: null,
  };
  return {
    porTipologia: agrupar(obras, (o) => o.tipologia ?? 'sin_tipologia'),
    porCliente: agrupar(obras, (o) => o.clienteId ?? 'sin_cliente'),
    total,
  };
}

/* ─────────────────────────── contratos Zod ─────────────────────────── */

const periodo = z
  .string()
  .regex(/^\d{4}-(0[1-9]|1[0-2])$/, 'Mes esperado: AAAA-MM');
const centimos = z
  .string()
  .regex(/^(0|[1-9]\d{0,13})$/, 'Céntimos enteros, en texto');
const texto = (min: number, max: number) => z.string().trim().min(min).max(max);

export const periodoEconomiaSchema = periodo;

export const economiaObraQuerySchema = z
  .object({ periodo: periodo.optional() })
  .strict();
export type EconomiaObraQuery = z.infer<typeof economiaObraQuerySchema>;

export const perfilEconomicoObraSchema = z
  .object({
    tipologia: z.enum(TIPOLOGIAS_OBRA),
    clienteId: z.string().uuid().nullable().optional(),
    ventaOfertaCentimos: centimos.nullable().optional(),
    costeEstudioCentimos: centimos.nullable().optional(),
    objetivoMargenPb: z
      .number()
      .int()
      .min(-10_000)
      .max(10_000)
      .nullable()
      .optional(),
    fuente: texto(3, 500).nullable().optional(),
  })
  .strict()
  .superRefine((v, ctx) => {
    const venta = v.ventaOfertaCentimos ?? null;
    const coste = v.costeEstudioCentimos ?? null;
    if ((venta === null) !== (coste === null)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['costeEstudioCentimos'],
        message: 'El estudio lleva la venta ofertada y su coste, o ninguno',
      });
    }
    if (venta === '0') {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['ventaOfertaCentimos'],
        message: 'La venta ofertada tiene que ser mayor que cero',
      });
    }
  });
export type PerfilEconomicoObraInput = z.infer<
  typeof perfilEconomicoObraSchema
>;

export const comentarioComiteSchema = z
  .object({ comentario: texto(1, 4000) })
  .strict();
export type ComentarioComiteInput = z.infer<typeof comentarioComiteSchema>;

export const reconocerRiesgoObraSchema = z
  .object({ motivo: texto(10, 500) })
  .strict();
export type ReconocerRiesgoObraInput = z.infer<
  typeof reconocerRiesgoObraSchema
>;

export const riesgosObraQuerySchema = z
  .object({
    estado: z.enum(ESTADOS_RIESGO_OBRA).optional(),
    projectId: z.string().uuid().optional(),
  })
  .strict();
export type RiesgosObraQuery = z.infer<typeof riesgosObraQuerySchema>;

export const cierreObraSchema = z
  .object({ lecciones: texto(10, 8000) })
  .strict();
export type CierreObraInput = z.infer<typeof cierreObraSchema>;
