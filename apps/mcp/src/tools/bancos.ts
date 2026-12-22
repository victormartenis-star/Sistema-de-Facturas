import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import {
  actualizarPosicionSchema,
  alertasBancosDtoSchema,
  cancelarPosicionSchema,
  cierreFinancieroDtoSchema,
  cierreFinancieroSchema,
  colocacionDtoSchema,
  colocacionSchema,
  colocacionesDtoSchema,
  colocacionesQuerySchema,
  conciliacionCirbeDtoSchema,
  covenantDtoSchema,
  covenantHistorialDtoSchema,
  covenantSchema,
  covenantsDtoSchema,
  evaluacionCovenantsDtoSchema,
  evaluarCovenantsSchema,
  excedentesDtoSchema,
  excedentesQuerySchema,
  fechaBancosQuerySchema,
  importarCirbeSchema,
  informesCirbeDtoSchema,
  liquidarColocacionSchema,
  motivoBancosSchema,
  packBancarioDtoSchema,
  poolBancarioDtoSchema,
  posicionBancariaDtoSchema,
  posicionBancariaSchema,
  posicionDetalleDtoSchema,
  proyeccionCovenantsDtoSchema,
} from '@erp/shared';
import { query } from '../api';
import { registrarTabla, type Consulta, type Escritura } from './tabla';

// Los tipos erróneos llegan al contrato estricto de @erp/shared (errorCode).
const texto = z.string().catch('').optional();
const numero = z.number().catch(-1).optional();
const uuid = (v: unknown) => z.string().uuid().parse(v);

/** El contenido estructurado de MCP es un objeto: las listas van en items. */
const enLista = (d: unknown) => ({ items: d });
const conFecha = (ruta: string) => (q: unknown) =>
  `${ruta}${query(fechaBancosQuerySchema.parse(q))}`;

const consultas: Consulta[] = [
  {
    nombre: 'pool_bancario',
    entrada: { fecha: texto },
    ruta: conFecha('/bancos/pool'),
    dto: poolBancarioDtoSchema,
    descripcion:
      'Pool bancario por entidad: cuentas, pólizas, préstamos, leasing, avales, confirming, factoring y descuento, con límite, dispuesto, disponible, corto y largo plazo, coste efectivo y cuadre con el mayor.',
  },
  {
    nombre: 'posicion_bancaria',
    entrada: { posicionId: texto, fecha: texto },
    ruta: (q) => {
      const { posicionId, ...resto } = q as Record<string, unknown>;
      return conFecha(`/bancos/posiciones/${uuid(posicionId)}`)(resto);
    },
    dto: posicionDetalleDtoSchema,
    descripcion:
      'Detalle y versión de una posición registrada. En un préstamo, su cuadro de amortización con el reparto entre corto y largo plazo y los intereses devengados.',
  },
  {
    nombre: 'covenants_bancarios',
    entrada: {},
    ruta: () => '/bancos/covenants',
    dto: z.object({ items: covenantsDtoSchema }),
    adaptar: enLista,
    descripcion:
      'Covenants con su última prueba, holgura, versión y meses cerrados sin evaluar. Umbral y valor en puntos básicos del cociente (30000 = 3,00 veces); en fondos_propios, en céntimos.',
  },
  {
    nombre: 'historial_covenant',
    entrada: { covenantId: texto },
    ruta: (q) =>
      `/bancos/covenants/${uuid((q as Record<string, unknown>).covenantId)}`,
    dto: covenantHistorialDtoSchema,
    descripcion: 'Todas las pruebas de un covenant, de la última a la primera.',
  },
  {
    nombre: 'proyeccion_covenants',
    entrada: {},
    ruta: () => '/bancos/covenants/proyeccion',
    dto: proyeccionCovenantsDtoSchema,
    descripcion:
      'Covenants proyectados mes a mes con el plan financiero aprobado; sin plan, plan es nulo.',
  },
  {
    nombre: 'informes_cirbe',
    entrada: {},
    ruta: () => '/bancos/cirbe',
    dto: z.object({ items: informesCirbeDtoSchema }),
    adaptar: enLista,
    descripcion: 'Informes de la CIRBE importados.',
  },
  {
    nombre: 'conciliacion_cirbe',
    entrada: { informeId: texto },
    ruta: (q) =>
      `/bancos/cirbe/${uuid((q as Record<string, unknown>).informeId)}`,
    dto: conciliacionCirbeDtoSchema,
    descripcion:
      'Conciliación de un informe de la CIRBE con el pool de su fecha, por entidad y clase de riesgo.',
  },
  {
    nombre: 'prevision_cierre_financiero',
    entrada: { fecha: texto },
    ruta: (q) =>
      `/bancos/cierre${query(cierreFinancieroSchema.pick({ fecha: true }).parse(q))}`,
    dto: cierreFinancieroDtoSchema,
    descripcion:
      'Vista previa, sin contabilizar, del cierre financiero a fin de mes: traspaso entre largo y corto plazo, intereses devengados y apuntes que faltan.',
  },
  {
    nombre: 'excedentes_tesoreria',
    entrada: { fecha: texto, colchonCentimos: texto },
    ruta: (q) => `/bancos/excedentes${query(excedentesQuerySchema.parse(q))}`,
    dto: excedentesDtoSchema,
    descripcion:
      'Caja que excede del colchón indicado, colocaciones vivas con su rendimiento y ofertas de pronto pago comparables.',
  },
  {
    nombre: 'colocaciones_excedentes',
    entrada: { estado: texto },
    ruta: (q) =>
      `/bancos/colocaciones${query(colocacionesQuerySchema.parse(q))}`,
    dto: z.object({ items: colocacionesDtoSchema }),
    adaptar: enLista,
    descripcion:
      'Colocaciones propuestas, vigentes, rechazadas, liquidadas y anuladas, con su versión.',
  },
  {
    nombre: 'alertas_bancos',
    entrada: { fecha: texto },
    ruta: conFecha('/bancos/alertas'),
    dto: alertasBancosDtoSchema,
    descripcion:
      'Alertas bancarias: covenant incumplido, con holgura inferior al 10 % o sin evaluar, línea que vence en 90 días y CIRBE descuadrada.',
  },
  {
    nombre: 'pack_bancario',
    entrada: { fecha: texto },
    ruta: conFecha('/bancos/pack'),
    dto: packBancarioDtoSchema,
    descripcion:
      'Datos del informe para bancos: balance, resultados, ratios, pool, covenants, CIRBE y cartera de obra. No genera el documento.',
  },
];

const VERSION_POSICION = 'la posición';
const VERSION_COLOCACION = 'la colocación';
const colocacion = (accion: string) => (v: Record<string, unknown>) =>
  `/bancos/colocaciones/${uuid(v.colocacionId)}/${accion}`;

const escrituras: Escritura[] = [
  {
    nombre: 'registrar_posicion_bancaria',
    metodo: 'POST',
    enRuta: [],
    ruta: () => '/bancos/posiciones',
    entrada: {
      tipo: texto,
      referencia: texto,
      origenId: texto,
      entidad: texto,
      codigoEntidad: texto,
      principalCentimos: texto,
      plazoMeses: numero,
      fechaPrimeraCuota: texto,
      limiteCentimos: texto,
      dispuestoCentimos: texto,
      fechaDispuesto: texto,
      tipoInteresPb: numero,
      fechaInicio: texto,
      fechaVencimiento: texto,
      comisionAperturaPb: numero,
      gastosEstudioCentimos: texto,
      comisionNoDisposicionPb: numero,
    },
    cuerpo: posicionBancariaSchema,
    dto: posicionBancariaDtoSchema,
    descripcion:
      'Registra una posición. Tipo poliza, leasing o avales: enlaza la existente con origenId. Tipo prestamo: principal, tipo, plazo, inicio y primera cuota (hasta el día 28). Tipo confirming, factoring o descuento: límite y dispuesto con su fecha. No contabiliza nada. Requiere administración.',
  },
  {
    nombre: 'actualizar_posicion_bancaria',
    metodo: 'PUT',
    enRuta: ['posicionId'],
    ruta: (v) => `/bancos/posiciones/${uuid(v.posicionId)}`,
    entrada: {
      posicionId: texto,
      codigoEntidad: texto,
      limiteCentimos: texto,
      dispuestoCentimos: texto,
      fechaDispuesto: texto,
      tipoInteresPb: numero,
      fechaVencimiento: texto,
      comisionAperturaPb: numero,
      gastosEstudioCentimos: texto,
      comisionNoDisposicionPb: numero,
    },
    cuerpo: actualizarPosicionSchema,
    dto: posicionBancariaDtoSchema,
    versionDe: VERSION_POSICION,
    descripcion:
      'Corrige comisiones y código de entidad, o informa el dispuesto de confirming, factoring y descuento con su fecha. Leer primero su versión. Requiere administración.',
  },
  {
    nombre: 'cancelar_posicion_bancaria',
    metodo: 'POST',
    enRuta: ['posicionId'],
    ruta: (v) => `/bancos/posiciones/${uuid(v.posicionId)}/cancelar`,
    entrada: { posicionId: texto, fecha: texto, motivo: texto },
    cuerpo: cancelarPosicionSchema,
    dto: posicionBancariaDtoSchema,
    versionDe: VERSION_POSICION,
    descripcion:
      'Cancela una posición registrada con fecha y motivo; no se puede reactivar. Leer primero su versión. Requiere administración.',
  },
  {
    nombre: 'registrar_covenant',
    metodo: 'POST',
    enRuta: [],
    ruta: () => '/bancos/covenants',
    entrada: {
      nombre: texto,
      entidad: texto,
      posicionId: texto,
      metrica: texto,
      umbral: texto,
      // Sin convertir: un «true» en texto no puede acabar en falso.
      ebitdaRecurrente: z.boolean().or(z.string()).catch('').optional(),
      fechaInicio: texto,
      fechaFin: texto,
    },
    cuerpo: covenantSchema,
    dto: covenantDtoSchema,
    descripcion:
      'Registra un covenant. Métricas con máximo: dfn_ebitda y endeudamiento. Con mínimo: autonomia, cobertura_intereses, liquidez_general y fondos_propios. Umbral en puntos básicos del cociente como texto (30000 = 3,00 veces); en fondos_propios, en céntimos. Se evalúa solo al cerrar cada mes. Requiere administración.',
  },
  {
    nombre: 'evaluar_covenants',
    metodo: 'POST',
    enRuta: [],
    ruta: () => '/bancos/covenants/evaluar',
    entrada: { ejercicio: numero, mes: numero },
    cuerpo: evaluarCovenantsSchema,
    dto: evaluacionCovenantsDtoSchema,
    descripcion:
      'Evalúa los covenants vigentes a fin de un mes y guarda pruebas nuevas, que no se pueden cambiar. Requiere administración.',
  },
  {
    nombre: 'dar_baja_covenant',
    metodo: 'POST',
    enRuta: ['covenantId'],
    ruta: (v) => `/bancos/covenants/${uuid(v.covenantId)}/baja`,
    entrada: { covenantId: texto, motivo: texto },
    cuerpo: motivoBancosSchema,
    dto: covenantDtoSchema,
    versionDe: 'el covenant',
    descripcion:
      'Da de baja un covenant con motivo; conserva sus pruebas. Leer primero su versión. Requiere administración.',
  },
  {
    nombre: 'importar_cirbe',
    metodo: 'POST',
    enRuta: [],
    ruta: () => '/bancos/cirbe/importar',
    entrada: {
      fecha: texto,
      fichero: texto,
      toleranciaCentimos: texto,
      lineas: z
        .array(
          z
            .object({
              entidad: texto,
              codigoEntidad: texto,
              clase: texto,
              producto: texto,
              dispuestoCentimos: texto,
              disponibleCentimos: texto,
            })
            .passthrough(),
        )
        .catch([]),
    },
    cuerpo: importarCirbeSchema,
    dto: conciliacionCirbeDtoSchema,
    descripcion:
      'Importa las líneas de un informe de la CIRBE (entidad, clase financiero o avales, dispuesto y disponible) y devuelve su conciliación con el pool. El informe no se puede cambiar. No lee el PDF. Requiere administración.',
  },
  {
    nombre: 'contabilizar_cierre_financiero',
    metodo: 'POST',
    enRuta: [],
    ruta: () => '/bancos/cierre',
    entrada: {
      fecha: texto,
      grupos: z.array(z.string().catch('')).catch(['']).optional(),
    },
    cuerpo: cierreFinancieroSchema,
    dto: cierreFinancieroDtoSchema,
    descripcion:
      'Contabiliza a fin de mes el traspaso entre largo y corto plazo y los intereses devengados que falten. Repetirlo no duplica. Ver antes prevision_cierre_financiero: es una decisión humana. Si el mayor no cuadra con el cuadro, 409 BANK_LEDGER_MISMATCH. Requiere administración.',
  },
  {
    nombre: 'proponer_colocacion',
    metodo: 'POST',
    enRuta: [],
    ruta: () => '/bancos/colocaciones',
    entrada: {
      referencia: texto,
      tipo: texto,
      entidad: texto,
      principalCentimos: texto,
      tipoInteresPb: numero,
      fechaInicio: texto,
      fechaVencimiento: texto,
      notas: texto,
    },
    cuerpo: colocacionSchema,
    dto: colocacionDtoSchema,
    descripcion:
      'Propone colocar excedentes en deposito, cuenta_remunerada o letras, hasta un año. La decide otra persona. Requiere administración.',
  },
  {
    nombre: 'aprobar_colocacion',
    metodo: 'POST',
    enRuta: ['colocacionId'],
    ruta: colocacion('aprobar'),
    entrada: { colocacionId: texto },
    cuerpo: z.object({}).strict(),
    dto: colocacionDtoSchema,
    versionDe: VERSION_COLOCACION,
    descripcion:
      'Aprueba una colocación y contabiliza su alta contra bancos. Leer primero su versión. Otra persona que quien la propuso (403 SOD_CONFLICT). Es una decisión humana.',
  },
  {
    nombre: 'rechazar_colocacion',
    metodo: 'POST',
    enRuta: ['colocacionId'],
    ruta: colocacion('rechazar'),
    entrada: { colocacionId: texto, motivo: texto },
    cuerpo: motivoBancosSchema,
    dto: colocacionDtoSchema,
    versionDe: VERSION_COLOCACION,
    descripcion:
      'Rechaza una colocación propuesta con motivo. Leer primero su versión. Otra persona que quien la propuso (403 SOD_CONFLICT).',
  },
  {
    nombre: 'liquidar_colocacion',
    metodo: 'POST',
    enRuta: ['colocacionId'],
    ruta: colocacion('liquidar'),
    entrada: {
      colocacionId: texto,
      fecha: texto,
      interesesCentimos: texto,
      retencionCentimos: texto,
    },
    cuerpo: liquidarColocacionSchema,
    dto: colocacionDtoSchema,
    versionDe: VERSION_COLOCACION,
    descripcion:
      'Contabiliza el cobro de una colocación vigente con sus intereses y retención. No se puede deshacer. Leer primero su versión. Requiere administración.',
  },
  {
    nombre: 'anular_colocacion',
    metodo: 'POST',
    enRuta: ['colocacionId'],
    ruta: colocacion('anular'),
    entrada: { colocacionId: texto, motivo: texto },
    cuerpo: motivoBancosSchema,
    dto: colocacionDtoSchema,
    versionDe: VERSION_COLOCACION,
    descripcion:
      'Anula una colocación vigente que no se llegó a ejecutar, con su contra-asiento. Leer primero su versión. Requiere rol de aprobación.',
  },
];

export const registrarBancos = (server: McpServer) =>
  registrarTabla(
    server,
    'Importes en céntimos enteros como texto; porcentajes en puntos básicos.',
    consultas,
    escrituras,
  );
