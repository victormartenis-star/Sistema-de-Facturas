import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import {
  configuracionLiquidezSchema,
  estadoRemesaSchema,
  importarCamtSchema,
  lineaCreditoCreateSchema,
  lineaCreditoUpdateSchema,
  type ConfiguracionLiquidezDto,
  type ImportacionCamtDto,
  type InformeEstadoRemesaDto,
  type LineaCreditoDto,
  type RemesaDto,
  type ResultadoEstadoRemesaDto,
} from '@erp/shared';
import { ErrorApi, pedir, pedirVersionado } from '../api';
import { ejecutar } from '../comun';

const id = z.string().uuid();
const idem = () => ({ 'Idempotency-Key': randomUUID() });

/**
 * Banca electrónica (Fase 15): extractos camt.053, informes de estado
 * pain.002 de las remesas, pólizas de crédito y supuestos de la previsión de
 * liquidez. Todo por la API HTTP: deduplicación, contabilidad, versión y
 * auditoría las aplica el ERP.
 */
export function registrarBancaElectronica(server: McpServer) {
  server.registerTool(
    'importar_camt053',
    {
      title: 'Importar un extracto camt.053 (ISO 20022)',
      description:
        'XML BkToCstmrStmt de la cuenta: solo apuntes contabilizados (BOOK) en euros; apertura + movimientos debe cuadrar con el cierre. El mismo fichero no se importa dos veces (huella) y un apunte ya importado (misma referencia del banco) se salta. Errores: BANK_XML_INVALID, BANK_STATEMENT_INVALID, BANK_STATEMENT_ACCOUNT_MISMATCH, BANK_STATEMENT_BALANCE_MISMATCH, BANK_STATEMENT_CURRENCY_UNSUPPORTED.',
      inputSchema: importarCamtSchema.shape,
      annotations: { readOnlyHint: false, idempotentHint: true },
    },
    async (body) =>
      ejecutar(() =>
        pedir<ImportacionCamtDto>('/bank-reconciliation/importar-camt053', {
          method: 'POST',
          body: JSON.stringify(importarCamtSchema.parse(body)),
          headers: idem(),
        }),
      ),
  );

  server.registerTool(
    'estado_remesa_pain002',
    {
      title: 'Procesar el informe de estado pain.002 de una remesa',
      description:
        'Sobre una remesa remitida: las partidas rechazadas (RJCT) se devuelven (se anula su liquidación y su asiento a la fecha del informe; el vencimiento vuelve a estar vivo) y las aceptadas o pendientes anotan su estado. Todo o nada; el mismo fichero dos veces no cambia nada. Lee la versión de la remesa y envía If-Match. Errores: SEPA_STATUS_REPORT_INVALID, SEPA_STATUS_REPORT_MISMATCH, SEPA_STATUS_REPORT_UNKNOWN_ITEM, SEPA_STATUS_REPORT_NOT_APPLICABLE, FISCAL_PERIOD_CLOSED.',
      inputSchema: {
        id: id.describe('Id de la remesa'),
        ...estadoRemesaSchema.shape,
      },
      annotations: { readOnlyHint: false, destructiveHint: true },
    },
    async ({ id: rid, ...body }) =>
      ejecutar(() =>
        pedirVersionado<ResultadoEstadoRemesaDto>(
          `/tesoreria/remesas/${rid}/estado-banco`,
          {
            method: 'POST',
            body: JSON.stringify(estadoRemesaSchema.parse(body)),
            headers: idem(),
          },
          async () =>
            (await pedir<RemesaDto>(`/tesoreria/remesas/${rid}`)).version,
          'remesa',
        ),
      ),
  );

  server.registerTool(
    'informes_remesa',
    {
      title: 'Informes pain.002 procesados de una remesa',
      description:
        'Cada informe con su fecha, estado de grupo, aceptadas, rechazadas, pendientes, devueltas y huella.',
      inputSchema: { id: id.describe('Id de la remesa') },
      annotations: { readOnlyHint: true },
    },
    async ({ id: rid }) =>
      ejecutar(async () => ({
        informes: await pedir<InformeEstadoRemesaDto[]>(
          `/tesoreria/remesas/${rid}/informes`,
        ),
      })),
  );

  server.registerTool(
    'polizas_credito',
    {
      title: 'Pólizas (líneas) de crédito',
      description:
        'Límite, dispuesto, disponible, vigencia, estado y periodicidad pactada de liquidación de intereses (periodicidadIntereses: mensual, trimestral, semestral o anual) de cada póliza; la previsión de liquidez suma su disponible.',
      inputSchema: {},
      annotations: { readOnlyHint: true },
    },
    async () =>
      ejecutar(async () => ({
        polizas: await pedir<LineaCreditoDto[]>('/tesoreria/polizas'),
      })),
  );

  server.registerTool(
    'crear_poliza_credito',
    {
      title: 'Dar de alta una póliza de crédito',
      description:
        'Entidad, referencia única, límite, dispuesto (≤ límite), inicio, vencimiento y periodicidadIntereses (mensual por defecto; trimestral, semestral o anual liquidan a fin de trimestre, semestre o año naturales y siempre en el vencimiento). Error: CREDIT_LINE_DUPLICATE.',
      inputSchema: lineaCreditoCreateSchema.innerType().innerType().shape,
      annotations: { readOnlyHint: false, idempotentHint: false },
    },
    async (body) =>
      ejecutar(() =>
        pedir<LineaCreditoDto>('/tesoreria/polizas', {
          method: 'POST',
          body: JSON.stringify(lineaCreditoCreateSchema.parse(body)),
          headers: idem(),
        }),
      ),
  );

  server.registerTool(
    'actualizar_poliza_credito',
    {
      title: 'Modificar o cancelar una póliza de crédito',
      description:
        'Cambia límite, dispuesto, vencimiento, tipo o periodicidadIntereses (mensual, trimestral, semestral, anual), o la cancela (solo sin dispuesto). Lee la versión y envía If-Match. Errores: CREDIT_LINE_DRAWN, CREDIT_LINE_CANCELLED, CREDIT_LINE_INVALID.',
      inputSchema: {
        id: id.describe('Id de la póliza'),
        ...lineaCreditoUpdateSchema.innerType().shape,
      },
      annotations: { readOnlyHint: false },
    },
    async ({ id: pid, ...body }) =>
      ejecutar(() =>
        pedirVersionado<LineaCreditoDto>(
          `/tesoreria/polizas/${pid}`,
          {
            method: 'PATCH',
            body: JSON.stringify(lineaCreditoUpdateSchema.parse(body)),
          },
          async () => {
            const p = (
              await pedir<LineaCreditoDto[]>('/tesoreria/polizas')
            ).find((x) => x.id === pid);
            if (!p)
              throw new ErrorApi(
                404,
                { errorCode: 'CREDIT_LINE_NOT_FOUND' },
                'Póliza no encontrada',
              );
            return p.version;
          },
          'póliza',
        ),
      ),
  );

  server.registerTool(
    'configuracion_liquidez',
    {
      title: 'Supuestos de la previsión de liquidez',
      description:
        'Horizontes por defecto, plazos de cobro y pago de certificaciones y pedidos, y parámetros de los escenarios pesimista y optimista (versión 0: valores por defecto).',
      inputSchema: {},
      annotations: { readOnlyHint: true },
    },
    async () =>
      ejecutar(() =>
        pedir<ConfiguracionLiquidezDto>('/tesoreria/liquidez/configuracion'),
      ),
  );

  server.registerTool(
    'guardar_configuracion_liquidez',
    {
      title: 'Guardar los supuestos de la previsión de liquidez',
      description:
        'Horizontes (hasta 8, de 1 a 365 días), plazos, escenarios y si se restan los intereses previstos de las pólizas (interesesPolizas; si se omite, se conserva el guardado). La primera vez se crea sin If-Match; después con la versión leída (la API exige If-Match al editar: PRECONDITION_REQUIRED). Errores: LIQ_HORIZON_INVALID, VERSION_CONFLICT.',
      inputSchema: {
        ...configuracionLiquidezSchema.shape,
        interesesPolizas: z.boolean().optional(),
      },
      annotations: { readOnlyHint: false, idempotentHint: true },
    },
    async (body) =>
      ejecutar(async () => {
        const actual = await pedir<ConfiguracionLiquidezDto>(
          '/tesoreria/liquidez/configuracion',
        );
        // Supuesto omitido: se conserva el guardado (no vuelve al defecto).
        const datos = JSON.stringify(
          configuracionLiquidezSchema.parse({
            ...body,
            interesesPolizas:
              body.interesesPolizas ?? actual.interesesPolizas ?? true,
          }),
        );
        // Sin versión guardada no se envía If-Match "0" (la API lo rechaza).
        if (!actual.version) {
          return pedir<ConfiguracionLiquidezDto>(
            '/tesoreria/liquidez/configuracion',
            { method: 'PUT', body: datos },
          );
        }
        return pedirVersionado<ConfiguracionLiquidezDto>(
          '/tesoreria/liquidez/configuracion',
          { method: 'PUT', body: datos },
          async () => actual.version,
          'configuración de liquidez',
        );
      }),
  );
}
