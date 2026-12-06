import { z } from 'zod';
import { loteUnico } from './resiliencia';
import {
  certSubcontrataFacturarSchema,
  type CertSubcontrataDto,
} from './certificaciones-subcontrata';

const id = z.string().uuid();
const fecha = z.string().date();
const cantidad = z.string().regex(/^(0|[1-9]\d{0,9})(\.\d{1,4})?$/);
const importe = z
  .string()
  .regex(/^(0|[1-9]\d{0,11})(\.\d{1,2})?$/)
  .refine((v) => Number(v) > 0);
const referencia = z.string().trim().min(3).max(240);

export const acopioSubcontrataSchema = z
  .object({
    fecha,
    referencia,
    importe,
    budgetItemId: id.optional(),
    articleId: id.optional(),
    lotId: id.optional(),
    warehouseId: id.optional(),
  })
  .strict()
  .refine((d) => !d.lotId || !!d.articleId, {
    path: ['articleId'],
    message: 'El lote requiere un artículo',
  });

export const motivoFase31Schema = z.object({ motivo: referencia }).strict();

export const medicionSubcontrataSchema = z
  .object({
    fecha,
    periodoDesde: fecha,
    periodoHasta: fecha,
    notas: z.string().trim().max(2000).optional(),
    lineas: z
      .array(
        z
          .object({
            origen: z.enum(['presupuesto', 'cambio']),
            origenId: id,
            cantidadOrigen: cantidad,
          })
          .strict(),
      )
      .max(50)
      .default([]),
    altasAcopio: loteUnico(id, 50).optional(),
    amortizaciones: z
      .array(
        z
          .object({
            acopioId: id,
            regla: z.discriminatedUnion('tipo', [
              z.object({ tipo: z.literal('importe'), importe }).strict(),
              z
                .object({
                  tipo: z.literal('proporcion'),
                  puntosBase: z.number().int().min(1).max(10_000),
                })
                .strict(),
            ]),
          })
          .strict(),
      )
      .max(50)
      .default([]),
  })
  .strict()
  .superRefine((d, ctx) => {
    const fuentes = new Set(d.lineas.map((l) => l.origen + ':' + l.origenId));
    const acopios = new Set(d.amortizaciones.map((a) => a.acopioId));
    if (d.periodoDesde > d.periodoHasta || d.periodoHasta > d.fecha) {
      ctx.addIssue({
        code: 'custom',
        path: ['periodoHasta'],
        message: 'Periodo incompatible con la fecha de certificación',
      });
    }
    if (fuentes.size !== d.lineas.length) {
      ctx.addIssue({
        code: 'custom',
        path: ['lineas'],
        message: 'Origen de medición repetido',
      });
    }
    if (
      acopios.size !== d.amortizaciones.length ||
      d.altasAcopio?.some((a) => acopios.has(a))
    ) {
      ctx.addIssue({
        code: 'custom',
        path: ['amortizaciones'],
        message: 'Acopio repetido en la certificación',
      });
    }
    if (d.lineas.length === 0 && !d.altasAcopio?.length) {
      ctx.addIssue({
        code: 'custom',
        path: ['lineas'],
        message: 'Registra producción o un alta de acopio',
      });
    }
  });

export const evidenciaAutofacturaSchema = z
  .object({
    acuerdo: referencia,
    fechaAcuerdo: fecha,
    aceptacion: referencia,
    remisionCopia: referencia,
  })
  .strict();

export const avalMedicionSchema = z
  .object({ avalId: id, motivo: referencia })
  .strict();

export const facturarCertificacionMedidaSchema = certSubcontrataFacturarSchema
  .extend({
    autofactura: evidenciaAutofacturaSchema.optional(),
    aval: avalMedicionSchema.optional(),
  })
  .strict();

export type FacturarCertificacionMedidaInput = z.input<
  typeof facturarCertificacionMedidaSchema
>;
export type AcopioSubcontrataInput = z.input<typeof acopioSubcontrataSchema>;
export type MedicionSubcontrataInput = z.input<
  typeof medicionSubcontrataSchema
>;
export type EvidenciaAutofactura = z.output<typeof evidenciaAutofacturaSchema>;

export interface AcopioSubcontrataDto {
  id: string;
  version: number;
  referencia: string;
  fecha: string;
  importe: string;
  amortizado: string;
  pendiente: string;
  certAltaId: string | null;
  anulado: boolean;
  budgetItemId: string | null;
  articleId: string | null;
  lotId: string | null;
  warehouseId: string | null;
}

export interface OrigenMedicionDto {
  origen: 'presupuesto' | 'cambio';
  origenId: string;
  descripcion: string;
  unidad: string;
  cantidad: string;
  precioUnitario: string;
  clase: 'presupuesto' | 'contradictorio' | 'modificado';
  phaseId?: string | null;
}

export interface MedicionSubcontrataDto {
  certId: string;
  obra: string;
  altasAcopio: string;
  amortizacion: string;
  base: string;
  facturaId: string | null;
  asientoId: string | null;
  liberacionId: string | null;
  autofactura: EvidenciaAutofactura | null;
  lineas: (OrigenMedicionDto & {
    lineaMedicionId?: string;
    cantidadOrigen: string;
    cantidadPeriodo: string;
    importeOrigen: string;
    importePeriodo: string;
  })[];
  acopios: {
    acopioId: string;
    tipo: 'alta' | 'amortizacion';
    importe: string;
  }[];
}

export type ExpedienteSubcontrataDto = MedicionSubcontrataDto & {
  certificacion: CertSubcontrataDto;
};
