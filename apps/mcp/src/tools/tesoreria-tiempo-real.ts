import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import {
  anularMovimientoPolizaSchema,
  conciliacionAutomaticaSchema,
  importarCamtIsoSchema,
  interesesPolizaQuerySchema,
  marcarImpresionTalonesSchema,
  movimientoPolizaSchema,
  posicionDivisasQuerySchema,
  reglaConciliacionCreateSchema,
  reglaConciliacionUpdateSchema,
  type ImportacionCamtIsoDto,
  type InteresesPolizaDto,
  type LineaCreditoDto,
  type MarcaImpresionTalonesDto,
  type MovimientoPolizaDto,
  type PosicionDivisasDto,
  type ReglaConciliacionDto,
  type ResultadoConciliacionAutomaticaDto,
  type TalonDto,
} from '@erp/shared';
import { ErrorApi, pedir, pedirVersionado, query } from '../api';
import { ejecutar } from '../comun';

const id = z.string().uuid();
const idem = () => ({ 'Idempotency-Key': randomUUID() });

type ResultadoMovimiento = {
  poliza: LineaCreditoDto;
  movimiento: MovimientoPolizaDto;
};

/**
 * Tesorería y banca en tiempo real (Fase 25): extractos intradía camt.052,
 * avisos camt.054 y camt.053 en la moneda de la cuenta (divisa con su tipo),
 * reglas y ejecución de la conciliación automática, posición en divisa,
 * movimientos contabilizados de las pólizas de crédito y marca de impresión
 * de talones. Todo por la API HTTP (deduplicación, contabilidad, versión,
 * período cerrado y auditoría los aplica el ERP).
 */
export function registrarTesoreriaTiempoReal(server: McpServer) {
  server.registerTool(
    'importar_camt_iso',
    {
      title: 'Importar camt.052 / camt.053 / camt.054 (ISO 20022)',
      description:
        'Extracto intradía (camt.052), de cierre (camt.053) o aviso de abono/adeudo (camt.054) de la cuenta, detectado por el elemento raíz. Solo apuntes contabilizados (BOOK). Si la cuenta opera en divisa, indica tipoCambio (divisa por 1 EUR): cada apunte guarda el importe original y su contravalor. El mismo fichero no se importa dos veces y un apunte ya importado (misma referencia del banco, p. ej. el intradía que luego llega en el cierre) se salta. Errores: BANK_XML_INVALID, BANK_STATEMENT_INVALID, BANK_STATEMENT_ACCOUNT_MISMATCH, BANK_STATEMENT_BALANCE_MISMATCH, BANK_STATEMENT_CURRENCY_MISMATCH, BANK_FX_RATE_REQUIRED, BANK_FX_RATE_INVALID.',
      inputSchema: importarCamtIsoSchema.shape,
      annotations: { readOnlyHint: false, idempotentHint: true },
    },
    async (body) =>
      ejecutar(() =>
        pedir<ImportacionCamtIsoDto>('/bank-reconciliation/importar-camt', {
          method: 'POST',
          body: JSON.stringify(importarCamtIsoSchema.parse(body)),
          headers: idem(),
        }),
      ),
  );

  server.registerTool(
    'reglas_conciliacion',
    {
      title: 'Reglas de conciliación bancaria automática',
      description:
        'Reglas generales y de la cuenta (si se indica), por prioridad: tolerancia de importe (comisión), ventana de fecha valor, puntuación mínima, referencia y NIF/tercero obligatorios, tipos de documento y versión.',
      inputSchema: { bankAccountId: id.optional() },
      annotations: { readOnlyHint: true },
    },
    async ({ bankAccountId }) =>
      ejecutar(async () => ({
        reglas: await pedir<ReglaConciliacionDto[]>(
          `/bank-reconciliation/reglas${query({ bankAccountId })}`,
        ),
      })),
  );

  server.registerTool(
    'crear_regla_conciliacion',
    {
      title: 'Crear una regla de conciliación automática',
      description:
        'Nombre único; sin cuenta, aplica a todas. Por defecto: prioridad 100, tolerancia 0 €, 7 días, puntuación 75 y todos los tipos. Error: BANK_RECON_RULE_DUPLICATE.',
      inputSchema: reglaConciliacionCreateSchema.shape,
      annotations: { readOnlyHint: false, idempotentHint: false },
    },
    async (body) =>
      ejecutar(() =>
        pedir<ReglaConciliacionDto>('/bank-reconciliation/reglas', {
          method: 'POST',
          body: JSON.stringify(reglaConciliacionCreateSchema.parse(body)),
          headers: idem(),
        }),
      ),
  );

  server.registerTool(
    'actualizar_regla_conciliacion',
    {
      title: 'Modificar o desactivar una regla de conciliación',
      description:
        'Lee la versión de la regla y envía If-Match. Errores: BANK_RECON_RULE_NOT_FOUND, BANK_RECON_RULE_DUPLICATE, VERSION_CONFLICT.',
      inputSchema: {
        id: id.describe('Id de la regla'),
        ...reglaConciliacionUpdateSchema.innerType().shape,
      },
      annotations: { readOnlyHint: false },
    },
    async ({ id: rid, ...body }) =>
      ejecutar(() =>
        pedirVersionado<ReglaConciliacionDto>(
          `/bank-reconciliation/reglas/${rid}`,
          {
            method: 'PATCH',
            body: JSON.stringify(reglaConciliacionUpdateSchema.parse(body)),
          },
          async () => {
            const r = (
              await pedir<ReglaConciliacionDto[]>('/bank-reconciliation/reglas')
            ).find((x) => x.id === rid);
            if (!r) {
              throw new ErrorApi(
                404,
                { errorCode: 'BANK_RECON_RULE_NOT_FOUND' },
                'Regla no encontrada',
              );
            }
            return r.version;
          },
          'regla',
        ),
      ),
  );

  server.registerTool(
    'conciliacion_automatica',
    {
      title: 'Ejecutar o simular la conciliación bancaria automática',
      description:
        'Aplica las reglas activas por prioridad a los movimientos pendientes de la cuenta. Empareja solo si el mejor candidato es único; lo ambiguo queda asistido. Cada emparejamiento se concilia con su comisión o diferencia de cambio, respetando el período cerrado (un fallo queda en el informe con su errorCode y no detiene el resto). Usa simular=true para ver el plan sin conciliar. Errores: BANK_RECON_NO_RULES, BANK_RECON_RULE_NOT_FOUND.',
      inputSchema: conciliacionAutomaticaSchema.shape,
      annotations: { readOnlyHint: false, destructiveHint: false },
    },
    async (body) =>
      ejecutar(() =>
        pedir<ResultadoConciliacionAutomaticaDto>(
          '/bank-reconciliation/automatica',
          {
            method: 'POST',
            body: JSON.stringify(conciliacionAutomaticaSchema.parse(body)),
            headers: idem(),
          },
        ),
      ),
  );

  server.registerTool(
    'posicion_divisas',
    {
      title: 'Posición y valoración de las cuentas en divisa',
      description:
        'Por cuenta en moneda extranjera: saldo de los apuntes en la divisa, contravalor histórico y, con tipos «USD:1.0845,GBP:0.8571» (divisa por 1 EUR), el contravalor actual y la diferencia latente (sin contabilizar). Error: BANK_FX_RATE_INVALID.',
      inputSchema: posicionDivisasQuerySchema.shape,
      annotations: { readOnlyHint: true },
    },
    async (q) =>
      ejecutar(() =>
        pedir<PosicionDivisasDto>(
          `/bank-reconciliation/posicion-divisas${query(q)}`,
        ),
      ),
  );

  server.registerTool(
    'movimientos_poliza',
    {
      title: 'Movimientos contabilizados de una póliza de crédito',
      description:
        'Disposiciones, amortizaciones, liquidaciones de intereses y comisiones con su asiento, dispuesto resultante, estado y versión.',
      inputSchema: { id: id.describe('Id de la póliza') },
      annotations: { readOnlyHint: true },
    },
    async ({ id: pid }) =>
      ejecutar(async () => ({
        movimientos: await pedir<MovimientoPolizaDto[]>(
          `/tesoreria/polizas/${pid}/movimientos`,
        ),
      })),
  );

  server.registerTool(
    'intereses_poliza',
    {
      title: 'Propuesta de liquidación de intereses de una póliza',
      description:
        'Intereses del período [desde, hasta) sobre el dispuesto diario (tramos), con el tipo de la póliza y base 360 (o 365). No contabiliza. Error: CREDIT_INTEREST_RATE_MISSING.',
      inputSchema: {
        id: id.describe('Id de la póliza'),
        ...interesesPolizaQuerySchema.innerType().shape,
      },
      annotations: { readOnlyHint: true },
    },
    async ({ id: pid, ...q }) =>
      ejecutar(() =>
        pedir<InteresesPolizaDto>(
          `/tesoreria/polizas/${pid}/intereses${query(q)}`,
        ),
      ),
  );

  server.registerTool(
    'registrar_movimiento_poliza',
    {
      title: 'Contabilizar un movimiento de póliza de crédito',
      description:
        'Disposición (5720 a 5201), amortización (5201 a 5720), intereses (6623 a 5720; sin importe se calculan del período; con periodoPactado: true y sin periodoDesde/periodoHasta liquida el siguiente periodo pactado de la póliza según su periodicidadIntereses, solo si la fecha alcanza su fin) o comisión (6260 a 5720) a su fecha, actualizando el dispuesto. Lee la versión de la póliza y envía If-Match. Errores: CREDIT_LINE_LIMIT_EXCEEDED, CREDIT_LINE_REPAYMENT_EXCEEDED, CREDIT_LINE_CANCELLED, CREDIT_MOVEMENT_DATE_INVALID, CREDIT_INTEREST_PERIOD_OPEN (periodo pactado aún abierto: periodoDesde, periodoHasta, fechaLiquidacion), CREDIT_INTEREST_ALREADY_SETTLED, CREDIT_INTEREST_RATE_MISSING, FISCAL_PERIOD_CLOSED, VERSION_CONFLICT.',
      inputSchema: {
        id: id.describe('Id de la póliza'),
        ...movimientoPolizaSchema.innerType().innerType().innerType().shape,
      },
      annotations: { readOnlyHint: false, idempotentHint: false },
    },
    async ({ id: pid, ...body }) =>
      ejecutar(() =>
        pedirVersionado<ResultadoMovimiento>(
          `/tesoreria/polizas/${pid}/movimientos`,
          {
            method: 'POST',
            body: JSON.stringify(movimientoPolizaSchema.parse(body)),
            headers: idem(),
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
    'anular_movimiento_poliza',
    {
      title: 'Anular un movimiento de póliza de crédito',
      description:
        'Contraasiento a la fecha indicada (o la del movimiento) y dispuesto revertido. Lee la versión del movimiento y envía If-Match. Errores: CREDIT_MOVEMENT_NOT_FOUND, CREDIT_MOVEMENT_CANCELLED, CREDIT_MOVEMENT_DATE_INVALID, FISCAL_PERIOD_CLOSED, VERSION_CONFLICT.',
      inputSchema: {
        id: id.describe('Id de la póliza'),
        movimientoId: id.describe('Id del movimiento'),
        ...anularMovimientoPolizaSchema.shape,
      },
      annotations: { readOnlyHint: false, destructiveHint: true },
    },
    async ({ id: pid, movimientoId, ...body }) =>
      ejecutar(() =>
        pedirVersionado<ResultadoMovimiento>(
          `/tesoreria/polizas/${pid}/movimientos/${movimientoId}/anular`,
          {
            method: 'POST',
            body: JSON.stringify(anularMovimientoPolizaSchema.parse(body)),
            headers: idem(),
          },
          async () => {
            const m = (
              await pedir<MovimientoPolizaDto[]>(
                `/tesoreria/polizas/${pid}/movimientos`,
              )
            ).find((x) => x.id === movimientoId);
            if (!m) {
              throw new ErrorApi(
                404,
                { errorCode: 'CREDIT_MOVEMENT_NOT_FOUND' },
                'Movimiento no encontrado',
              );
            }
            return m.version;
          },
          'movimiento de póliza',
        ),
      ),
  );

  server.registerTool(
    'marcar_impresion_talones',
    {
      title: 'Marcar talones como impresos o entregados al banco',
      description:
        'Talones emitidos vivos de una misma cuenta: quedan con fecha, número de impresiones, soporte (impresion | banco), referencia y la huella del soporte. No cambia su estado ni la contabilidad (5729 → 5720 sigue al compensar). Sin versión, se lee la actual de cada talón. Volver a marcar exige reimpresion con motivo. Errores: CHECK_NOT_FOUND, CHECK_PRINT_INVALID, CHECK_ALREADY_PRINTED, VERSION_CONFLICT.',
      inputSchema: marcarImpresionTalonesSchema.innerType().innerType().shape,
      annotations: { readOnlyHint: false, idempotentHint: false },
    },
    async (body) =>
      ejecutar(async () => {
        const d = marcarImpresionTalonesSchema.parse(body);
        const talones = await Promise.all(
          d.talones.map(async (t) => ({
            id: t.id,
            version:
              t.version ??
              (await pedir<TalonDto>(`/tesoreria/talones/${t.id}`)).version,
          })),
        );
        return pedir<MarcaImpresionTalonesDto>(
          '/tesoreria/soporte-talones/marcar',
          {
            method: 'POST',
            body: JSON.stringify({ ...d, talones }),
            headers: idem(),
          },
        );
      }),
  );
}
