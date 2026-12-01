import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { registrarEamAvanzado } from './eam-avanzado';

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
  registrarEamAvanzado(server);
  return mapa;
}

const json = (b: unknown, status = 200) =>
  new Response(JSON.stringify(b), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
const O = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const E = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const W = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
const cabeceras = (n: number, f: ReturnType<typeof vi.fn>) =>
  (f.mock.calls[n][1] as RequestInit).headers as Record<string, string>;

describe('herramientas MCP de EAM avanzado (Fase 16)', () => {
  const fetchMock = vi.fn();
  beforeEach(() => {
    fetchMock.mockReset();
    vi.stubGlobal('fetch', fetchMock);
  });
  afterEach(() => vi.unstubAllGlobals());

  it('consumir repuestos: lee la versión de la orden, If-Match e Idempotency-Key; error de stock con código', async () => {
    fetchMock
      .mockResolvedValueOnce(json({ id: O, version: 3 }))
      .mockResolvedValueOnce(
        json(
          {
            status: 409,
            errorCode: 'INSUFFICIENT_STOCK',
            detail: 'Stock insuficiente',
          },
          409,
        ),
      );
    const r = await herramientas().get('consumir_repuestos_orden')!({
      id: O,
      almacenId: W,
      fecha: '2026-10-10',
      lineas: [{ articuloId: E, cantidad: 2 }],
    });
    expect(String(fetchMock.mock.calls[1][0])).toContain(
      `/eam/ordenes/${O}/repuestos`,
    );
    expect(cabeceras(1, fetchMock)['If-Match']).toBe('"3"');
    expect(cabeceras(1, fetchMock)['Idempotency-Key']).toMatch(
      /^[0-9a-f-]{36}$/,
    );
    expect(r.isError).toBe(true);
    expect(r.structuredContent).toMatchObject({
      errorCode: 'INSUFFICIENT_STOCK',
    });
  });

  it('telemetría: lote validado, versión del equipo y resumen en structuredContent', async () => {
    fetchMock
      .mockResolvedValueOnce(json({ id: E, version: 7 }))
      .mockResolvedValueOnce(
        json({ equipoId: E, aceptadas: 1, rechazadas: 1, lineas: [] }),
      );
    const r = await herramientas().get('ingestar_telemetria_contador')!({
      id: E,
      fuente: 'CAN-bus',
      lecturas: [
        { tipo: 'horas', fecha: '2026-10-02', valor: 1048 },
        { tipo: 'horas', fecha: '2026-10-03', valor: 1121 },
      ],
    });
    expect(cabeceras(1, fetchMock)['If-Match']).toBe('"7"');
    expect(
      JSON.parse(String((fetchMock.mock.calls[1][1] as RequestInit).body)),
    ).toMatchObject({ fuente: 'CAN-bus' });
    expect(r.structuredContent).toMatchObject({ aceptadas: 1, rechazadas: 1 });
  });

  it('registro y tarifa sugerida: listas envueltas y query con el periodo', async () => {
    fetchMock
      .mockResolvedValueOnce(json([{ id: O, resultado: 'rechazada' }]))
      .mockResolvedValueOnce(json({ equipoId: E, tarifaSugerida: 5.5 }));
    const h = herramientas();
    const reg = await h.get('registro_telemetria_contador')!({ id: E });
    expect(reg.structuredContent).toMatchObject({
      registros: [{ resultado: 'rechazada' }],
    });
    const t = await h.get('tarifa_sugerida_equipo')!({
      id: E,
      desde: '2026-10-01',
      hasta: '2026-10-31',
      margenPct: 10,
    });
    expect(String(fetchMock.mock.calls[1][0])).toContain(
      `/eam/equipos/${E}/tarifa-sugerida?desde=2026-10-01&hasta=2026-10-31&margenPct=10`,
    );
    expect(t.structuredContent).toMatchObject({ tarifaSugerida: 5.5 });
  });

  it('aplicar tarifa: acción versionada; conflicto de versión con código', async () => {
    fetchMock
      .mockResolvedValueOnce(json({ id: E, version: 2 }))
      .mockResolvedValueOnce(
        json(
          {
            status: 409,
            errorCode: 'VERSION_CONFLICT',
            detail: 'Versión obsoleta',
          },
          409,
        ),
      );
    const r = await herramientas().get('aplicar_tarifa_interna')!({
      id: E,
      tarifaHora: 5.5,
      desde: '2026-11-01',
      motivo: 'TCO octubre',
    });
    expect(cabeceras(1, fetchMock)['If-Match']).toBe('"2"');
    expect(r.isError).toBe(true);
    expect(r.structuredContent).toMatchObject({
      errorCode: 'VERSION_CONFLICT',
    });
  });
});
