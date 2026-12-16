/**
 * Fase 64. Cuentas anuales formuladas, depósito y soporte a la auditoría
 * externa. Reglas puras: importes en céntimos `BigInt`, porcentajes en puntos
 * básicos y fechas como parámetro. Los estados contables ya los calcula
 * `cuentasAnuales`; aquí están las notas, el muestreo, la circularización, los
 * ajustes propuestos y lo que impide formular.
 */
import { z } from 'zod';
import type { CuentasAnualesDto } from './aplicacion-resultado';
import { centsToNumeric, mulDivRound, sumCents, toCents } from './dinero';
import { ejercicio63Schema, plantillaMedia } from './fase63';
import type { Transiciones } from './maquina-estados';
import { cuentasAnualesACsv, type MovimientoMasa } from './memoria-abreviada';
import {
  antiguedad55,
  type OperacionPlazo,
  type pmpIcac,
} from './periodos-medios';

/* ───────────────────────────── estados ───────────────────────────── */

export type EstadoCuentaAnual =
  | 'borrador'
  | 'formulada'
  | 'aprobada'
  | 'depositada'
  | 'sustituida'
  | 'descartada';
export const CUENTA_ANUAL_TRANSITIONS: Transiciones<EstadoCuentaAnual> = {
  borrador: ['formulada', 'descartada'],
  formulada: ['aprobada', 'sustituida'],
  aprobada: ['depositada'],
  depositada: [],
  sustituida: [],
  descartada: [],
};

export type EstadoSolicitudAuditoria =
  'pendiente' | 'entregada' | 'aceptada' | 'devuelta' | 'anulada';
export const SOLICITUD_AUDITORIA_TRANSITIONS: Transiciones<EstadoSolicitudAuditoria> =
  {
    pendiente: ['entregada', 'anulada'],
    entregada: ['aceptada', 'devuelta'],
    devuelta: ['entregada', 'anulada'],
    aceptada: [],
    anulada: [],
  };

export type EstadoConfirmacion =
  | 'preparada'
  | 'enviada'
  | 'sin_respuesta'
  | 'conforme'
  | 'con_diferencia'
  | 'conciliada'
  | 'anulada';
export const CONFIRMACION_TRANSITIONS: Transiciones<EstadoConfirmacion> = {
  preparada: ['enviada', 'anulada'],
  enviada: ['conforme', 'con_diferencia', 'sin_respuesta'],
  sin_respuesta: ['enviada', 'conforme', 'con_diferencia'],
  con_diferencia: ['conciliada'],
  conforme: [],
  conciliada: [],
  anulada: [],
};

export type EstadoAjusteAuditoria =
  'propuesto' | 'aceptado' | 'rechazado' | 'contabilizado' | 'anulado';
export const AJUSTE_AUDITORIA_TRANSITIONS: Transiciones<EstadoAjusteAuditoria> =
  {
    propuesto: ['aceptado', 'rechazado'],
    aceptado: ['contabilizado', 'rechazado'],
    contabilizado: ['anulado'],
    rechazado: [],
    anulado: [],
  };

/* ───────────────────────────── memoria ───────────────────────────── */

export const MODELOS_CUENTAS = ['normal', 'abreviado'] as const;
export type ModeloCuentas = (typeof MODELOS_CUENTAS)[number];

/** Notas de la memoria, en su orden, y el informe de gestión al final. */
export const NOTAS_CUENTAS = [
  ['actividad', 'Actividad de la empresa'],
  ['bases_presentacion', 'Bases de presentación'],
  ['aplicacion_resultado', 'Aplicación de resultados'],
  ['normas_valoracion', 'Normas de registro y valoración'],
  ['inmovilizado', 'Inmovilizado'],
  ['arrendamientos', 'Arrendamientos'],
  ['instrumentos_financieros', 'Instrumentos financieros'],
  ['existencias', 'Existencias'],
  ['situacion_fiscal', 'Situación fiscal'],
  ['periodo_medio_pago', 'Periodo medio de pago a proveedores'],
  ['operaciones_vinculadas', 'Operaciones con partes vinculadas'],
  ['avales_garantias', 'Avales y garantías'],
  ['hechos_posteriores', 'Hechos posteriores al cierre'],
  ['plantilla', 'Plantilla media por categoría y sexo'],
  ['informe_gestion', 'Informe de gestión'],
] as const;
export type CodigoNota = (typeof NOTAS_CUENTAS)[number][0];
export const CODIGOS_NOTA = NOTAS_CUENTAS.map(([c]) => c) as [
  CodigoNota,
  ...CodigoNota[],
];

/** El informe de gestión acompaña al modelo normal; el resto va siempre. */
export const notaObligatoria = (codigo: CodigoNota, modelo: ModeloCuentas) =>
  codigo !== 'informe_gestion' || modelo === 'normal';

/**
 * Texto de partida de las notas que no llevan cifras. Las demás empiezan
 * vacías: una cifra escrita en el texto quedaría vieja sin que nadie lo vea.
 */
export function textoInicialNota(
  codigo: CodigoNota,
  p: { empresa: string; ejercicio: number; modelo: ModeloCuentas },
): string {
  if (codigo === 'actividad')
    return `${p.empresa} desarrolla la actividad de construcción y promoción de obras. Las cuentas anuales corresponden al ejercicio ${p.ejercicio} (1 de enero a 31 de diciembre).`;
  if (codigo === 'bases_presentacion')
    return `Las cuentas anuales se han preparado a partir de los registros contables según el Plan General de Contabilidad, en su modelo ${p.modelo}. Los importes se expresan en euros y se presentan antes de los asientos de regularización y cierre.`;
  if (codigo === 'normas_valoracion')
    return 'Inmovilizado a coste de adquisición, con amortización lineal según su vida útil. Existencias a precio medio ponderado. Contratos de construcción por grado de avance, con provisión de la pérdida prevista en cuanto se estima.';
  return '';
}

export function notaInmovilizado(p: {
  coste: MovimientoMasa;
  amortizacion: MovimientoMasa;
}) {
  const masa = (m: MovimientoMasa) => ({
    inicialCentimos: toCents(m.inicial),
    altasCentimos: toCents(m.aumentos),
    bajasCentimos: toCents(m.disminuciones),
    finalCentimos: toCents(m.final),
  });
  const coste = masa(p.coste);
  const amortizacion = masa(p.amortizacion);
  return {
    coste,
    amortizacion,
    netoInicialCentimos: coste.inicialCentimos - amortizacion.inicialCentimos,
    netoFinalCentimos: coste.finalCentimos - amortizacion.finalCentimos,
  };
}

/** Tipo efectivo en puntos básicos; sin beneficio antes de impuestos, no hay. */
export function notaSituacionFiscal(p: {
  resultadoAntesImpuestosCentimos: bigint;
  resultadoCentimos: bigint;
  /** Cuota a ingresar (+) o a devolver (−) del modelo 200, si está cerrado. */
  modelo200Centimos: bigint | null;
}) {
  const gasto = p.resultadoAntesImpuestosCentimos - p.resultadoCentimos;
  return {
    ...p,
    gastoImpuestoCentimos: gasto,
    tipoEfectivoBps:
      p.resultadoAntesImpuestosCentimos > 0n
        ? mulDivRound(gasto, 10_000n, p.resultadoAntesImpuestosCentimos)
        : null,
  };
}

type Pmp = ReturnType<typeof pmpIcac>;
/** Periodo medio de pago del ejercicio y del anterior, con sus porcentajes. */
export function notaPeriodoMedioPago(actual: Pmp, anterior: Pmp) {
  const de = (p: Pmp) => ({
    cobertura: p.cobertura,
    pmpDias: p.pmpDias,
    ratioPagadasDias: p.pagadas.dias,
    ratioPendientesDias: p.pendientes.dias,
    pagosCentimos: p.pagadas.importeCentimos,
    pendientesCentimos: p.pendientes.importeCentimos,
    facturasEnPlazo: p.facturasInferiorMaximo,
    volumenEnPlazoCentimos: p.volumenInferiorMaximoCentimos,
    facturasEnPlazoBps: p.porcentajeFacturasInferiorBps,
    volumenEnPlazoBps: p.porcentajeVolumenInferiorBps,
  });
  return {
    actual: de(actual),
    anterior: de(anterior),
    variacionDias:
      actual.pmpDias === null || anterior.pmpDias === null
        ? null
        : actual.pmpDias - anterior.pmpDias,
  };
}

export const SEXOS = ['H', 'M'] as const;
export type Sexo = (typeof SEXOS)[number];

/**
 * Plantilla media en centésimas de persona, por categoría y sexo. Cada grupo
 * se redondea por su cuenta: la suma puede diferir del total en centésimas.
 */
export function notaPlantilla(
  trabajadores: readonly {
    alta: string | null;
    baja: string | null;
    categoria: string | null;
    sexo: string | null;
  }[],
  ejercicio: number,
) {
  const grupos = new Map<string, (typeof trabajadores)[number][]>();
  for (const t of trabajadores) {
    const clave = t.categoria ?? 'Sin categoría';
    grupos.set(clave, [...(grupos.get(clave) ?? []), t]);
  }
  const media = (sexo: string | null, filas: typeof trabajadores) =>
    plantillaMedia(
      filas.filter((t) => t.sexo === sexo),
      ejercicio,
    ).centesimas;
  const total = plantillaMedia(trabajadores, ejercicio);
  return {
    categorias: [...grupos]
      .sort(([a], [b]) => (a < b ? -1 : 1))
      .map(([categoria, filas]) => ({
        categoria,
        hombresCentesimas: media('H', filas),
        mujeresCentesimas: media('M', filas),
        sinInformarCentesimas: media(null, filas),
        totalCentesimas: plantillaMedia(filas, ejercicio).centesimas,
      }))
      .filter((g) => g.totalCentesimas > 0n),
    totalCentesimas: total.centesimas,
    sinFecha: total.sinFecha,
    sinSexoCentesimas: media(null, trabajadores),
  };
}

/** Saldos del balance que desglosa una nota, por prefijo de cuenta. */
export function notaSaldos(
  cuentas: readonly { cuenta: string; nombre: string; importe: number }[],
  prefijos: readonly string[],
) {
  const filas = cuentas
    .filter((c) => prefijos.some((p) => c.cuenta.startsWith(p)))
    .map((c) => ({
      cuenta: c.cuenta,
      nombre: c.nombre,
      importeCentimos: toCents(c.importe),
    }));
  return {
    cuentas: filas,
    totalCentimos: sumCents(filas.map((f) => f.importeCentimos)),
  };
}

/* ───────────────────────────── formulación ───────────────────────────── */

export const IMPEDIMENTOS_FORMULACION = [
  'ejercicio_abierto',
  'balance_descuadrado',
  'estados_incoherentes',
  'notas_vacias',
] as const;

/** Qué impide formular y qué conviene revisar antes. */
export function revisarFormulacion(p: {
  modelo: ModeloCuentas;
  cerrado: boolean;
  balanceCuadra: boolean;
  coherente: boolean;
  conciliacionCuadra: boolean | null;
  notas: readonly { codigo: CodigoNota; texto: string }[];
  pmpCobertura: string;
  trabajadoresSinFecha: number;
  plantillaSinSexoCentesimas: bigint;
}) {
  const texto = new Map(p.notas.map((n) => [n.codigo, n.texto.trim()]));
  const vacias = CODIGOS_NOTA.filter(
    (c) => notaObligatoria(c, p.modelo) && !texto.get(c),
  );
  const impedimentos: {
    codigo: (typeof IMPEDIMENTOS_FORMULACION)[number];
    notas?: CodigoNota[];
  }[] = [];
  if (!p.cerrado) impedimentos.push({ codigo: 'ejercicio_abierto' });
  if (!p.balanceCuadra) impedimentos.push({ codigo: 'balance_descuadrado' });
  if (!p.coherente) impedimentos.push({ codigo: 'estados_incoherentes' });
  if (vacias.length)
    impedimentos.push({ codigo: 'notas_vacias', notas: vacias });
  const avisos: string[] = [];
  if (p.conciliacionCuadra !== true) avisos.push('conciliacion_pendiente');
  if (p.pmpCobertura === 'parcial') avisos.push('pmp_parcial');
  if (p.trabajadoresSinFecha > 0) avisos.push('trabajadores_sin_fecha');
  if (p.plantillaSinSexoCentesimas > 0n) avisos.push('plantilla_sin_sexo');
  return { impedimentos, avisos };
}

/** Lo que se congela al formular: de aquí sale la huella y el depósito. */
export interface ContenidoCuentas {
  version: 'erp-dintel/cuentas-formuladas@1';
  ejercicio: number;
  edicion: number;
  modelo: ModeloCuentas;
  cierreId: string;
  estados: CuentasAnualesDto;
  notas: {
    codigo: CodigoNota;
    titulo: string;
    texto: string;
    datos: unknown;
  }[];
}

/**
 * Ficheros del depósito a partir de lo formulado y aprobado. Es el contenido
 * ordenado para preparar la presentación, no el fichero oficial del Registro.
 */
export function archivosDeposito(
  c: ContenidoCuentas,
  aprobacion: { fecha: string; documentoHash: string; huella: string },
): { nombre: string; contenido: string }[] {
  const id = c.estados.identificacion;
  // El cálculo de partida siempre se identifica como abreviado.
  const identificacion = {
    ...id,
    modelo: c.modelo,
    marco: `PGC 2007 (RD 1514/2007), modelo ${c.modelo}`,
  } as unknown as typeof id;
  const lineas = (filas: readonly string[]) => filas.join('\r\n') + '\r\n';
  return [
    {
      nombre: '1-identificacion.txt',
      contenido: lineas([
        `Denominación: ${id.empresa}`,
        `NIF: ${id.nif ?? ''}`,
        `Ejercicio: ${c.ejercicio}`,
        `Fecha de cierre: ${id.fechaCierre}`,
        `Modelo: ${c.modelo}`,
        `Moneda: ${id.moneda}`,
      ]),
    },
    {
      nombre: '2-estados.csv',
      contenido: cuentasAnualesACsv({ ...c.estados, identificacion }),
    },
    {
      nombre: '3-memoria.txt',
      contenido: lineas(
        c.notas.flatMap((n, i) => [
          `${i + 1}. ${n.titulo}`,
          n.texto,
          ...(n.datos === null ? [] : [JSON.stringify(n.datos)]),
          '',
        ]),
      ),
    },
    {
      nombre: '4-aprobacion.txt',
      contenido: lineas([
        `Cuentas aprobadas el ${aprobacion.fecha}`,
        `Huella de las cuentas formuladas (SHA-256): ${aprobacion.huella}`,
        `Huella de la decisión del socio (SHA-256): ${aprobacion.documentoHash}`,
      ]),
    },
  ];
}

/* ───────────────────────────── lista PBC ───────────────────────────── */

/** Deuda viva al corte por tercero, separando clientes y proveedores. */
export function antiguedadPorTercero(operaciones: readonly OperacionPlazo[]) {
  const filas = new Map<
    string,
    {
      tipo: OperacionPlazo['tipo'];
      terceroId: string;
      tramos: Record<ReturnType<typeof antiguedad55>, bigint>;
      totalCentimos: bigint;
    }
  >();
  for (const o of operaciones) {
    if (o.estado !== 'pendiente') continue;
    const clave = `${o.tipo}|${o.terceroId}`;
    const f = filas.get(clave) ?? {
      tipo: o.tipo,
      terceroId: o.terceroId,
      tramos: {
        no_vencido: 0n,
        d0_30: 0n,
        d31_60: 0n,
        d61_90: 0n,
        mas_90: 0n,
      },
      totalCentimos: 0n,
    };
    f.tramos[antiguedad55(o.diasVencidos)] += o.importeCentimos;
    f.totalCentimos += o.importeCentimos;
    filas.set(clave, f);
  }
  return [...filas].sort(([a], [b]) => (a < b ? -1 : 1)).map(([, f]) => f);
}

/* ───────────────────────────── muestreo ───────────────────────────── */

const MASCARA = (1n << 64n) - 1n;
/** FNV-1a de 64 bits con mezcla final, para ordenar sin sesgo visible. */
function orden64(texto: string): bigint {
  let h = 0xcbf29ce484222325n;
  for (const b of new TextEncoder().encode(texto))
    h = ((h ^ BigInt(b)) * 0x100000001b3n) & MASCARA;
  h = ((h ^ (h >> 30n)) * 0xbf58476d1ce4e5b9n) & MASCARA;
  h = ((h ^ (h >> 27n)) * 0x94d049bb133111ebn) & MASCARA;
  return h ^ (h >> 31n);
}

/**
 * Muestra sin reemplazo, reproducible: la misma semilla sobre la misma
 * población da los mismos elementos, vengan en el orden que vengan.
 */
export function seleccionMuestra<T extends { id: string }>(
  poblacion: readonly T[],
  tamano: number,
  semilla: string,
): T[] {
  if (!Number.isInteger(tamano) || tamano < 1)
    throw new RangeError('El tamaño de la muestra debe ser un entero positivo');
  return poblacion
    .map((x) => ({ x, n: orden64(`${semilla}|${x.id}`) }))
    .sort((a, b) =>
      a.n === b.n ? (a.x.id < b.x.id ? -1 : 1) : a.n < b.n ? -1 : 1,
    )
    .slice(0, tamano)
    .map(({ x }) => x);
}

/* ───────────────────────────── circularización ───────────────────────────── */

export const TIPOS_CONFIRMACION = [
  'cliente',
  'proveedor',
  'banco',
  'abogado',
] as const;
export type TipoConfirmacion = (typeof TIPOS_CONFIRMACION)[number];

/**
 * Compara el saldo de los libros con el confirmado. Las partidas explican la
 * diferencia; solo está conciliada si no queda nada sin explicar.
 */
export function conciliarConfirmacion(p: {
  librosCentimos: bigint;
  confirmadoCentimos: bigint;
  partidas?: readonly { importeCentimos: bigint }[];
}) {
  const diferencia = p.confirmadoCentimos - p.librosCentimos;
  const explicada = sumCents((p.partidas ?? []).map((x) => x.importeCentimos));
  return {
    diferenciaCentimos: diferencia,
    explicadaCentimos: explicada,
    sinExplicarCentimos: diferencia - explicada,
    conforme: diferencia === 0n,
    conciliada: diferencia === explicada,
  };
}

/** Carta de confirmación. Al banco y al abogado no se les anticipa un saldo. */
export function cartaConfirmacion(p: {
  empresa: string;
  destinatario: string;
  tipo: TipoConfirmacion;
  fechaCorte: string;
  librosCentimos: bigint | null;
}): string {
  const saldo =
    p.librosCentimos === null ? '' : centsToNumeric(p.librosCentimos);
  const peticion = {
    cliente: `Según nuestros registros, su saldo deudor con nosotros a ${p.fechaCorte} era de ${saldo} EUR. Les rogamos que confirmen si coincide con sus libros o que detallen las diferencias.`,
    proveedor: `Según nuestros registros, nuestro saldo acreedor con ustedes a ${p.fechaCorte} era de ${saldo} EUR. Les rogamos que confirmen si coincide con sus libros o que detallen las diferencias.`,
    banco: `Les rogamos que informen de los saldos, préstamos, avales, garantías y personas autorizadas de nuestras cuentas a ${p.fechaCorte}.`,
    abogado: `Les rogamos que informen de los litigios y reclamaciones en curso a ${p.fechaCorte}, su evaluación y sus honorarios pendientes.`,
  }[p.tipo];
  return [
    `A la atención de ${p.destinatario}`,
    '',
    `Con motivo de la auditoría de las cuentas anuales de ${p.empresa}, les pedimos su colaboración.`,
    peticion,
    'La respuesta debe enviarse directamente a nuestro auditor.',
    '',
    p.empresa,
  ].join('\n');
}

/* ───────────────────────────── ajustes ───────────────────────────── */

export interface LineaAjusteAuditoria {
  cuenta: string;
  debeCentimos: bigint;
  haberCentimos: bigint;
}

/** Efecto en el resultado: positivo si lo aumenta. */
export const efectoResultadoAjuste = (
  lineas: readonly LineaAjusteAuditoria[],
) =>
  sumCents(
    lineas
      .filter((l) => /^[67]/.test(l.cuenta))
      .map((l) => l.haberCentimos - l.debeCentimos),
  );

/** Motivo por el que un ajuste no es válido, o null. */
export function errorAjusteAuditoria(
  tipo: 'ajuste' | 'reclasificacion',
  lineas: readonly LineaAjusteAuditoria[],
): string | null {
  if (lineas.length < 2) return 'Un ajuste necesita al menos dos apuntes';
  if (
    lineas.some(
      (l) =>
        l.debeCentimos < 0n ||
        l.haberCentimos < 0n ||
        l.debeCentimos > 0n === l.haberCentimos > 0n,
    )
  )
    return 'Cada apunte lleva un importe positivo en el debe o en el haber';
  if (
    sumCents(lineas.map((l) => l.debeCentimos)) !==
    sumCents(lineas.map((l) => l.haberCentimos))
  )
    return 'El debe y el haber no cuadran';
  if (tipo === 'reclasificacion' && efectoResultadoAjuste(lineas) !== 0n)
    return 'Una reclasificación no puede cambiar el resultado';
  return null;
}

/* ───────────────────────────── transición ───────────────────────────── */

/** Condiciones para que el ERP pase a ser el libro oficial en un ejercicio. */
export function checklistTransicion(p: {
  ejercicioAnteriorCerrado: boolean;
  aperturaContabilizada: boolean;
  /** Null si todavía no se puede medir (el ejercicio anterior no acabó). */
  conciliacionCuadra: boolean | null;
  numeracionCorrelativa: boolean;
  /** Meses del último trimestre importados y confirmados del otro programa. */
  mesesParalelo: readonly number[];
}) {
  const puntos = [
    {
      codigo: 'paralelo_ultimo_trimestre',
      cumple: [10, 11, 12].every((m) => p.mesesParalelo.includes(m)),
    },
    { codigo: 'conciliacion_auxiliares', cumple: p.conciliacionCuadra },
    { codigo: 'numeracion_correlativa', cumple: p.numeracionCorrelativa },
    {
      codigo: 'ejercicio_anterior_cerrado',
      cumple: p.ejercicioAnteriorCerrado,
    },
    { codigo: 'apertura_contabilizada', cumple: p.aperturaContabilizada },
  ];
  return { puntos, listo: puntos.every((x) => x.cumple === true) };
}

/* ───────────────────────────── entradas ───────────────────────────── */

export const TIPOS_SOLICITUD_AUDITORIA = [
  'sumas_saldos',
  'auxiliares',
  'conciliaciones_bancarias',
  'inmovilizado',
  'antiguedad_saldos',
  'actas_recepcion',
  'calculo_impuesto',
  'otro',
] as const;
export type TipoSolicitudAuditoria = (typeof TIPOS_SOLICITUD_AUDITORIA)[number];

const texto = (tope: number) => z.string().trim().min(3).max(tope);
const fecha = z.string().date();
const uuid = z.string().uuid();
const positivo = z
  .string()
  .regex(/^(0|[1-9]\d{0,13})$/, 'Entero no negativo en texto');
const conSigno = z
  .string()
  .regex(/^(0|-?[1-9]\d{0,13})$/, 'Entero en céntimos, en texto');

export const deEjercicio64Schema = z
  .object({ ejercicio: ejercicio63Schema })
  .strict();
export type DeEjercicio64Query = z.infer<typeof deEjercicio64Schema>;

export const abrirCuentasSchema = z
  .object({
    modelo: z.enum(MODELOS_CUENTAS),
    /** Obligatorio si los umbrales no permiten saber el modelo. */
    motivo: texto(500).optional(),
  })
  .strict();
export type AbrirCuentasInput = z.infer<typeof abrirCuentasSchema>;

export const codigoNotaSchema = z.enum(CODIGOS_NOTA);
export const editarNotaSchema = z
  .object({ texto: z.string().trim().max(20_000) })
  .strict();
export type EditarNotaInput = z.infer<typeof editarNotaSchema>;

export const motivo64Schema = z.object({ motivo: texto(500) }).strict();
export type Motivo64Input = z.infer<typeof motivo64Schema>;

export const formularCuentasSchema = z.object({ fecha }).strict();
export type FormularCuentasInput = z.infer<typeof formularCuentasSchema>;

export const aprobarCuentasSchema = z
  .object({
    fecha,
    /** Decisión del socio único o acta de la junta. */
    documentoId: uuid,
    /** Solicitud de firma electrónica, completada, de esta misma edición. */
    firmaId: uuid,
  })
  .strict();
export type AprobarCuentasInput = z.infer<typeof aprobarCuentasSchema>;

export const depositarCuentasSchema = z
  .object({ fecha, documentoId: uuid, referencia: texto(120) })
  .strict();
export type DepositarCuentasInput = z.infer<typeof depositarCuentasSchema>;

export const crearSolicitudAuditoriaSchema = z
  .object({
    ejercicio: ejercicio63Schema,
    tipo: z.enum(TIPOS_SOLICITUD_AUDITORIA),
    descripcion: texto(500),
    vencimiento: fecha,
    responsableId: uuid.nullish(),
  })
  .strict();
export type CrearSolicitudAuditoriaInput = z.infer<
  typeof crearSolicitudAuditoriaSchema
>;

/** Sin documento, se entrega el extracto que genera el ERP. */
export const entregarSolicitudSchema = z
  .object({ documentoId: uuid.optional() })
  .strict();
export type EntregarSolicitudInput = z.infer<typeof entregarSolicitudSchema>;

export const resolverSolicitudSchema = z
  .object({
    estado: z.enum(['aceptada', 'devuelta', 'anulada']),
    motivo: texto(500).optional(),
  })
  .strict()
  .refine((d) => d.estado === 'aceptada' || d.motivo !== undefined, {
    path: ['motivo'],
    message: 'Indica el motivo',
  });
export type ResolverSolicitudInput = z.infer<typeof resolverSolicitudSchema>;

export const crearConfirmacionSchema = z
  .object({
    ejercicio: ejercicio63Schema,
    tipo: z.enum(TIPOS_CONFIRMACION),
    terceroId: uuid.optional(),
    cuentaBancariaId: uuid.optional(),
  })
  .strict()
  .superRefine((d, ctx) => {
    const banco = d.tipo === 'banco';
    if ((d.cuentaBancariaId !== undefined) !== banco)
      ctx.addIssue({
        code: 'custom',
        path: ['cuentaBancariaId'],
        message: 'La cuenta bancaria se indica solo para un banco',
      });
    if ((d.terceroId !== undefined) === banco)
      ctx.addIssue({
        code: 'custom',
        path: ['terceroId'],
        message: 'El tercero se indica siempre, salvo para un banco',
      });
  });
export type CrearConfirmacionInput = z.infer<typeof crearConfirmacionSchema>;

export const avanzarConfirmacionSchema = z.discriminatedUnion('accion', [
  z.object({ accion: z.literal('enviar'), fecha }).strict(),
  z
    .object({
      accion: z.literal('responder'),
      fecha,
      documentoId: uuid,
      /** Un abogado no confirma un saldo. */
      confirmadoCentimos: conSigno.nullable(),
    })
    .strict(),
  z
    .object({
      accion: z.literal('conciliar'),
      partidas: z
        .array(
          z
            .object({ concepto: texto(240), importeCentimos: conSigno })
            .strict(),
        )
        .min(1)
        .max(50),
    })
    .strict(),
  z.object({ accion: z.literal('sin_respuesta'), motivo: texto(500) }).strict(),
  z.object({ accion: z.literal('anular'), motivo: texto(500) }).strict(),
]);
export type AvanzarConfirmacionInput = z.infer<
  typeof avanzarConfirmacionSchema
>;

export const crearAjusteAuditoriaSchema = z
  .object({
    ejercicio: ejercicio63Schema,
    tipo: z.enum(['ajuste', 'reclasificacion']),
    descripcion: texto(240),
    referencia: texto(120),
    lineas: z
      .array(
        z
          .object({
            cuenta: z.string().regex(/^\d{3,12}$/, 'Cuenta no válida'),
            debeCentimos: positivo,
            haberCentimos: positivo,
            obraId: uuid.nullish(),
          })
          .strict(),
      )
      .min(2)
      .max(100),
  })
  .strict();
export type CrearAjusteAuditoriaInput = z.infer<
  typeof crearAjusteAuditoriaSchema
>;

export const decidirAjusteAuditoriaSchema = z
  .object({
    estado: z.enum(['aceptado', 'rechazado', 'contabilizado', 'anulado']),
    motivo: texto(240).optional(),
  })
  .strict()
  .refine(
    (d) =>
      d.motivo !== undefined ||
      d.estado === 'aceptado' ||
      d.estado === 'contabilizado',
    { path: ['motivo'], message: 'Indica el motivo' },
  );
export type DecidirAjusteAuditoriaInput = z.infer<
  typeof decidirAjusteAuditoriaSchema
>;

export const muestraAuditoriaQuerySchema = z
  .object({
    ejercicio: ejercicio63Schema,
    poblacion: z.enum(['facturas_venta', 'facturas_compra', 'asientos']),
    tamano: z.coerce.number().int().min(1).max(500),
    semilla: z.string().trim().min(1).max(64),
  })
  .strict();
export type MuestraAuditoriaQuery = z.infer<typeof muestraAuditoriaQuerySchema>;

export const crearAccesoAuditorSchema = z
  .object({ usuarioId: uuid, ejercicio: ejercicio63Schema, hasta: fecha })
  .strict();
export type CrearAccesoAuditorInput = z.infer<typeof crearAccesoAuditorSchema>;
