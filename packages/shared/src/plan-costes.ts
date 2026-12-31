import { z } from 'zod';
import { mulDivRound, repartirCents, sumCents, toScaled } from './dinero';

/*
 * Opción 4 · Fase 41 — Plan de costes por centro y clase, con control
 * preventivo (SAP CO-OM KP06 con versiones / Oracle Budgetary Control).
 *
 * Funciones puras y deterministas en céntimos `bigint` (sin flotantes):
 *  - `repartirPlanMensual`: anual → 12 meses (lineal, estacional, manual).
 *  - `disponibleCentro`: plan − consumido (mayor) − comprometido (pedidos).
 *  - `evaluarControlPreventivo`: informar / avisar / bloquear (autorizable
 *    por `ROLES_APROBADOR`) antes de comprometer gasto.
 *  - `desviacionPlan`: plan frente a real hasta un mes, con semáforo.
 *  - `ratioComprasVentas`: objetivo de compras sobre ventas (≤ 82 %).
 *  - `evaluarCuentaCajon`: imputación a una cuenta «otros» (629…) por
 *    encima del umbral.
 * Los contratos HTTP llevan los importes como texto en céntimos.
 */

export const TIPOS_PLAN_COSTE = ['inicial', 'revisada', 'forecast'] as const;
export type TipoPlanCoste = (typeof TIPOS_PLAN_COSTE)[number];

export const ESTADOS_PLAN_COSTE = [
  'borrador',
  'aprobado',
  'sustituido',
] as const;
export type EstadoPlanCoste = (typeof ESTADOS_PLAN_COSTE)[number];

/** borrador → aprobado → sustituido (al aprobarse otra versión vigente). */
export const PLAN_COSTE_TRANSITIONS: Readonly<
  Record<EstadoPlanCoste, readonly EstadoPlanCoste[]>
> = {
  borrador: ['aprobado'],
  aprobado: ['sustituido'],
  sustituido: [],
};

export const METODOS_REPARTO_PLAN = ['lineal', 'estacional', 'manual'] as const;
export type MetodoRepartoPlan = (typeof METODOS_REPARTO_PLAN)[number];

export const NIVELES_CONTROL_PLAN = ['informar', 'avisar', 'bloquear'] as const;
export type NivelControlPlan = (typeof NIVELES_CONTROL_PLAN)[number];

export const TIPOS_REGLA_CONTROL_PLAN = [
  'presupuesto',
  'ratio_compras',
  'cuenta_cajon',
] as const;
export type TipoReglaControlPlan = (typeof TIPOS_REGLA_CONTROL_PLAN)[number];

/** Resultado de una comprobación, de menor a mayor gravedad. */
export const RESULTADOS_CONTROL_PLAN = [
  'sin_regla',
  'sin_plan',
  'ok',
  'informar',
  'avisar',
  'autorizado',
  'bloquear',
] as const;
export type ResultadoControlPlan = (typeof RESULTADOS_CONTROL_PLAN)[number];

export const SEMAFOROS_PLAN = ['verde', 'ambar', 'rojo'] as const;
export type SemaforoPlan = (typeof SEMAFOROS_PLAN)[number];

export const CODIGOS_ERROR_PLAN_COSTE = {
  excedido: 'COST_PLAN_EXCEEDED',
  noAprobado: 'COST_PLAN_NOT_APPROVED',
  noBorrador: 'COST_PLAN_NOT_DRAFT',
  noEncontrado: 'COST_PLAN_NOT_FOUND',
  vacio: 'COST_PLAN_EMPTY',
  lineasInvalidas: 'COST_PLAN_LINES_INVALID',
  baseInvalida: 'COST_PLAN_BASE_INVALID',
  cuentaCajon: 'COST_PLAN_CATCH_ALL_ACCOUNT',
  ratioCompras: 'COST_PLAN_PURCHASE_RATIO',
  reglaDuplicada: 'COST_CONTROL_RULE_DUPLICATE',
  reglaNoEncontrada: 'COST_CONTROL_RULE_NOT_FOUND',
} as const;

/** Errores que la API traduce a 409 (estado o unicidad); el resto, 422/404. */
export const CODIGOS_CONFLICTO_PLAN_COSTE: readonly string[] = [
  CODIGOS_ERROR_PLAN_COSTE.noAprobado,
  CODIGOS_ERROR_PLAN_COSTE.noBorrador,
  CODIGOS_ERROR_PLAN_COSTE.reglaDuplicada,
];

/** Objetivo de compras sobre ventas por defecto del programa (Anexo 6.1). */
export const OBJETIVO_COMPRAS_VENTAS_PCT = '82.00';

/** Umbral de consumo para el semáforo ámbar, por defecto. */
export const UMBRAL_AVISO_PLAN_PCT = 90;

export class ErrorPlanCoste extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly detalle?: Record<string, unknown>,
  ) {
    super(message);
    this.name = 'ErrorPlanCoste';
  }
}

const MESES = 12;
const BP = 10_000n;

const max0 = (v: bigint) => (v > 0n ? v : 0n);

/** Porcentaje (hasta 2 decimales) → puntos básicos (`82.5` → `8250n`). */
export function pctABp(pct: string | number): bigint {
  return toScaled(pct, 2);
}

/** `a / b` en puntos básicos con redondeo half-up; `null` si `b = 0`. */
export function cocienteBp(a: bigint, b: bigint): bigint | null {
  return b === 0n ? null : mulDivRound(a, BP, b);
}

/* ─────────────────────────── reparto mensual ─────────────────────────── */

/**
 * Reparte el importe anual de una línea del plan en 12 meses. La suma es
 * exactamente el anual (resto mayor de `repartirCents`; a igual resto, el
 * mes más temprano).
 *  - `lineal`: 12 partes iguales.
 *  - `estacional`: proporcional a 12 pesos enteros ≥ 0 (al menos uno > 0).
 *  - `manual`: los 12 importes dados; si llega el anual, debe cuadrar.
 */
export function repartirPlanMensual(e: {
  metodo: MetodoRepartoPlan;
  anual?: bigint | null;
  pesos?: readonly number[] | null;
  meses?: readonly bigint[] | null;
}): bigint[] {
  const invalida = (msg: string) =>
    new ErrorPlanCoste(CODIGOS_ERROR_PLAN_COSTE.lineasInvalidas, msg);
  if (e.metodo === 'manual') {
    if (!e.meses || e.meses.length !== MESES) {
      throw invalida('El reparto manual exige los 12 importes mensuales');
    }
    if (e.meses.some((m) => m < 0n)) {
      throw invalida('Los importes mensuales no pueden ser negativos');
    }
    const suma = sumCents(e.meses);
    if (e.anual !== undefined && e.anual !== null && e.anual !== suma) {
      throw invalida(
        `Los 12 meses suman ${suma} céntimos y el anual es ${e.anual}`,
      );
    }
    return [...e.meses];
  }
  if (e.anual === undefined || e.anual === null || e.anual < 0n) {
    throw invalida(`El reparto ${e.metodo} exige un importe anual ≥ 0`);
  }
  if (e.metodo === 'lineal') {
    return repartirCents(e.anual, Array<bigint>(MESES).fill(1n));
  }
  const pesos = e.pesos ?? [];
  if (
    pesos.length !== MESES ||
    pesos.some((p) => !Number.isSafeInteger(p) || p < 0) ||
    pesos.every((p) => p === 0)
  ) {
    throw invalida(
      'El reparto estacional exige 12 pesos enteros ≥ 0 y al menos uno positivo',
    );
  }
  return repartirCents(
    e.anual,
    pesos.map((p) => BigInt(p)),
  );
}

/* ───────────────────────── disponible y control ───────────────────────── */

export interface DisponibleCentro {
  plan: bigint;
  consumido: bigint;
  comprometido: bigint;
  /** plan − consumido − comprometido (negativo = ya excedido). */
  disponible: bigint;
}

export function disponibleCentro(e: {
  plan: bigint;
  consumido: bigint;
  comprometido: bigint;
}): DisponibleCentro {
  return {
    ...e,
    disponible: e.plan - e.consumido - e.comprometido,
  };
}

const GRAVEDAD: Readonly<Record<ResultadoControlPlan, number>> = {
  sin_regla: 0,
  sin_plan: 1,
  ok: 2,
  informar: 3,
  avisar: 4,
  autorizado: 5,
  bloquear: 6,
};

/** El resultado más grave de varias comprobaciones. */
export function combinarResultadosControl(
  resultados: readonly ResultadoControlPlan[],
): ResultadoControlPlan {
  return resultados.reduce<ResultadoControlPlan>(
    (peor, r) => (GRAVEDAD[r] > GRAVEDAD[peor] ? r : peor),
    'sin_regla',
  );
}

function resultadoPorNivel(
  nivel: NivelControlPlan,
  autorizar: boolean,
  puedeAutorizar: boolean,
): ResultadoControlPlan {
  if (nivel !== 'bloquear') return nivel;
  return autorizar && puedeAutorizar ? 'autorizado' : 'bloquear';
}

export interface EvaluacionControlPlan {
  resultado: ResultadoControlPlan;
  excede: boolean;
  plan: bigint;
  /** plan + tolerancia. */
  limite: bigint;
  consumido: bigint;
  comprometido: bigint;
  importe: bigint;
  /** consumido + comprometido + importe. */
  tras: bigint;
  exceso: bigint;
  disponibleAntes: bigint;
  disponibleTras: bigint;
  /** tras / plan en puntos básicos (null sin plan). */
  consumoBp: bigint | null;
  bloquea: boolean;
  avisa: boolean;
}

/**
 * Control preventivo de un gasto (`importe`) contra el plan del centro:
 * excede si consumido + comprometido + importe > plan × (1 + tolerancia).
 * Sin regla → `sin_regla`; sin exceso → `ok`; con exceso, el nivel de la
 * regla (bloquear pasa a `autorizado` si se pide autorizar y quien lo pide
 * puede). Un importe ≤ 0 (reducción) nunca excede.
 */
export function evaluarControlPreventivo(e: {
  importe: bigint;
  plan: bigint;
  consumido: bigint;
  comprometido: bigint;
  nivel: NivelControlPlan | null;
  toleranciaPct?: string | number;
  autorizar?: boolean;
  puedeAutorizar?: boolean;
}): EvaluacionControlPlan {
  const tolerancia = pctABp(e.toleranciaPct ?? 0);
  if (tolerancia < 0n || tolerancia > BP) {
    throw new ErrorPlanCoste(
      CODIGOS_ERROR_PLAN_COSTE.lineasInvalidas,
      'La tolerancia debe estar entre 0 y 100 %',
    );
  }
  const limite = e.plan + mulDivRound(e.plan, tolerancia, BP);
  const tras = e.consumido + e.comprometido + e.importe;
  const exceso = e.importe > 0n ? max0(tras - limite) : 0n;
  const excede = exceso > 0n;
  const resultado: ResultadoControlPlan =
    e.nivel === null
      ? 'sin_regla'
      : !excede
        ? 'ok'
        : resultadoPorNivel(
            e.nivel,
            e.autorizar ?? false,
            e.puedeAutorizar ?? false,
          );
  return {
    resultado,
    excede,
    plan: e.plan,
    limite,
    consumido: e.consumido,
    comprometido: e.comprometido,
    importe: e.importe,
    tras,
    exceso,
    disponibleAntes: limite - e.consumido - e.comprometido,
    disponibleTras: limite - tras,
    consumoBp: cocienteBp(tras, e.plan),
    bloquea: resultado === 'bloquear',
    avisa: resultado === 'avisar' || resultado === 'autorizado',
  };
}

/* ───────────────────────── cuentas «cajón» ───────────────────────── */

export interface ReglaCuentaCajon {
  id?: string;
  prefijo: string;
  umbral: bigint;
  nivel: NivelControlPlan;
}

export interface EvaluacionCuentaCajon {
  resultado: ResultadoControlPlan;
  prefijo: string | null;
  umbral: bigint | null;
  importe: bigint;
  exceso: bigint;
  reglaId: string | null;
  bloquea: boolean;
  avisa: boolean;
}

/**
 * Imputación a una cuenta «cajón» (otros servicios, 629…): aplica la regla
 * de prefijo más largo que case con la cuenta; si el importe supera el
 * umbral, el nivel de la regla (hay que desglosar en una subcuenta propia).
 */
export function evaluarCuentaCajon(e: {
  cuenta: string;
  importe: bigint;
  reglas: readonly ReglaCuentaCajon[];
  autorizar?: boolean;
  puedeAutorizar?: boolean;
}): EvaluacionCuentaCajon {
  const regla = [...e.reglas]
    .filter((r) => e.cuenta.startsWith(r.prefijo))
    .sort((a, b) => b.prefijo.length - a.prefijo.length)[0];
  if (!regla) {
    return {
      resultado: 'sin_regla',
      prefijo: null,
      umbral: null,
      importe: e.importe,
      exceso: 0n,
      reglaId: null,
      bloquea: false,
      avisa: false,
    };
  }
  const exceso = max0(e.importe - regla.umbral);
  const resultado: ResultadoControlPlan =
    exceso > 0n
      ? resultadoPorNivel(
          regla.nivel,
          e.autorizar ?? false,
          e.puedeAutorizar ?? false,
        )
      : 'ok';
  return {
    resultado,
    prefijo: regla.prefijo,
    umbral: regla.umbral,
    importe: e.importe,
    exceso,
    reglaId: regla.id ?? null,
    bloquea: resultado === 'bloquear',
    avisa: resultado === 'avisar' || resultado === 'autorizado',
  };
}

/* ───────────────────── ratio de compras sobre ventas ───────────────────── */

export interface RatioComprasVentas {
  compras: bigint;
  ventas: bigint;
  objetivoBp: bigint;
  /** compras / ventas en puntos básicos (null sin ventas). */
  ratioBp: bigint | null;
  cumple: boolean;
  /** Compras por encima del objetivo: compras − ventas × objetivo. */
  exceso: bigint;
}

/**
 * Objetivo de compras sobre ventas (≤ 82 % por defecto). Sin ventas, solo
 * cumple si tampoco hay compras. La comparación es exacta (sin redondeo):
 * compras × 10 000 ≤ ventas × objetivo(bp).
 */
export function ratioComprasVentas(e: {
  compras: bigint;
  ventas: bigint;
  objetivoPct?: string | number;
  /** Objetivo ya en puntos básicos (prevalece sobre `objetivoPct`). */
  objetivoBp?: bigint;
}): RatioComprasVentas {
  const objetivoBp =
    e.objetivoBp ?? pctABp(e.objetivoPct ?? OBJETIVO_COMPRAS_VENTAS_PCT);
  const permitido = mulDivRound(e.ventas, objetivoBp, BP);
  return {
    compras: e.compras,
    ventas: e.ventas,
    objetivoBp,
    ratioBp: e.ventas > 0n ? cocienteBp(e.compras, e.ventas) : null,
    cumple:
      e.ventas > 0n ? e.compras * BP <= e.ventas * objetivoBp : e.compras <= 0n,
    exceso: max0(e.compras - (e.ventas > 0n ? permitido : 0n)),
  };
}

/* ───────────────────────── desviación y semáforo ───────────────────────── */

export interface DesviacionPlan {
  mesHasta: number;
  planAnual: bigint;
  planHasta: bigint;
  realHasta: bigint;
  /** real − plan (positivo = sobrecoste). */
  desviacion: bigint;
  desviacionBp: bigint | null;
  consumoBp: bigint | null;
  semaforo: SemaforoPlan;
  meses: { mes: number; plan: bigint; real: bigint; desviacion: bigint }[];
}

/**
 * Plan frente a real de enero a `mesHasta`. Semáforo: verde si el consumo
 * (real / plan) ≤ umbral de aviso; ámbar hasta el 100 %; rojo por encima.
 * Sin plan: rojo si hay real, verde si no.
 */
export function desviacionPlan(e: {
  plan: readonly bigint[];
  real: readonly bigint[];
  mesHasta: number;
  umbralAvisoPct?: string | number;
}): DesviacionPlan {
  if (
    e.plan.length !== MESES ||
    e.real.length !== MESES ||
    !Number.isInteger(e.mesHasta) ||
    e.mesHasta < 1 ||
    e.mesHasta > MESES
  ) {
    throw new ErrorPlanCoste(
      CODIGOS_ERROR_PLAN_COSTE.lineasInvalidas,
      'La desviación exige 12 meses de plan y de real y un mes entre 1 y 12',
    );
  }
  const planHasta = sumCents(e.plan.slice(0, e.mesHasta));
  const realHasta = sumCents(e.real.slice(0, e.mesHasta));
  const umbral = pctABp(e.umbralAvisoPct ?? UMBRAL_AVISO_PLAN_PCT);
  let semaforo: SemaforoPlan;
  if (planHasta <= 0n) semaforo = realHasta > 0n ? 'rojo' : 'verde';
  else if (realHasta * BP <= planHasta * umbral) semaforo = 'verde';
  else if (realHasta <= planHasta) semaforo = 'ambar';
  else semaforo = 'rojo';
  return {
    mesHasta: e.mesHasta,
    planAnual: sumCents(e.plan),
    planHasta,
    realHasta,
    desviacion: realHasta - planHasta,
    desviacionBp: cocienteBp(realHasta - planHasta, planHasta),
    consumoBp: cocienteBp(realHasta, planHasta),
    semaforo,
    meses: e.plan.slice(0, e.mesHasta).map((p, i) => ({
      mes: i + 1,
      plan: p,
      real: e.real[i],
      desviacion: e.real[i] - p,
    })),
  };
}

/**
 * Real por clase de coste: cada cuenta cae en la clase del plan de prefijo
 * más largo; las que no casan con ninguna van a la clase `''` (real sin
 * plan del centro). Devuelve 12 meses por clase.
 */
export function asignarRealAClases(
  clases: readonly string[],
  realPorCuenta: readonly { cuenta: string; meses: readonly bigint[] }[],
): Map<string, bigint[]> {
  const ordenadas = [...new Set(clases)].sort((a, b) => b.length - a.length);
  const out = new Map<string, bigint[]>();
  for (const c of [...ordenadas, '']) out.set(c, Array<bigint>(MESES).fill(0n));
  for (const r of realPorCuenta) {
    const clase = ordenadas.find((c) => r.cuenta.startsWith(c)) ?? '';
    const serie = out.get(clase)!;
    for (let i = 0; i < MESES; i++) serie[i] += r.meses[i] ?? 0n;
  }
  return out;
}

/** Comparación entre dos versiones del plan por centro y clase (anual). */
export function compararVersionesPlan(
  a: readonly { centroId: string; clase: string; importe: bigint }[],
  b: readonly { centroId: string; clase: string; importe: bigint }[],
): {
  filas: {
    centroId: string;
    clase: string;
    importeA: bigint;
    importeB: bigint;
    diferencia: bigint;
  }[];
  totalA: bigint;
  totalB: bigint;
  diferencia: bigint;
} {
  const m = new Map<string, { a: bigint; b: bigint }>();
  const k = (x: { centroId: string; clase: string }) =>
    `${x.centroId}|${x.clase}`;
  for (const x of a) {
    const v = m.get(k(x)) ?? { a: 0n, b: 0n };
    v.a += x.importe;
    m.set(k(x), v);
  }
  for (const x of b) {
    const v = m.get(k(x)) ?? { a: 0n, b: 0n };
    v.b += x.importe;
    m.set(k(x), v);
  }
  const filas = [...m.entries()]
    .sort(([x], [y]) => (x < y ? -1 : x > y ? 1 : 0))
    .map(([clave, v]) => {
      const [centroId, clase] = clave.split('|');
      return {
        centroId,
        clase,
        importeA: v.a,
        importeB: v.b,
        diferencia: v.b - v.a,
      };
    });
  const totalA = sumCents(filas.map((f) => f.importeA));
  const totalB = sumCents(filas.map((f) => f.importeB));
  return { filas, totalA, totalB, diferencia: totalB - totalA };
}

/* ───────────────────────────── contratos Zod ───────────────────────────── */

/** Céntimos ≥ 0 como texto (máx. 16 cifras). */
export const centimosPlanSchema = z
  .string()
  .regex(/^(0|[1-9]\d{0,15})$/, 'Importe en céntimos: entero ≥ 0 como texto');
/** Céntimos con signo como texto (DTO de salida). */
export const centimosConSignoPlanSchema = z
  .string()
  .regex(/^-?(0|[1-9]\d{0,17})$/);
const pctSchema = z
  .string()
  .regex(/^\d{1,3}(\.\d{1,2})?$/, 'Porcentaje con hasta 2 decimales');
const claseSchema = z
  .string()
  .regex(/^6[0-9]{0,9}$/, 'Clase de coste: prefijo de cuenta 6…');
const fechaSchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Fecha AAAA-MM-DD');
const versionSchema = z.number().int().positive();

export const planCosteCreateSchema = z
  .object({
    ejercicio: z.number().int().min(2000).max(2100),
    tipo: z.enum(TIPOS_PLAN_COSTE).default('inicial'),
    nombre: z.string().trim().min(1).max(160),
    basePlanId: z.string().uuid().optional(),
    notas: z.string().trim().max(500).nullish(),
  })
  .strict()
  .refine((d) => d.tipo === 'inicial' || d.basePlanId !== undefined, {
    message: 'Una versión revisada o forecast parte de un plan base',
    path: ['basePlanId'],
  });
export type PlanCosteCreateInput = z.input<typeof planCosteCreateSchema>;

export const planCosteLineaInputSchema = z
  .object({
    centroId: z.string().uuid(),
    clase: claseSchema,
    metodo: z.enum(METODOS_REPARTO_PLAN),
    anualCentimos: centimosPlanSchema.optional(),
    pesos: z
      .array(z.number().int().min(0).max(1_000_000))
      .length(12)
      .optional(),
    mesesCentimos: z.array(centimosPlanSchema).length(12).optional(),
  })
  .strict()
  .superRefine((l, ctx) => {
    if (l.metodo === 'manual' && !l.mesesCentimos) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'El reparto manual exige mesesCentimos (12)',
        path: ['mesesCentimos'],
      });
    }
    if (l.metodo !== 'manual' && l.anualCentimos === undefined) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: `El reparto ${l.metodo} exige anualCentimos`,
        path: ['anualCentimos'],
      });
    }
    if (l.metodo === 'estacional' && !l.pesos) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'El reparto estacional exige 12 pesos',
        path: ['pesos'],
      });
    }
  });
export type PlanCosteLineaInput = z.infer<typeof planCosteLineaInputSchema>;

export const planCosteLineasSchema = z
  .object({ lineas: z.array(planCosteLineaInputSchema).max(2000) })
  .strict()
  .superRefine((d, ctx) => {
    const vistos = new Set<string>();
    d.lineas.forEach((l, i) => {
      const k = `${l.centroId}|${l.clase}`;
      if (vistos.has(k)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: `Centro y clase ${l.clase} repetidos`,
          path: ['lineas', i],
        });
      }
      vistos.add(k);
    });
  });
export type PlanCosteLineasInput = z.infer<typeof planCosteLineasSchema>;

export const planCosteListQuerySchema = z
  .object({
    ejercicio: z.coerce.number().int().min(2000).max(2100).optional(),
    estado: z.enum(ESTADOS_PLAN_COSTE).optional(),
  })
  .strict();
export type PlanCosteListQuery = z.infer<typeof planCosteListQuerySchema>;

export const planCosteSeguimientoQuerySchema = z
  .object({
    mes: z.coerce.number().int().min(1).max(12),
    umbralAvisoPct: z.coerce.number().int().min(1).max(100).default(90),
  })
  .strict();
export type PlanCosteSeguimientoQuery = z.infer<
  typeof planCosteSeguimientoQuerySchema
>;

export const planCosteComparacionQuerySchema = z
  .object({ con: z.string().uuid() })
  .strict();

export const reglaControlPlanCreateSchema = z
  .object({
    tipo: z.enum(TIPOS_REGLA_CONTROL_PLAN),
    nivel: z.enum(NIVELES_CONTROL_PLAN),
    centroId: z.string().uuid().optional(),
    obraId: z.string().uuid().optional(),
    clase: claseSchema.optional(),
    umbralPct: pctSchema.optional(),
    umbralCentimos: centimosPlanSchema.optional(),
    notas: z.string().trim().max(240).nullish(),
  })
  .strict()
  .superRefine((r, ctx) => {
    const err = (message: string, path: string) =>
      ctx.addIssue({ code: z.ZodIssueCode.custom, message, path: [path] });
    const pct = r.umbralPct === undefined ? null : pctABp(r.umbralPct);
    if (r.tipo === 'presupuesto') {
      if (r.obraId || r.clase || r.umbralCentimos !== undefined)
        err('La regla de presupuesto solo admite centro y tolerancia', 'tipo');
      if (pct === null || pct > BP)
        err('Tolerancia (umbralPct) entre 0 y 100', 'umbralPct');
    }
    if (r.tipo === 'ratio_compras') {
      if (r.centroId || r.clase || r.umbralCentimos !== undefined)
        err('La regla de ratio solo admite obra y objetivo', 'tipo');
      if (pct === null || pct <= 0n || pct > BP)
        err('Objetivo (umbralPct) entre 0,01 y 100', 'umbralPct');
      if (r.nivel === 'bloquear')
        err('El ratio de compras solo informa o avisa', 'nivel');
    }
    if (r.tipo === 'cuenta_cajon') {
      if (r.centroId || r.obraId || r.umbralPct !== undefined)
        err('La regla de cuenta cajón solo admite clase y umbral', 'tipo');
      if (!r.clase) err('Falta la cuenta cajón (clase)', 'clase');
      if (r.umbralCentimos === undefined)
        err('Falta el umbral en céntimos', 'umbralCentimos');
    }
  });
export type ReglaControlPlanCreateInput = z.infer<
  typeof reglaControlPlanCreateSchema
>;

export const reglaControlPlanUpdateSchema = z
  .object({
    nivel: z.enum(NIVELES_CONTROL_PLAN).optional(),
    umbralPct: pctSchema.optional(),
    umbralCentimos: centimosPlanSchema.optional(),
    activa: z.boolean().optional(),
    notas: z.string().trim().max(240).nullish(),
  })
  .strict()
  .refine((d) => Object.keys(d).length > 0, 'Nada que cambiar');
export type ReglaControlPlanUpdateInput = z.infer<
  typeof reglaControlPlanUpdateSchema
>;

export const controlPreventivoPlanSchema = z
  .object({
    fecha: fechaSchema,
    importeCentimos: centimosPlanSchema,
    centroId: z.string().uuid().optional(),
    obraId: z.string().uuid().optional(),
    cuenta: z
      .string()
      .regex(/^6[0-9]{0,11}$/)
      .optional(),
    autorizar: z.boolean().optional(),
  })
  .strict()
  .refine((d) => d.centroId !== undefined || d.obraId !== undefined, {
    message: 'Indica el centro o la obra',
    path: ['centroId'],
  });
export type ControlPreventivoPlanInput = z.infer<
  typeof controlPreventivoPlanSchema
>;

/* DTO de salida (importes en céntimos como texto). */

export const planCosteLineaDtoSchema = z.object({
  centroId: z.string().uuid(),
  clase: z.string(),
  metodo: z.enum(METODOS_REPARTO_PLAN),
  anualCentimos: centimosPlanSchema,
  mesesCentimos: z.array(centimosPlanSchema).length(12),
});
export type PlanCosteLineaDto = z.infer<typeof planCosteLineaDtoSchema>;

export const planCosteDtoSchema = z.object({
  id: z.string().uuid(),
  ejercicio: z.number().int(),
  tipo: z.enum(TIPOS_PLAN_COSTE),
  estado: z.enum(ESTADOS_PLAN_COSTE),
  nombre: z.string(),
  basePlanId: z.string().uuid().nullable(),
  notas: z.string().nullable(),
  totalCentimos: centimosPlanSchema,
  creadoPor: z.string().uuid(),
  aprobadoPor: z.string().uuid().nullable(),
  aprobadoEn: z.string().nullable(),
  sustituidoEn: z.string().nullable(),
  version: versionSchema,
  lineas: z.array(planCosteLineaDtoSchema).optional(),
});
export type PlanCosteDto = z.infer<typeof planCosteDtoSchema>;

export const reglaControlPlanDtoSchema = z.object({
  id: z.string().uuid(),
  tipo: z.enum(TIPOS_REGLA_CONTROL_PLAN),
  nivel: z.enum(NIVELES_CONTROL_PLAN),
  centroId: z.string().uuid().nullable(),
  obraId: z.string().uuid().nullable(),
  clase: z.string().nullable(),
  umbralPct: z.string().nullable(),
  umbralCentimos: centimosPlanSchema.nullable(),
  activa: z.boolean(),
  notas: z.string().nullable(),
  version: versionSchema,
});
export type ReglaControlPlanDto = z.infer<typeof reglaControlPlanDtoSchema>;

const semaforoSchema = z.enum(SEMAFOROS_PLAN);
const bpSchema = z
  .string()
  .regex(/^-?\d+$/)
  .nullable();

export const seguimientoClaseDtoSchema = z.object({
  clase: z.string(),
  planAnualCentimos: centimosPlanSchema,
  planHastaCentimos: centimosPlanSchema,
  realHastaCentimos: centimosConSignoPlanSchema,
  desviacionCentimos: centimosConSignoPlanSchema,
  consumoBp: bpSchema,
  semaforo: semaforoSchema,
});

export const seguimientoCentroDtoSchema = z.object({
  centroId: z.string().uuid(),
  codigo: z.string(),
  nombre: z.string(),
  obraId: z.string().uuid().nullable(),
  planAnualCentimos: centimosPlanSchema,
  planHastaCentimos: centimosPlanSchema,
  realHastaCentimos: centimosConSignoPlanSchema,
  realAnualCentimos: centimosConSignoPlanSchema,
  comprometidoCentimos: centimosConSignoPlanSchema,
  disponibleAnualCentimos: centimosConSignoPlanSchema,
  desviacionCentimos: centimosConSignoPlanSchema,
  consumoBp: bpSchema,
  semaforo: semaforoSchema,
  clases: z.array(seguimientoClaseDtoSchema),
});

export const ratioComprasDtoSchema = z.object({
  obraId: z.string().uuid().nullable(),
  codigo: z.string().nullable(),
  objetivoBp: z.string(),
  comprasCentimos: centimosConSignoPlanSchema,
  ventasCentimos: centimosConSignoPlanSchema,
  ratioBp: bpSchema,
  cumple: z.boolean(),
  excesoCentimos: centimosPlanSchema,
  nivel: z.enum(NIVELES_CONTROL_PLAN).nullable(),
});
export type RatioComprasDto = z.infer<typeof ratioComprasDtoSchema>;

export const seguimientoPlanCosteDtoSchema = z.object({
  planId: z.string().uuid(),
  ejercicio: z.number().int(),
  mes: z.number().int().min(1).max(12),
  estado: z.enum(ESTADOS_PLAN_COSTE),
  version: versionSchema,
  centros: z.array(seguimientoCentroDtoSchema),
  totales: z.object({
    planAnualCentimos: centimosPlanSchema,
    planHastaCentimos: centimosPlanSchema,
    realHastaCentimos: centimosConSignoPlanSchema,
    comprometidoCentimos: centimosConSignoPlanSchema,
    disponibleAnualCentimos: centimosConSignoPlanSchema,
  }),
  ratioCompras: z.object({
    agregado: ratioComprasDtoSchema,
    obras: z.array(ratioComprasDtoSchema),
  }),
});
export type SeguimientoPlanCosteDto = z.infer<
  typeof seguimientoPlanCosteDtoSchema
>;

export const controlPreventivoPlanDtoSchema = z.object({
  resultado: z.enum(RESULTADOS_CONTROL_PLAN),
  bloquea: z.boolean(),
  avisa: z.boolean(),
  planId: z.string().uuid().nullable(),
  centroId: z.string().uuid().nullable(),
  presupuesto: z
    .object({
      resultado: z.enum(RESULTADOS_CONTROL_PLAN),
      nivel: z.enum(NIVELES_CONTROL_PLAN).nullable(),
      planCentimos: centimosPlanSchema,
      limiteCentimos: centimosPlanSchema,
      consumidoCentimos: centimosConSignoPlanSchema,
      comprometidoCentimos: centimosConSignoPlanSchema,
      importeCentimos: centimosPlanSchema,
      excesoCentimos: centimosPlanSchema,
      disponibleAntesCentimos: centimosConSignoPlanSchema,
      disponibleTrasCentimos: centimosConSignoPlanSchema,
    })
    .nullable(),
  cuentaCajon: z
    .object({
      resultado: z.enum(RESULTADOS_CONTROL_PLAN),
      prefijo: z.string().nullable(),
      umbralCentimos: centimosPlanSchema.nullable(),
      excesoCentimos: centimosPlanSchema,
    })
    .nullable(),
  ratioCompras: ratioComprasDtoSchema.nullable(),
  codigos: z.array(z.string()),
});
export type ControlPreventivoPlanDto = z.infer<
  typeof controlPreventivoPlanDtoSchema
>;

export const comparacionPlanesDtoSchema = z.object({
  planAId: z.string().uuid(),
  planBId: z.string().uuid(),
  filas: z.array(
    z.object({
      centroId: z.string().uuid(),
      clase: z.string(),
      importeACentimos: centimosPlanSchema,
      importeBCentimos: centimosPlanSchema,
      diferenciaCentimos: centimosConSignoPlanSchema,
    }),
  ),
  totalACentimos: centimosPlanSchema,
  totalBCentimos: centimosPlanSchema,
  diferenciaCentimos: centimosConSignoPlanSchema,
});
export type ComparacionPlanesDto = z.infer<typeof comparacionPlanesDtoSchema>;
