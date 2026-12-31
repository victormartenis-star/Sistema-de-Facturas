/**
 * Opción 4 · Fase 56 — Calidad del resultado y cierre mensual con devengo.
 * Reglas puras: céntimos y puntos básicos en `bigint`, sin flotantes. Los
 * saldos llegan como neto deudor (debe − haber) por cuenta.
 */
import { z } from 'zod';
import type { Transiciones } from './maquina-estados';
import {
  addDays,
  esCuentaDeResultados,
  partidaPyg,
  type PartidaPyg,
} from './calculo';
import type { ControlPrevio } from './cierre-mensual';
import { mulDivRound } from './dinero';

/* ───────────────────────────── EBITDA ───────────────────────────── */

/** Marca inicial de las cuentas nuevas. Después manda `ledger_accounts.recurrente`. */
export const cuentaRecurrentePorDefecto = (codigo: string) =>
  !/^(671|678|740|746|771|778)/.test(codigo);

const NO_EXPLOTACION: readonly PartidaPyg[] = [
  'ingresosFinancieros',
  'gastosFinancieros',
  'impuesto',
];

/** Deterioros y sus reversiones. Las provisiones 695/795 siguen siendo explotación. */
const esDeterioro = (codigo: string) =>
  /^(69|79)/.test(codigo) && !/^[67]95/.test(codigo);

/** Partidas que pueden ajustarse: explotación sin amortización ni deterioros. */
export const cuentaAjustable = (codigo: string) =>
  esCuentaDeResultados(codigo) &&
  !NO_EXPLOTACION.includes(partidaPyg(codigo)) &&
  partidaPyg(codigo) !== 'amortizacion' &&
  !esDeterioro(codigo);

export interface SaldoResultado {
  codigo: string;
  netoDeudorCentimos: bigint;
  recurrente: boolean;
}

/** Parte no recurrente de un apunte aprobada, con el signo deudor del apunte. */
export interface AjusteEbitda {
  codigo: string;
  netoDeudorCentimos: bigint;
}

export function ebitda(saldos: readonly SaldoResultado[]) {
  let explotacion = 0n,
    amortizacion = 0n,
    ventas = 0n,
    resultado = 0n,
    impuesto = 0n;
  for (const { codigo, netoDeudorCentimos: n } of saldos) {
    if (!esCuentaDeResultados(codigo)) continue;
    const partida = partidaPyg(codigo);
    resultado -= n;
    if (partida === 'impuesto') impuesto += n;
    if (NO_EXPLOTACION.includes(partida)) continue;
    explotacion -= n;
    if (partida === 'amortizacion') amortizacion += n;
    if (partida === 'cifraNegocios') ventas -= n;
  }
  return {
    ventasCentimos: ventas,
    resultadoExplotacionCentimos: explotacion,
    amortizacionCentimos: amortizacion,
    ebitdaCentimos: explotacion + amortizacion,
    impuestoCentimos: impuesto,
    resultadoCentimos: resultado,
  };
}

/**
 * Puente EBITDA → EBITDA recurrente: suma los deterioros netos y retira las
 * cuentas marcadas no recurrentes y los ajustes aprobados. Un ajuste sobre
 * una cuenta ya marcada no cuenta dos veces.
 */
export function ebitdaRecurrente(
  saldos: readonly SaldoResultado[],
  ajustes: readonly AjusteEbitda[],
) {
  const base = ebitda(saldos);
  const noRecurrentes = new Set<string>();
  let deterioros = 0n;
  const cuentas: { codigo: string; netoDeudorCentimos: bigint }[] = [];
  for (const s of saldos) {
    if (!esCuentaDeResultados(s.codigo)) continue;
    if (esDeterioro(s.codigo)) deterioros += s.netoDeudorCentimos;
    else if (!s.recurrente) {
      noRecurrentes.add(s.codigo);
      if (cuentaAjustable(s.codigo) && s.netoDeudorCentimos !== 0n)
        cuentas.push({
          codigo: s.codigo,
          netoDeudorCentimos: s.netoDeudorCentimos,
        });
    }
  }
  const enCuentas = cuentas.reduce((t, c) => t + c.netoDeudorCentimos, 0n);
  const enAjustes = ajustes
    .filter((a) => cuentaAjustable(a.codigo) && !noRecurrentes.has(a.codigo))
    .reduce((t, a) => t + a.netoDeudorCentimos, 0n);
  const recurrente = base.ebitdaCentimos + deterioros + enCuentas + enAjustes;
  return {
    ...base,
    deteriorosCentimos: deterioros,
    cuentasNoRecurrentesCentimos: enCuentas,
    ajustesCentimos: enAjustes,
    ebitdaRecurrenteCentimos: recurrente,
    margenRecurrenteBps:
      base.ventasCentimos > 0n
        ? mulDivRound(recurrente, 10_000n, base.ventasCentimos)
        : null,
    cuentasNoRecurrentes: cuentas.sort((a, b) =>
      a.codigo < b.codigo ? -1 : 1,
    ),
  };
}

/** Compara el resultado contable con el EBITDA recurrente y la caja generada. */
export function calidadResultado(p: {
  resultadoCentimos: bigint;
  ebitdaRecurrenteCentimos: bigint;
  cajaGeneradaCentimos: bigint;
}) {
  return {
    ...p,
    conversionCajaBps:
      p.ebitdaRecurrenteCentimos > 0n
        ? mulDivRound(
            p.cajaGeneradaCentimos,
            10_000n,
            p.ebitdaRecurrenteCentimos,
          )
        : null,
  };
}

/* ───────────────────── umbral de rentabilidad ───────────────────── */

export interface SaldoCoste extends SaldoResultado {
  naturaleza: string | null;
  porcentajeVariable: number | null;
}

/** Ventas × fijos / margen. Nulo sin ventas o sin margen positivo. */
export const umbralRentabilidad = (p: {
  ventasCentimos: bigint;
  variablesCentimos: bigint;
  fijosCentimos: bigint;
}) => {
  const margen = p.ventasCentimos - p.variablesCentimos;
  return p.ventasCentimos > 0n && margen > 0n
    ? mulDivRound(p.fijosCentimos, p.ventasCentimos, margen)
    : null;
};

export const margenSeguridad = (ventas: bigint, umbral: bigint | null) =>
  umbral === null || ventas <= 0n
    ? null
    : mulDivRound(ventas - umbral, 10_000n, ventas);

/**
 * Estructura de costes de explotación recurrentes. La amortización es fija
 * salvo marca expresa. Con un coste sin clasificar no se publica el umbral.
 */
export function estructuraCostes(
  saldos: readonly SaldoCoste[],
  ajustes: readonly AjusteEbitda[],
) {
  const ajustado = new Map<string, bigint>();
  for (const a of ajustes)
    ajustado.set(
      a.codigo,
      (ajustado.get(a.codigo) ?? 0n) + a.netoDeudorCentimos,
    );
  let ventas = 0n,
    fijos = 0n,
    variables = 0n;
  const sinClasificar = new Set<string>();
  for (const s of saldos) {
    if (!esCuentaDeResultados(s.codigo) || !s.recurrente) continue;
    const partida = partidaPyg(s.codigo);
    const n = s.netoDeudorCentimos - (ajustado.get(s.codigo) ?? 0n);
    if (partida === 'cifraNegocios') ventas -= n;
    const coste =
      partida === 'amortizacion' ||
      (cuentaAjustable(s.codigo) && /^(6|71)/.test(s.codigo));
    if (!coste || n === 0n) continue;
    const naturaleza =
      s.naturaleza ?? (partida === 'amortizacion' ? 'fijo' : null);
    if (naturaleza === 'fijo') fijos += n;
    else if (naturaleza === 'variable') variables += n;
    else if (naturaleza === 'semivariable' && s.porcentajeVariable !== null) {
      const v = mulDivRound(n, BigInt(s.porcentajeVariable), 100n);
      variables += v;
      fijos += n - v;
    } else sinClasificar.add(s.codigo);
  }
  const completa = sinClasificar.size === 0;
  const margen = ventas - variables;
  const umbral = completa
    ? umbralRentabilidad({
        ventasCentimos: ventas,
        variablesCentimos: variables,
        fijosCentimos: fijos,
      })
    : null;
  return {
    cobertura: completa ? ('completa' as const) : ('parcial' as const),
    sinClasificar: [...sinClasificar].sort(),
    ventasCentimos: ventas,
    costesFijosCentimos: fijos,
    costesVariablesCentimos: variables,
    margenContribucionCentimos: completa ? margen : null,
    margenContribucionBps:
      completa && ventas > 0n ? mulDivRound(margen, 10_000n, ventas) : null,
    umbralCentimos: umbral,
    margenSeguridadBps: margenSeguridad(ventas, umbral),
  };
}

/* ─────────────────────── devengos del mes ─────────────────────── */

const DIA = 86_400_000;
const diasInclusive = (desde: string, hasta: string) =>
  BigInt((Date.parse(hasta) - Date.parse(desde)) / DIA) + 1n;

/** Prima no consumida al cierre del día `corte`, por días naturales. */
export function periodificarPoliza(p: {
  primaCentimos: bigint;
  desde: string;
  hasta: string;
  corte: string;
}): bigint {
  if (p.hasta < p.desde) throw new RangeError('Vigencia no válida');
  if (p.corte >= p.hasta) return 0n;
  if (p.corte < p.desde) return p.primaCentimos;
  return mulDivRound(
    p.primaCentimos,
    diasInclusive(addDays(p.corte, 1), p.hasta),
    diasInclusive(p.desde, p.hasta),
  );
}

/**
 * Pagas devengadas desde enero hasta el mes. Al ser acumulado, una cuota
 * olvidada se recupera después y diciembre suma el importe anual exacto.
 */
export const devengoPagasExtra = (anualCentimos: bigint, mes: number) =>
  mulDivRound(anualCentimos, BigInt(mes), 12n);

/** Impuesto acumulado: tipo por resultado positivo. Una pérdida no genera crédito. */
export const impuestoDevengado = (
  resultadoAntesImpuestosCentimos: bigint,
  tipoBps: bigint,
) =>
  resultadoAntesImpuestosCentimos > 0n
    ? mulDivRound(resultadoAntesImpuestosCentimos, tipoBps, 10_000n)
    : 0n;

export const CONCEPTOS_DEVENGO = [
  'seguros',
  'pagas_extra',
  'impuesto',
] as const;
export type ConceptoDevengo = (typeof CONCEPTOS_DEVENGO)[number];

export interface PolizaDevengo {
  id: string;
  numero: string;
  cuentaGasto: string;
  obraId: string | null;
  centroId: string | null;
  primaCentimos: bigint;
  desde: string;
  hasta: string;
  anulada: boolean;
  /** Ya periodificado en este mes por documentos aprobados. */
  periodificadoCentimos: bigint;
}

export interface LineaDevengo {
  concepto: ConceptoDevengo;
  polizaId: string | null;
  descripcion: string;
  cuentaDebe: string;
  cuentaHaber: string;
  obraId: string | null;
  centroId: string | null;
  /** Lo que falta por contabilizar. Negativo: invierte el asiento. */
  importeCentimos: bigint;
}

/**
 * Diferencia entre el devengo debido al corte y el ya contabilizado. Sirve
 * para preparar, para comprobar antes de aprobar y para el checklist.
 */
export function calcularDevengosMes(p: {
  mes: number;
  corte: string;
  parametros: { tipoImpuestoBps: bigint; pagasAnualCentimos: bigint } | null;
  polizas: readonly PolizaDevengo[];
  /** Devengado en el ejercicio hasta el corte. */
  pagasDevengadasCentimos: bigint;
  /** Neto deudor del grupo 64 en el ejercicio hasta el corte. */
  personalCentimos: bigint;
  /** Acumulado del ejercicio antes del impuesto, según el mayor. */
  resultadoAntesImpuestosCentimos: bigint;
  impuestoContabilizadoCentimos: bigint;
  /** Fase 57: con parámetros del impuesto sustituye al tipo único. */
  impuestoDebido?: (base: bigint, contabilizado: bigint) => bigint;
}) {
  const lineas: LineaDevengo[] = [];
  const faltanParametros: ConceptoDevengo[] = [];
  const anotar = (
    l: Omit<LineaDevengo, 'obraId' | 'centroId' | 'polizaId'>,
  ) => {
    if (l.importeCentimos !== 0n)
      lineas.push({ polizaId: null, obraId: null, centroId: null, ...l });
  };
  for (const x of [...p.polizas].sort((a, b) => (a.id < b.id ? -1 : 1))) {
    const debido = x.anulada
      ? 0n
      : periodificarPoliza({ ...x, corte: p.corte });
    const importeCentimos = debido - x.periodificadoCentimos;
    if (importeCentimos !== 0n)
      lineas.push({
        concepto: 'seguros',
        polizaId: x.id,
        descripcion: `Prima no consumida de la póliza ${x.numero}`,
        cuentaDebe: '4800',
        cuentaHaber: x.cuentaGasto,
        obraId: x.obraId,
        centroId: x.centroId,
        importeCentimos,
      });
  }
  if (p.parametros)
    anotar({
      concepto: 'pagas_extra',
      descripcion: 'Pagas extraordinarias devengadas',
      cuentaDebe: '6400',
      cuentaHaber: '4650',
      importeCentimos:
        devengoPagasExtra(p.parametros.pagasAnualCentimos, p.mes) -
        p.pagasDevengadasCentimos,
    });
  else if (p.personalCentimos !== 0n) faltanParametros.push('pagas_extra');

  // Seguros y pagas aún sin contabilizar ya modifican la base del impuesto.
  const base = lineas.reduce(
    (t, l) =>
      t + (l.concepto === 'seguros' ? l.importeCentimos : -l.importeCentimos),
    p.resultadoAntesImpuestosCentimos,
  );
  if (!p.impuestoDebido && !p.parametros && base > 0n)
    faltanParametros.push('impuesto');
  else
    anotar({
      concepto: 'impuesto',
      descripcion: 'Impuesto sobre sociedades devengado',
      cuentaDebe: '6300',
      cuentaHaber: '4752',
      importeCentimos:
        (p.impuestoDebido
          ? p.impuestoDebido(base, p.impuestoContabilizadoCentimos)
          : impuestoDevengado(base, p.parametros?.tipoImpuestoBps ?? 0n)) -
        p.impuestoContabilizadoCentimos,
    });
  return { lineas, faltanParametros };
}
export type CalculoDevengos = ReturnType<typeof calcularDevengosMes>;

/** Efecto de las líneas pendientes en el resultado. */
export const efectoEnResultado = (lineas: readonly LineaDevengo[]) =>
  lineas.reduce(
    (t, l) =>
      t + (l.concepto === 'seguros' ? l.importeCentimos : -l.importeCentimos),
    0n,
  );

const TEXTO_CONCEPTO: Record<ConceptoDevengo, string> = {
  seguros: 'Seguros periodificados',
  pagas_extra: 'Pagas extraordinarias devengadas',
  impuesto: 'Impuesto devengado',
};

/** Control del checklist para un concepto. */
export function controlDevengo(
  c: CalculoDevengos,
  concepto: ConceptoDevengo,
): ControlPrevio {
  const etiqueta = TEXTO_CONCEPTO[concepto];
  if (c.faltanParametros.includes(concepto))
    return {
      estado: 'pendiente',
      detalle: `${etiqueta}: faltan los parámetros de devengo del ejercicio`,
      incidencias: 1,
      importe: null,
    };
  const lineas = c.lineas.filter((l) => l.concepto === concepto);
  if (lineas.length === 0)
    return {
      estado: 'ok',
      detalle: `${etiqueta} hasta el mes`,
      incidencias: 0,
      importe: null,
    };
  return {
    estado: 'pendiente',
    detalle: `${etiqueta}: prepara y aprueba los devengos del mes`,
    incidencias: lineas.length,
    importe: lineas.reduce((t, l) => t + l.importeCentimos, 0n),
  };
}

export function controlNoRecurrentes(p: {
  propuestos: number;
  cuentas: number;
  importe: bigint;
}): ControlPrevio {
  const n = p.propuestos + p.cuentas;
  if (n === 0)
    return {
      estado: 'ok',
      detalle: 'Sin apuntes no recurrentes por confirmar',
      incidencias: 0,
      importe: null,
    };
  return {
    estado: 'pendiente',
    detalle:
      p.propuestos > 0
        ? `${p.propuestos} ajuste(s) de EBITDA sin decidir`
        : `Confirma el movimiento de ${p.cuentas} cuenta(s) no recurrente(s)`,
    incidencias: n,
    importe: p.importe,
  };
}

/* ────────────────────── métrica del cierre ────────────────────── */

/** Días de lunes a viernes entre el fin de mes y el cierre. No resta festivos. */
export function diasLaborablesCierre(finMes: string, cierre: string): number {
  let dias = 0;
  for (let d = addDays(finMes, 1); d <= cierre; d = addDays(d, 1))
    if (![0, 6].includes(new Date(`${d}T00:00:00Z`).getUTCDay())) dias += 1;
  return dias;
}

/* ───────────────────────── alertas del mes ───────────────────────── */

/** Objetivo del plan: cerrar en cinco días laborables como máximo. */
export const OBJETIVO_DIAS_CIERRE = 5;
export const SEVERIDADES_ALERTA_CIERRE = ['critica', 'aviso', 'info'] as const;
export const CODIGOS_ALERTA_CIERRE = [
  'sin_devengar',
  'faltan_parametros',
  'excepcion_firmada',
  'devengo_sin_aprobar',
  'ajustes_sin_decidir',
  'no_recurrentes_elevados',
  'cierre_fuera_de_plazo',
  'mes_reabierto',
] as const;
export interface AlertaCierre {
  codigo: (typeof CODIGOS_ALERTA_CIERRE)[number];
  severidad: (typeof SEVERIDADES_ALERTA_CIERRE)[number];
  detalle: string;
  /** Tareas del checklist afectadas. */
  tareas: string[];
}

export function alertasCierre(p: {
  cerrado: boolean;
  finMes: string;
  hoy: string;
  /** Tareas de devengo sin cumplir, con o sin excepción. */
  pendientes: readonly string[];
  /** Tareas con excepción firmada. */
  firmadas: readonly string[];
  faltanParametros: boolean;
  borradorSinAprobar: boolean;
  ajustesPropuestos: number;
  noRecurrenteCentimos: bigint;
  resultadoCentimos: bigint;
  umbralNoRecurrentesBps: bigint;
  reaperturas: number;
}): AlertaCierre[] {
  const salida: AlertaCierre[] = [];
  const anotar = (
    codigo: AlertaCierre['codigo'],
    severidad: AlertaCierre['severidad'],
    detalle: string,
    tareas: string[] = [],
  ) => salida.push({ codigo, severidad, detalle, tareas });
  const firmadas = p.pendientes.filter((t) => p.firmadas.includes(t));
  const sinJustificar = p.pendientes.filter((t) => !p.firmadas.includes(t));
  const terminado = p.hoy > p.finMes;
  // En un mes en curso el devengo aún no toca.
  if (sinJustificar.length > 0 && (p.cerrado || terminado))
    anotar(
      'sin_devengar',
      p.cerrado ? 'critica' : 'aviso',
      p.cerrado
        ? 'El mes está cerrado con devengos sin contabilizar ni justificar'
        : 'El mes ha terminado y tiene devengos sin contabilizar',
      sinJustificar,
    );
  if (p.faltanParametros)
    anotar(
      'faltan_parametros',
      'aviso',
      'Faltan el tipo del impuesto y el coste de las pagas del ejercicio',
    );
  if (firmadas.length > 0)
    anotar(
      'excepcion_firmada',
      'info',
      'Hay devengos sin contabilizar con una excepción firmada',
      firmadas,
    );
  if (p.borradorSinAprobar)
    anotar(
      'devengo_sin_aprobar',
      'aviso',
      'Hay devengos en borrador: debe aprobarlos otra persona',
    );
  if (p.ajustesPropuestos > 0)
    anotar(
      'ajustes_sin_decidir',
      'aviso',
      `${p.ajustesPropuestos} ajuste(s) de EBITDA sin decidir`,
      ['no_recurrentes'],
    );
  const abs = (n: bigint) => (n < 0n ? -n : n);
  if (
    abs(p.noRecurrenteCentimos) * 10_000n >
    abs(p.resultadoCentimos) * p.umbralNoRecurrentesBps
  )
    anotar(
      'no_recurrentes_elevados',
      'aviso',
      'Los importes no recurrentes superan el umbral sobre el resultado del mes',
      ['no_recurrentes'],
    );
  const dias = diasLaborablesCierre(p.finMes, p.hoy);
  if (!p.cerrado && dias > OBJETIVO_DIAS_CIERRE)
    anotar(
      'cierre_fuera_de_plazo',
      'aviso',
      `${dias} días laborables desde el fin de mes; el objetivo es ${OBJETIVO_DIAS_CIERRE}`,
    );
  if (!p.cerrado && p.reaperturas > 0)
    anotar('mes_reabierto', 'info', 'El mes se reabrió y sigue sin cerrar');
  return salida;
}

/* ─────────────────────────── contratos ─────────────────────────── */

const uuid = z
  .string()
  .uuid()
  .transform((s) => s.toLowerCase());
const fecha = z.string().date();
// 15 cifras caben en la columna bigint y en los importes del mayor.
const centimos = z.string().regex(/^(0|[1-9]\d{0,13})$/);
const centimosPositivos = z.string().regex(/^[1-9]\d{0,13}$/);
const texto = (max: number, min = 3) => z.string().trim().min(min).max(max);

export const ejercicio56Schema = z.coerce.number().int().min(2000).max(2100);

export const periodo56QuerySchema = z
  .object({
    ejercicio: ejercicio56Schema,
    mes: z.coerce.number().int().min(1).max(12),
  })
  .strict();
export type Periodo56Query = z.infer<typeof periodo56QuerySchema>;

export const alertasCierreQuerySchema = periodo56QuerySchema.extend({
  /** Peso de lo no recurrente sobre el resultado que dispara la alerta. */
  umbralNoRecurrentesBps: z.coerce
    .number()
    .int()
    .min(0)
    .max(100_000)
    .default(1_000),
});
export type AlertasCierreQuery = z.infer<typeof alertasCierreQuerySchema>;

export const ESTADOS_AJUSTE_EBITDA = [
  'propuesta',
  'aprobada',
  'rechazada',
  'revertida',
] as const;
export type EstadoAjusteEbitda = (typeof ESTADOS_AJUSTE_EBITDA)[number];
/** Una reversión conserva el original. */
export const AJUSTE_EBITDA_TRANSITIONS: Transiciones<EstadoAjusteEbitda> = {
  propuesta: ['aprobada', 'rechazada'],
  aprobada: ['revertida'],
  rechazada: [],
  revertida: [],
};

export const ajustesEbitdaQuerySchema = z
  .object({
    ejercicio: ejercicio56Schema,
    mes: z.coerce.number().int().min(1).max(12).optional(),
    estado: z.enum(ESTADOS_AJUSTE_EBITDA).optional(),
  })
  .strict();
export type AjustesEbitdaQuery = z.infer<typeof ajustesEbitdaQuerySchema>;

export const ajusteEbitdaSchema = z
  .object({
    apunteId: uuid,
    /** Parte no recurrente del apunte, sin signo. */
    importeCentimos: centimosPositivos,
    motivo: texto(500, 10),
    referencia: texto(240),
  })
  .strict();
export type AjusteEbitdaInput = z.infer<typeof ajusteEbitdaSchema>;

export const decisionAjusteEbitdaSchema = z
  .object({
    estado: z.enum(['aprobada', 'rechazada', 'revertida']),
    motivo: texto(500, 10).optional(),
  })
  .strict()
  .refine((d) => d.estado === 'aprobada' || d.motivo, {
    path: ['motivo'],
    message: 'Rechazar o revertir exige un motivo',
  });
export type DecisionAjusteEbitdaInput = z.infer<
  typeof decisionAjusteEbitdaSchema
>;

export const transicionAjusteValida = (
  actual: EstadoAjusteEbitda,
  nuevo: DecisionAjusteEbitdaInput['estado'],
) => AJUSTE_EBITDA_TRANSITIONS[actual].includes(nuevo);

export const parametrosDevengoSchema = z
  .object({
    tipoImpuestoBps: z.number().int().min(0).max(10_000),
    pagasAnualCentimos: centimos,
    /** Norma del tipo y convenio de las pagas que soportan los parámetros. */
    norma: texto(240, 5),
  })
  .strict();
export type ParametrosDevengoInput = z.infer<typeof parametrosDevengoSchema>;

export const polizaSeguroSchema = z
  .object({
    facturaId: uuid,
    numero: texto(60, 1),
    descripcion: texto(240),
    cuentaGasto: z
      .string()
      .regex(/^6\d{3,11}$/)
      .default('6250'),
    primaCentimos: centimosPositivos,
    desde: fecha,
    hasta: fecha,
  })
  .strict()
  .refine((p) => p.hasta >= p.desde, {
    path: ['hasta'],
    message: 'La vigencia termina antes de empezar',
  });
export type PolizaSeguroInput = z.infer<typeof polizaSeguroSchema>;

export const anularPolizaSeguroSchema = z
  .object({ estado: z.literal('anulada'), motivo: texto(500, 10) })
  .strict();
export type AnularPolizaSeguroInput = z.infer<typeof anularPolizaSeguroSchema>;

export const decisionDevengoSchema = z
  .object({
    estado: z.enum(['aprobada', 'anulada']),
    motivo: texto(500, 10).optional(),
  })
  .strict()
  .refine((d) => d.estado === 'aprobada' || d.motivo, {
    path: ['motivo'],
    message: 'Anular exige un motivo',
  });
export type DecisionDevengoInput = z.infer<typeof decisionDevengoSchema>;

/** Póliza de seguro: solo se anula. */
export const ESTADOS_POLIZA_SEGURO = ['activa', 'anulada'] as const;
export type EstadoPolizaSeguro = (typeof ESTADOS_POLIZA_SEGURO)[number];
export const POLIZA_SEGURO_TRANSITIONS: Transiciones<EstadoPolizaSeguro> = {
  activa: ['anulada'],
  anulada: [],
};

/** Devengos del mes: el borrador se aprueba o se anula (también al recalcular). */
export const ESTADOS_DEVENGO_MENSUAL = [
  'borrador',
  'aprobada',
  'anulada',
] as const;
export type EstadoDevengoMensual = (typeof ESTADOS_DEVENGO_MENSUAL)[number];
export const DEVENGO_MENSUAL_TRANSITIONS: Transiciones<EstadoDevengoMensual> = {
  borrador: ['aprobada', 'anulada'],
  aprobada: [],
  anulada: [],
};
