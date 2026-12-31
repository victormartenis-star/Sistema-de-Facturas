import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import {
  deterioroSchema,
  deteriorosQuerySchema,
  dudosoCobroQuerySchema,
  retencionesObraQuerySchema,
  trimestreQuerySchema,
  rechazarDeterioroSchema,
  revertirDeterioroSchema,
  bajaDeterioroSchema,
  gestionCobroSchema,
  previsionRetencionSchema,
  revisionActivosSchema,
  deterioroDtoSchema,
  deteriorosDtoSchema,
  deterioroDetalleDtoSchema,
  dudosoCobroDtoSchema,
  retencionesObraDtoSchema,
  revisionActivosDtoSchema,
  firmaActivosDtoSchema,
  gestionCobroDtoSchema,
  previsionRetencionDtoSchema,
} from '@erp/shared';
import { query } from '../api';
import { registrarTabla, type Consulta, type Escritura } from './tabla';

const texto = z.string().nullable().catch('').optional();
const booleano = z.boolean().nullable().catch(null).optional();
const uuid = (v: unknown) => z.string().uuid().parse(v);
const consultas: Consulta[] = [
  {
    nombre: 'deterioros',
    entrada: { tipo: texto, estado: texto },
    ruta: (q) => `/deterioros${query(deteriorosQuerySchema.parse(q))}`,
    dto: deteriorosDtoSchema,
    descripcion:
      'Expedientes de deterioro de la empresa, con estado, importes, evidencia y trazabilidad.',
  },
  {
    nombre: 'deterioro',
    entrada: { expedienteId: texto },
    ruta: (q) =>
      `/deterioros/${z.object({ expedienteId: z.string().uuid() }).strict().parse(q).expedienteId}`,
    dto: deterioroDetalleDtoSchema,
    descripcion: 'Detalle del expediente y sus gestiones de recobro.',
  },
  {
    nombre: 'dudoso_cobro',
    entrada: { fecha: texto },
    ruta: (q) => `/dudoso-cobro${query(dudosoCobroQuerySchema.parse(q))}`,
    dto: dudosoCobroDtoSchema,
    descripcion:
      'Créditos dudosos, gestiones, siguiente acción y requisitos fiscales.',
  },
  {
    nombre: 'retenciones_calidad_activos',
    entrada: { fecha: texto, projectId: texto },
    ruta: (q) =>
      `/retenciones-obra${query(retencionesObraQuerySchema.parse(q))}`,
    dto: retencionesObraDtoSchema,
    descripcion:
      'Retenciones pendientes, antigüedad y previsión de liberación y cobro. Obra ve solo las accesibles.',
  },
  {
    nombre: 'revision_activos',
    entrada: { trimestre: texto },
    ruta: (q) => `/deterioros/revision${query(trimestreQuerySchema.parse(q))}`,
    dto: revisionActivosDtoSchema,
    descripcion:
      'Checklist trimestral: expedientes abiertos, saldos sin expediente, dudosos sin gestión y retenciones vencidas. La firmada es una instantánea.',
  },
];
const escrituras: Escritura[] = [
  {
    nombre: 'proponer_deterioro',
    metodo: 'POST',
    enRuta: [],
    ruta: () => '/deterioros',
    entrada: {
      referencia: texto,
      tipo: texto,
      cuenta: texto,
      projectId: texto,
      invoiceId: texto,
      fecha: texto,
      motivo: texto,
      valorContableCentimos: texto,
      valorRecuperableCentimos: texto,
      historico: booleano,
      deudorPublico: booleano,
      deudorVinculado: booleano,
      documentos: z.array(z.string()).optional(),
    },
    cuerpo: deterioroSchema,
    dto: deterioroDtoSchema,
    descripcion:
      'Propone deterioro con evidencia. Existencias: obra, cuenta 3930/3950 y valor contable; crédito: factura. Importes en céntimos enteros como texto. Histórico documenta saldo previo. Requiere administración.',
  },
  ...(['aprobar', 'rechazar', 'revertir', 'baja'] as const).map((accion) => ({
    nombre: `${accion}_deterioro`,
    metodo: 'POST' as const,
    enRuta: ['expedienteId'],
    ruta: (v: Record<string, unknown>) =>
      `/deterioros/${uuid(v.expedienteId)}/${accion}`,
    entrada: {
      expedienteId: texto,
      ...(accion !== 'aprobar' ? { motivo: texto } : {}),
      ...(['revertir', 'baja'].includes(accion) ? { fecha: texto } : {}),
      ...(accion === 'revertir'
        ? { importeCentimos: texto, cobradoCentimos: texto }
        : {}),
    },
    cuerpo: {
      aprobar: z.object({}).strict(),
      rechazar: rechazarDeterioroSchema,
      revertir: revertirDeterioroSchema,
      baja: bajaDeterioroSchema,
    }[accion],
    dto: deterioroDtoSchema,
    versionDe: 'el expediente',
    descripcion: `${accion} un deterioro. Leer primero su versión. Requiere aprobador distinto del proponente (403 SOD_CONFLICT). Decisión humana; la baja no genera rectificativa de IVA.`,
  })),
  {
    nombre: 'registrar_gestion_cobro',
    metodo: 'POST',
    enRuta: ['expedienteId'],
    ruta: (v) => `/dudoso-cobro/${uuid(v.expedienteId)}/gestiones`,
    entrada: {
      expedienteId: texto,
      fecha: texto,
      tipo: texto,
      resultado: texto,
      proximaAccion: texto,
      proximaFecha: texto,
    },
    cuerpo: gestionCobroSchema,
    dto: gestionCobroDtoSchema,
    descripcion:
      'Registra gestión de recobro y próxima acción. Requiere administración.',
  },
  {
    nombre: 'prevision_retencion',
    metodo: 'POST',
    enRuta: ['retencionId'],
    ruta: (v) => `/retenciones-obra/${uuid(v.retencionId)}/prevision`,
    entrada: { retencionId: texto, fechaPrevista: texto, motivo: texto },
    cuerpo: previsionRetencionSchema,
    dto: previsionRetencionDtoSchema,
    versionDe: 'la retención',
    descripcion:
      'Fija la liberación prevista, o null para volver a la calculada. Leer primero la versión. Requiere administración.',
  },
  {
    nombre: 'firmar_revision_activos',
    metodo: 'POST',
    enRuta: [],
    ruta: () => '/deterioros/revision',
    entrada: { trimestre: texto, notas: texto },
    cuerpo: revisionActivosSchema,
    dto: firmaActivosDtoSchema,
    descripcion:
      'Firma humana del trimestre terminado. Requiere aprobador y ningún expediente abierto; congela checklist y alertas.',
  },
];
export const registrarCalidadActivos = (server: McpServer) =>
  registrarTabla(
    server,
    'Importes en céntimos enteros como texto. Las cifras históricas conservan las limitaciones de fecha por movimiento del Bloque A.',
    consultas,
    escrituras,
  );
