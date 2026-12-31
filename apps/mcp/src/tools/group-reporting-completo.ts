import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import {
  CODIGOS_ERROR_FASE23,
  anularAjusteTransitoSchema,
  aplicarAjustesTransitoSchema,
  periodoConsolidacionSchema,
  type AjusteTransitoDto,
  type AplicacionAjustesTransitoDto,
  type CasacionSaldosDto,
  type EstadosNofcacCompletosDto,
  type PuestaEquivalenciaGrupoDto,
} from '@erp/shared';
import { ErrorApi, pedir, pedirVersionado, query } from '../api';
import { ejecutar } from '../comun';

const idem = () => ({ 'Idempotency-Key': randomUUID() });
const uuid = z.string().uuid();
const fecha = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/)
  .describe('AAAA-MM-DD');
const periodo = { grupoId: uuid, desde: fecha, hasta: fecha };

/**
 * Group Reporting completo (Fase 23): casación de saldos recíprocos con
 * partidas en tránsito, su ajuste idempotente, puesta en equivalencia con
 * amortización de plusvalías y fondo de comercio implícito, y cuentas
 * anuales NOFCAC completas. Todo por la API HTTP; resultados estructurados.
 */
export function registrarGroupReportingCompleto(server: McpServer) {
  server.registerTool(
    'casacion_saldos_intragrupo',
    {
      title: 'Casación de saldos intragrupo y partidas en tránsito',
      description:
        'Por par vendedor → comprador, a la fecha `hasta`: pendiente de cobro y de pago, y la ' +
        'diferencia explicada al céntimo por factura (diferencia de importe, factura de un solo lado, ' +
        'cobro o pago en tránsito con su instrumento: transferencia, remesa, talón, compensación o anticipo), ' +
        'reciprocidad de anticipos, propuesta de ajuste (5790 contra 4300 / 4000) y ajuste ya aplicado. ' +
        'Fase 40: si vendedor y comprador tienen monedas distintas, `divisa` casa el par en la moneda de ' +
        'presentación con los tipos de cierre del grupo (céntimos en texto): cobro en tránsito en la moneda del ' +
        'vendedor, pago en tránsito en la del comprador y diferencia de cambio (partidas `diferencia_cambio`, ' +
        '6680 si el crédito convertido supera a la deuda, 7680 si no); `faltaTipoCierre` = true si falta el tipo.',
      inputSchema: periodo,
      annotations: { readOnlyHint: true },
    },
    async ({ grupoId, ...p }) =>
      ejecutar(() =>
        pedir<CasacionSaldosDto>(
          `/holding/grupos/${grupoId}/intercompania/casacion-saldos${query(periodoConsolidacionSchema.parse(p))}`,
        ),
      ),
  );

  server.registerTool(
    'aplicar_ajustes_transito_intragrupo',
    {
      title: 'Aplicar los ajustes de partidas en tránsito del periodo',
      description:
        'Admin o gerente. Persiste el ajuste de tránsito de cada par; re-ejecutar no duplica (sin cambios, ' +
        'sustituye o anula) y anula la eliminación de saldos aplicada que quede desfasada. Los pares con ' +
        'monedas distintas se ajustan en divisa (bloque `divisa` del ajuste, con su diferencia de cambio); ' +
        'si cambia el tipo de cierre, el ajuste se sustituye. Errores: CONSOLIDATION_PERIOD_CLOSED, ' +
        'FX_RATE_MISSING (falta el tipo de cierre de consolidación), HOLDING_COMPANY_ACCESS_DENIED.',
      inputSchema: periodo,
      annotations: { readOnlyHint: false, idempotentHint: true },
    },
    async ({ grupoId, ...p }) =>
      ejecutar(() =>
        pedir<AplicacionAjustesTransitoDto>(
          `/holding/grupos/${grupoId}/intercompania/ajustes-transito`,
          {
            method: 'POST',
            body: JSON.stringify(aplicarAjustesTransitoSchema.parse(p)),
            headers: idem(),
          },
        ),
      ),
  );

  server.registerTool(
    'anular_ajuste_transito_intragrupo',
    {
      title: 'Anular un ajuste de partidas en tránsito',
      description:
        'Admin o gerente. Lee la versión del periodo y envía If-Match. Errores: ' +
        'IC_TRANSIT_ADJUSTMENT_NOT_FOUND, IC_TRANSIT_ADJUSTMENT_CANCELLED, VERSION_CONFLICT, ' +
        'CONSOLIDATION_PERIOD_CLOSED.',
      inputSchema: {
        ...periodo,
        id: uuid.describe('Id del ajuste de tránsito'),
        ...anularAjusteTransitoSchema.shape,
      },
      annotations: { readOnlyHint: false, destructiveHint: true },
    },
    async ({ grupoId, desde, hasta, id, motivo }) =>
      ejecutar(() =>
        pedirVersionado<AjusteTransitoDto>(
          `/holding/grupos/${grupoId}/intercompania/ajustes-transito/${id}/anular`,
          {
            method: 'POST',
            body: JSON.stringify(anularAjusteTransitoSchema.parse({ motivo })),
            headers: idem(),
          },
          async () => {
            const a = (
              await pedir<AjusteTransitoDto[]>(
                `/holding/grupos/${grupoId}/intercompania/ajustes-transito${query({ desde, hasta })}`,
              )
            ).find((x) => x.id === id);
            const v = a?.version;
            if (typeof v !== 'number' || !Number.isInteger(v) || v < 1) {
              const mensaje = 'Ajuste de tránsito no encontrado en ese periodo';
              throw new ErrorApi(
                404,
                {
                  status: 404,
                  errorCode: CODIGOS_ERROR_FASE23.TRANSITO_NO_ENCONTRADO,
                  detail: mensaje,
                },
                mensaje,
              );
            }
            return v;
          },
          'ajuste de tránsito',
        ),
      ),
  );

  server.registerTool(
    'puesta_equivalencia_grupo',
    {
      title: 'Participaciones puestas en equivalencia',
      description:
        'Por asociada o multigrupo: plusvalías asignadas y fondo de comercio implícito, su amortización ' +
        '(anterior contra 1136 y del periodo contra 7609), deterioro (6965), resultado atribuido y valor ' +
        'de la participación (2400). Un periodo cerrado sale de su snapshot.',
      inputSchema: periodo,
      annotations: { readOnlyHint: true },
    },
    async ({ grupoId, ...p }) =>
      ejecutar(() =>
        pedir<PuestaEquivalenciaGrupoDto>(
          `/holding/grupos/${grupoId}/puesta-equivalencia${query(periodoConsolidacionSchema.parse(p))}`,
        ),
      ),
  );

  server.registerTool(
    'cuentas_anuales_nofcac',
    {
      title: 'Cuentas anuales consolidadas NOFCAC completas',
      description:
        'Balance y PyG con el ejercicio anterior (si hay detalle comparable), ECPN y EFE consolidados ' +
        'desde el balance de apertura (conciliados al céntimo) y desgloses de la memoria: perímetro, ' +
        'fondo de comercio, puesta en equivalencia, socios externos, eliminaciones y conversión. ' +
        'NOFCAC_SNAPSHOT_SIN_DETALLE en cierres antiguos.',
      inputSchema: periodo,
      annotations: { readOnlyHint: true },
    },
    async ({ grupoId, ...p }) =>
      ejecutar(() =>
        pedir<EstadosNofcacCompletosDto>(
          `/holding/grupos/${grupoId}/nofcac/completo${query(periodoConsolidacionSchema.parse(p))}`,
        ),
      ),
  );
}
