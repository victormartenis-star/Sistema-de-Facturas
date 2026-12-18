import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import {
  ESTADOS_RIESGO_OBRA,
  TIPOLOGIAS_OBRA,
  carteraObrasDtoSchema,
  cierreObraDtoSchema,
  cierreObraSchema,
  cierreOPropuestaObraDtoSchema,
  comentarioComiteDtoSchema,
  comentarioComiteSchema,
  comiteObrasDtoSchema,
  congelacionComiteDtoSchema,
  economiaObraDtoSchema,
  economiaObraQuerySchema,
  evaluacionRiesgosObraDtoSchema,
  perfilEconomicoObraDtoSchema,
  perfilEconomicoObraSchema,
  periodoEconomiaSchema,
  reconocerRiesgoObraSchema,
  rentabilidadObrasDtoSchema,
  riesgoObraDtoSchema,
  riesgosObraDtoSchema,
  riesgosObraQuerySchema,
} from '@erp/shared';
import { z } from 'zod';
import { query } from '../api';
import { registrarTabla, type Consulta, type Escritura } from './tabla';

// Como en vinculadas: los tipos erróneos y las claves desconocidas llegan al
// contrato estricto de @erp/shared para responder con errorCode.
const texto = z.string().catch('').optional();
const periodo = texto.describe(
  'Mes AAAA-MM, no futuro; el actual por defecto.',
);
const projectId = texto.describe('UUID de la obra.');
const UNIDADES =
  'Importes en céntimos, como texto; márgenes en puntos básicos; CPI y SPI ×10 000. Nulo es falta de dato, no un cero. El jefe de obra solo ve sus obras.';

const uuid = (v: unknown) => z.string().uuid().parse(v);
const mes = (v: unknown) => periodoEconomiaSchema.parse(v);
const vacio = z.object({}).strict();
const deMes = (ruta: string) => (q: unknown) =>
  `/obras/${ruta}${query(economiaObraQuerySchema.parse(q))}`;

const consultas: Consulta[] = [
  {
    nombre: 'ficha_economica_obra',
    entrada: { projectId, periodo },
    ruta: (q) => {
      const { projectId: id, ...resto } = q as Record<string, unknown>;
      return `/obras/${uuid(id)}/economia${query(economiaObraQuerySchema.parse(resto))}`;
    },
    dto: economiaObraDtoSchema,
    descripcion:
      'Ficha económica de una obra al cierre de un mes: cascada de margen (estudio, contratado, objetivo, real y fin de obra), curvas de 12 meses, cartera, EVM, provisión por pérdidas y avisos de hoy. Los modificados aprobados no suman al contrato.',
  },
  {
    nombre: 'cartera_obras',
    entrada: { periodo },
    ruta: deMes('economia/cartera'),
    dto: carteraObrasDtoSchema,
    descripcion:
      'Cartera pendiente de cada obra y de la empresa, su calendario mensual y meses de cartera (centésimas) sobre la producción de 12 meses.',
  },
  {
    nombre: 'rentabilidad_obras',
    entrada: { periodo },
    ruta: deMes('economia/rentabilidad'),
    dto: rentabilidadObrasDtoSchema,
    descripcion:
      'Margen a fin de obra por tipología y por cliente. Las obras sin contrato no cuentan.',
  },
  {
    nombre: 'riesgos_obras',
    entrada: {
      projectId: projectId.describe('Solo los de esa obra.'),
      estado: texto.describe(ESTADOS_RIESGO_OBRA.join(', ')),
    },
    ruta: (q) =>
      `/obras/economia/riesgos${query(riesgosObraQuerySchema.parse(q))}`,
    dto: riesgosObraDtoSchema,
    adaptar: (d) => ({ items: d }),
    descripcion:
      'Avisos de riesgo de las obras: pérdida prevista, margen bajo objetivo, desviación de coste, CPI o SPI bajos, producción sin certificar, cobros y retenciones atascados, modificados pendientes.',
  },
  {
    nombre: 'comite_obras',
    entrada: { periodo: texto.describe('Mes AAAA-MM del comité.') },
    ruta: (q) => {
      const { periodo: p, ...resto } = q as Record<string, unknown>;
      vacio.parse(resto);
      return `/obras/economia/comite/${mes(p)}`;
    },
    dto: comiteObrasDtoSchema,
    descripcion:
      'Comité mensual de obras: comentarios y, si está congelado, la ficha fija de cada obra, el resumen y su huella SHA-256. Quien solo ve algunas obras recibe un resumen parcial sin huella.',
  },
  {
    nombre: 'cierre_obra',
    entrada: { projectId },
    ruta: (q) => {
      const { projectId: id, ...resto } = q as Record<string, unknown>;
      vacio.parse(resto);
      return `/obras/${uuid(id)}/economia/cierre`;
    },
    dto: cierreOPropuestaObraDtoSchema,
    descripcion:
      'Ficha de cierre de la obra; sin ella, la propuesta con las cifras finales de hoy.',
  },
];

const escrituras: Escritura[] = [
  {
    nombre: 'fijar_perfil_economico_obra',
    metodo: 'PUT',
    enRuta: ['projectId'],
    ruta: (v) => `/obras/${uuid(v.projectId)}/economia/perfil`,
    entrada: {
      projectId,
      tipologia: texto.describe(TIPOLOGIAS_OBRA.join(', ')),
      clienteId: texto.describe('UUID de un contacto cliente.'),
      ventaOfertaCentimos: texto.describe(
        'Venta ofertada en el estudio, céntimos como texto; va con su coste.',
      ),
      costeEstudioCentimos: texto.describe(
        'Coste del estudio, céntimos como texto.',
      ),
      objetivoMargenPb: z
        .number()
        .catch(-1_000_000)
        .optional()
        .describe('Margen objetivo en puntos básicos.'),
      fuente: texto.describe('De dónde salen las cifras del estudio.'),
    },
    cuerpo: perfilEconomicoObraSchema,
    dto: perfilEconomicoObraDtoSchema,
    versionDe: 'el perfil económico',
    sinVersionAlCrear: true,
    descripcion:
      'Tipología, cliente, estudio y margen objetivo de la obra. Requiere administración.',
  },
  {
    nombre: 'evaluar_riesgos_obras',
    metodo: 'POST',
    enRuta: [],
    ruta: () => '/obras/economia/riesgos/evaluar',
    entrada: {},
    cuerpo: vacio,
    dto: evaluacionRiesgosObraDtoSchema,
    descripcion:
      'Abre los avisos nuevos, actualiza los vivos y resuelve los que ya no se cumplen. Repetirla sin cambios no cambia nada. Requiere administración.',
  },
  {
    nombre: 'reconocer_riesgo_obra',
    metodo: 'POST',
    enRuta: ['id'],
    ruta: (v) => `/obras/economia/riesgos/${uuid(v.id)}/reconocer`,
    entrada: {
      id: texto.describe('UUID del aviso, de riesgos_obras.'),
      motivo: texto.describe('De 10 a 500 caracteres.'),
    },
    cuerpo: reconocerRiesgoObraSchema,
    dto: riesgoObraDtoSchema,
    versionDe: 'el aviso',
    descripcion:
      'Marca un aviso abierto como visto, con su motivo; sigue vivo hasta que deje de cumplirse. 409 RISK_FLAG_NOT_OPEN si no está abierto. Requiere dirección u obra.',
  },
  {
    nombre: 'comentar_comite_obra',
    metodo: 'PUT',
    enRuta: ['projectId', 'periodo'],
    ruta: (v) =>
      `/obras/${uuid(v.projectId)}/economia/comite/${mes(v.periodo)}/comentario`,
    entrada: {
      projectId,
      periodo: texto.describe('Mes AAAA-MM del comité.'),
      comentario: texto.describe('De 1 a 4000 caracteres.'),
    },
    cuerpo: comentarioComiteSchema,
    dto: comentarioComiteDtoSchema,
    versionDe: 'el comentario',
    sinVersionAlCrear: true,
    descripcion:
      'Comentario de la obra para el comité del mes. 409 COMMITTEE_ALREADY_FROZEN si el mes ya está congelado. Requiere dirección u obra.',
  },
  {
    nombre: 'congelar_comite_obras',
    metodo: 'POST',
    enRuta: ['periodo'],
    ruta: (v) => `/obras/economia/comite/${mes(v.periodo)}`,
    entrada: { periodo: texto.describe('Mes AAAA-MM del comité.') },
    cuerpo: vacio,
    dto: congelacionComiteDtoSchema,
    descripcion:
      'Congela el comité del mes: fija la ficha de cada obra en curso con sus comentarios y una huella SHA-256. No se puede deshacer. Con la misma clave se recupera el resultado; con otra, 409 COMMITTEE_ALREADY_FROZEN. Requiere dirección.',
  },
  {
    nombre: 'guardar_cierre_obra',
    metodo: 'PUT',
    enRuta: ['projectId'],
    ruta: (v) => `/obras/${uuid(v.projectId)}/economia/cierre`,
    entrada: {
      projectId,
      lecciones: texto.describe(
        'Lecciones aprendidas, de 10 a 8000 caracteres.',
      ),
    },
    cuerpo: cierreObraSchema,
    dto: cierreObraDtoSchema,
    versionDe: 'la ficha de cierre',
    sinVersionAlCrear: true,
    descripcion:
      'Prepara la ficha de cierre de una obra finalizada con sus cifras de hoy. 409 PROJECT_NOT_FINISHED si la obra no está finalizada. Requiere administración.',
  },
  {
    nombre: 'aprobar_cierre_obra',
    metodo: 'POST',
    enRuta: ['projectId'],
    ruta: (v) => `/obras/${uuid(v.projectId)}/economia/cierre/aprobar`,
    entrada: { projectId },
    cuerpo: vacio,
    dto: cierreObraDtoSchema,
    versionDe: 'la ficha de cierre',
    descripcion:
      'Aprueba la ficha de cierre y pasa la obra a garantía. No puede aprobarla quien la preparó (403 SOD_CONFLICT). La decisión es de una persona. Requiere dirección.',
  },
];

/** Fase 65: rentabilidad integral por obra, comité mensual y cierre. */
export const registrarEconomiaObra = (server: McpServer) =>
  registrarTabla(server, UNIDADES, consultas, escrituras);
