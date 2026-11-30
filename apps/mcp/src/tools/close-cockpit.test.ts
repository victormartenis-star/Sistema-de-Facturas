import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { registrarCloseCockpit } from './close-cockpit';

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
  registrarCloseCockpit(server);
  return mapa;
}

function json(cuerpo: unknown, estado = 200): Response {
  return new Response(JSON.stringify(cuerpo), {
    status: estado,
    headers: { 'Content-Type': 'application/json' },
  });
}

describe('herramientas MCP del Close Cockpit', () => {
  const fetchMock = vi.fn();
  beforeEach(() => {
    fetchMock.mockReset();
    vi.stubGlobal('fetch', fetchMock);
  });
  afterEach(() => vi.unstubAllGlobals());
  const cabeceras = (i: number) =>
    (fetchMock.mock.calls[i][1] as RequestInit).headers as Record<
      string,
      string
    >;

  it('cockpit del mes o resumen del ejercicio en structuredContent', async () => {
    fetchMock.mockResolvedValueOnce(
      json({ estado: 'bloqueado', bloqueos: ['x'] }),
    );
    const r = await herramientas().get('cockpit_cierre')!({
      ejercicio: 2026,
      mes: 3,
    });
    expect(r.structuredContent).toEqual({
      estado: 'bloqueado',
      bloqueos: ['x'],
    });
    expect(String(fetchMock.mock.calls[0][0])).toContain('/cierre/2026/3');
    fetchMock.mockResolvedValueOnce(json({ ejercicio: 2026, meses: [] }));
    const res = await herramientas().get('cockpit_cierre')!({
      ejercicio: 2026,
    });
    expect(res.structuredContent).toEqual({ ejercicio: 2026, meses: [] });
  });

  it('firmar: sin If-Match si la tarea nunca se firmó; con If-Match si tiene versión', async () => {
    fetchMock
      .mockResolvedValueOnce(
        json({ tareas: [{ codigo: 'revision_gerencia', version: 0 }] }),
      )
      .mockResolvedValueOnce(json({ estado: 'listo' }));
    await herramientas().get('firmar_tarea_cierre')!({
      ejercicio: 2026,
      mes: 3,
      codigo: 'revision_gerencia',
      estado: 'completada',
      evidencia: 'Revisado',
    });
    expect((fetchMock.mock.calls[1][1] as RequestInit).method).toBe('PUT');
    expect(cabeceras(1)['If-Match']).toBeUndefined();
    fetchMock.mockReset();
    fetchMock
      .mockResolvedValueOnce(
        json({ tareas: [{ codigo: 'revision_gerencia', version: 2 }] }),
      )
      .mockResolvedValueOnce(json({ estado: 'listo' }));
    await herramientas().get('firmar_tarea_cierre')!({
      ejercicio: 2026,
      mes: 3,
      codigo: 'revision_gerencia',
      estado: 'pendiente',
    });
    expect(cabeceras(1)['If-Match']).toBe('"2"');
  });

  it('firma sin evidencia: falla sin llamar a la API', async () => {
    const r = await herramientas().get('firmar_tarea_cierre')!({
      ejercicio: 2026,
      mes: 3,
      codigo: 'amortizacion',
      estado: 'completada',
    });
    expect(r.isError).toBe(true);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('cerrar con bloqueos: CLOSE_BLOCKED estructurado; POST con Idempotency-Key', async () => {
    fetchMock.mockResolvedValueOnce(
      json(
        {
          status: 409,
          errorCode: 'CLOSE_BLOCKED',
          detail: 'Pendientes',
          bloqueos: ['a'],
        },
        409,
      ),
    );
    const r = await herramientas().get('cerrar_periodo_cockpit')!({
      ejercicio: 2026,
      mes: 3,
    });
    expect(r.isError).toBe(true);
    expect(r.structuredContent).toMatchObject({ errorCode: 'CLOSE_BLOCKED' });
    expect(cabeceras(0)['Idempotency-Key']).toMatch(/^[0-9a-f-]{36}$/);
  });
});
