/**
 * Controlling analítico avanzado (Fase 19): SAP S/4HANA CO-OM (Cost Center
 * Accounting, ciclos de reparto con segmentos KSU1/KSV1 y planificación por
 * centro KP06) y Oracle Cost Management / Budgetary Control.
 *
 * - Imputación directa de centro de coste en las líneas de compra/gasto sin
 *   obra (validación y plan de reimputación con trazabilidad).
 * - Ciclos de reparto multi-segmento: cada segmento con sus emisores,
 *   receptores y criterio; se ejecutan en orden y lo que un segmento deja en
 *   un centro lo reparte el siguiente (cascada), al céntimo.
 * - Presupuesto por centro (anual y mensual) frente a real, con desviación.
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
} from './dinero';
import {
  repartoCiclo,
  type EmisorReparto,
  type LineaRepartoCalculo,
  type ReceptorReparto,
  type TipoCicloReparto,
} from './calculo';
import { CRITERIOS_REPARTO, type CriterioReparto } from './control-analitico';
import { repartoCentrosLineaSchema } from './invoices';

type Importe = string | number;

const dosDecimales = (n: number) =>
  Math.abs(Math.round(n * 100) - n * 100) < 1e-6;

/* ──────────────────── centro de coste en facturas ──────────────────── */

export interface ErrorImputacionFactura {
  codigo: 'COST_CENTER_INVOICE_KIND_INVALID' | 'COST_CENTER_PROJECT_CONFLICT';
  mensaje: string;
  /** Índice de la línea (base 0). */
  linea: number;
}

/**
 * El centro de coste solo va en líneas de **compra** sin obra: una línea va
 * a una obra o a un centro, nunca a ambos (como el apunte del mayor).
 */
export function errorImputacionFactura(
  kind: 'venta' | 'compra',
  lineas: readonly {
    projectId?: string | null;
    costCenterId?: string | null;
  }[],
): ErrorImputacionFactura | null {
  for (const [i, l] of lineas.entries()) {
    if (!l.costCenterId) continue;
    if (kind !== 'compra') {
      return {
        codigo: 'COST_CENTER_INVOICE_KIND_INVALID',
        mensaje:
          'El centro de coste solo se imputa en facturas de compra o gasto',
        linea: i,
      };
    }
    if (l.projectId) {
      return {
        codigo: 'COST_CENTER_PROJECT_CONFLICT',
        mensaje: `Línea ${i + 1}: va a una obra o a un centro de coste, no a ambos`,
        linea: i,
      };
    }
  }
  return null;
}

export const reimputarCentrosFacturaSchema = z
  .object({
    lineas: z
      .array(
        z
          .object({
            lineaId: z.string().uuid(),
            /** null: la línea deja de tener centro (vuelve al de la cuenta). */
            costCenterId: z.string().uuid().nullable().optional(),
            /** Reparto multi-centro (Fase 24): sustituye al centro único. */
            reparto: repartoCentrosLineaSchema.optional(),
          })
          .refine(
            (l) => (l.costCenterId !== undefined) !== (l.reparto !== undefined),
            {
              message:
                'Cada línea lleva un centro (o null) o un reparto multi-centro',
            },
          ),
      )
      .min(1)
      .max(500),
    motivo: z.string().trim().min(3).max(240),
  })
  .refine(
    (v) => new Set(v.lineas.map((l) => l.lineaId)).size === v.lineas.length,
    { path: ['lineas'], message: 'Línea repetida' },
  );
export type ReimputarCentrosFacturaInput = z.input<
  typeof reimputarCentrosFacturaSchema
>;

export interface LineaFacturaImputable {
  id: string;
  projectId: string | null;
  costCenterId: string | null;
  baseAmount: Importe;
}

export interface PlanReimputacion {
  cambios: {
    lineaId: string;
    antes: string | null;
    despues: string | null;
    base: number;
  }[];
  /** Importe movido por par origen → destino (null = sin centro). */
  traslados: { desde: string | null; hacia: string | null; importe: number }[];
  /** Total de base que cambia de centro. */
  total: number;
}

/**
 * Plan de reimputación de centros de una factura de compra: valida que cada
 * línea exista y no vaya a obra, e ignora las que no cambian. Devuelve los
 * cambios y lo trasladado por par (en orden estable). Lanza un error con
 * `codigo` para la línea inexistente o con obra.
 */
export function planReimputacionCentros(
  actuales: readonly LineaFacturaImputable[],
  cambios: readonly { lineaId: string; costCenterId: string | null }[],
): PlanReimputacion {
  const porId = new Map(actuales.map((l) => [l.id, l]));
  const out: PlanReimputacion['cambios'] = [];
  const traslados = new Map<
    string,
    { desde: string | null; hacia: string | null; cents: bigint }
  >();
  let total = 0n;
  for (const c of cambios) {
    const l = porId.get(c.lineaId);
    if (!l) {
      throw Object.assign(new RangeError('Línea de factura no encontrada'), {
        codigo: 'INVOICE_LINE_NOT_FOUND',
      });
    }
    if (l.projectId && c.costCenterId) {
      throw Object.assign(
        new RangeError('La línea va a obra: no admite centro de coste'),
        { codigo: 'COST_CENTER_PROJECT_CONFLICT' },
      );
    }
    if ((l.costCenterId ?? null) === c.costCenterId) continue;
    const base = toCents(l.baseAmount);
    out.push({
      lineaId: l.id,
      antes: l.costCenterId ?? null,
      despues: c.costCenterId,
      base: fromCents(base),
    });
    const clave = `${l.costCenterId ?? ''}>${c.costCenterId ?? ''}`;
    const t = traslados.get(clave);
    if (t) t.cents += base;
    else
      traslados.set(clave, {
        desde: l.costCenterId ?? null,
        hacia: c.costCenterId,
        cents: base,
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

/* ─────────────────── ciclos de reparto multi-segmento ─────────────────── */

const receptorSegmento = z
  .object({
    projectId: z.string().uuid().nullish(),
    costCenterId: z.string().uuid().nullish(),
    pesoPct: z
      .number()
      .finite()
      .positive()
      .max(100)
      .refine(
        (n) => Math.abs(Math.round(n * 10_000) - n * 10_000) < 1e-6,
        'Como máximo cuatro decimales',
      )
      .nullish(),
  })
  .refine((r) => Boolean(r.projectId) !== Boolean(r.costCenterId), {
    message: 'Cada receptor es una obra o un centro de coste',
  });

export const segmentoRepartoSchema = z.object({
  nombre: z.string().trim().min(1).max(160),
  criterio: z.enum(CRITERIOS_REPARTO),
  emisores: z.array(z.string().uuid()).min(1).max(50),
  receptores: z.array(receptorSegmento).min(1).max(500),
});
export type SegmentoRepartoInput = z.input<typeof segmentoRepartoSchema>;

export interface SegmentoValidable {
  criterio: CriterioReparto;
  emisores: readonly string[];
  receptores: readonly {
    projectId?: string | null;
    costCenterId?: string | null;
    pesoPct?: number | null;
  }[];
}

/**
 * Reglas de un ciclo con segmentos (el primero es el propio ciclo):
 *  - en cada segmento, las del ciclo simple (receptor único, emisor no
 *    receptor, pesos que suman 100 con porcentaje; el resto de criterios
 *    solo reparten a obras);
 *  - un centro emisor está en un único segmento;
 *  - sin retorno: un segmento no reparte a un centro que ya emitió en él o en
 *    uno anterior (evita bucles y dobles repartos).
 */
export function erroresSegmentosReparto(
  segmentos: readonly SegmentoValidable[],
  /**
   * Ciclo recíproco (Fase 24): admite repartir a un centro que emite en
   * otro segmento (anterior o posterior), nunca a los emisores del propio
   * segmento, y exige que todo el coste llegue a un receptor final.
   */
  opciones: { reciproco?: boolean } = {},
): string[] {
  if (opciones.reciproco) return erroresSegmentosReciprocos(segmentos);
  const errores: string[] = [];
  const emisoresVistos = new Map<string, number>();
  segmentos.forEach((s, i) => {
    const n = i + 1;
    const ids = s.receptores.map((r) => r.projectId ?? r.costCenterId ?? '');
    if (new Set(ids).size !== ids.length) {
      errores.push(`Segmento ${n}: receptor repetido`);
    }
    for (const e of s.emisores) {
      const previo = emisoresVistos.get(e);
      if (previo !== undefined && previo !== n) {
        errores.push(
          `Segmento ${n}: el centro emisor ya emite en el segmento ${previo}`,
        );
      }
      emisoresVistos.set(e, previo ?? n);
    }
    for (const r of s.receptores) {
      if (!r.costCenterId) continue;
      const emitio = emisoresVistos.get(r.costCenterId);
      if (emitio !== undefined && emitio <= n) {
        errores.push(
          `Segmento ${n}: reparte a un centro que ya emite en el segmento ${emitio}`,
        );
      }
    }
    if (s.criterio === 'porcentaje') {
      if (s.receptores.some((r) => !r.pesoPct)) {
        errores.push(`Segmento ${n}: con porcentaje cada receptor lleva peso`);
      } else {
        const suma = s.receptores.reduce(
          (t, r) => t + Math.round((r.pesoPct ?? 0) * 10_000),
          0,
        );
        if (suma !== 1_000_000) {
          errores.push(`Segmento ${n}: los porcentajes deben sumar 100`);
        }
      }
    } else {
      if (s.receptores.some((r) => r.costCenterId)) {
        errores.push(
          `Segmento ${n}: presupuesto, producción y horas solo reparten a obras`,
        );
      }
      if (s.receptores.some((r) => r.pesoPct)) {
        errores.push(`Segmento ${n}: el peso fijo solo va con porcentaje`);
      }
    }
  });
  return errores;
}

/**
 * Reglas de un ciclo recíproco (Fase 24, método iterativo):
 *  - por segmento: receptor no repetido, pesos que suman 100 con
 *    porcentaje y el resto de criterios solo a obras;
 *  - un centro emisor está en un único segmento;
 *  - un segmento no reparte a sus propios emisores (sí a los de otros
 *    segmentos: esa es la relación recíproca);
 *  - convergencia: desde cada segmento, siguiendo los centros receptores
 *    que a su vez emiten, se llega a un receptor final (obra o centro que
 *    no emite). Un bucle cerrado sin salida no converge nunca.
 */
export function erroresSegmentosReciprocos(
  segmentos: readonly SegmentoValidable[],
): string[] {
  const errores: string[] = [];
  const segmentoDe = new Map<string, number>();
  segmentos.forEach((s, i) => {
    for (const e of s.emisores) {
      const previo = segmentoDe.get(e);
      if (previo !== undefined && previo !== i + 1) {
        errores.push(
          `Segmento ${i + 1}: el centro emisor ya emite en el segmento ${previo}`,
        );
      } else segmentoDe.set(e, i + 1);
    }
  });
  segmentos.forEach((s, i) => {
    const n = i + 1;
    const ids = s.receptores.map((r) => r.projectId ?? r.costCenterId ?? '');
    if (new Set(ids).size !== ids.length) {
      errores.push(`Segmento ${n}: receptor repetido`);
    }
    if (
      s.receptores.some(
        (r) => r.costCenterId && s.emisores.includes(r.costCenterId),
      )
    ) {
      errores.push(`Segmento ${n}: no puede repartir a sus propios emisores`);
    }
    if (s.criterio === 'porcentaje') {
      if (s.receptores.some((r) => !r.pesoPct)) {
        errores.push(`Segmento ${n}: con porcentaje cada receptor lleva peso`);
      } else {
        const suma = s.receptores.reduce(
          (t, r) => t + Math.round((r.pesoPct ?? 0) * 10_000),
          0,
        );
        if (suma !== 1_000_000) {
          errores.push(`Segmento ${n}: los porcentajes deben sumar 100`);
        }
      }
    } else {
      if (s.receptores.some((r) => r.costCenterId)) {
        errores.push(
          `Segmento ${n}: presupuesto, producción y horas solo reparten a obras`,
        );
      }
      if (s.receptores.some((r) => r.pesoPct)) {
        errores.push(`Segmento ${n}: el peso fijo solo va con porcentaje`);
      }
    }
  });
  // Convergencia: punto fijo de los segmentos que «drenan» a un final.
  const drena = segmentos.map((s) =>
    s.receptores.some(
      (r) => r.projectId || (r.costCenterId && !segmentoDe.has(r.costCenterId)),
    ),
  );
  let cambio = true;
  while (cambio) {
    cambio = false;
    segmentos.forEach((s, i) => {
      if (drena[i]) return;
      const alcanza = s.receptores.some((r) => {
        const t = r.costCenterId ? segmentoDe.get(r.costCenterId) : undefined;
        return t !== undefined && drena[t - 1];
      });
      if (alcanza) {
        drena[i] = true;
        cambio = true;
      }
    });
  }
  drena.forEach((ok, i) => {
    if (!ok) {
      errores.push(
        `Segmento ${i + 1}: el coste no llega a ningún receptor final (bucle recíproco cerrado)`,
      );
    }
  });
  return errores;
}

export const segmentosCicloSchema = z
  .object({
    /** Segmentos adicionales (2…n); el 1 es el propio ciclo. Vacío = simple. */
    segmentos: z.array(segmentoRepartoSchema).max(20),
    /**
     * Ciclo recíproco (Fase 24): los segmentos se reparten entre sí y se
     * resuelven por iteración hasta converger al céntimo. Por defecto no.
     */
    reciproco: z.boolean().optional(),
    /** Máximo de iteraciones del método iterativo (1–1000, por defecto 200). */
    maxIteraciones: z.number().int().min(1).max(1000).optional(),
  })
  .superRefine((v, ctx) => {
    // En el esquema solo se validan los adicionales; el servicio vuelve a
    // validar con el ciclo como segmento 1 (convergencia incluida).
    const reglas = v.reciproco
      ? erroresSegmentosReciprocos(v.segmentos).filter(
          (m) => !m.includes('receptor final'),
        )
      : erroresSegmentosReparto(v.segmentos);
    for (const message of reglas) {
      ctx.addIssue({ code: 'custom', path: ['segmentos'], message });
    }
    if (v.reciproco && v.segmentos.length === 0) {
      ctx.addIssue({
        code: 'custom',
        path: ['segmentos'],
        message: 'Un ciclo recíproco necesita al menos un segmento adicional',
      });
    }
  });
export type SegmentosCicloInput = z.input<typeof segmentosCicloSchema>;

export interface SegmentoRepartoEntrada {
  seq: number;
  emisores: readonly string[];
  receptores: readonly ReceptorReparto[];
}

export interface LineaRepartoSegmento extends LineaRepartoCalculo {
  segmento: number;
}

export interface RepartoMultiSegmentoCalculo {
  lineas: LineaRepartoSegmento[];
  /** Suma de todas las líneas (lo que pasa por centros intermedios cuenta). */
  totalRepartido: number;
  /** Lo que acaba en obras. */
  imputadoObras: number;
  /** Lo que acaba en centros que no lo vuelven a repartir. */
  pendienteEnCentros: number;
  porSegmento: {
    seq: number;
    total: number;
    /** El segmento no tenía saldo que repartir (no genera líneas). */
    sinSaldo: boolean;
    cuotas: { clave: string; pct: number }[];
  }[];
  porEmisor: { centroId: string; importe: number }[];
  porReceptor: { clave: string; importe: number }[];
}

/**
 * Ejecuta los segmentos en orden: los emisores de cada uno reparten su saldo
 * inicial más lo recibido de segmentos anteriores de la misma ejecución
 * (por cuenta; en imputación, en la cuenta secundaria). Cada segmento usa
 * `repartoCiclo` (resto mayor), así que cada partida cuadra al céntimo y la
 * suma de lo imputado a obras más lo que queda en centros finales es el
 * saldo inicial de todos los emisores. Un segmento sin saldo no genera
 * líneas; uno con saldo y sin base lanza RangeError (`ALLOCATION_NO_BASE`).
 */
export function repartoMultiSegmento(p: {
  tipo: TipoCicloReparto;
  cuentaImputacion?: string | null;
  saldos: readonly EmisorReparto[];
  segmentos: readonly SegmentoRepartoEntrada[];
}): RepartoMultiSegmentoCalculo {
  const inicial = new Map(p.saldos.map((s) => [s.centroId, s.partidas]));
  const recibido = new Map<string, Map<string, bigint>>();
  const lineas: LineaRepartoSegmento[] = [];
  const porSegmento: RepartoMultiSegmentoCalculo['porSegmento'] = [];
  const porEmisor = new Map<string, bigint>();
  const porReceptor = new Map<string, bigint>();
  const emisoresTodos = new Set<string>();
  for (const seg of [...p.segmentos].sort((a, b) => a.seq - b.seq)) {
    for (const e of seg.emisores) emisoresTodos.add(e);
    const emisores: EmisorReparto[] = seg.emisores
      .map((centroId) => {
        const porCuenta = new Map<string, bigint>();
        for (const x of inicial.get(centroId) ?? []) {
          porCuenta.set(
            x.cuenta,
            (porCuenta.get(x.cuenta) ?? 0n) + toCents(x.importe),
          );
        }
        for (const [cuenta, v] of recibido.get(centroId) ?? []) {
          porCuenta.set(cuenta, (porCuenta.get(cuenta) ?? 0n) + v);
        }
        return {
          centroId,
          partidas: [...porCuenta]
            .filter(([, v]) => v !== 0n)
            .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
            .map(([cuenta, v]) => ({ cuenta, importe: fromCents(v) })),
        };
      })
      .filter((e) => e.partidas.length > 0);
    if (emisores.length === 0) {
      porSegmento.push({ seq: seg.seq, total: 0, sinSaldo: true, cuotas: [] });
      continue;
    }
    if (seg.receptores.every((r) => toCents(r.peso) === 0n)) {
      throw Object.assign(
        new RangeError(
          `Segmento ${seg.seq}: los receptores no tienen base de reparto`,
        ),
        { codigo: 'ALLOCATION_NO_BASE', segmento: seg.seq },
      );
    }
    const r = repartoCiclo({
      tipo: p.tipo,
      cuentaImputacion: p.cuentaImputacion,
      emisores,
      receptores: seg.receptores,
    });
    for (const l of r.lineas) {
      lineas.push({ ...l, segmento: seg.seq });
      const v = toCents(l.importe);
      porReceptor.set(l.receptor, (porReceptor.get(l.receptor) ?? 0n) + v);
      if (l.receptor.startsWith('centro:')) {
        const centro = l.receptor.slice('centro:'.length);
        const m = recibido.get(centro) ?? new Map<string, bigint>();
        m.set(l.cuenta, (m.get(l.cuenta) ?? 0n) + v);
        recibido.set(centro, m);
      }
    }
    for (const e of r.porEmisor) {
      porEmisor.set(
        e.centroId,
        (porEmisor.get(e.centroId) ?? 0n) + toCents(e.importe),
      );
    }
    porSegmento.push({
      seq: seg.seq,
      total: r.totalRepartido,
      sinSaldo: false,
      cuotas: r.cuotas,
    });
  }
  let obras = 0n;
  let centros = 0n;
  for (const [clave, v] of porReceptor) {
    if (clave.startsWith('obra:')) obras += v;
    else if (!emisoresTodos.has(clave.slice('centro:'.length))) centros += v;
  }
  return {
    lineas,
    totalRepartido: fromCents(sumCents(lineas.map((l) => toCents(l.importe)))),
    imputadoObras: fromCents(obras),
    pendienteEnCentros: fromCents(centros),
    porSegmento,
    porEmisor: [...porEmisor].map(([centroId, v]) => ({
      centroId,
      importe: fromCents(v),
    })),
    porReceptor: [...porReceptor].map(([clave, v]) => ({
      clave,
      importe: fromCents(v),
    })),
  };
}

/* ──────────────────── presupuesto por centro de coste ──────────────────── */

/** Mes 0 = importe anual del centro; 1–12 = importe del mes. */
export const presupuestoCentroCreateSchema = z.object({
  centroId: z.string().uuid(),
  ejercicio: z.number().int().min(2000).max(2100),
  mes: z.number().int().min(0).max(12),
  importe: z
    .number()
    .finite()
    .min(-999_999_999_999.99)
    .max(999_999_999_999.99)
    .refine(dosDecimales, 'Como máximo dos decimales'),
  notas: z.string().trim().max(240).nullish(),
});
export type PresupuestoCentroCreateInput = z.input<
  typeof presupuestoCentroCreateSchema
>;

export const presupuestoCentroUpdateSchema = z.object({
  importe: presupuestoCentroCreateSchema.shape.importe,
  notas: z.string().trim().max(240).nullish(),
});
export type PresupuestoCentroUpdateInput = z.input<
  typeof presupuestoCentroUpdateSchema
>;

export const presupuestoCentrosQuerySchema = z.object({
  ejercicio: z.coerce.number().int().min(2000).max(2100),
  mesHasta: z.coerce.number().int().min(1).max(12).default(12),
  centroId: z.string().uuid().optional(),
  /** % de consumo a partir del cual se avisa (por defecto 90). */
  umbralAlertaPct: z.coerce.number().min(1).max(100).default(90),
});
export type PresupuestoCentrosQuery = z.infer<
  typeof presupuestoCentrosQuerySchema
>;

export interface PresupuestoMensualCalculo {
  meses: number[];
  total: number;
  /**
   * Anual informado − suma de meses (≠ 0 si los meses explícitos superan el
   * anual o lo dejan sin repartir porque los 12 son explícitos).
   */
  descuadreAnual: number;
}

/**
 * Presupuesto mensual de un centro y ejercicio: los meses informados se
 * respetan; lo que queda del anual (anual − meses informados, si es ≥ 0) se
 * reparte a partes iguales entre los meses sin importe propio (resto mayor,
 * los céntimos sobrantes a los primeros meses).
 */
export function presupuestoMensual(e: {
  anual: Importe | null;
  mensual: readonly (Importe | null)[];
}): PresupuestoMensualCalculo {
  if (e.mensual.length !== 12) {
    throw new RangeError('El presupuesto mensual tiene 12 meses');
  }
  const meses: bigint[] = e.mensual.map((m) => (m === null ? 0n : toCents(m)));
  const libres = e.mensual
    .map((m, i) => (m === null ? i : -1))
    .filter((i) => i >= 0);
  const explicitos = sumCents(meses);
  let descuadre = 0n;
  if (e.anual !== null) {
    const resto = toCents(e.anual) - explicitos;
    if (resto >= 0n && libres.length > 0) {
      const cuotas = repartirCents(
        resto,
        libres.map(() => 1n),
      );
      libres.forEach((mes, k) => (meses[mes] = cuotas[k]));
    } else {
      descuadre = resto;
    }
  }
  return {
    meses: meses.map((m) => fromCents(m)),
    total: fromCents(sumCents(meses)),
    descuadreAnual: fromCents(descuadre),
  };
}

export const ESTADOS_PRESUPUESTO = [
  'sin_presupuesto',
  'dentro',
  'alerta',
  'excedido',
] as const;
export type EstadoPresupuesto = (typeof ESTADOS_PRESUPUESTO)[number];
export const ESTADO_PRESUPUESTO_LABELS: Record<EstadoPresupuesto, string> = {
  sin_presupuesto: 'Sin presupuesto',
  dentro: 'Dentro del presupuesto',
  alerta: 'Cerca del límite',
  excedido: 'Excedido',
};

export interface EvaluacionPresupuesto {
  presupuesto: number;
  real: number;
  /** real − presupuesto (positivo = gasto por encima). */
  desviacion: number;
  /** real / presupuesto en %, 2 decimales; null sin presupuesto. */
  consumoPct: number | null;
  estado: EstadoPresupuesto;
}

/** Real frente a presupuesto con su desviación y semáforo. */
export function evaluarPresupuesto(e: {
  presupuesto: Importe;
  real: Importe;
  umbralAlertaPct?: number;
}): EvaluacionPresupuesto {
  const pres = toCents(e.presupuesto);
  const real = toCents(e.real);
  const umbral = BigInt(Math.round((e.umbralAlertaPct ?? 90) * 100));
  if (pres <= 0n) {
    return {
      presupuesto: fromCents(pres),
      real: fromCents(real),
      desviacion: fromCents(real - pres),
      consumoPct: null,
      estado: 'sin_presupuesto',
    };
  }
  const consumo = mulDivRound(real, 10_000n, pres);
  return {
    presupuesto: fromCents(pres),
    real: fromCents(real),
    desviacion: fromCents(real - pres),
    consumoPct: Number(consumo) / 100,
    estado: real > pres ? 'excedido' : consumo >= umbral ? 'alerta' : 'dentro',
  };
}

/* ───────────────────────────── DTOs ───────────────────────────── */

export interface SegmentoRepartoDto {
  seq: number;
  nombre: string;
  criterio: CriterioReparto;
  emisores: { centroId: string; codigo: string; nombre: string }[];
  receptores: {
    tipo: 'obra' | 'centro';
    id: string;
    codigo: string;
    nombre: string;
    pesoPct: number | null;
  }[];
}

export interface ReimputacionFacturaDto {
  invoiceId: string;
  version: number;
  cambios: PlanReimputacion['cambios'];
  traslados: PlanReimputacion['traslados'];
  /** Asiento nuevo si la factura ya estaba contabilizada (storno + nuevo). */
  asientoId: string | null;
  asientoAnuladoId: string | null;
}

export interface PresupuestoCentroDto {
  id: string;
  centroId: string;
  ejercicio: number;
  mes: number;
  importe: number;
  notas: string | null;
  version: number;
}

export interface PresupuestoCentroRealDto extends EvaluacionPresupuesto {
  centroId: string;
  codigo: string;
  nombre: string;
  /** Presupuesto de los 12 meses. */
  presupuestoAnual: number;
  /** Repartido a obras y centros en el periodo (informativo). */
  repartido: number;
  descuadreAnual: number;
  meses: {
    mes: number;
    presupuesto: number;
    real: number;
    desviacion: number;
  }[];
}

export interface PresupuestoCentrosRealDto {
  ejercicio: number;
  mesHasta: number;
  umbralAlertaPct: number;
  centros: PresupuestoCentroRealDto[];
  totales: EvaluacionPresupuesto & { presupuestoAnual: number };
}
