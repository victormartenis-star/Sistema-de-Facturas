import { z } from 'zod';
import { centsToNumeric } from './dinero';

/*
 * Opción 4 · Tramo 53.0 — Blindaje del libro mayor y libros oficiales.
 *
 * Funciones puras y deterministas (sin base de datos ni reloj), importes en
 * céntimos `bigint`:
 *  - `siguienteNumeroAsiento`: numeración correlativa por empresa y ejercicio,
 *    con el número 1 reservado a la apertura cuando el ejercicio tiene
 *    continuidad (la empresa tuvo asientos el ejercicio anterior).
 *  - `verificarCorrelatividad`: huecos de la numeración y estado de la apertura.
 *  - `periodoSaldo`, `agregarApuntesPorCuenta`, `reconstruirSaldos`,
 *    `compararSaldos`: saldos mensuales precalculados (ADR-F2) por empresa,
 *    ejercicio, mes y cuenta, y su verificación por reconstrucción.
 *  - `serializarLibro` y `paginarLibroDiario`: contenido canónico de los
 *    libros oficiales (la API calcula su hash SHA-256) y paginación con
 *    «suma y sigue».
 * Los contratos HTTP llevan los importes como texto en céntimos.
 */

/* ─────────────────────────── numeración ─────────────────────────── */

/** Origen del asiento de apertura del ejercicio (número 1 reservado). */
export const ORIGEN_APERTURA = 'apertura_ejercicio';
/** Orígenes que van al período de cierre (13) en los saldos mensuales. */
export const ORIGENES_CIERRE = [
  'regularizacion_ejercicio',
  'cierre_ejercicio',
] as const;
/** Período de los saldos de apertura. */
export const MES_APERTURA = 0;
/** Período de los saldos de regularización y cierre del ejercicio. */
export const MES_CIERRE = 13;

export interface EstadoNumeracion {
  /** Mayor número ya usado en el ejercicio (0 si no hay asientos). */
  maximo: number;
  /** El número 1 del ejercicio sigue libre. */
  unoLibre: boolean;
  /**
   * El ejercicio tiene continuidad (hubo asientos el ejercicio anterior):
   * el número 1 queda reservado a la apertura.
   */
  aperturaReservada: boolean;
  /** El asiento que se numera es una apertura. */
  esApertura: boolean;
}

/**
 * Número del siguiente asiento. La apertura toma el 1 si está libre; el resto
 * de asientos siguen al mayor número usado, empezando en el 2 cuando el 1
 * está reservado. Una segunda apertura (tras revertir el cierre) sigue al
 * mayor número: el 1 ya lo tiene la primera, aunque esté anulada.
 */
export function siguienteNumeroAsiento(e: EstadoNumeracion): number {
  if (!Number.isInteger(e.maximo) || e.maximo < 0) {
    throw new RangeError('El mayor número usado debe ser un entero ≥ 0');
  }
  if (e.esApertura && e.unoLibre) return 1;
  const base =
    e.aperturaReservada && e.unoLibre ? Math.max(e.maximo, 1) : e.maximo;
  return base + 1;
}

export interface Correlatividad {
  correlativa: boolean;
  asientos: number;
  primero: number | null;
  ultimo: number | null;
  /** Números que faltan entre 1 y el último (como mucho, los 100 primeros). */
  huecos: number[];
  totalHuecos: number;
  /** El 1 está reservado y todavía no hay apertura (no cuenta como hueco). */
  aperturaPendiente: boolean;
  /**
   * Aviso (no rompe la correlatividad): el 1 estaba reservado y lo tiene un
   * asiento que no es la apertura. Pasa si el ejercicio anterior se carga
   * después (importación histórica); los asientos son inmutables, así que no
   * puede bloquear los libros.
   */
  unoNoEsApertura: boolean;
}

const MAX_HUECOS_LISTADOS = 100;

/**
 * Comprueba que los números de un ejercicio no tengan huecos. Con la apertura
 * reservada, la falta del 1 se informa como apertura pendiente, no como hueco.
 */
export function verificarCorrelatividad(entrada: {
  numeros: readonly number[];
  aperturaReservada: boolean;
  /** Origen del asiento número 1 (null si no existe). */
  origenNumeroUno: string | null;
}): Correlatividad {
  const numeros = [...new Set(entrada.numeros)].sort((a, b) => a - b);
  if (numeros.some((n) => !Number.isInteger(n) || n < 1)) {
    throw new RangeError('Los números de asiento son enteros ≥ 1');
  }
  const ultimo = numeros.length ? numeros[numeros.length - 1] : null;
  const presentes = new Set(numeros);
  const aperturaPendiente = entrada.aperturaReservada && !presentes.has(1);
  const huecos: number[] = [];
  let totalHuecos = 0;
  for (let n = aperturaPendiente ? 2 : 1; ultimo !== null && n <= ultimo; n++) {
    if (presentes.has(n)) continue;
    totalHuecos++;
    if (huecos.length < MAX_HUECOS_LISTADOS) huecos.push(n);
  }
  const unoNoEsApertura =
    entrada.aperturaReservada &&
    presentes.has(1) &&
    entrada.origenNumeroUno !== ORIGEN_APERTURA;
  return {
    correlativa: totalHuecos === 0,
    asientos: numeros.length,
    primero: numeros.length ? numeros[0] : null,
    ultimo,
    huecos,
    totalHuecos,
    aperturaPendiente,
    unoNoEsApertura,
  };
}

/* ─────────────────────────── saldos mensuales ─────────────────────────── */

/**
 * Período de saldo de un asiento: 0 la apertura, 13 la regularización y el
 * cierre, y el mes de la fecha el resto. Un contra-asiento va al mes de SU
 * fecha (como en el diario: no toca un mes que puede estar cerrado), salvo el
 * de una apertura o un cierre, que sigue al original en los períodos 0 y 13.
 */
export function periodoSaldo(a: {
  origen: string;
  /** Origen del asiento anulado (solo en contra-asientos). */
  origenAnulado?: string | null;
  /** Mes natural de la fecha del asiento (1–12). */
  mes: number;
}): number {
  if (!Number.isInteger(a.mes) || a.mes < 1 || a.mes > 12) {
    throw new RangeError('El mes del asiento debe estar entre 1 y 12');
  }
  const origen =
    a.origen === 'anulacion' && a.origenAnulado ? a.origenAnulado : a.origen;
  if (origen === ORIGEN_APERTURA) return MES_APERTURA;
  if ((ORIGENES_CIERRE as readonly string[]).includes(origen))
    return MES_CIERRE;
  return a.mes;
}

export interface ApunteSaldo {
  cuentaId: string;
  debeCentimos: bigint;
  haberCentimos: bigint;
}

export interface SaldoMensual {
  mes: number;
  cuentaId: string;
  debeCentimos: bigint;
  haberCentimos: bigint;
  lineas: number;
}

function exigirNoNegativo(c: bigint, que: string): void {
  if (c < 0n) throw new RangeError(`${que} no puede ser negativo`);
}

/** Suma por cuenta los apuntes de un asiento (lo que se acumula al contabilizar). */
export function agregarApuntesPorCuenta(apuntes: readonly ApunteSaldo[]): {
  cuentaId: string;
  debeCentimos: bigint;
  haberCentimos: bigint;
  lineas: number;
}[] {
  const porCuenta = new Map<
    string,
    {
      cuentaId: string;
      debeCentimos: bigint;
      haberCentimos: bigint;
      lineas: number;
    }
  >();
  for (const a of apuntes) {
    exigirNoNegativo(a.debeCentimos, 'El debe');
    exigirNoNegativo(a.haberCentimos, 'El haber');
    const f = porCuenta.get(a.cuentaId) ?? {
      cuentaId: a.cuentaId,
      debeCentimos: 0n,
      haberCentimos: 0n,
      lineas: 0,
    };
    f.debeCentimos += a.debeCentimos;
    f.haberCentimos += a.haberCentimos;
    f.lineas += 1;
    porCuenta.set(a.cuentaId, f);
  }
  return [...porCuenta.values()].sort((x, y) =>
    x.cuentaId.localeCompare(y.cuentaId),
  );
}

export interface MovimientoAgrupado {
  /** Mes natural de los asientos agrupados (1–12). */
  mes: number;
  origen: string;
  origenAnulado: string | null;
  cuentaId: string;
  debeCentimos: bigint;
  haberCentimos: bigint;
  lineas: number;
}

function claveSaldo(mes: number, cuentaId: string): string {
  return `${mes}|${cuentaId}`;
}

function ordenarSaldos<T extends { mes: number; cuentaId: string }>(
  filas: T[],
): T[] {
  return filas.sort(
    (a, b) => a.mes - b.mes || a.cuentaId.localeCompare(b.cuentaId),
  );
}

/**
 * Reconstruye los saldos mensuales desde el mayor (movimientos ya agrupados
 * por mes natural, origen y cuenta), con la misma regla de período que al
 * contabilizar.
 */
export function reconstruirSaldos(
  movs: readonly MovimientoAgrupado[],
): SaldoMensual[] {
  const acc = new Map<string, SaldoMensual>();
  for (const m of movs) {
    exigirNoNegativo(m.debeCentimos, 'El debe');
    exigirNoNegativo(m.haberCentimos, 'El haber');
    const mes = periodoSaldo(m);
    const k = claveSaldo(mes, m.cuentaId);
    const f = acc.get(k) ?? {
      mes,
      cuentaId: m.cuentaId,
      debeCentimos: 0n,
      haberCentimos: 0n,
      lineas: 0,
    };
    f.debeCentimos += m.debeCentimos;
    f.haberCentimos += m.haberCentimos;
    f.lineas += m.lineas;
    acc.set(k, f);
  }
  return ordenarSaldos([...acc.values()]);
}

export interface DiferenciaSaldo {
  mes: number;
  cuentaId: string;
  debeMaterializado: bigint;
  debeReconstruido: bigint;
  haberMaterializado: bigint;
  haberReconstruido: bigint;
  lineasMaterializadas: number;
  lineasReconstruidas: number;
}

/**
 * Diferencias entre los saldos precalculados y los reconstruidos. Una fila
 * que falta en un lado cuenta como cero; filas a cero en ambos se ignoran.
 */
export function compararSaldos(
  materializados: readonly SaldoMensual[],
  reconstruidos: readonly SaldoMensual[],
): DiferenciaSaldo[] {
  const mat = new Map(
    materializados.map((s) => [claveSaldo(s.mes, s.cuentaId), s]),
  );
  const rec = new Map(
    reconstruidos.map((s) => [claveSaldo(s.mes, s.cuentaId), s]),
  );
  const diferencias: DiferenciaSaldo[] = [];
  for (const k of new Set([...mat.keys(), ...rec.keys()])) {
    const m = mat.get(k);
    const r = rec.get(k);
    const d: DiferenciaSaldo = {
      mes: (m ?? r)!.mes,
      cuentaId: (m ?? r)!.cuentaId,
      debeMaterializado: m?.debeCentimos ?? 0n,
      debeReconstruido: r?.debeCentimos ?? 0n,
      haberMaterializado: m?.haberCentimos ?? 0n,
      haberReconstruido: r?.haberCentimos ?? 0n,
      lineasMaterializadas: m?.lineas ?? 0,
      lineasReconstruidas: r?.lineas ?? 0,
    };
    if (
      d.debeMaterializado !== d.debeReconstruido ||
      d.haberMaterializado !== d.haberReconstruido ||
      d.lineasMaterializadas !== d.lineasReconstruidas
    ) {
      diferencias.push(d);
    }
  }
  return ordenarSaldos(diferencias);
}

/* ─────────────────────────── libros oficiales ─────────────────────────── */

export const LIBROS_OFICIALES = [
  'diario',
  'mayor',
  'sumas_saldos',
  'inventarios_cuentas_anuales',
] as const;
export type LibroOficial = (typeof LIBROS_OFICIALES)[number];

/** Libros que el Tramo 53.0 genera; inventarios y cuentas anuales llegan en la Fase 64. */
export const LIBROS_OFICIALES_SOPORTADOS: readonly LibroOficial[] = [
  'diario',
  'mayor',
  'sumas_saldos',
];

export const ESTADOS_LIBRO_OFICIAL = [
  'generado',
  'presentado',
  'legalizado',
  'rechazado',
  'sustituido',
] as const;
export type EstadoLibroOficial = (typeof ESTADOS_LIBRO_OFICIAL)[number];

/**
 * generado → presentado (Registro Mercantil) → legalizado | rechazado;
 * una edición generada o rechazada queda sustituida por la siguiente.
 */
export const LIBRO_OFICIAL_TRANSITIONS: Readonly<
  Record<EstadoLibroOficial, readonly EstadoLibroOficial[]>
> = {
  generado: ['presentado', 'sustituido'],
  presentado: ['legalizado', 'rechazado'],
  rechazado: ['sustituido'],
  legalizado: [],
  sustituido: [],
};

/** Estados que impiden generar una edición nueva del mismo libro. */
export const ESTADOS_LIBRO_BLOQUEANTES: readonly EstadoLibroOficial[] = [
  'presentado',
  'legalizado',
];

export const CODIGOS_ERROR_LIBRO_MAYOR = {
  huecos: 'LEDGER_NUMBERING_GAPS',
  descuadre: 'LEDGER_BALANCES_MISMATCH',
  noSoportado: 'OFFICIAL_BOOK_UNSUPPORTED',
  yaPresentado: 'OFFICIAL_BOOK_ALREADY_PRESENTED',
  noOficial: 'OFFICIAL_BOOK_NOT_OFFICIAL',
  ejercicioAbierto: 'FISCAL_YEAR_OPEN',
  referenciaObligatoria: 'OFFICIAL_BOOK_REGISTRY_REFERENCE_REQUIRED',
  noEncontrado: 'OFFICIAL_BOOK_NOT_FOUND',
  vacio: 'OFFICIAL_BOOK_EMPTY',
  obsoleto: 'OFFICIAL_BOOK_STALE',
} as const;

export interface ApunteLibro {
  cuenta: string;
  debeCentimos: bigint;
  haberCentimos: bigint;
  concepto?: string | null;
}

export interface AsientoLibro {
  numero: number;
  /** AAAA-MM-DD */
  fecha: string;
  concepto: string;
  origen: string;
  apuntes: readonly ApunteLibro[];
}

export interface ContenidoLibro {
  /** Texto canónico (una línea por registro, separador `|`, céntimos enteros). */
  contenido: string;
  asientos: number;
  primerNumero: number | null;
  ultimoNumero: number | null;
  totalDebeCentimos: bigint;
  totalHaberCentimos: bigint;
}

/** Texto de un campo libre sin separadores ni saltos (canonicalización). */
export function campoLibro(s: string | null | undefined): string {
  return (s ?? '').replace(/[|\s]+/g, ' ').trim();
}

/** Presentación en euros del registro canónico para PDF/RTF, sin flotantes. */
export function mostrarLineaLibro(linea: string): string {
  const campos = linea.split('|');
  const importes =
    campos[0] === 'L'
      ? [4, 5]
      : campos[0] === 'M'
        ? [4, 5, 6]
        : campos[0] === 'S'
          ? [2, 3, 4]
          : campos[0] === 'T'
            ? [1, 2]
            : [];
  for (const i of importes) {
    campos[i] = centsToNumeric(BigInt(campos[i])).replace('.', ',');
  }
  return campos.join(' | ');
}

/**
 * Contenido canónico de un libro: el mismo mayor da siempre el mismo texto
 * (y por tanto el mismo hash). Diario: por número de asiento. Mayor: por
 * cuenta y, dentro, por número. Sumas y saldos: una fila por cuenta.
 */
export function serializarLibro(
  libro: LibroOficial,
  ejercicio: number,
  asientos: readonly AsientoLibro[],
): ContenidoLibro {
  if (!LIBROS_OFICIALES_SOPORTADOS.includes(libro)) {
    throw new RangeError(`El libro ${libro} no se genera en este tramo`);
  }
  const ordenados = [...asientos].sort((a, b) => a.numero - b.numero);
  let debe = 0n;
  let haber = 0n;
  for (const a of ordenados) {
    for (const p of a.apuntes) {
      exigirNoNegativo(p.debeCentimos, 'El debe');
      exigirNoNegativo(p.haberCentimos, 'El haber');
      debe += p.debeCentimos;
      haber += p.haberCentimos;
    }
  }
  const lineas: string[] = [`LIBRO|${libro}|${ejercicio}`];
  if (libro === 'diario') {
    for (const a of ordenados) {
      lineas.push(
        `A|${a.numero}|${a.fecha}|${a.origen}|${campoLibro(a.concepto)}`,
      );
      a.apuntes.forEach((p, i) =>
        lineas.push(
          `L|${a.numero}|${i + 1}|${p.cuenta}|${p.debeCentimos}|${p.haberCentimos}|${campoLibro(p.concepto)}`,
        ),
      );
    }
  } else {
    const porCuenta = new Map<string, { a: AsientoLibro; p: ApunteLibro }[]>();
    for (const a of ordenados) {
      for (const p of a.apuntes) {
        const l = porCuenta.get(p.cuenta) ?? [];
        l.push({ a, p });
        porCuenta.set(p.cuenta, l);
      }
    }
    const cuentas = [...porCuenta.keys()].sort();
    for (const cuenta of cuentas) {
      const movs = porCuenta.get(cuenta)!;
      let d = 0n;
      let h = 0n;
      for (const { a, p } of movs) {
        d += p.debeCentimos;
        h += p.haberCentimos;
        if (libro === 'mayor') {
          lineas.push(
            `M|${cuenta}|${a.numero}|${a.fecha}|${p.debeCentimos}|${p.haberCentimos}|${d - h}|${campoLibro(p.concepto ?? a.concepto)}`,
          );
        }
      }
      lineas.push(`S|${cuenta}|${d}|${h}|${d - h}`);
    }
  }
  lineas.push(`T|${debe}|${haber}`);
  return {
    contenido: lineas.join('\n') + '\n',
    asientos: ordenados.length,
    primerNumero: ordenados.length ? ordenados[0].numero : null,
    ultimoNumero: ordenados.length
      ? ordenados[ordenados.length - 1].numero
      : null,
    totalDebeCentimos: debe,
    totalHaberCentimos: haber,
  };
}

export interface PaginaLibroDiario {
  pagina: number;
  apuntes: { numero: number; fecha: string; apunte: ApunteLibro }[];
  sumaAnteriorDebe: bigint;
  sumaAnteriorHaber: bigint;
  sumaPaginaDebe: bigint;
  sumaPaginaHaber: bigint;
  /** «Suma y sigue» al pie de la página. */
  sumaYSigueDebe: bigint;
  sumaYSigueHaber: bigint;
}

/** Pagina el diario en páginas de `apuntesPorPagina` apuntes con «suma y sigue». */
export function paginarLibroDiario(
  asientos: readonly AsientoLibro[],
  apuntesPorPagina: number,
): PaginaLibroDiario[] {
  if (!Number.isInteger(apuntesPorPagina) || apuntesPorPagina < 1) {
    throw new RangeError('Los apuntes por página deben ser un entero ≥ 1');
  }
  const planos = [...asientos]
    .sort((a, b) => a.numero - b.numero)
    .flatMap((a) =>
      a.apuntes.map((apunte) => ({ numero: a.numero, fecha: a.fecha, apunte })),
    );
  const paginas: PaginaLibroDiario[] = [];
  let accD = 0n;
  let accH = 0n;
  for (let i = 0; i < planos.length; i += apuntesPorPagina) {
    const trozo = planos.slice(i, i + apuntesPorPagina);
    const d = trozo.reduce((s, x) => s + x.apunte.debeCentimos, 0n);
    const h = trozo.reduce((s, x) => s + x.apunte.haberCentimos, 0n);
    paginas.push({
      pagina: paginas.length + 1,
      apuntes: trozo,
      sumaAnteriorDebe: accD,
      sumaAnteriorHaber: accH,
      sumaPaginaDebe: d,
      sumaPaginaHaber: h,
      sumaYSigueDebe: accD + d,
      sumaYSigueHaber: accH + h,
    });
    accD += d;
    accH += h;
  }
  return paginas;
}

/* ─────────────────────────── contratos HTTP ─────────────────────────── */

const ejercicio = z.coerce.number().int().min(2000).max(2100);

export const ejercicioLibroQuerySchema = z.object({ ejercicio }).strict();
export type EjercicioLibroQuery = z.infer<typeof ejercicioLibroQuerySchema>;

export const saldosMensualesQuerySchema = z
  .object({ ejercicio, mes: z.coerce.number().int().min(0).max(13).optional() })
  .strict();
export type SaldosMensualesQuery = z.infer<typeof saldosMensualesQuerySchema>;

export const saldosVerificarSchema = z
  .object({ ejercicio: z.number().int().min(2000).max(2100) })
  .strict();
export type SaldosVerificarInput = z.infer<typeof saldosVerificarSchema>;

export const libroOficialGenerarSchema = z
  .object({
    ejercicio: z.number().int().min(2000).max(2100),
    libro: z.enum(LIBROS_OFICIALES),
    /**
     * Libro para legalizar (exige el ejercicio cerrado). Mientras el ERP no
     * sea el libro oficial (ADR-F5) se generan en sombra (`false`).
     */
    oficial: z.boolean().default(false),
  })
  .strict();
export type LibroOficialGenerarInput = z.input<
  typeof libroOficialGenerarSchema
>;

export const libroOficialListQuerySchema = z
  .object({
    ejercicio: ejercicio.optional(),
    libro: z.enum(LIBROS_OFICIALES).optional(),
  })
  .strict();
export type LibroOficialListQuery = z.infer<typeof libroOficialListQuerySchema>;

export const libroOficialExportQuerySchema = z
  .object({
    formato: z.enum(['txt', 'pdf', 'rtf']),
  })
  .strict();
export type LibroOficialExportQuery = z.infer<
  typeof libroOficialExportQuerySchema
>;

export const libroOficialEstadoSchema = z
  .object({
    estado: z.enum(['presentado', 'legalizado', 'rechazado']),
    /** Número de entrada o de legalización del Registro Mercantil. */
    referenciaRegistro: z.string().trim().min(1).max(80).optional(),
    motivo: z.string().trim().min(1).max(240).optional(),
  })
  .strict();
export type LibroOficialEstadoInput = z.infer<typeof libroOficialEstadoSchema>;

export interface SaldoMensualDto {
  mes: number;
  cuentaId: string;
  cuenta: string;
  debeCentimos: string;
  haberCentimos: string;
  lineas: number;
}

export interface DiferenciaSaldoDto {
  mes: number;
  cuentaId: string;
  debeMaterializado: string;
  debeReconstruido: string;
  haberMaterializado: string;
  haberReconstruido: string;
  lineasMaterializadas: number;
  lineasReconstruidas: number;
}

export interface VerificacionSaldosDto {
  ejercicio: number;
  cuadra: boolean;
  filasMaterializadas: number;
  filasReconstruidas: number;
  diferencias: DiferenciaSaldoDto[];
}

export interface CorrelatividadDto {
  ejercicio: number;
  aperturaReservada: boolean;
  correlativa: boolean;
  asientos: number;
  primero: number | null;
  ultimo: number | null;
  huecos: number[];
  totalHuecos: number;
  aperturaPendiente: boolean;
  unoNoEsApertura: boolean;
}

export interface LibroOficialDto {
  id: string;
  ejercicio: number;
  libro: LibroOficial;
  edicion: number;
  estado: EstadoLibroOficial;
  oficial: boolean;
  hash: string;
  asientos: number;
  primerNumero: number | null;
  ultimoNumero: number | null;
  totalDebeCentimos: string;
  totalHaberCentimos: string;
  generadoEn: string;
  generadoPor: string | null;
  presentadoEn: string | null;
  legalizadoEn: string | null;
  referenciaRegistro: string | null;
  version: number;
}

export interface IntegridadLibroDto {
  id: string;
  hashGuardado: string;
  hashActual: string;
  integro: boolean;
}

export function diferenciaSaldoDto(d: DiferenciaSaldo): DiferenciaSaldoDto {
  return {
    mes: d.mes,
    cuentaId: d.cuentaId,
    debeMaterializado: d.debeMaterializado.toString(),
    debeReconstruido: d.debeReconstruido.toString(),
    haberMaterializado: d.haberMaterializado.toString(),
    haberReconstruido: d.haberReconstruido.toString(),
    lineasMaterializadas: d.lineasMaterializadas,
    lineasReconstruidas: d.lineasReconstruidas,
  };
}
