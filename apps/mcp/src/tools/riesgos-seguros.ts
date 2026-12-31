import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import {
  accionRiesgoDtoSchema,
  accionRiesgoSchema,
  actualizarControlSchema,
  actualizarDependenciaSchema,
  actualizarRiesgoSchema,
  alertasRiesgosDtoSchema,
  cerrarAccionSchema,
  coberturaSeguroDtoSchema,
  coberturaSeguroSchema,
  continuidadDtoSchema,
  controlDtoSchema,
  controlSchema,
  controlesDtoSchema,
  dependenciaDtoSchema,
  dependenciaSchema,
  evaluacionRiesgoDtoSchema,
  evaluacionRiesgoSchema,
  fechaRiesgosQuerySchema,
  informeRiesgosDetalleDtoSchema,
  informeRiesgosDtoSchema,
  informeRiesgosSchema,
  informesRiesgosDtoSchema,
  mapaRiesgosDtoSchema,
  materializacionDtoSchema,
  materializacionSchema,
  motivoRiesgoSchema,
  plantillaRiesgosDtoSchema,
  plantillaRiesgosSchema,
  pruebaControlDtoSchema,
  pruebaControlSchema,
  pruebasControlDtoSchema,
  requisitoCreadoDtoSchema,
  requisitoSeguroDtoSchema,
  requisitoSeguroSchema,
  responsablesRiesgosDtoSchema,
  riesgoDtoSchema,
  riesgoFichaDtoSchema,
  riesgoSchema,
  seguimientoSiniestroSchema,
  segurosDtoSchema,
  segurosObraDtoSchema,
  siniestroDtoSchema,
  siniestroSchema,
} from '@erp/shared';
import { query } from '../api';
import { registrarTabla, type Consulta, type Escritura } from './tabla';

// Los tipos erróneos llegan al contrato estricto de @erp/shared (errorCode).
const texto = z.string().catch('').optional();
const numero = z.number().catch(-1).optional();
const uuid = (v: unknown) => z.string().uuid().parse(v);

const conFecha = (ruta: string) => (q: unknown) =>
  `${ruta}${query(fechaRiesgosQuerySchema.parse(q))}`;
/** Consulta de un registro por su id, con fecha opcional. */
const porId = (campo: string, ruta: (id: string) => string) => (q: unknown) => {
  const { [campo]: id, ...resto } = q as Record<string, unknown>;
  return conFecha(ruta(uuid(id)))(resto);
};
const TIPOS =
  'responsabilidad_civil, todo_riesgo_construccion, decenal, flota, accidentes o administradores';

const consultas: Consulta[] = [
  {
    nombre: 'mapa_riesgos',
    entrada: { fecha: texto },
    ruta: conFecha('/riesgos'),
    dto: mapaRiesgosDtoSchema,
    descripcion:
      'Registro de riesgos con dueño, riesgo inherente y residual, controles, plan de acción y pólizas que lo cubren. El jefe de obra ve solo los de sus obras.',
  },
  {
    nombre: 'ficha_riesgo',
    entrada: { riesgoId: texto, fecha: texto },
    ruta: porId('riesgoId', (id) => `/riesgos/${id}`),
    dto: riesgoFichaDtoSchema,
    descripcion:
      'Un riesgo con su versión, el historial de evaluaciones y las veces que se ha materializado.',
  },
  {
    nombre: 'responsables_riesgos',
    entrada: {},
    ruta: () => '/riesgos/responsables',
    dto: responsablesRiesgosDtoSchema,
    descripcion:
      'Personas que pueden ser responsables de riesgos, controles, acciones y dependencias, con su id.',
  },
  {
    nombre: 'alertas_riesgos',
    entrada: { fecha: texto },
    ruta: conFecha('/riesgos/alertas'),
    dto: alertasRiesgosDtoSchema,
    descripcion:
      'Alertas: obra en curso sin el seguro exigido (28), póliza que vence en 30 días (29), control sin probar en su plazo (30) y riesgo alto sin plan. Cuenta también lo que no se puede juzgar: riesgos sin evaluar y obras sin exigencias registradas.',
  },
  {
    nombre: 'controles_internos',
    entrada: { fecha: texto },
    ruta: conFecha('/controles'),
    dto: controlesDtoSchema,
    descripcion:
      'Controles clave con su última prueba, plazo y situación, y la matriz de segregación de funciones. Solo mitiga el control eficaz y en plazo.',
  },
  {
    nombre: 'pruebas_control',
    entrada: { controlId: texto, fecha: texto },
    ruta: porId('controlId', (id) => `/controles/${id}/pruebas`),
    dto: pruebasControlDtoSchema,
    descripcion: 'Un control con su versión y todas sus pruebas y evidencias.',
  },
  {
    nombre: 'seguros_empresa',
    entrada: { fecha: texto },
    ruta: conFecha('/seguros'),
    dto: segurosDtoSchema,
    descripcion:
      'Inventario de pólizas con coberturas, sumas aseguradas, franquicias, prima pendiente de consumir y siniestros.',
  },
  {
    nombre: 'seguros_obra',
    entrada: { obraId: texto, fecha: texto },
    ruta: porId('obraId', (id) => `/obras/${id}/seguros`),
    dto: segurosObraDtoSchema,
    descripcion:
      'Seguros que exige el contrato de una obra y si están cubiertos. Cada uno pide una sola cobertura que llegue al mínimo; no se suman pólizas.',
  },
  {
    nombre: 'continuidad_negocio',
    entrada: {},
    ruta: () => '/continuidad',
    dto: continuidadDtoSchema,
    descripcion:
      'Dependencias críticas (proveedores, personas y sistemas) con su plan, responsable y próxima revisión.',
  },
  {
    nombre: 'informes_riesgos',
    entrada: {},
    ruta: () => '/riesgos/informes',
    dto: informesRiesgosDtoSchema,
    descripcion: 'Informes trimestrales de riesgos emitidos, con su edición.',
  },
  {
    nombre: 'informe_riesgos',
    entrada: { informeId: texto },
    ruta: (q) =>
      `/riesgos/informes/${uuid((q as Record<string, unknown>).informeId)}`,
    dto: informeRiesgosDetalleDtoSchema,
    descripcion:
      'Contenido de un informe trimestral tal como se emitió. `integro` es falso si su huella no coincide.',
  },
];

/** Baja o cierre con motivo: mismo cuerpo y misma versión obligatoria. */
const conMotivo = (
  nombre: string,
  campo: string,
  ruta: (v: Record<string, unknown>) => string,
  dto: z.ZodTypeAny,
  versionDe: string,
  descripcion: string,
): Escritura => ({
  nombre,
  metodo: 'POST',
  enRuta: [campo],
  ruta,
  entrada: { [campo]: texto, motivo: texto },
  cuerpo: motivoRiesgoSchema,
  dto,
  versionDe,
  descripcion: `${descripcion} Motivo de 10 caracteres o más. Leer primero su versión.`,
});

const datosRiesgo = {
  titulo: texto,
  descripcion: texto,
  responsableId: texto,
  alertas: z.array(z.number()).catch([-1]).optional(),
  seguros: z.array(z.string().catch('')).catch(['']).optional(),
};
const datosDependencia = {
  criticidad: numero,
  plan: texto,
  responsableId: texto,
  fechaRevision: texto,
};
const escrituras: Escritura[] = [
  {
    nombre: 'cargar_riesgos_informe',
    metodo: 'POST',
    enRuta: [],
    ruta: () => '/riesgos/plantilla',
    entrada: { responsableId: texto, responsableControlesId: texto },
    cuerpo: plantillaRiesgosSchema,
    dto: plantillaRiesgosDtoSchema,
    descripcion:
      'Carga los nueve riesgos del informe con dueño, alerta y control. No toca los que ya existen y los deja sin evaluar. Requiere dirección.',
  },
  {
    nombre: 'registrar_riesgo',
    metodo: 'POST',
    enRuta: [],
    ruta: () => '/riesgos',
    entrada: {
      codigo: texto,
      ambito: texto,
      obraId: texto,
      proceso: texto,
      categoria: texto,
      ...datosRiesgo,
    },
    cuerpo: riesgoSchema,
    dto: riesgoDtoSchema,
    descripcion: `Registra un riesgo de empresa, obra (con obraId) o proceso (con proceso). Categoría: financiero, fiscal, legal, operativo, obra, proveedor, cliente o tecnologico. Seguros: ${TIPOS}. Requiere administración.`,
  },
  {
    nombre: 'actualizar_riesgo',
    metodo: 'PUT',
    enRuta: ['riesgoId'],
    ruta: (v) => `/riesgos/${uuid(v.riesgoId)}`,
    entrada: { riesgoId: texto, ...datosRiesgo },
    cuerpo: actualizarRiesgoSchema,
    dto: riesgoDtoSchema,
    versionDe: 'el riesgo',
    descripcion:
      'Sustituye título, descripción, responsable, alertas y seguros de un riesgo abierto: lo que se omita en alertas o seguros queda vacío. Leer primero su versión. Requiere administración.',
  },
  conMotivo(
    'cerrar_riesgo',
    'riesgoId',
    (v) => `/riesgos/${uuid(v.riesgoId)}/cerrar`,
    riesgoDtoSchema,
    'el riesgo',
    'Cierra un riesgo sin acciones pendientes ni controles activos; no se reabre. Requiere dirección.',
  ),
  {
    nombre: 'evaluar_riesgo',
    metodo: 'POST',
    enRuta: ['riesgoId'],
    ruta: (v) => `/riesgos/${uuid(v.riesgoId)}/evaluaciones`,
    entrada: {
      riesgoId: texto,
      fecha: texto,
      probabilidad: numero,
      impacto: numero,
      justificacion: texto,
    },
    cuerpo: evaluacionRiesgoSchema,
    dto: evaluacionRiesgoDtoSchema,
    descripcion:
      'Evalúa un riesgo con probabilidad e impacto de 1 a 5. El residual lo calcula el ERP con los controles probados. La puntuación es una decisión humana y no se puede cambiar. Requiere administración.',
  },
  {
    nombre: 'crear_accion_riesgo',
    metodo: 'POST',
    enRuta: ['riesgoId'],
    ruta: (v) => `/riesgos/${uuid(v.riesgoId)}/acciones`,
    entrada: {
      riesgoId: texto,
      descripcion: texto,
      responsableId: texto,
      fechaLimite: texto,
    },
    cuerpo: accionRiesgoSchema,
    dto: accionRiesgoDtoSchema,
    descripcion:
      'Añade una acción al plan de un riesgo, con responsable y fecha límite. Requiere administración.',
  },
  {
    nombre: 'cerrar_accion_riesgo',
    metodo: 'POST',
    enRuta: ['accionId'],
    ruta: (v) => `/riesgos/acciones/${uuid(v.accionId)}/cerrar`,
    entrada: { accionId: texto, estado: texto, resultado: texto },
    cuerpo: cerrarAccionSchema,
    dto: accionRiesgoDtoSchema,
    versionDe: 'la acción',
    descripcion:
      'Termina una acción como hecha o cancelada, con su resultado (10 caracteres o más). Leer primero su versión. Requiere administración.',
  },
  {
    nombre: 'registrar_materializacion',
    metodo: 'POST',
    enRuta: ['riesgoId'],
    ruta: (v) => `/riesgos/${uuid(v.riesgoId)}/materializaciones`,
    entrada: {
      riesgoId: texto,
      fecha: texto,
      alerta: numero,
      impactoCentimos: texto,
      descripcion: texto,
    },
    cuerpo: materializacionSchema,
    dto: materializacionDtoSchema,
    descripcion:
      'Registra que un riesgo ha ocurrido y su impacto en céntimos. No se puede cambiar. También el jefe de obra, en los riesgos de sus obras.',
  },
  {
    nombre: 'emitir_informe_riesgos',
    metodo: 'POST',
    enRuta: [],
    ruta: () => '/riesgos/informes',
    entrada: { ejercicio: numero, trimestre: numero, comentarios: texto },
    cuerpo: informeRiesgosSchema,
    dto: informeRiesgosDtoSchema,
    descripcion:
      'Emite el informe trimestral con la situación de hoy y lo ocurrido en el trimestre. Es inmutable: repetirlo crea otra edición. Requiere dirección.',
  },
  {
    nombre: 'crear_control',
    metodo: 'POST',
    enRuta: [],
    ruta: () => '/controles',
    entrada: {
      riesgoId: texto,
      codigo: texto,
      nombre: texto,
      descripcion: texto,
      responsableId: texto,
      frecuencia: texto,
      mitigacionPb: numero,
      fechaInicio: texto,
    },
    cuerpo: controlSchema,
    dto: controlDtoSchema,
    descripcion:
      'Crea un control clave de un riesgo. Frecuencia mensual, trimestral, semestral o anual; mitigación en puntos básicos (5000 = 50 %), hasta 9000. Requiere administración.',
  },
  {
    nombre: 'actualizar_control',
    metodo: 'PUT',
    enRuta: ['controlId'],
    ruta: (v) => `/controles/${uuid(v.controlId)}`,
    entrada: {
      controlId: texto,
      nombre: texto,
      descripcion: texto,
      responsableId: texto,
    },
    cuerpo: actualizarControlSchema,
    dto: controlDtoSchema,
    versionDe: 'el control',
    descripcion:
      'Cambia nombre, descripción y responsable de un control. Si el nuevo responsable fue quien lo probó, esa prueba deja de contar. Leer primero su versión. Requiere administración.',
  },
  conMotivo(
    'dar_baja_control',
    'controlId',
    (v) => `/controles/${uuid(v.controlId)}/baja`,
    controlDtoSchema,
    'el control',
    'Da de baja un control y conserva sus pruebas. Requiere dirección.',
  ),
  {
    nombre: 'probar_control',
    metodo: 'POST',
    enRuta: ['controlId'],
    ruta: (v) => `/controles/${uuid(v.controlId)}/pruebas`,
    entrada: {
      controlId: texto,
      fecha: texto,
      resultado: texto,
      evidencia: texto,
      documentoId: texto,
    },
    cuerpo: pruebaControlSchema,
    dto: pruebaControlDtoSchema,
    descripcion:
      'Guarda la prueba de un control (eficaz o ineficaz) con su evidencia. La hace alguien distinto de su responsable (SOD_CONFLICT). No se puede cambiar. Requiere administración.',
  },
  {
    nombre: 'registrar_cobertura_seguro',
    metodo: 'POST',
    enRuta: [],
    ruta: () => '/seguros',
    entrada: {
      polizaId: texto,
      tipo: texto,
      obraId: texto,
      sumaCentimos: texto,
      franquiciaCentimos: texto,
    },
    cuerpo: coberturaSeguroSchema,
    dto: coberturaSeguroDtoSchema,
    descripcion: `Añade una cobertura a una póliza ya registrada (Fase 56). Tipo: ${TIPOS}. Sin obraId vale para todas las obras. Requiere administración.`,
  },
  conMotivo(
    'dar_baja_cobertura_seguro',
    'coberturaId',
    (v) => `/seguros/coberturas/${uuid(v.coberturaId)}/baja`,
    coberturaSeguroDtoSchema,
    'la cobertura',
    'Da de baja una cobertura; una obra en curso puede quedar sin el seguro exigido. Requiere administración.',
  ),
  {
    nombre: 'abrir_siniestro',
    metodo: 'POST',
    enRuta: [],
    ruta: () => '/seguros/siniestros',
    entrada: {
      coberturaId: texto,
      obraId: texto,
      referencia: texto,
      fechaSiniestro: texto,
      fechaParte: texto,
      descripcion: texto,
      reclamadoCentimos: texto,
    },
    cuerpo: siniestroSchema,
    dto: siniestroDtoSchema,
    descripcion:
      'Abre un siniestro contra una cobertura, dentro de su vigencia. Requiere administración.',
  },
  {
    nombre: 'seguir_siniestro',
    metodo: 'POST',
    enRuta: ['siniestroId'],
    ruta: (v) => `/seguros/siniestros/${uuid(v.siniestroId)}/seguimiento`,
    entrada: {
      siniestroId: texto,
      estado: texto,
      nota: texto,
      indemnizacionCentimos: texto,
    },
    cuerpo: seguimientoSiniestroSchema,
    dto: siniestroDtoSchema,
    versionDe: 'el siniestro',
    descripcion:
      'Anota el avance de un siniestro: en_tramite, cerrado (con indemnización) o rechazado. Cerrado y rechazado son definitivos. Leer primero su versión. Requiere administración.',
  },
  {
    nombre: 'exigir_seguro_obra',
    metodo: 'POST',
    enRuta: ['obraId'],
    ruta: (v) => `/obras/${uuid(v.obraId)}/seguros`,
    entrada: {
      obraId: texto,
      tipo: texto,
      minimoCentimos: texto,
      origen: texto,
    },
    cuerpo: requisitoSeguroSchema,
    dto: requisitoCreadoDtoSchema,
    descripcion: `Registra un seguro que exige el contrato de la obra, con su mínimo y su cláusula. Sin él la obra no puede pasar a en curso. Tipo: ${TIPOS}. Requiere administración.`,
  },
  {
    ...conMotivo(
      'quitar_seguro_obra',
      'requisitoId',
      (v) => `/obras/${uuid(v.obraId)}/seguros/${uuid(v.requisitoId)}/baja`,
      requisitoSeguroDtoSchema,
      'el requisito',
      'Quita un seguro exigido a una obra. Requiere dirección.',
    ),
    enRuta: ['obraId', 'requisitoId'],
    entrada: { obraId: texto, requisitoId: texto, motivo: texto },
  },
  {
    nombre: 'registrar_dependencia_critica',
    metodo: 'POST',
    enRuta: [],
    ruta: () => '/continuidad',
    entrada: {
      tipo: texto,
      nombre: texto,
      proveedorId: texto,
      ...datosDependencia,
    },
    cuerpo: dependenciaSchema,
    dto: dependenciaDtoSchema,
    descripcion:
      'Registra una dependencia crítica (proveedor, persona o sistema) con criticidad de 1 a 5 y su plan. Requiere administración.',
  },
  {
    nombre: 'actualizar_dependencia_critica',
    metodo: 'PUT',
    enRuta: ['dependenciaId'],
    ruta: (v) => `/continuidad/${uuid(v.dependenciaId)}`,
    entrada: { dependenciaId: texto, ...datosDependencia },
    cuerpo: actualizarDependenciaSchema,
    dto: dependenciaDtoSchema,
    versionDe: 'la dependencia',
    descripcion:
      'Cambia criticidad, plan, responsable y revisión de una dependencia. Leer primero su versión. Requiere administración.',
  },
  conMotivo(
    'dar_baja_dependencia_critica',
    'dependenciaId',
    (v) => `/continuidad/${uuid(v.dependenciaId)}/baja`,
    dependenciaDtoSchema,
    'la dependencia',
    'Da de baja una dependencia crítica. Requiere dirección.',
  ),
];

export const registrarRiesgosSeguros = (server: McpServer) =>
  registrarTabla(
    server,
    'Importes en céntimos como texto; riesgo de 1 a 25; fecha AAAA-MM-DD, hoy si se omite.',
    consultas,
    escrituras,
  );
