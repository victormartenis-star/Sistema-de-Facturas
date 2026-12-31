import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import {
  costeEquipoDtoSchema,
  costeEquipoQuerySchema,
  estudioCancelacionSchema,
  estudioCompraSchema,
  estudioLeasingDtoSchema,
  estudiosLeasingDtoSchema,
  estudiosLeasingQuerySchema,
  fechaOpcionalQuerySchema,
  leasingDetalleDtoSchema,
  leasingDtoSchema,
  leasingSchema,
  leasingsDtoSchema,
  previsionEquipoDtoSchema,
  rechazarEstudioSchema,
  resumenLeasingDtoSchema,
  segurosFlotaDtoSchema,
  vincularSeguroSchema,
  vinculoSeguroDtoSchema,
} from '@erp/shared';
import { query } from '../api';
import { registrarTabla, type Consulta, type Escritura } from './tabla';

// Los tipos erróneos llegan al contrato estricto de @erp/shared (errorCode).
const texto = z.string().nullable().catch('').optional();
const numero = z.number().catch(-1).optional();
const uuid = (v: unknown) => z.string().uuid().parse(v);
const conId = (clave: string) => (q: unknown) =>
  uuid((q as Record<string, unknown>)[clave]);
const sinId = (q: unknown, clave: string) => {
  const { [clave]: _id, ...resto } = q as Record<string, unknown>;
  return resto;
};

/** El contenido estructurado de MCP es un objeto: las listas van en items. */
const enLista = (d: unknown) => ({ items: d });

const consultas: Consulta[] = [
  {
    nombre: 'leasings',
    entrada: { fecha: texto },
    ruta: (q) => `/leasing${query(fechaOpcionalQuerySchema.parse(q))}`,
    dto: z.object({ items: leasingsDtoSchema }),
    adaptar: enLista,
    descripcion:
      'Contratos de leasing de equipos con capital vivo, corto y largo plazo, cuotas pendientes y próxima cuota a la fecha.',
  },
  {
    nombre: 'leasing_equipo',
    entrada: { leasingId: texto, fecha: texto },
    ruta: (q) =>
      `/leasing/${conId('leasingId')(q)}${query(fechaOpcionalQuerySchema.parse(sinId(q, 'leasingId')))}`,
    dto: leasingDetalleDtoSchema,
    descripcion:
      'Ficha de un leasing con su cuadro francés (cuotas, intereses, capital, opción de compra o pago de cancelación).',
  },
  {
    nombre: 'resumen_leasing',
    entrada: { fecha: texto },
    ruta: (q) => `/leasing/resumen${query(fechaOpcionalQuerySchema.parse(q))}`,
    dto: resumenLeasingDtoSchema,
    descripcion:
      'Leasing vivo de la empresa (corto 5240, largo 1740) frente al mayor e intereses del ejercicio frente a la 6623. Cuadre informativo: no genera asientos.',
  },
  {
    nombre: 'estudios_leasing',
    entrada: { estado: texto, leasingId: texto },
    ruta: (q) =>
      `/leasing/estudios${query(estudiosLeasingQuerySchema.parse(q))}`,
    dto: z.object({ items: estudiosLeasingDtoSchema }),
    adaptar: enLista,
    descripcion:
      'Estudios de compra frente a leasing y de cancelación anticipada, con su recomendación y estado.',
  },
  {
    nombre: 'estudio_leasing',
    entrada: { estudioId: texto },
    ruta: (q) => `/leasing/estudios/${conId('estudioId')(q)}`,
    dto: estudioLeasingDtoSchema,
    descripcion: 'Detalle de un estudio de leasing con la foto de su cálculo.',
  },
  {
    nombre: 'coste_total_equipo',
    entrada: {
      equipoId: texto,
      desde: texto,
      hasta: texto,
      margenPb: numero,
    },
    ruta: (q) =>
      `/flota/equipos/${conId('equipoId')(q)}/coste-total${query(costeEquipoQuerySchema.parse(sinId(q, 'equipoId')))}`,
    dto: costeEquipoDtoSchema,
    descripcion:
      'Coste total del equipo en el periodo (amortización, mantenimiento, combustible, seguro, otros e intereses del leasing), coste por hora y tarifa con margen para imputar a obra u ofertar. Periodo máximo de un año; margen en pb.',
  },
  {
    nombre: 'prevision_revisiones_equipo',
    entrada: { equipoId: texto, fecha: texto },
    ruta: (q) =>
      `/flota/equipos/${conId('equipoId')(q)}/prevision${query(fechaOpcionalQuerySchema.parse(sinId(q, 'equipoId')))}`,
    dto: previsionEquipoDtoSchema,
    descripcion:
      'Próxima revisión de cada plan activo del equipo por el ritmo de uso de los últimos 90 días (horas, km, ciclos en centésimas) y por calendario.',
  },
  {
    nombre: 'seguros_flota',
    entrada: { fecha: texto },
    ruta: (q) => `/flota/seguros${query(fechaOpcionalQuerySchema.parse(q))}`,
    dto: segurosFlotaDtoSchema,
    descripcion:
      'Equipos en servicio con sus pólizas de flota vigentes y los que no tienen ninguna.',
  },
];

const escrituras: Escritura[] = [
  {
    nombre: 'alta_leasing',
    metodo: 'POST',
    enRuta: [],
    ruta: () => '/leasing',
    entrada: {
      referencia: texto,
      equipoId: texto,
      contactId: texto,
      fechaPrimeraCuota: texto,
      plazoMeses: numero,
      principalCentimos: texto,
      tipoInteresPb: numero,
      opcionCompraCentimos: texto,
      comisionCancelacionPb: numero,
      notas: texto,
    },
    cuerpo: leasingSchema,
    dto: leasingDtoSchema,
    descripcion:
      'Registra un contrato de leasing de un equipo; la cuota la calcula el ERP. Céntimos enteros como texto, tipos en pb, día de pago ≤ 28. Requiere administración.',
  },
  {
    nombre: 'proponer_compra_leasing',
    metodo: 'POST',
    enRuta: [],
    ruta: () => '/leasing/estudios',
    entrada: {
      equipoId: texto,
      fecha: texto,
      descripcion: texto,
      precioContadoCentimos: texto,
      principalCentimos: texto,
      plazoMeses: numero,
      tipoInteresPb: numero,
      opcionCompraCentimos: texto,
      fechaPrimeraCuota: texto,
      tasaDescuentoPb: numero,
      cajaDisponibleCentimos: texto,
      colchonCajaCentimos: texto,
    },
    cuerpo: estudioCompraSchema,
    dto: estudioLeasingDtoSchema,
    descripcion:
      'Propone un estudio de compra al contado frente a leasing (valor actual de las cuotas a la rentabilidad de la caja, con colchón mínimo). Lo decide otra persona. Requiere administración.',
  },
  {
    nombre: 'proponer_cancelacion_leasing',
    metodo: 'POST',
    enRuta: ['leasingId'],
    ruta: (v) => `/leasing/${uuid(v.leasingId)}/estudio-cancelacion`,
    entrada: {
      leasingId: texto,
      fecha: texto,
      tasaDescuentoPb: numero,
      cajaDisponibleCentimos: texto,
      colchonCajaCentimos: texto,
    },
    cuerpo: estudioCancelacionSchema,
    dto: estudioLeasingDtoSchema,
    descripcion:
      'Propone un estudio de cancelación anticipada (capital vivo + comisión frente al valor actual de lo pendiente). Uno abierto por contrato. Requiere administración.',
  },
  {
    nombre: 'aprobar_estudio_leasing',
    metodo: 'POST',
    enRuta: ['estudioId'],
    ruta: (v) => `/leasing/estudios/${uuid(v.estudioId)}/aprobar`,
    entrada: { estudioId: texto },
    cuerpo: z.object({}).strict(),
    dto: estudioLeasingDtoSchema,
    versionDe: 'el estudio',
    descripcion:
      'Aprueba la recomendación de un estudio. Leer primero su versión. Otra persona que quien lo propuso (403 SOD_CONFLICT). Aprobar una cancelación recomendada cancela el contrato: decisión humana.',
  },
  {
    nombre: 'rechazar_estudio_leasing',
    metodo: 'POST',
    enRuta: ['estudioId'],
    ruta: (v) => `/leasing/estudios/${uuid(v.estudioId)}/rechazar`,
    entrada: { estudioId: texto, motivo: texto },
    cuerpo: rechazarEstudioSchema,
    dto: estudioLeasingDtoSchema,
    versionDe: 'el estudio',
    descripcion:
      'Rechaza un estudio con motivo. Leer primero su versión. Otra persona que quien lo propuso (403 SOD_CONFLICT).',
  },
  {
    nombre: 'vincular_seguro_flota',
    metodo: 'POST',
    enRuta: ['polizaId'],
    ruta: (v) => `/flota/seguros/${uuid(v.polizaId)}/equipo`,
    entrada: { polizaId: texto, equipoId: texto },
    cuerpo: vincularSeguroSchema,
    dto: vinculoSeguroDtoSchema,
    versionDe: 'la póliza',
    descripcion:
      'Liga una póliza activa (Fase 56) a un equipo, o la desliga con equipoId null. Leer primero la versión de la póliza. Requiere administración.',
  },
];

export const registrarFlotaLeasing = (server: McpServer) =>
  registrarTabla(
    server,
    'Importes en céntimos enteros como texto; tipos y márgenes en puntos básicos.',
    consultas,
    escrituras,
  );
