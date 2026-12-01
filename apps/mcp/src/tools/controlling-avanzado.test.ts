import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { registrarControllingAvanzado } from './controlling-avanzado';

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
  registrarControllingAvanzado(server);
  return mapa;
}

const json = (b: unknown, status = 200) =>
  new Response(JSON.stringify(b), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
const F = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const L = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const C = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
const B = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';

describe('herramientas MCP de controlling avanzado (Fase 19)', () => {
  const fetchMock = vi.fn();
  beforeEach(() => {
    fetchMock.mockReset();
    vi.stubGlobal('fetch', fetchMock);
  });
  afterEach(() => vi.unstubAllGlobals());

  it('registra las cinco herramientas', () => {
    expect([...herramientas().keys()].sort()).toEqual([
      'definir_segmentos_reparto',
      'presupuesto_vs_real_centros',
      'presupuestos_centros_coste',
      'registrar_presupuesto_centro',
      'reimputar_centros_factura',
    ]);
  });

  it('reimputar: lee la versión de la factura y envía If-Match e Idempotency-Key', async () => {
    fetchMock
      .mockResolvedValueOnce(json({ id: F, version: 3 }))
      .mockResolvedValueOnce(
        json({
          invoiceId: F,
          version: 4,
          cambios: [],
          traslados: [{ desde: null, hacia: C, importe: 100 }],
          asientoId: null,
          asientoAnuladoId: null,
        }),
      );
    const r = await herramientas().get('reimputar_centros_factura')!({
      invoiceId: F,
      lineas: [{ lineaId: L, costCenterId: C }],
      motivo: 'Reparto correcto',
    });
    const [url, init] = fetchMock.mock.calls[1] as [string, RequestInit];
    expect(url).toContain(`/invoices/${F}/imputacion-centros`);
    const headers = init.headers as Record<string, string>;
    expect(headers['If-Match']).toBe('"3"');
    expect(headers['Idempotency-Key']).toMatch(/^[0-9a-f-]{36}$/);
    expect(JSON.parse(init.body as string)).not.toHaveProperty('invoiceId');
    expect(r.structuredContent).toMatchObject({ version: 4 });
  });

  it('reimputar: sin versión válida no envía nada', async () => {
    fetchMock.mockResolvedValueOnce(json({ id: F, version: 0 }));
    const r = await herramientas().get('reimputar_centros_factura')!({
      invoiceId: F,
      lineas: [{ lineaId: L, costCenterId: C }],
      motivo: 'Reparto correcto',
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(r.isError).toBe(true);
    expect(r.content[0].text).toContain('INVOICE_NOT_FOUND');
  });

  it('presupuesto: corrige el existente con If-Match y devuelve el error con código', async () => {
    fetchMock
      .mockResolvedValueOnce(
        json([
          {
            id: B,
            centroId: C,
            ejercicio: 2026,
            mes: 3,
            importe: 500,
            notas: null,
            version: 2,
          },
        ]),
      )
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
    const r = await herramientas().get('registrar_presupuesto_centro')!({
      centroId: C,
      ejercicio: 2026,
      mes: 3,
      importe: 800,
    });
    const [url, init] = fetchMock.mock.calls[1] as [string, RequestInit];
    expect(url).toContain(`/control-analitico/presupuestos/${B}`);
    expect(init.method).toBe('PATCH');
    expect((init.headers as Record<string, string>)['If-Match']).toBe('"2"');
    expect(r.isError).toBe(true);
    expect(r.content[0].text).toContain('versión obsoleta');
  });

  it('real frente a presupuesto: query con los parámetros y structuredContent', async () => {
    fetchMock.mockResolvedValueOnce(
      json({
        ejercicio: 2026,
        mesHasta: 3,
        umbralAlertaPct: 90,
        centros: [],
        totales: {},
      }),
    );
    const r = await herramientas().get('presupuesto_vs_real_centros')!({
      ejercicio: 2026,
      mesHasta: 3,
    });
    expect(fetchMock.mock.calls[0][0]).toContain(
      '/control-analitico/presupuestos/control?ejercicio=2026&mesHasta=3&umbralAlertaPct=90',
    );
    expect(r.structuredContent).toMatchObject({ ejercicio: 2026, mesHasta: 3 });
  });
});
