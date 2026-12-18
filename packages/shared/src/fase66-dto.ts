import { z } from 'zod';
import {
  ESTADOS_ACUERDO_MARCO,
  ESTADOS_EXCEPCION_COMPRA,
  LOTES_COMPRA,
  ORIGENES_PRECIO,
  RESULTADOS_EVALUACION,
  TIPOS_EXCEPCION_COMPRA,
} from './fase66';

// Respuestas de la Fase 66. Los importes llegan en céntimos, como texto
// entero; cuotas, desviaciones y puntuaciones en puntos básicos; índices en
// milésimas. Un nulo es falta de dato, no un cero.
const entero = z.string().regex(/^-?(0|[1-9]\d*)$/);
const uuid = z.string().uuid();
const version = z.number().int().positive();
const fecha = z.string().date();
const periodo = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/);
const instante = z.string().datetime();
const pb = z.number().int();
const huella = z.string().regex(/^[0-9a-f]{64}$/);
const tipoExcepcion = z.enum(TIPOS_EXCEPCION_COMPRA);
const resultado = z.enum(RESULTADOS_EVALUACION);

/* ───────────────────────────── banco de precios ───────────────────────────── */

export const referenciaPrecioDtoSchema = z.object({
  n: z.number().int(),
  medianaCents: entero.nullable(),
  minimoCents: entero.nullable(),
  maximoCents: entero.nullable(),
});
export const bancoPreciosDtoSchema = z.object({
  items: z.array(
    z.object({
      id: uuid,
      origen: z.enum(ORIGENES_PRECIO),
      concepto: z.string(),
      unidad: z.string(),
      familia: z.string().nullable(),
      zona: z.string().nullable(),
      fecha,
      precioCentimos: entero,
      precioActualizadoCentimos: entero.nullable(),
      cantidadMilesimas: entero.nullable(),
      proveedor: z
        .object({ id: uuid, nombre: z.string().nullable() })
        .nullable(),
      obra: z.object({ id: uuid, codigo: z.string().nullable() }).nullable(),
      version,
    }),
  ),
  /** Hay más de 500 precios: afinar el filtro. */
  recortado: z.boolean(),
  serie: z
    .object({ serie: z.string(), periodo, valorMilesimas: entero })
    .nullable(),
  /** Precios sin índice de su mes ni anterior: quedan sin actualizar. */
  sinIndice: z.number().int(),
  /** Solo con una unidad concreta. */
  referencia: referenciaPrecioDtoSchema.nullable(),
});
export type BancoPreciosDto = z.infer<typeof bancoPreciosDtoSchema>;
export const precioBancoDtoSchema = z.object({
  id: uuid,
  origen: z.enum(ORIGENES_PRECIO),
  concepto: z.string(),
  unidad: z.string(),
  familia: z.string().nullable(),
  zona: z.string().nullable(),
  fecha,
  precioCentimos: entero,
  proveedorId: uuid.nullable(),
  projectId: uuid.nullable(),
  anulado: z.object({ por: uuid, el: instante, motivo: z.string() }).nullable(),
  version,
});
export type PrecioBancoDto = z.infer<typeof precioBancoDtoSchema>;
export const sincronizacionBancoDtoSchema = z.object({
  incorporados: z.number().int(),
});
export const indicePrecioDtoSchema = z.object({
  id: uuid,
  serie: z.string(),
  periodo,
  valorMilesimas: entero,
  fuente: z.string().nullable(),
  version,
});
export type IndicePrecioDto = z.infer<typeof indicePrecioDtoSchema>;
export const indicesPrecioDtoSchema = z.array(indicePrecioDtoSchema);

/* ───────────────────────────── evaluaciones ───────────────────────────── */

const nota = z.number().int().nullable();
export const evaluacionProveedorDtoSchema = z.object({
  id: uuid,
  proveedorId: uuid,
  projectId: uuid.nullable(),
  familia: z.string().nullable(),
  fecha,
  notas: z.object({
    calidad: nota,
    plazo: nota,
    prl: nota,
    incidencias: nota,
    postventa: nota,
  }),
  facturacionProveedorCentimos: entero.nullable(),
  comprasCentimos: entero,
  dependenciaPb: pb.nullable(),
  puntuacionPb: pb,
  resultado,
  motivoVeto: z.literal('prl').nullable(),
  observaciones: z.string().nullable(),
  evaluadoPor: uuid,
});
export type EvaluacionProveedorDto = z.infer<
  typeof evaluacionProveedorDtoSchema
>;
export const evaluacionesProveedorDtoSchema = z.array(
  evaluacionProveedorDtoSchema,
);

/* ───────────────────────────── acuerdos marco ───────────────────────────── */

export const acuerdoMarcoDtoSchema = z.object({
  id: uuid,
  codigo: z.string(),
  proveedorId: uuid,
  familia: z.string(),
  desde: fecha,
  hasta: fecha,
  plazoPagoDias: z.number().int(),
  tramos: z.array(z.object({ desdeCentimos: entero, pb })),
  estado: z.enum(ESTADOS_ACUERDO_MARCO),
  notas: z.string().nullable(),
  creadoPor: uuid,
  modificadoPor: uuid,
  aprobadoPor: uuid.nullable(),
  aprobadoEl: instante.nullable(),
  canceladoPor: uuid.nullable(),
  canceladoEl: instante.nullable(),
  version,
});
export type AcuerdoMarcoDto = z.infer<typeof acuerdoMarcoDtoSchema>;
export const rappelDtoSchema = z.object({
  volumenCents: entero,
  pb,
  rappelCents: entero,
  siguiente: z
    .object({ desdeCents: entero, pb, faltaCents: entero })
    .nullable(),
});
/** El acuerdo con lo comprado hasta hoy y el rappel devengado. */
export const acuerdoMarcoConRappelDtoSchema = acuerdoMarcoDtoSchema.extend({
  proveedor: z.object({ id: uuid, nombre: z.string() }),
  vencido: z.boolean(),
  /** Nulo si está cancelado. */
  rappel: rappelDtoSchema.nullable(),
});
export type AcuerdoMarcoConRappelDto = z.infer<
  typeof acuerdoMarcoConRappelDtoSchema
>;
export const acuerdosMarcoDtoSchema = z.array(acuerdoMarcoConRappelDtoSchema);

/* ───────────────────────────── excepciones ───────────────────────────── */

export const excepcionCompraDtoSchema = z.object({
  id: uuid,
  lote: z.enum(LOTES_COMPRA),
  loteId: uuid,
  tipo: tipoExcepcion,
  motivo: z.string(),
  estado: z.enum(ESTADOS_EXCEPCION_COMPRA),
  pedidaPor: uuid,
  decididaPor: uuid.nullable(),
  decididaEl: instante.nullable(),
  nota: z.string().nullable(),
  version,
});
export type ExcepcionCompraDto = z.infer<typeof excepcionCompraDtoSchema>;
export const excepcionesCompraDtoSchema = z.array(excepcionCompraDtoSchema);

/* ───────────────────────────── cuadro de compras ───────────────────────────── */

export const ahorroDtoSchema = z.object({
  presupuestoCents: entero.nullable(),
  adjudicadoCents: entero,
  ahorroCents: entero.nullable(),
  ahorroPb: pb.nullable(),
});
export const loteCompraDtoSchema = z.object({
  lote: z.enum(LOTES_COMPRA),
  id: uuid,
  projectId: uuid,
  codigoObra: z.string(),
  titulo: z.string(),
  fecha,
  compradorId: uuid.nullable(),
  adjudicatarios: z.array(uuid),
  ahorro: ahorroDtoSchema,
  disciplina: z.object({
    numeroOfertas: z.number().int(),
    masBaratoCents: entero.nullable(),
    noMasBarato: z.boolean(),
    sinJustificar: z.array(tipoExcepcion),
  }),
  excepciones: z.array(tipoExcepcion),
});
export type LoteCompraDto = z.infer<typeof loteCompraDtoSchema>;
const grupoAhorro = { lotes: z.number().int(), ahorro: ahorroDtoSchema };
export const indicadoresComprasDtoSchema = z.object({
  periodo,
  desde: fecha,
  hasta: fecha,
  lotes: z.array(loteCompraDtoSchema),
  ahorro: ahorroDtoSchema,
  porObra: z.array(
    z.object({ projectId: uuid, codigoObra: z.string(), ...grupoAhorro }),
  ),
  /** Los comparativos no guardan comprador: van con compradorId nulo. */
  porComprador: z.array(
    z.object({ compradorId: uuid.nullable(), ...grupoAhorro }),
  ),
  disciplina: z.object({
    lotes: z.number().int(),
    conPocasOfertas: z.number().int(),
    noMasBarato: z.number().int(),
    sinJustificar: z.number().int(),
  }),
  concentracion: z.object({
    desde: fecha,
    hasta: fecha,
    totalCents: entero,
    proveedores: z.number().int(),
    top: z.array(
      z.object({
        contactId: uuid,
        importeCents: entero,
        cuotaPb: pb,
        acumuladoPb: pb,
        nombre: z.string().nullable(),
        familia: z.string().nullable(),
        resultado: resultado.nullable(),
        /** Otros homologados de la familia; nulo sin familia evaluada. */
        alternativas: z.number().int().nullable(),
      }),
    ),
    top10Pb: pb,
    hhi: z.number().int(),
  }),
  acuerdos: z.object({
    vigentes: z.number().int(),
    rappelDevengadoCents: entero,
  }),
  cerrado: z.boolean(),
  /** Solo en un mes cerrado. */
  huella: huella.nullable(),
});
export type IndicadoresComprasDto = z.infer<typeof indicadoresComprasDtoSchema>;

export const alertaCompraDtoSchema = z.discriminatedUnion('tipo', [
  z.object({
    tipo: z.literal('lote_sin_justificar'),
    lote: z.enum(LOTES_COMPRA),
    loteId: uuid,
    obra: z.object({ id: uuid, codigo: z.string() }),
    titulo: z.string(),
    fecha,
    numeroOfertas: z.number().int(),
    incumple: z.array(tipoExcepcion),
  }),
  z.object({
    tipo: z.literal('precio_fuera_de_mercado'),
    pedido: z.string(),
    fecha,
    proveedorId: uuid,
    concepto: z.string(),
    unidad: z.string(),
    precioCentimos: entero,
    referenciaCentimos: entero,
    muestra: z.number().int(),
    desviacionPb: pb,
  }),
  z.object({
    tipo: z.literal('proveedor_mal_evaluado'),
    pedido: z.string(),
    fecha,
    proveedor: z.object({ id: uuid, nombre: z.string() }),
    resultado,
    evaluadoEl: fecha,
  }),
  z.object({
    tipo: z.literal('dependencia_alta'),
    proveedorId: uuid,
    dependenciaPb: pb,
    evaluadoEl: fecha,
  }),
]);
export type AlertaCompraDto = z.infer<typeof alertaCompraDtoSchema>;
export const alertasComprasDtoSchema = z.array(alertaCompraDtoSchema);
