/**
 * Opción 4 · Fase 63 — Umbrales legales y calendario societario.
 * Reglas puras: enteros en `bigint` (céntimos; la plantilla, en centésimas de
 * persona) y la fecha de hoy como argumento. Ningún límite ni plazo legal vive
 * aquí: llegan del catálogo del ejercicio, con su norma.
 */
import { z } from 'zod';
import { daysBetween, limitesPeriodo } from './calculo';
import { mulDivRound } from './dinero';
import type { SEVERIDADES_ALERTA_CIERRE } from './fase56';
import type { Transiciones } from './maquina-estados';

/* ───────────────────────────── catálogos ───────────────────────────── */

export const CODIGOS_UMBRAL = [
  'gran_empresa_iva',
  'fraccionado_base',
  'reducida_dimension',
  'auditoria',
  'cuentas_abreviadas',
  'pyg_abreviada',
  'plantilla',
  'factura_electronica',
  'operaciones_vinculadas',
] as const;
export type CodigoUmbral = (typeof CODIGOS_UMBRAL)[number];

export const MAGNITUDES = [
  'cifra_negocios',
  'activo',
  'plantilla_media',
  'volumen_operaciones',
  'operaciones_vinculadas',
] as const;
export type Magnitud = (typeof MAGNITUDES)[number];

/** Se acumulan durante el año: una vez superado el límite, ya está superado. */
const DE_FLUJO: readonly Magnitud[] = [
  'cifra_negocios',
  'volumen_operaciones',
  'operaciones_vinculadas',
];

export type Comparador = 'mayor' | 'mayor_igual';
export interface LimiteUmbral {
  magnitud: Magnitud;
  valor: bigint;
}
export interface ReglaUmbralLegal {
  limites: readonly LimiteUmbral[];
  /** Cuántos límites hay que superar: 1 de 1, 2 de 3… */
  minimoLimites: number;
  ejerciciosConsecutivos: number;
  comparador: Comparador;
}

export type EstadoEvaluacion =
  'propuesta' | 'aprobada' | 'rechazada' | 'anulada';
export const EVALUACION_UMBRAL_TRANSITIONS: Transiciones<EstadoEvaluacion> = {
  propuesta: ['aprobada', 'rechazada'],
  aprobada: ['anulada'],
  rechazada: [],
  anulada: [],
};

export type EstadoObligacion = 'pendiente' | 'cumplida' | 'no_aplica';
export const OBLIGACION_TRANSITIONS: Transiciones<EstadoObligacion> = {
  pendiente: ['cumplida', 'no_aplica'],
  cumplida: ['pendiente'],
  no_aplica: ['pendiente'],
};

/* ───────────────────────────── magnitudes ───────────────────────────── */

/**
 * Plantilla media del ejercicio en centésimas de persona, por días de alta.
 * Quien no tiene fecha de alta no se puede computar: se cuenta aparte.
 */
export function plantillaMedia(
  trabajadores: readonly { alta: string | null; baja: string | null }[],
  ejercicio: number,
): { centesimas: bigint; sinFecha: number } {
  const desde = `${ejercicio}-01-01`;
  const hasta = `${ejercicio}-12-31`;
  let dias = 0;
  let sinFecha = 0;
  for (const t of trabajadores) {
    if (t.alta === null) {
      sinFecha++;
      continue;
    }
    const alta = t.alta > desde ? t.alta : desde;
    const baja = t.baja !== null && t.baja < hasta ? t.baja : hasta;
    if (alta <= baja) dias += daysBetween(alta, baja) + 1;
  }
  return {
    centesimas: mulDivRound(
      BigInt(dias),
      100n,
      BigInt(daysBetween(desde, hasta) + 1),
    ),
    sinFecha,
  };
}

const supera = (valor: bigint, limite: bigint, c: Comparador) =>
  c === 'mayor' ? valor > limite : valor >= limite;
const sumar = (filas: readonly bigint[]) => filas.reduce((t, x) => t + x, 0n);

/**
 * Cierre previsto de una magnitud que se acumula: lo real hasta el último mes
 * completo más los mismos meses que faltan del año anterior, ajustados al ritmo
 * de este. Sin año anterior con el que comparar no se inventa una previsión.
 */
export function proyectarCruce(p: {
  ejercicio: number;
  hoy: string;
  /** Doce meses; los futuros, a cero. */
  mensual: readonly bigint[];
  anterior: readonly bigint[] | null;
  limite: bigint | null;
  comparador: Comparador;
}): { proyectado: bigint | null; fechaCruce: string | null } {
  const mesHoy = Number(p.hoy.slice(5, 7));
  const completos = mesHoy - 1;
  const real = sumar(p.mensual.slice(0, completos));
  const base = p.anterior && sumar(p.anterior.slice(0, completos));
  // En enero aún no hay ritmo propio: vale el del año anterior.
  const ritmo: [bigint, bigint] | null =
    base === null
      ? null
      : completos === 0
        ? [1n, 1n]
        : base > 0n && real >= 0n
          ? [real, base]
          : null;
  const previsto = (mes: number) =>
    mulDivRound(p.anterior![mes - 1], ritmo![0], ritmo![1]);

  let proyectado: bigint | null = null;
  if (ritmo) {
    proyectado = real;
    for (let mes = mesHoy; mes <= 12; mes++) proyectado += previsto(mes);
  }
  let fechaCruce: string | null = null;
  if (p.limite !== null) {
    const cruza = (v: bigint) => supera(v, p.limite!, p.comparador);
    let acumulado = 0n;
    for (let mes = 1; mes <= mesHoy && !fechaCruce; mes++) {
      acumulado += p.mensual[mes - 1];
      if (cruza(acumulado))
        fechaCruce =
          mes === mesHoy ? p.hoy : limitesPeriodo(p.ejercicio, mes).hasta;
    }
    if (ritmo) {
      acumulado = real;
      for (let mes = mesHoy; mes <= 12 && !fechaCruce; mes++) {
        acumulado += previsto(mes);
        if (cruza(acumulado))
          fechaCruce = limitesPeriodo(p.ejercicio, mes).hasta;
      }
    }
  }
  return { proyectado, fechaCruce };
}

/* ───────────────────────────── umbrales ───────────────────────────── */

/** Basta con superar `minimo` límites. Nulo si los datos que faltan deciden. */
export function dosDeTresLimites(
  superados: readonly (boolean | null)[],
  minimo: number,
): boolean | null {
  const si = superados.filter((x) => x === true).length;
  const dudosos = superados.filter((x) => x === null).length;
  if (si >= minimo) return true;
  return si + dudosos < minimo ? false : null;
}

/**
 * Situación tras una serie de ejercicios, del más antiguo al último. Solo
 * cambia cuando `n` seguidos coinciden; uno distinto suelto no la altera. Un
 * ejercicio sin datos rompe la serie: hay que volver a juntar `n`.
 */
export function ejerciciosConsecutivos(
  serie: readonly (boolean | null)[],
  n: number,
): boolean | null {
  let estado: boolean | null = null;
  let seguidos = 0;
  let previo: boolean | null = null;
  for (const x of serie) {
    if (x === null) {
      estado = null;
      seguidos = 0;
    } else {
      seguidos = x === previo ? seguidos + 1 : 1;
      if (seguidos >= n) estado = x;
    }
    previo = x;
  }
  return estado;
}

export interface CifraMedida {
  /** Al cierre, o acumulado a hoy si el ejercicio no ha terminado. */
  valor: bigint | null;
  proyectado: bigint | null;
}
export interface EjercicioMedido {
  ejercicio: number;
  terminado: boolean;
  regla: ReglaUmbralLegal;
  cifras: Readonly<Record<Magnitud, CifraMedida>>;
}

/** Cada límite de un ejercicio: si está superado y si se prevé que lo esté. */
export const evaluarLimites = (e: EjercicioMedido) =>
  e.regla.limites.map(({ magnitud, valor: limite }) => {
    const { valor, proyectado } = e.cifras[magnitud];
    const a = (v: bigint | null) =>
      v === null ? null : supera(v, limite, e.regla.comparador);
    const ya = a(valor);
    // A mitad de año solo es firme haber superado un acumulado.
    const superado =
      e.terminado || (ya === true && DE_FLUJO.includes(magnitud)) ? ya : null;
    return {
      magnitud,
      limite,
      valor,
      proyectado: e.terminado ? valor : proyectado,
      superado,
      superadoPrevisto: e.terminado ? ya : (superado ?? a(proyectado)),
    };
  });

/**
 * Situación de un umbral con la serie de ejercicios medidos, del más antiguo
 * al que decide. `cambia` compara con la situación del ejercicio anterior.
 */
export function evaluarUmbral(serie: readonly EjercicioMedido[]) {
  const ultimo = serie[serie.length - 1];
  const n = ultimo.regla.ejerciciosConsecutivos;
  const limites = serie.map(evaluarLimites);
  const deAnio = (previsto: boolean) =>
    limites.map((l, i) =>
      dosDeTresLimites(
        l.map((x) => (previsto ? x.superadoPrevisto : x.superado)),
        serie[i].regla.minimoLimites,
      ),
    );
  const firme = deAnio(false);
  const prevista = deAnio(true);
  const superado = ejerciciosConsecutivos(firme, n);
  const previsto = ejerciciosConsecutivos(prevista, n);
  const anterior = ejerciciosConsecutivos(prevista.slice(0, -1), n);
  return {
    limites: limites[limites.length - 1],
    ejercicios: serie.map((e, i) => ({
      ejercicio: e.ejercicio,
      supera: firme[i],
      superaPrevisto: prevista[i],
    })),
    superado,
    previsto,
    anterior,
    cambia: previsto !== null && anterior !== null && previsto !== anterior,
  };
}

/* ────────────────────── calendario societario ────────────────────── */

export const TIPOS_OBLIGACION = [
  'formulacion',
  'nombramiento_auditor',
  'legalizacion_libros',
  'aprobacion',
  'deposito',
  'decision_socio_unico',
] as const;
export type TipoObligacion = (typeof TIPOS_OBLIGACION)[number];

/** Sin la formulación no hay qué aprobar, ni sin aprobación qué depositar. */
export const OBLIGACION_PREVIA: Partial<
  Record<TipoObligacion, TipoObligacion>
> = { aprobacion: 'formulacion', deposito: 'aprobacion' };

/** Formular y aprobar no pueden contar su plazo desde la aprobación. */
export const ANTES_DE_APROBAR: readonly TipoObligacion[] = [
  'formulacion',
  'aprobacion',
];

/** Suma meses; si el día no existe en el mes de destino, vale el último. */
export function mesesDespues(iso: string, meses: number): string {
  const total =
    Number(iso.slice(0, 4)) * 12 + Number(iso.slice(5, 7)) - 1 + meses;
  const { desde, hasta } = limitesPeriodo(
    Math.floor(total / 12),
    (total % 12) + 1,
  );
  const dia = desde.slice(0, 8) + iso.slice(8, 10);
  return dia < hasta ? dia : hasta;
}

export interface ReglaObligacion {
  tipo: TipoObligacion;
  meses: number;
  desde: 'cierre' | 'aprobacion';
}

/**
 * Vencimiento de cada obligación de un ejercicio natural. El plazo que cuenta
 * desde la aprobación usa su fecha real o, mientras no la haya, su límite:
 * entonces es una estimación. Nulo si no hay aprobación de la que partir.
 */
export function calendarioSocietario<T extends ReglaObligacion>(
  ejercicio: number,
  reglas: readonly T[],
  aprobacion: { fecha: string; real: boolean } | null,
): (T & { vencimiento: string | null; estimado: boolean })[] {
  const cierre = `${ejercicio}-12-31`;
  const propia = reglas.find((r) => r.tipo === 'aprobacion');
  const base =
    aprobacion ??
    (propia && propia.desde === 'cierre'
      ? { fecha: mesesDespues(cierre, propia.meses), real: false }
      : null);
  return reglas.map((r) =>
    r.desde === 'cierre'
      ? { ...r, vencimiento: mesesDespues(cierre, r.meses), estimado: false }
      : {
          ...r,
          vencimiento: base && mesesDespues(base.fecha, r.meses),
          estimado: base !== null && !base.real,
        },
  );
}

export type Semaforo =
  | 'cumplida'
  | 'fuera_de_plazo'
  | 'no_aplica'
  | 'vencida'
  | 'proxima'
  | 'en_plazo';

export function semaforoObligacion(p: {
  estado: EstadoObligacion;
  vencimiento: string;
  fechaCumplida: string | null;
  /** El plazo cuenta desde una aprobación que aún no ha ocurrido. */
  estimada?: boolean;
  hoy: string;
  diasAviso: number;
}): Semaforo {
  if (p.estado === 'no_aplica') return 'no_aplica';
  if (p.estado === 'cumplida')
    return p.fechaCumplida !== null && p.fechaCumplida > p.vencimiento
      ? 'fuera_de_plazo'
      : 'cumplida';
  if (p.vencimiento < p.hoy) return p.estimada ? 'proxima' : 'vencida';
  return daysBetween(p.hoy, p.vencimiento) <= p.diasAviso
    ? 'proxima'
    : 'en_plazo';
}

/* ───────────────────────────── alertas ───────────────────────────── */

export const NOMBRE_UMBRAL: Record<CodigoUmbral, string> = {
  gran_empresa_iva: 'Gran empresa a efectos del IVA',
  fraccionado_base: 'Pago fraccionado por base',
  reducida_dimension: 'Empresa de reducida dimensión',
  auditoria: 'Auditoría obligatoria',
  cuentas_abreviadas: 'Balance y memoria abreviados',
  pyg_abreviada: 'PyG abreviada',
  plantilla: 'Obligaciones por plantilla',
  factura_electronica: 'Factura electrónica entre empresas',
  operaciones_vinculadas: 'Operaciones vinculadas',
};
export const NOMBRE_OBLIGACION: Record<TipoObligacion, string> = {
  formulacion: 'Formulación de cuentas',
  nombramiento_auditor: 'Nombramiento de auditor',
  legalizacion_libros: 'Legalización de libros',
  aprobacion: 'Aprobación de cuentas',
  deposito: 'Depósito de cuentas',
  decision_socio_unico: 'Decisión del socio único',
};

export const CODIGOS_ALERTA_CUMPLIMIENTO = [
  'umbral_cruzado',
  'umbral_previsto',
  'obligacion_vencida',
  'obligacion_proxima',
  'obligacion_sin_responsable',
  'sin_calendario',
  'sin_catalogo',
  'limite_distinto',
  'evaluacion_desfasada',
  'evaluacion_pendiente',
  'sin_datos',
] as const;
export interface AlertaCumplimiento {
  codigo: (typeof CODIGOS_ALERTA_CUMPLIMIENTO)[number];
  severidad: (typeof SEVERIDADES_ALERTA_CIERRE)[number];
  detalle: string;
  /** Umbrales, obligaciones o ejercicios a los que se refiere. */
  referencias: string[];
}

/** Alertas de un ejercicio. Se calculan al consultar. */
export function alertasCumplimiento(p: {
  ejercicio: number;
  hoy: string;
  diasAviso: number;
  mesesAviso: number;
  umbrales: readonly {
    codigo: CodigoUmbral;
    superado: boolean | null;
    previsto: boolean | null;
    anterior: boolean | null;
    fechaCruce: string | null;
    avisos: readonly string[];
  }[];
  sinCatalogo: readonly CodigoUmbral[];
  evaluaciones: readonly {
    ejercicio: number;
    estado: string;
    desfasada: boolean;
  }[];
  /** Las pendientes, de cualquier ejercicio: una vencida no se esconde. */
  obligaciones: readonly {
    tipo: TipoObligacion;
    ejercicio: number;
    vencimiento: string;
    conResponsable: boolean;
    estimada: boolean;
  }[];
  conCalendario: boolean;
}): AlertaCumplimiento[] {
  const salida: AlertaCumplimiento[] = [];
  const anotar = (
    codigo: AlertaCumplimiento['codigo'],
    severidad: AlertaCumplimiento['severidad'],
    detalle: string,
    referencias: string[],
  ) => {
    if (referencias.length)
      salida.push({ codigo, severidad, detalle, referencias });
  };
  // Sin saber cómo estaba antes, superarlo se avisa igual.
  const cambia = (u: (typeof p.umbrales)[number], situacion: boolean | null) =>
    u.anterior === null
      ? situacion === true
      : situacion !== null && situacion !== u.anterior;
  const texto = (u: (typeof p.umbrales)[number], situacion: boolean | null) =>
    `${NOMBRE_UMBRAL[u.codigo]} (${situacion ? 'se supera' : 'deja de superarse'}${
      situacion && u.fechaCruce ? `, ${u.fechaCruce}` : ''
    })`;
  const horizonte = mesesDespues(p.hoy, p.mesesAviso);
  const obligacion = (o: (typeof p.obligaciones)[number]) =>
    `${NOMBRE_OBLIGACION[o.tipo]} de ${o.ejercicio} (${o.vencimiento}${o.estimada ? ', estimado' : ''})`;
  const codigos = (lista: readonly CodigoUmbral[]) =>
    lista.map((c) => NOMBRE_UMBRAL[c]);
  const proximas = p.obligaciones.filter(
    (o) => daysBetween(p.hoy, o.vencimiento) <= p.diasAviso,
  );
  const vencida = (o: (typeof p.obligaciones)[number]) =>
    o.vencimiento < p.hoy && !o.estimada;

  anotar(
    'umbral_cruzado',
    'critica',
    'Umbrales que cambian de situación en el ejercicio',
    p.umbrales
      .filter((u) => cambia(u, u.superado))
      .map((u) => texto(u, u.superado)),
  );
  anotar(
    'umbral_previsto',
    'aviso',
    `Umbrales con un cambio previsto en ${p.mesesAviso} meses o sin fecha estimada`,
    p.umbrales
      .filter(
        (u) =>
          !cambia(u, u.superado) &&
          cambia(u, u.previsto) &&
          (u.fechaCruce === null || u.fechaCruce <= horizonte),
      )
      .map((u) => texto(u, u.previsto)),
  );
  anotar(
    'obligacion_vencida',
    'critica',
    'Obligaciones vencidas sin evidencia',
    proximas.filter(vencida).map(obligacion),
  );
  anotar(
    'obligacion_proxima',
    'aviso',
    `Obligaciones sin evidencia que vencen en ${p.diasAviso} días o menos`,
    proximas.filter((o) => !vencida(o)).map(obligacion),
  );
  anotar(
    'obligacion_sin_responsable',
    'aviso',
    'Obligaciones vencidas o próximas sin responsable',
    proximas.filter((o) => !o.conResponsable).map(obligacion),
  );
  anotar(
    'sin_calendario',
    'aviso',
    'Falta generar el calendario societario del ejercicio',
    p.conCalendario ? [] : [String(p.ejercicio)],
  );
  anotar(
    'sin_catalogo',
    'aviso',
    'Umbrales sin límites cargados en el ejercicio',
    codigos(p.sinCatalogo),
  );
  anotar(
    'limite_distinto',
    'aviso',
    'El límite no coincide con el de los parámetros fiscales',
    codigos(p.umbrales.filter((u) => u.avisos.length).map((u) => u.codigo)),
  );
  anotar(
    'evaluacion_desfasada',
    'aviso',
    'Cifras evaluadas que han cambiado después en el ERP',
    p.evaluaciones.filter((e) => e.desfasada).map((e) => String(e.ejercicio)),
  );
  anotar(
    'evaluacion_pendiente',
    'info',
    'Evaluaciones pendientes de que otra persona las decida',
    p.evaluaciones
      .filter((e) => e.estado === 'propuesta')
      .map((e) => String(e.ejercicio)),
  );
  anotar(
    'sin_datos',
    'info',
    'Faltan cifras para saber la situación',
    codigos(
      p.umbrales
        .filter((u) => u.superado === null && u.previsto === null)
        .map((u) => u.codigo),
    ),
  );
  return salida;
}

/* ───────────────────────────── entradas ───────────────────────────── */

const noNegativo = z
  .string()
  .regex(/^(0|[1-9]\d{0,13})$/, 'Entero no negativo en texto');
const fecha = z.string().date();
const texto = (tope: number) => z.string().trim().min(3).max(tope);
const sinRepetir = <T>(filas: readonly T[], clave: (x: T) => string) =>
  new Set(filas.map(clave)).size === filas.length;

export const ejercicio63Schema = z.coerce.number().int().min(2000).max(2099);
export const codigoUmbralSchema = z.enum(CODIGOS_UMBRAL);
export const umbralesQuerySchema = z
  .object({ ejercicio: ejercicio63Schema })
  .strict();
export type UmbralesQuery = z.infer<typeof umbralesQuerySchema>;

const valorMagnitud = z
  .object({ magnitud: z.enum(MAGNITUDES), valor: noNegativo })
  .strict();

export const umbralLegalSchema = z
  .object({
    limites: z
      .array(valorMagnitud)
      .max(3)
      .refine((l) => sinRepetir(l, (x) => x.magnitud), 'Magnitud repetida'),
    minimoLimites: z.number().int().min(0).max(3),
    ejerciciosConsecutivos: z.number().int().min(1).max(5).default(1),
    /** El umbral se mide con el ejercicio anterior o con el propio. */
    mide: z.enum(['anterior', 'propio']),
    comparador: z.enum(['mayor', 'mayor_igual']),
    rige: z.enum(['superado', 'no_superado']),
    fechaExigible: fecha.nullable().default(null),
    consecuencia: texto(500),
    norma: texto(240),
  })
  .strict()
  .superRefine((d, ctx) => {
    const falta = (path: string, message: string) =>
      ctx.addIssue({ code: 'custom', path: [path], message });
    if ((d.fechaExigible === null) === (d.limites.length === 0))
      falta('limites', 'Indica límites o una fecha, no las dos cosas');
    else if (d.fechaExigible !== null && d.minimoLimites !== 0)
      falta('minimoLimites', 'Una obligación con fecha no tiene límites');
    else if (
      d.fechaExigible === null &&
      (d.minimoLimites < 1 || d.minimoLimites > d.limites.length)
    )
      falta('minimoLimites', 'Debe estar entre 1 y el número de límites');
  });
export type UmbralLegalInput = z.infer<typeof umbralLegalSchema>;

export const evaluacionUmbralesSchema = z
  .object({
    ejercicio: ejercicio63Schema,
    huella: z.string().regex(/^[0-9a-f]{64}$/, 'Huella no válida'),
    /** Cifras que el ERP no tiene o no tiene completas. */
    declaradas: z
      .array(valorMagnitud)
      .max(MAGNITUDES.length)
      .refine((l) => sinRepetir(l, (x) => x.magnitud), 'Magnitud repetida')
      .default([]),
    referencia: texto(240),
  })
  .strict();
export type EvaluacionUmbralesInput = z.infer<typeof evaluacionUmbralesSchema>;

export const decidirEvaluacionSchema = z
  .object({
    estado: z.enum(['aprobada', 'rechazada', 'anulada']),
    motivo: texto(500).optional(),
  })
  .strict()
  .refine((d) => d.estado === 'aprobada' || d.motivo !== undefined, {
    path: ['motivo'],
    message: 'Indica el motivo',
  });
export type DecidirEvaluacionInput = z.infer<typeof decidirEvaluacionSchema>;

/** Por el año en que vencen o por el ejercicio de las cuentas. */
export const calendarioSocietarioQuerySchema = z
  .object({
    anio: ejercicio63Schema.optional(),
    ejercicio: ejercicio63Schema.optional(),
    diasAviso: z.coerce.number().int().min(0).max(365).default(30),
  })
  .strict()
  .refine((q) => (q.anio === undefined) !== (q.ejercicio === undefined), {
    path: ['anio'],
    message: 'Indica el año de vencimiento o el ejercicio',
  });
export type CalendarioSocietarioQuery = z.infer<
  typeof calendarioSocietarioQuerySchema
>;

export const generarCalendarioSchema = z
  .object({
    obligaciones: z
      .array(
        z
          .object({
            tipo: z.enum(TIPOS_OBLIGACION),
            descripcion: texto(240).nullable().default(null),
            meses: z.number().int().min(0).max(24),
            desde: z.enum(['cierre', 'aprobacion']),
            norma: texto(240),
            responsableId: z.string().uuid().nullable().default(null),
          })
          .strict()
          .refine(
            (o) => o.desde === 'cierre' || !ANTES_DE_APROBAR.includes(o.tipo),
            {
              path: ['desde'],
              message:
                'Es anterior a la aprobación: no puede contar desde ella',
            },
          ),
      )
      .min(1)
      .max(20),
  })
  .strict()
  .refine(
    (d) =>
      sinRepetir(
        d.obligaciones.filter((o) => o.tipo !== 'decision_socio_unico'),
        (o) => o.tipo,
      ),
    { path: ['obligaciones'], message: 'Obligación repetida' },
  );
export type GenerarCalendarioInput = z.infer<typeof generarCalendarioSchema>;

export const alertasCumplimientoQuerySchema = z
  .object({
    ejercicio: ejercicio63Schema,
    diasAviso: z.coerce.number().int().min(0).max(365).default(30),
    mesesAviso: z.coerce.number().int().min(0).max(24).default(6),
  })
  .strict();
export type AlertasCumplimientoQuery = z.infer<
  typeof alertasCumplimientoQuerySchema
>;

/** Cambiar la fecha exige motivo: deja de seguir el plazo del catálogo. */
export const editarObligacionSchema = z
  .object({
    vencimiento: fecha.optional(),
    responsableId: z.string().uuid().nullable().optional(),
    motivo: texto(500).optional(),
  })
  .strict()
  .refine((d) => d.vencimiento !== undefined || d.responsableId !== undefined, {
    message: 'No hay nada que cambiar',
  })
  .refine((d) => d.vencimiento === undefined || d.motivo !== undefined, {
    path: ['motivo'],
    message: 'Indica el motivo',
  });
export type EditarObligacionInput = z.infer<typeof editarObligacionSchema>;

export const evidenciaObligacionSchema = z
  .object({
    documentoId: z.string().uuid(),
    /** Fecha del hecho: la firma, el acuerdo, el depósito. */
    fecha,
    referencia: texto(240),
  })
  .strict();
export type EvidenciaObligacionInput = z.infer<
  typeof evidenciaObligacionSchema
>;

export const motivo63Schema = z.object({ motivo: texto(500) }).strict();
export type Motivo63Input = z.infer<typeof motivo63Schema>;
