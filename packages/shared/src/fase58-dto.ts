import { z } from 'zod';
import { ESTADOS_NOMINA, TIPOS_CONTRATO } from './fase58';

// Respuestas de la Fase 58. Importes en céntimos y horas en centésimas como
// texto entero; FTE y ratios en puntos básicos (10.000 = 100 % o 1 FTE). Un
// nulo es falta de dato (sin divisor), no un cero.
const entero = z.string().regex(/^-?(0|[1-9]\d*)$/);
const uuid = z.string().uuid();
const periodo = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/);
const fecha = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const instante = z.string().datetime({ offset: true });

const grupoDto = z.object({ clave: z.string().nullable(), ftePb: entero });

/** Plantilla del mes: agregados; `trabajadores` solo para administración. */
export const plantillaMesDtoSchema = z.object({
  periodo,
  calculada: z.boolean(),
  personas: z.number().int(),
  ftePb: entero,
  altas: z.number().int(),
  bajas: z.number().int(),
  porCategoria: z.array(grupoDto),
  porSexo: z.array(grupoDto),
  porContrato: z.array(grupoDto),
  porCentro: z.array(grupoDto),
  sinFechaAlta: z.number().int(),
  trabajadores: z
    .array(
      z.object({
        trabajadorId: uuid,
        nombre: z.string().nullable(),
        categoria: z.string().nullable(),
        sexo: z.string().nullable(),
        contrato: z.enum(TIPOS_CONTRATO),
        centro: z.string().nullable(),
        dias: z.number().int(),
        jornadaPb: z.number().int(),
        ftePb: z.number().int(),
        alta: z.boolean(),
        baja: z.boolean(),
      }),
    )
    .optional(),
});
export type PlantillaMesDto = z.infer<typeof plantillaMesDtoSchema>;

/** Cabecera de una nómina: sin desglose por trabajador ni textos libres. */
export const nominaDtoSchema = z.object({
  id: uuid,
  periodo,
  fecha,
  referencia: z.string(),
  estado: z.enum(ESTADOS_NOMINA),
  trabajadores: z.number().int(),
  devengadoCentimos: entero,
  ssEmpresaCentimos: entero,
  otrosCentimos: entero,
  ssTrabajadorCentimos: entero,
  irpfCentimos: entero,
  netoCentimos: entero,
  costeCentimos: entero,
  horasPagadasCentesimas: entero,
  horasAusenciaCentesimas: entero,
  asientoId: uuid,
  retencionId: uuid.nullable(),
  anuladaEn: instante.nullable(),
  asientoAnulacionId: uuid.nullable(),
  version: z.number().int().positive(),
  creadaPor: uuid,
  creadaEn: instante,
});
export type NominaDto = z.infer<typeof nominaDtoSchema>;
export const nominasDtoSchema = z.object({ items: z.array(nominaDtoSchema) });

/** Detalle con datos personales: solo administración. */
export const nominaDetalleDtoSchema = nominaDtoSchema.extend({
  notas: z.string().nullable(),
  motivoAnulacion: z.string().nullable(),
  lineas: z.array(
    z.object({
      trabajadorId: uuid,
      devengadoCentimos: entero,
      ssEmpresaCentimos: entero,
      otrosCentimos: entero,
      ssTrabajadorCentimos: entero,
      irpfCentimos: entero,
      netoCentimos: entero,
      horasPagadasCentesimas: entero,
      horasAusenciaCentesimas: entero,
    }),
  ),
});
export type NominaDetalleDto = z.infer<typeof nominaDetalleDtoSchema>;

const mesIndicadoresDto = z.object({
  periodo,
  plantillaCalculada: z.boolean(),
  ftePb: entero,
  nominas: z.number().int(),
  sueldosCentimos: entero,
  ssEmpresaCentimos: entero,
  costeCentimos: entero,
  horasPagadasCentesimas: entero,
  horasAusenciaCentesimas: entero,
  horasImputadasCentesimas: entero,
  ventasCentimos: entero,
  resultadoCentimos: entero,
  gastoPersonalMayorCentimos: entero,
});

const anualDto = z.object({
  mesesComputados: z.number().int(),
  fteMedioPb: entero,
  costeCentimos: entero,
  costeMedioFteCentimos: entero.nullable(),
  ventasCentimos: entero,
  ventasPorFteCentimos: entero.nullable(),
  resultadoPorFteCentimos: entero.nullable(),
  ratioSsSueldosPb: entero.nullable(),
  costeHoraRealCentimos: entero.nullable(),
  absentismoPb: entero.nullable(),
  coberturaHorasObraPb: entero.nullable(),
  gastoPersonalMayorCentimos: entero,
  diferenciaMayorCentimos: entero,
  plantillaMediaPorCategoria: z.array(grupoDto),
});
export type IndicadoresAnualDto = z.infer<typeof anualDto>;

export const indicadoresPersonalDtoSchema = z.object({
  ejercicio: z.number().int(),
  meses: z.array(mesIndicadoresDto),
  anual: anualDto,
  anterior: anualDto,
  variacion: z.object({
    ftePb: entero.nullable(),
    costeCentimos: entero.nullable(),
    costeMedioFteCentimos: entero.nullable(),
    ventasPorFteCentimos: entero.nullable(),
  }),
});
export type IndicadoresPersonalDto = z.infer<
  typeof indicadoresPersonalDtoSchema
>;
