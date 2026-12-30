import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import {
  AMBITOS_LIMITE,
  CLASIFICACIONES_VINCULADA,
  METODOS_VALORACION,
  TIPOS_OPERACION_VINCULADA,
  TIPOS_PARTE_VINCULADA,
  alertasVinculadasDtoSchema,
  cerrarParteVinculadaSchema,
  clasificarOperacionVinculadaSchema,
  contratoSocioDtoSchema,
  crearContratoSocioSchema,
  crearExpedienteValorSchema,
  crearOperacionVinculadaSchema,
  crearParteVinculadaSchema,
  cuadreVinculadasDtoSchema,
  cuadreVinculadasQuerySchema,
  cuentaVinculadaDtoSchema,
  decidirContratoSocioSchema,
  decidirExpedienteValorSchema,
  decidirInteresesSchema,
  expedienteValorDtoSchema,
  expedientesValorDtoSchema,
  fijarLimiteVinculadasSchema,
  interesVinculadoDtoSchema,
  interesesVinculadosDtoSchema,
  libroContratosDtoSchema,
  limiteVinculadasDtoSchema,
  limitesVinculadasDtoSchema,
  marcarCuentaVinculadaSchema,
  motivoVinculadasSchema,
  operacionVinculadaDtoSchema,
  operacionesVinculadasDtoSchema,
  operacionesVinculadasQuerySchema,
  parteVinculadaDtoSchema,
  partesVinculadasDtoSchema,
  proponerInteresesSchema,
  resumenVinculadasDtoSchema,
  vinculadasQuerySchema,
} from '@erp/shared';
import { z } from 'zod';
import { query } from '../api';
import { registrarTabla, type Consulta, type Escritura } from './tabla';

// Como en cuentas-auditoria: los tipos erróneos y las claves desconocidas
// llegan al contrato estricto de @erp/shared para responder con errorCode.
const texto = z.string().catch('').optional();
const numero = z.number().catch(-1);
const ejercicio = numero.describe('Ejercicio de 2000 a 2099.');
const id = texto.describe('UUID del registro.');
const parteId = texto.describe('UUID de la parte, de partes_vinculadas.');
const documentoId = texto.describe('UUID de un documento ya subido al ERP.');
const fecha = texto.describe('AAAA-MM-DD, no futura.');
const motivo = texto.describe('De 3 a 500 caracteres.');
const motivoCorto = texto.describe('De 3 a 240 caracteres.');
const importe = texto.describe('Céntimos mayores que cero, como texto.');
const tipo = texto.describe(TIPOS_OPERACION_VINCULADA.join(', '));
const UNIDADES =
  'Importes en céntimos, como texto, y tipos en puntos básicos. Nulo es falta de dato, no un cero. Requiere lectura de administración.';
const ADMINISTRACION = 'Requiere administración.';

const sinDatos = (ruta: string) => (q: unknown) => {
  z.object({}).strict().parse(q);
  return ruta;
};
const deEjercicio = (que: string) => (q: unknown) =>
  `/vinculadas/${que}${query(vinculadasQuerySchema.parse(q))}`;

const consultas: Consulta[] = [
  {
    nombre: 'partes_vinculadas',
    entrada: {},
    ruta: sinDatos('/vinculadas/partes'),
    dto: partesVinculadasDtoSchema,
    descripcion:
      'Personas y sociedades vinculadas, con sus fechas, y cuentas del mayor asignadas a cada una.',
  },
  {
    nombre: 'operaciones_vinculadas',
    entrada: {
      ejercicio,
      parteId: parteId.describe('Solo las de esa parte.'),
      tipo: texto.describe(
        `Solo las de un tipo: ${CLASIFICACIONES_VINCULADA.join(', ')}.`,
      ),
      limite: numero.optional().describe('De 1 a 500; 200 por defecto.'),
      desplazamiento: numero.optional().describe('Cuántas saltar.'),
    },
    ruta: (q) =>
      `/vinculadas/operaciones${query(operacionesVinculadasQuerySchema.parse(q))}`,
    dto: operacionesVinculadasDtoSchema,
    descripcion:
      'Operaciones leídas de las facturas, de los asientos de las cuentas asignadas y de lo registrado a mano. Las facturas entran como servicios hasta que alguien corrige su tipo. total cuenta todas, no solo las devueltas.',
  },
  {
    nombre: 'resumen_vinculadas',
    entrada: { ejercicio },
    ruta: deEjercicio('resumen'),
    dto: resumenVinculadasDtoSchema,
    descripcion:
      'Importes por persona y tipo (ingresos y pagos se suman, no se compensan), saldos (positivo: nos deben), límites superados y avisos.',
  },
  {
    nombre: 'alertas_vinculadas',
    entrada: { ejercicio },
    ruta: deEjercicio('alertas'),
    dto: alertasVinculadasDtoSchema,
    descripcion:
      'Avisos: límites sin cargar o superados (Modelo 232 y documentación), saldos sin expediente, cuentas 551 o 552 sin parte y contratos sin inscribir. sin_limites no significa que no haya obligación: no supongas valores legales.',
  },
  {
    nombre: 'cuadre_vinculadas_consolidacion',
    entrada: { ejercicio, grupoId: texto.describe('UUID del grupo.') },
    ruta: (q) =>
      `/vinculadas/cuadre${query(cuadreVinculadasQuerySchema.parse(q))}`,
    dto: cuadreVinculadasDtoSchema,
    descripcion:
      'Compara las facturas vinculadas de cada sociedad con las operaciones que elimina la consolidación. La diferencia es eliminación menos vinculadas. Las ventas van en la moneda de quien vende, las compras en la de quien compra y la eliminación aplicada en la del grupo. Solo para la dominante del grupo.',
  },
  {
    nombre: 'limites_vinculadas',
    entrada: { ejercicio },
    ruta: deEjercicio('limites'),
    dto: limitesVinculadasDtoSchema,
    descripcion:
      'Límites que ha cargado la empresa, con su norma. El ERP no trae ninguno.',
  },
  {
    nombre: 'expedientes_valor_mercado',
    entrada: { ejercicio },
    ruta: deEjercicio('expedientes'),
    dto: expedientesValorDtoSchema,
    descripcion:
      'Expedientes de valor de mercado: método, comparables, conclusión y estado.',
  },
  {
    nombre: 'libro_contratos_socio_unico',
    entrada: {},
    ruta: sinDatos('/vinculadas/libro-contratos'),
    dto: libroContratosDtoSchema,
    descripcion:
      'Libro registro de contratos con el socio único y sus decisiones del calendario societario.',
  },
  {
    nombre: 'intereses_vinculados',
    entrada: { ejercicio },
    ruta: deEjercicio('intereses'),
    dto: interesesVinculadosDtoSchema,
    descripcion:
      'Propuestas de intereses de mercado de las cuentas corrientes, con su asiento y su estado.',
  },
];

const alta = (que: string) => ({
  metodo: 'POST' as const,
  enRuta: [],
  ruta: () => `/vinculadas/${que}`,
});
const cambio = (que: string) => ({
  metodo: 'PATCH' as const,
  enRuta: ['id'],
  ruta: (v: Record<string, unknown>) =>
    `/vinculadas/${que}/${z.string().uuid().parse(v.id)}`,
});

const escrituras: Escritura[] = [
  {
    nombre: 'crear_parte_vinculada',
    ...alta('partes'),
    entrada: {
      contactoId: texto.describe('UUID del tercero.'),
      tipo: texto.describe(TIPOS_PARTE_VINCULADA.join(', ')),
      motivo,
      desde: texto.describe('Desde qué día es parte vinculada, AAAA-MM-DD.'),
    },
    cuerpo: crearParteVinculadaSchema,
    dto: parteVinculadaDtoSchema,
    descripcion: `Marca un tercero como parte vinculada. Solo puede haber un socio único a la vez. ${ADMINISTRACION}`,
  },
  {
    nombre: 'cerrar_parte_vinculada',
    ...cambio('partes'),
    entrada: {
      id,
      hasta: fecha.describe('Último día como parte vinculada, AAAA-MM-DD.'),
      motivo,
    },
    cuerpo: cerrarParteVinculadaSchema,
    dto: parteVinculadaDtoSchema,
    versionDe: 'la parte vinculada',
    descripcion: `Pone fecha de fin a una parte vinculada. No se puede deshacer. ${ADMINISTRACION}`,
  },
  {
    nombre: 'marcar_cuenta_vinculada',
    ...alta('cuentas'),
    entrada: {
      parteId,
      cuenta: texto.describe(
        'Código de una cuenta de deudas, créditos o cuentas corrientes (160-163, 242, 252, 510-513, 532, 542, 551, 552).',
      ),
    },
    cuerpo: marcarCuentaVinculadaSchema,
    dto: cuentaVinculadaDtoSchema,
    descripcion: `Asigna una cuenta del mayor a una parte vinculada. ${ADMINISTRACION}`,
  },
  {
    nombre: 'retirar_cuenta_vinculada',
    ...cambio('cuentas'),
    entrada: { id, motivo },
    cuerpo: motivoVinculadasSchema,
    dto: cuentaVinculadaDtoSchema,
    versionDe: 'la cuenta vinculada',
    descripcion: `Quita una cuenta a su parte. 409 RELATED_ACCOUNT_IN_USE si tiene intereses vivos. ${ADMINISTRACION}`,
  },
  {
    nombre: 'registrar_operacion_vinculada',
    ...alta('operaciones'),
    entrada: {
      parteId,
      fecha,
      tipo,
      sentido: texto.describe('ingreso o pago.'),
      importeCentimos: importe,
      descripcion: motivoCorto,
    },
    cuerpo: crearOperacionVinculadaSchema,
    dto: operacionVinculadaDtoSchema,
    descripcion: `Registra una operación que no está en una factura ni en una cuenta asignada; si ya lo está, se contaría dos veces. No contabiliza nada. ${ADMINISTRACION}`,
  },
  {
    nombre: 'clasificar_operacion_vinculada',
    metodo: 'PUT',
    enRuta: [],
    ruta: () => '/vinculadas/operaciones/clasificacion',
    entrada: {
      origen: texto.describe('factura o apunte.'),
      origenId: texto.describe('origenId de operaciones_vinculadas.'),
      tipo: texto.describe(
        `${CLASIFICACIONES_VINCULADA.join(', ')}; excluida la saca del cómputo.`,
      ),
      motivo: motivoCorto,
    },
    cuerpo: clasificarOperacionVinculadaSchema,
    dto: operacionVinculadaDtoSchema,
    versionDe: 'la clasificación',
    sinVersionAlCrear: true,
    descripcion: `Corrige el tipo de una factura o de un asiento. La versión es la de operaciones_vinculadas; si es nula, se omite. ${ADMINISTRACION}`,
  },
  {
    nombre: 'anular_operacion_vinculada',
    ...cambio('operaciones'),
    entrada: {
      id: texto.describe('origenId de una operación de origen manual.'),
      motivo,
    },
    cuerpo: motivoVinculadasSchema,
    dto: operacionVinculadaDtoSchema,
    versionDe: 'la operación',
    descripcion: `Anula una operación registrada a mano. ${ADMINISTRACION}`,
  },
  {
    nombre: 'fijar_limite_vinculadas',
    metodo: 'PUT',
    enRuta: [],
    ruta: () => '/vinculadas/limites',
    entrada: {
      ejercicio,
      finalidad: texto.describe(
        'informacion (Modelo 232) o documentacion (expediente).',
      ),
      ambito: texto.describe(AMBITOS_LIMITE.join(' o ')),
      limiteCentimos: importe,
      baseLegal: motivoCorto.describe('Norma de la que sale el límite.'),
    },
    cuerpo: fijarLimiteVinculadasSchema,
    dto: limiteVinculadasDtoSchema,
    versionDe: 'el límite',
    sinVersionAlCrear: true,
    descripcion: `Carga o corrige un límite. El valor y la norma los da la asesoría: no los propongas tú. ${ADMINISTRACION}`,
  },
  {
    nombre: 'crear_expediente_valor',
    ...alta('expedientes'),
    entrada: {
      ejercicio,
      parteId,
      tipo,
      metodo: texto.describe(METODOS_VALORACION.join(', ')),
      comparables: z
        .unknown()
        .describe('Lista de 1 a 50 { descripcion, fuente, valor }, en texto.'),
      conclusion: texto.describe('Hasta 4.000 caracteres.'),
      documentoId,
    },
    cuerpo: crearExpedienteValorSchema,
    dto: expedienteValorDtoSchema,
    descripcion: `Prepara un expediente de valor de mercado, en borrador. ${ADMINISTRACION}`,
  },
  {
    nombre: 'decidir_expediente_valor',
    ...cambio('expedientes'),
    entrada: {
      id,
      estado: texto.describe('aprobado o descartado.'),
      motivo: motivo.describe('Obligatorio al descartar.'),
    },
    cuerpo: decidirExpedienteValorSchema,
    dto: expedienteValorDtoSchema,
    versionDe: 'el expediente',
    descripcion:
      'Aprueba o descarta un expediente; el aprobado anterior queda sustituido. No puede aprobarlo quien lo preparó (403 SOD_CONFLICT). La decisión es de una persona. Requiere dirección.',
  },
  {
    nombre: 'crear_contrato_socio_unico',
    ...alta('libro-contratos'),
    entrada: {
      parteId: parteId.describe('UUID de la parte de tipo socio_unico.'),
      fecha,
      objeto: motivoCorto,
      condiciones: texto.describe('Hasta 4.000 caracteres.'),
      importeCentimos: importe.describe(
        'Céntimos mayores que cero, como texto. Se omite si no tiene.',
      ),
      documentoId,
    },
    cuerpo: crearContratoSocioSchema,
    dto: contratoSocioDtoSchema,
    descripcion: `Anota un contrato con el socio único, pendiente de inscribir. ${ADMINISTRACION}`,
  },
  {
    nombre: 'decidir_contrato_socio_unico',
    ...cambio('libro-contratos'),
    entrada: {
      id,
      estado: texto.describe('inscrito { fecha } o anulado { motivo }.'),
      fecha: fecha.describe(
        'Día de la inscripción, solo al inscribir. El libro sigue ese orden.',
      ),
      motivo,
    },
    cuerpo: decidirContratoSocioSchema,
    dto: contratoSocioDtoSchema,
    versionDe: 'el contrato',
    descripcion: `Inscribe el contrato con el siguiente número de libro, o lo anula conservando su número. ${ADMINISTRACION}`,
  },
  {
    nombre: 'proponer_intereses_vinculados',
    ...alta('intereses'),
    entrada: {
      cuentaVinculadaId: texto.describe(
        'id (no código) de la cuenta en partes_vinculadas.',
      ),
      desde: fecha,
      hasta: fecha.describe('Del mismo ejercicio que desde y no futura.'),
      tipoPb: numero.describe('Tipo anual en puntos básicos: 500 es el 5 %.'),
      baseDias: numero.optional().describe('360 o 365; 365 por defecto.'),
      fundamento: motivo.describe('De dónde sale el tipo de mercado.'),
      retencionPb: numero.describe('En puntos básicos; 0 si no hay.'),
      cuentaGasto: texto.describe('Cuenta 662, si hay intereses en contra.'),
      cuentaIngreso: texto.describe('Cuenta 762, si hay intereses a favor.'),
    },
    cuerpo: proponerInteresesSchema,
    dto: interesVinculadoDtoSchema,
    descripcion: `Calcula los intereses de una cuenta corriente y propone su asiento, sin contabilizar. El tipo y la retención los da la asesoría: no los propongas tú. ${ADMINISTRACION}`,
  },
  {
    nombre: 'decidir_intereses_vinculados',
    ...cambio('intereses'),
    entrada: {
      id,
      estado: texto.describe('contabilizado, rechazado o anulado.'),
      motivo: motivoCorto.describe(
        'De 3 a 240 caracteres. Obligatorio al rechazar o anular.',
      ),
    },
    cuerpo: decidirInteresesSchema,
    dto: interesVinculadoDtoSchema,
    versionDe: 'la propuesta',
    descripcion:
      'Contabiliza con fecha del fin del periodo, rechaza o anula. No puede contabilizar quien lo propuso (403 SOD_CONFLICT); 409 INTEREST_STALE si la cuenta ha cambiado. La retención va a la 4751 y el borrador del modelo 123 no la recoge. La decisión es de una persona. Requiere dirección.',
  },
];

/** Fase 60: operaciones vinculadas y socio único. */
export const registrarVinculadas = (server: McpServer) =>
  registrarTabla(server, UNIDADES, consultas, escrituras);
