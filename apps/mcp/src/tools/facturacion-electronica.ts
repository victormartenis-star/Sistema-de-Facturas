import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import {
  ESTADOS_EFACTURA,
  ESTADOS_REGISTRO_FISCAL,
  SISTEMAS_FISCALES,
  efacturaAcuseSchema,
  efacturaAnularSchema,
  efacturaEnvioSchema,
  ejecucionLiquidacionAutoSchema,
  registroFiscalCreateSchema,
  registroFiscalRespuestaSchema,
  reglaLiquidacionAutoCreateSchema,
  reglaLiquidacionAutoUpdateSchema,
  type EFacturaDto,
  type EjecucionLiquidacionAutoDto,
  type RegistroFiscalDto,
  type ReglaLiquidacionAutoDto,
  type SimulacionLiquidacionAutoDto,
  type ValidacionEFacturaDto,
  type VerificacionCadenaFiscalDto,
} from '@erp/shared';
import { ErrorApi, pedir, pedirVersionado, query } from '../api';
import { ejecutar } from '../comun';

const uuid = z.string().uuid();
const idem = () => ({ 'Idempotency-Key': randomUUID() });

/** Exige una versión entera positiva antes de mandarla en `If-Match`. */
function versionPositiva(v: unknown, codigo: string, detail: string): number {
  if (typeof v !== 'number' || !Number.isInteger(v) || v < 1) {
    throw new ErrorApi(404, { status: 404, errorCode: codigo, detail }, detail);
  }
  return v;
}

/** Versión actual leída con un GET del recurso (404 con código si no existe). */
const versionDe = (url: string, codigo: string) => async () =>
  versionPositiva(
    (await pedir<{ version?: number }>(url)).version,
    codigo,
    'Recurso sin versión válida',
  );

/**
 * Fase 28 — e-factura Facturae (validación previa, emisión idempotente,
 * envío y acuse), libro de registros fiscales SII / VeriFactu con huella
 * encadenada y cobros/pagos automatizados por reglas. Las mutaciones envían
 * `Idempotency-Key` y, cuando el recurso tiene versión, `If-Match`. Los
 * errores llegan con `errorCode` (EFACTURA_NO_VALIDA,
 * REGISTRO_FISCAL_DUPLICADO, LIQ_AUTO_YA_EJECUTADA, FISCAL_PERIOD_CLOSED,
 * VERSION_CONFLICT…) en `structuredContent`.
 */
export function registrarFacturacionElectronica(server: McpServer) {
  /* ── e-factura ── */

  server.registerTool(
    'validar_efactura',
    {
      title: 'Validación previa de la e-factura (Facturae)',
      description:
        'Comprueba sin generar nada que la factura de venta puede emitirse como Facturae: ' +
        'estado emitido, NIF de emisor y receptor con dígito de control, número, fecha, ' +
        'líneas y cuadre de base, cuota, total y retención (en céntimos), rectificativa ' +
        'completa. Devuelve errores (bloquean) y avisos.',
      inputSchema: { invoiceId: uuid },
      annotations: { readOnlyHint: true },
    },
    async ({ invoiceId }) =>
      ejecutar(() =>
        pedir<ValidacionEFacturaDto>(
          `/invoices/${invoiceId}/efactura/validacion`,
        ),
      ),
  );

  server.registerTool(
    'generar_efactura',
    {
      title: 'Generar la e-factura (Facturae 3.2.2) de una factura de venta',
      description:
        'Valida y genera el XML determinista con su SHA-256. Si ya hay una e-factura viva ' +
        '(generada o enviada) la devuelve con reutilizada: true; tras un rechazo o anulación ' +
        'emite la siguiente (numeroEmision + 1). EFACTURA_NO_VALIDA con el detalle de errores.',
      inputSchema: { invoiceId: uuid },
      annotations: { readOnlyHint: false, idempotentHint: true },
    },
    async ({ invoiceId }) =>
      ejecutar(() =>
        pedir<EFacturaDto>(`/invoices/${invoiceId}/efactura`, {
          method: 'POST',
          body: '{}',
          headers: idem(),
        }),
      ),
  );

  server.registerTool(
    'efacturas',
    {
      title: 'E-facturas emitidas',
      description:
        'Lista las e-facturas con su estado (generada, enviada, aceptada, rechazada, ' +
        'anulada), emisión, huella SHA-256 del XML, canal y referencias. Solo obras accesibles.',
      inputSchema: {
        estado: z.enum(ESTADOS_EFACTURA).optional(),
        invoiceId: uuid.optional(),
        limite: z.number().int().min(1).max(500).optional(),
      },
      annotations: { readOnlyHint: true },
    },
    async (args) =>
      ejecutar(() => pedir<EFacturaDto[]>(`/efacturas${query(args)}`)),
  );

  server.registerTool(
    'enviar_efactura',
    {
      title: 'Registrar el envío de una e-factura',
      description:
        'generada → enviada, con canal (face, email, portal, otro) y referencia del envío. ' +
        'If-Match con la versión actual e Idempotency-Key. EFACTURA_TRANSICION_INVALIDA si no ' +
        'está generada.',
      inputSchema: { efacturaId: uuid, ...efacturaEnvioSchema.shape },
      annotations: { readOnlyHint: false, idempotentHint: true },
    },
    async ({ efacturaId, ...body }) =>
      ejecutar(() =>
        pedirVersionado<EFacturaDto>(
          `/efacturas/${efacturaId}/envio`,
          {
            method: 'POST',
            body: JSON.stringify(efacturaEnvioSchema.parse(body)),
            headers: idem(),
          },
          versionDe(`/efacturas/${efacturaId}`, 'EFACTURA_NO_ENCONTRADA'),
          'e-factura',
        ),
      ),
  );

  server.registerTool(
    'acuse_efactura',
    {
      title: 'Registrar el acuse (aceptada / rechazada) de una e-factura',
      description:
        'enviada → aceptada o rechazada (el rechazo exige motivo). If-Match e Idempotency-Key.',
      inputSchema: {
        efacturaId: uuid,
        ...efacturaAcuseSchema.innerType().shape,
      },
      annotations: { readOnlyHint: false, idempotentHint: true },
    },
    async ({ efacturaId, ...body }) =>
      ejecutar(() =>
        pedirVersionado<EFacturaDto>(
          `/efacturas/${efacturaId}/acuse`,
          {
            method: 'POST',
            body: JSON.stringify(efacturaAcuseSchema.parse(body)),
            headers: idem(),
          },
          versionDe(`/efacturas/${efacturaId}`, 'EFACTURA_NO_ENCONTRADA'),
          'e-factura',
        ),
      ),
  );

  server.registerTool(
    'anular_efactura',
    {
      title: 'Anular una e-factura generada y no enviada',
      description:
        'generada → anulada con motivo (mín. 5 caracteres). Permite emitir otra después. ' +
        'If-Match e Idempotency-Key.',
      inputSchema: { efacturaId: uuid, ...efacturaAnularSchema.shape },
      annotations: { readOnlyHint: false, idempotentHint: true },
    },
    async ({ efacturaId, ...body }) =>
      ejecutar(() =>
        pedirVersionado<EFacturaDto>(
          `/efacturas/${efacturaId}/anular`,
          {
            method: 'POST',
            body: JSON.stringify(efacturaAnularSchema.parse(body)),
            headers: idem(),
          },
          versionDe(`/efacturas/${efacturaId}`, 'EFACTURA_NO_ENCONTRADA'),
          'e-factura',
        ),
      ),
  );

  /* ── registro fiscal SII / VeriFactu ── */

  server.registerTool(
    'registros_fiscales',
    {
      title: 'Libro de registros fiscales SII / VeriFactu',
      description:
        'Registros con secuencia, huella y huella anterior (VeriFactu), tipo F1/R1-R4, estado ' +
        '(pendiente, remitido, aceptado, aceptado_con_errores, rechazado, error_envio, ' +
        'subsanado), intentos y respuesta. Solo obras accesibles.',
      inputSchema: {
        sistema: z.enum(SISTEMAS_FISCALES).optional(),
        estado: z.enum(ESTADOS_REGISTRO_FISCAL).optional(),
        invoiceId: uuid.optional(),
        limite: z.number().int().min(1).max(500).optional(),
      },
      annotations: { readOnlyHint: true },
    },
    async (args) =>
      ejecutar(() =>
        pedir<RegistroFiscalDto[]>(`/registros-fiscales${query(args)}`),
      ),
  );

  server.registerTool(
    'crear_registro_fiscal',
    {
      title: 'Registrar una factura en SII o VeriFactu',
      description:
        'Alta encadenada al final del libro: VeriFactu solo emitidas, con huella SHA-256 ' +
        'sobre la del registro anterior; SII emitidas o recibidas sin huella. No toca la ' +
        'factura ni su asiento. REGISTRO_FISCAL_DUPLICADO si ya tiene uno vivo.',
      inputSchema: registroFiscalCreateSchema.shape,
      annotations: { readOnlyHint: false, idempotentHint: true },
    },
    async (args) =>
      ejecutar(() =>
        pedir<RegistroFiscalDto>('/registros-fiscales', {
          method: 'POST',
          body: JSON.stringify(registroFiscalCreateSchema.parse(args)),
          headers: idem(),
        }),
      ),
  );

  server.registerTool(
    'remitir_registro_fiscal',
    {
      title: 'Remitir (o reintentar) un registro fiscal',
      description:
        'pendiente o error_envio → remitido, sumando un intento. Idempotency-Key: un reintento ' +
        'del mismo intento no suma dos veces. If-Match con la versión actual.',
      inputSchema: { registroId: uuid },
      annotations: { readOnlyHint: false, idempotentHint: true },
    },
    async ({ registroId }) =>
      ejecutar(() =>
        pedirVersionado<RegistroFiscalDto>(
          `/registros-fiscales/${registroId}/remitir`,
          { method: 'POST', body: '{}', headers: idem() },
          versionDe(
            `/registros-fiscales/${registroId}`,
            'REGISTRO_FISCAL_NO_ENCONTRADO',
          ),
          'registro fiscal',
        ),
      ),
  );

  server.registerTool(
    'respuesta_registro_fiscal',
    {
      title: 'Registrar la respuesta de la AEAT a un registro remitido',
      description:
        'remitido → aceptado, aceptado_con_errores, rechazado o error_envio (salvo aceptado, ' +
        'exige descripción). Código, descripción y CSV opcionales. If-Match e Idempotency-Key.',
      inputSchema: {
        registroId: uuid,
        ...registroFiscalRespuestaSchema.innerType().shape,
      },
      annotations: { readOnlyHint: false, idempotentHint: true },
    },
    async ({ registroId, ...body }) =>
      ejecutar(() =>
        pedirVersionado<RegistroFiscalDto>(
          `/registros-fiscales/${registroId}/respuesta`,
          {
            method: 'POST',
            body: JSON.stringify(registroFiscalRespuestaSchema.parse(body)),
            headers: idem(),
          },
          versionDe(
            `/registros-fiscales/${registroId}`,
            'REGISTRO_FISCAL_NO_ENCONTRADO',
          ),
          'registro fiscal',
        ),
      ),
  );

  server.registerTool(
    'subsanar_registro_fiscal',
    {
      title: 'Subsanar un registro rechazado o aceptado con errores',
      description:
        'El original pasa a subsanado y se encadena al final un registro de subsanación con ' +
        'los datos actuales de la factura. If-Match e Idempotency-Key.',
      inputSchema: { registroId: uuid },
      annotations: { readOnlyHint: false, idempotentHint: true },
    },
    async ({ registroId }) =>
      ejecutar(() =>
        pedirVersionado<RegistroFiscalDto>(
          `/registros-fiscales/${registroId}/subsanar`,
          { method: 'POST', body: '{}', headers: idem() },
          versionDe(
            `/registros-fiscales/${registroId}`,
            'REGISTRO_FISCAL_NO_ENCONTRADO',
          ),
          'registro fiscal',
        ),
      ),
  );

  server.registerTool(
    'verificar_cadena_fiscal',
    {
      title: 'Verificar la cadena de huellas VeriFactu',
      description:
        'Recalcula todas las huellas en orden de secuencia. integra: false con rotoEn ' +
        '(registro y motivo HUELLA, HUELLA_ANTERIOR o SECUENCIA) si algo se alteró.',
      inputSchema: {},
      annotations: { readOnlyHint: true },
    },
    async () =>
      ejecutar(() =>
        pedir<VerificacionCadenaFiscalDto>('/registros-fiscales/verificar'),
      ),
  );

  /* ── cobros y pagos automatizados ── */

  const BASE = '/treasury/liquidacion-automatica';

  server.registerTool(
    'reglas_liquidacion_auto',
    {
      title: 'Reglas de cobro/pago automático',
      description:
        'Dirección, medio de pago, cuenta, horizonte en días, importe máximo por ' +
        'vencimiento, obra, si incluye retenciones y si está activa.',
      inputSchema: {},
      annotations: { readOnlyHint: true },
    },
    async () =>
      ejecutar(async () => ({
        items: await pedir<ReglaLiquidacionAutoDto[]>(`${BASE}/reglas`),
      })),
  );

  server.registerTool(
    'crear_regla_liquidacion_auto',
    {
      title: 'Crear una regla de cobro/pago automático',
      description:
        'Admin o gerente. Nombre único. LIQ_AUTO_CUENTA_INVALIDA si la cuenta no existe o ' +
        'está inactiva. Idempotency-Key.',
      inputSchema: reglaLiquidacionAutoCreateSchema.shape,
      annotations: { readOnlyHint: false, idempotentHint: true },
    },
    async (args) =>
      ejecutar(() =>
        pedir<ReglaLiquidacionAutoDto>(`${BASE}/reglas`, {
          method: 'POST',
          body: JSON.stringify(reglaLiquidacionAutoCreateSchema.parse(args)),
          headers: idem(),
        }),
      ),
  );

  /** Versión de una regla (no hay GET individual: se busca en la lista). */
  const versionRegla = (reglaId: string) => async () => {
    const lista = await pedir<ReglaLiquidacionAutoDto[]>(`${BASE}/reglas`);
    return versionPositiva(
      lista.find((r) => r.id === reglaId)?.version,
      'LIQ_AUTO_REGLA_NO_ENCONTRADA',
      'Regla de liquidación automática no encontrada',
    );
  };

  server.registerTool(
    'actualizar_regla_liquidacion_auto',
    {
      title: 'Modificar o desactivar una regla de cobro/pago automático',
      description:
        'Admin o gerente. If-Match obligatorio con la versión actual.',
      inputSchema: {
        reglaId: uuid,
        ...reglaLiquidacionAutoUpdateSchema.innerType().shape,
      },
      annotations: { readOnlyHint: false, idempotentHint: true },
    },
    async ({ reglaId, ...body }) =>
      ejecutar(() =>
        pedirVersionado<ReglaLiquidacionAutoDto>(
          `${BASE}/reglas/${reglaId}`,
          {
            method: 'PATCH',
            body: JSON.stringify(reglaLiquidacionAutoUpdateSchema.parse(body)),
          },
          versionRegla(reglaId),
          'regla de liquidación automática',
        ),
      ),
  );

  server.registerTool(
    'simular_liquidacion_auto',
    {
      title: 'Simular una liquidación automática',
      description:
        'Qué vencimientos liquidaría la regla en la fecha (no futura), cuáles omitiría y por ' +
        'qué, y el total. Sin efectos.',
      inputSchema: { reglaId: uuid, ...ejecucionLiquidacionAutoSchema.shape },
      annotations: { readOnlyHint: true },
    },
    async ({ reglaId, fecha }) =>
      ejecutar(() =>
        pedir<SimulacionLiquidacionAutoDto>(
          `${BASE}/reglas/${reglaId}/simulacion${query({ fecha })}`,
        ),
      ),
  );

  server.registerTool(
    'ejecutar_liquidacion_auto',
    {
      title: 'Ejecutar una liquidación automática',
      description:
        'Liquida los vencimientos seleccionados en la fecha (una ejecución por regla y día: ' +
        'LIQ_AUTO_YA_EJECUTADA). Período contable abierto (FISCAL_PERIOD_CLOSED), sin ' +
        'sobrepagos; lo que falla (homologación, SoD, saldo) queda en omitidos con su código. ' +
        'If-Match con la versión de la regla e Idempotency-Key.',
      inputSchema: { reglaId: uuid, ...ejecucionLiquidacionAutoSchema.shape },
      annotations: { readOnlyHint: false, idempotentHint: true },
    },
    async ({ reglaId, fecha }) =>
      ejecutar(() =>
        pedirVersionado<EjecucionLiquidacionAutoDto>(
          `${BASE}/reglas/${reglaId}/ejecutar`,
          { method: 'POST', body: JSON.stringify({ fecha }), headers: idem() },
          versionRegla(reglaId),
          'regla de liquidación automática',
        ),
      ),
  );

  server.registerTool(
    'ejecuciones_liquidacion_auto',
    {
      title: 'Ejecuciones de liquidación automática',
      description:
        'Historial con estado (completada / con_omisiones), liquidadas, omitidas con motivo, ' +
        'importe total y liquidaciones creadas.',
      inputSchema: { reglaId: uuid.optional() },
      annotations: { readOnlyHint: true },
    },
    async ({ reglaId }) =>
      ejecutar(async () => ({
        items: await pedir<EjecucionLiquidacionAutoDto[]>(
          `${BASE}/ejecuciones${query({ reglaId })}`,
        ),
      })),
  );
}
