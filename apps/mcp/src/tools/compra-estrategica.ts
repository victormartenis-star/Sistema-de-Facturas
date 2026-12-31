import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import {
  ESTADOS_ACUERDO_MARCO,
  ESTADOS_EXCEPCION_COMPRA,
  LOTES_COMPRA,
  TIPOS_EXCEPCION_COMPRA,
  acuerdoMarcoConRappelDtoSchema,
  acuerdoMarcoDtoSchema,
  acuerdoMarcoSchema,
  acuerdosMarcoDtoSchema,
  acuerdosMarcoQuerySchema,
  alertasComprasDtoSchema,
  anularPrecioSchema,
  bancoPreciosDtoSchema,
  bancoPreciosQuerySchema,
  decidirExcepcionSchema,
  evaluacionProveedorDtoSchema,
  evaluacionProveedorSchema,
  evaluacionesProveedorDtoSchema,
  excepcionCompraDtoSchema,
  excepcionCompraSchema,
  excepcionesCompraDtoSchema,
  excepcionesCompraQuerySchema,
  indicadoresComprasDtoSchema,
  indicadoresComprasQuerySchema,
  indicePrecioDtoSchema,
  indicePrecioSchema,
  indicesPrecioDtoSchema,
  periodoComprasSchema,
  precioBancoDtoSchema,
  precioManualSchema,
  serieIndiceSchema,
  sincronizacionBancoDtoSchema,
} from '@erp/shared';
import { z } from 'zod';
import { query } from '../api';
import { registrarTabla, type Consulta, type Escritura } from './tabla';

// Como en economía de obra: los tipos erróneos y las claves desconocidas
// llegan al contrato estricto de @erp/shared para responder con errorCode.
// Los nulos que admite el contrato llegan tal cual.
const texto = z.string().nullable().catch('').optional();
const numero = (d: string) =>
  z.number().nullable().catch(-1_000_000).optional().describe(d);
const nota = numero('Nota de 0 a 100; omitir si no aplica.');
const fecha = texto.describe('Fecha AAAA-MM-DD.');
const proveedorId = texto.describe('UUID del proveedor (contacto).');
const UNIDADES =
  'Importes en céntimos, como texto; cuotas, desviaciones, puntuaciones y porcentajes de rappel en puntos básicos; índices en milésimas. Nulo es falta de dato, no un cero.';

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
const acuerdo = {
  codigo: texto.describe('Código único: 2–30 letras, cifras o . _ / -'),
  proveedorId,
  familia: texto.describe('Familia de compra, p. ej. «hormigón».'),
  desde: fecha,
  hasta: fecha,
  plazoPagoDias: numero('Días de pago, de 0 a 60 (Ley 3/2004).'),
  tramos: z
    .array(
      z.object({
        desdeCentimos: texto.describe('Volumen desde el que aplica.'),
        pb: numero('Rappel del tramo en puntos básicos.'),
      }),
    )
    .nullable()
    .catch(null)
    .optional()
    .describe(
      'Tramos de rappel de menor a mayor; el del tramo alcanzado se aplica a todo el volumen.',
    ),
  notas: texto,
};

const consultas: Consulta[] = [
  {
    nombre: 'banco_precios',
    entrada: {
      q: texto.describe('Texto del concepto, sin tildes ni mayúsculas.'),
      unidad: texto.describe('Unidad exacta; con ella llega la referencia.'),
      familia: texto,
      zona: texto,
      proveedorId,
      projectId: texto.describe('UUID de la obra.'),
      desde: fecha,
      hasta: fecha,
      serie: texto.describe('Serie de índices para llevar los precios a hoy.'),
    },
    ruta: (q) =>
      `/compras/banco-precios${query(bancoPreciosQuerySchema.parse(q))}`,
    dto: bancoPreciosDtoSchema,
    descripcion:
      'Banco de precios propio: precios adjudicados en comparativos y peticiones de ofertas y altas manuales, hasta 500. Con una unidad da la mediana, el mínimo y el máximo; con una serie, los precios actualizados por índice. El jefe de obra ve los precios sin obra y los de sus obras.',
  },
  {
    nombre: 'indices_precio',
    entrada: { serie: texto.describe('Serie, p. ej. «ipc-obra».') },
    ruta: (q) =>
      `/compras/indices/${serieIndiceSchema.parse(soloRuta(q, 'serie'))}`,
    ...lista(indicesPrecioDtoSchema),
    descripcion: 'Valores mensuales de una serie de índices de precios.',
  },
  {
    nombre: 'cuadro_compras',
    entrada: { periodo: texto.describe('Mes AAAA-MM, no futuro.') },
    ruta: (q) =>
      `/compras/indicadores${query(indicadoresComprasQuerySchema.parse(q))}`,
    dto: indicadoresComprasDtoSchema,
    descripcion:
      'Cuadro de compras del mes: ahorro de contratación por lote, obra y comprador (presupuesto de coste menos lo adjudicado), disciplina de ofertas (al menos 3 y la más barata, o excepción aprobada), concentración de proveedores a 12 meses con HHI y rappel devengado. Un mes cerrado devuelve lo congelado y su huella.',
  },
  {
    nombre: 'alertas_compras',
    entrada: {},
    ruta: (q) => {
      vacio.parse(q);
      return '/compras/alertas';
    },
    ...lista(alertasComprasDtoSchema),
    descripcion:
      'Alertas de compras de hoy: lotes sin justificar del último año, pedidos de los últimos 90 días un 15 % por encima de la mediana del banco o a proveedores no homologados, y proveedores con dependencia alta (30 %).',
  },
  {
    nombre: 'evaluaciones_proveedor',
    entrada: { proveedorId },
    ruta: (q) =>
      `/compras/proveedores/${uuid(soloRuta(q, 'proveedorId'))}/evaluaciones`,
    ...lista(evaluacionesProveedorDtoSchema),
    descripcion:
      'Evaluaciones de un proveedor, la vigente primero: notas, puntuación, resultado (homologado, condicionado o vetado) y dependencia.',
  },
  {
    nombre: 'acuerdos_marco',
    entrada: {
      estado: texto.describe(ESTADOS_ACUERDO_MARCO.join(', ')),
      proveedorId,
    },
    ruta: (q) =>
      `/compras/acuerdos-marco${query(acuerdosMarcoQuerySchema.parse(q))}`,
    ...lista(acuerdosMarcoDtoSchema),
    descripcion:
      'Acuerdos marco con lo comprado hasta hoy y el rappel devengado y el siguiente tramo.',
  },
  {
    nombre: 'acuerdo_marco',
    entrada: { id: texto.describe('UUID del acuerdo.') },
    ruta: (q) => `/compras/acuerdos-marco/${uuid(soloRuta(q, 'id'))}`,
    dto: acuerdoMarcoConRappelDtoSchema,
    descripcion: 'Un acuerdo marco con su volumen y rappel de hoy.',
  },
  {
    nombre: 'excepciones_compra',
    entrada: { estado: texto.describe(ESTADOS_EXCEPCION_COMPRA.join(', ')) },
    ruta: (q) =>
      `/compras/excepciones${query(excepcionesCompraQuerySchema.parse(q))}`,
    ...lista(excepcionesCompraDtoSchema),
    descripcion:
      'Excepciones a la disciplina de ofertas pedidas, aprobadas o rechazadas.',
  },
];

const escrituras: Escritura[] = [
  {
    nombre: 'alta_precio_manual',
    metodo: 'POST',
    enRuta: [],
    ruta: () => '/compras/banco-precios',
    entrada: {
      concepto: texto,
      unidad: texto,
      precioCentimos: texto.describe('Precio unitario en céntimos, texto.'),
      fecha: texto.describe('Fecha del precio, no futura.'),
      familia: texto,
      zona: texto,
      proveedorId,
      projectId: texto.describe('UUID de la obra.'),
    },
    cuerpo: precioManualSchema,
    dto: precioBancoDtoSchema,
    descripcion:
      'Añade un precio al banco a mano. Solo se puede anular, no corregir. Requiere administración.',
  },
  {
    nombre: 'anular_precio',
    metodo: 'POST',
    enRuta: ['id'],
    ruta: (v) => `/compras/banco-precios/${uuid(v.id)}/anular`,
    entrada: {
      id: texto.describe('UUID del precio.'),
      motivo: texto.describe('De 10 a 500 caracteres.'),
    },
    cuerpo: anularPrecioSchema,
    dto: precioBancoDtoSchema,
    versionDe: 'el precio',
    descripcion:
      'Anula un precio del banco con su motivo; deja de contar. 409 PRICE_BANK_ITEM_VOIDED si ya lo está. Requiere administración.',
  },
  {
    nombre: 'sincronizar_banco_precios',
    metodo: 'POST',
    enRuta: [],
    ruta: () => '/compras/banco-precios/sincronizar',
    entrada: {},
    cuerpo: vacio,
    dto: sincronizacionBancoDtoSchema,
    descripcion:
      'Incorpora al banco las adjudicaciones anteriores que falten; repetirla no duplica. Requiere administración.',
  },
  {
    nombre: 'fijar_indice_precio',
    metodo: 'PUT',
    enRuta: ['serie', 'periodo'],
    ruta: (v) =>
      `/compras/indices/${serieIndiceSchema.parse(v.serie)}/${periodoComprasSchema.parse(v.periodo)}`,
    entrada: {
      serie: texto.describe('Minúsculas, cifras, - o _.'),
      periodo: texto.describe('Mes AAAA-MM.'),
      valorMilesimas: numero(
        'Valor del índice en milésimas (104,235 → 104235).',
      ),
      fuente: texto,
    },
    cuerpo: indicePrecioSchema,
    dto: indicePrecioDtoSchema,
    versionDe: 'el índice',
    sinVersionAlCrear: true,
    descripcion:
      'Fija el valor de un mes de una serie de índices; corregirlo exige la versión. Requiere administración.',
  },
  {
    nombre: 'evaluar_proveedor',
    metodo: 'POST',
    enRuta: ['proveedorId'],
    ruta: (v) => `/compras/proveedores/${uuid(v.proveedorId)}/evaluaciones`,
    entrada: {
      proveedorId,
      fecha: texto.describe('Fecha de la evaluación, no futura.'),
      projectId: texto.describe('UUID de la obra evaluada.'),
      familia: texto,
      calidad: nota,
      plazo: nota,
      prl: nota,
      incidencias: nota,
      postventa: nota,
      facturacionProveedorCentimos: texto.describe(
        'Facturación anual del proveedor; da la dependencia.',
      ),
      notas: texto,
    },
    cuerpo: evaluacionProveedorSchema,
    dto: evaluacionProveedorDtoSchema,
    descripcion:
      'Evalúa un proveedor (pesos 30/25/20/15/10; PRL por debajo de 50 veta). No se corrige: se hace otra. Requiere administración.',
  },
  {
    nombre: 'crear_acuerdo_marco',
    metodo: 'POST',
    enRuta: [],
    ruta: () => '/compras/acuerdos-marco',
    entrada: acuerdo,
    cuerpo: acuerdoMarcoSchema,
    dto: acuerdoMarcoDtoSchema,
    descripcion:
      'Crea un acuerdo marco en borrador. 409 FRAMEWORK_AGREEMENT_CODE_TAKEN si el código ya existe. Requiere administración.',
  },
  {
    nombre: 'editar_acuerdo_marco',
    metodo: 'PUT',
    enRuta: ['id'],
    ruta: (v) => `/compras/acuerdos-marco/${uuid(v.id)}`,
    entrada: { id: texto.describe('UUID del acuerdo.'), ...acuerdo },
    cuerpo: acuerdoMarcoSchema,
    dto: acuerdoMarcoDtoSchema,
    versionDe: 'el acuerdo marco',
    descripcion:
      'Corrige un acuerdo marco en borrador. 409 FRAMEWORK_AGREEMENT_NOT_DRAFT si ya está firmado. Requiere administración.',
  },
  {
    nombre: 'activar_acuerdo_marco',
    metodo: 'POST',
    enRuta: ['id'],
    ruta: (v) => `/compras/acuerdos-marco/${uuid(v.id)}/activar`,
    entrada: { id: texto.describe('UUID del acuerdo.') },
    cuerpo: vacio,
    dto: acuerdoMarcoDtoSchema,
    versionDe: 'el acuerdo marco',
    descripcion:
      'Firma el acuerdo marco. No puede hacerlo quien lo creó o lo corrigió (403 SOD_CONFLICT); 409 FRAMEWORK_AGREEMENT_OVERLAP si el proveedor ya tiene otro vigente en esas fechas. La decisión es de una persona. Requiere dirección.',
  },
  {
    nombre: 'cancelar_acuerdo_marco',
    metodo: 'POST',
    enRuta: ['id'],
    ruta: (v) => `/compras/acuerdos-marco/${uuid(v.id)}/cancelar`,
    entrada: { id: texto.describe('UUID del acuerdo.') },
    cuerpo: vacio,
    dto: acuerdoMarcoDtoSchema,
    versionDe: 'el acuerdo marco',
    descripcion:
      'Cancela un acuerdo marco; deja de devengar rappel. No se puede deshacer. Requiere dirección.',
  },
  {
    nombre: 'pedir_excepcion_compra',
    metodo: 'POST',
    enRuta: [],
    ruta: () => '/compras/excepciones',
    entrada: {
      lote: texto.describe(LOTES_COMPRA.join(', ')),
      loteId: texto.describe('UUID del comparativo o la petición.'),
      tipo: texto.describe(TIPOS_EXCEPCION_COMPRA.join(', ')),
      motivo: texto.describe('De 10 a 1000 caracteres.'),
    },
    cuerpo: excepcionCompraSchema,
    dto: excepcionCompraDtoSchema,
    descripcion:
      'Pide justificar un lote con menos de 3 ofertas o no adjudicado a la más barata. 422 PROCUREMENT_EXCEPTION_NOT_NEEDED si el lote cumple. Requiere administración.',
  },
  {
    nombre: 'decidir_excepcion_compra',
    metodo: 'POST',
    enRuta: ['id'],
    ruta: (v) => `/compras/excepciones/${uuid(v.id)}/decidir`,
    entrada: {
      id: texto.describe('UUID de la excepción.'),
      aprobar: z.boolean().nullable().catch(null).optional(),
      nota: texto.describe('De 3 a 1000 caracteres.'),
    },
    cuerpo: decidirExcepcionSchema,
    dto: excepcionCompraDtoSchema,
    versionDe: 'la excepción',
    descripcion:
      'Aprueba o rechaza una excepción pendiente. No puede decidirla quien la pidió (403 SOD_CONFLICT). La decisión es de una persona. Requiere dirección.',
  },
  {
    nombre: 'cerrar_cuadro_compras',
    metodo: 'POST',
    enRuta: ['periodo'],
    ruta: (v) =>
      `/compras/indicadores/${periodoComprasSchema.parse(v.periodo)}/cerrar`,
    entrada: { periodo: texto.describe('Mes AAAA-MM ya terminado.') },
    cuerpo: vacio,
    dto: indicadoresComprasDtoSchema,
    descripcion:
      'Congela el cuadro de compras de un mes terminado con su huella SHA-256. No se puede deshacer; 409 PROCUREMENT_KPIS_ALREADY_CLOSED si ya lo está. Requiere dirección.',
  },
];

/** Fase 66: banco de precios, cuadro de compras, evaluaciones y acuerdos marco. */
export const registrarCompraEstrategica = (server: McpServer) =>
  registrarTabla(server, UNIDADES, consultas, escrituras);
