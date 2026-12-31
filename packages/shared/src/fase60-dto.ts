import { z } from 'zod';
import {
  AMBITOS_LIMITE,
  AVISOS_VINCULADAS,
  CLASIFICACIONES_VINCULADA,
  CONTRATO_SOCIO_TRANSITIONS,
  EXPEDIENTE_VALOR_TRANSITIONS,
  FINALIDADES_LIMITE,
  INTERES_VINCULADO_TRANSITIONS,
  METODOS_VALORACION,
  OPERACION_VINCULADA_TRANSITIONS,
  SENTIDOS_VINCULADA,
  TIPOS_OPERACION_VINCULADA,
  TIPOS_PARTE_VINCULADA,
} from './fase60';

// Respuestas de la Fase 60. Los importes llegan en céntimos, como texto
// entero. Un nulo es ausencia de dato, no un cero.
const entero = z.string().regex(/^-?(0|[1-9]\d*)$/);
const uuid = z.string().uuid();
const version = z.number().int().positive();
const fecha = z.string().date();
const anio = z.number().int();
const huella = z.string().regex(/^[0-9a-f]{64}$/);
const tipoParte = z.enum(TIPOS_PARTE_VINCULADA);
const tipoOperacion = z.enum(TIPOS_OPERACION_VINCULADA);
const clasificacion = z.enum(CLASIFICACIONES_VINCULADA);
const sentido = z.enum(SENTIDOS_VINCULADA);
const estadosDe = <E extends string>(t: Record<E, unknown>) =>
  z.enum(Object.keys(t) as [E, ...E[]]);

/* ───────────────────────────── partes y cuentas ───────────────────────────── */

export const parteVinculadaDtoSchema = z.object({
  id: uuid,
  contactoId: uuid,
  tipo: tipoParte,
  motivo: z.string(),
  desde: fecha,
  hasta: fecha.nullable(),
  motivoFin: z.string().nullable(),
  version,
});
export const cuentaVinculadaDtoSchema = z.object({
  id: uuid,
  parteId: uuid,
  cuentaId: uuid,
  retirada: z
    .object({ en: z.string(), por: uuid, motivo: z.string() })
    .nullable(),
  version,
});
export const partesVinculadasDtoSchema = z.object({
  partes: z.array(
    parteVinculadaDtoSchema.extend({
      nombre: z.string(),
      nif: z.string().nullable(),
    }),
  ),
  /** Solo las que siguen asignadas. */
  cuentas: z.array(
    cuentaVinculadaDtoSchema
      .omit({ retirada: true })
      .extend({ cuenta: z.string(), nombre: z.string() }),
  ),
});
export type PartesVinculadasDto = z.infer<typeof partesVinculadasDtoSchema>;

/* ───────────────────────────── operaciones ───────────────────────────── */

export const operacionesVinculadasDtoSchema = z.object({
  ejercicio: anio,
  corte: fecha,
  total: z.number().int(),
  operaciones: z.array(
    z.object({
      origen: z.enum(['factura', 'apunte', 'manual']),
      origenId: uuid,
      fecha,
      parteId: uuid,
      tipo: clasificacion,
      sentido,
      importeCentimos: entero,
      descripcion: z.string(),
      /** De la clasificación o de la operación a mano; nulo si es automática. */
      version: version.nullable(),
    }),
  ),
});
export type OperacionesVinculadasDto = z.infer<
  typeof operacionesVinculadasDtoSchema
>;

/** Operación a mano o clasificación; esta no lleva persona, fecha ni importe. */
export const operacionVinculadaDtoSchema = z.object({
  id: uuid,
  origen: z.enum(['factura', 'apunte', 'manual']),
  origenId: uuid,
  tipo: clasificacion,
  descripcion: z.string(),
  parteId: uuid.nullable(),
  fecha: fecha.nullable(),
  sentido: sentido.nullable(),
  importeCentimos: entero.nullable(),
  estado: estadosDe(OPERACION_VINCULADA_TRANSITIONS),
  motivo: z.string().nullable(),
  version,
});

/* ───────────────────────────── límites y resumen ───────────────────────────── */

export const limiteVinculadasDtoSchema = z.object({
  id: uuid,
  ejercicio: anio,
  finalidad: z.enum(FINALIDADES_LIMITE),
  ambito: z.enum(AMBITOS_LIMITE),
  limiteCentimos: entero,
  baseLegal: z.string(),
  version,
});
export type LimiteVinculadasDto = z.infer<typeof limiteVinculadasDtoSchema>;
export const limitesVinculadasDtoSchema = z.object({
  ejercicio: anio,
  limites: z.array(limiteVinculadasDtoSchema),
});

const aviso = z.object({
  codigo: z.enum(AVISOS_VINCULADAS),
  parteId: uuid.optional(),
  tipo: tipoOperacion.nullable().optional(),
  cuenta: z.string().optional(),
  contratoId: uuid.optional(),
  importeCentimos: entero.optional(),
  limiteCentimos: entero.optional(),
});
export type AvisoVinculadasDto = z.infer<typeof aviso>;
export const alertasVinculadasDtoSchema = z.object({
  ejercicio: anio,
  corte: fecha,
  alertas: z.array(aviso),
});
export const resumenVinculadasDtoSchema = z.object({
  ejercicio: anio,
  corte: fecha,
  partes: z.array(
    z.object({
      id: uuid,
      nombre: z.string(),
      nif: z.string().nullable(),
      tipo: tipoParte,
      operaciones: z.array(
        z.object({
          tipo: tipoOperacion,
          ingresosCentimos: entero,
          pagosCentimos: entero,
          totalCentimos: entero,
          operaciones: z.number().int(),
        }),
      ),
      totalCentimos: entero,
    }),
  ),
  saldos: z.array(
    z.object({
      cuenta: z.string(),
      nombre: z.string(),
      parteId: uuid.nullable(),
      saldoCentimos: entero,
    }),
  ),
  limites: z.array(limiteVinculadasDtoSchema),
  superaciones: z.array(
    z.object({
      finalidad: z.enum(FINALIDADES_LIMITE),
      ambito: z.enum(AMBITOS_LIMITE),
      limiteCentimos: entero,
      parteId: uuid,
      tipo: tipoOperacion.nullable(),
      importeCentimos: entero,
    }),
  ),
  contratosInscritos: z.number().int(),
  avisos: z.array(aviso),
});
export type ResumenVinculadasDto = z.infer<typeof resumenVinculadasDtoSchema>;

/* ───────────────────────────── expedientes ───────────────────────────── */

export const expedienteValorDtoSchema = z.object({
  id: uuid,
  ejercicio: anio,
  parteId: uuid,
  tipo: tipoOperacion,
  metodo: z.enum(METODOS_VALORACION),
  comparables: z.array(
    z.object({
      descripcion: z.string(),
      fuente: z.string(),
      valor: z.string(),
    }),
  ),
  conclusion: z.string(),
  documentoId: uuid,
  documentoHash: huella,
  estado: estadosDe(EXPEDIENTE_VALOR_TRANSITIONS),
  motivo: z.string().nullable(),
  preparadoPor: uuid,
  revisadoPor: uuid.nullable(),
  revisadoEn: z.string().nullable(),
  version,
});
export type ExpedienteValorDto = z.infer<typeof expedienteValorDtoSchema>;
export const expedientesValorDtoSchema = z.object({
  ejercicio: anio,
  expedientes: z.array(expedienteValorDtoSchema),
});

/* ───────────────────────────── socio único ───────────────────────────── */

export const contratoSocioDtoSchema = z.object({
  id: uuid,
  /** Número de libro; nulo hasta que se inscribe. */
  numero: z.number().int().nullable(),
  parteId: uuid,
  fecha,
  objeto: z.string(),
  condiciones: z.string(),
  importeCentimos: entero.nullable(),
  documentoId: uuid,
  documentoHash: huella,
  estado: estadosDe(CONTRATO_SOCIO_TRANSITIONS),
  inscripcion: z.object({ fecha, por: uuid }).nullable(),
  motivo: z.string().nullable(),
  version,
});
export type ContratoSocioDto = z.infer<typeof contratoSocioDtoSchema>;
export const libroContratosDtoSchema = z.object({
  contratos: z.array(contratoSocioDtoSchema),
  /** Decisiones del socio único del calendario societario. */
  decisiones: z.array(
    z.object({
      id: uuid,
      ejercicio: anio,
      descripcion: z.string(),
      vencimiento: fecha,
      estado: z.string(),
      fecha: fecha.nullable(),
      documentoId: uuid.nullable(),
      referencia: z.string().nullable(),
    }),
  ),
});
export type LibroContratosDto = z.infer<typeof libroContratosDtoSchema>;

/* ───────────────────────────── intereses ───────────────────────────── */

export const interesVinculadoDtoSchema = z.object({
  id: uuid,
  cuentaVinculadaId: uuid,
  cuenta: z.string(),
  desde: fecha,
  hasta: fecha,
  tipoPb: z.number().int(),
  baseDias: z.number().int(),
  fundamento: z.string(),
  retencionPb: z.number().int(),
  saldoInicialCentimos: entero,
  saldoFinalCentimos: entero,
  aFavorCentimos: entero,
  enContraCentimos: entero,
  retencionCentimos: entero,
  /** Asiento propuesto o, con `asientoId`, el contabilizado. */
  apuntes: z.array(
    z.object({
      cuenta: z.string(),
      debeCentimos: entero,
      haberCentimos: entero,
    }),
  ),
  estado: estadosDe(INTERES_VINCULADO_TRANSITIONS),
  propuestoPor: uuid,
  revisadoPor: uuid.nullable(),
  revisadoEn: z.string().nullable(),
  asientoId: uuid.nullable(),
  motivo: z.string().nullable(),
  version,
});
export type InteresVinculadoDto = z.infer<typeof interesVinculadoDtoSchema>;
export const interesesVinculadosDtoSchema = z.object({
  ejercicio: anio,
  intereses: z.array(interesVinculadoDtoSchema),
});

/* ───────────────────────────── cuadre ───────────────────────────── */

const lados = z.object({ ventasCentimos: entero, comprasCentimos: entero });
export const cuadreVinculadasDtoSchema = z.object({
  ejercicio: anio,
  grupoId: uuid,
  /** Moneda del grupo: la de `aplicadaCentimos`. */
  moneda: z.string(),
  /** Las ventas van en la moneda de quien vende; las compras, en la de quien compra. */
  sociedades: z.array(
    z.object({ id: uuid, nombre: z.string(), moneda: z.string() }),
  ),
  pares: z.array(
    z.object({
      vendedorId: uuid,
      compradorId: uuid,
      /** `aplicadaCentimos` nulo: la eliminación del año no se ha aplicado. */
      eliminacion: lados.extend({ aplicadaCentimos: entero.nullable() }),
      vinculadas: lados,
      diferenciaVentasCentimos: entero,
      diferenciaComprasCentimos: entero,
      cuadra: z.boolean(),
    }),
  ),
  cuadra: z.boolean(),
});
export type CuadreVinculadasDto = z.infer<typeof cuadreVinculadasDtoSchema>;
