import { z } from 'zod';
import { ROLES_ADMINISTRACION, ROLES_OBRA } from './roles';

/** Alias de dominio de los grupos de `./roles`. */
export const ROLES_GENERAR_LINEA_BASE = ROLES_OBRA;
export const ROLES_APROBAR_LINEA_BASE = ROLES_ADMINISTRACION;

export const LINEA_BASE_TRANSICIONES = {
  borrador: ['aprobada'],
  aprobada: [],
} as const;

export const estadoLineaBaseSchema = z.enum(['borrador', 'aprobada']);
export type EstadoLineaBase = z.infer<typeof estadoLineaBaseSchema>;
export const versionLineaBaseSchema = z
  .number()
  .int()
  .positive()
  .max(2_147_483_647);

// Los importes del contrato JSON son enteros decimales en céntimos.
const centimos = z.string().regex(/^(0|-?[1-9]\d*)$/);
const mes = z.string().regex(/^[1-9]\d{3}-(0[1-9]|1[0-2])$/);

export const obraPlanificacionParamsSchema = z.object({
  obraId: z.string().uuid(),
});

export const lineaBaseParamsSchema = obraPlanificacionParamsSchema.extend({
  lineaBaseId: z.string().uuid(),
});

const presupuestoPlanificacionSchema = z.object({
  fechaInicio: z.string().date().nullable(),
  fechaFin: z.string().date().nullable(),
  presupuestoProgramadoCentimos: centimos,
  presupuestoSinProgramarCentimos: centimos,
});

export const resumenLineaBaseSchema = presupuestoPlanificacionSchema.extend({
  id: z.string().uuid(),
  obraId: z.string().uuid(),
  presupuestoId: z.string().uuid(),
  numero: versionLineaBaseSchema,
  estado: estadoLineaBaseSchema,
  version: versionLineaBaseSchema,
  creadaEn: z.string().datetime(),
  aprobadaEn: z.string().datetime().nullable(),
});

export const lineaBaseSchema = resumenLineaBaseSchema.extend({
  meses: z.array(z.object({ mes, pvLineaBaseCentimos: centimos })),
});

const importesCurvaSSchema = z.object({
  pvLineaBaseCentimos: centimos,
  planVigenteCentimos: centimos,
  avanceCertificadoCentimos: centimos,
  desviacionPlanCentimos: centimos,
  desviacionAvanceCentimos: centimos,
});

export const curvaSSchema = z.object({
  lineaBase: resumenLineaBaseSchema,
  planVigente: presupuestoPlanificacionSchema.extend({
    presupuestoId: z.string().uuid().nullable(),
  }),
  puntos: z.array(
    z.object({
      mes,
      mensual: importesCurvaSSchema,
      acumulado: importesCurvaSSchema,
    }),
  ),
});

export type ResumenLineaBaseDto = z.infer<typeof resumenLineaBaseSchema>;
export type LineaBaseDto = z.infer<typeof lineaBaseSchema>;
export type CurvaSDto = z.infer<typeof curvaSSchema>;
