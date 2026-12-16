import {
  AVISOS_BLOQUEANTES_IS,
  MES_FRACCIONADO,
  limitesPeriodo,
  parametrosSociedadesSchema,
  type ClaseSaldoFiscal,
  type LiquidacionSociedadesDto,
  type ParametrosSociedadesDto,
  type PeriodoFraccionado,
} from '@erp/shared';
import { escribirCalendario, importeEditable, leerCalendario } from './fiscal';
import { pctBps } from './importes';
import { pctABps } from './liquidez';
import { importeOCero } from './resultado';

export const CLASES_SALDO: Record<ClaseSaldoFiscal, string> = {
  base_negativa: 'Base imponible negativa',
  deduccion: 'Deducción',
  nivelacion: 'Reserva de nivelación',
  capitalizacion: 'Reserva de capitalización dotada',
  capitalizacion_pendiente: 'Capitalización pendiente de aplicar',
  temporaria_deducible: 'Temporaria deducible',
  temporaria_imponible: 'Temporaria imponible',
};
export const ESTADOS_AJUSTE = {
  propuesta: 'Propuesto',
  aprobada: 'Aprobado',
  rechazada: 'Rechazado',
  anulada: 'Anulado',
};

const AVISOS: Record<string, string> = {
  AJUSTES_SIN_DECIDIR: 'Hay ajustes propuestos sin aprobar ni rechazar',
  BONIFICACION_EXCEDE_CUOTA: 'La bonificación supera la cuota íntegra',
  CREDITO_FISCAL_CADUCADO:
    'Hay un crédito reconocido en el mayor que ya no se puede aplicar',
  DOTAR_RESERVA_CAPITALIZACION:
    'Hay que dotar la reserva de capitalización: el ERP no crea ese asiento',
  DOTAR_RESERVA_NIVELACION:
    'Hay que dotar la reserva de nivelación: el ERP no crea ese asiento',
  FALTA_CIFRA_NEGOCIOS:
    'Falta la cifra de negocios del año anterior en los parámetros',
  FALTA_CUOTA_REFERENCIA:
    'Falta la cuota de referencia: no hay un 200 presentado ni está en los parámetros',
  FRACCIONADO_SIN_PAGAR: 'Hay un 202 con importe sin su pago contabilizado',
  NIVELACION_EXCEDE_LIMITE: 'La nivelación supera el máximo permitido',
  PAGOS_A_CUENTA_DESCUADRADOS:
    'La cuenta 473 tiene menos saldo que los fraccionados pagados',
};
export const textoAvisoIs = (codigo: string) => AVISOS[codigo] ?? codigo;
export const bloquea = (avisos: readonly string[]) =>
  avisos.some((a) => AVISOS_BLOQUEANTES_IS.includes(a));

/** Último día que abarca el modelo: no se presenta ni se paga antes. */
export const finModelo = (ejercicio: number, p: PeriodoFraccionado | null) =>
  limitesPeriodo(ejercicio, p === null ? 12 : MES_FRACCIONADO[p]).hasta;

/** Del resultado a la cuota, en el orden del cálculo: lo que resta va en negativo. */
export const pasosLiquidacion = (
  l: LiquidacionSociedadesDto,
): { texto: string; importe: string; total?: boolean }[] => [
  {
    texto: 'Resultado antes de impuestos',
    importe: l.resultadoAntesImpuestosCentimos,
    total: true,
  },
  { texto: 'Ajustes permanentes', importe: l.permanentesCentimos },
  { texto: 'Ajustes temporarios', importe: l.temporariasCentimos },
  {
    texto: 'Reserva de capitalización',
    importe: menos(l.capitalizacion.aplicadaCentimos),
  },
  {
    texto: 'Bases negativas compensadas',
    importe: menos(l.basesNegativas.compensadasCentimos),
  },
  {
    texto: 'Reserva de nivelación: adición',
    importe: l.nivelacion.adicionCentimos,
  },
  {
    texto: 'Reserva de nivelación: minoración',
    importe: menos(l.nivelacion.minoracionCentimos),
  },
  { texto: 'Base imponible', importe: l.baseImponibleCentimos, total: true },
  { texto: 'Cuota íntegra', importe: l.cuotaIntegraCentimos, total: true },
  { texto: 'Bonificaciones', importe: menos(l.bonificacionesCentimos) },
  { texto: 'Deducciones', importe: menos(l.deduccionesCentimos) },
  { texto: 'Cuota líquida', importe: l.cuotaLiquidaCentimos, total: true },
  { texto: 'Retenciones', importe: menos(l.retencionesCentimos) },
  { texto: 'Pagos fraccionados', importe: menos(l.fraccionadosCentimos) },
  {
    texto: 'Cuota diferencial',
    importe: l.cuotaDiferencialCentimos,
    total: true,
  },
];
const menos = (centimos: string) => (-BigInt(centimos)).toString();

/* ────────────────────── formulario de parámetros ────────────────────── */

/** "50000 21" por línea; el último tramo, "resto 22". */
export const leerTramos = (texto: string) =>
  texto
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean)
    .map((l) => {
      const [hasta, tipo, ...resto] = l.split(/\s+/);
      return {
        hastaCentimos:
          hasta.toLowerCase() === 'resto' ? null : (importeOCero(hasta) ?? ''),
        tipoBps: resto.length ? null : pctABps(tipo ?? ''),
      };
    });
export const escribirTramos = (t: ParametrosSociedadesDto['tramos']) =>
  t
    .map(
      (x) =>
        `${x.hastaCentimos === null ? 'resto' : importeEditable(x.hastaCentimos)} ${pct(x.tipoBps)}`,
    )
    .join('\n');
const pct = (bps: number) => pctBps(bps).replace(/\s*%$/, '');

type Tipo = 'pct' | 'importe' | 'opcional' | 'anios';
/** Campos del formulario: clave del contrato, etiqueta y cómo se escribe. */
export const CAMPOS_PARAMETROS = [
  ['tipoDiferidoBps', 'Tipo del impuesto diferido (%)', 'pct'],
  ['binLimiteBps', 'Límite de bases negativas (% de la base)', 'pct'],
  ['binMinimoCentimos', 'Bases negativas admitidas siempre (€)', 'importe'],
  ['deduccionesLimiteBps', 'Límite de deducciones (% de la cuota)', 'pct'],
  ['capitalizacionBps', 'Capitalización: reducción (%)', 'pct'],
  ['capitalizacionLimiteBps', 'Capitalización: límite (% de la base)', 'pct'],
  [
    'capitalizacionAniosMantenimiento',
    'Capitalización: años de mantenimiento',
    'anios',
  ],
  [
    'capitalizacionAniosPendiente',
    'Capitalización: años para aplicar el exceso',
    'anios',
  ],
  ['nivelacionBps', 'Nivelación: minoración (% de la base)', 'pct'],
  ['nivelacionMaximoCentimos', 'Nivelación: máximo (€)', 'importe'],
  ['nivelacionAnios', 'Nivelación: años hasta la adición', 'anios'],
  [
    'umbralReducidaDimensionCentimos',
    'Umbral de reducida dimensión (€)',
    'importe',
  ],
  [
    'cifraNegociosAnteriorCentimos',
    'Cifra de negocios del año anterior (€), si se conoce',
    'opcional',
  ],
  [
    'umbralFraccionadoBaseCentimos',
    '202: umbral de la modalidad de base (€)',
    'importe',
  ],
  ['fraccionadoCuotaBps', '202: porcentaje sobre la cuota', 'pct'],
  ['fraccionadoBaseBps', '202: porcentaje sobre la base', 'pct'],
  [
    'umbralFraccionadoMinimoCentimos',
    '202: umbral del pago mínimo (€)',
    'importe',
  ],
  ['fraccionadoMinimoBps', '202: pago mínimo (% del resultado)', 'pct'],
  [
    'cuotaReferencia1PCentimos',
    '202: cuota de referencia del 1P (€), si no hay 200',
    'opcional',
  ],
  [
    'cuotaReferenciaRestoCentimos',
    '202: cuota de referencia del 2P y 3P (€), si no hay 200',
    'opcional',
  ],
] as const satisfies readonly (readonly [
  keyof ParametrosSociedadesDto,
  string,
  Tipo,
])[];
export type CampoParametro = (typeof CAMPOS_PARAMETROS)[number][0];
export type FormularioParametros = Record<CampoParametro, string> & {
  tramos: string;
  calendario: string;
  norma: string;
};

/** Sin parámetros previos todo queda vacío: el ERP no propone ningún tipo. */
export function formularioParametros(
  p: ParametrosSociedadesDto | null,
): FormularioParametros {
  const campos = Object.fromEntries(
    CAMPOS_PARAMETROS.map(([k, , tipo]) => {
      const v = p?.[k] ?? null;
      if (v === null) return [k, ''];
      if (tipo === 'pct') return [k, pct(Number(v))];
      return [k, tipo === 'anios' ? String(v) : importeEditable(String(v))];
    }),
  ) as Record<CampoParametro, string>;
  return {
    ...campos,
    tramos: p ? escribirTramos(p.tramos) : '',
    calendario: escribirCalendario(p?.calendario ?? []),
    norma: p?.norma ?? '',
  };
}

/** Un texto mal escrito llega al esquema como valor no válido, nunca como cero. */
export const validarParametros = (
  f: FormularioParametros,
  fraccionadoOpcionBase: boolean,
) =>
  parametrosSociedadesSchema.safeParse({
    ...Object.fromEntries(
      CAMPOS_PARAMETROS.map(([k, , tipo]) => {
        const v = f[k].trim();
        if (tipo === 'pct') return [k, pctABps(v)];
        if (tipo === 'anios') return [k, /^\d{1,2}$/.test(v) ? Number(v) : NaN];
        if (tipo === 'opcional' && !v) return [k, null];
        return [k, importeOCero(v) ?? ''];
      }),
    ),
    tramos: leerTramos(f.tramos),
    calendario: leerCalendario(f.calendario),
    fraccionadoOpcionBase,
    norma: f.norma,
  });
