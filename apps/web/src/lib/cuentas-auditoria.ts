import {
  NOMBRE_OPERACION_VINCULADA,
  crearAjusteAuditoriaSchema,
  efectoResultadoAjuste,
  errorAjusteAuditoria,
  toCents,
  type AplicacionResultadoDto,
  type CodigoNota,
  type ConfirmacionSaldoDto,
  type CuentaAnualDto,
  type IMPEDIMENTOS_FORMULACION,
  type MuestraAuditoriaDto,
  type SolicitudAuditoriaDto,
  type TipoConfirmacion,
  type TipoOperacionVinculada,
  type TipoSolicitudAuditoria,
  type AjusteAuditoriaDto,
} from '@erp/shared';
import { celdaCsv } from './cumplimiento-legal';
import { importeEditable, importeFiscal } from './fiscal';
import { pctBps } from './importes';
import { importeOCero } from './resultado';

/** Lo único que puede abrir el auditor externo. */
export const RUTAS_AUDITOR = ['/auditoria-externa', '/cuentas-anuales'];
export const rutaDeAuditor = (ruta: string) =>
  RUTAS_AUDITOR.some((r) => ruta === r || ruta.startsWith(`${r}/`));

/* ───────────────────────────── textos ───────────────────────────── */

export const VERDE = 'bg-emerald-100 text-emerald-800';
export const AMBAR = 'bg-amber-100 text-amber-800';
export const ROJO = 'bg-red-100 text-red-800';
export const GRIS = 'bg-slate-100 text-slate-700';
export type Etiquetas<E extends string> = Record<
  E,
  { texto: string; clase: string }
>;

export const ESTADOS_CUENTAS: Etiquetas<CuentaAnualDto['estado']> = {
  borrador: { texto: 'Borrador', clase: GRIS },
  formulada: { texto: 'Formulada', clase: AMBAR },
  aprobada: { texto: 'Aprobada', clase: VERDE },
  depositada: { texto: 'Depositada', clase: VERDE },
  sustituida: { texto: 'Sustituida', clase: GRIS },
  descartada: { texto: 'Descartada', clase: GRIS },
};
export const ESTADOS_SOLICITUD: Etiquetas<SolicitudAuditoriaDto['estado']> = {
  pendiente: { texto: 'Pendiente', clase: AMBAR },
  entregada: { texto: 'Entregada', clase: GRIS },
  aceptada: { texto: 'Aceptada', clase: VERDE },
  devuelta: { texto: 'Devuelta', clase: ROJO },
  anulada: { texto: 'Anulada', clase: GRIS },
};
export const ESTADOS_CONFIRMACION: Etiquetas<ConfirmacionSaldoDto['estado']> = {
  preparada: { texto: 'Preparada', clase: GRIS },
  enviada: { texto: 'Enviada', clase: AMBAR },
  sin_respuesta: { texto: 'Sin respuesta', clase: ROJO },
  conforme: { texto: 'Conforme', clase: VERDE },
  con_diferencia: { texto: 'Con diferencia', clase: ROJO },
  conciliada: { texto: 'Conciliada', clase: VERDE },
  anulada: { texto: 'Anulada', clase: GRIS },
};
export const ESTADOS_AJUSTE: Etiquetas<AjusteAuditoriaDto['estado']> = {
  propuesto: { texto: 'Propuesto', clase: AMBAR },
  aceptado: { texto: 'Aceptado', clase: AMBAR },
  contabilizado: { texto: 'Contabilizado', clase: VERDE },
  rechazado: { texto: 'Rechazado', clase: GRIS },
  anulado: { texto: 'Anulado', clase: GRIS },
};
export const NOMBRE_SOLICITUD: Record<TipoSolicitudAuditoria, string> = {
  sumas_saldos: 'Sumas y saldos',
  auxiliares: 'Auxiliares de clientes y proveedores',
  conciliaciones_bancarias: 'Conciliaciones bancarias',
  inmovilizado: 'Cuadro de inmovilizado',
  antiguedad_saldos: 'Antigüedad de saldos',
  actas_recepcion: 'Actas de recepción',
  calculo_impuesto: 'Cálculo del impuesto',
  otro: 'Otro documento',
};
export const NOMBRE_CONFIRMACION: Record<TipoConfirmacion, string> = {
  cliente: 'Cliente',
  proveedor: 'Proveedor',
  banco: 'Banco',
  abogado: 'Abogado',
};
export const IMPEDIMENTOS: Record<
  (typeof IMPEDIMENTOS_FORMULACION)[number],
  string
> = {
  ejercicio_abierto: 'El ejercicio no está cerrado.',
  balance_descuadrado: 'El balance no cuadra.',
  estados_incoherentes: 'Los estados no son coherentes entre sí.',
  notas_vacias: 'Faltan notas por escribir:',
};
export const AVISOS_CUENTAS: Record<string, string> = {
  conciliacion_pendiente:
    'La conciliación de auxiliares con el mayor no cuadra o no se ha hecho.',
  pmp_parcial:
    'El periodo medio de pago se ha calculado con parte de las facturas.',
  trabajadores_sin_fecha:
    'Hay trabajadores sin fecha de alta: no cuentan en la plantilla media.',
  plantilla_sin_sexo:
    'Hay trabajadores sin el sexo informado en la nota de plantilla.',
};
export const PUNTOS_TRANSICION: Record<string, string> = {
  paralelo_ultimo_trimestre:
    'Último trimestre del año anterior importado y confirmado del otro programa',
  conciliacion_auxiliares: 'Auxiliares conciliados con el mayor',
  numeracion_correlativa: 'Asientos con numeración correlativa',
  ejercicio_anterior_cerrado: 'Ejercicio anterior cerrado',
  apertura_contabilizada: 'Asiento de apertura contabilizado',
};

/* ───────────────────────────── notas ───────────────────────────── */

// Cada nota trae sus cifras con nombres propios: se recorren y se pintan por
// el sufijo de la unidad. Lo que no es una cifra (identificadores) se omite.
const PALABRAS: Record<string, string | undefined> = {
  // El saldo de una cuenta ya lleva su nombre delante.
  importe: '',
  coste: 'Coste',
  amortizacion: 'Amortización',
  inicial: 'saldo inicial',
  altas: 'altas',
  bajas: 'bajas',
  final: 'saldo final',
  netoInicial: 'Neto inicial',
  netoFinal: 'Neto final',
  gasto: 'Gasto del ejercicio',
  activo: 'Activos',
  pasivo: 'Pasivos',
  resultadoAntesImpuestos: 'Resultado antes de impuestos',
  resultado: 'Resultado',
  modelo200: 'Cuota del modelo 200',
  gastoImpuesto: 'Gasto por impuesto',
  tipoEfectivo: 'Tipo efectivo',
  saldosDeudores: 'Saldos deudores',
  saldosAcreedores: 'Saldos acreedores',
  actual: 'Ejercicio',
  anterior: 'Ejercicio anterior',
  pmp: 'periodo medio de pago',
  ratioPagadas: 'ratio de operaciones pagadas',
  ratioPendientes: 'ratio de operaciones pendientes',
  ingresos: 'ingresos',
  pagos: 'pagos',
  pendientes: 'pendiente de pago',
  facturasEnPlazo: 'facturas pagadas en plazo',
  volumenEnPlazo: 'volumen pagado en plazo',
  variacion: 'Variación del periodo medio',
  emitidos: 'Avales emitidos',
  recibidos: 'Avales recibidos',
  hombres: 'hombres',
  mujeres: 'mujeres',
  sinInformar: 'sexo sin informar',
  sinSexo: 'Sexo sin informar',
  total: 'Total',
  sinFecha: 'Trabajadores sin fecha de alta',
  saldo: 'saldo',
  contratosSocioUnico: 'Contratos inscritos con el socio único',
};
const UNIDADES: [string, (v: string | null) => string][] = [
  ['Centimos', importeFiscal],
  ['Bps', pctBps],
  ['Centesimas', (v) => (v === null ? '—' : `${importeEditable(v)} personas`)],
  ['Dias', (v) => (v === null ? '—' : v === '1' ? '1 día' : `${v} días`)],
];

export function filasNota(
  datos: unknown,
  donde: readonly string[] = [],
): { concepto: string; valor: string }[] {
  if (typeof datos !== 'object' || datos === null) return [];
  // Congeladas llegan en orden alfabético: el orden es el de PALABRAS.
  const orden = Object.keys(PALABRAS);
  const puesto = ([clave]: [string, unknown]) =>
    orden.indexOf(clave.replace(/(Centimos|Bps|Centesimas|Dias)$/, ''));
  const cifras = Object.entries(datos).sort((a, b) => puesto(a) - puesto(b));
  return cifras.flatMap(([clave, v]) => {
    if (Array.isArray(v))
      return v.flatMap((x: Record<string, unknown>) =>
        filasNota(x, [
          ...donde,
          [x.cuenta, x.nombre ?? x.categoria].filter(Boolean).join(' '),
          ...(x.tipo
            ? [NOMBRE_OPERACION_VINCULADA[x.tipo as TipoOperacionVinculada]]
            : []),
        ]),
      );
    const unidad = UNIDADES.find(([sufijo]) => clave.endsWith(sufijo));
    const nombre = unidad ? clave.slice(0, -unidad[0].length) : clave;
    const texto = PALABRAS[nombre];
    if (typeof v === 'object' && v !== null)
      return filasNota(v, [...donde, texto ?? clave]);
    const valor = v === null ? null : String(v);
    if (texto === undefined || (!unidad && !/^\d+$/.test(valor ?? '')))
      return [];
    return [
      {
        concepto: [...donde, texto].filter(Boolean).join(' · '),
        valor: unidad ? unidad[1](valor) : valor!,
      },
    ];
  });
}

/** La aplicación del resultado lleva euros, no céntimos: es otro contrato. */
export function filasDeNota(codigo: CodigoNota, datos: unknown) {
  if (codigo !== 'aplicacion_resultado') return filasNota(datos);
  return ((datos as AplicacionResultadoDto | null)?.reparto ?? []).map((r) => ({
    concepto: `${r.cuenta} ${r.nombre}`,
    valor: importeFiscal(toCents(r.importe).toString()),
  }));
}

/** Columnas y filas de un extracto del ERP; nulo si no es una lista. */
export function tablaExtracto(datos: unknown) {
  if (!Array.isArray(datos)) return null;
  const filas = datos.map((d: Record<string, unknown>) => {
    // Un solo nivel de anidado: los tramos de antigüedad, en céntimos.
    const planos = Object.entries(d).flatMap(([k, v]) =>
      typeof v === 'object' && v !== null
        ? Object.entries(v).map(([t, x]) => [`${t}Centimos`, x] as const)
        : [[k, v] as const],
    );
    return Object.fromEntries(
      planos
        .filter(([k]) => !k.endsWith('Id'))
        .map(([k, v]) => {
          const importe = k.endsWith('Centimos');
          const texto = v === null || v === undefined ? null : String(v);
          return [
            importe ? k.slice(0, -'Centimos'.length) : k,
            importe ? importeFiscal(texto) : (texto ?? '—'),
          ];
        }),
    );
  });
  const orden = Object.keys(COLUMNAS);
  const columnas = [...new Set(filas.flatMap((f) => Object.keys(f)))].sort(
    (a, b) => orden.indexOf(a) - orden.indexOf(b),
  );
  return {
    columnas: columnas.map((c) => COLUMNAS[c] ?? c),
    filas: filas.map((f) => columnas.map((c) => f[c] ?? '')),
  };
}
// El contenido congelado llega con las claves en orden alfabético: el orden de
// las columnas es el de esta lista.
const COLUMNAS: Record<string, string> = {
  obra: 'Obra',
  codigo: 'Código',
  cuenta: 'Cuenta',
  nombre: 'Nombre',
  apertura: 'Apertura',
  debe: 'Debe',
  haber: 'Haber',
  saldo: 'Saldo',
  tercero: 'Tercero',
  terceroNombre: 'Tercero',
  tipo: 'Tipo',
  iban: 'IBAN',
  conciliados: 'Movimientos conciliados',
  pendientes: 'Movimientos sin conciliar',
  pendiente: 'Importe sin conciliar',
  saldoExtracto: 'Saldo del extracto',
  categoria: 'Categoría',
  adquisicion: 'Adquisición',
  baja: 'Baja',
  coste: 'Coste',
  amortizado: 'Amortizado',
  dotacion: 'Dotación del ejercicio',
  no_vencido: 'No vencido',
  d0_30: '0 a 30 días',
  d31_60: '31 a 60 días',
  d61_90: '61 a 90 días',
  mas_90: 'Más de 90 días',
  total: 'Total',
  fecha: 'Fecha',
  estado: 'Estado',
};
/**
 * En la hoja de cálculo un importe es un número: sin símbolo ni signo
 * tipográfico, y sin el apóstrofo que protege los textos que empiezan por «-».
 */
const celdaExtracto = (v: string) =>
  /^−?[\d.]+,\d\d\s€$/.test(v)
    ? `"${v.slice(0, -2).replace('−', '-')}"`
    : celdaCsv(v);
export const extractoCsv = (t: NonNullable<ReturnType<typeof tablaExtracto>>) =>
  [t.columnas, ...t.filas]
    .map((f) => f.map(celdaExtracto).join(';'))
    .join('\r\n');

/* ───────────────────────────── ajustes ───────────────────────────── */

export interface LineaFormulario {
  cuenta: string;
  debe: string;
  haber: string;
}
/** Valida un ajuste escrito en euros y dice por qué no vale, si no vale. */
export function validarAjuste(f: {
  ejercicio: number;
  tipo: 'ajuste' | 'reclasificacion';
  descripcion: string;
  referencia: string;
  lineas: readonly LineaFormulario[];
}) {
  const escritas = f.lineas.filter((l) => l.cuenta || l.debe || l.haber);
  // Un importe mal escrito no se toma por cero.
  const centimos = (t: string) => (t.trim() ? (importeOCero(t) ?? '') : '0');
  const r = crearAjusteAuditoriaSchema.safeParse({
    ...f,
    lineas: escritas.map((l) => ({
      cuenta: l.cuenta.trim(),
      debeCentimos: centimos(l.debe),
      haberCentimos: centimos(l.haber),
    })),
  });
  if (!r.success) return { datos: null, error: null, efecto: null };
  const lineas = r.data.lineas.map((l) => ({
    cuenta: l.cuenta,
    debeCentimos: BigInt(l.debeCentimos),
    haberCentimos: BigInt(l.haberCentimos),
  }));
  const error = errorAjusteAuditoria(f.tipo, lineas);
  return {
    datos: error ? null : r.data,
    error,
    efecto: efectoResultadoAjuste(lineas).toString(),
  };
}

/* ───────────────────────────── muestreo ───────────────────────────── */

export const muestraCsv = (m: MuestraAuditoriaDto) =>
  [
    ['Ejercicio', String(m.ejercicio)],
    ['Población', m.poblacion],
    ['Elementos de la población', String(m.totalPoblacion)],
    ['Semilla', m.semilla],
    ['Huella de la población', m.huellaPoblacion],
    [],
    ['Número', 'Fecha', 'Importe', 'Identificador'],
    ...m.elementos.map((e) => [
      e.numero,
      e.fecha,
      importeFiscal(e.importeCentimos),
      e.id,
    ]),
  ]
    .map((f) => f.map(celdaExtracto).join(';'))
    .join('\r\n');
