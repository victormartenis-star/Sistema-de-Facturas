import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { registrarCoPa } from './co-pa';

type Handler = (
  args: Record<string, unknown>,
) => Promise<{ isError?: boolean; structuredContent?: unknown }>;
const ID = '20900000-0000-4000-8000-000000000001';

function herramientas() {
  const mapa = new Map<string, Handler>();
  registrarCoPa({
    registerTool: (name: string, _cfg: unknown, handler: Handler) =>
      mapa.set(name, handler),
  } as unknown as McpServer);
  return mapa;
}

describe('MCP CO-PA', () => {
  const fetchMock = vi.fn();
  beforeEach(() => {
    fetchMock.mockReset();
    vi.stubGlobal('fetch', fetchMock);
  });
  afterEach(() => vi.unstubAllGlobals());

  it('mantiene los céntimos exactos y transmite las dimensiones del cubo', async () => {
    const cubo = {
      unidad: 'centimos',
      filas: [{ previsto: { margen: '9007199254740993' } }],
    };
    fetchMock.mockResolvedValueOnce(Response.json(cubo));
    const r = await herramientas().get('consultar_cubo_co_pa')!({
      periodo: '2026-10',
      por: 'obra,centroCoste',
    });
    const url = new URL(String(fetchMock.mock.calls[0][0]));
    expect(url.pathname).toBe('/co-pa/cubo');
    expect(url.searchParams.get('por')).toBe('obra,centroCoste');
    expect(r.structuredContent).toEqual(cubo);
  });

  it('envía la clave en simulación y conciliación sin conversiones de importes', async () => {
    const datos = {
      periodo: '2026-10',
      sourceLineId: ID,
      drivers: [
        {
          driver: 'COSTE_DIRECTO',
          puntosBase: 10000,
          bases: [{ tipo: 'obra', id: ID, base: '0.1250' }],
        },
      ],
    };
    fetchMock
      .mockResolvedValueOnce(Response.json({ sourceCents: '101' }))
      .mockResolvedValueOnce(Response.json({ result: { wipFinal: '10000' } }));
    const tools = herramientas();
    expect(
      (await tools.get('simular_reparto_abc')!({ datos, clave: 'simular-1' }))
        .structuredContent,
    ).toEqual({ sourceCents: '101' });
    expect(
      (
        await tools.get('registrar_conciliacion_wip_pyg')!({
          periodo: datos.periodo,
          clave: 'conciliar-1',
        })
      ).structuredContent,
    ).toEqual({ result: { wipFinal: '10000' } });
    expect(new URL(String(fetchMock.mock.calls[0][0])).pathname).toBe(
      '/co-pa/abc/simular',
    );
    expect(fetchMock.mock.calls[0][1].headers['Idempotency-Key']).toBe(
      'simular-1',
    );
    expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toEqual(datos);
    expect(new URL(String(fetchMock.mock.calls[1][0])).pathname).toBe(
      '/co-pa/conciliaciones',
    );
    expect(fetchMock.mock.calls[1][1].headers['Idempotency-Key']).toBe(
      'conciliar-1',
    );
  });

  it('exige versión positiva y propaga el bloqueo del período como problema estructurado', async () => {
    const tools = herramientas();
    expect(
      (await tools.get('contabilizar_reparto_abc')!({ id: ID, version: 0 }))
        .structuredContent,
    ).toMatchObject({ status: 428 });
    expect(fetchMock).not.toHaveBeenCalled();
    const problema = {
      status: 409,
      errorCode: 'FISCAL_PERIOD_CLOSED',
      detail: 'Período cerrado',
      correlationId: 'ref-co-pa',
    };
    fetchMock.mockResolvedValueOnce(Response.json(problema, { status: 409 }));
    const r = await tools.get('revertir_reparto_abc')!({
      id: ID,
      version: 2,
      motivo: 'Ajuste de cálculo',
      clave: 'revertir-1',
    });
    expect(r).toMatchObject({ isError: true, structuredContent: problema });
    expect(fetchMock.mock.calls[0][1].headers).toMatchObject({
      'If-Match': '"2"',
      'Idempotency-Key': 'revertir-1',
    });
  });
});
