import { z } from 'zod';
import {
  ESCALONES_CASCADA,
  ESTADOS_CIERRE_OBRA,
  ESTADOS_RIESGO_OBRA,
  TIPOLOGIAS_OBRA,
  TIPOS_RIESGO_OBRA,
} from './fase65';

// Respuestas de la Fase 65. Los importes llegan en céntimos, como texto
// entero, y los márgenes en puntos básicos. Un nulo es falta de dato, no un
// cero.
const entero = z.string().regex(/^-?(0|[1-9]\d*)$/);
const uuid = z.string().uuid();
const version = z.number().int().positive();
const fecha = z.string().date();
const periodo = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/);
const instante = z.string().datetime();
const pb = z.number().int();
const huella = z.string().regex(/^[0-9a-f]{64}$/);

const obraDtoSchema = z.object({
  id: uuid,
  codigo: z.string(),
  nombre: z.string(),
  estado: z.string(),
  finPrevisto: fecha.nullable(),
});
const calendarioSchema = z.array(z.object({ periodo, importe: entero }));
const carteraSchema = z.object({
  pendiente: entero.nullable(),
  margenPendiente: entero.nullable(),
  calendario: calendarioSchema,
});
const avisoSchema = z.object({
  tipo: z.enum(TIPOS_RIESGO_OBRA),
  severidad: z.enum(['alta', 'media']),
  valor: z.string(),
  umbral: z.string(),
  detalle: z.record(z.union([z.string(), z.number(), z.null()])),
});

/* ───────────────────────────── ficha de la obra ───────────────────────────── */

export const fichaEconomiaObraDtoSchema = z.object({
  obra: obraDtoSchema,
  periodo,
  corte: fecha,
  perfil: z
    .object({
      id: uuid,
      tipologia: z.enum(TIPOLOGIAS_OBRA),
      clienteId: uuid.nullable(),
      ventaOferta: entero.nullable(),
      costeEstudio: entero.nullable(),
      objetivoMargenPb: pb.nullable(),
      fuente: z.string().nullable(),
      version,
    })
    .nullable(),
  magnitudes: z.object({
    contrato: entero.nullable(),
    presupuestoCoste: entero,
    costeReal: entero,
    costeEac: entero,
    ejecutada: entero,
    certificada: entero,
    facturada: entero,
    cobrada: entero,
    terminada: z.boolean(),
  }),
  cascada: z.array(
    z.object({
      escalon: z.enum(ESCALONES_CASCADA),
      venta: entero.nullable(),
      coste: entero.nullable(),
      margen: entero.nullable(),
      margenPb: pb.nullable(),
      saltoPb: pb.nullable(),
    }),
  ),
  margenFinObra: entero.nullable(),
  curvas: z.array(
    z.object({
      periodo,
      ejecutada: entero,
      certificada: entero,
      facturada: entero,
      cobrada: entero,
      obraEnCurso: entero,
      anticipo: entero,
      ejecutadaMes: entero,
    }),
  ),
  cartera: carteraSchema,
  produccionDoceMeses: entero,
  /** Escala ×10 000; nulo sin datos de EVM. */
  evm: z.object({ cpi: entero.nullable(), spi: entero.nullable() }),
  provision: z.object({ necesaria: entero, anterior: entero, ajuste: entero }),
  retencionesPendientes: entero,
  avisos: z.array(avisoSchema),
});
export type FichaEconomiaObraDto = z.infer<typeof fichaEconomiaObraDtoSchema>;

export const economiaObraDtoSchema = fichaEconomiaObraDtoSchema.extend({
  modificadosAprobados: entero,
  notas: z.array(z.string()),
});
export type EconomiaObraDto = z.infer<typeof economiaObraDtoSchema>;

export const perfilEconomicoObraDtoSchema = z.object({
  id: uuid,
  projectId: uuid,
  tipologia: z.enum(TIPOLOGIAS_OBRA),
  clienteId: uuid.nullable(),
  ventaOfertaCentimos: entero.nullable(),
  costeEstudioCentimos: entero.nullable(),
  objetivoMargenPb: pb.nullable(),
  fuente: z.string().nullable(),
  version,
});
export type PerfilEconomicoObraDto = z.infer<
  typeof perfilEconomicoObraDtoSchema
>;

/* ───────────────────────────── vista de empresa ───────────────────────────── */

const resumenCarteraSchema = z.object({
  obras: z.number().int(),
  sinContrato: z.number().int(),
  contrato: entero,
  costeEac: entero,
  margenFinObra: entero,
  margenFinObraPb: pb.nullable(),
  ejecutada: entero,
  cartera: entero,
  margenCartera: entero,
  produccionDoceMeses: entero,
  /** Centésimas de mes; nulo sin producción. */
  mesesCartera: z.number().int().nullable(),
  calendario: calendarioSchema,
});
export type ResumenCarteraObrasDto = z.infer<typeof resumenCarteraSchema>;

export const carteraObrasDtoSchema = z.object({
  periodo,
  corte: fecha,
  obras: z.array(
    z.object({
      obra: obraDtoSchema,
      contrato: entero.nullable(),
      ejecutada: entero,
      cartera: carteraSchema,
      margenFinObra: entero.nullable(),
      produccionDoceMeses: entero,
    }),
  ),
  total: resumenCarteraSchema,
});
export type CarteraObrasDto = z.infer<typeof carteraObrasDtoSchema>;

const grupoRentabilidadSchema = z.object({
  clave: z.string(),
  obras: z.number().int(),
  contrato: entero,
  costeEac: entero,
  margen: entero,
  margenPb: pb.nullable(),
});
export const rentabilidadObrasDtoSchema = z.object({
  periodo,
  corte: fecha,
  sinContrato: z.number().int(),
  porTipologia: z.array(grupoRentabilidadSchema),
  porCliente: z.array(
    grupoRentabilidadSchema.extend({ nombre: z.string().nullable() }),
  ),
  total: grupoRentabilidadSchema,
});
export type RentabilidadObrasDto = z.infer<typeof rentabilidadObrasDtoSchema>;

/* ───────────────────────────── avisos de riesgo ───────────────────────────── */

export const riesgoObraDtoSchema = avisoSchema.extend({
  id: uuid,
  projectId: uuid,
  codigo: z.string().nullable(),
  nombre: z.string().nullable(),
  estado: z.enum(ESTADOS_RIESGO_OBRA),
  detectadoEn: instante,
  vistoEn: instante,
  reconocidoPor: uuid.nullable(),
  reconocidoEn: instante.nullable(),
  motivo: z.string().nullable(),
  resueltoEn: instante.nullable(),
  version,
});
export type RiesgoObraDto = z.infer<typeof riesgoObraDtoSchema>;
export const riesgosObraDtoSchema = z.object({
  items: z.array(riesgoObraDtoSchema),
});
export const evaluacionRiesgosObraDtoSchema = z.object({
  obras: z.number().int(),
  abiertas: z.number().int(),
  actualizadas: z.number().int(),
  resueltas: z.number().int(),
});

/* ───────────────────────────── comité mensual ───────────────────────────── */

export const comentarioComiteDtoSchema = z.object({
  id: uuid,
  projectId: uuid,
  periodo,
  comentario: z.string().nullable(),
  comentarioPor: uuid.nullable(),
  comentarioEn: instante.nullable(),
  version,
});
export type ComentarioComiteDto = z.infer<typeof comentarioComiteDtoSchema>;

const fichaComiteSchema = z.object({
  id: uuid,
  projectId: uuid,
  codigo: z.string(),
  nombre: z.string(),
  comentario: z.string().nullable(),
  comentarioPor: uuid.nullable(),
  comentarioEn: instante.nullable(),
  /** Nula hasta congelar el mes. */
  ficha: fichaEconomiaObraDtoSchema.nullable(),
  version,
});
export const comiteObrasDtoSchema = z.discriminatedUnion('congelado', [
  z.object({
    periodo,
    congelado: z.literal(false),
    fichas: z.array(fichaComiteSchema),
  }),
  z.object({
    periodo,
    congelado: z.literal(true),
    corte: fecha,
    congeladoPor: uuid,
    congeladoEn: instante,
    /** Nula para quien solo ve algunas obras: su resumen es parcial. */
    huella: huella.nullable(),
    resumen: resumenCarteraSchema.partial().extend({
      obras: z.number().int(),
      parcial: z.boolean().optional(),
    }),
    fichas: z.array(fichaComiteSchema),
  }),
]);
export type ComiteObrasDto = z.infer<typeof comiteObrasDtoSchema>;
export const congelacionComiteDtoSchema = z.object({
  id: uuid,
  periodo,
  corte: fecha,
  huella,
  obras: z.number().int(),
  resumen: resumenCarteraSchema,
});

/* ───────────────────────────── cierre de obra ───────────────────────────── */

const cifrasCierreSchema = z.object({
  fecha,
  ventaFinal: entero,
  costeFinal: entero,
  margenFinal: entero,
  margenFinalPb: pb.nullable(),
  margenEstudio: entero.nullable(),
  margenEstudioPb: pb.nullable(),
  facturado: entero,
  cobrado: entero,
  retencionesPendientes: entero,
  avalesPendientes: entero,
});
export const cierreObraDtoSchema = z.object({
  id: uuid,
  projectId: uuid,
  estado: z.enum(ESTADOS_CIERRE_OBRA),
  lecciones: z.string(),
  cifras: cifrasCierreSchema,
  ventaFinal: entero,
  costeFinal: entero,
  retencionesPendientes: entero,
  avalesPendientes: entero,
  preparadoPor: uuid,
  aprobadoPor: uuid.nullable(),
  aprobadoEn: instante.nullable(),
  version,
});
export type CierreObraDto = z.infer<typeof cierreObraDtoSchema>;
/** Sin ficha guardada, la API devuelve la propuesta con las cifras de hoy. */
export const cierreOPropuestaObraDtoSchema = z.union([
  cierreObraDtoSchema,
  z.object({
    projectId: uuid,
    estado: z.null(),
    propuesta: cifrasCierreSchema,
  }),
]);
export type CierreOPropuestaObraDto = z.infer<
  typeof cierreOPropuestaObraDtoSchema
>;
