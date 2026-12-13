import { z } from 'zod';
import {
  esCuentaDeResultados,
  PARTIDAS_PYG,
  partidaPyg,
  variacionYoY,
} from './calculo';
import type { TipoCuenta } from './contabilidad';
import { sumCents } from './dinero';

// Opción 4 · Fase 54. Solo meses naturales, desde enero hasta el corte.
const ejercicioSchema = z.number().int().min(2000).max(2100);
const mesSchema = z.number().int().min(1).max(12);
const agrupacionSchema = z.enum([
  'cuenta',
  'grupo',
  'subgrupo',
  'epigrafe',
  '629',
  'centro',
]);
const id = z
  .string()
  .uuid()
  .transform((valor) => valor.toLowerCase());

export const comparativaYoYQuerySchema = z
  .object({
    ejercicio: z
      .union([
        z
          .string()
          .regex(/^\d{4}$/)
          .transform(Number),
        z.number(),
      ])
      .pipe(ejercicioSchema),
    mes: z
      .union([
        z
          .string()
          .regex(/^\d{1,2}$/)
          .transform(Number),
        z.number(),
      ])
      .pipe(mesSchema),
    agrupacion: agrupacionSchema.optional(),
    cuenta: z
      .string()
      .regex(/^\d{3,12}$/)
      .optional(),
    grupo: z
      .string()
      .regex(/^\d{1,3}$/)
      .optional(),
    obra: id.optional(),
    centro: id.optional(),
  })
  .strict()
  .refine((q) => !(q.obra && q.centro), 'Filtra por obra o por centro')
  .refine(
    (q) => !q.cuenta || !q.grupo || q.cuenta.startsWith(q.grupo),
    'La cuenta no pertenece al grupo',
  )
  .refine(
    (q) =>
      q.agrupacion !== '629' ||
      ((!q.cuenta || /^629[1-9]/.test(q.cuenta)) &&
        (!q.grupo || '629'.startsWith(q.grupo))),
    'El desglose solo admite subcuentas 6291–6299',
  );

export type ComparativaYoYQuery = z.output<typeof comparativaYoYQuerySchema>;
export type AgrupacionYoY = z.infer<typeof agrupacionSchema>;
const estadoSchema = z.enum(['comparable', 'sin_base_anterior', 'parcial']);
type EstadoYoY = z.infer<typeof estadoSchema>;

export interface SaldoMensualYoY {
  ejercicio: number;
  mes: number;
  importeCentimos: bigint;
}

function periodo(
  actual: bigint | null,
  anterior: bigint | null,
  sinBase: boolean,
) {
  const estado: EstadoYoY = sinBase
    ? 'sin_base_anterior'
    : actual === null || anterior === null
      ? 'parcial'
      : 'comparable';
  return {
    estado,
    actualCentimos: actual,
    anteriorCentimos: anterior,
    ...(actual !== null && anterior !== null
      ? variacionYoY(actual, anterior)
      : { variacionCentimos: null, variacionBps: null }),
  };
}

/**
 * Una fila, incluso si su importe neto es cero, acredita actividad en su
 * serie y mes. Nunca se rellena una ausencia con el saldo de otra serie,
 * otro ejercicio o un cero. El YTD de cada lado exige enero…mes completos.
 */
export function compararYoY(
  ejercicio: number,
  mes: number,
  saldos: readonly SaldoMensualYoY[],
) {
  if (
    !Number.isInteger(ejercicio) ||
    ejercicio < 2000 ||
    ejercicio > 2100 ||
    !Number.isInteger(mes) ||
    mes < 1 ||
    mes > 12
  ) {
    throw new RangeError('Ejercicio o mes de corte no válido');
  }
  const actual = new Map<number, bigint>();
  const anterior = new Map<number, bigint>();
  for (const f of saldos) {
    if (f.ejercicio !== ejercicio && f.ejercicio !== ejercicio - 1) continue;
    if (!Number.isInteger(f.mes) || f.mes < 1 || f.mes > mes) continue;
    const serie = f.ejercicio === ejercicio ? actual : anterior;
    serie.set(f.mes, (serie.get(f.mes) ?? 0n) + f.importeCentimos);
  }

  const mesesSinDatoActual: number[] = [];
  const mesesSinBaseAnterior: number[] = [];
  const meses = Array.from({ length: mes }, (_, i) => {
    const m = i + 1;
    if (!actual.has(m)) mesesSinDatoActual.push(m);
    if (!anterior.has(m)) mesesSinBaseAnterior.push(m);
    return {
      mes: m,
      ...periodo(
        actual.get(m) ?? null,
        anterior.get(m) ?? null,
        !anterior.has(m),
      ),
    };
  });
  return {
    meses,
    ytd: {
      ...periodo(
        actual.size === mes ? sumCents([...actual.values()]) : null,
        anterior.size === mes ? sumCents([...anterior.values()]) : null,
        anterior.size === 0,
      ),
      mesesSinDatoActual,
      mesesSinBaseAnterior,
    },
  };
}

const entero = z
  .string()
  .regex(/^-?(0|[1-9]\d*)$/)
  .nullable();
const periodoDtoSchema = z.object({
  estado: estadoSchema,
  actualCentimos: entero,
  anteriorCentimos: entero,
  variacionCentimos: entero,
  variacionBps: entero,
});
const serieDtoSchema = z.object({
  clave: z.string(),
  nombre: z.string(),
  meses: z
    .array(periodoDtoSchema.extend({ mes: mesSchema }))
    .min(1)
    .max(12),
  ytd: periodoDtoSchema.extend({
    mesesSinDatoActual: z.array(mesSchema),
    mesesSinBaseAnterior: z.array(mesSchema),
  }),
});
export const comparativaYoYDtoSchema = z.object({
  ejercicio: ejercicioSchema,
  ejercicioAnterior: z.number().int(),
  mes: mesSchema,
  agrupacion: agrupacionSchema,
  criterio: z.enum(['natural', 'pyg', 'coste']),
  series: z.array(serieDtoSchema),
});
export type ComparativaYoYDto = z.infer<typeof comparativaYoYDtoSchema>;

function periodoDto(p: ReturnType<typeof periodo>) {
  return {
    estado: p.estado,
    actualCentimos: p.actualCentimos?.toString() ?? null,
    anteriorCentimos: p.anteriorCentimos?.toString() ?? null,
    variacionCentimos: p.variacionCentimos?.toString() ?? null,
    variacionBps: p.variacionBps?.toString() ?? null,
  };
}

export function serieYoYDto(
  clave: string,
  nombre: string,
  serie: ReturnType<typeof compararYoY>,
): z.infer<typeof serieDtoSchema> {
  const { meses, ytd } = serie;
  return {
    clave,
    nombre,
    meses: meses.map((m) => ({ mes: m.mes, ...periodoDto(m) })),
    ytd: { ...ytd, ...periodoDto(ytd) },
  };
}

export interface FilaYoY {
  codigo: string;
  nombre: string;
  tipo: TipoCuenta;
  masaBalance: string | null;
  partidaPygDetalle: string | null;
  centroId: string | null;
  ejercicio: number | null;
  mes: number | null;
  netoDeudorCentimos: bigint | null;
}

function identificarSerie(f: FilaYoY, agrupacion: AgrupacionYoY) {
  switch (agrupacion) {
    case 'cuenta':
      return { clave: f.codigo, nombre: f.nombre };
    case 'grupo':
    case 'subgrupo': {
      const clave = f.codigo.slice(0, agrupacion === 'grupo' ? 1 : 2);
      return { clave, nombre: `PGC ${clave}` };
    }
    case 'epigrafe': {
      if (!esCuentaDeResultados(f.codigo)) {
        const clave = f.masaBalance ?? f.tipo;
        return { clave, nombre: clave };
      }
      const clave = f.partidaPygDetalle?.trim() || partidaPyg(f.codigo);
      return {
        clave,
        nombre: PARTIDAS_PYG.find(([id]) => id === clave)?.[1] ?? clave,
      };
    }
    case '629':
      if (!/^629[1-9]/.test(f.codigo)) return null;
      return {
        clave: f.codigo.slice(0, 4),
        nombre: f.codigo.length === 4 ? f.nombre : f.codigo.slice(0, 4),
      };
    case 'centro':
      return f.centroId ? { clave: f.centroId, nombre: f.centroId } : null;
  }
}

/**
 * La consulta general usa el signo natural de la cuenta. Por centro mide
 * coste (grupo 6) como el plan de costes. La PyG usa Haber − Debe de 6 y 7,
 * igual que cuentasAnuales, también al agrupar partidas mixtas.
 */
export function construirComparativaYoY(
  q: ComparativaYoYQuery,
  informe: 'yoy' | 'pyg',
  filas: readonly FilaYoY[],
  centros: readonly { id: string; nombre: string }[] = [],
): ComparativaYoYDto {
  const {
    ejercicio,
    mes,
    agrupacion = informe === 'pyg' ? 'epigrafe' : 'cuenta',
  } = q;
  const criterio =
    informe === 'pyg' ? 'pyg' : agrupacion === 'centro' ? 'coste' : 'natural';
  const grupos = new Map<
    string,
    { nombre: string; saldos: SaldoMensualYoY[] }
  >();
  if (agrupacion === 'centro') {
    for (const c of centros) grupos.set(c.id, { nombre: c.nombre, saldos: [] });
  }
  for (const f of filas) {
    if (criterio === 'pyg' && !esCuentaDeResultados(f.codigo)) continue;
    if (criterio === 'coste' && !f.codigo.startsWith('6')) continue;
    const serie = identificarSerie(f, agrupacion);
    if (!serie || (agrupacion === 'centro' && !grupos.has(serie.clave)))
      continue;
    const grupo = grupos.get(serie.clave) ?? {
      nombre: serie.nombre,
      saldos: [],
    };
    if (agrupacion === '629' && f.codigo.length === 4) grupo.nombre = f.nombre;
    grupos.set(serie.clave, grupo);
    if (f.ejercicio === null || f.mes === null || f.netoDeudorCentimos === null)
      continue;
    const deudor =
      criterio === 'coste' ||
      (criterio === 'natural' && (f.tipo === 'gasto' || f.tipo === 'activo'));
    grupo.saldos.push({
      ejercicio: f.ejercicio,
      mes: f.mes,
      importeCentimos: deudor ? f.netoDeudorCentimos : -f.netoDeudorCentimos,
    });
  }
  return {
    ejercicio,
    ejercicioAnterior: ejercicio - 1,
    mes,
    agrupacion,
    criterio,
    series: [...grupos.keys()].sort().map((clave) => {
      const grupo = grupos.get(clave)!;
      return serieYoYDto(
        clave,
        grupo.nombre,
        compararYoY(ejercicio, mes, grupo.saldos),
      );
    }),
  };
}
