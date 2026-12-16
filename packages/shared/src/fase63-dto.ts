import { z } from 'zod';
import { SEVERIDADES_ALERTA_CIERRE } from './fase56';
import {
  CODIGOS_ALERTA_CUMPLIMIENTO,
  CODIGOS_UMBRAL,
  MAGNITUDES,
  TIPOS_OBLIGACION,
} from './fase63';

// Respuestas de la Fase 63. Los importes llegan en céntimos y la plantilla en
// centésimas de persona, como texto entero. Un nulo es ausencia de dato.
const entero = z.string().regex(/^-?(0|[1-9]\d*)$/);
const uuid = z.string().uuid();
const version = z.number().int().positive();
const fecha = z.string().date();
const anio = z.number().int();
const codigo = z.enum(CODIGOS_UMBRAL);
const magnitud = z.enum(MAGNITUDES);
const tipo = z.enum(TIPOS_OBLIGACION);
const huella = z.string().regex(/^[0-9a-f]{64}$/);
const siNo = z.boolean().nullable();
const estadoEvaluacion = z.enum([
  'propuesta',
  'aprobada',
  'rechazada',
  'anulada',
]);

const cifra = z.object({
  calculado: entero.nullable(),
  declarado: entero.nullable(),
  valor: entero.nullable(),
  proyectado: entero.nullable(),
});

export const situacionUmbralDtoSchema = z.object({
  id: uuid,
  codigo,
  ejercicioMedido: anio,
  limites: z.array(
    z.object({
      magnitud,
      limite: entero,
      valor: entero.nullable(),
      proyectado: entero.nullable(),
      superado: siNo,
      superadoPrevisto: siNo,
      fechaCruce: fecha.nullable(),
    }),
  ),
  ejercicios: z.array(
    z.object({ ejercicio: anio, supera: siNo, superaPrevisto: siNo }),
  ),
  superado: siNo,
  previsto: siNo,
  anterior: siNo,
  cambia: z.boolean(),
  fechaCruce: fecha.nullable(),
  vigente: siNo,
  vigentePrevisto: siNo,
  consecuencia: z.string(),
  norma: z.string(),
  avisos: z.array(z.string()),
  version,
});
export type SituacionUmbralDto = z.infer<typeof situacionUmbralDtoSchema>;

export const situacionUmbralesDtoSchema = z.object({
  ejercicio: anio,
  fecha,
  umbrales: z.array(situacionUmbralDtoSchema),
  sinCatalogo: z.array(codigo),
  magnitudes: z.array(
    z.object({
      ejercicio: anio,
      terminado: z.boolean(),
      huella,
      cifras: z.object({
        cifra_negocios: cifra,
        activo: cifra,
        plantilla_media: cifra,
        volumen_operaciones: cifra,
        operaciones_vinculadas: cifra,
      }),
      trabajadoresSinFecha: z.number().int(),
      evaluacion: z
        .object({
          id: uuid,
          estado: estadoEvaluacion,
          version,
          desfasada: z.boolean(),
        })
        .nullable(),
    }),
  ),
});
export type SituacionUmbralesDto = z.infer<typeof situacionUmbralesDtoSchema>;

export const umbralLegalDtoSchema = z.object({
  id: uuid,
  ejercicio: anio,
  codigo,
  limites: z.array(z.object({ magnitud, valor: entero })),
  minimoLimites: z.number().int(),
  ejerciciosConsecutivos: z.number().int(),
  mide: z.enum(['anterior', 'propio']),
  comparador: z.enum(['mayor', 'mayor_igual']),
  rige: z.enum(['superado', 'no_superado']),
  fechaExigible: fecha.nullable(),
  consecuencia: z.string(),
  norma: z.string(),
  actualizadoPor: uuid,
  actualizadoEn: z.string(),
  version,
});
export type UmbralLegalDto = z.infer<typeof umbralLegalDtoSchema>;
export const catalogoUmbralesDtoSchema = z.object({
  ejercicio: anio,
  umbrales: z.array(umbralLegalDtoSchema),
});

export const evaluacionUmbralesDtoSchema = z.object({
  id: uuid,
  ejercicio: anio,
  cifras: z.array(
    z.object({
      magnitud,
      calculado: entero.nullable(),
      declarado: entero.nullable(),
    }),
  ),
  resultados: z.array(z.object({ codigo, supera: siNo })),
  huella,
  referencia: z.string(),
  estado: estadoEvaluacion,
  creadoPor: uuid,
  creadoEn: z.string(),
  decididoPor: uuid.nullable(),
  decididoEn: z.string().nullable(),
  motivoDecision: z.string().nullable(),
  version,
});
export type EvaluacionUmbralesDto = z.infer<typeof evaluacionUmbralesDtoSchema>;
export const evaluacionesUmbralesDtoSchema = z.object({
  ejercicio: anio,
  evaluaciones: z.array(evaluacionUmbralesDtoSchema),
});

export const obligacionDtoSchema = z.object({
  id: uuid,
  ejercicio: anio,
  tipo,
  descripcion: z.string().nullable(),
  vencimiento: fecha,
  plazo: z
    .object({
      meses: z.number().int(),
      desde: z.enum(['cierre', 'aprobacion']),
    })
    .nullable(),
  norma: z.string(),
  responsableId: uuid.nullable(),
  estado: z.enum(['pendiente', 'cumplida', 'no_aplica']),
  motivo: z.string().nullable(),
  evidencia: z
    .object({
      fecha,
      documentoId: uuid,
      sha256: huella,
      referencia: z.string(),
    })
    .nullable(),
  version,
});
export type ObligacionDto = z.infer<typeof obligacionDtoSchema>;

export const SEMAFOROS_OBLIGACION = [
  'no_aplica',
  'cumplida',
  'fuera_de_plazo',
  'vencida',
  'proxima',
  'en_plazo',
] as const;
export const obligacionCalendarioDtoSchema = obligacionDtoSchema.extend({
  responsable: z.string().nullable(),
  semaforo: z.enum(SEMAFOROS_OBLIGACION),
  diasRestantes: z.number().int().nullable(),
  estimado: z.boolean(),
});
export type ObligacionCalendarioDto = z.infer<
  typeof obligacionCalendarioDtoSchema
>;
export const calendarioSocietarioDtoSchema = z.object({
  fecha,
  diasAviso: z.number().int(),
  obligaciones: z.array(obligacionCalendarioDtoSchema),
});
export const calendarioGeneradoDtoSchema = z.object({
  ejercicio: anio,
  creadas: z.array(obligacionDtoSchema),
  omitidas: z.array(z.object({ tipo, motivo: z.string() })),
});

export const alertasCumplimientoDtoSchema = z.object({
  ejercicio: anio,
  fecha,
  alertas: z.array(
    z.object({
      codigo: z.enum(CODIGOS_ALERTA_CUMPLIMIENTO),
      severidad: z.enum(SEVERIDADES_ALERTA_CIERRE),
      detalle: z.string(),
      referencias: z.array(z.string()),
    }),
  ),
});
export type AlertasCumplimientoDto = z.infer<
  typeof alertasCumplimientoDtoSchema
>;
export const responsablesCumplimientoDtoSchema = z.object({
  responsables: z.array(z.object({ id: uuid, nombre: z.string() })),
});
