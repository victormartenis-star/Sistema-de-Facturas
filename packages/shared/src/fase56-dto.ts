import { z } from 'zod';
import {
  CODIGOS_ALERTA_CIERRE,
  CONCEPTOS_DEVENGO,
  ESTADOS_AJUSTE_EBITDA,
  SEVERIDADES_ALERTA_CIERRE,
} from './fase56';

// Respuestas de la Fase 56. Céntimos y puntos básicos llegan como texto entero
// exacto. Un nulo es ausencia de base y nunca equivale a cero.
const entero = z.string().regex(/^-?(0|[1-9]\d*)$/);
const opcional = entero.nullable();
const uuid = z.string().uuid();
const version = z.number().int().positive();
const periodo = {
  ejercicio: z.number().int(),
  mes: z.number().int().min(1).max(12),
};
const moneda = z.string().length(3);
const concepto = z.enum(CONCEPTOS_DEVENGO);

const ventanaEbitda = z.object({
  ventasCentimos: entero,
  resultadoExplotacionCentimos: entero,
  amortizacionCentimos: entero,
  ebitdaCentimos: entero,
  deteriorosCentimos: entero,
  cuentasNoRecurrentesCentimos: entero,
  ajustesCentimos: entero,
  ebitdaRecurrenteCentimos: entero,
  margenRecurrenteBps: opcional,
  impuestoCentimos: entero,
  resultadoCentimos: entero,
  cuentasNoRecurrentes: z.array(
    z.object({ codigo: z.string(), netoDeudorCentimos: entero }),
  ),
  calidad: z.object({
    resultadoCentimos: entero,
    ebitdaRecurrenteCentimos: entero,
    cajaGeneradaCentimos: entero,
    conversionCajaBps: opcional,
  }),
});

export const ebitdaDtoSchema = z.object({
  moneda,
  ...periodo,
  delMes: ventanaEbitda,
  acumulado: ventanaEbitda,
  devengo: z
    .object({
      estado: z.enum(['devengado', 'resultado_no_devengado']),
      periodoCerrado: z.boolean(),
      pendientes: z.array(
        z.object({
          concepto: z.enum(['amortizacion', ...CONCEPTOS_DEVENGO]),
          importeCentimos: entero,
        }),
      ),
      faltanParametros: z.array(concepto),
      resultadoAjustadoEstimadoCentimos: opcional,
    })
    .refine(
      (d) =>
        (d.estado === 'devengado') ===
        (d.pendientes.length === 0 && d.faltanParametros.length === 0),
      'El estado del devengo contradice sus pendientes',
    ),
});
export type EbitdaDto = z.infer<typeof ebitdaDtoSchema>;

export const umbralDtoSchema = z
  .object({
    moneda,
    ...periodo,
    cobertura: z.enum(['completa', 'parcial']),
    sinClasificar: z.array(z.string()),
    ventasCentimos: entero,
    costesFijosCentimos: entero,
    costesVariablesCentimos: entero,
    margenContribucionCentimos: opcional,
    margenContribucionBps: opcional,
    umbralCentimos: opcional,
    margenSeguridadBps: opcional,
  })
  .refine(
    (u) => u.cobertura === 'completa' || u.umbralCentimos === null,
    'El umbral contradice la cobertura declarada',
  );
export type UmbralDto = z.infer<typeof umbralDtoSchema>;

export const ajusteEbitdaDtoSchema = z.object({
  id: uuid,
  version,
  estado: z.enum(ESTADOS_AJUSTE_EBITDA),
  asientoId: uuid,
  asientoNumero: z.number().int(),
  asientoAnulado: z.boolean(),
  fecha: z.string().date(),
  apunteId: uuid,
  cuenta: z.string(),
  concepto: z.string().nullable(),
  importeCentimos: entero,
  efectoCentimos: entero,
  motivo: z.string(),
  referencia: z.string(),
  propuestaPor: uuid,
  revisadaPor: uuid.nullable(),
  fechaRevision: z.string().nullable(),
  motivoRevision: z.string().nullable(),
});
export type AjusteEbitdaDto = z.infer<typeof ajusteEbitdaDtoSchema>;

export const ajustesEbitdaDtoSchema = z.object({
  moneda,
  ejercicio: z.number().int(),
  ajustes: z.array(ajusteEbitdaDtoSchema),
});

export const parametrosDevengoDtoSchema = z.object({
  id: uuid,
  ejercicio: z.number().int(),
  tipoImpuestoBps: z.number().int(),
  pagasAnualCentimos: entero,
  norma: z.string(),
  actualizadoPor: uuid,
  actualizadoEn: z.string(),
  version,
});
export type ParametrosDevengoDto = z.infer<typeof parametrosDevengoDtoSchema>;

export const polizaSeguroDtoSchema = z.object({
  id: uuid,
  facturaId: uuid,
  terceroId: uuid,
  numero: z.string(),
  descripcion: z.string(),
  cuentaGasto: z.string(),
  obraId: uuid.nullable(),
  centroId: uuid.nullable(),
  primaCentimos: entero,
  desde: z.string().date(),
  hasta: z.string().date(),
  estado: z.enum(['activa', 'anulada']),
  motivoAnulacion: z.string().nullable(),
  version,
});
export type PolizaSeguroDto = z.infer<typeof polizaSeguroDtoSchema>;

const lineaDevengo = z.object({
  concepto,
  polizaId: uuid.nullable(),
  descripcion: z.string(),
  cuentaDebe: z.string(),
  cuentaHaber: z.string(),
  obraId: uuid.nullable(),
  centroId: uuid.nullable(),
  importeCentimos: entero,
});
export const documentoDevengoDtoSchema = z.object({
  id: uuid,
  ...periodo,
  estado: z.enum(['borrador', 'aprobada', 'anulada']),
  preparadoPor: uuid,
  revisadoPor: uuid.nullable(),
  fechaRevision: z.string().nullable(),
  motivoRevision: z.string().nullable(),
  version,
  lineas: z.array(
    lineaDevengo.extend({
      id: uuid,
      asientoId: uuid.nullable(),
      asientoReversionId: uuid.nullable(),
    }),
  ),
});
export type DocumentoDevengoDto = z.infer<typeof documentoDevengoDtoSchema>;

export const devengosMesDtoSchema = z.object({
  ...periodo,
  pendiente: z.object({
    lineas: z.array(lineaDevengo),
    faltanParametros: z.array(concepto),
  }),
  documentos: z.array(documentoDevengoDtoSchema),
});
export type DevengosMesDto = z.infer<typeof devengosMesDtoSchema>;

export const preparacionDevengosDtoSchema = z.object({
  ...periodo,
  /** Igual que `POST /activos/amortizar`: importe en euros, no en céntimos. */
  amortizacion: z.object({
    hasta: z.string(),
    cuotas: z.number().int(),
    importe: z.number(),
    omitidos: z.array(
      z.object({
        activoId: z.string(),
        codigo: z.string(),
        motivo: z.string(),
      }),
    ),
  }),
  faltanParametros: z.array(concepto),
  documento: documentoDevengoDtoSchema.nullable(),
});
export type PreparacionDevengosDto = z.infer<
  typeof preparacionDevengosDtoSchema
>;

export const metricasCierreDtoSchema = z.object({
  moneda,
  ejercicio: z.number().int(),
  meses: z.array(
    z.object({
      mes: z.number().int(),
      estado: z.enum(['abierto', 'cerrado']),
      diasLaborables: z.number().int().nullable(),
      reaperturas: z.number().int(),
    }),
  ),
});
export type MetricasCierreDto = z.infer<typeof metricasCierreDtoSchema>;

export const alertasCierreDtoSchema = z.object({
  moneda,
  ...periodo,
  alertas: z.array(
    z.object({
      codigo: z.enum(CODIGOS_ALERTA_CIERRE),
      severidad: z.enum(SEVERIDADES_ALERTA_CIERRE),
      detalle: z.string(),
      tareas: z.array(z.string()),
    }),
  ),
});
export type AlertasCierreDto = z.infer<typeof alertasCierreDtoSchema>;
