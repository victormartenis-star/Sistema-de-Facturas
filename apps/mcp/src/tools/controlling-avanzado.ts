import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import {
  presupuestoCentroCreateSchema,
  presupuestoCentroUpdateSchema,
  presupuestoCentrosQuerySchema,
  reimputarCentrosFacturaSchema,
  segmentoRepartoSchema,
  segmentosCicloSchema,
  type CicloRepartoDto,
  type InvoiceDto,
  type PresupuestoCentroDto,
  type PresupuestoCentrosRealDto,
  type ReimputacionMultiCentroDto,
} from '@erp/shared';
import { ErrorApi, pedir, pedirVersionado, query } from '../api';
import { ejecutar } from '../comun';

const idem = () => ({ 'Idempotency-Key': randomUUID() });
const uuid = z.string().uuid();

/** Versión entera positiva o error con código (nunca un If-Match inventado). */
function versionValida(v: unknown, codigo: string, mensaje: string): number {
  if (typeof v !== 'number' || !Number.isInteger(v) || v < 1) {
    throw new ErrorApi(
      404,
      { status: 404, errorCode: codigo, detail: mensaje },
      mensaje,
    );
  }
  return v;
}

/**
 * Controlling analítico avanzado (Fase 19): reimputación de centros de coste
 * en compras, segmentos de los ciclos de reparto y presupuesto por centro.
 */
export function registrarControllingAvanzado(server: McpServer) {
  server.registerTool(
    'reimputar_centros_factura',
    {
      title: 'Reimputar el centro de coste de líneas de una compra',
      description:
        'Admin, gerente o administración. Cambia el centro de coste de líneas sin obra de una ' +
        'factura de compra (por línea, costCenterId o null, o un reparto multi-centro de 2+ ' +
        'fracciones por importe exacto o por porcentaje, Fase 24); si ya está contabilizada, ' +
        'anula su asiento y lo rehace (el gasto total no cambia). Lee la versión y envía ' +
        'If-Match. Errores: COST_CENTER_PROJECT_CONFLICT, COST_CENTER_INVOICE_KIND_INVALID, ' +
        'INVOICE_LINE_NOT_FOUND, COST_CENTER_INACTIVE, COST_CENTER_SPLIT_INVALID, ' +
        'COST_CENTER_SPLIT_UNBALANCED, FISCAL_PERIOD_CLOSED.',
      inputSchema: {
        invoiceId: uuid,
        ...reimputarCentrosFacturaSchema.innerType().shape,
      },
      annotations: { readOnlyHint: false, idempotentHint: true },
    },
    async ({ invoiceId, ...body }) =>
      ejecutar(() =>
        pedirVersionado<ReimputacionMultiCentroDto>(
          `/invoices/${invoiceId}/imputacion-centros`,
          {
            method: 'POST',
            body: JSON.stringify(reimputarCentrosFacturaSchema.parse(body)),
            headers: idem(),
          },
          async () =>
            versionValida(
              (await pedir<InvoiceDto>(`/invoices/${invoiceId}`)).version,
              'INVOICE_NOT_FOUND',
              'Factura no encontrada',
            ),
          'factura',
        ),
      ),
  );

  server.registerTool(
    'definir_segmentos_reparto',
    {
      title: 'Definir los segmentos de un ciclo de reparto',
      description:
        'Admin o gerente. El ciclo es el segmento 1; estos son el 2…n y se ejecutan en orden, ' +
        'repartiendo cada uno lo que le llega de los anteriores (cascada). Lista vacía = ciclo ' +
        'simple. Reglas: un emisor en un solo segmento y sin retorno a emisores anteriores ' +
        '(ALLOCATION_SEGMENT_INVALID). Con reciproco=true (Fase 24) los segmentos pueden ' +
        'repartirse entre sí (Informática ↔ Administración) y la ejecución itera hasta converger ' +
        'al céntimo (maxIteraciones 1–1000, por defecto 200); el coste debe llegar a un receptor ' +
        'final. Lee la versión del ciclo y envía If-Match.',
      inputSchema: {
        cicloId: uuid,
        segmentos: z.array(segmentoRepartoSchema).max(20),
        reciproco: z.boolean().optional(),
        maxIteraciones: z.number().int().min(1).max(1000).optional(),
      },
      annotations: { readOnlyHint: false, idempotentHint: true },
    },
    async ({ cicloId, segmentos, reciproco, maxIteraciones }) =>
      ejecutar(() =>
        pedirVersionado<CicloRepartoDto>(
          `/control-analitico/ciclos/${cicloId}/segmentos`,
          {
            method: 'POST',
            body: JSON.stringify(
              segmentosCicloSchema.parse({
                segmentos,
                reciproco,
                maxIteraciones,
              }),
            ),
            headers: idem(),
          },
          async () =>
            versionValida(
              (
                await pedir<CicloRepartoDto>(
                  `/control-analitico/ciclos/${cicloId}`,
                )
              ).version,
              'ALLOCATION_CYCLE_NOT_FOUND',
              'Ciclo de reparto no encontrado',
            ),
          'ciclo',
        ),
      ),
  );

  server.registerTool(
    'presupuestos_centros_coste',
    {
      title: 'Presupuestos por centro de coste de un ejercicio',
      description:
        'Importes cargados por centro: mes 0 = anual (se reparte entre los meses sin importe ' +
        'propio) y 1–12 = del mes, con su versión.',
      inputSchema: { ejercicio: z.number().int().min(2000).max(2100) },
      annotations: { readOnlyHint: true },
    },
    async ({ ejercicio }) =>
      ejecutar(async () => ({
        presupuestos: await pedir<PresupuestoCentroDto[]>(
          `/control-analitico/presupuestos${query({ ejercicio })}`,
        ),
      })),
  );

  server.registerTool(
    'registrar_presupuesto_centro',
    {
      title: 'Registrar o corregir el presupuesto de un centro',
      description:
        'Admin o gerente. Si ya hay importe para ese centro, ejercicio y mes lo corrige con ' +
        'If-Match; si no, lo crea con Idempotency-Key. Mes 0 = anual.',
      inputSchema: presupuestoCentroCreateSchema.shape,
      annotations: { readOnlyHint: false, idempotentHint: true },
    },
    async (body) =>
      ejecutar(async () => {
        const d = presupuestoCentroCreateSchema.parse(body);
        const existente = (
          await pedir<PresupuestoCentroDto[]>(
            `/control-analitico/presupuestos${query({ ejercicio: d.ejercicio })}`,
          )
        ).find((p) => p.centroId === d.centroId && p.mes === d.mes);
        if (existente) {
          return pedirVersionado<PresupuestoCentroDto>(
            `/control-analitico/presupuestos/${existente.id}`,
            {
              method: 'PATCH',
              body: JSON.stringify(
                presupuestoCentroUpdateSchema.parse({
                  importe: d.importe,
                  notas: d.notas,
                }),
              ),
            },
            async () =>
              versionValida(
                existente.version,
                'COST_CENTER_BUDGET_NOT_FOUND',
                'Presupuesto no encontrado',
              ),
            'presupuesto',
          );
        }
        return pedir<PresupuestoCentroDto>('/control-analitico/presupuestos', {
          method: 'POST',
          body: JSON.stringify(d),
          headers: idem(),
        });
      }),
  );

  server.registerTool(
    'presupuesto_vs_real_centros',
    {
      title: 'Real frente a presupuesto por centro de coste',
      description:
        'De enero a mesHasta: presupuesto, real (coste primario + recibido por repartos), ' +
        'desviación, % de consumo y semáforo (dentro, alerta, excedido, sin presupuesto), con ' +
        'serie mensual y totales.',
      inputSchema: {
        ejercicio: z.number().int().min(2000).max(2100),
        mesHasta: z.number().int().min(1).max(12).optional(),
        centroId: uuid.optional(),
        umbralAlertaPct: z.number().min(1).max(100).optional(),
      },
      annotations: { readOnlyHint: true },
    },
    async (q) =>
      ejecutar(() =>
        pedir<PresupuestoCentrosRealDto>(
          `/control-analitico/presupuestos/control${query(presupuestoCentrosQuerySchema.parse(q))}`,
        ),
      ),
  );
}
