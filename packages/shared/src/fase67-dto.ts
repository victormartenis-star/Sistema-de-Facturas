import { z } from 'zod';
import {
  ESTADOS_FORMULA_REVISION,
  ESTADOS_RECLAMACION_DEMORA,
  ESTADOS_REVISION_PRECIOS,
  TIPOS_FORMULA_REVISION,
} from './fase67';

// Respuestas de la Fase 67. Importes en céntimos como texto entero; índices
// y Kt en millonésimas como texto; coeficientes y porcentajes en puntos
// básicos. Los importes de avales vienen como en la tabla (euros con dos
// decimales, en texto). Un nulo es falta de dato, no un cero.
const entero = z.string().regex(/^-?(0|[1-9]\d*)$/);
const euros = z.string().regex(/^-?\d+\.\d{2}$/);
const uuid = z.string().uuid();
const version = z.number().int().positive();
const fecha = z.string().date();
const periodo = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/);
const instante = z.string().datetime({ offset: true });
const pb = z.number().int();

export const formulaRevisionDtoSchema = z.object({
  id: uuid,
  version,
  contratoObraId: uuid,
  contratoSubcontrataId: uuid.nullable(),
  parentFormulaId: uuid.nullable(),
  transferBps: pb.nullable(),
  projectId: uuid,
  kind: z.enum(TIPOS_FORMULA_REVISION),
  reference: z.string(),
  terms: z.array(
    z.object({
      indice: z.string(),
      coeficientePb: pb,
      baseMicro: entero.nullable(),
    }),
  ),
  fixedBps: pb,
  basePeriod: periodo,
  startDate: fecha,
  minMonths: z.number().int(),
  minExecutedBps: pb,
  franchiseBps: pb,
  ktDecimals: z.number().int(),
  excludedPeriods: z.array(
    z.object({ desde: periodo, hasta: periodo, motivo: z.string() }),
  ),
  status: z.enum(ESTADOS_FORMULA_REVISION),
  createdBy: uuid,
  updatedBy: uuid,
  activatedBy: uuid.nullable(),
  activatedAt: instante.nullable(),
  cancelledBy: uuid.nullable(),
  cancelledAt: instante.nullable(),
  cancelReason: z.string().nullable(),
  notes: z.string().nullable(),
});
export type FormulaRevisionDto = z.infer<typeof formulaRevisionDtoSchema>;

export const revisionPreciosDtoSchema = z.object({
  id: uuid,
  version,
  formulaId: uuid,
  projectId: uuid,
  certificationId: uuid.nullable(),
  certSubcontrataId: uuid.nullable(),
  period: periodo,
  previousCents: entero,
  cumulativeCents: entero,
  revisableCents: entero,
  excludedCents: entero,
  ktMicro: entero,
  amountCents: entero,
  applies: z.boolean(),
  reason: z.string().nullable(),
  indices: z.array(
    z.object({
      indice: z.string(),
      coeficientePb: pb,
      baseMicro: entero,
      actualMicro: entero,
      revision: z.number().int(),
      definitivo: z.boolean(),
    }),
  ),
  provisional: z.boolean(),
  status: z.enum(ESTADOS_REVISION_PRECIOS),
  invoiceId: uuid.nullable(),
  journalEntryId: uuid.nullable(),
  createdBy: uuid,
  invoicedBy: uuid.nullable(),
  invoicedAt: instante.nullable(),
  cancelledBy: uuid.nullable(),
  cancelledAt: instante.nullable(),
  cancelReason: z.string().nullable(),
});
export type RevisionPreciosDto = z.infer<typeof revisionPreciosDtoSchema>;

export const revisionContratoDtoSchema = z.object({
  contrato: z.object({
    id: uuid,
    projectId: uuid,
    contactId: uuid,
    tipo: z.string(),
    importe: z.string(),
  }),
  formulas: z.array(formulaRevisionDtoSchema),
  revisiones: z.array(revisionPreciosDtoSchema),
  /** Certificaciones del cliente sin revisión calculada (alerta del plan). */
  pendientes: z.array(
    z.object({
      id: uuid,
      seq: z.number().int(),
      certDate: fecha,
      periodAmount: z.string(),
    }),
  ),
});
export type RevisionContratoDto = z.infer<typeof revisionContratoDtoSchema>;

export const indiceOficialDtoSchema = z.object({
  id: uuid,
  code: z.string(),
  period: periodo,
  revision: z.number().int().positive(),
  valueMicro: entero,
  definitive: z.boolean(),
  source: z.string(),
  createdAt: instante,
});
export type IndiceOficialDto = z.infer<typeof indiceOficialDtoSchema>;
export const indicesOficialesDtoSchema = z.array(indiceOficialDtoSchema);
export const importacionIndicesDtoSchema = z.object({
  importados: z.number().int(),
  sinCambios: z.number().int(),
  indices: z.array(indiceOficialDtoSchema),
});
export type ImportacionIndicesDto = z.infer<typeof importacionIndicesDtoSchema>;

const estadoClasificacion = z.enum(['vigente', 'por_caducar', 'caducada']);
export const clasificacionDtoSchema = z.object({
  id: uuid,
  version,
  groupCode: z.string(),
  subgroup: z.number().int(),
  category: z.number().int(),
  resolutionDate: fecha,
  expiryDate: fecha,
  reference: z.string().nullable(),
  /** Solo en el listado: se calcula con la fecha de hoy. */
  estado: estadoClasificacion.optional(),
});
export type ClasificacionDto = z.infer<typeof clasificacionDtoSchema>;
export const clasificacionesDtoSchema = z.array(clasificacionDtoSchema);
export const requisitoClasificacionDtoSchema = z.object({
  exigible: z.boolean(),
  anualidadCentimos: entero,
  categoriaExigida: z.number().int(),
  categoriaPropia: z.number().int().nullable(),
  estado: estadoClasificacion.nullable(),
  cumple: z.boolean(),
});
export type RequisitoClasificacionDto = z.infer<
  typeof requisitoClasificacionDtoSchema
>;

export const garantiasContratoDtoSchema = z.object({
  avales: z.array(
    z.object({
      id: uuid,
      reference: z.string(),
      type: z.string(),
      issuer: z.string(),
      status: z.string(),
      amount: euros,
      outstandingAmount: euros,
      commissionsAmount: euros,
      accruedCommission: euros,
      issueDate: fecha,
      expiryDate: fecha.nullable(),
    }),
  ),
  definitivaExigible: euros,
  definitivaCubierta: euros,
  faltaDefinitiva: euros,
  costeAvales: euros,
});
export type GarantiasContratoDto = z.infer<typeof garantiasContratoDtoSchema>;

export const reclamacionDemoraDtoSchema = z.object({
  id: uuid,
  version,
  contratoObraId: uuid,
  projectId: uuid,
  invoiceId: uuid,
  principalCents: entero,
  certificationDate: fecha,
  dueDate: fecha,
  paymentDate: fecha,
  rateBps: pb,
  days: z.number().int(),
  amountCents: entero,
  status: z.enum(ESTADOS_RECLAMACION_DEMORA),
  createdBy: uuid,
  collectedBy: uuid.nullable(),
  collectedAt: instante.nullable(),
  collectionDate: fecha.nullable(),
  journalEntryId: uuid.nullable(),
  notes: z.string().nullable(),
});
export type ReclamacionDemoraDto = z.infer<typeof reclamacionDemoraDtoSchema>;
export const reclamacionesDemoraDtoSchema = z.array(reclamacionDemoraDtoSchema);
