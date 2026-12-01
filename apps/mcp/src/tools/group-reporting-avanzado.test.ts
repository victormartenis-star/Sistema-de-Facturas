import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { registrarGroupReportingAvanzado } from './group-reporting-avanzado';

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
  registrarGroupReportingAvanzado(server);
  return mapa;
}

const json = (b: unknown, status = 200) =>
  new Response(JSON.stringify(b), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
const G = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const S = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const E = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
const P = { grupoId: G, desde: '2026-01-01', hasta: '2026-12-31' };

const eliminacion = (over: Record<string, unknown> = {}) => ({
  id: E,
  desde: P.desde,
  hasta: P.hasta,
  vendedor: G,
  comprador: S,
  tipo: 'operaciones',
  importe: 1530,
  diferencia: 30,
  lineas: [],
  estado: 'aplicada',
  motivoAnulacion: null,
  aplicadaEn: '2026-12-01T10:00:00.000Z',
  version: 3,
  ...over,
});

describe('herramientas MCP de Group Reporting avanzado (Fase 18)', () => {
  const fetchMock = vi.fn();
  beforeEach(() => {
    fetchMock.mockReset();
    vi.stubGlobal('fetch', fetchMock);
  });
  afterEach(() => vi.unstubAllGlobals());

  it('registra las nueve herramientas', () => {
    expect([...herramientas().keys()].sort()).toEqual([
      'anular_deterioro_fondo_comercio',
      'anular_eliminacion_intragrupo',
      'aplicar_eliminaciones_intragrupo',
      'casacion_intragrupo',
      'eliminaciones_intragrupo',
      'estados_nofcac',
      'exportar_estados_nofcac',
      'fondo_comercio_grupo',
      'registrar_deterioro_fondo_comercio',
    ]);
  });

  it('aplicar: POST con Idempotency-Key y resumen estructurado', async () => {
    fetchMock.mockResolvedValueOnce(
      json({
        grupoId: G,
        ...P,
        creadas: 2,
        sustituidas: 0,
        sinCambios: 0,
        anuladas: 0,
        eliminaciones: [],
      }),
    );
    const r = await herramientas().get('aplicar_eliminaciones_intragrupo')!(P);
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toContain(`/holding/grupos/${G}/intercompania/eliminaciones`);
    expect(init.method).toBe('POST');
    expect((init.headers as Record<string, string>)['Idempotency-Key']).toMatch(
      /^[0-9a-f-]{36}$/,
    );
    expect(JSON.parse(init.body as string)).toEqual({
      desde: P.desde,
      hasta: P.hasta,
    });
    expect(r.structuredContent).toMatchObject({ creadas: 2, sinCambios: 0 });
  });

  it('anular eliminación: lee la versión del periodo y envía If-Match', async () => {
    fetchMock
      .mockResolvedValueOnce(json([eliminacion()]))
      .mockResolvedValueOnce(
        json(
          eliminacion({
            estado: 'anulada',
            motivoAnulacion: 'Revisión',
            version: 4,
          }),
        ),
      );
    const r = await herramientas().get('anular_eliminacion_intragrupo')!({
      ...P,
      id: E,
      motivo: 'Revisión',
    });
    const [url, init] = fetchMock.mock.calls[1] as [string, RequestInit];
    expect(url).toContain(`/intercompania/eliminaciones/${E}/anular`);
    expect((init.headers as Record<string, string>)['If-Match']).toBe('"3"');
    expect(r.structuredContent).toMatchObject({
      estado: 'anulada',
      version: 4,
    });
  });

  it('anular eliminación inexistente: no envía nada y devuelve el código', async () => {
    fetchMock.mockResolvedValueOnce(json([]));
    const r = await herramientas().get('anular_eliminacion_intragrupo')!({
      ...P,
      id: E,
      motivo: 'Revisión',
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(r.isError).toBe(true);
    expect(r.content[0].text).toContain('INTERCOMPANY_ELIMINATION_NOT_FOUND');
  });

  it('deterioro: error de dominio con código RFC 7807', async () => {
    fetchMock.mockResolvedValueOnce(
      json(
        {
          status: 422,
          errorCode: 'GOODWILL_IMPAIRMENT_EXCEEDS',
          detail: 'Supera el valor neto',
        },
        422,
      ),
    );
    const r = await herramientas().get('registrar_deterioro_fondo_comercio')!({
      grupoId: G,
      companyId: S,
      fecha: '2026-06-30',
      importe: 50,
      motivo: 'Test de deterioro',
    });
    const init = fetchMock.mock.calls[0][1] as RequestInit;
    expect(JSON.parse(init.body as string)).not.toHaveProperty('grupoId');
    expect(r.isError).toBe(true);
    expect(r.content[0].text).toContain('GOODWILL_IMPAIRMENT_EXCEEDS');
  });

  it('exportar NOFCAC: contenido sin BOM y huella', async () => {
    fetchMock.mockResolvedValueOnce(
      new Response(`${String.fromCharCode(0xfeff)}estado;clave\r\n`, {
        status: 200,
        headers: {
          'Content-Type': 'text/csv; charset=utf-8',
          'X-Content-SHA256': 'abc',
        },
      }),
    );
    const r = await herramientas().get('exportar_estados_nofcac')!({
      ...P,
      formato: 'csv',
    });
    expect(fetchMock.mock.calls[0][0]).toContain(
      '/nofcac/exportar?desde=2026-01-01&hasta=2026-12-31&formato=csv',
    );
    expect(r.structuredContent).toEqual({
      formato: 'csv',
      sha256: 'abc',
      contenido: 'estado;clave\r\n',
    });
  });
});
