import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { registrarFacturacionElectronica } from './facturacion-electronica';

type Resultado = {
  content: Array<{ type: 'text'; text: string }>;
  isError?: boolean;
  structuredContent?: Record<string, unknown>;
};
type Manejador = (args: Record<string, unknown>) => Promise<Resultado>;

function herramientas(): Map<string, Manejador> {
  const mapa = new Map<string, Manejador>();
  const server = {
    registerTool: (nombre: string, _cfg: unknown, fn: Manejador) =>
      mapa.set(nombre, fn),
  } as unknown as McpServer;
  registrarFacturacionElectronica(server);
  return mapa;
}

const json = (b: unknown, status = 200) =>
  new Response(JSON.stringify(b), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
const F = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const E = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const R = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
const cabeceras = (init: RequestInit) => init.headers as Record<string, string>;
const llamada = (fm: ReturnType<typeof vi.fn>, n: number) =>
  fm.mock.calls[n] as [string, RequestInit];

describe('herramientas MCP de facturación electrónica y liquidación automática (Fase 28)', () => {
  const fetchMock = vi.fn();
  beforeEach(() => {
    fetchMock.mockReset();
    vi.stubGlobal('fetch', fetchMock);
  });
  afterEach(() => vi.unstubAllGlobals());

  it('registra las dieciocho herramientas', () => {
    expect([...herramientas().keys()].sort()).toEqual([
      'actualizar_regla_liquidacion_auto',
      'acuse_efactura',
      'anular_efactura',
      'crear_registro_fiscal',
      'crear_regla_liquidacion_auto',
      'efacturas',
      'ejecuciones_liquidacion_auto',
      'ejecutar_liquidacion_auto',
      'enviar_efactura',
      'generar_efactura',
      'registros_fiscales',
      'reglas_liquidacion_auto',
      'remitir_registro_fiscal',
      'respuesta_registro_fiscal',
      'simular_liquidacion_auto',
      'subsanar_registro_fiscal',
      'validar_efactura',
      'verificar_cadena_fiscal',
    ]);
  });

  it('validar: structuredContent con errores y avisos', async () => {
    const dto = {
      invoiceId: F,
      valida: false,
      errores: [{ codigo: 'X' }],
      avisos: [],
    };
    fetchMock.mockResolvedValueOnce(json(dto));
    const r = await herramientas().get('validar_efactura')!({ invoiceId: F });
    expect(fetchMock.mock.calls[0][0]).toContain(
      `/invoices/${F}/efactura/validacion`,
    );
    expect(r.structuredContent).toEqual(dto);
  });

  it('generar: POST con Idempotency-Key y sin If-Match; error 422 con código y detalle', async () => {
    fetchMock.mockResolvedValueOnce(
      json(
        {
          status: 422,
          errorCode: 'EFACTURA_NO_VALIDA',
          detail: 'La factura no supera la validación',
          errores: [{ codigo: 'EFACTURA_NIF_RECEPTOR_INVALIDO' }],
        },
        422,
      ),
    );
    const r = await herramientas().get('generar_efactura')!({ invoiceId: F });
    const [url, init] = llamada(fetchMock, 0);
    expect(url).toContain(`/invoices/${F}/efactura`);
    expect(init.method).toBe('POST');
    expect(cabeceras(init)['Idempotency-Key']).toMatch(/^[0-9a-f-]{36}$/);
    expect(cabeceras(init)['If-Match']).toBeUndefined();
    expect(r.isError).toBe(true);
    expect(r.structuredContent).toMatchObject({
      errorCode: 'EFACTURA_NO_VALIDA',
    });
  });

  it('enviar: lee la versión y manda If-Match + Idempotency-Key', async () => {
    fetchMock
      .mockResolvedValueOnce(json({ id: E, version: 1 }))
      .mockResolvedValueOnce(json({ id: E, estado: 'enviada', version: 2 }));
    const r = await herramientas().get('enviar_efactura')!({
      efacturaId: E,
      canal: 'face',
      referencia: 'FACE-1',
    });
    expect(fetchMock.mock.calls[0][0]).toContain(`/efacturas/${E}`);
    const [url, init] = llamada(fetchMock, 1);
    expect(url).toContain(`/efacturas/${E}/envio`);
    expect(cabeceras(init)['If-Match']).toBe('"1"');
    expect(cabeceras(init)['Idempotency-Key']).toBeTruthy();
    expect(JSON.parse(init.body as string)).toEqual({
      canal: 'face',
      referencia: 'FACE-1',
    });
    expect(r.structuredContent).toMatchObject({
      estado: 'enviada',
      version: 2,
    });
  });

  it('acuse: un rechazo sin motivo no llega a la API', async () => {
    fetchMock.mockResolvedValueOnce(json({ id: E, version: 2 }));
    const r = await herramientas().get('acuse_efactura')!({
      efacturaId: E,
      resultado: 'rechazada',
    });
    expect(r.isError).toBe(true);
    expect(
      fetchMock.mock.calls.every(([u]) => !String(u).endsWith('/acuse')),
    ).toBe(true);
  });

  it('versión no positiva → error con código y sin If-Match', async () => {
    fetchMock.mockResolvedValueOnce(json({ id: R, version: 0 }));
    const r = await herramientas().get('remitir_registro_fiscal')!({
      registroId: R,
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(r.structuredContent).toMatchObject({
      errorCode: 'REGISTRO_FISCAL_NO_ENCONTRADO',
    });
  });

  it('crear registro: Idempotency-Key; duplicado → error con código', async () => {
    fetchMock.mockResolvedValueOnce(
      json(
        {
          status: 409,
          errorCode: 'REGISTRO_FISCAL_DUPLICADO',
          detail: 'Ya registrado',
          registroId: R,
        },
        409,
      ),
    );
    const r = await herramientas().get('crear_registro_fiscal')!({
      invoiceId: F,
      sistema: 'verifactu',
    });
    const [, init] = llamada(fetchMock, 0);
    expect(JSON.parse(init.body as string)).toEqual({
      invoiceId: F,
      sistema: 'verifactu',
    });
    expect(cabeceras(init)['Idempotency-Key']).toBeTruthy();
    expect(r.isError).toBe(true);
    expect(r.structuredContent).toMatchObject({
      status: 409,
      errorCode: 'REGISTRO_FISCAL_DUPLICADO',
    });
  });

  it('respuesta y subsanación usan la versión del registro', async () => {
    fetchMock
      .mockResolvedValueOnce(json({ id: R, version: 3 }))
      .mockResolvedValueOnce(json({ id: R, estado: 'rechazado', version: 4 }))
      .mockResolvedValueOnce(json({ id: R, version: 4 }))
      .mockResolvedValueOnce(
        json({ id: 'nuevo', tipoRegistro: 'subsanacion' }),
      );
    const h = herramientas();
    await h.get('respuesta_registro_fiscal')!({
      registroId: R,
      resultado: 'rechazado',
      descripcion: 'NIF incorrecto',
    });
    expect(cabeceras(llamada(fetchMock, 1)[1])['If-Match']).toBe('"3"');
    const r = await h.get('subsanar_registro_fiscal')!({ registroId: R });
    const [url, init] = llamada(fetchMock, 3);
    expect(url).toContain(`/registros-fiscales/${R}/subsanar`);
    expect(cabeceras(init)['If-Match']).toBe('"4"');
    expect(r.structuredContent).toMatchObject({ tipoRegistro: 'subsanacion' });
  });

  it('verificar cadena y listas en { items }', async () => {
    fetchMock
      .mockResolvedValueOnce(json({ integra: false, rotoEn: { secuencia: 2 } }))
      .mockResolvedValueOnce(json([{ id: R }]));
    const h = herramientas();
    const v = await h.get('verificar_cadena_fiscal')!({});
    expect(v.structuredContent).toMatchObject({ integra: false });
    const l = await h.get('registros_fiscales')!({
      sistema: 'sii',
      estado: 'pendiente',
    });
    expect(fetchMock.mock.calls[1][0]).toContain(
      '/registros-fiscales?sistema=sii&estado=pendiente',
    );
    expect(l.structuredContent).toEqual({ items: [{ id: R }] });
  });

  it('ejecutar liquidación: versión de la regla, If-Match e Idempotency-Key; ya ejecutada → código', async () => {
    fetchMock
      .mockResolvedValueOnce(json([{ id: R, version: 2 }]))
      .mockResolvedValueOnce(
        json(
          {
            status: 409,
            errorCode: 'LIQ_AUTO_YA_EJECUTADA',
            detail: 'Ya ejecutada',
            ejecucionId: E,
          },
          409,
        ),
      );
    const r = await herramientas().get('ejecutar_liquidacion_auto')!({
      reglaId: R,
      fecha: '2026-12-01',
    });
    const [url, init] = llamada(fetchMock, 1);
    expect(url).toContain(
      `/treasury/liquidacion-automatica/reglas/${R}/ejecutar`,
    );
    expect(cabeceras(init)['If-Match']).toBe('"2"');
    expect(cabeceras(init)['Idempotency-Key']).toBeTruthy();
    expect(JSON.parse(init.body as string)).toEqual({ fecha: '2026-12-01' });
    expect(r.isError).toBe(true);
    expect(r.structuredContent).toMatchObject({
      status: 409,
      errorCode: 'LIQ_AUTO_YA_EJECUTADA',
    });
  });

  it('regla inexistente → error con código sin llamar a la mutación', async () => {
    fetchMock.mockResolvedValueOnce(json([]));
    const r = await herramientas().get('actualizar_regla_liquidacion_auto')!({
      reglaId: R,
      activa: false,
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(r.structuredContent).toMatchObject({
      errorCode: 'LIQ_AUTO_REGLA_NO_ENCONTRADA',
    });
  });

  it('simular: pasa la fecha y devuelve la simulación', async () => {
    fetchMock.mockResolvedValueOnce(
      json({ reglaId: R, total: 363, seleccionados: [] }),
    );
    const r = await herramientas().get('simular_liquidacion_auto')!({
      reglaId: R,
      fecha: '2026-12-01',
    });
    expect(fetchMock.mock.calls[0][0]).toContain(
      `/treasury/liquidacion-automatica/reglas/${R}/simulacion?fecha=2026-12-01`,
    );
    expect(r.structuredContent).toMatchObject({ total: 363 });
  });
});
