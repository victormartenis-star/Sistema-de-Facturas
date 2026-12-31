import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import {
  TIPOS_FORMULA_REVISION,
  anularSchema,
  calcularRevisionSchema,
  clasificacionDtoSchema,
  clasificacionSchema,
  clasificacionesDtoSchema,
  cobrarDemoraSchema,
  facturarRevisionSchema,
  formulaRevisionDtoSchema,
  formulaRevisionSchema,
  garantiasContratoDtoSchema,
  importacionIndicesDtoSchema,
  importarIndicesSchema,
  indicesOficialesDtoSchema,
  indicesQuerySchema,
  reclamacionDemoraDtoSchema,
  reclamacionDemoraSchema,
  reclamacionesDemoraDtoSchema,
  requisitoClasificacionDtoSchema,
  requisitoClasificacionQuerySchema,
  revisionContratoDtoSchema,
  revisionPreciosDtoSchema,
  trasladoRevisionSchema,
} from '@erp/shared';
import { z } from 'zod';
import { query } from '../api';
import { registrarTabla, type Consulta, type Escritura } from './tabla';

// Como en compra estratégica: los tipos erróneos y las claves desconocidas
// llegan al contrato estricto de @erp/shared para responder con errorCode.
const texto = z.string().nullable().catch('').optional();
const numero = (d: string) =>
  z.number().nullable().catch(-1_000_000).optional().describe(d);
const fecha = texto.describe('Fecha AAAA-MM-DD.');
const periodo = texto.describe('Mes AAAA-MM.');
const contratoId = texto.describe('UUID del contrato con el cliente.');
const motivo = texto.describe('De 10 a 500 caracteres.');
/** Listas de objetos: el contrato estricto valida cada elemento. */
const listaDe = (forma: z.ZodRawShape, d: string) =>
  z
    .array(z.object(forma).passthrough())
    .nullable()
    .catch(null)
    .optional()
    .describe(d);
const UNIDADES =
  'Importes en céntimos, como texto (los avales, en euros con dos decimales); índices y Kt en millonésimas, como texto; coeficientes, franquicias y tipos en puntos básicos. Nulo es falta de dato, no un cero.';

const uuid = (v: unknown) => z.string().uuid().parse(v);
const vacio = z.object({}).strict();
/** Las listas salen en { items }. */
const lista = (dto: z.ZodTypeAny) => ({
  dto: z.object({ items: dto }),
  adaptar: (d: unknown) => ({ items: d }),
});
/** Separa un dato de la ruta y exige que no sobre nada más. */
const soloRuta = (q: unknown, clave: string) => {
  const { [clave]: v, ...resto } = q as Record<string, unknown>;
  vacio.parse(resto);
  return v;
};
const base = (v: Record<string, unknown>) =>
  `/contratos/${uuid(v.contratoId)}/revision-precios`;
const formula = {
  tipo: texto.describe(TIPOS_FORMULA_REVISION.join(', ')),
  referencia: texto.describe('Fórmula tipo o «polinómica propia».'),
  terminos: listaDe(
    {
      indice: texto.describe('Código del índice oficial.'),
      coeficientePb: numero('Peso del término en puntos básicos.'),
    },
    'Términos de la fórmula; con fijoPb deben sumar 10.000.',
  ),
  fijoPb: numero('Parte fija en puntos básicos.'),
  periodoBase: periodo.describe('Mes AAAA-MM de los índices base.'),
  fechaFormalizacion: fecha,
  mesesMinimos: numero('Meses desde la formalización sin revisión.'),
  minimoEjecutadoPb: numero('Ejecutado mínimo antes de revisar, en pb.'),
  franquiciaPb: numero('Parte no revisable, en pb.'),
  decimalesKt: numero('Decimales del coeficiente Kt (3 por defecto).'),
  periodosExcluidos: listaDe(
    { desde: periodo, hasta: periodo, motivo: texto },
    'Meses sin revisión (demoras imputables al contratista).',
  ),
  notas: texto,
};

const consultas: Consulta[] = [
  {
    nombre: 'revision_precios_contrato',
    entrada: { contratoId },
    ruta: (q) =>
      `/contratos/${uuid(soloRuta(q, 'contratoId'))}/revision-precios`,
    dto: revisionContratoDtoSchema,
    descripcion:
      'Fórmulas de revisión de un contrato, revisiones calculadas por certificación y certificaciones del cliente todavía sin revisión.',
  },
  {
    nombre: 'garantias_contrato',
    entrada: { contratoId },
    ruta: (q) => `/contratos/${uuid(soloRuta(q, 'contratoId'))}/garantias`,
    dto: garantiasContratoDtoSchema,
    descripcion:
      'Avales emitidos para un contrato, su coste y la garantía definitiva exigible (5 % sin IVA), cubierta y pendiente.',
  },
  {
    nombre: 'intereses_demora_contrato',
    entrada: { contratoId },
    ruta: (q) =>
      `/contratos/${uuid(soloRuta(q, 'contratoId'))}/intereses-demora`,
    ...lista(reclamacionesDemoraDtoSchema),
    descripcion:
      'Reclamaciones de intereses de demora a la Administración de un contrato, con días, tipo e importe.',
  },
  {
    nombre: 'indices_oficiales',
    entrada: {
      codigo: texto.describe('Código del índice; todos si se omite.'),
      desde: periodo,
      hasta: periodo,
    },
    ruta: (q) => `/indices${query(indicesQuerySchema.parse(q))}`,
    ...lista(indicesOficialesDtoSchema),
    descripcion:
      'Valores vigentes de los índices oficiales de precios por mes, con su revisión y si son definitivos.',
  },
  {
    nombre: 'clasificacion_contratista',
    entrada: {},
    ruta: (q) => {
      vacio.parse(q);
      return '/clasificacion-contratista';
    },
    ...lista(clasificacionesDtoSchema),
    descripcion:
      'Clasificación vigente de la empresa por grupo y subgrupo, con su categoría y si está vigente, por caducar o caducada.',
  },
  {
    nombre: 'requisito_clasificacion',
    entrada: {
      grupo: texto.describe('Grupo de la A a la K.'),
      subgrupo: numero('Subgrupo del 1 al 9.'),
      valorEstimadoCentimos: texto.describe(
        'Valor estimado sin IVA, en céntimos, texto.',
      ),
      plazoMeses: numero('Plazo de ejecución en meses.'),
    },
    ruta: (q) =>
      `/clasificacion-contratista/requisito${query(requisitoClasificacionQuerySchema.parse(q))}`,
    dto: requisitoClasificacionDtoSchema,
    descripcion:
      'Antes de licitar: si se exige clasificación, la categoría que pide la anualidad media y si la propia la cubre.',
  },
];

const escrituras: Escritura[] = [
  {
    nombre: 'crear_formula_revision',
    metodo: 'POST',
    enRuta: ['contratoId'],
    ruta: base,
    entrada: { contratoId, ...formula },
    cuerpo: formulaRevisionSchema,
    dto: formulaRevisionDtoSchema,
    descripcion:
      'Crea la fórmula de revisión de un contrato con el cliente, en borrador. 409 PRICE_REVISION_FORMULA_EXISTS si ya tiene otra viva. Requiere administración.',
  },
  {
    nombre: 'editar_formula_revision',
    metodo: 'PUT',
    enRuta: ['contratoId', 'formulaId'],
    ruta: (v) => `${base(v)}/${uuid(v.formulaId)}`,
    entrada: {
      contratoId,
      formulaId: texto.describe('UUID de la fórmula.'),
      ...formula,
    },
    cuerpo: formulaRevisionSchema,
    dto: formulaRevisionDtoSchema,
    versionDe: 'la fórmula',
    descripcion:
      'Corrige una fórmula en borrador. 409 PRICE_REVISION_FORMULA_NOT_DRAFT si ya está vigente. Requiere administración.',
  },
  {
    nombre: 'activar_formula_revision',
    metodo: 'POST',
    enRuta: ['contratoId', 'formulaId'],
    ruta: (v) => `${base(v)}/${uuid(v.formulaId)}/activar`,
    entrada: { contratoId, formulaId: texto.describe('UUID de la fórmula.') },
    cuerpo: vacio,
    dto: formulaRevisionDtoSchema,
    versionDe: 'la fórmula',
    descripcion:
      'Pone en vigor la fórmula y fija los índices base. No puede hacerlo quien la creó o la corrigió (403 SOD_CONFLICT); 422 PRICE_REVISION_INDEX_MISSING si falta un índice base. La decisión es de una persona. Requiere dirección.',
  },
  {
    nombre: 'anular_formula_revision',
    metodo: 'POST',
    enRuta: ['contratoId', 'formulaId'],
    ruta: (v) => `${base(v)}/${uuid(v.formulaId)}/anular`,
    entrada: {
      contratoId,
      formulaId: texto.describe('UUID de la fórmula.'),
      motivo,
    },
    cuerpo: anularSchema,
    dto: formulaRevisionDtoSchema,
    versionDe: 'la fórmula',
    descripcion:
      'Anula una fórmula con su motivo; deja de revisar. No se puede deshacer. Requiere dirección.',
  },
  {
    nombre: 'trasladar_revision_subcontrata',
    metodo: 'POST',
    enRuta: ['contratoId', 'formulaId'],
    ruta: (v) => `${base(v)}/${uuid(v.formulaId)}/traslados`,
    entrada: {
      contratoId,
      formulaId: texto.describe('UUID de la fórmula vigente del cliente.'),
      contratoSubcontrataId: texto.describe(
        'UUID del contrato de subcontrata.',
      ),
      trasladoPb: numero(
        'Parte de la revisión que se traslada (10.000 = toda).',
      ),
      notas: texto,
    },
    cuerpo: trasladoRevisionSchema,
    dto: formulaRevisionDtoSchema,
    descripcion:
      'Traslada la revisión de la fórmula vigente a un subcontrato de la misma obra con un porcentaje. Requiere administración.',
  },
  {
    nombre: 'calcular_revision_precios',
    metodo: 'POST',
    enRuta: ['contratoId'],
    ruta: (v) => `${base(v)}/calcular`,
    entrada: {
      contratoId,
      certificationId: texto.describe(
        'UUID de la certificación del cliente (o certSubcontrataId).',
      ),
      certSubcontrataId: texto.describe(
        'UUID de la certificación de subcontrata (o certificationId).',
      ),
      periodo: periodo.describe(
        'Mes de la obra; el de la certificación si se omite.',
      ),
    },
    cuerpo: calcularRevisionSchema,
    dto: revisionPreciosDtoSchema,
    descripcion:
      'Calcula la revisión de una certificación con los índices del mes (Kt redondeado, franquicia y exclusiones). Si un índice es provisional, la revisión también. 409 PRICE_REVISION_ALREADY_CALCULATED si ya está. Requiere administración.',
  },
  {
    nombre: 'facturar_revision_precios',
    metodo: 'POST',
    enRuta: ['contratoId', 'revisionId'],
    ruta: (v) => `${base(v)}/revisiones/${uuid(v.revisionId)}/facturar`,
    entrada: {
      contratoId,
      revisionId: texto.describe('UUID de la revisión calculada.'),
      invoiceNumber: texto.describe('Número de la factura.'),
      issueDate: fecha,
      dueDate: fecha,
      isp: z.boolean().nullable().catch(null).optional(),
    },
    cuerpo: facturarRevisionSchema,
    dto: revisionPreciosDtoSchema,
    versionDe: 'la revisión',
    descripcion:
      'Emite la factura de la revisión con su asiento. No puede facturarla quien la calculó (403 SOD_CONFLICT); 409 PRICE_REVISION_CERTIFICATION_NOT_INVOICED si la certificación no está facturada. Requiere administración.',
  },
  {
    nombre: 'anular_revision_precios',
    metodo: 'POST',
    enRuta: ['contratoId', 'revisionId'],
    ruta: (v) => `${base(v)}/revisiones/${uuid(v.revisionId)}/anular`,
    entrada: {
      contratoId,
      revisionId: texto.describe('UUID de la revisión calculada.'),
      motivo,
    },
    cuerpo: anularSchema,
    dto: revisionPreciosDtoSchema,
    versionDe: 'la revisión',
    descripcion:
      'Anula una revisión calculada y no facturada, con su motivo; se puede volver a calcular. Requiere administración.',
  },
  {
    nombre: 'importar_indices_oficiales',
    metodo: 'POST',
    enRuta: [],
    ruta: () => '/indices/importar',
    entrada: {
      fuente: texto.describe('Origen de los valores (BOE, INE…).'),
      indices: listaDe(
        {
          codigo: texto,
          periodo,
          valor: texto.describe('Valor decimal con punto, p. ej. «1.3215».'),
          definitivo: z.boolean().nullable().catch(null).optional(),
        },
        'Valores por índice y mes.',
      ),
    },
    cuerpo: importarIndicesSchema,
    dto: importacionIndicesDtoSchema,
    descripcion:
      'Importa valores de índices oficiales; un valor nuevo de un mes provisional crea otra revisión y uno definitivo no se cambia (409 PRICE_INDEX_DEFINITIVE). Requiere administración.',
  },
  {
    nombre: 'registrar_clasificacion_contratista',
    metodo: 'POST',
    enRuta: [],
    ruta: () => '/clasificacion-contratista',
    entrada: {
      grupo: texto.describe('Grupo de la A a la K.'),
      subgrupo: numero('Subgrupo.'),
      categoria: numero('Categoría del 1 al 6.'),
      fechaResolucion: fecha,
      caducidad: fecha,
      referencia: texto,
    },
    cuerpo: clasificacionSchema,
    dto: clasificacionDtoSchema,
    descripcion:
      'Registra la clasificación de un grupo y subgrupo; sustituye a la anterior. 409 CONTRACTOR_CLASSIFICATION_EXISTS si ya hay una posterior. Requiere dirección.',
  },
  {
    nombre: 'reclamar_intereses_demora',
    metodo: 'POST',
    enRuta: ['contratoId'],
    ruta: (v) => `/contratos/${uuid(v.contratoId)}/intereses-demora`,
    entrada: {
      contratoId,
      invoiceId: texto.describe('UUID de la factura de venta del contrato.'),
      fechaCertificacion: fecha,
      fechaPago: fecha,
      tipoPb: numero('Tipo legal de demora del semestre, en pb.'),
      notas: texto,
    },
    cuerpo: reclamacionDemoraSchema,
    dto: reclamacionDemoraDtoSchema,
    descripcion:
      'Calcula y registra la reclamación de intereses de demora de una factura pagada tarde por la Administración. 422 LATE_INTEREST_NOT_DUE si se pagó a tiempo. Requiere administración.',
  },
  {
    nombre: 'cobrar_intereses_demora',
    metodo: 'POST',
    enRuta: ['contratoId', 'reclamacionId'],
    ruta: (v) =>
      `/contratos/${uuid(v.contratoId)}/intereses-demora/${uuid(v.reclamacionId)}/cobrar`,
    entrada: {
      contratoId,
      reclamacionId: texto.describe('UUID de la reclamación.'),
      fechaCobro: fecha,
    },
    cuerpo: cobrarDemoraSchema,
    dto: reclamacionDemoraDtoSchema,
    versionDe: 'la reclamación',
    descripcion:
      'Registra el cobro de los intereses con su asiento (ingreso 769). No puede cobrarla quien la reclamó (403 SOD_CONFLICT). Requiere administración.',
  },
];

/** Fase 67: revisión de precios y contratación pública. */
export const registrarRevisionPrecios = (server: McpServer) =>
  registrarTabla(server, UNIDADES, consultas, escrituras);
