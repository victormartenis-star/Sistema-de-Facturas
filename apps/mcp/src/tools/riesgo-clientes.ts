import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import {
  alertasCobroDtoSchema,
  ejecutarReclamacionesSchema,
  fechaRiesgoQuerySchema,
  limiteRiesgoDtoSchema,
  limiteRiesgoSchema,
  limitesRiesgoDtoSchema,
  limitesRiesgoQuerySchema,
  previsionCobrosDtoSchema,
  previsionCobrosQuerySchema,
  rechazarLimiteSchema,
  reclamacionEjecutadaDtoSchema,
  reclamacionesDtoSchema,
  reclamacionesQuerySchema,
  riesgoClienteDtoSchema,
  riesgoClienteQuerySchema,
  riesgosClientesDtoSchema,
  seguroCreditoDtoSchema,
  seguroCreditoSchema,
  segurosCreditoDtoSchema,
} from '@erp/shared';
import { query } from '../api';
import { registrarTabla, type Consulta, type Escritura } from './tabla';

// Los tipos erróneos llegan al contrato estricto de @erp/shared (errorCode).
const texto = z.string().catch('').optional();
const numero = z.number().catch(-1).optional();
const uuid = (v: unknown) => z.string().uuid().parse(v);

/** El contenido estructurado de MCP es un objeto: las listas van en items. */
const enLista = (d: unknown) => ({ items: d });

const consultas: Consulta[] = [
  {
    nombre: 'riesgo_clientes',
    entrada: { fecha: texto },
    ruta: (q) => `/clientes/riesgo${query(fechaRiesgoQuerySchema.parse(q))}`,
    dto: z.object({ items: riesgosClientesDtoSchema }),
    adaptar: enLista,
    descripcion:
      'Riesgo de crédito de todos los clientes con actividad: exposición total (pendiente, retenciones, producción sin facturar, avales y ofertas ponderadas), vencido, límite, uso y scoring A–E.',
  },
  {
    nombre: 'riesgo_cliente',
    entrada: { clienteId: texto, fecha: texto, importe: texto },
    ruta: (q) => {
      const { clienteId, ...resto } = q as Record<string, unknown>;
      return `/clientes/${uuid(clienteId)}/riesgo${query(riesgoClienteQuerySchema.parse(resto))}`;
    },
    dto: riesgoClienteDtoSchema,
    descripcion:
      'Ficha de riesgo de un cliente: exposición, límite, scoring con sus factores, vencimientos con intereses de demora, cartas y seguro de crédito. Con importe simula una operación nueva frente al límite, sin registrarla.',
  },
  {
    nombre: 'limites_riesgo_clientes',
    entrada: { estado: texto },
    ruta: (q) => `/clientes/limites${query(limitesRiesgoQuerySchema.parse(q))}`,
    dto: z.object({ items: limitesRiesgoDtoSchema }),
    adaptar: enLista,
    descripcion:
      'Límites de riesgo propuestos, aprobados, rechazados y sustituidos, con su versión.',
  },
  {
    nombre: 'reclamaciones_cobro',
    entrada: { desde: texto, hasta: texto },
    ruta: (q) =>
      `/cobros/reclamaciones${query(reclamacionesQuerySchema.parse(q))}`,
    dto: z.object({ items: reclamacionesDtoSchema }),
    adaptar: enLista,
    descripcion:
      'Ejecuciones de reclamación con sus cartas (recordatorio, reclamación, requerimiento), intereses e indemnización. El ERP no envía las cartas.',
  },
  {
    nombre: 'prevision_cobros_clientes',
    entrada: { fecha: texto, meses: numero },
    ruta: (q) =>
      `/cobros/prevision${query(previsionCobrosQuerySchema.parse(q))}`,
    dto: previsionCobrosDtoSchema,
    descripcion:
      'Previsión de cobros de 1 a 12 meses por mes y cliente, ponderada por el historial de pago.',
  },
  {
    nombre: 'alertas_cobros',
    entrada: { fecha: texto },
    ruta: (q) => `/cobros/alertas${query(fechaRiesgoQuerySchema.parse(q))}`,
    dto: z.object({ items: alertasCobroDtoSchema }),
    adaptar: enLista,
    descripcion:
      'Alertas de cobro: límite superado, revisión del límite vencida, scoring que empeora y cobro esperado no producido.',
  },
  {
    nombre: 'seguros_credito',
    entrada: { fecha: texto },
    ruta: (q) =>
      `/cobros/seguros-credito${query(fechaRiesgoQuerySchema.parse(q))}`,
    dto: z.object({ items: segurosCreditoDtoSchema }),
    adaptar: enLista,
    descripcion:
      'Pólizas de seguro de crédito por cliente; con fecha, solo las vigentes ese día.',
  },
];

const escrituras: Escritura[] = [
  {
    nombre: 'proponer_limite_riesgo',
    metodo: 'PUT',
    enRuta: ['clienteId'],
    ruta: (v) => `/clientes/${uuid(v.clienteId)}/limite`,
    entrada: {
      clienteId: texto,
      importeCentimos: texto,
      modo: texto,
      fechaRevision: texto,
      motivo: texto,
    },
    cuerpo: limiteRiesgoSchema,
    dto: limiteRiesgoDtoSchema,
    descripcion:
      'Propone el límite de riesgo de un cliente en modo aviso o bloqueo. Céntimos enteros como texto. Uno abierto por cliente; lo decide otra persona. Requiere administración.',
  },
  {
    nombre: 'aprobar_limite_riesgo',
    metodo: 'POST',
    enRuta: ['limiteId'],
    ruta: (v) => `/clientes/limites/${uuid(v.limiteId)}/aprobar`,
    entrada: { limiteId: texto },
    cuerpo: z.object({}).strict(),
    dto: limiteRiesgoDtoSchema,
    versionDe: 'el límite',
    descripcion:
      'Aprueba un límite propuesto y sustituye al vigente. Leer primero su versión. Otra persona que quien lo propuso (403 SOD_CONFLICT). En modo bloqueo impide facturar certificaciones por encima: decisión humana.',
  },
  {
    nombre: 'rechazar_limite_riesgo',
    metodo: 'POST',
    enRuta: ['limiteId'],
    ruta: (v) => `/clientes/limites/${uuid(v.limiteId)}/rechazar`,
    entrada: { limiteId: texto, motivo: texto },
    cuerpo: rechazarLimiteSchema,
    dto: limiteRiesgoDtoSchema,
    versionDe: 'el límite',
    descripcion:
      'Rechaza un límite propuesto con motivo. Leer primero su versión. Otra persona que quien lo propuso (403 SOD_CONFLICT).',
  },
  {
    nombre: 'ejecutar_reclamaciones_cobro',
    metodo: 'POST',
    enRuta: [],
    ruta: () => '/cobros/reclamaciones/ejecutar',
    entrada: { fecha: texto, tipoDemoraPb: numero },
    cuerpo: ejecutarReclamacionesSchema,
    dto: reclamacionEjecutadaDtoSchema,
    descripcion:
      'Genera las cartas de reclamación y el scoring a una fecha no futura, en orden y una vez al día. Es inmutable y no envía nada al cliente. Tipo legal de demora en puntos básicos. Requiere administración.',
  },
  {
    nombre: 'registrar_seguro_credito',
    metodo: 'POST',
    enRuta: [],
    ruta: () => '/cobros/seguros-credito',
    entrada: {
      contactId: texto,
      aseguradora: texto,
      poliza: texto,
      coberturaCentimos: texto,
      coberturaPb: numero,
      desde: texto,
      hasta: texto,
      plazoAvisoDias: numero,
    },
    cuerpo: seguroCreditoSchema,
    dto: seguroCreditoDtoSchema,
    descripcion:
      'Registra la póliza de seguro de crédito de un cliente. Céntimos enteros como texto, porcentaje cubierto en puntos básicos. Requiere administración.',
  },
];

export const registrarRiesgoClientes = (server: McpServer) =>
  registrarTabla(
    server,
    'Importes en céntimos enteros como texto; porcentajes en puntos básicos.',
    consultas,
    escrituras,
  );
