import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { registrarObraDocumental } from './obra-documental';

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
  registrarObraDocumental(server);
  return mapa;
}

const json = (b: unknown, status = 200) =>
  new Response(JSON.stringify(b), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
const I = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const O = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';

describe('herramientas MCP de entidades documentales de obra (Fase 21)', () => {
  const fetchMock = vi.fn();
  beforeEach(() => {
    fetchMock.mockReset();
    vi.stubGlobal('fetch', fetchMock);
  });
  afterEach(() => vi.unstubAllGlobals());

  it('registra las cinco herramientas', () => {
    expect([...herramientas().keys()].sort()).toEqual([
      'actualizar_incidencia_prl',
      'contratos_obra',
      'firmar_acta_recepcion',
      'incidencias_prl',
      'registrar_incidencia_prl',
    ]);
  });

  it('listado: filtra por obra y devuelve las filas en structuredContent.items', async () => {
    fetchMock.mockResolvedValueOnce(json([{ id: I, version: 2 }]));
    const r = await herramientas().get('incidencias_prl')!({ projectId: O });
    expect(fetchMock.mock.calls[0][0]).toContain(
      `/incidencias-prl?projectId=${O}`,
    );
    expect(r.structuredContent).toEqual({ items: [{ id: I, version: 2 }] });
  });

  it('actualizar: lee la versión y envía If-Match; el conflicto llega con código', async () => {
    fetchMock
      .mockResolvedValueOnce(json({ id: I, version: 3 }))
      .mockResolvedValueOnce(
        json(
          { status: 409, errorCode: 'VERSION_CONFLICT', detail: 'Obsoleta' },
          409,
        ),
      );
    const r = await herramientas().get('actualizar_incidencia_prl')!({
      id: I,
      estado: 'cerrada',
    });
    const [url, init] = fetchMock.mock.calls[1] as [string, RequestInit];
    expect(url).toContain(`/incidencias-prl/${I}`);
    expect(init.method).toBe('PATCH');
    expect((init.headers as Record<string, string>)['If-Match']).toBe('"3"');
    expect(JSON.parse(init.body as string)).not.toHaveProperty('id');
    expect(r.isError).toBe(true);
  });

  it('firmar acta: sin versión válida no envía la firma', async () => {
    fetchMock.mockResolvedValueOnce(json({ id: I, version: 0 }));
    const r = await herramientas().get('firmar_acta_recepcion')!({ id: I });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(r.isError).toBe(true);
    expect(r.content[0].text).toContain('RECEPTION_ACT_NOT_FOUND');
  });

  it('firmar acta: POST con If-Match e Idempotency-Key', async () => {
    fetchMock
      .mockResolvedValueOnce(json({ id: I, version: 4 }))
      .mockResolvedValueOnce(
        json({ id: I, version: 5, estado: 'firmada_sin_reservas' }),
      );
    const r = await herramientas().get('firmar_acta_recepcion')!({ id: I });
    const [, init] = fetchMock.mock.calls[1] as [string, RequestInit];
    const h = init.headers as Record<string, string>;
    expect(h['If-Match']).toBe('"4"');
    expect(h['Idempotency-Key']).toMatch(/^[0-9a-f-]{36}$/);
    expect(r.structuredContent).toMatchObject({
      estado: 'firmada_sin_reservas',
    });
  });
});
