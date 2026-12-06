import { z } from 'zod';

const id = z
  .string()
  .uuid()
  .transform((valor) => valor.toLowerCase());
const cantidad = z
  .string()
  .regex(/^(0|[1-9]\d{0,9})(\.\d{1,4})?$/)
  .refine((valor) => !/^0(?:\.0+)?$/.test(valor));
const centimosPositivos = z.string().regex(/^[1-9]\d{0,13}$/);
const centimos = z.string().regex(/^(0|-?[1-9]\d*)$/);
const periodo = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/);
const version = z.number().int().positive().max(2_147_483_647);

export const certEdtParamsSchema = z.object({ certId: id });
export const obraEdtParamsSchema = z.object({ obraId: id });
export const asignarEdtSubcontrataSchema = z.discriminatedUnion('tipo', [
  z
    .object({
      tipo: z.literal('medicion'),
      lineaBaseId: id.nullish(),
      asignaciones: z
        .array(
          z
            .object({
              lineaMedicionId: id,
              actividadId: id,
              cantidad,
            })
            .strict(),
        )
        .max(250),
    })
    .strict(),
  z
    .object({
      tipo: z.literal('historica'),
      lineaBaseId: id.nullish(),
      asignaciones: z
        .array(
          z.union([
            z
              .object({ actividadId: id, importeCentimos: centimosPositivos })
              .strict(),
            z
              .object({
                actividadId: id,
                importeCentimos: centimosPositivos,
                partidaId: id,
                cantidad,
              })
              .strict(),
          ]),
        )
        .max(250),
    })
    .strict(),
]);

export const expedienteEdtSubcontrataSchema = z.object({
  certId: id,
  obraId: id,
  version,
  revision: version.nullable(),
  tipo: z.enum(['medicion', 'historica']),
  lineaBaseId: id.nullable(),
  asignaciones: z.array(
    z.object({
      actividadId: id,
      lineaMedicionId: id.nullable(),
      partidaId: id.nullable(),
      unidad: z.string().nullable(),
      cantidad: cantidad.nullable(),
      importeCentimos: centimos,
    }),
  ),
  pendienteCentimos: centimos,
});

export const avanceEdtSubcontrataSchema = z.object({
  obraId: id,
  meses: z.array(
    z.object({
      mes: periodo,
      costeCertificadoCentimos: centimos,
      obraMedidaCentimos: centimos,
      historicoCentimos: centimos,
      ajusteAcopiosCentimos: centimos,
      obraMedidaSinImputarCentimos: centimos,
      historicoSinImputarCentimos: centimos,
      actividades: z.array(
        z.object({
          actividadId: id,
          medidaCentimos: centimos,
          historicaCentimos: centimos,
          unidades: z.array(
            z.object({
              unidad: z.string(),
              medida: z.string(),
              historica: z.string(),
            }),
          ),
        }),
      ),
    }),
  ),
});

export type AsignarEdtSubcontrataInput = z.infer<
  typeof asignarEdtSubcontrataSchema
>;
export type ExpedienteEdtSubcontrataDto = z.infer<
  typeof expedienteEdtSubcontrataSchema
>;
export type AvanceEdtSubcontrataDto = z.infer<
  typeof avanceEdtSubcontrataSchema
>;
