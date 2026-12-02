import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { registrarAprobaciones } from './aprobaciones';
import { registrarLaboral } from './laboral';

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
  registrarLaboral(server);
  registrarAprobaciones(server);
  return mapa;
}

function json(cuerpo: unknown, estado = 200): Response {
  return new Response(JSON.stringify(cuerpo), {
    status: estado,
    headers: { 'Content-Type': 'application/json' },
  });
}

const OBRA = '44444444-4444-4444-8444-444444444444';
const PARTE = '55555555-5555-4555-8555-555555555555';
const EQUIPO = '66666666-6666-4666-8666-666666666666';

describe('Fase 22 · herramientas MCP', () => {
  const fetchMock = vi.fn();
  beforeEach(() => {
    fetchMock.mockReset();
    vi.stubGlobal('fetch', fetchMock);
  });
  afterEach(() => vi.unstubAllGlobals());

  it('registrar_parte_maquinaria: sin tarifa (la pone el equipo), con Idempotency-Key', async () => {
    fetchMock.mockResolvedValueOnce(
      json({ id: PARTE, hourlyRate: 57.5, estadoAprobacion: 'pendiente' }),
    );
    const r = await herramientas().get('registrar_parte_maquinaria')!({
      projectId: OBRA,
      machineName: 'Retro',
      equipoId: EQUIPO,
      workDate: '2026-11-10',
      hoursUsed: 4,
    });
    expect(r.isError).toBeFalsy();
    expect(r.structuredContent).toMatchObject({
      hourlyRate: 57.5,
      estadoAprobacion: 'pendiente',
    });
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(String(url)).toContain('/partes-diarios/maquinaria');
    expect(init.method).toBe('POST');
    const cuerpo = JSON.parse(String(init.body));
    expect(cuerpo.hourlyRate).toBeUndefined();
    expect(cuerpo.ownership).toBeUndefined();
    expect((init.headers as Record<string, string>)['Idempotency-Key']).toMatch(
      /^[0-9a-f-]{36}$/,
    );
  });

  it('registrar_parte_maquinaria: el 409 de equipo en otra obra llega con su código', async () => {
    fetchMock.mockResolvedValueOnce(
      json(
        {
          status: 409,
          errorCode: 'PARTE_MAQUINARIA_EQUIPO_EN_OTRA_OBRA',
          detail: 'El 2026-11-10 el equipo está asignado a otra obra',
        },
        409,
      ),
    );
    const r = await herramientas().get('registrar_parte_maquinaria')!({
      projectId: OBRA,
      machineName: 'Retro',
      equipoId: EQUIPO,
      workDate: '2026-11-10',
      hoursUsed: 4,
      hourlyRate: 40,
    });
    expect(r.isError).toBe(true);
    expect(r.structuredContent).toMatchObject({
      errorCode: 'PARTE_MAQUINARIA_EQUIPO_EN_OTRA_OBRA',
    });
  });

  it('aprobar_parte_maquinaria: lee la versión y envía If-Match', async () => {
    fetchMock
      .mockResolvedValueOnce(json([{ id: PARTE, version: 3 }]))
      .mockResolvedValueOnce(
        json({ id: PARTE, version: 4, estadoAprobacion: 'aprobado' }),
      );
    const r = await herramientas().get('aprobar_parte_maquinaria')!({
      projectId: OBRA,
      parteId: PARTE,
    });
    expect(r.isError).toBeFalsy();
    expect(r.structuredContent).toMatchObject({ estadoAprobacion: 'aprobado' });
    expect(String(fetchMock.mock.calls[0][0])).toContain(
      `/partes-diarios/maquinaria?projectId=${OBRA}`,
    );
    const init = fetchMock.mock.calls[1][1] as RequestInit;
    expect((init.headers as Record<string, string>)['If-Match']).toBe('"3"');
  });

  it('aprobar_parte_maquinaria: sin versión válida no inventa If-Match', async () => {
    fetchMock.mockResolvedValueOnce(json([]));
    const r = await herramientas().get('aprobar_parte_maquinaria')!({
      projectId: OBRA,
      parteId: PARTE,
    });
    expect(r.isError).toBe(true);
    expect(r.structuredContent).toMatchObject({
      errorCode: 'MACHINERY_REPORT_NOT_FOUND',
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('umbrales_p2p: reúne las reglas de solicitudes y hojas de servicio', async () => {
    fetchMock
      .mockResolvedValueOnce(
        json([
          { id: 'r1', operacion: 'solicitud_compra', activa: true },
          { id: 'r2', operacion: 'solicitud_compra', activa: false },
        ]),
      )
      .mockResolvedValueOnce(json([]));
    const r = await herramientas().get('umbrales_p2p')!({});
    expect(r.isError).toBeFalsy();
    expect(r.structuredContent).toMatchObject({
      configurado: true,
      operaciones: [
        { operacion: 'solicitud_compra', reglasActivas: 1 },
        { operacion: 'hoja_servicio', reglasActivas: 0 },
      ],
    });
    expect(String(fetchMock.mock.calls[0][0])).toContain(
      'operacion=solicitud_compra',
    );
    expect(String(fetchMock.mock.calls[1][0])).toContain(
      'operacion=hoja_servicio',
    );
  });
});
