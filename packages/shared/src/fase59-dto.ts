import { z } from 'zod';
import {
  ESTADOS_DETERIORO,
  TIPOS_DETERIORO,
  TIPOS_GESTION_COBRO,
  TRAMOS_RETENCION,
} from './fase59';

const entero = z.string().regex(/^-?(0|[1-9]\d*)$/);
const id = z.string().uuid();
const fecha = z.string().date();
const instante = z.string().datetime({ offset: true });
export const requisitosActivosDtoSchema = z.object({
  deducible: z.boolean(),
  cumplidos: z.array(z.string()),
  faltan: z.array(z.string()),
});
export const deterioroDtoSchema = z.object({
  id,
  referencia: z.string(),
  tipo: z.enum(TIPOS_DETERIORO),
  cuenta: z.string(),
  historico: z.boolean(),
  projectId: id.nullable(),
  invoiceId: id.nullable(),
  contactId: id.nullable(),
  fecha,
  motivo: z.string(),
  valorContableCentimos: entero,
  valorRecuperableCentimos: entero,
  importeCentimos: entero,
  reclasificadoCentimos: entero,
  revertidoCentimos: entero,
  recuperadoCentimos: entero,
  vigenteCentimos: entero,
  documentos: z.array(id),
  deudorPublico: z.boolean(),
  deudorVinculado: z.boolean(),
  estado: z.enum(ESTADOS_DETERIORO),
  propuestoPor: id,
  propuestoEn: instante,
  revisadoPor: id.nullable(),
  revisadoEn: instante.nullable(),
  motivoRevision: z.string().nullable(),
  deducible: z.boolean().nullable(),
  requisitosFiscales: requisitosActivosDtoSchema
    .omit({ deducible: true })
    .nullable(),
  ajusteFiscalId: id.nullable(),
  asientoId: id.nullable(),
  bajaEn: fecha.nullable(),
  asientoBajaId: id.nullable(),
  version: z.number().int().positive(),
});
export const gestionCobroDtoSchema = z.object({
  id,
  expedienteId: id,
  fecha,
  tipo: z.enum(TIPOS_GESTION_COBRO),
  resultado: z.string(),
  proximaAccion: z.string().nullable(),
  proximaFecha: fecha.nullable(),
  creadaPor: id,
  creadaEn: instante,
});
export const deterioroDetalleDtoSchema = deterioroDtoSchema.extend({
  gestiones: z.array(gestionCobroDtoSchema),
});
export const deteriorosDtoSchema = z.object({
  items: z.array(deterioroDtoSchema),
});
export const dudosoCobroDtoSchema = z.object({
  fecha,
  pendienteCentimos: entero,
  deterioroCentimos: entero,
  sinGestion: z.number().int(),
  items: z.array(
    deterioroDtoSchema.extend({
      factura: z.string(),
      cliente: z.string(),
      pendienteDudosoCentimos: entero,
      gestiones: z.number().int(),
      ultimaGestion: fecha.nullable(),
      proximaAccion: z.string().nullable(),
      proximaFecha: fecha.nullable(),
      diasSinGestion: z.number().int(),
      sinGestion: z.boolean(),
      requisitosHoy: requisitosActivosDtoSchema,
    }),
  ),
});
export const retencionObraDtoSchema = z.object({
  id,
  version: z.number().int().positive(),
  invoiceId: id,
  factura: z.string(),
  emision: fecha,
  cliente: z.string(),
  projectId: id.nullable(),
  obra: z.string().nullable(),
  vencimiento: fecha,
  importeCentimos: entero,
  pendienteCentimos: entero,
  prevista: fecha,
  fuente: z.enum([
    'manual',
    'liberacion',
    'acta_definitiva',
    'fin_garantia',
    'vencimiento',
  ]),
  motivoManual: z.string().nullable(),
  actaProvisional: fecha.nullable(),
  actaDefinitiva: fecha.nullable(),
  vencida: z.boolean(),
});
export const retencionesObraDtoSchema = z.object({
  fecha,
  items: z.array(retencionObraDtoSchema),
  totalCentimos: entero,
  vencidasCentimos: entero,
  tramos: z.array(
    z.object({
      tramo: z.enum(TRAMOS_RETENCION),
      partidas: z.number().int(),
      pendienteCentimos: entero,
    }),
  ),
  previsionCobro: z.array(z.object({ mes: z.string(), centimos: entero })),
});
export const previsionRetencionDtoSchema = z.object({
  id,
  fechaPrevista: fecha.nullable(),
  motivo: z.string().nullable(),
  version: z.number().int().positive(),
});
export const checklistActivosDtoSchema = z.object({
  trimestre: z.string(),
  fecha,
  expedientesAbiertos: z.array(
    z.object({
      id,
      referencia: z.string(),
      tipo: z.enum(TIPOS_DETERIORO),
      importeCentimos: entero,
    }),
  ),
  deterioroSinExpediente: z.array(
    z.object({
      clave: z.string(),
      cuentas: z.string(),
      mayorCentimos: entero,
      expedientesCentimos: entero,
      diferenciaCentimos: entero,
    }),
  ),
  dudososSinGestion: z.array(
    z.object({ id, referencia: z.string(), diasSinGestion: z.number().int() }),
  ),
  retencionesVencidas: z.object({
    partidas: z.number().int(),
    centimos: entero,
  }),
  alertas: z.number().int(),
});
export const revisionActivosDtoSchema = checklistActivosDtoSchema.extend({
  firmada: z
    .object({ id, por: id, en: instante, notas: z.string().nullable() })
    .nullable(),
});
export const firmaActivosDtoSchema = z.object({
  id,
  trimestre: z.string(),
  checklist: checklistActivosDtoSchema,
  notas: z.string().nullable(),
  firmadaPor: id,
  firmadaEn: instante,
});
export type DeterioroDto = z.infer<typeof deterioroDtoSchema>;
export type RetencionObraDto = z.infer<typeof retencionObraDtoSchema>;
