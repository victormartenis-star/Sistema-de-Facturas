import { z } from 'zod';
import {
  CLASES_SCORING,
  ESTADOS_LIMITE,
  MODOS_LIMITE,
  PLANTILLAS_RECLAMACION,
} from './fase70';

// Contratos de salida de la Fase 70: céntimos como texto entero (sin
// flotantes), fechas ISO e instantes con zona.
const entero = z.string().regex(/^-?(0|[1-9]\d*)$/);
const id = z.string().uuid();
const fecha = z.string().date();
const instante = z.string().datetime({ offset: true });
const nivel = z.number().int().min(0).max(4);

export const exposicionDtoSchema = z.object({
  pendienteCobro: entero,
  retenciones: entero,
  produccionSinFacturar: entero,
  avales: entero,
  abonosPendientes: entero,
  ofertasPonderadas: entero,
  total: entero,
});

export const evaluacionLimiteDtoSchema = z.object({
  estado: z.enum(['sin_limite', 'dentro', 'superado']),
  bloquea: z.boolean(),
  exposicion: entero,
  limite: entero.nullable(),
  disponible: entero.nullable(),
  exceso: entero,
  usoPb: z.number().int().nullable(),
});

export const limiteRiesgoDtoSchema = z.object({
  id,
  contactId: id,
  version: z.number().int().positive(),
  importe: entero,
  modo: z.enum(MODOS_LIMITE),
  fechaRevision: fecha,
  motivo: z.string(),
  estado: z.enum(ESTADOS_LIMITE),
  creadoPor: id,
  creadoEn: instante,
  revisadoPor: id.nullable(),
  revisadoEn: instante.nullable(),
  motivoRevision: z.string().nullable(),
  sustituidoEn: instante.nullable(),
});
export type LimiteRiesgoDto = z.infer<typeof limiteRiesgoDtoSchema>;
export const limitesRiesgoDtoSchema = z.array(
  limiteRiesgoDtoSchema.extend({ cliente: z.string() }),
);
export type LimiteRiesgoListaDto = z.infer<
  typeof limitesRiesgoDtoSchema
>[number];

export const riesgosClientesDtoSchema = z.array(
  z.object({
    contactId: id,
    nombre: z.string(),
    nif: z.string().nullable(),
    exposicion: exposicionDtoSchema,
    vencido: entero,
    evaluacion: evaluacionLimiteDtoSchema,
    limitePropuesto: limiteRiesgoDtoSchema.nullable(),
    puntos: z.number().int(),
    clase: z.enum(CLASES_SCORING),
  }),
);

export const riesgoClienteDtoSchema = z.object({
  cliente: z.object({ id, nombre: z.string(), nif: z.string().nullable() }),
  fecha,
  exposicion: exposicionDtoSchema,
  limite: limiteRiesgoDtoSchema.nullable(),
  limitePropuesto: limiteRiesgoDtoSchema.nullable(),
  revisionVencida: z.boolean(),
  /** Con `importe`, incluye la operación simulada. */
  evaluacion: evaluacionLimiteDtoSchema,
  scoring: z.object({
    puntos: z.number().int(),
    clase: z.enum(CLASES_SCORING),
    factores: z.array(
      z.object({ factor: z.string(), puntos: z.number().int() }),
    ),
    anterior: z
      .object({
        fecha,
        puntos: z.number().int(),
        clase: z.enum(CLASES_SCORING),
      })
      .nullable(),
  }),
  historial: z.object({
    retrasoMedioDias: z.number().int(),
    vencidoPb: z.number().int(),
    antiguedadMeses: z.number().int(),
    incidencias: z.number().int(),
    volumen12m: entero,
  }),
  tipoDemoraPb: z.number().int().nullable(),
  vencimientos: z.array(
    z.object({
      contactId: id,
      invoiceId: id,
      numero: z.string(),
      milestoneId: id,
      kind: z.enum(['ordinario', 'retencion']),
      vencimiento: fecha,
      pendiente: entero,
      importe: entero,
      cobros: z.array(z.object({ fecha, importe: entero })),
      dudoso: z.boolean(),
      diasVencido: z.number().int(),
      nivel,
      interesesDemora: entero.nullable(),
    }),
  ),
  seguro: z
    .object({
      id,
      aseguradora: z.string(),
      poliza: z.string(),
      cobertura: entero,
      coberturaPb: z.number().int(),
      desde: fecha,
      hasta: fecha,
      plazoAvisoDias: z.number().int(),
      cubierto: entero,
      impagadosAComunicar: z.array(
        z.object({
          invoiceId: id,
          numero: z.string(),
          vencimiento: fecha,
          pendiente: entero,
          fechaLimiteAviso: fecha,
          plazoVencido: z.boolean(),
        }),
      ),
    })
    .nullable(),
  cartas: z.array(
    z.object({
      id,
      runId: id,
      invoiceId: id,
      nivel,
      plantilla: z.enum(PLANTILLAS_RECLAMACION),
      diasVencido: z.number().int(),
      pendiente: entero,
      intereses: entero,
      indemnizacion: entero,
      creadaEn: instante,
    }),
  ),
});
export type RiesgoClienteDto = z.infer<typeof riesgoClienteDtoSchema>;

export const reclamacionDtoSchema = z.object({
  id,
  fecha,
  origen: z.enum(['manual', 'automatico']),
  tipoDemoraPb: z.number().int(),
  cartas: z.number().int(),
  pendiente: entero,
  intereses: entero,
  candidatosDudoso: z.number().int(),
  creadoPor: id.nullable(),
  creadoEn: instante,
  detalle: z.array(
    z.object({
      id,
      contactId: id,
      cliente: z.string(),
      invoiceId: id,
      milestoneId: id,
      nivel,
      plantilla: z.enum(PLANTILLAS_RECLAMACION),
      vencimiento: fecha,
      diasVencido: z.number().int(),
      pendiente: entero,
      intereses: entero,
      indemnizacion: entero,
      texto: z.string(),
    }),
  ),
});
export const reclamacionesDtoSchema = z.array(reclamacionDtoSchema);
export const reclamacionEjecutadaDtoSchema = reclamacionDtoSchema.extend({
  candidatosDudosoFacturas: z.array(id),
  scorings: z.number().int(),
});

const importesPrevistos = { pendiente: entero, esperado: entero };
export const previsionCobrosDtoSchema = z.object({
  fecha,
  meses: z.number().int(),
  ...importesPrevistos,
  porMes: z.array(
    z.object({ mes: z.string().regex(/^\d{4}-\d{2}$/), ...importesPrevistos }),
  ),
  posterior: z.object(importesPrevistos),
  porCliente: z.array(
    z.object({
      contactId: id,
      nombre: z.string(),
      retrasoMedioDias: z.number().int(),
      ...importesPrevistos,
    }),
  ),
});

export const TIPOS_ALERTA_COBRO = [
  'limite_superado',
  'revision_limite',
  'scoring_empeora',
  'cobro_no_producido',
] as const;
export const alertasCobroDtoSchema = z.array(
  z.object({
    tipo: z.enum(TIPOS_ALERTA_COBRO),
    contactId: id,
    cliente: z.string(),
    detalle: z.string(),
    importe: entero.optional(),
    invoiceId: id.optional(),
  }),
);

export const seguroCreditoDtoSchema = z.object({
  id,
  contactId: id,
  aseguradora: z.string(),
  poliza: z.string(),
  cobertura: entero,
  coberturaPb: z.number().int(),
  desde: fecha,
  hasta: fecha,
  plazoAvisoDias: z.number().int(),
});
export const segurosCreditoDtoSchema = z.array(
  seguroCreditoDtoSchema.extend({ cliente: z.string() }),
);
