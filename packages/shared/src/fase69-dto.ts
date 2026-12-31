import { z } from 'zod';
import {
  ESCENARIOS_PLAN,
  ESTADOS_PLAN,
  MASAS_BALANCE,
  TIPOS_PLAN_FINANCIERO,
} from './fase69';

// Respuestas de la Fase 69. Importes en céntimos como texto entero; plazos en
// días y tipos en puntos básicos. Un nulo es falta de dato, no un cero.
const entero = z.string().regex(/^-?(0|[1-9]\d*)$/);
const uuid = z.string().uuid();
const version = z.number().int().positive();
const periodo = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/);
const instante = z.string().datetime({ offset: true });
const pb = z.number().int();
const cifras = z.record(z.string(), entero);

const balanceDto = z.object(
  Object.fromEntries(MASAS_BALANCE.map((k) => [k, entero])) as {
    [K in (typeof MASAS_BALANCE)[number]]: typeof entero;
  },
);

const mesesDeCajaDto = z.object({
  meses: z.number().int(),
  rotura: periodo.nullable(),
  aguantaTodo: z.boolean(),
});

const resumenProyeccionDto = z.object({
  meses: z.number().int(),
  ventas: entero,
  ebitda: entero,
  resultado: entero,
  cajaFinal: entero,
  cajaMinima: z.object({ periodo, caja: entero }),
  descuadreMaximo: entero,
});

/** Resumen guardado con cada cálculo o reestimación. */
export const resumenPlanDtoSchema = resumenProyeccionDto.extend({
  mesesDeCaja: mesesDeCajaDto,
  cajaMinimaExigida: entero,
});
export type ResumenPlanDto = z.infer<typeof resumenPlanDtoSchema>;

export const planFinancieroDtoSchema = z.object({
  id: uuid,
  version,
  code: z.string(),
  name: z.string(),
  kind: z.enum(TIPOS_PLAN_FINANCIERO),
  scenario: z.enum(ESCENARIOS_PLAN),
  basePlanId: uuid.nullable(),
  startMonth: periodo,
  months: z.number().int(),
  status: z.enum(ESTADOS_PLAN),
  opening: balanceDto,
  openingSource: z.enum(['mayor', 'manual']),
  notes: z.string().nullable(),
  createdBy: uuid,
  createdAt: instante,
  updatedBy: uuid,
  updatedAt: instante,
  approvedBy: uuid.nullable(),
  approvedAt: instante.nullable(),
  approvedRunId: uuid.nullable(),
  supersededBy: uuid.nullable(),
  supersededAt: instante.nullable(),
});
export type PlanFinancieroDto = z.infer<typeof planFinancieroDtoSchema>;

export const planesFinancierosDtoSchema = z.array(
  planFinancieroDtoSchema.extend({ resumen: resumenPlanDtoSchema.nullable() }),
);
export type PlanesFinancierosDto = z.infer<typeof planesFinancierosDtoSchema>;

/** Alta, edición o escenario: el plan con su cálculo nuevo. */
export const planCalculadoDtoSchema = planFinancieroDtoSchema.extend({
  calculoId: uuid,
  resumen: resumenPlanDtoSchema,
});
export type PlanCalculadoDto = z.infer<typeof planCalculadoDtoSchema>;

const vector = z.array(entero);
export const palancasPlanDtoSchema = z.object({
  ventas: vector,
  ventasExtra: vector,
  costeVentasExtra: vector,
  costeVentasPb: pb,
  personalMensualCentimos: entero,
  personalExtra: vector,
  estructuraMensualCentimos: entero,
  amortizacionMensualCentimos: entero,
  pmcDias: pb,
  pmpDias: pb,
  tipoInteresPb: pb,
  amortizacionDeudaMensualCentimos: entero,
  tipoImpuestoPb: pb,
  vidaInversionesMeses: pb,
  inversiones: vector,
  dividendos: vector,
  nuevaDeuda: vector,
  cajaMinimaCentimos: entero,
});
export type PalancasPlanDto = z.infer<typeof palancasPlanDtoSchema>;

export const mesPlanDtoSchema = z.object({
  periodo,
  origen: z.enum(['plan', 'real']),
  pyg: cifras,
  balance: cifras.nullable(),
  tesoreria: cifras.nullable(),
});
export type MesPlanDto = z.infer<typeof mesPlanDtoSchema>;

export const planDetalleDtoSchema = z.object({
  plan: planFinancieroDtoSchema,
  palancas: palancasPlanDtoSchema,
  ajustes: z
    .object({
      ventasPb: pb,
      costeVentasPb: pb,
      pmcDias: pb,
      pmpDias: pb,
      plantillaPb: pb,
      tipoInteresPb: pb,
    })
    .nullable(),
  calculo: z
    .object({
      id: uuid,
      planVersion: version,
      actualizado: z.boolean(),
      resumen: resumenPlanDtoSchema,
      meses: z.array(mesPlanDtoSchema),
    })
    .nullish(),
  ultimaReestimacion: z
    .object({
      id: uuid,
      cierre: periodo,
      creada: instante,
      resumen: resumenPlanDtoSchema,
    })
    .nullish(),
  escenarios: z.array(
    z.object({
      id: uuid,
      codigo: z.string(),
      escenario: z.enum(ESCENARIOS_PLAN),
      estado: z.enum(ESTADOS_PLAN),
      resumen: resumenPlanDtoSchema.nullable(),
    }),
  ),
});
export type PlanDetalleDto = z.infer<typeof planDetalleDtoSchema>;

const corto = z.object({
  ventas: entero,
  margenBruto: entero,
  ebitda: entero,
  resultado: entero,
});
const totales = z.object({ ventas: entero, ebitda: entero, resultado: entero });
export const comparativaPlanDtoSchema = z.object({
  planId: uuid,
  presupuestoRunId: uuid,
  forecastRunId: uuid.nullable(),
  cierreForecast: periodo.nullable(),
  ultimoMesCerrado: periodo.nullable(),
  reestimacionPendiente: z.boolean(),
  meses: z.array(
    z.object({
      periodo,
      presupuesto: corto.extend({ caja: entero.nullable() }),
      forecast: corto.extend({
        caja: entero.nullable(),
        origen: z.enum(['plan', 'real']),
      }),
      real: corto.nullable(),
      desviacionReal: totales.nullable(),
    }),
  ),
  totales: z.object({ presupuesto: totales, forecast: totales }),
});
export type ComparativaPlanDto = z.infer<typeof comparativaPlanDtoSchema>;

export const fuentesPlanDtoSchema = z.object({
  inicio: periodo,
  meses: z.number().int(),
  apertura: balanceDto,
  aperturaCuadra: z.boolean(),
  origen: z.object({
    ventasCartera: vector,
    ventasEmbudoPonderado: vector,
    carteraTotal: entero,
    ventasDoceMeses: entero,
  }),
  palancas: z.object({
    ventas: vector,
    costeVentasPb: pb,
    personalMensualCentimos: entero,
    estructuraMensualCentimos: entero,
    amortizacionMensualCentimos: entero,
    pmcDias: pb,
    pmpDias: pb,
    tipoInteresPb: pb,
    amortizacionDeudaMensualCentimos: entero,
  }),
});
export type FuentesPlanDto = z.infer<typeof fuentesPlanDtoSchema>;

export const reestimacionPlanDtoSchema = z.object({
  id: uuid,
  planId: uuid,
  cierre: periodo,
  resumen: resumenPlanDtoSchema,
  mesesReales: z.number().int(),
});
export type ReestimacionPlanDto = z.infer<typeof reestimacionPlanDtoSchema>;

export const simulacionPlanDtoSchema = z.object({
  planId: uuid,
  base: z.object({
    resumen: resumenProyeccionDto,
    mesesDeCaja: mesesDeCajaDto,
  }),
  decisiones: z
    .object({
      resumen: resumenProyeccionDto,
      mesesDeCaja: mesesDeCajaDto,
      efecto: z.object({
        cajaFinal: entero,
        cajaMinima: entero,
        resultado: entero,
        ventas: entero,
      }),
      meses: z.array(z.object({ periodo, caja: entero, resultado: entero })),
    })
    .nullable(),
  tensiones: z.array(
    z.object({
      tension: z.object({ tipo: z.string() }).passthrough(),
      resumen: resumenProyeccionDto,
      mesesDeCaja: mesesDeCajaDto,
      efectoCajaFinal: entero,
      efectoCajaMinima: entero,
    }),
  ),
  dividendo: z
    .object({
      maximoCentimos: entero,
      mesLimitante: periodo,
      limitadoPor: z.enum(['caja', 'patrimonio']),
    })
    .nullable(),
});
export type SimulacionPlanDto = z.infer<typeof simulacionPlanDtoSchema>;
