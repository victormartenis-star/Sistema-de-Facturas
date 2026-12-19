import { z } from 'zod';
import { TIPOLOGIAS_OBRA } from './fase65';
import {
  ESTADOS_OFERTA,
  ETAPAS_OPORTUNIDAD,
  ORIGENES_COSTE,
  TIPOS_CONTRATACION,
} from './fase68';

// Respuestas de la Fase 68. Importes en céntimos y mediciones en milésimas,
// como texto entero; márgenes y probabilidades en puntos básicos. Un nulo es
// falta de dato, no un cero.
const entero = z.string().regex(/^-?(0|[1-9]\d*)$/);
const euros = z.string().regex(/^-?\d+\.\d{2}$/);
const uuid = z.string().uuid();
const version = z.number().int().positive();
const fecha = z.string().date();
const periodo = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/);
const instante = z.string().datetime({ offset: true });
const pb = z.number().int();

export const oportunidadDtoSchema = z.object({
  id: uuid,
  version,
  code: z.string(),
  title: z.string(),
  clientId: uuid.nullable(),
  typology: z.enum(TIPOLOGIAS_OBRA),
  procurement: z.enum(TIPOS_CONTRATACION),
  tenderId: uuid.nullable(),
  estimatedAmountCents: entero.nullable(),
  probabilityBps: pb,
  decisionDate: fecha.nullable(),
  stage: z.enum(ETAPAS_OPORTUNIDAD),
  projectId: uuid.nullable(),
  notes: z.string().nullable(),
  createdBy: uuid,
  updatedBy: uuid,
  closedBy: uuid.nullable(),
  closedAt: instante.nullable(),
  closeReason: z.string().nullable(),
  winnerName: z.string().nullable(),
  winnerAmountCents: entero.nullable(),
});
export type OportunidadDto = z.infer<typeof oportunidadDtoSchema>;

export const oportunidadesDtoSchema = z.array(
  oportunidadDtoSchema.extend({
    clienteNombre: z.string().nullable(),
    oferta: z
      .object({
        id: uuid,
        numero: z.number().int(),
        estado: z.enum(ESTADOS_OFERTA),
        ventaCentimos: entero,
        margenPb: pb.nullable(),
        version,
      })
      .nullable(),
    importeCentimos: entero,
    ponderadoCentimos: entero,
  }),
);
export type OportunidadesDto = z.infer<typeof oportunidadesDtoSchema>;

export const lineaEstudioDtoSchema = z.object({
  codigo: z.string(),
  concepto: z.string(),
  unidad: z.string(),
  cantidadMilesimas: entero,
  costeUnitarioCentimos: entero.nullable(),
  origen: z.enum(ORIGENES_COSTE),
});
export type LineaEstudioDto = z.infer<typeof lineaEstudioDtoSchema>;

export const ofertaDtoSchema = z.object({
  id: uuid,
  version,
  opportunityId: uuid,
  number: z.number().int(),
  status: z.enum(ESTADOS_OFERTA),
  lines: z.array(lineaEstudioDtoSchema),
  costCents: entero,
  unpricedLines: z.number().int(),
  targetMarginBps: pb.nullable(),
  saleCents: entero,
  marginBps: pb.nullable(),
  validUntil: fecha.nullable(),
  notes: z.string().nullable(),
  createdBy: uuid,
  updatedBy: uuid,
  marginApprovedBy: uuid.nullable(),
  marginApprovedAt: instante.nullable(),
  submittedBy: uuid.nullable(),
  submittedAt: instante.nullable(),
  decidedBy: uuid.nullable(),
  decidedAt: instante.nullable(),
  decisionDate: fecha.nullable(),
  projectId: uuid.nullable(),
  budgetId: uuid.nullable(),
});
export type OfertaDto = z.infer<typeof ofertaDtoSchema>;

export const competidorDtoSchema = z.object({
  id: uuid,
  bidId: uuid,
  name: z.string(),
  amountCents: entero.nullable(),
  winner: z.boolean(),
  notes: z.string().nullable(),
  createdBy: uuid,
  createdAt: instante,
});
export type CompetidorDto = z.infer<typeof competidorDtoSchema>;

export const licitacionDtoSchema = z.object({
  id: uuid,
  version,
  reference: z.string(),
  organism: z.string(),
  title: z.string(),
  typology: z.enum(TIPOLOGIAS_OBRA),
  estimatedValueCents: entero,
  durationMonths: z.number().int(),
  deadline: fecha,
  openingDate: fecha.nullable(),
  requiredGroup: z.string().nullable(),
  requiredSubgroup: z.number().int().nullable(),
  provisionalGuaranteeCents: entero.nullable(),
  solvency: z.string().nullable(),
  notes: z.string().nullable(),
  status: z.enum(['abierta', 'descartada']),
  discardedBy: uuid.nullable(),
  discardedAt: instante.nullable(),
  discardReason: z.string().nullable(),
});
export type LicitacionDto = z.infer<typeof licitacionDtoSchema>;

export const licitacionesDtoSchema = z.array(
  licitacionDtoSchema.extend({
    oportunidadId: uuid.nullable(),
    resultado: z.enum(ETAPAS_OPORTUNIDAD).nullable(),
  }),
);
export type LicitacionesDto = z.infer<typeof licitacionesDtoSchema>;

export const oportunidadDetalleDtoSchema = oportunidadDtoSchema.extend({
  clienteNombre: z.string().nullable(),
  licitacion: licitacionDtoSchema.nullable(),
  margenMinimoPb: pb,
  ofertas: z.array(
    ofertaDtoSchema.extend({
      requiereAprobacionMargen: z.boolean(),
      competidores: z.array(competidorDtoSchema),
    }),
  ),
});
export type OportunidadDetalleDto = z.infer<typeof oportunidadDetalleDtoSchema>;

export const adjudicacionDtoSchema = ofertaDtoSchema.extend({
  obra: z.object({
    id: uuid,
    code: z.string(),
    name: z.string(),
    status: z.string(),
    contractAmount: euros.nullable(),
  }),
  presupuestoId: uuid,
});
export type AdjudicacionDto = z.infer<typeof adjudicacionDtoSchema>;

export const parametrosComercialDtoSchema = z.object({
  margenMinimoPb: pb,
  porDefecto: z.boolean(),
  version: version.nullable(),
});
export type ParametrosComercialDto = z.infer<
  typeof parametrosComercialDtoSchema
>;

/** Lo que devuelve PUT /comercial/parametros (la fila guardada). */
export const parametrosGuardadosDtoSchema = z.object({
  id: uuid,
  version,
  minMarginBps: pb,
});

const tasa = z.object({
  decididas: z.number().int(),
  adjudicadas: z.number().int(),
  importeDecidido: entero,
  importeAdjudicado: entero,
  tasaNumeroPb: pb.nullable(),
  tasaImportePb: pb.nullable(),
});
const mes = z.object({
  periodo: z.string(),
  importeCentimos: entero,
  ponderadoCentimos: entero,
  oportunidades: z.number().int(),
});
const margenComparado = z.object({
  ofertadoPb: pb.nullable(),
  realPb: pb.nullable(),
  desviacionPb: pb.nullable(),
});

export const indicadoresComercialDtoSchema = z.object({
  embudo: z.array(
    z.object({
      etapa: z.enum(ETAPAS_OPORTUNIDAD),
      oportunidades: z.number().int(),
      importeCentimos: entero,
      ponderadoCentimos: entero.nullable(),
    }),
  ),
  embudoPonderadoCentimos: entero,
  tasaExito: z.object({
    desde: fecha.nullable(),
    hasta: fecha.nullable(),
    total: tasa,
    porTipologia: z.array(tasa.extend({ clave: z.string() })),
    porCliente: z.array(
      tasa.extend({ clave: z.string(), nombre: z.string().nullable() }),
    ),
  }),
  cargaEstudios: z.object({
    enEstudio: z.number().int(),
    borradores: z.number().int(),
    costeEnEstudioCentimos: entero,
    porResponsable: z.array(
      z.object({ usuarioId: uuid, estudios: z.number().int() }),
    ),
  }),
  prevision: z.object({
    meses: z.array(mes.extend({ periodo })),
    vencidas: mes,
    posteriores: mes,
    sinFecha: mes,
    totalPonderadoCentimos: entero,
  }),
  margenOfertadoVsReal: z.object({
    obras: z.array(
      margenComparado.extend({
        ofertaId: uuid,
        oportunidad: z.string(),
        obra: z.object({
          id: uuid,
          codigo: z.string().optional(),
          nombre: z.string().optional(),
        }),
      }),
    ),
    total: margenComparado,
  }),
  carteraContratada: z.record(z.unknown()),
});
export type IndicadoresComercialDto = z.infer<
  typeof indicadoresComercialDtoSchema
>;
