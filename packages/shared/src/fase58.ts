/**
 * Fase 58 · Personal y productividad. Reglas puras: importes en céntimos,
 * jornada y FTE en puntos básicos (10.000 = una persona a jornada completa
 * todo el mes) y horas en centésimas, todo en `bigint`. Sin base de datos ni
 * reloj: el mes y las fechas entran como parámetro.
 */
import { z } from 'zod';
import type { Transiciones } from './maquina-estados';
import { daysBetween } from './calculo';
import { mulDivRound } from './dinero';

export const JORNADA_COMPLETA_PB = 10_000;
export const TIPOS_CONTRATO = [
  'indefinido',
  'temporal',
  'fijo_discontinuo',
  'formacion',
] as const;
export type TipoContrato = (typeof TIPOS_CONTRATO)[number];
export const NOMBRE_TIPO_CONTRATO: Record<TipoContrato, string> = {
  indefinido: 'Indefinido',
  temporal: 'Temporal',
  fijo_discontinuo: 'Fijo discontinuo',
  formacion: 'Formación o prácticas',
};

export const ESTADOS_NOMINA = ['registrada', 'anulada'] as const;
export type EstadoNomina = (typeof ESTADOS_NOMINA)[number];
export const NOMINA_TRANSITIONS: Transiciones<EstadoNomina> = {
  registrada: ['anulada'],
  anulada: [],
};

/** Cuentas del asiento de nómina (PGC). */
export const CUENTAS_NOMINA = {
  sueldos: '6400',
  seguridadSocialEmpresa: '6420',
  otrosGastosSociales: '6490',
  seguridadSocialAcreedora: '4760',
  retencionesIrpf: '4751',
  remuneracionesPendientes: '4650',
} as const;

export const CODIGOS_ERROR_FASE58 = {
  NOMINA_NO_ENCONTRADA: 'PAYROLL_NOT_FOUND',
  NOMINA_DESCUADRADA: 'PAYROLL_UNBALANCED',
  NOMINA_REFERENCIA: 'PAYROLL_REFERENCE_TAKEN',
  NOMINA_ANULADA: 'PAYROLL_CANCELLED',
  NOMINA_TRABAJADOR: 'PAYROLL_WORKER_INVALID',
  NOMINA_FECHA: 'PAYROLL_DATE_OUT_OF_PERIOD',
  PLANTILLA_PERIODO_CERRADO: 'WORKFORCE_PERIOD_CLOSED',
  ALCANCE: 'WORKFORCE_SCOPE_RESTRICTED',
} as const;

/* ─────────────────────────── utilidades ─────────────────────────── */

const PERIODO = /^\d{4}-(0[1-9]|1[0-2])$/;
export const esPeriodo58 = (p: string) => PERIODO.test(p);

/** Primer y último día del mes AAAA-MM. */
export function limitesMes(periodo: string): { desde: string; hasta: string } {
  if (!esPeriodo58(periodo)) throw new RangeError(`Mes no válido: ${periodo}`);
  const [a, m] = periodo.split('-').map(Number) as [number, number];
  const dias = new Date(Date.UTC(a, m, 0)).getUTCDate();
  return {
    desde: `${periodo}-01`,
    hasta: `${periodo}-${String(dias).padStart(2, '0')}`,
  };
}

/** Los doce meses de un ejercicio (año natural). */
export const mesesDelEjercicio = (ejercicio: number) =>
  Array.from(
    { length: 12 },
    (_, i) => `${ejercicio}-${String(i + 1).padStart(2, '0')}`,
  );

const sumar = (v: readonly bigint[]) => v.reduce((s, x) => s + x, 0n);
/** a / b con redondeo, o null si b no es positivo (no hay con qué dividir). */
const dividir = (a: bigint, b: bigint, escala: bigint) =>
  b > 0n ? mulDivRound(a, escala, b) : null;

/* ─────────────────────────── plantilla (FTE) ─────────────────────────── */

export interface TrabajadorPlantilla {
  id: string;
  alta: string | null;
  baja: string | null;
  /** Jornada en pb sobre la completa (5.000 = media jornada). */
  jornadaPb: number;
  categoria: string | null;
  sexo: string | null;
  contrato: TipoContrato;
  centro: string | null;
}

/**
 * FTE de un trabajador en el mes: días de alta dentro del mes por su jornada,
 * sobre los días del mes. Sin fecha de alta no se puede computar (null).
 */
export function fteMensual(
  t: Pick<TrabajadorPlantilla, 'alta' | 'baja' | 'jornadaPb'>,
  periodo: string,
): { dias: number; ftePb: bigint } | null {
  if (t.alta === null) return null;
  if (
    !Number.isInteger(t.jornadaPb) ||
    t.jornadaPb < 1 ||
    t.jornadaPb > JORNADA_COMPLETA_PB
  )
    throw new RangeError('La jornada va de 1 a 10.000 pb');
  const { desde, hasta } = limitesMes(periodo);
  const alta = t.alta > desde ? t.alta : desde;
  const baja = t.baja !== null && t.baja < hasta ? t.baja : hasta;
  if (alta > baja) return { dias: 0, ftePb: 0n };
  const dias = daysBetween(alta, baja) + 1;
  const diasMes = daysBetween(desde, hasta) + 1;
  return {
    dias,
    ftePb: mulDivRound(BigInt(dias) * BigInt(t.jornadaPb), 1n, BigInt(diasMes)),
  };
}

export interface FilaPlantilla {
  trabajadorId: string;
  dias: number;
  jornadaPb: number;
  ftePb: bigint;
  /** Alta o baja dentro del mes. */
  alta: boolean;
  baja: boolean;
  categoria: string | null;
  sexo: string | null;
  contrato: TipoContrato;
  centro: string | null;
}

/**
 * Plantilla del mes: una fila por trabajador con días de alta en el mes.
 * Quien no tiene fecha de alta no entra y se cuenta aparte.
 */
export function plantillaMes(
  trabajadores: readonly TrabajadorPlantilla[],
  periodo: string,
): { filas: FilaPlantilla[]; ftePb: bigint; sinFecha: number } {
  const { desde, hasta } = limitesMes(periodo);
  const filas: FilaPlantilla[] = [];
  let sinFecha = 0;
  for (const t of trabajadores) {
    const f = fteMensual(t, periodo);
    if (f === null) {
      sinFecha++;
      continue;
    }
    if (f.dias === 0) continue;
    filas.push({
      trabajadorId: t.id,
      dias: f.dias,
      jornadaPb: t.jornadaPb,
      ftePb: f.ftePb,
      alta: t.alta! >= desde && t.alta! <= hasta,
      baja: t.baja !== null && t.baja >= desde && t.baja <= hasta,
      categoria: t.categoria,
      sexo: t.sexo,
      contrato: t.contrato,
      centro: t.centro,
    });
  }
  return { filas, ftePb: sumar(filas.map((f) => f.ftePb)), sinFecha };
}

/**
 * Plantilla media de varios meses agrupada por una dimensión: suma de FTE
 * de cada grupo entre el número de meses (también los meses sin nadie).
 */
export function plantillaMediaPor<T extends { ftePb: bigint }>(
  filas: readonly T[],
  clave: (f: T) => string | null,
  meses: number,
): { clave: string | null; ftePb: bigint }[] {
  if (!Number.isInteger(meses) || meses < 1)
    throw new RangeError('Hacen falta meses');
  const grupos = new Map<string | null, bigint>();
  for (const f of filas)
    grupos.set(clave(f), (grupos.get(clave(f)) ?? 0n) + f.ftePb);
  return [...grupos]
    .map(([clave, total]) => ({
      clave,
      ftePb: mulDivRound(total, 1n, BigInt(meses)),
    }))
    .sort((a, b) => (a.ftePb === b.ftePb ? 0 : a.ftePb > b.ftePb ? -1 : 1));
}

export const plantillaMediaPorCategoria = (
  filas: readonly Pick<FilaPlantilla, 'categoria' | 'ftePb'>[],
  meses: number,
) => plantillaMediaPor(filas, (f) => f.categoria, meses);

/* ─────────────────────────── nóminas ─────────────────────────── */

export interface LineaNomina {
  trabajadorId: string;
  /** Sueldos y salarios devengados (640); base de la retención del 111. */
  devengado: bigint;
  /** Seguridad Social a cargo de la empresa (642). */
  ssEmpresa: bigint;
  /** Otros gastos sociales pagados en nómina (649), sin retención. */
  otros: bigint;
  /** Cuota obrera de la Seguridad Social, retenida al trabajador (476). */
  ssTrabajador: bigint;
  /** Retención de IRPF (4751). */
  irpf: bigint;
  /** Líquido a percibir (465). */
  neto: bigint;
  horasPagadas: bigint;
  horasAusencia: bigint;
}

export interface TotalesNomina {
  trabajadores: number;
  devengado: bigint;
  ssEmpresa: bigint;
  otros: bigint;
  ssTrabajador: bigint;
  irpf: bigint;
  neto: bigint;
  /** Coste para la empresa: 640 + 642 + 649. */
  coste: bigint;
  horasPagadas: bigint;
  horasAusencia: bigint;
}

/** Neto que cuadra la línea: devengado + otros − cuota obrera − IRPF. */
export const netoDeLinea = (
  l: Pick<LineaNomina, 'devengado' | 'otros' | 'ssTrabajador' | 'irpf'>,
) => l.devengado + l.otros - l.ssTrabajador - l.irpf;

/**
 * Comprueba cada línea del resumen y suma. Devuelve las líneas que no
 * cuadran (neto declarado ≠ neto calculado) para que no se asiente nada.
 */
export function cuadrarNomina(lineas: readonly LineaNomina[]): {
  totales: TotalesNomina;
  descuadres: { trabajadorId: string; diferencia: bigint }[];
} {
  const descuadres = lineas
    .map((l) => ({
      trabajadorId: l.trabajadorId,
      diferencia: l.neto - netoDeLinea(l),
    }))
    .filter((d) => d.diferencia !== 0n);
  const s = (k: keyof Omit<LineaNomina, 'trabajadorId'>) =>
    sumar(lineas.map((l) => l[k]));
  const devengado = s('devengado');
  const ssEmpresa = s('ssEmpresa');
  const otros = s('otros');
  return {
    totales: {
      trabajadores: lineas.length,
      devengado,
      ssEmpresa,
      otros,
      ssTrabajador: s('ssTrabajador'),
      irpf: s('irpf'),
      neto: s('neto'),
      coste: devengado + ssEmpresa + otros,
      horasPagadas: s('horasPagadas'),
      horasAusencia: s('horasAusencia'),
    },
    descuadres,
  };
}

/**
 * Asiento del resumen de nómina: 640, 642 y 649 al debe contra 4751, 476
 * (cuota patronal más obrera) y 465 al haber. Cuadra por construcción si la
 * nómina cuadra; si no, lanza.
 */
export function asientoNomina(t: TotalesNomina): {
  cuenta: string;
  debeCentimos: bigint;
  haberCentimos: bigint;
}[] {
  const C = CUENTAS_NOMINA;
  const lineas = [
    { cuenta: C.sueldos, debeCentimos: t.devengado, haberCentimos: 0n },
    {
      cuenta: C.seguridadSocialEmpresa,
      debeCentimos: t.ssEmpresa,
      haberCentimos: 0n,
    },
    { cuenta: C.otrosGastosSociales, debeCentimos: t.otros, haberCentimos: 0n },
    { cuenta: C.retencionesIrpf, debeCentimos: 0n, haberCentimos: t.irpf },
    {
      cuenta: C.seguridadSocialAcreedora,
      debeCentimos: 0n,
      haberCentimos: t.ssEmpresa + t.ssTrabajador,
    },
    {
      cuenta: C.remuneracionesPendientes,
      debeCentimos: 0n,
      haberCentimos: t.neto,
    },
  ].filter((l) => l.debeCentimos !== 0n || l.haberCentimos !== 0n);
  const debe = sumar(lineas.map((l) => l.debeCentimos));
  const haber = sumar(lineas.map((l) => l.haberCentimos));
  if (debe !== haber || debe === 0n)
    throw new RangeError('El asiento de la nómina no cuadra');
  return lineas;
}

/* ─────────────────────────── indicadores ─────────────────────────── */

/** Coste medio por FTE en céntimos: coste / (FTE en pb / 10.000). */
export const costeMedioFte = (coste: bigint, ftePb: bigint) =>
  dividir(coste, ftePb, 10_000n);
/** Ventas (o resultado) por FTE: misma cuenta que el coste medio. */
export const ventasPorFte = costeMedioFte;
/** Seguridad Social de la empresa sobre sueldos, en pb. */
export const ratioSsSueldos = (ss: bigint, sueldos: bigint) =>
  dividir(ss, sueldos, 10_000n);
/** Coste hora real en céntimos: coste / horas pagadas (en centésimas). */
export const costeHoraReal = (coste: bigint, horasCentesimas: bigint) =>
  dividir(coste, horasCentesimas, 100n);
/** Absentismo: horas de ausencia sobre horas pagadas, en pb. */
export const absentismoPb = (ausencia: bigint, pagadas: bigint) =>
  dividir(ausencia, pagadas, 10_000n);
/** Horas imputadas a obra en los partes sobre horas pagadas, en pb. */
export const coberturaHorasPb = (imputadas: bigint, pagadas: bigint) =>
  dividir(imputadas, pagadas, 10_000n);
/** Media de FTE de varios meses (pb). */
export const fteMedio = (porMes: readonly bigint[]) =>
  porMes.length ? mulDivRound(sumar(porMes), 1n, BigInt(porMes.length)) : 0n;
/** Variación relativa en pb frente a un valor anterior. */
export const variacionPb = (actual: bigint | null, anterior: bigint | null) =>
  actual === null || anterior === null || anterior === 0n
    ? null
    : mulDivRound(
        actual - anterior,
        10_000n,
        anterior < 0n ? -anterior : anterior,
      );

/** Horas decimales ("8.5", de los partes) → centésimas, sin flotantes. */
export function centesimasDeHoras(h: string): bigint {
  const m = /^(\d+)(?:\.(\d{1,2}))?$/.exec(h.trim());
  if (!m) throw new RangeError(`Horas no válidas: ${h}`);
  return BigInt(m[1]!) * 100n + BigInt((m[2] ?? '').padEnd(2, '0'));
}

/* ─────────────────────────── contratos (Zod) ─────────────────────────── */

const centimos = z
  .string()
  .regex(/^(0|[1-9]\d{0,13})$/, 'Céntimos enteros no negativos, en texto');
const centesimas = z
  .string()
  .regex(/^(0|[1-9]\d{0,7})$/, 'Centésimas de hora enteras, en texto');
const periodo = z.string().regex(PERIODO, 'Mes AAAA-MM');
const fecha = z.string().date();

export const lineaNominaSchema = z
  .object({
    trabajadorId: z.string().uuid(),
    devengadoCentimos: centimos,
    ssEmpresaCentimos: centimos,
    otrosCentimos: centimos.default('0'),
    ssTrabajadorCentimos: centimos,
    irpfCentimos: centimos,
    netoCentimos: centimos,
    horasPagadasCentesimas: centesimas,
    horasAusenciaCentesimas: centesimas.default('0'),
  })
  .strict();
export type LineaNominaInput = z.infer<typeof lineaNominaSchema>;

export const nominaSchema = z
  .object({
    periodo,
    /** Fecha del asiento; por defecto, el último día del mes. */
    fecha: fecha.optional(),
    referencia: z
      .string()
      .trim()
      .min(1)
      .max(60)
      .regex(/^[A-Za-z0-9._/-]+$/, 'Referencia sin espacios'),
    lineas: z.array(lineaNominaSchema).min(1).max(500),
    notas: z.string().trim().min(1).max(1000).nullable().optional(),
  })
  .strict()
  .superRefine((d, ctx) => {
    const vistos = new Set<string>();
    d.lineas.forEach((l, i) => {
      if (vistos.has(l.trabajadorId))
        ctx.addIssue({
          code: 'custom',
          path: ['lineas', i, 'trabajadorId'],
          message: 'Un trabajador va una sola vez por nómina',
        });
      vistos.add(l.trabajadorId);
      // Con un formato ya inválido no se convierte (BigInt lanzaría).
      const entero = (v: unknown) =>
        typeof v === 'string' && /^\d+$/.test(v) ? BigInt(v) : null;
      const ausencia = entero(l.horasAusenciaCentesimas);
      const pagadas = entero(l.horasPagadasCentesimas);
      if (ausencia !== null && pagadas !== null && ausencia > pagadas)
        ctx.addIssue({
          code: 'custom',
          path: ['lineas', i, 'horasAusenciaCentesimas'],
          message: 'Las horas de ausencia no superan las pagadas',
        });
    });
    const coste = d.lineas.map((l) =>
      [l.devengadoCentimos, l.ssEmpresaCentimos, l.otrosCentimos].some(
        (v) => typeof v === 'string' && /^[1-9]/.test(v),
      ),
    );
    if (!coste.some(Boolean))
      ctx.addIssue({
        code: 'custom',
        path: ['lineas'],
        message: 'La nómina no tiene importes de coste',
      });
    if (d.fecha && d.fecha.slice(0, 7) !== d.periodo)
      ctx.addIssue({
        code: 'custom',
        path: ['fecha'],
        message: 'La fecha tiene que caer en el mes de la nómina',
      });
  });
export type NominaInput = z.infer<typeof nominaSchema>;

export const lineaDeEntrada = (l: LineaNominaInput): LineaNomina => ({
  trabajadorId: l.trabajadorId,
  devengado: BigInt(l.devengadoCentimos),
  ssEmpresa: BigInt(l.ssEmpresaCentimos),
  otros: BigInt(l.otrosCentimos),
  ssTrabajador: BigInt(l.ssTrabajadorCentimos),
  irpf: BigInt(l.irpfCentimos),
  neto: BigInt(l.netoCentimos),
  horasPagadas: BigInt(l.horasPagadasCentesimas),
  horasAusencia: BigInt(l.horasAusenciaCentesimas),
});

export const anularNominaSchema = z
  .object({ motivo: z.string().trim().min(10).max(500) })
  .strict();
export type AnularNominaInput = z.infer<typeof anularNominaSchema>;

export const plantillaPeriodoSchema = z.object({ periodo }).strict();
export type PlantillaPeriodoInput = z.infer<typeof plantillaPeriodoSchema>;

export const nominasQuerySchema = z
  .object({
    ejercicio: z.coerce.number().int().min(2000).max(2100).optional(),
    estado: z.enum(ESTADOS_NOMINA).optional(),
  })
  .strict();
export type NominasQuery = z.infer<typeof nominasQuerySchema>;

export const indicadoresPersonalQuerySchema = z
  .object({ ejercicio: z.coerce.number().int().min(2000).max(2100) })
  .strict();
export type IndicadoresPersonalQuery = z.infer<
  typeof indicadoresPersonalQuerySchema
>;
