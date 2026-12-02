/**
 * Controlling analítico avanzado (Fase 24): SAP S/4HANA CO-OM (reparto
 * multi-centro en la línea de factura, ciclos de reparto recíprocos por el
 * método iterativo y planificación por centro y clase de coste KP06) y
 * Oracle Fusion Cost Management / Budgetary Control.
 *
 * - Split analítico: una línea de compra/gasto sin obra se divide entre
 *   varios centros por importe exacto o por porcentaje (resto mayor), y la
 *   suma de las fracciones es la base de la línea al céntimo.
 * - Ciclos recíprocos: los segmentos se reparten entre sí (Informática ↔
 *   Administración) y se itera hasta que en los emisores no queda nada; los
 *   céntimos de redondeo que rebotan se cierran contra los receptores
 *   finales, así que lo imputado a obras y centros finales es exactamente el
 *   coste de partida (sin duplicar el primario).
 * - Presupuesto por centro y clase de coste (prefijo de cuenta 6…), frente
 *   al real del mayor analítico y al presupuesto general del centro.
 *
 * Todo puro y en céntimos BigInt; no muta entradas ni lee el reloj.
 */

import { z } from 'zod';
import {
  fromCents,
  mulDivRound,
  repartirCents,
  sumCents,
  toCents,
  toScaled,
} from './dinero';
import {
  repartoCiclo,
  type EmisorReparto,
  type ReceptorReparto,
  type TipoCicloReparto,
} from './calculo';
import {
  evaluarPresupuesto,
  presupuestoMensual,
  type EvaluacionPresupuesto,
  type LineaRepartoSegmento,
  type RepartoMultiSegmentoCalculo,
  type SegmentoRepartoEntrada,
} from './controlling-avanzado';

type Importe = string | number;

const conCodigo = (mensaje: string, codigo: string, extra: object = {}) =>
  Object.assign(new RangeError(mensaje), { codigo, ...extra });

/* ─────────────────── reparto multi-centro de una línea ─────────────────── */

export interface FraccionRepartoEntrada {
  costCenterId: string;
  importe?: number | null;
  pct?: number | null;
}

export interface FraccionReparto {
  costCenterId: string;
  importe: number;
  /** Porcentaje informado o, por importe, el derivado (4 decimales). */
  pct: number;
}

/**
 * Reparte la base de una línea entre varios centros. Por importe: las
 * fracciones deben sumar la base exacta (422 `COST_CENTER_SPLIT_UNBALANCED`).
 * Por porcentaje: deben sumar 100,0000 y la base se reparte por resto mayor
 * (`repartirCents`), con desempate por el orden dado. Modalidades mezcladas,
 * centro repetido, base cero o una fracción que queda a cero:
 * `COST_CENTER_SPLIT_INVALID`.
 */
export function repartirLineaMultiCentro(
  base: Importe,
  reparto: readonly FraccionRepartoEntrada[],
): FraccionReparto[] {
  const total = toCents(base);
  if (reparto.length < 2) {
    throw conCodigo(
      'El reparto multi-centro tiene al menos dos centros',
      'COST_CENTER_SPLIT_INVALID',
    );
  }
  if (new Set(reparto.map((r) => r.costCenterId)).size !== reparto.length) {
    throw conCodigo(
      'Centro repetido en el reparto',
      'COST_CENTER_SPLIT_INVALID',
    );
  }
  if (total === 0n) {
    throw conCodigo(
      'Una línea a cero no se reparte entre centros',
      'COST_CENTER_SPLIT_INVALID',
    );
  }
  const porImporte = reparto.every((r) => r.importe != null && r.pct == null);
  const porPct = reparto.every((r) => r.pct != null && r.importe == null);
  if (!porImporte && !porPct) {
    throw conCodigo(
      'Todas las fracciones van por importe o todas por porcentaje',
      'COST_CENTER_SPLIT_INVALID',
    );
  }
  let cuotas: bigint[];
  let pcts: bigint[];
  if (porImporte) {
    cuotas = reparto.map((r) => toCents(r.importe!));
    if (sumCents(cuotas) !== total) {
      throw conCodigo(
        `Las fracciones suman ${fromCents(sumCents(cuotas)).toFixed(2)} y la base es ${fromCents(total).toFixed(2)}`,
        'COST_CENTER_SPLIT_UNBALANCED',
      );
    }
    pcts = cuotas.map((c) => mulDivRound(c, 1_000_000n, total));
  } else {
    pcts = reparto.map((r) => toScaled(r.pct!, 4));
    if (sumCents(pcts) !== 1_000_000n) {
      throw conCodigo(
        'Los porcentajes del reparto deben sumar 100',
        'COST_CENTER_SPLIT_UNBALANCED',
      );
    }
    cuotas = repartirCents(total, pcts);
  }
  cuotas.forEach((c, i) => {
    if (c === 0n) {
      throw conCodigo(
        `La fracción ${i + 1} del reparto queda a cero`,
        'COST_CENTER_SPLIT_INVALID',
      );
    }
  });
  return reparto.map((r, i) => ({
    costCenterId: r.costCenterId,
    importe: fromCents(cuotas[i]),
    pct: Number(pcts[i]) / 10_000,
  }));
}

export interface ErrorRepartoFactura {
  codigo:
    | 'COST_CENTER_INVOICE_KIND_INVALID'
    | 'COST_CENTER_PROJECT_CONFLICT'
    | 'COST_CENTER_SPLIT_INVALID'
    | 'COST_CENTER_SPLIT_UNBALANCED';
  mensaje: string;
  linea: number;
}

/**
 * Reparto multi-centro de las líneas de una factura: solo en compras, en
 * líneas sin obra y sin centro único, y cuadrando con la base. Devuelve el
 * primer error (con el índice de línea) o null.
 */
export function errorRepartoFactura(
  kind: 'venta' | 'compra',
  lineas: readonly {
    baseAmount: Importe;
    projectId?: string | null;
    costCenterId?: string | null;
    reparto?: readonly FraccionRepartoEntrada[] | null;
  }[],
): ErrorRepartoFactura | null {
  for (const [i, l] of lineas.entries()) {
    if (!l.reparto?.length) continue;
    if (kind !== 'compra') {
      return {
        codigo: 'COST_CENTER_INVOICE_KIND_INVALID',
        mensaje:
          'El reparto entre centros solo va en facturas de compra o gasto',
        linea: i,
      };
    }
    if (l.projectId) {
      return {
        codigo: 'COST_CENTER_PROJECT_CONFLICT',
        mensaje: `Línea ${i + 1}: va a una obra; no se reparte entre centros`,
        linea: i,
      };
    }
    if (l.costCenterId) {
      return {
        codigo: 'COST_CENTER_SPLIT_INVALID',
        mensaje: `Línea ${i + 1}: lleva un centro único o un reparto, no ambos`,
        linea: i,
      };
    }
    try {
      repartirLineaMultiCentro(l.baseAmount, l.reparto);
    } catch (e) {
      return {
        codigo: (e as { codigo: ErrorRepartoFactura['codigo'] }).codigo,
        mensaje: `Línea ${i + 1}: ${(e as Error).message}`,
        linea: i,
      };
    }
  }
  return null;
}

/** Destino analítico de una línea de compra: fracciones por centro. */
export type ImputacionLinea = {
  costCenterId: string | null;
  importe: number;
}[];

/**
 * Destinos de una línea para el asiento: con reparto, una fracción por
 * centro; sin él, la línea tal cual (obra o centro único). La suma es la
 * base, así que el gasto no se duplica.
 */
export function destinosLineaFactura<
  T extends {
    baseAmount: Importe;
    projectId: string | null;
    costCenterId: string | null;
  },
>(
  linea: T,
  reparto: readonly { costCenterId: string; importe: Importe }[],
): {
  baseAmount: string;
  projectId: string | null;
  costCenterId: string | null;
}[] {
  if (reparto.length === 0 || linea.projectId) {
    return [
      {
        baseAmount: fromCents(toCents(linea.baseAmount)).toFixed(2),
        projectId: linea.projectId,
        costCenterId: linea.costCenterId,
      },
    ];
  }
  const suma = sumCents(reparto.map((r) => toCents(r.importe)));
  if (suma !== toCents(linea.baseAmount)) {
    throw conCodigo(
      'El reparto guardado no cuadra con la base de la línea',
      'COST_CENTER_SPLIT_UNBALANCED',
    );
  }
  return reparto.map((r) => ({
    baseAmount: fromCents(toCents(r.importe)).toFixed(2),
    projectId: null,
    costCenterId: r.costCenterId,
  }));
}

export interface LineaFacturaMultiCentro {
  id: string;
  projectId: string | null;
  costCenterId: string | null;
  baseAmount: Importe;
  /** Reparto vigente de la línea (vacío o null = centro único). */
  reparto?: readonly { costCenterId: string; importe: Importe }[] | null;
}

export interface CambioReimputacionMultiCentro {
  lineaId: string;
  /** Centro único antes/después (null si sin centro o con reparto). */
  antes: string | null;
  despues: string | null;
  base: number;
  repartoAntes?: { costCenterId: string; importe: number }[];
  repartoDespues?: FraccionReparto[];
}

export interface PlanReimputacionMultiCentro {
  cambios: CambioReimputacionMultiCentro[];
  /** Importe movido por par origen → destino (null = sin centro). */
  traslados: { desde: string | null; hacia: string | null; importe: number }[];
  /** Base de las líneas que cambian de imputación. */
  total: number;
}

const ordenCentro = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

/**
 * Plan de reimputación con reparto multi-centro (generaliza el de la Fase
 * 19: un cambio de centro único da el mismo plan). Por línea compara la
 * imputación actual con la nueva; lo que cada centro pierde se asigna a los
 * que ganan en orden estable (sin centro primero, luego por id), así que
 * Σ traslados de una línea = lo que se mueve, al céntimo. Las líneas que no
 * cambian se ignoran. Errores con `codigo` como en la Fase 19, más los del
 * reparto (`COST_CENTER_SPLIT_*`).
 */
export function planReimputacionMultiCentro(
  actuales: readonly LineaFacturaMultiCentro[],
  cambios: readonly {
    lineaId: string;
    costCenterId?: string | null;
    reparto?: readonly FraccionRepartoEntrada[] | null;
  }[],
): PlanReimputacionMultiCentro {
  const porId = new Map(actuales.map((l) => [l.id, l]));
  const out: CambioReimputacionMultiCentro[] = [];
  const traslados = new Map<
    string,
    { desde: string | null; hacia: string | null; cents: bigint }
  >();
  let total = 0n;
  for (const c of cambios) {
    const l = porId.get(c.lineaId);
    if (!l) {
      throw conCodigo(
        'Línea de factura no encontrada',
        'INVOICE_LINE_NOT_FOUND',
      );
    }
    const nuevoReparto = c.reparto?.length ? c.reparto : null;
    if (l.projectId && (c.costCenterId || nuevoReparto)) {
      throw conCodigo(
        'La línea va a obra: no admite centro de coste',
        'COST_CENTER_PROJECT_CONFLICT',
      );
    }
    const base = toCents(l.baseAmount);
    const antes = new Map<string, bigint>();
    if (l.reparto?.length) {
      for (const r of l.reparto) antes.set(r.costCenterId, toCents(r.importe));
    } else antes.set(l.costCenterId ?? '', base);
    const fracciones = nuevoReparto
      ? repartirLineaMultiCentro(l.baseAmount, nuevoReparto)
      : null;
    const despues = new Map<string, bigint>();
    if (fracciones) {
      for (const f of fracciones)
        despues.set(f.costCenterId, toCents(f.importe));
    } else despues.set(c.costCenterId ?? '', base);
    const claves = [...new Set([...antes.keys(), ...despues.keys()])].sort(
      ordenCentro,
    );
    const signo = base < 0n ? -1n : 1n;
    const pierden: { centro: string; v: bigint }[] = [];
    const ganan: { centro: string; v: bigint }[] = [];
    for (const k of claves) {
      const d = ((despues.get(k) ?? 0n) - (antes.get(k) ?? 0n)) * signo;
      if (d < 0n) pierden.push({ centro: k, v: -d });
      else if (d > 0n) ganan.push({ centro: k, v: d });
    }
    if (pierden.length === 0 && ganan.length === 0) continue;
    let gi = 0;
    for (const p of pierden) {
      let resto = p.v;
      while (resto > 0n && gi < ganan.length) {
        const g = ganan[gi];
        const v = resto < g.v ? resto : g.v;
        const desde = p.centro || null;
        const hacia = g.centro || null;
        const clave = `${p.centro}>${g.centro}`;
        const t = traslados.get(clave);
        if (t) t.cents += v * signo;
        else traslados.set(clave, { desde, hacia, cents: v * signo });
        resto -= v;
        g.v -= v;
        if (g.v === 0n) gi++;
      }
    }
    out.push({
      lineaId: l.id,
      antes: l.reparto?.length ? null : (l.costCenterId ?? null),
      despues: fracciones ? null : (c.costCenterId ?? null),
      base: fromCents(base),
      ...(l.reparto?.length && {
        repartoAntes: l.reparto.map((r) => ({
          costCenterId: r.costCenterId,
          importe: fromCents(toCents(r.importe)),
        })),
      }),
      ...(fracciones && { repartoDespues: fracciones }),
    });
    total += base;
  }
  return {
    cambios: out,
    traslados: [...traslados.values()].map((t) => ({
      desde: t.desde,
      hacia: t.hacia,
      importe: fromCents(t.cents),
    })),
    total: fromCents(total),
  };
}

/**
 * Propagación Pedido → Factura (Fase 24): una línea de factura enlazada a
 * una línea de pedido con centro de coste, que no lleva obra, centro ni
 * reparto propios, hereda el centro del pedido. Lo explícito manda. Devuelve
 * copias (no muta) y cuántas líneas heredaron.
 */
export function propagarCentroPedidoAFactura<
  T extends {
    projectId?: string | null;
    costCenterId?: string | null;
    reparto?: readonly unknown[] | null;
    purchaseOrderLineId?: string | null;
  },
>(
  lineas: readonly T[],
  centroDeLineaPedido: ReadonlyMap<string, string | null>,
): { lineas: T[]; heredadas: number } {
  let heredadas = 0;
  const out = lineas.map((l) => {
    if (
      !l.purchaseOrderLineId ||
      l.projectId ||
      l.costCenterId ||
      l.reparto?.length
    ) {
      return { ...l };
    }
    const centro = centroDeLineaPedido.get(l.purchaseOrderLineId) ?? null;
    if (!centro) return { ...l };
    heredadas++;
    return { ...l, costCenterId: centro };
  });
  return { lineas: out, heredadas };
}

/* ────────────────── ciclos de reparto recíprocos (iterativo) ────────────────── */

export const MAX_ITERACIONES_RECIPROCO_DEFECTO = 200;

export interface RepartoReciprocoCalculo extends RepartoMultiSegmentoCalculo {
  /** Rondas completas (todos los segmentos) hasta converger. */
  iteraciones: number;
  /** Céntimos de redondeo cerrados contra receptores finales (valor absoluto). */
  residuoCierre: number;
  /** Saldo de partida de los emisores (lo que acaba en obras y centros finales). */
  costePrimario: number;
}

const medida = (m: Map<string, Map<string, bigint>>) => {
  let t = 0n;
  for (const c of m.values()) for (const v of c.values()) t += v < 0n ? -v : v;
  return t;
};

/**
 * Ciclo recíproco por el método iterativo (Gauss-Seidel en céntimos): en
 * cada ronda los segmentos, en orden, reparten todo lo pendiente de sus
 * emisores (saldo inicial en la primera ronda y lo recibido después), con
 * `repartoCiclo` (resto mayor, al céntimo). Se para cuando no queda nada
 * pendiente. Si una ronda no reduce lo pendiente (céntimos que rebotan por
 * redondeo) o se alcanza el máximo con como mucho un céntimo por partida, lo
 * que queda se reparte solo entre los receptores finales del segmento (cierre
 * determinista). Si se agota el máximo con más pendiente: RangeError
 * `ALLOCATION_RECIPROCAL_NOT_CONVERGED`. Segmento con saldo y sin base:
 * `ALLOCATION_NO_BASE`. Las líneas se agregan por segmento, emisor, receptor
 * y cuenta. Invariante: imputado a obras + centros finales = coste de partida.
 */
export function repartoReciprocoIterativo(p: {
  tipo: TipoCicloReparto;
  cuentaImputacion?: string | null;
  saldos: readonly EmisorReparto[];
  segmentos: readonly SegmentoRepartoEntrada[];
  maxIteraciones?: number;
}): RepartoReciprocoCalculo {
  const max = p.maxIteraciones ?? MAX_ITERACIONES_RECIPROCO_DEFECTO;
  if (!Number.isInteger(max) || max < 1 || max > 1000) {
    throw new RangeError('Máximo de iteraciones entre 1 y 1000');
  }
  const segs = [...p.segmentos].sort((a, b) => a.seq - b.seq);
  const emisoresTodos = new Set(segs.flatMap((s) => s.emisores));
  const pendiente = new Map<string, Map<string, bigint>>();
  let costePrimario = 0n;
  for (const s of p.saldos) {
    if (!emisoresTodos.has(s.centroId)) continue;
    const m = pendiente.get(s.centroId) ?? new Map<string, bigint>();
    for (const x of s.partidas) {
      const v = toCents(x.importe);
      m.set(x.cuenta, (m.get(x.cuenta) ?? 0n) + v);
      costePrimario += v;
    }
    pendiente.set(s.centroId, m);
  }
  interface Agregada {
    segmento: number;
    emisor: string;
    receptor: string;
    cuenta: string;
    base: bigint;
    peso: number;
    importe: bigint;
    residuo: number;
  }
  const agregadas = new Map<string, Agregada>();
  const cuotasSeg = new Map<number, { clave: string; pct: number }[]>();
  const emisoresDe = (seg: SegmentoRepartoEntrada): EmisorReparto[] =>
    seg.emisores
      .map((centroId) => ({
        centroId,
        partidas: [...(pendiente.get(centroId) ?? new Map<string, bigint>())]
          .filter(([, v]) => v !== 0n)
          .sort(([a], [b]) => ordenCentro(a, b))
          .map(([cuenta, v]) => ({ cuenta, importe: fromCents(v) })),
      }))
      .filter((e) => e.partidas.length > 0);
  const distribuir = (
    seg: SegmentoRepartoEntrada,
    receptores: readonly ReceptorReparto[],
  ): bigint => {
    const emisores = emisoresDe(seg);
    if (emisores.length === 0) return 0n;
    if (receptores.every((r) => toCents(r.peso) === 0n)) {
      throw conCodigo(
        `Segmento ${seg.seq}: los receptores no tienen base de reparto`,
        'ALLOCATION_NO_BASE',
        { segmento: seg.seq },
      );
    }
    for (const e of emisores) pendiente.set(e.centroId, new Map());
    const r = repartoCiclo({
      tipo: p.tipo,
      cuentaImputacion: p.cuentaImputacion,
      emisores,
      receptores,
    });
    if (!cuotasSeg.has(seg.seq)) cuotasSeg.set(seg.seq, r.cuotas);
    let movido = 0n;
    for (const l of r.lineas) {
      const v = toCents(l.importe);
      movido += v < 0n ? -v : v;
      const clave = `${seg.seq}|${l.emisor}|${l.receptor}|${l.cuenta}`;
      const a = agregadas.get(clave);
      if (a) {
        a.importe += v;
        a.base += toCents(l.base);
        a.residuo += l.residuo;
      } else {
        agregadas.set(clave, {
          segmento: seg.seq,
          emisor: l.emisor,
          receptor: l.receptor,
          cuenta: l.cuenta,
          base: toCents(l.base),
          peso: l.peso,
          importe: v,
          residuo: l.residuo,
        });
      }
      if (l.receptor.startsWith('centro:')) {
        const centro = l.receptor.slice('centro:'.length);
        if (emisoresTodos.has(centro)) {
          const m = pendiente.get(centro) ?? new Map<string, bigint>();
          m.set(l.cuenta, (m.get(l.cuenta) ?? 0n) + v);
          pendiente.set(centro, m);
        }
      }
    }
    return movido;
  };
  const esFinal = (clave: string) =>
    clave.startsWith('obra:') ||
    !emisoresTodos.has(clave.slice('centro:'.length));
  let residuoCierre = 0n;
  const cerrar = () => {
    for (const seg of segs) {
      if (emisoresDe(seg).length === 0) continue;
      const finales = seg.receptores.filter(
        (r) => esFinal(r.clave) && toCents(r.peso) !== 0n,
      );
      if (finales.length === 0) {
        throw conCodigo(
          `Segmento ${seg.seq}: el residuo no tiene receptor final`,
          'ALLOCATION_RECIPROCAL_NOT_CONVERGED',
          { segmento: seg.seq },
        );
      }
      residuoCierre += distribuir(seg, finales);
    }
  };

  let iteraciones = 0;
  let anterior = medida(pendiente);
  let partidas = 0;
  while (anterior !== 0n) {
    iteraciones++;
    for (const seg of segs) distribuir(seg, seg.receptores);
    const ahora = medida(pendiente);
    if (ahora === 0n) break;
    partidas = 0;
    for (const m of pendiente.values()) {
      for (const v of m.values()) if (v !== 0n) partidas++;
    }
    if (
      ahora >= anterior ||
      (iteraciones >= max && ahora <= BigInt(partidas))
    ) {
      cerrar();
      break;
    }
    if (iteraciones >= max) {
      throw conCodigo(
        `El ciclo recíproco no converge en ${max} iteraciones (pendiente ${fromCents(ahora).toFixed(2)})`,
        'ALLOCATION_RECIPROCAL_NOT_CONVERGED',
        { iteraciones, pendiente: fromCents(ahora) },
      );
    }
    anterior = ahora;
  }

  const lineas: LineaRepartoSegmento[] = [];
  const porSegmentoTotal = new Map<number, bigint>();
  const porEmisor = new Map<string, bigint>();
  const porReceptor = new Map<string, bigint>();
  let obras = 0n;
  let centros = 0n;
  for (const a of agregadas.values()) {
    if (a.importe === 0n) continue;
    lineas.push({
      segmento: a.segmento,
      emisor: a.emisor,
      receptor: a.receptor,
      cuenta: a.cuenta,
      base: fromCents(a.base),
      peso: a.peso,
      importe: fromCents(a.importe),
      residuo: a.residuo,
    });
    porSegmentoTotal.set(
      a.segmento,
      (porSegmentoTotal.get(a.segmento) ?? 0n) + a.importe,
    );
    porEmisor.set(a.emisor, (porEmisor.get(a.emisor) ?? 0n) + a.importe);
    porReceptor.set(
      a.receptor,
      (porReceptor.get(a.receptor) ?? 0n) + a.importe,
    );
    if (a.receptor.startsWith('obra:')) obras += a.importe;
    else if (esFinal(a.receptor)) centros += a.importe;
  }
  if (obras + centros !== costePrimario) {
    throw new RangeError('Reparto recíproco descuadrado');
  }
  return {
    lineas,
    totalRepartido: fromCents(sumCents(lineas.map((l) => toCents(l.importe)))),
    imputadoObras: fromCents(obras),
    pendienteEnCentros: fromCents(centros),
    porSegmento: segs.map((s) => ({
      seq: s.seq,
      total: fromCents(porSegmentoTotal.get(s.seq) ?? 0n),
      sinSaldo: !porSegmentoTotal.has(s.seq),
      cuotas: cuotasSeg.get(s.seq) ?? [],
    })),
    porEmisor: [...porEmisor].map(([centroId, v]) => ({
      centroId,
      importe: fromCents(v),
    })),
    porReceptor: [...porReceptor].map(([clave, v]) => ({
      clave,
      importe: fromCents(v),
    })),
    iteraciones,
    residuoCierre: fromCents(residuoCierre),
    costePrimario: fromCents(costePrimario),
  };
}

/* ─────────────────── presupuesto por centro y clase de coste ─────────────────── */

const claseCoste = z
  .string()
  .trim()
  .regex(/^6[0-9]{0,9}$/, 'Clase de coste: prefijo de cuenta de gasto (6…)');

const importePresupuesto = z
  .number()
  .finite()
  .min(-999_999_999_999.99)
  .max(999_999_999_999.99)
  .refine(
    (n) => Math.abs(Math.round(n * 100) - n * 100) < 1e-6,
    'Como máximo dos decimales',
  );

/** Mes 0 = importe anual de la clase; 1–12 = importe del mes. */
export const presupuestoClaseCreateSchema = z.object({
  centroId: z.string().uuid(),
  clase: claseCoste,
  ejercicio: z.number().int().min(2000).max(2100),
  mes: z.number().int().min(0).max(12),
  importe: importePresupuesto,
  notas: z.string().trim().max(240).nullish(),
});
export type PresupuestoClaseCreateInput = z.input<
  typeof presupuestoClaseCreateSchema
>;

export const presupuestoClaseUpdateSchema = z.object({
  importe: importePresupuesto,
  notas: z.string().trim().max(240).nullish(),
});
export type PresupuestoClaseUpdateInput = z.input<
  typeof presupuestoClaseUpdateSchema
>;

export const presupuestoClasesQuerySchema = z.object({
  ejercicio: z.coerce.number().int().min(2000).max(2100),
  mesHasta: z.coerce.number().int().min(1).max(12).default(12),
  centroId: z.string().uuid().optional(),
  umbralAlertaPct: z.coerce.number().min(1).max(100).default(90),
});
export type PresupuestoClasesQuery = z.infer<
  typeof presupuestoClasesQuerySchema
>;

/** Clase de coste de una cuenta: el prefijo más largo que la contiene. */
export function claseDeCuenta(
  cuenta: string,
  clases: readonly string[],
): string | null {
  let mejor: string | null = null;
  for (const c of clases) {
    if (cuenta.startsWith(c) && (!mejor || c.length > mejor.length)) mejor = c;
  }
  return mejor;
}

export interface ClasePresupuestoCalculo extends EvaluacionPresupuesto {
  clase: string;
  presupuestoAnual: number;
  descuadreAnual: number;
  /** Cuentas con real que caen en la clase (orden alfabético). */
  cuentas: string[];
}

export interface ControlPresupuestoClasesCalculo {
  clases: ClasePresupuestoCalculo[];
  /** Real en cuentas sin clase presupuestada. */
  sinClase: { real: number; cuentas: string[] };
  totales: EvaluacionPresupuesto & { presupuestoAnual: number };
  /**
   * Presupuesto general del centro (Fase 19) en el periodo y diferencia con
   * la suma de clases (positivo = el general es mayor); null sin general.
   */
  presupuestoCentro: number | null;
  diferenciaConCentro: number | null;
}

/**
 * Real frente a presupuesto por clase de coste de un centro, de enero a
 * `mesHasta`. Cada cuenta va a su clase de prefijo más largo (sin solapes:
 * el real no se cuenta dos veces); lo que no cae en ninguna va a `sinClase`.
 * El plan mensual de cada clase sigue `presupuestoMensual` (anual repartido
 * entre los meses sin importe propio).
 */
export function controlPresupuestoPorClase(e: {
  clases: readonly {
    clase: string;
    anual: Importe | null;
    mensual: readonly (Importe | null)[];
  }[];
  /** Real (primario + recibido) por cuenta y mes (12 posiciones). */
  realPorCuenta: readonly { cuenta: string; meses: readonly Importe[] }[];
  mesHasta: number;
  umbralAlertaPct?: number;
  /** Presupuesto general del centro en el periodo (Fase 19), si lo hay. */
  presupuestoCentro?: Importe | null;
}): ControlPresupuestoClasesCalculo {
  if (!Number.isInteger(e.mesHasta) || e.mesHasta < 1 || e.mesHasta > 12) {
    throw new RangeError('mesHasta entre 1 y 12');
  }
  const codigos = e.clases.map((c) => c.clase);
  if (new Set(codigos).size !== codigos.length) {
    throw new RangeError('Clase de coste repetida');
  }
  const realClase = new Map<string, bigint>(codigos.map((c) => [c, 0n]));
  const cuentasClase = new Map<string, string[]>(codigos.map((c) => [c, []]));
  let sinClase = 0n;
  const cuentasSin: string[] = [];
  for (const r of [...e.realPorCuenta].sort((a, b) =>
    ordenCentro(a.cuenta, b.cuenta),
  )) {
    if (r.meses.length !== 12) {
      throw new RangeError('El real por cuenta tiene 12 meses');
    }
    const v = sumCents(r.meses.slice(0, e.mesHasta).map((m) => toCents(m)));
    if (v === 0n) continue;
    const clase = claseDeCuenta(r.cuenta, codigos);
    if (clase) {
      realClase.set(clase, realClase.get(clase)! + v);
      cuentasClase.get(clase)!.push(r.cuenta);
    } else {
      sinClase += v;
      cuentasSin.push(r.cuenta);
    }
  }
  const clases: ClasePresupuestoCalculo[] = [...e.clases]
    .sort((a, b) => ordenCentro(a.clase, b.clase))
    .map((c) => {
      const plan = presupuestoMensual({ anual: c.anual, mensual: c.mensual });
      const pres = sumCents(
        plan.meses.slice(0, e.mesHasta).map((m) => toCents(m)),
      );
      return {
        clase: c.clase,
        presupuestoAnual: plan.total,
        descuadreAnual: plan.descuadreAnual,
        cuentas: cuentasClase.get(c.clase)!,
        ...evaluarPresupuesto({
          presupuesto: fromCents(pres),
          real: fromCents(realClase.get(c.clase)!),
          umbralAlertaPct: e.umbralAlertaPct,
        }),
      };
    });
  const presTotal = sumCents(clases.map((c) => toCents(c.presupuesto)));
  const realTotal = sumCents(clases.map((c) => toCents(c.real))) + sinClase;
  const general =
    e.presupuestoCentro === null || e.presupuestoCentro === undefined
      ? null
      : toCents(e.presupuestoCentro);
  return {
    clases,
    sinClase: { real: fromCents(sinClase), cuentas: cuentasSin },
    totales: {
      presupuestoAnual: fromCents(
        sumCents(clases.map((c) => toCents(c.presupuestoAnual))),
      ),
      ...evaluarPresupuesto({
        presupuesto: fromCents(presTotal),
        real: fromCents(realTotal),
        umbralAlertaPct: e.umbralAlertaPct,
      }),
    },
    presupuestoCentro: general === null ? null : fromCents(general),
    diferenciaConCentro:
      general === null ? null : fromCents(general - presTotal),
  };
}

/* ───────────────────────────── DTOs ───────────────────────────── */

export interface ReimputacionMultiCentroDto {
  invoiceId: string;
  version: number;
  cambios: CambioReimputacionMultiCentro[];
  traslados: PlanReimputacionMultiCentro['traslados'];
  asientoId: string | null;
  asientoAnuladoId: string | null;
}

export interface PresupuestoClaseDto {
  id: string;
  centroId: string;
  clase: string;
  ejercicio: number;
  mes: number;
  importe: number;
  notas: string | null;
  version: number;
}

export interface PresupuestoClasesCentroDto extends ControlPresupuestoClasesCalculo {
  centroId: string;
  codigo: string;
  nombre: string;
}

export interface PresupuestoClasesRealDto {
  ejercicio: number;
  mesHasta: number;
  umbralAlertaPct: number;
  centros: PresupuestoClasesCentroDto[];
}

/** Resultado del método iterativo en la simulación/ejecución. */
export interface ResumenReciprocoDto {
  iteraciones: number;
  maxIteraciones: number;
  residuoCierre: number;
  costePrimario: number;
  pendienteEnCentros: number;
}
