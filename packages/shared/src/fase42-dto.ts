import { z } from 'zod';
import {
  ESTADOS_ESTUDIO_LEASING,
  ESTADOS_LEASING,
  RECOMENDACIONES_LEASING,
  TIPOS_ESTUDIO_LEASING,
} from './fase42';

// Contratos de salida de la Fase 42: céntimos como texto entero (sin
// flotantes), fechas ISO e instantes con zona.
const entero = z.string().regex(/^-?(0|[1-9]\d*)$/);
const id = z.string().uuid();
const fecha = z.string().date();
const instante = z.string().datetime({ offset: true });

export const leasingDtoSchema = z.object({
  id,
  referencia: z.string(),
  equipoId: id,
  contactId: id.nullable(),
  fechaPrimeraCuota: fecha,
  plazoMeses: z.number().int(),
  principalCentimos: entero,
  tipoInteresPb: z.number().int(),
  opcionCompraCentimos: entero,
  comisionCancelacionPb: z.number().int(),
  cuotaCentimos: entero,
  estado: z.enum(ESTADOS_LEASING),
  canceladoEn: fecha.nullable(),
  costeCancelacionCentimos: entero.nullable(),
  estudioCancelacionId: id.nullable(),
  notas: z.string().nullable(),
  fecha,
  capitalVivoCentimos: entero,
  cortoPlazoCentimos: entero,
  largoPlazoCentimos: entero,
  cuotasPendientes: z.number().int(),
  pagosPendientesCentimos: entero,
  interesesPendientesCentimos: entero,
  proximaCuota: z.object({ fecha, importe: entero }).nullable(),
  creadoPor: id,
  creadoEn: instante,
  version: z.number().int().positive(),
});
export type LeasingDto = z.infer<typeof leasingDtoSchema>;
export const leasingsDtoSchema = z.array(leasingDtoSchema);

export const filaCuadroDtoSchema = z.object({
  numero: z.number().int(),
  tipo: z.enum(['cuota', 'opcion', 'cancelacion']),
  fecha,
  importe: entero,
  intereses: entero,
  capital: entero,
  pendiente: entero,
});
export const leasingDetalleDtoSchema = leasingDtoSchema.extend({
  totalInteresesCentimos: entero,
  cuadro: z.array(filaCuadroDtoSchema),
});
export type LeasingDetalleDto = z.infer<typeof leasingDetalleDtoSchema>;

export const resumenLeasingDtoSchema = z.object({
  fecha,
  contratosVigentes: z.number().int(),
  capitalVivoCentimos: entero,
  cortoPlazoCentimos: entero,
  largoPlazoCentimos: entero,
  mayorLargoCentimos: entero,
  mayorCortoCentimos: entero,
  diferenciaCentimos: entero,
  reclasificacionPendienteCentimos: entero,
  interesesEjercicioCentimos: entero,
  mayorInteresesCentimos: entero,
});
export type ResumenLeasingDto = z.infer<typeof resumenLeasingDtoSchema>;

export const estudioLeasingDtoSchema = z.object({
  id,
  tipo: z.enum(TIPOS_ESTUDIO_LEASING),
  equipoId: id.nullable(),
  leasingId: id.nullable(),
  versionLeasing: z.number().int().nullable(),
  fecha,
  descripcion: z.string(),
  tasaDescuentoPb: z.number().int(),
  cajaDisponibleCentimos: entero,
  colchonCajaCentimos: entero,
  /** Foto del cálculo: céntimos en texto, banderas y motivos. */
  parametros: z.record(z.unknown()),
  resultado: z.record(z.unknown()),
  recomendacion: z.enum(RECOMENDACIONES_LEASING),
  estado: z.enum(ESTADOS_ESTUDIO_LEASING),
  propuestoPor: id,
  propuestoEn: instante,
  revisadoPor: id.nullable(),
  revisadoEn: instante.nullable(),
  motivoRevision: z.string().nullable(),
  version: z.number().int().positive(),
});
export type EstudioLeasingDto = z.infer<typeof estudioLeasingDtoSchema>;
export const estudiosLeasingDtoSchema = z.array(estudioLeasingDtoSchema);

export const polizaFlotaDtoSchema = z.object({
  id,
  equipoId: id,
  numero: z.string(),
  descripcion: z.string(),
  inicio: fecha,
  fin: fecha,
  primaCentimos: entero,
  primaPeriodoCentimos: entero,
  version: z.number().int().positive(),
});
export type PolizaFlotaDto = z.infer<typeof polizaFlotaDtoSchema>;

export const costeEquipoDtoSchema = z.object({
  equipoId: id,
  nombre: z.string(),
  desde: fecha,
  hasta: fecha,
  margenPb: z.number().int(),
  horasTrabajadas: z.number(),
  imputadoObrasCentimos: entero,
  amortizacionCentimos: entero,
  mantenimientoCentimos: entero,
  combustibleCentimos: entero,
  seguroCentimos: entero,
  otrosCentimos: entero,
  interesesLeasingCentimos: entero,
  totalCentimos: entero,
  /** Céntimos por hora trabajada; null sin horas. */
  costeHoraCentimos: entero.nullable(),
  tarifaConMargenCentimos: entero.nullable(),
  /** Tarifa interna vigente en €/h (numeric de la ficha). */
  tarifaVigente: z.string().nullable(),
  polizas: z.array(polizaFlotaDtoSchema),
  avisos: z.array(z.string()),
});
export type CosteEquipoDto = z.infer<typeof costeEquipoDtoSchema>;

const criterioPrevision = z.object({
  criterio: z.enum(['horas', 'km', 'ciclos', 'calendario']),
  restante: entero,
  fechaPrevista: fecha.nullable(),
});
export const previsionEquipoDtoSchema = z.object({
  equipoId: id,
  nombre: z.string(),
  fecha,
  ritmoDiaCentesimas: z.object({
    horas: entero.nullable(),
    km: entero.nullable(),
    ciclos: entero.nullable(),
  }),
  planes: z.array(
    z.object({
      planId: id,
      nombre: z.string(),
      tipo: z.string(),
      criterios: z.array(criterioPrevision),
      fechaPrevista: fecha.nullable(),
      vencido: z.boolean(),
    }),
  ),
});
export type PrevisionEquipoDto = z.infer<typeof previsionEquipoDtoSchema>;

export const segurosFlotaDtoSchema = z.object({
  fecha,
  equipos: z.array(
    z.object({
      equipoId: id,
      nombre: z.string(),
      codigo: z.string().nullable(),
      cubierto: z.boolean(),
      polizas: z.array(polizaFlotaDtoSchema),
    }),
  ),
  sinSeguro: z.number().int(),
});
export type SegurosFlotaDto = z.infer<typeof segurosFlotaDtoSchema>;

export const vinculoSeguroDtoSchema = z.object({
  id,
  numero: z.string(),
  equipoId: id.nullable(),
  version: z.number().int().positive(),
});
export type VinculoSeguroDto = z.infer<typeof vinculoSeguroDtoSchema>;
