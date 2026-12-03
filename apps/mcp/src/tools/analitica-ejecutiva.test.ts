import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { registrarAnaliticaEjecutiva } from './analitica-ejecutiva';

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
  registrarAnaliticaEjecutiva(server);
  return mapa;
}

const json = (b: unknown, status = 200) =>
  new Response(JSON.stringify(b), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
const P = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const S = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const cabeceras = (init: RequestInit) =>
  (init.headers ?? {}) as Record<string, string>;
const llamada = (fm: ReturnType<typeof vi.fn>, n: number) =>
  fm.mock.calls[n] as [string, RequestInit];

describe('herramientas MCP de analítica ejecutiva (Fase 29)', () => {
  const fetchMock = vi.fn();
  beforeEach(() => {
    fetchMock.mockReset();
    vi.stubGlobal('fetch', fetchMock);
  });
  afterEach(() => vi.unstubAllGlobals());

  it('registra las ocho herramientas', () => {
    expect([...herramientas().keys()].sort()).toEqual([
      'actualizar_escenario_what_if',
      'calcular_escenario_what_if',
      'crear_escenario_what_if',
      'cuadro_ejecutivo',
      'eliminar_escenario_what_if',
      'escenarios_what_if',
      'evm_obra',
      'verificar_escenario_what_if',
    ]);
  });

  it('evm_obra: periodo en la query y structuredContent; error con código', async () => {
    const dto = {
      projectId: P,
      periodoCorte: '2026-11',
      actual: { cpi: null },
    };
    fetchMock.mockResolvedValueOnce(json(dto));
    const r = await herramientas().get('evm_obra')!({
      projectId: P,
      periodo: '2026-11',
    });
    expect(fetchMock.mock.calls[0][0]).toContain(
      `/projects/${P}/evm?periodo=2026-11`,
    );
    expect(r.structuredContent).toEqual(dto);

    fetchMock.mockResolvedValueOnce(
      json(
        {
          status: 400,
          errorCode: 'EVM_PERIODO_INVALIDO',
          detail: 'El periodo de corte es posterior al mes en curso',
        },
        400,
      ),
    );
    const e = await herramientas().get('evm_obra')!({
      projectId: P,
      periodo: '2999-01',
    });
    expect(e.isError).toBe(true);
    expect(e.structuredContent).toMatchObject({
      status: 400,
      errorCode: 'EVM_PERIODO_INVALIDO',
    });
  });

  it('cuadro_ejecutivo: traduce soloAlertas y sociedades a la query', async () => {
    fetchMock.mockResolvedValueOnce(json({ sociedades: [], avisos: [] }));
    const r = await herramientas().get('cuadro_ejecutivo')!({
      sociedades: 'todas',
      soloAlertas: true,
    });
    const url = fetchMock.mock.calls[0][0] as string;
    expect(url).toContain('/analitica-ejecutiva/cuadro?');
    expect(url).toContain('sociedades=todas');
    expect(url).toContain('soloAlertas=true');
    expect(r.structuredContent).toEqual({ sociedades: [], avisos: [] });
  });

  it('escenarios: la lista va en { items }', async () => {
    fetchMock.mockResolvedValueOnce(json([{ id: S }]));
    const r = await herramientas().get('escenarios_what_if')!({});
    expect(r.structuredContent).toEqual({ items: [{ id: S }] });
  });

  it('crear: POST con Idempotency-Key, sin If-Match y cuerpo validado', async () => {
    fetchMock.mockResolvedValueOnce(json({ id: S, version: 1 }, 201));
    await herramientas().get('crear_escenario_what_if')!({
      nombre: 'Subida MO',
      projectIds: [P],
      parametros: { costes: { manoObra: { pct: 10 } } },
    });
    const [url, init] = llamada(fetchMock, 0);
    expect(url).toContain('/analitica-ejecutiva/escenarios');
    expect(init.method).toBe('POST');
    expect(cabeceras(init)['Idempotency-Key']).toMatch(/^[0-9a-f-]{36}$/);
    expect(cabeceras(init)['If-Match']).toBeUndefined();
    const body = JSON.parse(init.body as string);
    expect(body.parametros.costes.manoObra).toEqual({ pct: 10, importe: 0 });
    expect(body.parametros.diasCobro).toBe(60);
  });

  it('calcular: lee la versión y manda If-Match + Idempotency-Key', async () => {
    fetchMock
      .mockResolvedValueOnce(json({ id: S, version: 3 }))
      .mockResolvedValueOnce(json({ id: S, estado: 'calculado', version: 4 }));
    const r = await herramientas().get('calcular_escenario_what_if')!({
      escenarioId: S,
    });
    const [url, init] = llamada(fetchMock, 1);
    expect(url).toContain(`/analitica-ejecutiva/escenarios/${S}/calcular`);
    expect(cabeceras(init)['If-Match']).toBe('"3"');
    expect(cabeceras(init)['Idempotency-Key']).toBeTruthy();
    expect(r.structuredContent).toMatchObject({ estado: 'calculado' });
  });

  it('versión no válida: error 404 con código y sin llamar a la mutación', async () => {
    fetchMock.mockResolvedValueOnce(json({ id: S, version: 0 }));
    const r = await herramientas().get('actualizar_escenario_what_if')!({
      escenarioId: S,
      nombre: 'x',
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(r.isError).toBe(true);
    expect(r.structuredContent).toMatchObject({
      status: 404,
      errorCode: 'WHAT_IF_ESCENARIO_NO_ENCONTRADO',
    });
  });

  it('eliminar: DELETE con If-Match y resultado estructurado', async () => {
    fetchMock
      .mockResolvedValueOnce(json({ id: S, version: 2 }))
      .mockResolvedValueOnce(new Response(null, { status: 204 }));
    const r = await herramientas().get('eliminar_escenario_what_if')!({
      escenarioId: S,
    });
    const [, init] = llamada(fetchMock, 1);
    expect(init.method).toBe('DELETE');
    expect(cabeceras(init)['If-Match']).toBe('"2"');
    expect(r.structuredContent).toEqual({ eliminado: true, id: S });
  });

  it('verificar: conflicto WHAT_IF_SIN_CALCULAR con código', async () => {
    fetchMock.mockResolvedValueOnce(
      json(
        {
          status: 409,
          errorCode: 'WHAT_IF_SIN_CALCULAR',
          detail: 'El escenario aún no se ha calculado',
        },
        409,
      ),
    );
    const r = await herramientas().get('verificar_escenario_what_if')!({
      escenarioId: S,
    });
    expect(r.isError).toBe(true);
    expect(r.structuredContent).toMatchObject({
      errorCode: 'WHAT_IF_SIN_CALCULAR',
    });
  });
});
