import { z } from 'zod';
import {
  addMonths,
  esCuentaDeResultados,
  limitesPeriodo,
  pasaAInversion,
} from './calculo';
import {
  masaPgc,
  type CuentaClasificable,
  type MasaPgc,
} from './clasificacion-balance';
import { sumCents } from './dinero';
import {
  anualizar,
  evaluarDefinicionInforme,
  sensibilidades,
  type ColumnaInforme,
  type CuentaInforme,
  type DefinicionInforme,
  type FilaDefinicion,
} from './informe-financiero';

/*
 * Tramos 73.0 y 54.1 — balance, PyG, cambios en el patrimonio neto (ECPN) y
 * flujos de efectivo (EFE) como definiciones del motor de informes.
 */

/* ─────────────────────────── definiciones ─────────────────────────── */

const detalle = (
  signo: 1n | -1n,
  clave: string,
  etiqueta: string,
  prefijos?: readonly string[],
  masas?: readonly MasaPgc[],
): FilaDefinicion => ({
  clave,
  etiqueta,
  tipo: 'cuentas',
  signo,
  seleccion: { prefijos, masas },
});
const porRangos = (
  clave: string,
  etiqueta: string,
  rangos: readonly (readonly [string, string])[],
): FilaDefinicion => ({
  clave,
  etiqueta,
  tipo: 'cuentas',
  signo: -1n,
  seleccion: { rangos },
});
const suma = (
  clave: string,
  etiqueta: string,
  ...partes: string[]
): FilaDefinicion => ({ clave, etiqueta, tipo: 'subtotal', suma: partes });

export const DEFINICION_BALANCE: DefinicionInforme = {
  clave: 'balance',
  alcance: () => true,
  base: 'totalActivo',
  filas: [
    suma(
      'activoNoCorriente',
      'Activo no corriente',
      'intangible',
      'material',
      'inmobiliarias',
      'financierasLp',
      'impuestoDiferidoActivo',
      'otroNoCorriente',
    ),
    detalle(
      1n,
      'intangible',
      'Inmovilizado intangible',
      ['20', '280', '290'],
      ['anc'],
    ),
    detalle(
      1n,
      'material',
      'Inmovilizado material',
      ['21', '23', '281', '291'],
      ['anc'],
    ),
    detalle(
      1n,
      'inmobiliarias',
      'Inversiones inmobiliarias',
      ['22', '282', '292'],
      ['anc'],
    ),
    detalle(
      1n,
      'financierasLp',
      'Inversiones financieras a largo plazo',
      ['24', '25', '26', '29'],
      ['anc'],
    ),
    detalle(
      1n,
      'impuestoDiferidoActivo',
      'Activos por impuesto diferido',
      ['474'],
      ['anc'],
    ),
    detalle(1n, 'otroNoCorriente', 'Otro activo no corriente', undefined, [
      'anc',
    ]),
    suma(
      'activoCorriente',
      'Activo corriente',
      'existencias',
      'clientes',
      'administracionesDeudoras',
      'otrosDeudores',
      'inversionesCp',
      'efectivo',
    ),
    detalle(1n, 'existencias', 'Existencias', undefined, ['existencias']),
    detalle(1n, 'clientes', 'Clientes', ['43', '490'], ['deudores']),
    detalle(
      1n,
      'administracionesDeudoras',
      'Administraciones públicas',
      ['47'],
      ['deudores'],
    ),
    detalle(1n, 'otrosDeudores', 'Otros deudores', undefined, ['deudores']),
    detalle(
      1n,
      'inversionesCp',
      'Inversiones financieras a corto plazo',
      undefined,
      ['inversiones_cp'],
    ),
    detalle(1n, 'efectivo', 'Efectivo', undefined, ['tesoreria']),
    suma('totalActivo', 'Total activo', 'activoNoCorriente', 'activoCorriente'),
    suma(
      'patrimonioNeto',
      'Patrimonio neto',
      'capital',
      'reservas',
      'resultadoPendiente',
      'resultadosAnteriores',
      'otroPatrimonio',
      'resultadoEjercicio',
    ),
    detalle(-1n, 'capital', 'Capital', ['10'], ['pn']),
    detalle(-1n, 'reservas', 'Reservas', ['11'], ['pn']),
    detalle(
      -1n,
      'resultadoPendiente',
      'Resultado pendiente de aplicar',
      ['129'],
      ['pn'],
    ),
    detalle(
      -1n,
      'resultadosAnteriores',
      'Resultados de ejercicios anteriores',
      ['12'],
      ['pn'],
    ),
    detalle(
      -1n,
      'otroPatrimonio',
      'Otras partidas de patrimonio neto',
      undefined,
      ['pn'],
    ),
    detalle(-1n, 'resultadoEjercicio', 'Resultado del ejercicio', ['6', '7']),
    suma(
      'pasivoNoCorriente',
      'Pasivo no corriente',
      'deudasLp',
      'impuestoDiferidoPasivo',
      'otroPasivoLp',
    ),
    detalle(-1n, 'deudasLp', 'Deudas a largo plazo', ['16', '17'], ['pnc']),
    detalle(
      -1n,
      'impuestoDiferidoPasivo',
      'Pasivos por impuesto diferido',
      ['479'],
      ['pnc'],
    ),
    detalle(-1n, 'otroPasivoLp', 'Otro pasivo no corriente', undefined, [
      'pnc',
    ]),
    suma(
      'pasivoCorriente',
      'Pasivo corriente',
      'deudasCp',
      'proveedores',
      'administracionesAcreedoras',
      'otroPasivoCp',
    ),
    detalle(-1n, 'deudasCp', 'Deudas a corto plazo', ['51', '52'], ['pc']),
    detalle(
      -1n,
      'proveedores',
      'Proveedores y acreedores',
      ['40', '41'],
      ['pc'],
    ),
    detalle(
      -1n,
      'administracionesAcreedoras',
      'Administraciones públicas',
      ['47'],
      ['pc'],
    ),
    detalle(-1n, 'otroPasivoCp', 'Otro pasivo corriente', undefined, ['pc']),
    suma(
      'totalPatrimonioYPasivo',
      'Total patrimonio neto y pasivo',
      'patrimonioNeto',
      'pasivoNoCorriente',
      'pasivoCorriente',
    ),
  ],
};

/** Las mismas partidas que `partidaPyg`, con el detalle del informe. */
export const DEFINICION_PYG: DefinicionInforme = {
  clave: 'pyg',
  alcance: (c) => esCuentaDeResultados(c.codigo),
  base: 'cifraNegocios',
  filas: [
    detalle(-1n, 'cifraNegocios', 'Importe neto de la cifra de negocios', [
      '70',
    ]),
    suma(
      'aprovisionamientos',
      'Aprovisionamientos',
      'materias',
      'trabajos',
      'variacionExistencias',
      'compras',
    ),
    detalle(-1n, 'materias', 'Materias primas y otros aprovisionamientos', [
      '601',
      '602',
    ]),
    detalle(-1n, 'trabajos', 'Trabajos realizados por otras empresas', ['607']),
    detalle(-1n, 'variacionExistencias', 'Variación de existencias', [
      '61',
      '71',
    ]),
    detalle(-1n, 'compras', 'Compras, netas de descuentos y devoluciones', [
      '60',
    ]),
    porRangos('otrosIngresosExplotacion', 'Otros ingresos de explotación', [
      ['720', '759'],
      ['780', '789'],
    ]),
    suma(
      'gastosPersonal',
      'Gastos de personal',
      'sueldos',
      'seguridadSocial',
      'otrosSociales',
    ),
    detalle(-1n, 'sueldos', 'Sueldos, salarios e indemnizaciones', [
      '640',
      '641',
    ]),
    detalle(-1n, 'seguridadSocial', 'Seguridad Social a cargo de la empresa', [
      '642',
    ]),
    detalle(-1n, 'otrosSociales', 'Otros gastos sociales', ['64']),
    porRangos('otrosGastosExplotacion', 'Otros gastos de explotación', [
      ['620', '629'],
      ['631', '639'],
      ['650', '659'],
      ['690', '699'],
    ]),
    detalle(-1n, 'amortizacion', 'Amortización del inmovilizado', ['68']),
    detalle(-1n, 'excesoProvisiones', 'Excesos de provisiones y reversiones', [
      '79',
    ]),
    porRangos(
      'resultadoInmovilizado',
      'Deterioro y resultado por enajenaciones del inmovilizado',
      [
        ['670', '677'],
        ['679', '679'],
        ['770', '777'],
        ['779', '779'],
      ],
    ),
    detalle(-1n, 'otrosResultados', 'Otros resultados (excepcionales)', [
      '678',
      '778',
    ]),
    suma(
      'resultadoExplotacion',
      'Resultado de explotación',
      'cifraNegocios',
      'aprovisionamientos',
      'otrosIngresosExplotacion',
      'gastosPersonal',
      'otrosGastosExplotacion',
      'amortizacion',
      'excesoProvisiones',
      'resultadoInmovilizado',
      'otrosResultados',
    ),
    detalle(-1n, 'ingresosFinancieros', 'Ingresos financieros', ['76']),
    detalle(-1n, 'gastosFinancieros', 'Gastos financieros', ['66']),
    suma(
      'resultadoFinanciero',
      'Resultado financiero',
      'ingresosFinancieros',
      'gastosFinancieros',
    ),
    suma(
      'resultadoAntesImpuestos',
      'Resultado antes de impuestos',
      'resultadoExplotacion',
      'resultadoFinanciero',
    ),
    detalle(-1n, 'impuesto', 'Impuesto sobre beneficios', ['630']),
    suma(
      'resultado',
      'Resultado del ejercicio',
      'resultadoAntesImpuestos',
      'impuesto',
    ),
  ],
};

/** Filas: componentes del patrimonio. Columnas: naturaleza del movimiento. */
export const DEFINICION_ECPN: DefinicionInforme = {
  clave: 'patrimonio',
  alcance: (c) => esCuentaDeResultados(c.codigo) || c.masa === 'pn',
  base: 'total',
  filas: [
    detalle(-1n, 'capital', 'Capital', ['10']),
    detalle(-1n, 'reservas', 'Reservas', ['11']),
    detalle(
      -1n,
      'resultadoEjercicio',
      'Resultado del ejercicio y pendiente de aplicar',
      ['129', '6', '7'],
    ),
    detalle(
      -1n,
      'resultadosAnteriores',
      'Resultados de ejercicios anteriores',
      ['12'],
    ),
    detalle(-1n, 'otros', 'Otras partidas de patrimonio neto'),
    suma(
      'total',
      'Patrimonio neto',
      'capital',
      'reservas',
      'resultadoEjercicio',
      'resultadosAnteriores',
      'otros',
    ),
  ],
};
export const COLUMNAS_PATRIMONIO = [
  ['saldoInicial', 'Saldo inicial'],
  ['ingresosGastosReconocidos', 'Ingresos y gastos reconocidos'],
  ['operacionesSocios', 'Operaciones con socios (dividendos y capital)'],
  ['distribucionResultado', 'Distribución del resultado anterior'],
  ['otrasVariaciones', 'Otras variaciones'],
  ['saldoFinal', 'Saldo final'],
] as const;

/** Método indirecto, con el mismo reparto por actividades que `actividadEfe`. */
export const DEFINICION_EFE: DefinicionInforme = {
  clave: 'flujos',
  alcance: (c) => !c.codigo.startsWith('57'),
  base: 'flujoNeto',
  filas: [
    detalle(-1n, 'resultado', 'Resultado', ['6', '7']),
    detalle(-1n, 'ajustes', 'Ajustes sin salida de efectivo', [
      '14',
      '28',
      '29',
      '39',
      '49',
    ]),
    suma(
      'capitalCorriente',
      'Cambios en el capital corriente',
      'existencias',
      'clientes',
      'proveedores',
      'administraciones',
      'otrosCorriente',
    ),
    detalle(-1n, 'existencias', 'Existencias', ['3']),
    detalle(-1n, 'clientes', 'Clientes y deudores', ['43', '44']),
    detalle(-1n, 'proveedores', 'Proveedores y acreedores', ['40', '41']),
    detalle(-1n, 'administraciones', 'Administraciones públicas', ['47']),
    detalle(-1n, 'otrosCorriente', 'Otro capital corriente', [
      '0',
      '4',
      '8',
      '9',
    ]),
    suma(
      'explotacion',
      'Flujos de explotación',
      'resultado',
      'ajustes',
      'capitalCorriente',
    ),
    detalle(-1n, 'inversion', 'Flujos de inversión', ['2', '53', '54']),
    detalle(-1n, 'financiacion', 'Flujos de financiación', ['1', '5']),
    suma(
      'flujoNeto',
      'Variación del efectivo',
      'explotacion',
      'inversion',
      'financiacion',
    ),
  ],
};

/* ─────────────────────────── evaluación ─────────────────────────── */

export interface SaldoInforme extends CuentaClasificable {
  nombre: string;
}
export interface MovimientoInforme extends SaldoInforme {
  /** Un contra-asiento lleva la naturaleza del asiento que anula. */
  origen: 'apertura' | 'aplicacion' | 'baja' | 'otro';
  mes: number;
  /** Anterior al inicio del periodo. */
  previo: boolean;
}

const cuentaInforme = (s: SaldoInforme): CuentaInforme => ({
  codigo: s.codigo,
  nombre: s.nombre,
  netoDeudorCentimos: s.netoDeudorCentimos,
  // Los grupos 6 y 7 son resultado aunque alguien les asigne una masa.
  masa: esCuentaDeResultados(s.codigo) ? null : masaPgc(s),
});
const columna = (
  clave: string,
  saldos: readonly SaldoInforme[] | null,
): ColumnaInforme => ({
  clave,
  cuentas: saldos && saldos.length > 0 ? saldos.map(cuentaInforme) : null,
});
const valoresDe = (
  filas: ReturnType<typeof evaluarDefinicionInforme>['filas'],
  clave: string,
) => filas.find((f) => f.clave === clave)!.valores;

export function balancePorMasas(
  columnas: readonly { clave: string; saldos: readonly SaldoInforme[] }[],
) {
  const cols = columnas.map((c) => columna(c.clave, c.saldos));
  const { filas } = evaluarDefinicionInforme(DEFINICION_BALANCE, cols);
  const activo = valoresDe(filas, 'totalActivo');
  const pasivo = valoresDe(filas, 'totalPatrimonioYPasivo');
  return {
    filas,
    /** Por columna: dos cuentas sin masa pueden compensarse y no descuadrar. */
    sinClasificar: cols.map(
      (c) => evaluarDefinicionInforme(DEFINICION_BALANCE, [c]).sinAsignar,
    ),
    descuadreCentimos: activo.map((v, i) =>
      v === null ? null : v - pasivo[i]!,
    ),
    // D2: el descubierto resta en tesorería y se avisa; no se reclasifica.
    descubiertos: columnas.map((c) =>
      c.saldos
        .filter((s) => masaPgc(s) === 'tesoreria' && s.netoDeudorCentimos < 0n)
        .map((s) => ({
          codigo: s.codigo,
          nombre: s.nombre,
          saldoCentimos: s.netoDeudorCentimos,
        })),
    ),
  };
}

/** Movimientos de todo el ejercicio hasta el fin del periodo → ECPN. */
export function ecpnEntreFechas(movimientos: readonly MovimientoInforme[]) {
  const col: Record<(typeof COLUMNAS_PATRIMONIO)[number][0], SaldoInforme[]> = {
    saldoInicial: [],
    ingresosGastosReconocidos: [],
    operacionesSocios: [],
    distribucionResultado: [],
    otrasVariaciones: [],
    saldoFinal: [],
  };
  let dividendos = 0n;
  for (const m of movimientos) {
    const enPeriodo = !m.previo && m.origen !== 'apertura';
    if (enPeriodo && m.origen === 'aplicacion' && m.codigo.startsWith('526'))
      dividendos -= m.netoDeudorCentimos;
    const resultado = esCuentaDeResultados(m.codigo);
    if (!resultado && masaPgc(m) !== 'pn') continue;
    col.saldoFinal.push(m);
    if (!enPeriodo) col.saldoInicial.push(m);
    else if (resultado) col.ingresosGastosReconocidos.push(m);
    else if (m.origen === 'aplicacion') col.distribucionResultado.push(m);
    else if (m.codigo.startsWith('10')) col.operacionesSocios.push(m);
    else col.otrasVariaciones.push(m);
  }
  // El dividendo sale del resultado como operación con socios; el resto de la
  // aplicación es distribución entre componentes del patrimonio.
  if (dividendos !== 0n) {
    const base = {
      // No es una cuenta del plan: es el reparto del dividendo entre columnas.
      codigo: '129 (reparto)',
      nombre: 'Dividendo acordado',
      tipo: 'patrimonio',
    } as const;
    col.operacionesSocios.push({ ...base, netoDeudorCentimos: dividendos });
    col.distribucionResultado.push({
      ...base,
      netoDeudorCentimos: -dividendos,
    });
  }
  const { filas } = evaluarDefinicionInforme(
    DEFINICION_ECPN,
    // Aquí una columna vacía es un cero: no hubo movimientos de esa clase.
    COLUMNAS_PATRIMONIO.map(([clave]) => ({
      clave,
      cuentas: col[clave].map(cuentaInforme),
    })),
  );
  const total = valoresDe(filas, 'total');
  return { filas, inicialCentimos: total[0]!, finalCentimos: total[5]! };
}

/**
 * No son cuentas del plan: quitan de los ajustes la amortización y el
 * resultado de una baja y los llevan a inversión. Suman cero.
 */
const repartoBaja = (m: MovimientoInforme): MovimientoInforme[] => [
  {
    ...m,
    codigo: '14 (bajas)',
    nombre: 'Bajas de inmovilizado, a inversión',
    netoDeudorCentimos: -m.netoDeudorCentimos,
  },
  {
    ...m,
    codigo: '2 (bajas)',
    nombre: 'Amortización y resultado de las bajas',
  },
];

/** EFE indirecto: una columna por mes del periodo y la última con el total. */
export function efeIndirecto(
  movimientos: readonly MovimientoInforme[],
  mesDesde: number,
  mesHasta: number,
) {
  const enPeriodo = movimientos
    .filter((m) => !m.previo && m.origen !== 'apertura')
    .flatMap((m) =>
      pasaAInversion(m.origen, m.codigo) ? [m, ...repartoBaja(m)] : [m],
    );
  const meses = Array.from(
    { length: mesHasta - mesDesde + 1 },
    (_, i) => mesDesde + i,
  );
  const { filas } = evaluarDefinicionInforme(DEFINICION_EFE, [
    ...meses.map((mes) => ({
      clave: String(mes),
      cuentas: enPeriodo.filter((m) => m.mes === mes).map(cuentaInforme),
    })),
    { clave: 'total', cuentas: enPeriodo.map(cuentaInforme) },
  ]);
  const caja = (ms: readonly MovimientoInforme[]) =>
    sumCents(
      ms
        .filter((m) => m.codigo.startsWith('57'))
        .map((m) => m.netoDeudorCentimos),
    );
  const inicial = caja(movimientos) - caja(enPeriodo);
  const variacion = [
    ...meses.map((mes) => caja(enPeriodo.filter((m) => m.mes === mes))),
    caja(enPeriodo),
  ];
  let saldo = inicial;
  const iniciales: bigint[] = [];
  const finales: bigint[] = [];
  for (const v of variacion.slice(0, -1)) {
    iniciales.push(saldo);
    saldo += v;
    finales.push(saldo);
  }
  iniciales.push(inicial);
  finales.push(saldo);
  const flujo = valoresDe(filas, 'flujoNeto');
  return {
    meses,
    filas,
    efectivoInicialCentimos: iniciales,
    efectivoFinalCentimos: finales,
    variacionEfectivoCentimos: variacion,
    /** El flujo explica la variación de la 57, mes a mes. */
    cuadra: variacion.every((v, i) => v === flujo[i]),
  };
}

const ultimoDia = (fecha: string) =>
  fecha ===
  limitesPeriodo(Number(fecha.slice(0, 4)), Number(fecha.slice(5, 7))).hasta;

/** Un fin de mes se compara con el fin del mismo mes (28 y 29 de febrero). */
export function mismaFechaAnioAnterior(fecha: string): string {
  if (!ultimoDia(fecha)) return addMonths(fecha, -12);
  return limitesPeriodo(
    Number(fecha.slice(0, 4)) - 1,
    Number(fecha.slice(5, 7)),
  ).hasta;
}

/**
 * PyG acumulada, comparada con el mismo periodo anterior, los doce meses
 * móviles y la estimación anual, con las sensibilidades de cada columna. Solo
 * se anualizan meses completos.
 */
export function pygConSensibilidad(p: {
  fecha: string;
  acumulado: readonly SaldoInforme[];
  anterior: readonly SaldoInforme[];
  /** Vacío si no están acreditados los doce meses. */
  doceMeses: readonly SaldoInforme[];
  /** Hay apuntes en todos los meses del acumulado: sin eso no se estima. */
  completo: boolean;
}) {
  const pyg = (s: readonly SaldoInforme[]) =>
    s.filter((c) => esCuentaDeResultados(c.codigo));
  const meses =
    p.completo && ultimoDia(p.fecha) ? Number(p.fecha.slice(5, 7)) : null;
  const { filas } = evaluarDefinicionInforme(DEFINICION_PYG, [
    columna('acumulado', pyg(p.acumulado)),
    columna('anterior', pyg(p.anterior)),
    columna('doceMeses', pyg(p.doceMeses)),
    // Se estima cuenta a cuenta: así los subtotales suman exactamente.
    columna(
      'anualizado',
      meses === null
        ? null
        : pyg(p.acumulado).map((s) => ({
            ...s,
            netoDeudorCentimos: anualizar(s.netoDeudorCentimos, meses),
          })),
    ),
  ]);
  const ventas = valoresDe(filas, 'cifraNegocios');
  const aprov = valoresDe(filas, 'aprovisionamientos');
  return {
    filas,
    sensibilidad: ventas.map((v, i) =>
      // Sin ventas no hay peso de aprovisionamientos que mantener.
      v === null || v <= 0n
        ? null
        : sensibilidades({
            ventasCentimos: v,
            aprovisionamientosCentimos: aprov[i]!,
          }),
    ),
  };
}

/* ─────────────────────────── contrato HTTP ─────────────────────────── */

const fecha = z
  .string()
  .date()
  .refine(
    (s) => s >= '2000-01-01' && s <= '2100-12-31',
    'Fecha fuera de rango',
  );
const uuid = z
  .string()
  .uuid()
  .transform((s) => s.toLowerCase());

/** Balance y sensibilidad: a una fecha, de la empresa, una obra o un centro. */
export const informeAFechaQuerySchema = z
  .object({ fecha, obra: uuid.optional(), centro: uuid.optional() })
  .strict()
  .refine((q) => !(q.obra && q.centro), 'Filtra por obra o por centro');
export type InformeAFechaQuery = z.output<typeof informeAFechaQuerySchema>;

/** Patrimonio y flujos: de la empresa, dentro de un ejercicio. */
export const informePeriodoQuerySchema = z
  .object({ desde: fecha.optional(), hasta: fecha })
  .strict()
  .transform((q) => ({
    desde: q.desde ?? `${q.hasta.slice(0, 4)}-01-01`,
    hasta: q.hasta,
  }))
  .refine(
    (q) => q.desde <= q.hasta && q.desde.slice(0, 4) === q.hasta.slice(0, 4),
    'Indica un periodo dentro del mismo ejercicio',
  );
export type InformePeriodoQuery = z.output<typeof informePeriodoQuerySchema>;

const entero = z.string().regex(/^-?(0|[1-9]\d*)$/);
const opcional = entero.nullable();
const filaDtoSchema = z.object({
  clave: z.string(),
  etiqueta: z.string(),
  tipo: z.enum(['cuentas', 'subtotal', 'cociente']),
  valores: z.array(opcional),
  verticalBps: z.array(opcional),
  variaciones: z.array(
    z.object({ variacion: opcional, variacionBps: opcional }),
  ),
  cuentas: z.array(
    z.object({
      codigo: z.string(),
      nombre: z.string(),
      valores: z.array(opcional),
    }),
  ),
});
const columnaDtoSchema = z.object({
  clave: z.string(),
  etiqueta: z.string(),
  desde: z.string().date(),
  hasta: z.string().date(),
  cobertura: z.enum(['completa', 'parcial', 'sin_datos']),
  estimacion: z.boolean(),
});
const avisoDtoSchema = z.object({
  codigo: z.enum([
    'BANCO_DESCUBIERTO',
    'APERTURA_PENDIENTE',
    'CUENTAS_SIN_CLASIFICAR',
    'BALANCE_DESCUADRADO',
    'INFORME_PARCIAL_POR_AMBITO',
    'MESES_SIN_APUNTES',
  ]),
  mensaje: z.string(),
});
const comun = {
  moneda: z.string().length(3),
  filas: z.array(filaDtoSchema),
  avisos: z.array(avisoDtoSchema),
};
export const balanceDtoSchema = z.object({
  ...comun,
  fecha: z.string().date(),
  analitico: z.boolean(),
  columnas: z.array(columnaDtoSchema),
  descuadreCentimos: z.array(opcional),
});
export const patrimonioDtoSchema = z.object({
  ...comun,
  desde: z.string().date(),
  hasta: z.string().date(),
  columnas: z.array(z.object({ clave: z.string(), etiqueta: z.string() })),
  /** Patrimonio neto del balance al final del periodo. */
  balanceFinalCentimos: entero,
  cuadra: z.boolean(),
});
export const flujosDtoSchema = z.object({
  ...comun,
  desde: z.string().date(),
  hasta: z.string().date(),
  meses: z.array(z.number().int()),
  efectivoInicialCentimos: z.array(entero),
  efectivoFinalCentimos: z.array(entero),
  variacionEfectivoCentimos: z.array(entero),
  /** Saldo de la 57 en el balance al final del periodo. */
  balanceFinalCentimos: entero,
  cuadra: z.boolean(),
});
export const sensibilidadDtoSchema = z.object({
  ...comun,
  fecha: z.string().date(),
  analitico: z.boolean(),
  columnas: z.array(columnaDtoSchema),
  sensibilidad: z.array(
    z
      .object({
        puntoAprovisionamientosCentimos: entero,
        ventasUnoPorCientoCentimos: entero,
      })
      .nullable(),
  ),
});
export type FilaInformeDto = z.infer<typeof filaDtoSchema>;
export type ColumnaInformeDto = z.infer<typeof columnaDtoSchema>;
export type AvisoInformeDto = z.infer<typeof avisoDtoSchema>;
export type BalanceInformeDto = z.infer<typeof balanceDtoSchema>;
export type PatrimonioInformeDto = z.infer<typeof patrimonioDtoSchema>;
export type FlujosInformeDto = z.infer<typeof flujosDtoSchema>;
export type SensibilidadInformeDto = z.infer<typeof sensibilidadDtoSchema>;
