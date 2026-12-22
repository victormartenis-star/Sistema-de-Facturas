import { z } from 'zod';
import {
  AMBITOS_RIESGO,
  CATEGORIAS_RIESGO,
  FRECUENCIAS_CONTROL,
  TIPOS_SEGURO,
} from './fase72';
import { CONFLICTOS_SOD } from './grc';

// Contratos de salida de la Fase 72: céntimos como texto entero (sin
// flotantes), puntuaciones de 1 a 25 y fechas ISO.
const entero = z.string().regex(/^(0|[1-9]\d*)$/);
const id = z.string().uuid();
const fecha = z.string().date();
const texto = z.string();
const version = z.number().int().positive();
const cuenta = z.number().int().min(0);
const puntos = z.number().int().min(1).max(25);
const punto = z.number().int().min(1).max(5);
const nivel = z.enum(['bajo', 'medio', 'alto', 'critico']);
const tipoSeguro = z.enum(TIPOS_SEGURO);

export const riesgoDtoSchema = z.object({
  id,
  codigo: texto,
  titulo: texto,
  descripcion: texto,
  ambito: z.enum(AMBITOS_RIESGO),
  obraId: id.nullable(),
  proceso: texto.nullable(),
  categoria: z.enum(CATEGORIAS_RIESGO),
  responsableId: id,
  alertas: z.array(z.number().int()),
  seguros: z.array(tipoSeguro),
  estado: z.enum(['abierto', 'cerrado']),
  fechaCierre: fecha.nullable(),
  motivoCierre: texto.nullable(),
  version,
});

export const evaluacionRiesgoDtoSchema = z.object({
  id,
  secuencia: z.number().int().positive(),
  fecha,
  probabilidad: punto,
  impacto: punto,
  inherente: puntos,
  residual: puntos,
  nivel,
  controles: z.array(
    z.object({ id, codigo: texto, mitigacionPb: z.number().int() }),
  ),
  justificacion: texto,
  evaluadaPor: id,
});

export const accionRiesgoDtoSchema = z.object({
  id,
  riesgoId: id,
  descripcion: texto,
  responsableId: id,
  fechaLimite: fecha,
  estado: z.enum(['pendiente', 'hecha', 'cancelada']),
  fechaCierre: fecha.nullable(),
  resultado: texto.nullable(),
  version,
});
export type AccionRiesgoDto = z.infer<typeof accionRiesgoDtoSchema>;

export const materializacionDtoSchema = z.object({
  id,
  riesgoId: id,
  fecha,
  alerta: z.number().int().nullable(),
  impactoCentimos: entero,
  descripcion: texto,
  registradaPor: id,
});

export const controlDtoSchema = z.object({
  id,
  riesgoId: id,
  codigo: texto,
  nombre: texto,
  descripcion: texto,
  frecuencia: z.enum(FRECUENCIAS_CONTROL),
  responsableId: id,
  mitigacionPb: z.number().int().min(1).max(9000),
  fechaInicio: fecha,
  estado: z.enum(['activo', 'baja']),
  fechaBaja: fecha.nullable(),
  motivoBaja: texto.nullable(),
  version,
});
const resultado = z.enum(['eficaz', 'ineficaz']);
export const controlSituacionDtoSchema = controlDtoSchema.extend({
  responsable: texto,
  ultimaPrueba: z.object({ fecha, resultado }).nullable(),
  limitePrueba: fecha,
  /** `null`: el control no estaba en marcha ese día. */
  situacion: z.enum(['eficaz', 'ineficaz', 'sin_probar', 'vencido']).nullable(),
});
export type ControlSituacionDto = z.infer<typeof controlSituacionDtoSchema>;

export const pruebaControlDtoSchema = z.object({
  id,
  controlId: id,
  secuencia: z.number().int().positive(),
  fecha,
  resultado,
  evidencia: texto,
  documentoId: id.nullable(),
  probadoPor: id,
});
export const pruebasControlDtoSchema = controlSituacionDtoSchema.extend({
  pruebas: z.array(pruebaControlDtoSchema),
});

export const controlesDtoSchema = z.object({
  fecha,
  controles: z.array(controlSituacionDtoSchema),
  segregacion: z.array(
    z.object({
      conflicto: z.enum(CONFLICTOS_SOD),
      descripcion: texto,
      modo: z.enum(['bloquear', 'justificar', 'auditar']),
      fija: z.boolean(),
      configurada: z.boolean(),
      version: z.number().int().min(0),
    }),
  ),
});

const riesgoMapaDtoSchema = riesgoDtoSchema.extend({
  responsable: texto,
  obra: texto.nullable(),
  evaluacion: evaluacionRiesgoDtoSchema.nullable(),
  inherente: puntos.nullable(),
  /** Recalculado con los controles que mitigan en la fecha pedida. */
  residual: puntos.nullable(),
  nivel: nivel.nullable(),
  controles: z.array(controlSituacionDtoSchema),
  acciones: z.array(accionRiesgoDtoSchema.extend({ responsable: texto })),
  polizas: z.array(
    z.object({
      polizaId: id,
      numero: texto,
      tipo: tipoSeguro,
      sumaCentimos: entero,
      hasta: fecha,
    }),
  ),
});
export type RiesgoMapaDto = z.infer<typeof riesgoMapaDtoSchema>;
export const mapaRiesgosDtoSchema = z.object({
  fecha,
  riesgos: z.array(riesgoMapaDtoSchema),
});
export const riesgoFichaDtoSchema = riesgoMapaDtoSchema.extend({
  fecha,
  evaluaciones: z.array(evaluacionRiesgoDtoSchema),
  materializaciones: z.array(materializacionDtoSchema),
});
export const responsablesRiesgosDtoSchema = z.object({
  responsables: z.array(z.object({ id, nombre: texto })),
});
export const plantillaRiesgosDtoSchema = z.object({ creados: z.array(texto) });

const alertaRiesgoDtoSchema = z.object({
  numero: z.number().int().nullable(),
  codigo: z.enum([
    'obra_sin_seguro',
    'poliza_vence',
    'control_no_probado',
    'riesgo_alto_sin_plan',
  ]),
  severidad: z.enum(['alta', 'media']),
  entidadId: id,
  mensaje: texto,
  riesgos: z.array(z.object({ id, codigo: texto })),
});
export const alertasRiesgosDtoSchema = z.object({
  fecha,
  alertas: z.array(alertaRiesgoDtoSchema),
  riesgosSinEvaluar: cuenta,
  obrasSinRequisitos: cuenta,
});

export const coberturaSeguroDtoSchema = z.object({
  id,
  polizaId: id,
  tipo: tipoSeguro,
  obraId: id.nullable(),
  sumaCentimos: entero,
  franquiciaCentimos: entero,
  estado: z.enum(['activa', 'baja']),
  fechaBaja: fecha.nullable(),
  motivoBaja: texto.nullable(),
  version,
});
export type CoberturaSeguroDto = z.infer<typeof coberturaSeguroDtoSchema>;

export const siniestroDtoSchema = z.object({
  id,
  coberturaId: id,
  obraId: id.nullable(),
  referencia: texto,
  fechaSiniestro: fecha,
  fechaParte: fecha,
  descripcion: texto,
  reclamadoCentimos: entero,
  indemnizacionCentimos: entero.nullable(),
  estado: z.enum(['abierto', 'en_tramite', 'cerrado', 'rechazado']),
  ultimaNota: texto.nullable(),
  fechaCierre: fecha.nullable(),
  version,
});
export type SiniestroDto = z.infer<typeof siniestroDtoSchema>;

export const segurosDtoSchema = z.object({
  fecha,
  polizas: z.array(
    z.object({
      id,
      numero: texto,
      descripcion: texto,
      aseguradora: texto,
      estado: z.enum(['activa', 'anulada']),
      desde: fecha,
      hasta: fecha,
      enVigor: z.boolean(),
      primaCentimos: entero,
      primaPendienteCentimos: entero,
      coberturas: z.array(coberturaSeguroDtoSchema),
      siniestros: z.array(siniestroDtoSchema),
    }),
  ),
});
export type PolizaSeguroDto72 = z.infer<
  typeof segurosDtoSchema
>['polizas'][number];

const situacionObra = {
  cubierta: z.boolean(),
  detalle: z.array(
    z.object({
      tipo: tipoSeguro,
      minimoCentimos: entero,
      contratadoCentimos: entero,
      cubierto: z.boolean(),
    }),
  ),
};
export const requisitoSeguroDtoSchema = z.object({
  id,
  obraId: id,
  tipo: tipoSeguro,
  minimoCentimos: entero,
  origen: texto,
  estado: z.enum(['vigente', 'baja']),
  fechaBaja: fecha.nullable(),
  motivoBaja: texto.nullable(),
  version,
});
export type RequisitoSeguroDto = z.infer<typeof requisitoSeguroDtoSchema>;
export const requisitoCreadoDtoSchema = requisitoSeguroDtoSchema.extend({
  cobertura: z.object(situacionObra),
});
export const segurosObraDtoSchema = z.object({
  obraId: id,
  fecha,
  ...situacionObra,
  requisitos: z.array(requisitoSeguroDtoSchema),
  coberturas: z.array(
    z.object({
      id,
      polizaId: id,
      numero: texto,
      obraId: id.nullable(),
      tipo: tipoSeguro,
      sumaCentimos: entero,
      franquiciaCentimos: entero,
      desde: fecha,
      hasta: fecha,
    }),
  ),
});

export const dependenciaDtoSchema = z.object({
  id,
  tipo: z.enum(['proveedor', 'persona', 'sistema']),
  nombre: texto,
  proveedorId: id.nullable(),
  criticidad: punto,
  plan: texto,
  responsableId: id,
  fechaRevision: fecha,
  estado: z.enum(['activa', 'baja']),
  fechaBaja: fecha.nullable(),
  motivoBaja: texto.nullable(),
  version,
});
const dependenciaListaDtoSchema = dependenciaDtoSchema.extend({
  responsable: texto,
});
export type DependenciaListaDto = z.infer<typeof dependenciaListaDtoSchema>;
export const continuidadDtoSchema = z.object({
  dependencias: z.array(dependenciaListaDtoSchema),
});

export const informeRiesgosDtoSchema = z.object({
  id,
  ejercicio: z.number().int(),
  trimestre: z.number().int().min(1).max(4),
  edicion: z.number().int().positive(),
  emitidoEl: fecha,
  emitidoPor: id,
  comentarios: texto.nullable(),
  huella: z.string().regex(/^[0-9a-f]{64}$/),
});
export const informesRiesgosDtoSchema = z.object({
  informes: z.array(informeRiesgosDtoSchema),
});
export const informeRiesgosDetalleDtoSchema = informeRiesgosDtoSchema.extend({
  integro: z.boolean(),
  datos: z.object({
    periodo: z.object({ desde: fecha, hasta: fecha }),
    situacionA: fecha,
    resumen: z.object({
      abiertos: cuenta,
      porNivel: z.object({
        critico: cuenta,
        alto: cuenta,
        medio: cuenta,
        bajo: cuenta,
      }),
      sinEvaluar: cuenta,
      accionesVencidas: cuenta,
      impactoMaterializadoCentimos: entero,
    }),
    riesgos: z.array(riesgoMapaDtoSchema),
    alertas: z.array(alertaRiesgoDtoSchema),
    materializaciones: z.array(
      z.object({
        riesgo: texto,
        fecha,
        alerta: z.number().int().nullable(),
        impactoCentimos: entero,
        descripcion: texto,
      }),
    ),
    polizas: segurosDtoSchema.shape.polizas,
    dependencias: z.array(dependenciaListaDtoSchema),
  }),
});
