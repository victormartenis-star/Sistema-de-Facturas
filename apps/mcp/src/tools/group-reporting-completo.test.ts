import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { registrarGroupReportingAvanzado } from './group-reporting-avanzado';
import { registrarGroupReportingCompleto } from './group-reporting-completo';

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
  registrarGroupReportingCompleto(server);
  return mapa;
}

const json = (b: unknown, status = 200) =>
  new Response(JSON.stringify(b), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
const G = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const T = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';
const P = { grupoId: G, desde: '2026-01-01', hasta: '2026-12-31' };

const ajuste = (over: Record<string, unknown> = {}) => ({
  id: T,
  desde: P.desde,
  hasta: P.hasta,
  vendedor: G,
  comprador: G,
  moneda: 'EUR',
  cobroEnTransito: 1210,
  pagoEnTransito: 0,
  lineas: [],
  partidas: [],
  estado: 'aplicado',
  motivoAnulacion: null,
  aplicadoEn: '2026-12-01T10:00:00.000Z',
  version: 2,
  ...over,
});

describe('herramientas MCP de Group Reporting completo (Fase 23)', () => {
  const fetchMock = vi.fn();
  beforeEach(() => {
    fetchMock.mockReset();
    vi.stubGlobal('fetch', fetchMock);
  });
  afterEach(() => vi.unstubAllGlobals());

  it('registra las cinco herramientas', () => {
    expect([...herramientas().keys()].sort()).toEqual([
      'anular_ajuste_transito_intragrupo',
      'aplicar_ajustes_transito_intragrupo',
      'casacion_saldos_intragrupo',
      'cuentas_anuales_nofcac',
      'puesta_equivalencia_grupo',
    ]);
  });

  it('casación de saldos: GET con el periodo y resultado estructurado', async () => {
    fetchMock.mockResolvedValueOnce(
      json({ grupoId: G, ...P, pares: [], conDiferencias: false, totales: {} }),
    );
    const r = await herramientas().get('casacion_saldos_intragrupo')!(P);
    expect(fetchMock.mock.calls[0][0]).toContain(
      `/holding/grupos/${G}/intercompania/casacion-saldos?desde=2026-01-01&hasta=2026-12-31`,
    );
    expect(r.structuredContent).toMatchObject({ conDiferencias: false });
  });

  it('aplicar tránsito: POST con Idempotency-Key, sin grupoId en el cuerpo', async () => {
    fetchMock.mockResolvedValueOnce(
      json({
        grupoId: G,
        ...P,
        creados: 1,
        sustituidos: 0,
        sinCambios: 0,
        anulados: 0,
        eliminacionesSaldosAnuladas: 1,
        ajustes: [],
      }),
    );
    const r = await herramientas().get('aplicar_ajustes_transito_intragrupo')!(
      P,
    );
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toContain('/intercompania/ajustes-transito');
    expect(init.method).toBe('POST');
    expect((init.headers as Record<string, string>)['Idempotency-Key']).toMatch(
      /^[0-9a-f-]{36}$/,
    );
    expect(JSON.parse(init.body as string)).toEqual({
      desde: P.desde,
      hasta: P.hasta,
    });
    expect(r.structuredContent).toMatchObject({
      creados: 1,
      eliminacionesSaldosAnuladas: 1,
    });
  });

  it('aplicar tránsito: error de dominio con su código', async () => {
    fetchMock.mockResolvedValueOnce(
      json(
        {
          status: 422,
          errorCode: 'IC_TRANSIT_CURRENCY_MISMATCH',
          detail: 'Distinta moneda',
        },
        422,
      ),
    );
    const r = await herramientas().get('aplicar_ajustes_transito_intragrupo')!(
      P,
    );
    expect(r.isError).toBe(true);
    expect(r.content[0].text).toContain('IC_TRANSIT_CURRENCY_MISMATCH');
  });

  it('anular tránsito: lee la versión y envía If-Match', async () => {
    fetchMock.mockResolvedValueOnce(json([ajuste()])).mockResolvedValueOnce(
      json(
        ajuste({
          estado: 'anulado',
          motivoAnulacion: 'Revisión',
          version: 3,
        }),
      ),
    );
    const r = await herramientas().get('anular_ajuste_transito_intragrupo')!({
      ...P,
      id: T,
      motivo: 'Revisión',
    });
    const [url, init] = fetchMock.mock.calls[1] as [string, RequestInit];
    expect(url).toContain(`/intercompania/ajustes-transito/${T}/anular`);
    expect((init.headers as Record<string, string>)['If-Match']).toBe('"2"');
    expect(r.structuredContent).toMatchObject({
      estado: 'anulado',
      version: 3,
    });
  });

  it('anular tránsito inexistente: no envía nada y devuelve el código', async () => {
    fetchMock.mockResolvedValueOnce(json([]));
    const r = await herramientas().get('anular_ajuste_transito_intragrupo')!({
      ...P,
      id: T,
      motivo: 'Revisión',
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(r.isError).toBe(true);
    expect(r.content[0].text).toContain('IC_TRANSIT_ADJUSTMENT_NOT_FOUND');
  });

  it('puesta en equivalencia y cuentas anuales: lecturas estructuradas', async () => {
    fetchMock
      .mockResolvedValueOnce(
        json({ grupoId: G, ...P, sociedades: [], totales: {} }),
      )
      .mockResolvedValueOnce(
        json({ grupoId: G, ...P, comparativa: null, avisos: ['x'] }),
      );
    const pe = await herramientas().get('puesta_equivalencia_grupo')!(P);
    expect(fetchMock.mock.calls[0][0]).toContain('/puesta-equivalencia?');
    expect(pe.structuredContent).toMatchObject({ sociedades: [] });
    const n = await herramientas().get('cuentas_anuales_nofcac')!(P);
    expect(fetchMock.mock.calls[1][0]).toContain('/nofcac/completo?');
    expect(n.structuredContent).toMatchObject({ comparativa: null });
  });

  it('exportar NOFCAC completo: añade alcance a la URL y al resultado', async () => {
    const mapa = new Map<string, Manejador>();
    registrarGroupReportingAvanzado({
      registerTool: (nombre: string, _cfg: unknown, fn: Manejador) =>
        mapa.set(nombre, fn),
    } as unknown as McpServer);
    fetchMock.mockResolvedValueOnce(
      new Response(`${String.fromCharCode(0xfeff)}estado;clave\r\n`, {
        status: 200,
        headers: {
          'Content-Type': 'text/csv; charset=utf-8',
          'X-Content-SHA256': 'def',
        },
      }),
    );
    const r = await mapa.get('exportar_estados_nofcac')!({
      ...P,
      formato: 'csv',
      alcance: 'completo',
    });
    expect(fetchMock.mock.calls[0][0]).toContain(
      '&formato=csv&alcance=completo',
    );
    expect(r.structuredContent).toEqual({
      formato: 'csv',
      alcance: 'completo',
      sha256: 'def',
      contenido: 'estado;clave\r\n',
    });
  });
});
