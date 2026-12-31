import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import {
  anularDeterioroFondoComercioSchema,
  anularEliminacionIntragrupoSchema,
  aplicarEliminacionesSchema,
  deterioroFondoComercioCreateSchema,
  periodoConsolidacionSchema,
  type AplicacionEliminacionesDto,
  type CasacionIntragrupoDto,
  type DeterioroFondoComercioDto,
  type EliminacionIntragrupoDto,
  type EstadosNofcacDto,
  type FondoComercioGrupoDto,
} from '@erp/shared';
import {
  ErrorApi,
  pedir,
  pedirExportacion,
  pedirVersionado,
  query,
} from '../api';
import { ejecutar } from '../comun';

const idem = () => ({ 'Idempotency-Key': randomUUID() });
const uuid = z.string().uuid();
const fecha = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/)
  .describe('AAAA-MM-DD');
const periodo = { grupoId: uuid, desde: fecha, hasta: fecha };

const noEncontrado = (codigo: string, mensaje: string) =>
  new ErrorApi(
    404,
    { status: 404, errorCode: codigo, detail: mensaje },
    mensaje,
  );

/** Versión entera positiva o error con código (nunca un If-Match inventado). */
function versionValida(v: unknown, codigo: string, mensaje: string): number {
  if (typeof v !== 'number' || !Number.isInteger(v) || v < 1) {
    throw noEncontrado(codigo, mensaje);
  }
  return v;
}

/**
 * Group Reporting avanzado (Fase 18): casación intragrupo documento a
 * documento, eliminaciones aplicadas (re-ejecutables sin duplicar), fondo de
 * comercio con amortización y deterioro, y estados consolidados NOFCAC.
 */
export function registrarGroupReportingAvanzado(server: McpServer) {
  server.registerTool(
    'casacion_intragrupo',
    {
      title: 'Casación intragrupo documento a documento',
      description:
        'Por par vendedor → comprador del perímetro: facturas casadas por número y la ' +
        'diferencia ventas − compras del periodo explicada al céntimo por clase ' +
        '(diferencia de importe, corte de periodo, solo en un lado). Moneda funcional de cada lado.',
      inputSchema: periodo,
      annotations: { readOnlyHint: true },
    },
    async ({ grupoId, ...p }) =>
      ejecutar(() =>
        pedir<CasacionIntragrupoDto>(
          `/holding/grupos/${grupoId}/intercompania/casacion${query(periodoConsolidacionSchema.parse(p))}`,
        ),
      ),
  );

  server.registerTool(
    'eliminaciones_intragrupo',
    {
      title: 'Eliminaciones intragrupo aplicadas del periodo',
      description:
        'Eliminaciones persistidas (aplicadas y anuladas) con sus líneas, importe y diferencia a 5550.',
      inputSchema: periodo,
      annotations: { readOnlyHint: true },
    },
    async ({ grupoId, ...p }) =>
      ejecutar(async () => ({
        eliminaciones: await pedir<EliminacionIntragrupoDto[]>(
          `/holding/grupos/${grupoId}/intercompania/eliminaciones${query(periodoConsolidacionSchema.parse(p))}`,
        ),
      })),
  );

  server.registerTool(
    'aplicar_eliminaciones_intragrupo',
    {
      title: 'Aplicar (persistir) las eliminaciones intragrupo del periodo',
      description:
        'Admin o gerente. Congela las eliminaciones vivas del periodo; re-ejecutar no duplica ' +
        '(sin cambios, sustituye las que cambiaron y anula las que ya no proceden). ' +
        'Errores: CONSOLIDATION_PERIOD_CLOSED, HOLDING_COMPANY_ACCESS_DENIED, FX_RATE_MISSING.',
      inputSchema: periodo,
      annotations: { readOnlyHint: false, idempotentHint: true },
    },
    async ({ grupoId, ...p }) =>
      ejecutar(() =>
        pedir<AplicacionEliminacionesDto>(
          `/holding/grupos/${grupoId}/intercompania/eliminaciones`,
          {
            method: 'POST',
            body: JSON.stringify(aplicarEliminacionesSchema.parse(p)),
            headers: idem(),
          },
        ),
      ),
  );

  server.registerTool(
    'anular_eliminacion_intragrupo',
    {
      title: 'Anular una eliminación intragrupo aplicada',
      description:
        'Admin o gerente. Lee la versión y envía If-Match; el consolidado vuelve a la eliminación viva. ' +
        'Errores: INTERCOMPANY_ELIMINATION_NOT_FOUND, INTERCOMPANY_ELIMINATION_CANCELLED, CONSOLIDATION_PERIOD_CLOSED.',
      inputSchema: {
        ...periodo,
        id: uuid.describe('Id de la eliminación'),
        ...anularEliminacionIntragrupoSchema.shape,
      },
      annotations: { readOnlyHint: false, destructiveHint: true },
    },
    async ({ grupoId, desde, hasta, id, motivo }) =>
      ejecutar(() =>
        pedirVersionado<EliminacionIntragrupoDto>(
          `/holding/grupos/${grupoId}/intercompania/eliminaciones/${id}/anular`,
          {
            method: 'POST',
            body: JSON.stringify(
              anularEliminacionIntragrupoSchema.parse({ motivo }),
            ),
            headers: idem(),
          },
          async () => {
            const e = (
              await pedir<EliminacionIntragrupoDto[]>(
                `/holding/grupos/${grupoId}/intercompania/eliminaciones${query({ desde, hasta })}`,
              )
            ).find((x) => x.id === id);
            return versionValida(
              e?.version,
              'INTERCOMPANY_ELIMINATION_NOT_FOUND',
              'Eliminación no encontrada en ese periodo',
            );
          },
          'eliminación',
        ),
      ),
  );

  server.registerTool(
    'fondo_comercio_grupo',
    {
      title: 'Fondo de comercio, socios externos y deterioro',
      description:
        'Primera consolidación por dependiente: PN a valor razonable, fondo de comercio o ' +
        'diferencia negativa, socios externos, amortización (anterior y del periodo), deterioros y valor neto.',
      inputSchema: periodo,
      annotations: { readOnlyHint: true },
    },
    async ({ grupoId, ...p }) =>
      ejecutar(() =>
        pedir<FondoComercioGrupoDto>(
          `/holding/grupos/${grupoId}/fondo-comercio${query(periodoConsolidacionSchema.parse(p))}`,
        ),
      ),
  );

  server.registerTool(
    'registrar_deterioro_fondo_comercio',
    {
      title: 'Registrar un deterioro del fondo de comercio',
      description:
        'Admin o gerente. Pérdida por deterioro (6900 / 2904) de una dependiente. Errores: ' +
        'GOODWILL_NOT_APPLICABLE, GOODWILL_IMPAIRMENT_EXCEEDS (supera el valor neto), ' +
        'GOODWILL_IMPAIRMENT_DATE_INVALID, CONSOLIDATION_PERIOD_CLOSED.',
      inputSchema: {
        grupoId: uuid,
        ...deterioroFondoComercioCreateSchema.shape,
      },
      annotations: { readOnlyHint: false, idempotentHint: false },
    },
    async ({ grupoId, ...body }) =>
      ejecutar(() =>
        pedir<DeterioroFondoComercioDto>(
          `/holding/grupos/${grupoId}/fondo-comercio/deterioros`,
          {
            method: 'POST',
            body: JSON.stringify(
              deterioroFondoComercioCreateSchema.parse(body),
            ),
            headers: idem(),
          },
        ),
      ),
  );

  server.registerTool(
    'anular_deterioro_fondo_comercio',
    {
      title: 'Anular un deterioro del fondo de comercio',
      description:
        'Admin o gerente. Lee la versión y envía If-Match. Errores: GOODWILL_IMPAIRMENT_NOT_FOUND, ' +
        'GOODWILL_IMPAIRMENT_CANCELLED, CONSOLIDATION_PERIOD_CLOSED.',
      inputSchema: {
        grupoId: uuid,
        id: uuid.describe('Id del deterioro'),
        ...anularDeterioroFondoComercioSchema.shape,
      },
      annotations: { readOnlyHint: false, destructiveHint: true },
    },
    async ({ grupoId, id, motivo }) =>
      ejecutar(() =>
        pedirVersionado<DeterioroFondoComercioDto>(
          `/holding/grupos/${grupoId}/fondo-comercio/deterioros/${id}/anular`,
          {
            method: 'POST',
            body: JSON.stringify(
              anularDeterioroFondoComercioSchema.parse({ motivo }),
            ),
            headers: idem(),
          },
          async () => {
            const d = (
              await pedir<DeterioroFondoComercioDto[]>(
                `/holding/grupos/${grupoId}/fondo-comercio/deterioros`,
              )
            ).find((x) => x.id === id);
            return versionValida(
              d?.version,
              'GOODWILL_IMPAIRMENT_NOT_FOUND',
              'Deterioro no encontrado en el grupo',
            );
          },
          'deterioro',
        ),
      ),
  );

  server.registerTool(
    'estados_nofcac',
    {
      title: 'Balance y PyG consolidados NOFCAC (RD 1159/2010)',
      description:
        'Estados consolidados con los epígrafes oficiales (modelo normal), con eliminaciones, ' +
        'fondo de comercio neto de amortización y deterioro, reservas en sociedades consolidadas ' +
        'y socios externos; cuadres y cuentas sin epígrafe. NOFCAC_SNAPSHOT_SIN_DETALLE en cierres antiguos.',
      inputSchema: periodo,
      annotations: { readOnlyHint: true },
    },
    async ({ grupoId, ...p }) =>
      ejecutar(() =>
        pedir<EstadosNofcacDto>(
          `/holding/grupos/${grupoId}/nofcac${query(periodoConsolidacionSchema.parse(p))}`,
        ),
      ),
  );

  server.registerTool(
    'exportar_estados_nofcac',
    {
      title: 'Exportar los estados NOFCAC (CSV o JSON)',
      description:
        'Exportación determinista: mismos saldos, mismos bytes; devuelve el contenido y su huella SHA-256 (queda auditada). ' +
        'alcance=completo (Fase 23) añade comparativa, ECPN, EFE y memoria consolidada.',
      inputSchema: {
        ...periodo,
        formato: z.enum(['csv', 'json']).default('csv'),
        alcance: z.enum(['basico', 'completo']).default('basico'),
      },
      annotations: { readOnlyHint: true },
    },
    async ({ grupoId, desde, hasta, formato, alcance }) =>
      ejecutar(async () => {
        const p = periodoConsolidacionSchema.parse({ desde, hasta });
        const r = await pedirExportacion(
          `/holding/grupos/${grupoId}/nofcac/exportar${query(
            alcance === 'completo'
              ? { ...p, formato, alcance }
              : { ...p, formato },
          )}`,
        );
        return alcance === 'completo'
          ? { formato, alcance, sha256: r.sha256, contenido: r.contenido }
          : { formato, sha256: r.sha256, contenido: r.contenido };
      }),
  );
}
