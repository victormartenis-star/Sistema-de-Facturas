/**
 * Fase 60. Operaciones vinculadas y socio único. Reglas puras: importes en
 * céntimos `BigInt`, tipos de interés en puntos básicos y fechas como
 * parámetro. El ERP no trae límites legales: los fija la empresa, con su norma.
 */
import { z } from 'zod';
import { addDays, daysBetween } from './calculo';
import { mulDivRound, repartirCents } from './dinero';
import { deEjercicio64Schema } from './fase64';
import { ejercicio63Schema } from './fase63';
import type { Transiciones } from './maquina-estados';

export const TIPOS_PARTE_VINCULADA = [
  'socio_unico',
  'administrador',
  'sociedad_grupo',
  'asociada',
  'otra',
] as const;
export type TipoParteVinculada = (typeof TIPOS_PARTE_VINCULADA)[number];

export const TIPOS_OPERACION_VINCULADA = [
  'servicios',
  'bienes',
  'cesion_personal',
  'prestamo',
  'intereses',
  'dividendos',
  'otras',
] as const;
export type TipoOperacionVinculada = (typeof TIPOS_OPERACION_VINCULADA)[number];
export const NOMBRE_OPERACION_VINCULADA: Record<
  TipoOperacionVinculada,
  string
> = {
  servicios: 'Servicios',
  bienes: 'Compra o venta de bienes',
  cesion_personal: 'Cesión de personal',
  prestamo: 'Préstamos y cuentas corrientes',
  intereses: 'Intereses',
  dividendos: 'Dividendos',
  otras: 'Otras operaciones',
};

/** `excluida`: el documento no es una operación (p. ej. solo liquida otra). */
export const CLASIFICACIONES_VINCULADA = [
  ...TIPOS_OPERACION_VINCULADA,
  'excluida',
] as const;
export type ClasificacionVinculada = (typeof CLASIFICACIONES_VINCULADA)[number];

export const SENTIDOS_VINCULADA = ['ingreso', 'pago'] as const;
export type SentidoVinculada = (typeof SENTIDOS_VINCULADA)[number];

export const METODOS_VALORACION = [
  'precio_libre_comparable',
  'coste_incrementado',
  'precio_reventa',
  'distribucion_resultado',
  'margen_neto',
  'otro',
] as const;

/** Cuentas de deudas, créditos y cuentas corrientes con partes vinculadas. */
export const CUENTA_VINCULADA_RE =
  /^(16[0-3]|242|252|51[0-3]|532|542|55[12])\d{0,9}$/;
/** Las que obligan a saber de quién son. */
export const CUENTA_CORRIENTE_VINCULADA_RE = /^55[12]/;

/* ───────────────────────────── estados ───────────────────────────── */

export type EstadoOperacionVinculada = 'vigente' | 'anulada';
export const OPERACION_VINCULADA_TRANSITIONS: Transiciones<EstadoOperacionVinculada> =
  { vigente: ['anulada'], anulada: [] };

export type EstadoExpedienteValor =
  'borrador' | 'aprobado' | 'descartado' | 'sustituido';
export const EXPEDIENTE_VALOR_TRANSITIONS: Transiciones<EstadoExpedienteValor> =
  {
    borrador: ['aprobado', 'descartado'],
    aprobado: ['sustituido'],
    descartado: [],
    sustituido: [],
  };

export type EstadoContratoSocio = 'pendiente' | 'inscrito' | 'anulado';
export const CONTRATO_SOCIO_TRANSITIONS: Transiciones<EstadoContratoSocio> = {
  pendiente: ['inscrito', 'anulado'],
  inscrito: ['anulado'],
  anulado: [],
};

export type EstadoInteresVinculado =
  'propuesto' | 'contabilizado' | 'rechazado' | 'anulado';
export const INTERES_VINCULADO_TRANSITIONS: Transiciones<EstadoInteresVinculado> =
  {
    propuesto: ['contabilizado', 'rechazado'],
    contabilizado: ['anulado'],
    rechazado: [],
    anulado: [],
  };

/* ───────────────────────────── operaciones ───────────────────────────── */

/** Sin diferencias de cambio (668 y 768) ni dividendos (760). */
const CUENTA_INTERESES_RE = /^(66[0-5]|76[1-3])/;

const abs = (v: bigint) => (v < 0n ? -v : v);

/**
 * Operación que hay en un asiento sobre una cuenta vinculada, según sus
 * contrapartidas. `neto` es debe menos haber en la cuenta vinculada y
 * `resultado`, debe menos haber en las cuentas 66 y 76 del asiento.
 */
export function clasificarApunteVinculado(a: {
  contrapartidas: readonly string[];
  netoCentimos: bigint;
  resultadoCentimos: bigint;
}): { tipo: ClasificacionVinculada; importeCentimos: bigint } {
  const alguna = (re: RegExp) => a.contrapartidas.some((c) => re.test(c));
  const importeCentimos = abs(a.netoCentimos);
  // La factura ya es la operación; el apunte solo la liquida.
  if (alguna(/^(40|41|43|44)/)) return { tipo: 'excluida', importeCentimos };
  // El interés es el bruto: la cuenta recibe el neto de la retención.
  if (alguna(CUENTA_INTERESES_RE))
    return {
      tipo: 'intereses',
      importeCentimos: abs(a.resultadoCentimos) || importeCentimos,
    };
  if (alguna(/^(526|545|557|760)/))
    return { tipo: 'dividendos', importeCentimos };
  if (alguna(/^[67]/)) return { tipo: 'otras', importeCentimos };
  return { tipo: 'prestamo', importeCentimos };
}

/**
 * Un abono en la cuenta vinculada es dinero recibido si es un préstamo, y una
 * deuda por un gasto o un dividendo si no lo es.
 */
export const sentidoApunteVinculado = (
  tipo: ClasificacionVinculada,
  netoCentimos: bigint,
): SentidoVinculada =>
  netoCentimos < 0n === (tipo === 'prestamo') ? 'ingreso' : 'pago';

/**
 * Operaciones de un asiento en cada una de sus cuentas vinculadas. Los
 * intereses pagados y cobrados no se compensan, y el bruto del asiento se
 * reparte entre sus cuentas en proporción a lo que recibe cada una.
 */
export function operacionesAsientoVinculado(a: {
  cuentas: readonly {
    contrapartidas: readonly string[];
    netoCentimos: bigint;
  }[];
  /** Debe menos haber de las cuentas de gasto por intereses (660 a 665). */
  gastoCentimos: bigint;
  /** Haber menos debe de las de ingreso por intereses (761 a 763). */
  ingresoCentimos: bigint;
}): {
  tipo: ClasificacionVinculada;
  /** Con el signo de su apunte: positivo si nos lo deben. */
  netoCentimos: bigint;
}[][] {
  const base = a.cuentas.map((c) =>
    clasificarApunteVinculado({ ...c, resultadoCentimos: 0n }),
  );
  const repartir = (total: bigint) => {
    const pesos = a.cuentas.map((c, i) =>
      base[i].tipo === 'intereses' ? abs(c.netoCentimos) : 0n,
    );
    const delLado = pesos.map((p, i) =>
      a.cuentas[i].netoCentimos > 0n === total > 0n ? p : 0n,
    );
    return repartirCents(total, delLado.some((p) => p > 0n) ? delLado : pesos);
  };
  const hay = base.some((b) => b.tipo === 'intereses');
  const partes = hay
    ? [repartir(-a.gastoCentimos), repartir(a.ingresoCentimos)]
    : [];
  return a.cuentas.map((c, i) => {
    const { tipo } = base[i];
    if (tipo !== 'intereses') return [{ tipo, netoCentimos: c.netoCentimos }];
    const intereses = partes
      .filter((p) => p[i] !== 0n)
      .map((p) => ({ tipo, netoCentimos: p[i] }));
    if (intereses.length) return intereses;
    // El interés es de las otras cuentas: aquí solo se mueve lo demás.
    const { tipo: resto } = clasificarApunteVinculado({
      contrapartidas: c.contrapartidas.filter(
        (x) => !CUENTA_INTERESES_RE.test(x),
      ),
      netoCentimos: c.netoCentimos,
      resultadoCentimos: 0n,
    });
    return [{ tipo: resto, netoCentimos: c.netoCentimos }];
  });
}

export interface OperacionVinculada {
  parteId: string;
  tipo: ClasificacionVinculada;
  sentido: SentidoVinculada;
  /** Con signo: una factura rectificativa resta. */
  importeCentimos: bigint;
}
export interface ResumenTipoVinculado {
  tipo: TipoOperacionVinculada;
  ingresosCentimos: bigint;
  pagosCentimos: bigint;
  totalCentimos: bigint;
  operaciones: number;
}
export interface ResumenParteVinculada {
  parteId: string;
  tipos: ResumenTipoVinculado[];
  totalCentimos: bigint;
}

/** Importes por persona y tipo. Ingresos y pagos se suman, no se compensan. */
export function agregarOperacionesVinculadas(
  operaciones: readonly OperacionVinculada[],
): ResumenParteVinculada[] {
  const partes = new Map<
    string,
    Map<TipoOperacionVinculada, ResumenTipoVinculado>
  >();
  for (const o of operaciones) {
    if (o.tipo === 'excluida') continue;
    const tipos = partes.get(o.parteId) ?? new Map();
    partes.set(o.parteId, tipos);
    const t: ResumenTipoVinculado = tipos.get(o.tipo) ?? {
      tipo: o.tipo,
      ingresosCentimos: 0n,
      pagosCentimos: 0n,
      totalCentimos: 0n,
      operaciones: 0,
    };
    tipos.set(o.tipo, t);
    if (o.sentido === 'ingreso') t.ingresosCentimos += o.importeCentimos;
    else t.pagosCentimos += o.importeCentimos;
    t.totalCentimos += o.importeCentimos;
    t.operaciones++;
  }
  return [...partes]
    .map(([parteId, tipos]) => ({
      parteId,
      tipos: [...tipos.values()].sort(
        (a, b) =>
          TIPOS_OPERACION_VINCULADA.indexOf(a.tipo) -
          TIPOS_OPERACION_VINCULADA.indexOf(b.tipo),
      ),
      totalCentimos: [...tipos.values()].reduce(
        (s, t) => s + t.totalCentimos,
        0n,
      ),
    }))
    .sort((a, b) => (a.parteId < b.parteId ? -1 : 1));
}

/** Para qué sirve un límite: declarar (Modelo 232) o documentar el valor. */
export const FINALIDADES_LIMITE = ['informacion', 'documentacion'] as const;
export type FinalidadLimite = (typeof FINALIDADES_LIMITE)[number];
/** Qué se compara: todo lo de una persona, o lo de una persona y un tipo. */
export const AMBITOS_LIMITE = ['persona', 'persona_tipo'] as const;
export type AmbitoLimite = (typeof AMBITOS_LIMITE)[number];

export interface LimiteVinculadas {
  finalidad: FinalidadLimite;
  ambito: AmbitoLimite;
  limiteCentimos: bigint;
}
export interface SuperacionVinculada extends LimiteVinculadas {
  parteId: string;
  /** Nulo cuando se compara el total de la persona. */
  tipo: TipoOperacionVinculada | null;
  importeCentimos: bigint;
}

/** Límites rebasados. Alcanzar justo el límite no lo supera. */
export function superaUmbralInformacion(
  resumen: readonly ResumenParteVinculada[],
  limites: readonly LimiteVinculadas[],
): SuperacionVinculada[] {
  return limites.flatMap((l) =>
    resumen.flatMap((p) =>
      (l.ambito === 'persona'
        ? [{ tipo: null, importeCentimos: p.totalCentimos }]
        : p.tipos.map((t) => ({
            tipo: t.tipo,
            importeCentimos: t.totalCentimos,
          }))
      )
        .filter((x) => x.importeCentimos > l.limiteCentimos)
        .map((x) => ({ ...l, parteId: p.parteId, ...x })),
    ),
  );
}

/* ───────────────────────────── intereses ───────────────────────────── */

export interface InteresCuentaCorriente {
  /** Suma de saldo deudor (nos deben) y acreedor (debemos) por sus días. */
  numerosDeudores: bigint;
  numerosAcreedores: bigint;
  aFavorCentimos: bigint;
  enContraCentimos: bigint;
  saldoInicialCentimos: bigint;
  saldoFinalCentimos: bigint;
}

/**
 * Intereses de una cuenta corriente por el método de los números: saldo de
 * cada día por el tipo anual. Los días de saldo deudor y acreedor no se
 * compensan. Cada lado se redondea una sola vez, al final.
 */
export function interesesMercadoCuentaCorriente(p: {
  desde: string;
  hasta: string;
  /** Debe menos haber antes de `desde`. */
  saldoInicialCentimos: bigint;
  movimientos: readonly { fecha: string; importeCentimos: bigint }[];
  tipoPb: bigint;
  baseDias: 360 | 365;
}): InteresCuentaCorriente {
  if (p.hasta < p.desde) throw new RangeError('El periodo está invertido');
  const porDia = new Map<string, bigint>();
  for (const m of p.movimientos) {
    if (m.fecha < p.desde || m.fecha > p.hasta)
      throw new RangeError('Hay un movimiento fuera del periodo');
    porDia.set(m.fecha, (porDia.get(m.fecha) ?? 0n) + m.importeCentimos);
  }
  let saldo = p.saldoInicialCentimos;
  let deudores = 0n;
  let acreedores = 0n;
  const acumular = (desde: string, hastaExcluido: string) => {
    const dias = BigInt(daysBetween(desde, hastaExcluido));
    if (saldo > 0n) deudores += saldo * dias;
    else acreedores -= saldo * dias;
  };
  let dia = p.desde;
  for (const [fecha, importe] of [...porDia].sort(([a], [b]) =>
    a < b ? -1 : 1,
  )) {
    acumular(dia, fecha);
    saldo += importe;
    dia = fecha;
  }
  acumular(dia, addDays(p.hasta, 1));
  const interes = (numeros: bigint) =>
    mulDivRound(numeros, p.tipoPb, 10_000n * BigInt(p.baseDias));
  return {
    numerosDeudores: deudores,
    numerosAcreedores: acreedores,
    aFavorCentimos: interes(deudores),
    enContraCentimos: interes(acreedores),
    saldoInicialCentimos: p.saldoInicialCentimos,
    saldoFinalCentimos: saldo,
  };
}

export interface ApunteInteres {
  cuenta: string;
  debeCentimos: bigint;
  haberCentimos: bigint;
}

/**
 * Asiento de los intereses contra la propia cuenta corriente. La retención
 * solo se practica sobre lo que paga la empresa.
 */
export function asientoInteresesVinculados(p: {
  cuenta: string;
  cuentaGasto: string | null;
  cuentaIngreso: string | null;
  aFavorCentimos: bigint;
  enContraCentimos: bigint;
  retencionPb: bigint;
}): { retencionCentimos: bigint; lineas: ApunteInteres[] } {
  const retencionCentimos = mulDivRound(
    p.enContraCentimos,
    p.retencionPb,
    10_000n,
  );
  const neto = p.aFavorCentimos - p.enContraCentimos + retencionCentimos;
  const lado = (cuenta: string, importe: bigint): ApunteInteres => ({
    cuenta,
    debeCentimos: importe > 0n ? importe : 0n,
    haberCentimos: importe < 0n ? -importe : 0n,
  });
  return {
    retencionCentimos,
    lineas: [
      lado(p.cuentaGasto ?? '', p.enContraCentimos),
      lado(p.cuentaIngreso ?? '', -p.aFavorCentimos),
      lado('4751', -retencionCentimos),
      lado(p.cuenta, neto),
    ].filter((l) => l.debeCentimos !== 0n || l.haberCentimos !== 0n),
  };
}

/* ───────────────────────────── avisos ───────────────────────────── */

export const AVISOS_VINCULADAS = [
  'sin_limites',
  'umbral_informacion',
  'umbral_documentacion',
  'saldo_sin_documentar',
  'cuenta_sin_parte',
  'contrato_sin_inscribir',
] as const;
export type CodigoAvisoVinculadas = (typeof AVISOS_VINCULADAS)[number];
export interface AvisoVinculadas {
  codigo: CodigoAvisoVinculadas;
  parteId?: string;
  tipo?: TipoOperacionVinculada | null;
  cuenta?: string;
  contratoId?: string;
  importeCentimos?: bigint;
  limiteCentimos?: bigint;
}

/** Un saldo se documenta con un expediente aprobado de préstamo. */
export function avisosVinculadas(p: {
  hayLimites: boolean;
  superaciones: readonly SuperacionVinculada[];
  saldos: readonly {
    cuenta: string;
    parteId: string | null;
    saldoCentimos: bigint;
  }[];
  /** Expedientes aprobados del ejercicio. */
  expedientes: readonly { parteId: string; tipo: TipoOperacionVinculada }[];
  contratosPendientes: readonly { id: string; parteId: string }[];
}): AvisoVinculadas[] {
  const documentado = (parteId: string, tipo: TipoOperacionVinculada) =>
    p.expedientes.some((e) => e.parteId === parteId && e.tipo === tipo);
  const avisos: AvisoVinculadas[] = p.hayLimites
    ? []
    : [{ codigo: 'sin_limites' }];
  for (const s of p.superaciones) {
    const { parteId, tipo, importeCentimos, limiteCentimos } = s;
    if (s.finalidad === 'informacion')
      avisos.push({
        codigo: 'umbral_informacion',
        parteId,
        tipo,
        importeCentimos,
        limiteCentimos,
      });
    // El total de una persona no se documenta en un único expediente.
    else if (tipo === null || !documentado(parteId, tipo))
      avisos.push({
        codigo: 'umbral_documentacion',
        parteId,
        tipo,
        importeCentimos,
        limiteCentimos,
      });
  }
  for (const s of p.saldos) {
    if (s.saldoCentimos === 0n) continue;
    const { cuenta, saldoCentimos: importeCentimos } = s;
    if (s.parteId === null)
      avisos.push({ codigo: 'cuenta_sin_parte', cuenta, importeCentimos });
    else if (!documentado(s.parteId, 'prestamo'))
      avisos.push({
        codigo: 'saldo_sin_documentar',
        parteId: s.parteId,
        cuenta,
        importeCentimos,
      });
  }
  for (const c of p.contratosPendientes)
    avisos.push({
      codigo: 'contrato_sin_inscribir',
      parteId: c.parteId,
      contratoId: c.id,
    });
  return avisos;
}

/* ───────────────────────────── entradas ───────────────────────────── */

const texto = (tope: number) => z.string().trim().min(3).max(tope);
const fecha = z.string().date();
const uuid = z.string().uuid();
const importe = z
  .string()
  .regex(/^[1-9]\d{0,13}$/, 'Céntimos enteros mayores que cero, en texto');
const puntosBasicos = z.number().int().min(0).max(10_000);
const tipoOperacion = z.enum(TIPOS_OPERACION_VINCULADA);
const cuentaDe = (re: RegExp) => z.string().regex(re, 'Cuenta no válida');

export const vinculadasQuerySchema = deEjercicio64Schema;
export type VinculadasQuery = z.infer<typeof vinculadasQuerySchema>;

export const operacionesVinculadasQuerySchema = z
  .object({
    ejercicio: ejercicio63Schema,
    parteId: uuid.optional(),
    tipo: z.enum(CLASIFICACIONES_VINCULADA).optional(),
    limite: z.coerce.number().int().min(1).max(500).default(200),
    desplazamiento: z.coerce.number().int().min(0).max(1_000_000).default(0),
  })
  .strict();
export type OperacionesVinculadasQuery = z.infer<
  typeof operacionesVinculadasQuerySchema
>;

export const cuadreVinculadasQuerySchema = z
  .object({ ejercicio: ejercicio63Schema, grupoId: uuid })
  .strict();
export type CuadreVinculadasQuery = z.infer<typeof cuadreVinculadasQuerySchema>;

export const crearParteVinculadaSchema = z
  .object({
    contactoId: uuid,
    tipo: z.enum(TIPOS_PARTE_VINCULADA),
    motivo: texto(500),
    desde: fecha,
  })
  .strict();
export type CrearParteVinculadaInput = z.infer<
  typeof crearParteVinculadaSchema
>;

export const cerrarParteVinculadaSchema = z
  .object({ hasta: fecha, motivo: texto(500) })
  .strict();
export type CerrarParteVinculadaInput = z.infer<
  typeof cerrarParteVinculadaSchema
>;

export const marcarCuentaVinculadaSchema = z
  .object({ parteId: uuid, cuenta: cuentaDe(CUENTA_VINCULADA_RE) })
  .strict();
export type MarcarCuentaVinculadaInput = z.infer<
  typeof marcarCuentaVinculadaSchema
>;

export const motivoVinculadasSchema = z.object({ motivo: texto(500) }).strict();
export type MotivoVinculadasInput = z.infer<typeof motivoVinculadasSchema>;

export const crearOperacionVinculadaSchema = z
  .object({
    parteId: uuid,
    fecha,
    tipo: tipoOperacion,
    sentido: z.enum(SENTIDOS_VINCULADA),
    importeCentimos: importe,
    descripcion: texto(240),
  })
  .strict();
export type CrearOperacionVinculadaInput = z.infer<
  typeof crearOperacionVinculadaSchema
>;

export const clasificarOperacionVinculadaSchema = z
  .object({
    origen: z.enum(['factura', 'apunte']),
    origenId: uuid,
    tipo: z.enum(CLASIFICACIONES_VINCULADA),
    motivo: texto(240),
  })
  .strict();
export type ClasificarOperacionVinculadaInput = z.infer<
  typeof clasificarOperacionVinculadaSchema
>;

export const fijarLimiteVinculadasSchema = z
  .object({
    ejercicio: ejercicio63Schema,
    finalidad: z.enum(FINALIDADES_LIMITE),
    ambito: z.enum(AMBITOS_LIMITE),
    limiteCentimos: importe,
    baseLegal: texto(240),
  })
  .strict();
export type FijarLimiteVinculadasInput = z.infer<
  typeof fijarLimiteVinculadasSchema
>;

export const crearExpedienteValorSchema = z
  .object({
    ejercicio: ejercicio63Schema,
    parteId: uuid,
    tipo: tipoOperacion,
    metodo: z.enum(METODOS_VALORACION),
    comparables: z
      .array(
        z
          .object({
            descripcion: texto(240),
            fuente: texto(240),
            /** Precio, margen o tipo del comparable, tal como se publica. */
            valor: z.string().trim().min(1).max(60),
          })
          .strict(),
      )
      .min(1)
      .max(50),
    conclusion: texto(4_000),
    documentoId: uuid,
  })
  .strict();
export type CrearExpedienteValorInput = z.infer<
  typeof crearExpedienteValorSchema
>;

const conMotivo = <T extends { estado: string; motivo?: string }>(
  d: T,
  sinMotivo: string,
) => d.estado === sinMotivo || d.motivo !== undefined;
const FALTA_MOTIVO = { message: 'Indica el motivo', path: ['motivo'] };

export const decidirExpedienteValorSchema = z
  .object({
    estado: z.enum(['aprobado', 'descartado']),
    motivo: texto(500).optional(),
  })
  .strict()
  .refine((d) => conMotivo(d, 'aprobado'), FALTA_MOTIVO);
export type DecidirExpedienteValorInput = z.infer<
  typeof decidirExpedienteValorSchema
>;

export const crearContratoSocioSchema = z
  .object({
    parteId: uuid,
    fecha,
    objeto: texto(240),
    condiciones: texto(4_000),
    importeCentimos: importe.optional(),
    documentoId: uuid,
  })
  .strict();
export type CrearContratoSocioInput = z.infer<typeof crearContratoSocioSchema>;

export const decidirContratoSocioSchema = z
  .object({
    estado: z.enum(['inscrito', 'anulado']),
    /** Día en que se transcribe al libro registro. */
    fecha: fecha.optional(),
    motivo: texto(500).optional(),
  })
  .strict()
  .refine((d) => conMotivo(d, 'inscrito'), FALTA_MOTIVO)
  .refine((d) => (d.estado === 'inscrito') === (d.fecha !== undefined), {
    message: 'La fecha se indica al inscribir',
    path: ['fecha'],
  });
export type DecidirContratoSocioInput = z.infer<
  typeof decidirContratoSocioSchema
>;

export const proponerInteresesSchema = z
  .object({
    /** Cuenta vinculada marcada (su id, no su código). */
    cuentaVinculadaId: uuid,
    desde: fecha,
    hasta: fecha,
    tipoPb: puntosBasicos.min(1),
    baseDias: z.union([z.literal(360), z.literal(365)]).default(365),
    /** De dónde sale el tipo de mercado. */
    fundamento: texto(500),
    retencionPb: puntosBasicos,
    cuentaGasto: cuentaDe(/^662\d{0,9}$/).optional(),
    cuentaIngreso: cuentaDe(/^762\d{0,9}$/).optional(),
  })
  .strict()
  .refine((d) => d.hasta >= d.desde, {
    message: 'El periodo está invertido',
    path: ['hasta'],
  })
  .refine((d) => d.desde.slice(0, 4) === d.hasta.slice(0, 4), {
    message: 'El periodo no puede cruzar dos ejercicios',
    path: ['hasta'],
  });
export type ProponerInteresesInput = z.infer<typeof proponerInteresesSchema>;

export const decidirInteresesSchema = z
  .object({
    estado: z.enum(['contabilizado', 'rechazado', 'anulado']),
    motivo: texto(240).optional(),
  })
  .strict()
  .refine((d) => conMotivo(d, 'contabilizado'), FALTA_MOTIVO);
export type DecidirInteresesInput = z.infer<typeof decidirInteresesSchema>;
