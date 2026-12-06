import { z } from 'zod';
import { mulDivRound, repartirCents, sumCents, toScaled } from './dinero';

export const coPaPeriodoSchema = z
  .string()
  .regex(/^[1-9]\d{3}-(0[1-9]|1[0-2])$/);
export const CO_PA_DIMENSIONES = [
  'sociedad',
  'obra',
  'capitulo',
  'partida',
  'tipoContrato',
  'cliente',
  'centroCoste',
] as const;
export type DimensionCoPa = (typeof CO_PA_DIMENSIONES)[number];

export const coPaCuboQuerySchema = z
  .object({
    periodo: coPaPeriodoSchema,
    obraId: z.string().uuid().optional(),
    por: z
      .string()
      .default('obra')
      .transform((v) => v.split(','))
      .pipe(
        z
          .array(z.enum(CO_PA_DIMENSIONES))
          .min(1)
          .max(CO_PA_DIMENSIONES.length)
          .refine((v) => new Set(v).size === v.length),
      ),
  })
  .strict();

export const coPaConciliacionSchema = z
  .object({ periodo: coPaPeriodoSchema })
  .strict();
export const ABC_DRIVERS = [
  'HORAS_MAQUINA',
  'HORAS_HOMBRE',
  'SUPERFICIE_VOLUMEN',
  'CERTIFICACION',
  'COSTE_DIRECTO',
] as const;

const abcDestinoSchema = z
  .object({
    tipo: z.enum(['obra', 'centro']),
    id: z
      .string()
      .uuid()
      .transform((v) => v.toLowerCase()),
  })
  .strict();
export type DestinoAbc = z.output<typeof abcDestinoSchema>;
export const claveDestinoAbc = (d: DestinoAbc) => `${d.tipo}:${d.id}`;

const abcDriverSchema = z
  .object({
    driver: z.enum(ABC_DRIVERS),
    puntosBase: z.number().int().min(1).max(10_000),
    bases: z
      .array(
        abcDestinoSchema.extend({
          base: z
            .string()
            .regex(/^(0|[1-9]\d{0,14})(\.\d{1,4})?$/)
            .refine(
              (v) => /[1-9]/.test(v),
              'La base de reparto debe ser positiva',
            ),
        }),
      )
      .min(1)
      .max(50)
      .refine(
        (v) => new Set(v.map(claveDestinoAbc)).size === v.length,
        'Cada destino debe aparecer una sola vez por driver',
      ),
  })
  .strict();

export const abcSimularSchema = z
  .object({
    periodo: coPaPeriodoSchema,
    sourceLineId: z.string().uuid(),
    drivers: z.array(abcDriverSchema).min(1).max(ABC_DRIVERS.length),
  })
  .strict()
  .superRefine(({ drivers }, ctx) => {
    if (
      new Set(drivers.map((d) => d.driver)).size !== drivers.length ||
      drivers.reduce((total, d) => total + d.puntosBase, 0) !== 10_000
    ) {
      ctx.addIssue({
        code: 'custom',
        path: ['drivers'],
        message: 'Drivers únicos con 10.000 puntos base en total',
      });
    }
  });

export const abcRevertirSchema = z
  .object({ motivo: z.string().trim().min(3).max(160) })
  .strict();
export const abcResultadoSchema = z.array(
  abcDestinoSchema.extend({
    driver: z.enum(ABC_DRIVERS),
    importeCentimos: z.string().regex(/^\d+$/),
  }),
);

export type AbcSimularInput = z.input<typeof abcSimularSchema>;
export type EstadoAbc = 'simulado' | 'contabilizado' | 'revertido';

export interface AbcRunDto {
  id: string;
  companyId: string;
  sourceLineId: string;
  period: string;
  status: EstadoAbc;
  version: number;
  sourceCents: string;
  input: z.output<typeof abcSimularSchema>;
  result: z.output<typeof abcResultadoSchema>;
  journalEntryId: string | null;
  reversalEntryId: string | null;
  createdBy: string;
  createdAt: string;
  updatedAt: string;
}

function ordenarTexto(a: string, b: string): number {
  return a < b ? -1 : a === b ? 0 : 1;
}

/** Reparte primero la bolsa entre drivers y luego cada cuota entre destinos. */
export function repartirAbc(
  total: bigint,
  drivers: readonly z.output<typeof abcDriverSchema>[],
) {
  const orden = [...drivers].sort((a, b) => ordenarTexto(a.driver, b.driver));
  const pesos = orden.map((d) => BigInt(d.puntosBase));
  if (
    total <= 0n ||
    pesos.some((p) => p <= 0n) ||
    sumCents(pesos) !== 10_000n ||
    new Set(orden.map((d) => d.driver)).size !== orden.length
  ) {
    throw new RangeError('Importe y ponderaciones ABC no válidos');
  }
  const cuotas = repartirCents(total, pesos);
  return orden.flatMap((d, i) => {
    const bases = [...d.bases].sort((a, b) =>
      ordenarTexto(claveDestinoAbc(a), claveDestinoAbc(b)),
    );
    const pesosDestino = bases.map((b) => toScaled(b.base, 4));
    if (
      !bases.length ||
      pesosDestino.some((peso) => peso <= 0n) ||
      new Set(bases.map(claveDestinoAbc)).size !== bases.length
    ) {
      throw new RangeError('Bases ABC no válidas');
    }
    return repartirCents(cuotas[i], pesosDestino).map((importeCentimos, j) => ({
      driver: d.driver,
      tipo: bases[j].tipo,
      id: bases[j].id,
      importeCentimos,
    }));
  });
}

export const CORTES_CO_PA = ['previsto', 'curso', 'realizado', 'caja'] as const;
export type CorteCoPa = (typeof CORTES_CO_PA)[number];
type ImporteCoPa = { ingresos: bigint; costes: bigint };
type MargenCoPaDto = { ingresos: string; costes: string; margen: string };

export type CuboCoPaQuery = z.output<typeof coPaCuboQuerySchema>;
export interface CuboCoPaDto {
  companyId: string;
  periodo: string;
  por: DimensionCoPa[];
  unidad: 'centimos';
  filas: (Record<CorteCoPa, MargenCoPaDto> & {
    dimensiones: Partial<Record<DimensionCoPa, string | null>>;
    curso: MargenCoPaDto & { wip: string };
  })[];
}
const cero = (): ImporteCoPa => ({ ingresos: 0n, costes: 0n });
const margen = (v: ImporteCoPa) => ({ ...v, margen: v.ingresos - v.costes });

export type HechoCoPa = ImporteCoPa & {
  dimensiones: Record<DimensionCoPa, string | null>;
  corte: CorteCoPa;
  wip?: bigint;
};

export function cuboMargenCoPa(
  hechos: readonly HechoCoPa[],
  por: readonly DimensionCoPa[],
) {
  const grupos = new Map<
    string,
    {
      dimensiones: Partial<HechoCoPa['dimensiones']>;
      importes: Record<CorteCoPa, ImporteCoPa>;
      wip: bigint;
    }
  >();
  for (const hecho of hechos) {
    const clave = JSON.stringify(por.map((d) => hecho.dimensiones[d]));
    const fila = grupos.get(clave) ?? {
      dimensiones: Object.fromEntries(
        por.map((d) => [d, hecho.dimensiones[d]]),
      ),
      importes: {
        previsto: cero(),
        curso: cero(),
        realizado: cero(),
        caja: cero(),
      },
      wip: 0n,
    };
    fila.importes[hecho.corte].ingresos += hecho.ingresos;
    fila.importes[hecho.corte].costes += hecho.costes;
    fila.wip += hecho.wip ?? 0n;
    grupos.set(clave, fila);
  }
  return [...grupos]
    .sort(([a], [b]) => ordenarTexto(a, b))
    .map(([, f]) => ({
      dimensiones: f.dimensiones,
      previsto: margen(f.importes.previsto),
      curso: { ...margen(f.importes.curso), wip: f.wip },
      realizado: margen(f.importes.realizado),
      caja: margen(f.importes.caja),
    }));
}

/** Convierte liquidación bruta en base sin IVA y asigna el resto por línea. */
export function basesCobradas(
  bruto: bigint,
  liquidado: bigint,
  bases: readonly bigint[],
) {
  if (bruto === 0n || liquidado === 0n) return bases.map(() => 0n);
  const base = sumCents(bases);
  const neto =
    bruto < 0n
      ? mulDivRound(-base, liquidado, -bruto)
      : mulDivRound(base, liquidado, bruto);
  return repartirCents(neto, bases);
}

export function conciliarMargenCoPa(p: {
  analitico: ImporteCoPa;
  wipInicial: bigint;
  wipFinal: bigint;
  wipMayor: bigint;
  wipEnPyg: bigint;
  grupo6: bigint;
  grupo7: bigint;
}) {
  const variacionWip = p.wipFinal - p.wipInicial;
  const esperado = p.analitico.ingresos - p.analitico.costes + variacionWip;
  const resultadoPyg = p.grupo7 - p.grupo6;
  const diferencias = {
    ingresos: p.grupo7 - p.wipEnPyg - p.analitico.ingresos,
    costes: p.grupo6 - p.analitico.costes,
    variacionWip: p.wipEnPyg - variacionWip,
    saldoWip: p.wipMayor - p.wipFinal,
    margen: resultadoPyg - esperado,
  };
  return {
    ...p,
    variacionWip,
    esperado,
    resultadoPyg,
    diferencias,
    cuadra: Object.values(diferencias).every((v) => v === 0n),
  };
}

type CentimosDto<T> = {
  [K in keyof T]: T[K] extends bigint
    ? string
    : T[K] extends object
      ? CentimosDto<T[K]>
      : T[K];
};

export interface ConciliacionCoPaDto {
  id: string;
  companyId: string;
  period: string;
  result: CentimosDto<ReturnType<typeof conciliarMargenCoPa>> & {
    unidad: 'centimos';
  };
  createdBy: string;
  createdAt: string;
}
