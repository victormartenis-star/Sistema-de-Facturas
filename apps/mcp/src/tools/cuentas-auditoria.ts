import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import {
  SIGNATURE_ESTADOS,
  SIGNER_ESTADOS,
  TIPOS_CONFIRMACION,
  TIPOS_SOLICITUD_AUDITORIA,
  CODIGOS_NOTA,
  abrirCuentasSchema,
  accesoAuditorDtoSchema,
  accesosAuditorDtoSchema,
  ajusteAuditoriaDtoSchema,
  ajustesAuditoriaDtoSchema,
  aprobarCuentasSchema,
  avanzarConfirmacionSchema,
  codigoNotaSchema,
  confirmacionSaldoDtoSchema,
  confirmacionesSaldoDtoSchema,
  crearAccesoAuditorSchema,
  crearAjusteAuditoriaSchema,
  crearConfirmacionSchema,
  crearSolicitudAuditoriaSchema,
  cuentaAnualDtoSchema,
  cuentasFormuladasDtoSchema,
  deEjercicio64Schema,
  decidirAjusteAuditoriaSchema,
  depositarCuentasSchema,
  depositoCuentasDtoSchema,
  editarNotaSchema,
  ejercicio63Schema,
  ejerciciosAuditorDtoSchema,
  entregaAuditoriaDtoSchema,
  entregarSolicitudSchema,
  formularCuentasSchema,
  motivo64Schema,
  muestraAuditoriaDtoSchema,
  muestraAuditoriaQuerySchema,
  notaEditadaDtoSchema,
  resolverSolicitudSchema,
  solicitudAuditoriaDtoSchema,
  solicitudesAuditoriaDtoSchema,
  transicionLibroDtoSchema,
} from '@erp/shared';
import { z } from 'zod';
import { pedir, pedirVersionado, query } from '../api';
import { ejecutarConSalida, salidaConProblema } from '../comun';
import { idempotencia, leer } from './fiscal';

// Como en cumplimiento-legal: los tipos erróneos y las claves desconocidas
// llegan al contrato estricto de @erp/shared para responder con errorCode.
const texto = z.string().catch('').optional();
const numero = z.number().catch(-1);
const libre = z.unknown();
const ejercicio = numero.describe('Ejercicio de 2000 a 2099.');
const id = texto.describe('UUID del registro.');
const documentoId = texto.describe('UUID de un documento ya subido al ERP.');
const fecha = texto.describe('AAAA-MM-DD.');
const motivo = texto.describe('De 3 a 500 caracteres.');
const UNIDADES =
  'Importes en céntimos, como texto. Nulo es falta de dato, no un cero.';
const AUDITOR =
  'Requiere lectura de administración, o ser auditor externo con acceso a ese ejercicio (403 AUDIT_YEAR_FORBIDDEN si no lo tiene).';
const uuid = (v: unknown) => z.string().uuid().parse(v);
const soloEjercicio = (q: unknown) => deEjercicio64Schema.parse(q).ejercicio;
const soloId = (q: unknown) =>
  z.object({ id: z.string().uuid() }).strict().parse(q).id;
const sinDatos = (q: unknown) => void z.object({}).strict().parse(q);

const firmasDtoSchema = z.object({
  firmas: z.array(
    z.object({
      id: z.string().uuid(),
      entityId: z.string().uuid(),
      titulo: z.string(),
      estado: z.enum(SIGNATURE_ESTADOS),
      firmantes: z.array(
        z.object({ nombre: z.string(), estado: z.enum(SIGNER_ESTADOS) }),
      ),
    }),
  ),
});

const consultas: {
  nombre: string;
  entrada: z.ZodRawShape;
  ruta: (q: unknown) => string;
  dto: z.ZodTypeAny;
  adaptar?: (d: unknown) => unknown;
  descripcion: string;
}[] = [
  {
    nombre: 'cuentas_anuales_formuladas',
    entrada: { ejercicio },
    ruta: (q) => `/cuentas-anuales/${soloEjercicio(q)}`,
    dto: cuentasFormuladasDtoSchema,
    descripcion: `Ediciones de las cuentas anuales, borrador con sus notas, qué impide formular (impedimentos), avisos y lo formulado con su huella. integra indica que el contenido no ha cambiado; vigente, que su cierre sigue en vigor. El auditor solo ve lo formulado. ${AUDITOR}`,
  },
  {
    nombre: 'deposito_cuentas_anuales',
    entrada: { ejercicio },
    ruta: (q) => `/cuentas-anuales/${soloEjercicio(q)}/deposito`,
    dto: depositoCuentasDtoSchema,
    descripcion: `Contenido ordenado de las cuentas aprobadas para preparar el depósito. No es el fichero oficial del Registro Mercantil (formatoOficial: false) y no presenta nada. ${AUDITOR}`,
  },
  {
    nombre: 'transicion_libro_oficial',
    entrada: { ejercicio },
    ruta: (q) => `/cuentas-anuales/${soloEjercicio(q)}/transicion`,
    dto: transicionLibroDtoSchema,
    descripcion:
      'Condiciones para que el ERP pase a ser el libro oficial en ese ejercicio. cumple nulo es que todavía no se puede medir. Requiere lectura de administración.',
  },
  {
    nombre: 'firmas_cuentas_anuales',
    entrada: {},
    ruta: (q) => {
      sinDatos(q);
      return '/e-signature/requests?entityTipo=cuentas_anuales';
    },
    dto: firmasDtoSchema,
    adaptar: (firmas) => ({ firmas }),
    descripcion:
      'Solicitudes de firma de los administradores. entityId es la edición de las cuentas. Firmar lo hace cada persona en la pantalla.',
  },
  {
    nombre: 'ejercicios_auditor',
    entrada: {},
    ruta: (q) => {
      sinDatos(q);
      return '/auditoria-externa/ejercicios';
    },
    dto: ejerciciosAuditorDtoSchema,
    descripcion:
      'Ejercicios concedidos al auditor externo que pregunta. Vacío para el resto de usuarios.',
  },
  {
    nombre: 'solicitudes_auditoria',
    entrada: { ejercicio },
    ruta: (q) =>
      `/auditoria-externa/solicitudes${query({ ejercicio: soloEjercicio(q) })}`,
    dto: solicitudesAuditoriaDtoSchema,
    descripcion: `Lista de lo que pide el auditor (PBC), con vencimiento, responsable y estado. ${AUDITOR}`,
  },
  {
    nombre: 'entrega_solicitud_auditoria',
    entrada: { id },
    ruta: (q) => `/auditoria-externa/solicitudes/${soloId(q)}/entrega`,
    dto: entregaAuditoriaDtoSchema,
    descripcion: `Extracto congelado que se entregó al auditor y si sigue íntegro. contenido nulo si se entregó un documento. ${AUDITOR}`,
  },
  {
    nombre: 'muestra_auditoria',
    entrada: {
      ejercicio,
      poblacion: texto.describe('facturas_venta, facturas_compra o asientos.'),
      tamano: numero.describe('De 1 a 500.'),
      semilla: texto.describe('Hasta 64 caracteres.'),
    },
    ruta: (q) =>
      `/auditoria-externa/muestra${query(muestraAuditoriaQuerySchema.parse(q))}`,
    dto: muestraAuditoriaDtoSchema,
    descripcion: `Muestra reproducible: la misma semilla sobre la misma población da los mismos elementos. Si cambia huellaPoblacion, la muestra ya no es comparable. ${AUDITOR}`,
  },
  {
    nombre: 'confirmaciones_saldo',
    entrada: { ejercicio },
    ruta: (q) =>
      `/auditoria-externa/confirmaciones${query({ ejercicio: soloEjercicio(q) })}`,
    dto: confirmacionesSaldoDtoSchema,
    descripcion: `Circularización: saldo en libros, saldo confirmado, diferencia sin explicar y carta de cada tercero. ${AUDITOR}`,
  },
  {
    nombre: 'ajustes_auditoria',
    entrada: { ejercicio },
    ruta: (q) =>
      `/auditoria-externa/ajustes${query({ ejercicio: soloEjercicio(q) })}`,
    dto: ajustesAuditoriaDtoSchema,
    descripcion: `Ajustes y reclasificaciones propuestos por la auditoría, con su efecto en el resultado. ${AUDITOR}`,
  },
  {
    nombre: 'accesos_auditor',
    entrada: {},
    ruta: (q) => {
      sinDatos(q);
      return '/auditoria-externa/accesos';
    },
    dto: accesosAuditorDtoSchema,
    descripcion:
      'Ejercicios concedidos a cada auditor externo y hasta cuándo. Requiere dirección.',
  },
];

const deAnio = (v: Record<string, unknown>) =>
  `/cuentas-anuales/${ejercicio63Schema.parse(v.ejercicio)}`;
const deId = (que: string, fin = '') => ({
  enRuta: ['id'],
  ruta: (v: Record<string, unknown>) =>
    `/auditoria-externa/${que}/${uuid(v.id)}${fin}`,
});

const escrituras: {
  nombre: string;
  metodo: 'POST' | 'PUT' | 'PATCH';
  /** Datos que van en la ruta y no en el cuerpo. */
  enRuta: string[];
  ruta: (v: Record<string, unknown>) => string;
  entrada: z.ZodRawShape;
  cuerpo: z.ZodTypeAny;
  dto: z.ZodTypeAny;
  /** De qué es la versión; sin él, es un alta. */
  versionDe?: string;
  descripcion: string;
}[] = [
  {
    nombre: 'abrir_borrador_cuentas',
    metodo: 'POST',
    enRuta: ['ejercicio'],
    ruta: deAnio,
    entrada: {
      ejercicio,
      modelo: texto.describe('normal o abreviado.'),
      motivo: motivo.describe(
        'Obligatorio si el modelo no es el que proponen los umbrales.',
      ),
    },
    cuerpo: abrirCuentasSchema,
    dto: cuentaAnualDtoSchema,
    descripcion:
      'Abre un borrador de las cuentas anuales con los textos de la última edición formulada. Requiere administración.',
  },
  {
    nombre: 'editar_nota_memoria',
    metodo: 'PUT',
    enRuta: ['ejercicio', 'codigo'],
    ruta: (v) => `${deAnio(v)}/notas/${codigoNotaSchema.parse(v.codigo)}`,
    entrada: {
      ejercicio,
      codigo: texto.describe(CODIGOS_NOTA.join(', ')),
      texto: libre.describe('Texto completo de la nota, hasta 20.000.'),
    },
    cuerpo: editarNotaSchema,
    dto: notaEditadaDtoSchema,
    versionDe: 'la nota',
    descripcion:
      'Sustituye el texto de una nota del borrador. La versión es la de la nota. Las cifras las pone el ERP: no las escribas en el texto. Cambia también la versión de las cuentas (versionCuentas). Requiere administración.',
  },
  {
    nombre: 'descartar_borrador_cuentas',
    metodo: 'POST',
    enRuta: ['ejercicio'],
    ruta: (v) => `${deAnio(v)}/descartar`,
    entrada: { ejercicio, motivo },
    cuerpo: motivo64Schema,
    dto: cuentaAnualDtoSchema,
    versionDe: 'las cuentas anuales',
    descripcion: 'Descarta el borrador. Requiere administración.',
  },
  {
    nombre: 'formular_cuentas_anuales',
    metodo: 'POST',
    enRuta: ['ejercicio'],
    ruta: (v) => `${deAnio(v)}/formular`,
    entrada: { ejercicio, fecha },
    cuerpo: formularCuentasSchema,
    dto: cuentaAnualDtoSchema,
    versionDe: 'las cuentas anuales',
    descripcion:
      'Congela el borrador con su huella SHA-256; no se puede deshacer. 409 ANNUAL_ACCOUNTS_NOT_READY si hay impedimentos. La decisión es de una persona. Requiere dirección.',
  },
  {
    nombre: 'aprobar_cuentas_anuales',
    metodo: 'POST',
    enRuta: ['ejercicio'],
    ruta: (v) => `${deAnio(v)}/aprobar`,
    entrada: {
      ejercicio,
      fecha,
      documentoId: documentoId.describe(
        'Decisión del socio único o acta de la junta, ya subida al ERP.',
      ),
      firmaId: texto.describe(
        'Solicitud completada de firmas_cuentas_anuales, de esta edición.',
      ),
    },
    cuerpo: aprobarCuentasSchema,
    dto: cuentaAnualDtoSchema,
    versionDe: 'las cuentas anuales',
    descripcion:
      'Registra la aprobación de las cuentas. No puede hacerlo quien las formuló (403 SOD_CONFLICT) y después el ejercicio ya no se reabre. Requiere dirección.',
  },
  {
    nombre: 'registrar_deposito_cuentas',
    metodo: 'POST',
    enRuta: ['ejercicio'],
    ruta: (v) => `${deAnio(v)}/depositar`,
    entrada: {
      ejercicio,
      fecha,
      documentoId: documentoId.describe('Justificante, ya subido al ERP.'),
      referencia: texto,
    },
    cuerpo: depositarCuentasSchema,
    dto: cuentaAnualDtoSchema,
    versionDe: 'las cuentas anuales',
    descripcion:
      'Anota un depósito ya hecho en el Registro Mercantil, con su justificante. No presenta nada. Requiere administración.',
  },
  {
    nombre: 'crear_solicitud_auditoria',
    metodo: 'POST',
    enRuta: [],
    ruta: () => '/auditoria-externa/solicitudes',
    entrada: {
      ejercicio,
      tipo: texto.describe(TIPOS_SOLICITUD_AUDITORIA.join(', ')),
      descripcion: texto,
      vencimiento: fecha,
      responsableId: libre.describe('UUID de un usuario, o nulo.'),
    },
    cuerpo: crearSolicitudAuditoriaSchema,
    dto: solicitudAuditoriaDtoSchema,
    descripcion:
      'Anota algo que pide el auditor, con su vencimiento. Requiere administración.',
  },
  {
    nombre: 'entregar_solicitud_auditoria',
    metodo: 'POST',
    ...deId('solicitudes', '/entregar'),
    entrada: {
      id,
      documentoId: documentoId.describe(
        'Sin él se entrega el extracto que genera el ERP. Obligatorio en el tipo otro.',
      ),
    },
    cuerpo: entregarSolicitudSchema,
    dto: solicitudAuditoriaDtoSchema,
    versionDe: 'la solicitud',
    descripcion:
      'Entrega al auditor el extracto del ERP, congelado con su huella, o un documento. Requiere administración.',
  },
  {
    nombre: 'resolver_solicitud_auditoria',
    metodo: 'PATCH',
    ...deId('solicitudes'),
    entrada: {
      id,
      estado: texto.describe('aceptada, devuelta o anulada.'),
      motivo: motivo.describe('Obligatorio salvo al aceptar.'),
    },
    cuerpo: resolverSolicitudSchema,
    dto: solicitudAuditoriaDtoSchema,
    versionDe: 'la solicitud',
    descripcion:
      'Anota la respuesta del auditor a una entrega, o anula la solicitud. Requiere administración.',
  },
  {
    nombre: 'crear_confirmacion_saldo',
    metodo: 'POST',
    enRuta: [],
    ruta: () => '/auditoria-externa/confirmaciones',
    entrada: {
      ejercicio,
      tipo: texto.describe(TIPOS_CONFIRMACION.join(', ')),
      terceroId: texto.describe('UUID del contacto, salvo para un banco.'),
      cuentaBancariaId: texto.describe(
        'UUID de la cuenta, solo para un banco.',
      ),
    },
    cuerpo: crearConfirmacionSchema,
    dto: confirmacionSaldoDtoSchema,
    descripcion: `Prepara la carta de confirmación con el saldo en libros a 31 de diciembre. No la envía. ${UNIDADES} Requiere administración.`,
  },
  {
    nombre: 'avanzar_confirmacion_saldo',
    metodo: 'PATCH',
    ...deId('confirmaciones'),
    entrada: {
      id,
      accion: texto.describe(
        'enviar { fecha }, responder { fecha, documentoId, confirmadoCentimos }, conciliar { partidas }, sin_respuesta { motivo } o anular { motivo }. Solo los datos de su acción.',
      ),
      fecha,
      documentoId,
      confirmadoCentimos: libre.describe(
        'Saldo confirmado en céntimos, como texto. Nulo si responde un abogado.',
      ),
      partidas: libre.describe(
        'Lista de { concepto, importeCentimos } que explica toda la diferencia (confirmado menos libros).',
      ),
      motivo,
    },
    cuerpo: avanzarConfirmacionSchema,
    dto: confirmacionSaldoDtoSchema,
    versionDe: 'la confirmación',
    descripcion: `Anota el envío, la respuesta o la conciliación de una confirmación. No envía nada. ${UNIDADES} Requiere administración.`,
  },
  {
    nombre: 'proponer_ajuste_auditoria',
    metodo: 'POST',
    enRuta: [],
    ruta: () => '/auditoria-externa/ajustes',
    entrada: {
      ejercicio,
      tipo: texto.describe(
        'ajuste o reclasificacion; esta no cambia el resultado.',
      ),
      descripcion: texto,
      referencia: texto,
      lineas: libre.describe(
        'Lista de { cuenta, debeCentimos, haberCentimos, obraId? }, cuadrada. Un importe por apunte; el otro, "0".',
      ),
    },
    cuerpo: crearAjusteAuditoriaSchema,
    dto: ajusteAuditoriaDtoSchema,
    descripcion: `Registra un ajuste propuesto por la auditoría. No lo contabiliza. ${UNIDADES} Requiere administración.`,
  },
  {
    nombre: 'decidir_ajuste_auditoria',
    metodo: 'PATCH',
    ...deId('ajustes'),
    entrada: {
      id,
      estado: texto.describe('aceptado, contabilizado, rechazado o anulado.'),
      motivo: texto.describe(
        'De 3 a 240 caracteres. Obligatorio al rechazar o anular.',
      ),
    },
    cuerpo: decidirAjusteAuditoriaSchema,
    dto: ajusteAuditoriaDtoSchema,
    versionDe: 'el ajuste',
    descripcion:
      'Acepta, contabiliza a 31 de diciembre, rechaza o anula un ajuste. No puede aceptarlo quien lo propuso (403 SOD_CONFLICT). La decisión es de una persona. Requiere dirección.',
  },
  {
    nombre: 'dar_acceso_auditor',
    metodo: 'POST',
    enRuta: [],
    ruta: () => '/auditoria-externa/accesos',
    entrada: {
      usuarioId: texto.describe('UUID de un usuario con el rol auditor.'),
      ejercicio,
      hasta: fecha,
    },
    cuerpo: crearAccesoAuditorSchema,
    dto: accesoAuditorDtoSchema,
    descripcion:
      'Da acceso de lectura a un ejercicio a un auditor externo, hasta una fecha. Requiere dirección.',
  },
  {
    nombre: 'revocar_acceso_auditor',
    metodo: 'POST',
    ...deId('accesos', '/revocar'),
    entrada: { id, motivo },
    cuerpo: motivo64Schema,
    dto: accesoAuditorDtoSchema,
    versionDe: 'el acceso',
    descripcion: 'Retira el acceso de un auditor externo. Requiere dirección.',
  },
];

/** Fase 64: cuentas anuales formuladas y soporte a la auditoría externa. */
export function registrarCuentasAuditoria(server: McpServer) {
  for (const c of consultas)
    server.registerTool(
      c.nombre,
      {
        description: `${c.descripcion} ${UNIDADES}`,
        inputSchema: z.object(c.entrada).passthrough(),
        outputSchema: salidaConProblema(c.dto),
        annotations: { readOnlyHint: true },
      },
      async (filtros) =>
        ejecutarConSalida(async () => {
          const datos = await pedir(c.ruta(filtros));
          return leer(
            (d) => c.dto.parse(c.adaptar ? c.adaptar(d) : d) as unknown,
            datos,
          );
        }),
    );

  for (const e of escrituras)
    server.registerTool(
      e.nombre,
      {
        description: e.descripcion,
        inputSchema: z
          .object({
            ...e.entrada,
            ...(e.versionDe && {
              version: numero.describe('Versión leída, entero positivo.'),
            }),
            clave: texto.describe(
              'Idempotency-Key. Repetir la misma en los reintentos de una petición; caduca a las 24 horas.',
            ),
          })
          .passthrough(),
        outputSchema: salidaConProblema(e.dto),
        annotations: { readOnlyHint: false },
      },
      async ({ clave, ...args }) =>
        ejecutarConSalida(async () => {
          const ruta = e.ruta(args);
          const { version, ...resto } = args as Record<string, unknown>;
          const datos = Object.fromEntries(
            Object.entries(e.versionDe ? resto : args).filter(
              ([k]) => !e.enRuta.includes(k),
            ),
          );
          const init = {
            method: e.metodo,
            body: JSON.stringify(e.cuerpo.parse(datos)),
            headers: idempotencia(clave),
          };
          return leer(
            (d) => e.dto.parse(d) as unknown,
            e.versionDe
              ? await pedirVersionado(
                  ruta,
                  init,
                  async () => version as number,
                  e.versionDe,
                )
              : await pedir(ruta, init),
          );
        }),
    );
}
