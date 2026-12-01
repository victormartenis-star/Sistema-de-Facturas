import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { registrarGrcExtendido } from './grc-extendido';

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
  registrarGrcExtendido(server);
  return mapa;
}

const json = (b: unknown, status = 200) =>
  new Response(JSON.stringify(b), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
const P = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
const Q = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee';
const V = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';

const propuesta = (over: Record<string, unknown> = {}) => ({
  id: Q,
  tipo: 'hito',
  lado: 'cobro',
  projectId: P,
  contactId: V,
  contactName: 'Promotora',
  avalId: null,
  fecha: '2026-12-01',
  importe: 50,
  motivo: 'Recepción provisional',
  estado: 'pendiente',
  vencimientoIds: [V],
  importes: [],
  liberacionId: null,
  motivoAnulacion: null,
  creadaPor: null,
  creadaEn: '2026-12-01T10:00:00.000Z',
  version: 2,
  ...over,
});

describe('herramientas MCP de GRC extendido (propuestas de liberación)', () => {
  const fetchMock = vi.fn();
  beforeEach(() => {
    fetchMock.mockReset();
    vi.stubGlobal('fetch', fetchMock);
  });
  afterEach(() => vi.unstubAllGlobals());

  it('registra las cuatro herramientas', () => {
    expect([...herramientas().keys()].sort()).toEqual([
      'anular_propuesta_liberacion',
      'ejecutar_propuesta_liberacion',
      'proponer_liberacion_retenciones',
      'propuestas_liberacion_retenciones',
    ]);
  });

  it('proponer: POST con Idempotency-Key y structuredContent completo', async () => {
    fetchMock.mockResolvedValueOnce(json(propuesta({ version: 1 }), 201));
    const r = await herramientas().get('proponer_liberacion_retenciones')!({
      projectId: P,
      tipo: 'hito',
      fecha: '2026-12-01',
      vencimientoIds: [V],
      motivo: 'Recepción provisional',
    });
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toContain(`/project-system/obras/${P}/liberaciones/propuestas`);
    expect(init.method).toBe('POST');
    expect((init.headers as Record<string, string>)['Idempotency-Key']).toMatch(
      /^[0-9a-f-]{36}$/,
    );
    expect(JSON.parse(init.body as string)).not.toHaveProperty('projectId');
    expect(r.isError).toBeFalsy();
    expect(r.structuredContent).toMatchObject({
      id: Q,
      estado: 'pendiente',
      importe: 50,
    });
  });

  it('ejecutar: lee la versión, envía If-Match y devuelve el error de la puerta con código', async () => {
    fetchMock.mockResolvedValueOnce(json([propuesta()])).mockResolvedValueOnce(
      json(
        {
          status: 409,
          errorCode: 'APPROVAL_PENDING',
          detail: 'Aprobación pendiente',
        },
        409,
      ),
    );
    const r = await herramientas().get('ejecutar_propuesta_liberacion')!({
      projectId: P,
      id: Q,
    });
    const init = fetchMock.mock.calls[1][1] as RequestInit;
    expect((init.headers as Record<string, string>)['If-Match']).toBe('"2"');
    expect(r.isError).toBe(true);
    expect(r.content[0].text).toContain('APPROVAL_PENDING');
  });

  it('ejecutar: sin la propuesta en la obra no envía nada (sin If-Match inventado)', async () => {
    fetchMock.mockResolvedValueOnce(json([]));
    const r = await herramientas().get('ejecutar_propuesta_liberacion')!({
      projectId: P,
      id: Q,
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(r.isError).toBe(true);
    expect(r.content[0].text).toContain('PS_PROPOSAL_NOT_FOUND');
  });

  it('anular: motivo validado y estructurado en la respuesta', async () => {
    fetchMock.mockResolvedValueOnce(json([propuesta()])).mockResolvedValueOnce(
      json(
        propuesta({
          estado: 'anulada',
          motivoAnulacion: 'Falta el acta',
          version: 3,
        }),
      ),
    );
    const r = await herramientas().get('anular_propuesta_liberacion')!({
      projectId: P,
      id: Q,
      motivo: 'Falta el acta',
    });
    const [url, init] = fetchMock.mock.calls[1] as [string, RequestInit];
    expect(url).toContain(`/liberaciones/propuestas/${Q}/anular`);
    expect(JSON.parse(init.body as string)).toEqual({
      motivo: 'Falta el acta',
    });
    expect(r.structuredContent).toMatchObject({
      estado: 'anulada',
      version: 3,
    });
  });
});
