import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import {
  ETAPAS_OPORTUNIDAD,
  ORIGENES_COSTE,
  TIPOLOGIAS_OBRA,
  TIPOS_CONTRATACION,
  adjudicacionDtoSchema,
  adjudicarOfertaSchema,
  competidorDtoSchema,
  competidorSchema,
  importarBc3OfertaSchema,
  indicadoresComercialDtoSchema,
  indicadoresComercialQuerySchema,
  licitacionDtoSchema,
  licitacionSchema,
  licitacionesDtoSchema,
  motivoSchema,
  ofertaDtoSchema,
  ofertaSchema,
  oportunidadDetalleDtoSchema,
  oportunidadDtoSchema,
  oportunidadSchema,
  oportunidadesDtoSchema,
  oportunidadesQuerySchema,
  parametrosComercialDtoSchema,
  parametrosComercialSchema,
  parametrosGuardadosDtoSchema,
  perderSchema,
} from '@erp/shared';
import { z } from 'zod';
import { query } from '../api';
import { registrarTabla, type Consulta, type Escritura } from './tabla';

// Como en revisión de precios: los tipos erróneos y las claves desconocidas
// llegan al contrato estricto de @erp/shared para responder con errorCode.
const texto = z.string().nullable().catch('').optional();
const numero = (d: string) =>
  z.number().nullable().catch(-1_000_000).optional().describe(d);
const fecha = texto.describe('Fecha AAAA-MM-DD.');
const centimos = (d: string) => texto.describe(`${d} En céntimos, texto.`);
const motivo = texto.describe('De 10 a 500 caracteres.');
const oportunidadId = texto.describe('UUID de la oportunidad.');
const ofertaId = texto.describe('UUID de la versión de la oferta.');
const UNIDADES =
  'Importes en céntimos y mediciones en milésimas, como texto; márgenes y probabilidades en puntos básicos (10.000 = 100 %). Nulo es falta de dato, no un cero.';

const uuid = (v: unknown) => z.string().uuid().parse(v);
const vacio = z.object({}).strict();
/** Las listas salen en { items }. */
const lista = (dto: z.ZodTypeAny) => ({
  dto: z.object({ items: dto }),
  adaptar: (d: unknown) => ({ items: d }),
});
const soloRuta = (q: unknown, clave: string) => {
  const { [clave]: v, ...resto } = q as Record<string, unknown>;
  vacio.parse(resto);
  return v;
};
const sinEntrada = (ruta: string) => (q: unknown) => {
  vacio.parse(q);
  return ruta;
};

const oportunidad = {
  codigo: texto.describe('Código propio, 2–30 caracteres.'),
  titulo: texto,
  clienteId: texto.describe('UUID del contacto cliente; opcional.'),
  tipologia: texto.describe(TIPOLOGIAS_OBRA.join(', ')),
  contratacion: texto.describe(TIPOS_CONTRATACION.join(', ')),
  licitacionId: texto.describe('UUID de la licitación (solo pública).'),
  importeEstimadoCentimos: centimos('Importe estimado.'),
  probabilidadPb: numero('Probabilidad de adjudicación en pb.'),
  fechaDecision: fecha,
  notas: texto,
};
const oferta = {
  lineas: z
    .array(
      z
        .object({
          codigo: texto,
          concepto: texto,
          unidad: texto,
          cantidadMilesimas: texto.describe('Medición en milésimas, texto.'),
          costeUnitarioCentimos: texto.describe(
            'Coste unitario en céntimos, texto; nulo si falta.',
          ),
          origen: texto.describe(ORIGENES_COSTE.join(', ')),
        })
        .passthrough(),
    )
    .nullable()
    .catch(null)
    .optional()
    .describe('Líneas del estudio de costes.'),
  margenObjetivoPb: numero('Margen sobre la venta; fija el precio si no hay.'),
  ventaCentimos: centimos('Precio de venta.'),
  validaHasta: fecha,
  notas: texto,
};

const consultas: Consulta[] = [
  {
    nombre: 'oportunidades_comerciales',
    entrada: {
      etapa: texto.describe(ETAPAS_OPORTUNIDAD.join(', ')),
      clienteId: texto.describe('UUID del cliente.'),
    },
    ruta: (q) =>
      `/comercial/oportunidades${query(oportunidadesQuerySchema.parse(q))}`,
    ...lista(oportunidadesDtoSchema),
    descripcion:
      'Embudo comercial: oportunidades con su etapa, la oferta viva (o la decidida), el importe y el importe ponderado por probabilidad.',
  },
  {
    nombre: 'oportunidad_comercial',
    entrada: { oportunidadId },
    ruta: (q) =>
      `/comercial/oportunidades/${uuid(soloRuta(q, 'oportunidadId'))}`,
    dto: oportunidadDetalleDtoSchema,
    descripcion:
      'Ficha de una oportunidad: versiones de la oferta con su estudio de costes, si necesitan aprobación de margen, competidores y licitación.',
  },
  {
    nombre: 'licitaciones_publicas',
    entrada: {},
    ruta: sinEntrada('/comercial/licitaciones'),
    ...lista(licitacionesDtoSchema),
    descripcion:
      'Licitaciones públicas registradas con requisitos (clasificación, garantía provisional, solvencia), calendario y el resultado de su oportunidad.',
  },
  {
    nombre: 'parametros_comerciales',
    entrada: {},
    ruta: sinEntrada('/comercial/parametros'),
    dto: parametrosComercialDtoSchema,
    descripcion:
      'Margen mínimo de oferta de la empresa; por debajo, la oferta necesita la aprobación de dirección.',
  },
  {
    nombre: 'indicadores_comerciales',
    entrada: {
      desde: fecha.describe('Ofertas decididas desde (AAAA-MM-DD).'),
      hasta: fecha.describe('Ofertas decididas hasta (AAAA-MM-DD).'),
      periodo: texto.describe('Primer mes de la previsión, AAAA-MM.'),
      meses: numero('Meses de la previsión (1–36).'),
    },
    ruta: (q) =>
      `/comercial/indicadores${query(indicadoresComercialQuerySchema.parse(q))}`,
    dto: indicadoresComercialDtoSchema,
    descripcion:
      'Embudo por etapa y ponderado, tasa de éxito (número e importe, por tipología y cliente), carga de estudios, previsión de ventas por mes, margen ofertado frente al real y cartera contratada.',
  },
];

const escrituras: Escritura[] = [
  {
    nombre: 'crear_oportunidad',
    metodo: 'POST',
    enRuta: [],
    ruta: () => '/comercial/oportunidades',
    entrada: oportunidad,
    cuerpo: oportunidadSchema,
    dto: oportunidadDtoSchema,
    descripcion:
      'Da de alta una oportunidad en prospecto. 409 OPPORTUNITY_CODE_TAKEN si el código existe; 409 TENDER_REFERENCE_TAKEN si la licitación ya tiene oportunidad. Requiere administración.',
  },
  {
    nombre: 'editar_oportunidad',
    metodo: 'PUT',
    enRuta: ['oportunidadId'],
    ruta: (v) => `/comercial/oportunidades/${uuid(v.oportunidadId)}`,
    entrada: { oportunidadId, ...oportunidad },
    cuerpo: oportunidadSchema,
    dto: oportunidadDtoSchema,
    versionDe: 'la oportunidad',
    descripcion:
      'Corrige los datos de una oportunidad abierta (no su etapa). 409 OPPORTUNITY_CLOSED si ya está cerrada. Requiere administración.',
  },
  {
    nombre: 'descartar_oportunidad',
    metodo: 'POST',
    enRuta: ['oportunidadId'],
    ruta: (v) => `/comercial/oportunidades/${uuid(v.oportunidadId)}/descartar`,
    entrada: { oportunidadId, motivo },
    cuerpo: motivoSchema,
    dto: oportunidadDtoSchema,
    versionDe: 'la oportunidad',
    descripcion:
      'Descarta una oportunidad abierta con su motivo; la oferta viva queda sustituida. No se puede deshacer. Requiere administración.',
  },
  {
    nombre: 'perder_oportunidad',
    metodo: 'POST',
    enRuta: ['oportunidadId'],
    ruta: (v) => `/comercial/oportunidades/${uuid(v.oportunidadId)}/perder`,
    entrada: {
      oportunidadId,
      motivo,
      ganador: texto.describe('Empresa adjudicataria, si se sabe.'),
      importeGanadorCentimos: centimos('Importe del ganador.'),
    },
    cuerpo: perderSchema,
    dto: oportunidadDtoSchema,
    versionDe: 'la oportunidad',
    descripcion:
      'Cierra como perdida una oportunidad con la oferta presentada. 409 BID_NOT_SUBMITTED si no está presentada. Requiere administración.',
  },
  {
    nombre: 'crear_oferta',
    metodo: 'POST',
    enRuta: ['oportunidadId'],
    ruta: (v) => `/comercial/oportunidades/${uuid(v.oportunidadId)}/ofertas`,
    entrada: { oportunidadId, ...oferta },
    cuerpo: ofertaSchema,
    dto: ofertaDtoSchema,
    versionDe: 'la oferta viva que se sustituye',
    sinVersionAlCrear: true,
    descripcion:
      'Crea una versión de la oferta en borrador con su estudio; la oportunidad pasa a estudio. Si ya hay oferta viva, se sustituye y hace falta su versión (428 sin ella). Requiere administración.',
  },
  {
    nombre: 'editar_oferta',
    metodo: 'PUT',
    enRuta: ['ofertaId'],
    ruta: (v) => `/comercial/ofertas/${uuid(v.ofertaId)}`,
    entrada: { ofertaId, ...oferta },
    cuerpo: ofertaSchema,
    dto: ofertaDtoSchema,
    versionDe: 'la oferta',
    descripcion:
      'Corrige el estudio de una oferta en borrador; la aprobación de margen decae. 409 BID_NOT_DRAFT si ya se presentó. Requiere administración.',
  },
  {
    nombre: 'importar_bc3_oferta',
    metodo: 'POST',
    enRuta: ['ofertaId'],
    ruta: (v) => `/comercial/ofertas/${uuid(v.ofertaId)}/bc3`,
    entrada: {
      ofertaId,
      contenido: texto.describe('Texto del fichero BC3 (FIEBDC-3).'),
      usarBanco: z
        .boolean()
        .nullable()
        .catch(null)
        .optional()
        .describe(
          'Completar costes con la mediana del banco de precios (sí por defecto).',
        ),
    },
    cuerpo: importarBc3OfertaSchema,
    dto: ofertaDtoSchema,
    versionDe: 'la oferta',
    descripcion:
      'Sustituye las líneas del borrador por las partidas del BC3; los costes que falten se toman del banco de precios por unidad y concepto. 422 BID_BC3_INVALID si no trae partidas. Requiere administración.',
  },
  {
    nombre: 'aprobar_margen_oferta',
    metodo: 'POST',
    enRuta: ['ofertaId'],
    ruta: (v) => `/comercial/ofertas/${uuid(v.ofertaId)}/aprobar-margen`,
    entrada: { ofertaId },
    cuerpo: vacio,
    dto: ofertaDtoSchema,
    versionDe: 'la oferta',
    descripcion:
      'Aprueba una oferta con margen bajo el mínimo. No puede hacerlo quien la preparó (403 SOD_CONFLICT); 409 BID_MARGIN_APPROVAL_NOT_NEEDED si el margen alcanza el mínimo. La decisión es de una persona. Requiere dirección.',
  },
  {
    nombre: 'presentar_oferta',
    metodo: 'POST',
    enRuta: ['ofertaId'],
    ruta: (v) => `/comercial/ofertas/${uuid(v.ofertaId)}/presentar`,
    entrada: { ofertaId },
    cuerpo: vacio,
    dto: ofertaDtoSchema,
    versionDe: 'la oferta',
    descripcion:
      'Presenta la oferta al cliente. 409 BID_STUDY_INCOMPLETE si faltan costes; 409 BID_MARGIN_APPROVAL_REQUIRED sin la aprobación de margen; 409 APPROVAL_REQUIRED si una regla de importe exige aprobación. Requiere administración.',
  },
  {
    nombre: 'registrar_competidor',
    metodo: 'POST',
    enRuta: ['ofertaId'],
    ruta: (v) => `/comercial/ofertas/${uuid(v.ofertaId)}/competidores`,
    entrada: {
      ofertaId,
      nombre: texto,
      importeCentimos: centimos('Importe ofertado.'),
      ganador: z.boolean().nullable().catch(null).optional(),
      notas: texto,
    },
    cuerpo: competidorSchema,
    dto: competidorDtoSchema,
    descripcion:
      'Anota un competidor de una oferta presentada o perdida; solo se añaden. 409 BID_WINNER_EXISTS si ya hay ganador. Requiere administración.',
  },
  {
    nombre: 'adjudicar_oferta',
    metodo: 'POST',
    enRuta: ['ofertaId'],
    ruta: (v) => `/comercial/ofertas/${uuid(v.ofertaId)}/adjudicar`,
    entrada: {
      ofertaId,
      codigoObra: texto,
      nombreObra: texto.describe('El título de la oportunidad si se omite.'),
      fechaAdjudicacion: fecha,
      fechaInicio: fecha,
      fechaFin: fecha,
    },
    cuerpo: adjudicarOfertaSchema,
    dto: adjudicacionDtoSchema,
    versionDe: 'la oferta',
    descripcion:
      'Adjudica la oferta presentada: crea la obra (adjudicada, contrato = venta), su presupuesto de coste con el estudio y el perfil económico. 409 PROJECT_CODE_DUPLICATED si el código existe. La decisión es de una persona. Requiere dirección.',
  },
  {
    nombre: 'crear_licitacion',
    metodo: 'POST',
    enRuta: [],
    ruta: () => '/comercial/licitaciones',
    entrada: {
      expediente: texto,
      organismo: texto,
      titulo: texto,
      tipologia: texto.describe(TIPOLOGIAS_OBRA.join(', ')),
      valorEstimadoCentimos: centimos('Valor estimado sin IVA.'),
      plazoMeses: numero('Plazo de ejecución en meses.'),
      fechaLimite: fecha,
      fechaApertura: fecha,
      grupo: texto.describe('Grupo de clasificación exigido (A–K).'),
      subgrupo: numero('Subgrupo exigido (1–9).'),
      garantiaProvisionalCentimos: centimos('Garantía provisional.'),
      solvencia: texto,
      notas: texto,
    },
    cuerpo: licitacionSchema,
    dto: licitacionDtoSchema,
    descripcion:
      'Registra una licitación pública. 409 TENDER_REFERENCE_TAKEN si el expediente ya está. Requiere administración.',
  },
  {
    nombre: 'descartar_licitacion',
    metodo: 'POST',
    enRuta: ['licitacionId'],
    ruta: (v) => `/comercial/licitaciones/${uuid(v.licitacionId)}/descartar`,
    entrada: {
      licitacionId: texto.describe('UUID de la licitación.'),
      motivo,
    },
    cuerpo: motivoSchema,
    dto: licitacionDtoSchema,
    versionDe: 'la licitación',
    descripcion:
      'Descarta una licitación sin oportunidad abierta. 409 TENDER_CLOSED si su oportunidad sigue abierta. Requiere administración.',
  },
  {
    nombre: 'guardar_parametros_comerciales',
    metodo: 'PUT',
    enRuta: [],
    ruta: () => '/comercial/parametros',
    entrada: { margenMinimoPb: numero('Margen mínimo de oferta en pb.') },
    cuerpo: parametrosComercialSchema,
    dto: parametrosGuardadosDtoSchema,
    versionDe: 'los parámetros',
    sinVersionAlCrear: true,
    descripcion:
      'Fija el margen mínimo de oferta de la empresa (la primera vez sin versión). Requiere dirección.',
  },
];

/** Fase 68: comercial (embudo, ofertas, licitaciones y adjudicación). */
export const registrarComercial = (server: McpServer) =>
  registrarTabla(server, UNIDADES, consultas, escrituras);
