import { z } from 'zod';
import { SEVERIDADES_ALERTA_CIERRE } from './fase56';
import {
  CLASES_SALDO_FISCAL,
  CODIGOS_ALERTA_SOCIEDADES,
  PERIODOS_FRACCIONADO,
} from './fase57';

// Respuestas de la Fase 57. Los importes llegan como céntimos en texto entero
// exacto. Un nulo es ausencia de dato y nunca equivale a cero.
const entero = z.string().regex(/^-?(0|[1-9]\d*)$/);
const uuid = z.string().uuid();
const version = z.number().int().positive();
const fecha = z.string().date();
const bps = z.number().int();
const anio = z.number().int();
const clase = z.enum(CLASES_SALDO_FISCAL);
const modelo = z.enum(['200', '202']);
const periodoPago = z.enum(PERIODOS_FRACCIONADO);
const tramos = z.array(
  z.object({ hastaCentimos: entero.nullable(), tipoBps: bps }),
);

export const parametrosSociedadesDtoSchema = z.object({
  id: uuid,
  ejercicio: anio,
  tramos,
  tipoDiferidoBps: bps,
  binLimiteBps: bps,
  binMinimoCentimos: entero,
  deduccionesLimiteBps: bps,
  capitalizacionBps: bps,
  capitalizacionLimiteBps: bps,
  capitalizacionAniosMantenimiento: z.number().int(),
  capitalizacionAniosPendiente: z.number().int(),
  nivelacionBps: bps,
  nivelacionMaximoCentimos: entero,
  nivelacionAnios: z.number().int(),
  umbralReducidaDimensionCentimos: entero,
  cifraNegociosAnteriorCentimos: entero.nullable(),
  umbralFraccionadoBaseCentimos: entero,
  fraccionadoOpcionBase: z.boolean(),
  fraccionadoCuotaBps: bps,
  fraccionadoBaseBps: bps,
  umbralFraccionadoMinimoCentimos: entero,
  fraccionadoMinimoBps: bps,
  cuotaReferencia1PCentimos: entero.nullable(),
  cuotaReferenciaRestoCentimos: entero.nullable(),
  calendario: z.array(z.object({ modelo, periodo: z.string(), limite: fecha })),
  norma: z.string(),
  actualizadoPor: uuid,
  actualizadoEn: z.string(),
  version,
});
export type ParametrosSociedadesDto = z.infer<
  typeof parametrosSociedadesDtoSchema
>;

export const ajusteFiscalDtoSchema = z.object({
  id: uuid,
  fecha,
  clase: z.enum(['permanente', 'temporaria']),
  importeCentimos: entero,
  saldoId: uuid.nullable(),
  motivo: z.string(),
  referencia: z.string(),
  estado: z.enum(['propuesta', 'aprobada', 'rechazada', 'anulada']),
  creadoPor: uuid,
  decididoPor: uuid.nullable(),
  motivoDecision: z.string().nullable(),
  version,
});
export type AjusteFiscalDto = z.infer<typeof ajusteFiscalDtoSchema>;
export const ajustesFiscalesDtoSchema = z.object({
  ejercicio: anio,
  ajustes: z.array(ajusteFiscalDtoSchema),
});

export const saldoFiscalDtoSchema = z.object({
  id: uuid,
  clase,
  ejercicioOrigen: anio,
  ejercicioLimite: anio.nullable(),
  importeCentimos: entero,
  diferidoCentimos: entero,
  descripcion: z.string(),
  modeloId: uuid.nullable(),
  estado: z.enum(['activa', 'anulada']),
  motivoAnulacion: z.string().nullable(),
  version,
});
export const saldosFiscalesDtoSchema = z.object({
  saldos: z.array(
    saldoFiscalDtoSchema.extend({
      pendienteCentimos: entero,
      diferidoPendienteCentimos: entero,
    }),
  ),
  reversionNivelacion: z.array(
    z.object({ ejercicio: anio, importeCentimos: entero }),
  ),
});
export type SaldosFiscalesDto = z.infer<typeof saldosFiscalesDtoSchema>;
export type SaldoPendienteDto = SaldosFiscalesDto['saldos'][number];

export const liquidacionSociedadesDtoSchema = z.object({
  resultadoAntesImpuestosCentimos: entero,
  ajustes: z.array(
    z.object({
      origen: z.enum(['cuenta', 'manual']),
      referencia: z.string(),
      concepto: z.string(),
      clase: z.enum(['permanente', 'temporaria']),
      importeCentimos: entero,
      saldoId: uuid.nullable(),
    }),
  ),
  permanentesCentimos: entero,
  temporariasCentimos: entero,
  basePreviaCentimos: entero,
  capitalizacion: z.object({
    derechoCentimos: entero,
    limiteCentimos: entero,
    aplicadaCentimos: entero,
  }),
  basesNegativas: z.object({
    limiteCentimos: entero,
    compensadasCentimos: entero,
  }),
  nivelacion: z.object({
    empresaReducidaDimension: z.boolean().nullable(),
    maximaCentimos: entero,
    minoracionCentimos: entero,
    adicionCentimos: entero,
  }),
  baseImponibleCentimos: entero,
  cuotaIntegraCentimos: entero,
  bonificacionesCentimos: entero,
  deduccionesCentimos: entero,
  cuotaLiquidaCentimos: entero,
  retencionesCentimos: entero,
  fraccionadosCentimos: entero,
  cuotaDiferencialCentimos: entero,
  gastoDiferidoCentimos: entero,
  gastoImpuestoCentimos: entero,
  resultadoDespuesImpuestosCentimos: entero,
  tipoEfectivo: z.object({
    contableBps: entero.nullable(),
    cajaBps: entero.nullable(),
  }),
  movimientos: z.array(
    z.object({
      saldoId: uuid,
      clase,
      importeCentimos: entero,
      diferidoCentimos: entero,
    }),
  ),
  nuevosSaldos: z.array(
    z.object({
      clase,
      ejercicioLimite: anio.nullable(),
      importeCentimos: entero,
      diferidoCentimos: entero,
      descripcion: z.string(),
    }),
  ),
  avisos: z.array(z.string()),
});
export type LiquidacionSociedadesDto = z.infer<
  typeof liquidacionSociedadesDtoSchema
>;

export const conciliacionSociedadesDtoSchema = z.object({
  ejercicio: anio,
  mes: z.number().int(),
  norma: z.string(),
  liquidacion: liquidacionSociedadesDtoSchema,
  ajustesSinDecidir: z.number().int(),
  devengo: z.object({
    provisionCentimos: entero,
    contabilizadoCentimos: entero,
    pendienteCentimos: entero,
  }),
});

const camposModelo = z.object({
  id: uuid,
  modelo,
  ejercicio: anio,
  periodo: z.string(),
  estado: z.enum(['revisado', 'presentado', 'anulado']),
  huella: z.string(),
  importeCentimos: entero,
  asientoId: uuid.nullable(),
  cerradoPor: uuid,
  cerradoEn: z.string(),
  presentadoPor: uuid.nullable(),
  fechaPresentacion: fecha.nullable(),
  justificante: z.string().nullable(),
  asientoPagoId: uuid.nullable(),
  motivoAnulacion: z.string().nullable(),
  version,
});
const coherente = (m: { estado: string; presentadoPor: string | null }) =>
  (m.estado === 'presentado') === (m.presentadoPor !== null);
const INCOHERENTE = 'El estado del modelo contradice sus datos';
export const modeloSociedadesDtoSchema = camposModelo.refine(
  coherente,
  INCOHERENTE,
);
export type ModeloSociedadesDto = z.infer<typeof modeloSociedadesDtoSchema>;

/** `desfasada`: el mismo cálculo, hecho ahora, ya no da lo que se congeló. */
const declaracion = camposModelo
  .extend({ desfasada: z.boolean() })
  .refine(coherente, INCOHERENTE);
export type DeclaracionSociedadesDto = z.infer<typeof declaracion>;

export const modelo200DtoSchema = z.object({
  huella: z.string(),
  borrador: z.object({
    modelo: z.literal('200'),
    ejercicio: anio,
    norma: z.string(),
    tramos,
    decisiones: z.object({
      incrementoFondosPropiosCentimos: entero,
      nivelacionCentimos: entero,
      bonificacionesCentimos: entero,
      activarCreditos: z.boolean(),
    }),
    liquidacion: liquidacionSociedadesDtoSchema,
    casillas: z.array(
      z.object({
        casilla: z.string(),
        concepto: z.string(),
        importeCentimos: entero,
      }),
    ),
    contabilidad: z.object({
      devengadoCentimos: entero,
      pagosACuenta: z.array(
        z.object({ cuenta: z.string(), netoDeudorCentimos: entero }),
      ),
    }),
    avisos: z.array(z.string()),
  }),
  asiento: z.array(z.object({ cuenta: z.string(), importeCentimos: entero })),
  declaracion: declaracion.nullable(),
});
export type Modelo200Dto = z.infer<typeof modelo200DtoSchema>;

export const pagosFraccionadosDtoSchema = z.object({
  ejercicio: anio,
  periodos: z.array(
    z.object({
      periodo: periodoPago,
      terminado: z.boolean(),
      huella: z.string(),
      borrador: z.object({
        modelo: z.literal('202'),
        ejercicio: anio,
        periodo: periodoPago,
        hastaMes: z.number().int(),
        norma: z.string(),
        modalidad: z.enum(['cuota', 'base']).nullable(),
        /** Solo en la modalidad de base. */
        resultadoCentimos: entero.optional(),
        baseCentimos: entero.optional(),
        retencionesCentimos: entero.optional(),
        minimoCentimos: entero.optional(),
        anteriores: z.array(
          z.object({ periodo: periodoPago, importeCentimos: entero }),
        ),
        importeCentimos: entero,
        avisos: z.array(z.string()),
      }),
      declaracion: declaracion.nullable(),
      insuficienteCentimos: entero,
    }),
  ),
});
export type PagosFraccionadosDto = z.infer<typeof pagosFraccionadosDtoSchema>;

export const simulacionSociedadesDtoSchema = z.object({
  ejercicio: anio,
  referencia: liquidacionSociedadesDtoSchema,
  simulacion: liquidacionSociedadesDtoSchema,
  ahorroCuotaCentimos: entero,
});

export const estadoSociedadesDtoSchema = z.object({
  ejercicio: anio,
  modelos: z.array(
    z.object({
      modelo,
      periodo: z.string(),
      terminado: z.boolean(),
      limite: fecha.nullable(),
      diasRestantes: z.number().int().nullable(),
      estado: z.enum(['sin_preparar', 'revisado', 'presentado']),
      importeCentimos: entero.nullable(),
      pagado: z.boolean(),
      desfasado: z.boolean(),
      insuficienteCentimos: entero,
    }),
  ),
  alertas: z.array(
    z.object({
      codigo: z.enum(CODIGOS_ALERTA_SOCIEDADES),
      severidad: z.enum(SEVERIDADES_ALERTA_CIERRE),
      detalle: z.string(),
      referencias: z.array(z.string()),
    }),
  ),
});
export type EstadoSociedadesDto = z.infer<typeof estadoSociedadesDtoSchema>;
