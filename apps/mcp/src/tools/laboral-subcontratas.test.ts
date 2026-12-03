import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { registrarLaboralSubcontratas } from './laboral-subcontratas';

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
  registrarLaboralSubcontratas(server);
  return mapa;
}

const json = (b: unknown, status = 200) =>
  new Response(JSON.stringify(b), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
const O = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const C = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const A = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
const cabeceras = (init: RequestInit) => init.headers as Record<string, string>;

describe('herramientas MCP laborales y de subcontratas (Fase 27)', () => {
  const fetchMock = vi.fn();
  beforeEach(() => {
    fetchMock.mockReset();
    vi.stubGlobal('fetch', fetchMock);
  });
  afterEach(() => vi.unstubAllGlobals());

  it('registra las seis herramientas', () => {
    expect([...herramientas().keys()].sort()).toEqual([
      'actividad_laboral_certificacion',
      'alertas_prl_cae',
      'configuracion_prl_cae',
      'configurar_prl_cae',
      'imputacion_laboral_obra',
      'revisar_alerta_prl_cae',
    ]);
  });

  it('imputación: pasa el período y devuelve structuredContent completo', async () => {
    const dto = {
      projectId: O,
      desde: '2026-10-01',
      hasta: '2026-10-31',
      costeImputableObra: 160,
      costeCubiertoCertificacion: 200,
      porPartida: [],
      porSubcontrata: [],
    };
    fetchMock.mockResolvedValueOnce(json(dto));
    const r = await herramientas().get('imputacion_laboral_obra')!({
      projectId: O,
      desde: '2026-10-01',
      hasta: '2026-10-31',
    });
    expect(fetchMock.mock.calls[0][0]).toContain(
      `/laboral/obras/${O}/imputacion?desde=2026-10-01&hasta=2026-10-31`,
    );
    expect(r.structuredContent).toEqual(dto);
  });

  it('actividad laboral de una certificación', async () => {
    fetchMock.mockResolvedValueOnce(
      json({ certificacionId: C, partesVinculados: 1, avisos: [] }),
    );
    const r = await herramientas().get('actividad_laboral_certificacion')!({
      certificacionId: C,
    });
    expect(fetchMock.mock.calls[0][0]).toContain(
      `/subcontratas/certificaciones/${C}/actividad-laboral`,
    );
    expect(r.structuredContent).toMatchObject({ partesVinculados: 1 });
  });

  it('configurar: sin versión guardada no envía If-Match', async () => {
    fetchMock
      .mockResolvedValueOnce(json({ modoPartes: 'obra', version: 0 }))
      .mockResolvedValueOnce(json({ modoPartes: 'bloqueo', version: 1 }));
    const r = await herramientas().get('configurar_prl_cae')!({
      modoPartes: 'bloqueo',
    });
    const [, init] = fetchMock.mock.calls[1] as [string, RequestInit];
    expect(init.method).toBe('PATCH');
    expect(cabeceras(init)['If-Match']).toBeUndefined();
    expect(r.structuredContent).toMatchObject({ version: 1 });
  });

  it('configurar: con versión positiva envía If-Match', async () => {
    fetchMock
      .mockResolvedValueOnce(json({ modoPartes: 'aviso', version: 3 }))
      .mockResolvedValueOnce(json({ modoPartes: 'bloqueo', version: 4 }));
    await herramientas().get('configurar_prl_cae')!({ exigirTc: true });
    const [, init] = fetchMock.mock.calls[1] as [string, RequestInit];
    expect(cabeceras(init)['If-Match']).toBe('"3"');
    expect(JSON.parse(init.body as string)).toEqual({ exigirTc: true });
  });

  it('alertas: lista en { items } con filtros', async () => {
    fetchMock.mockResolvedValueOnce(json([{ id: A, version: 1 }]));
    const r = await herramientas().get('alertas_prl_cae')!({
      estado: 'abierta',
      accion: 'certificacion_subcontrata',
    });
    expect(fetchMock.mock.calls[0][0]).toContain(
      '/laboral/alertas?estado=abierta&accion=certificacion_subcontrata',
    );
    expect(r.structuredContent).toEqual({ items: [{ id: A, version: 1 }] });
  });

  it('revisar: If-Match e Idempotency-Key; error con código si ya revisada', async () => {
    fetchMock
      .mockResolvedValueOnce(json([{ id: A, version: 2 }]))
      .mockResolvedValueOnce(
        json(
          {
            status: 409,
            errorCode: 'PRL_CAE_ALERTA_YA_REVISADA',
            detail: 'La alerta ya está revisada',
          },
          409,
        ),
      );
    const r = await herramientas().get('revisar_alerta_prl_cae')!({
      alertaId: A,
      nota: 'Revisada',
    });
    const [url, init] = fetchMock.mock.calls[1] as [string, RequestInit];
    expect(url).toContain(`/laboral/alertas/${A}/revisar`);
    expect(cabeceras(init)['If-Match']).toBe('"2"');
    expect(cabeceras(init)['Idempotency-Key']).toMatch(/^[0-9a-f-]{36}$/);
    expect(r.isError).toBe(true);
    expect(r.structuredContent).toMatchObject({
      errorCode: 'PRL_CAE_ALERTA_YA_REVISADA',
    });
  });

  it('revisar: alerta inexistente → error con código sin llamar al POST', async () => {
    fetchMock.mockResolvedValueOnce(json([]));
    const r = await herramientas().get('revisar_alerta_prl_cae')!({
      alertaId: A,
      nota: 'x',
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(r.structuredContent).toMatchObject({
      errorCode: 'PRL_CAE_ALERTA_NO_ENCONTRADA',
    });
  });
});
