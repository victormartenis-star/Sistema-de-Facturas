import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { registrarPresupuestoClaseCoste } from './presupuesto-clase-coste';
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
  registrarPresupuestoClaseCoste(server);
  registrarControllingAvanzado(server);
  return mapa;
}

const json = (b: unknown, status = 200) =>
  new Response(JSON.stringify(b), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
const problema = (status: number, errorCode: string) =>
  new Response(JSON.stringify({ status, errorCode, detail: errorCode }), {
    status,
    headers: { 'Content-Type': 'application/problem+json' },
  });
const C = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
const D = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';
const F = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const L = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const P = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee';

describe('herramientas MCP de controlling analítico (Fase 24)', () => {
  const fetchMock = vi.fn();
  beforeEach(() => {
    fetchMock.mockReset();
    vi.stubGlobal('fetch', fetchMock);
  });
  afterEach(() => vi.unstubAllGlobals());

  it('registra las herramientas de presupuesto por clase', () => {
    const nombres = [...herramientas().keys()];
    expect(nombres).toEqual(
      expect.arrayContaining([
        'presupuestos_clase_coste',
        'registrar_presupuesto_clase',
        'presupuesto_clases_vs_real',
      ]),
    );
  });

  it('registrar: crea con Idempotency-Key si no existe', async () => {
    fetchMock.mockResolvedValueOnce(json([])).mockResolvedValueOnce(
      json({
        id: P,
        centroId: C,
        clase: '621',
        ejercicio: 2026,
        mes: 0,
        importe: 1200,
        notas: null,
        version: 1,
      }),
    );
    const r = await herramientas().get('registrar_presupuesto_clase')!({
      centroId: C,
      clase: '621',
      ejercicio: 2026,
      mes: 0,
      importe: 1200,
    });
    const [url, init] = fetchMock.mock.calls[1] as [string, RequestInit];
    expect(url).toContain('/control-analitico/presupuestos-clase');
    expect(init.method).toBe('POST');
    const headers = init.headers as Record<string, string>;
    expect(headers['Idempotency-Key']).toMatch(/^[0-9a-f-]{36}$/);
    expect(headers['If-Match']).toBeUndefined();
    expect(r.structuredContent).toMatchObject({ clase: '621', version: 1 });
  });

  it('registrar: corrige con If-Match si ya existe; sin versión válida no envía', async () => {
    const existente = {
      id: P,
      centroId: C,
      clase: '621',
      ejercicio: 2026,
      mes: 0,
      importe: 1200,
      notas: null,
      version: 2,
    };
    fetchMock
      .mockResolvedValueOnce(json([existente]))
      .mockResolvedValueOnce(json({ ...existente, importe: 2400, version: 3 }));
    const ok = await herramientas().get('registrar_presupuesto_clase')!({
      centroId: C,
      clase: '621',
      ejercicio: 2026,
      mes: 0,
      importe: 2400,
    });
    const [url, init] = fetchMock.mock.calls[1] as [string, RequestInit];
    expect(url).toContain(`/control-analitico/presupuestos-clase/${P}`);
    expect(init.method).toBe('PATCH');
    expect((init.headers as Record<string, string>)['If-Match']).toBe('"2"');
    expect(ok.structuredContent).toMatchObject({ version: 3 });

    fetchMock.mockReset();
    fetchMock.mockResolvedValueOnce(json([{ ...existente, version: 0 }]));
    const mal = await herramientas().get('registrar_presupuesto_clase')!({
      centroId: C,
      clase: '621',
      ejercicio: 2026,
      mes: 0,
      importe: 1,
    });
    expect(mal.isError).toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('control: devuelve structuredContent completo y errores con código', async () => {
    const dto = {
      ejercicio: 2026,
      mesHasta: 3,
      umbralAlertaPct: 90,
      centros: [
        {
          centroId: C,
          codigo: 'ADM',
          nombre: 'Administración',
          clases: [],
          sinClase: { real: 0, cuentas: [] },
          presupuestoCentro: null,
          diferenciaConCentro: null,
        },
      ],
    };
    fetchMock.mockResolvedValueOnce(json(dto));
    const r = await herramientas().get('presupuesto_clases_vs_real')!({
      ejercicio: 2026,
      mesHasta: 3,
    });
    expect(String(fetchMock.mock.calls[0][0])).toContain(
      '/control-analitico/presupuestos-clase/control?',
    );
    expect(r.structuredContent).toEqual(dto);

    fetchMock.mockResolvedValueOnce(problema(404, 'COST_CENTER_NOT_FOUND'));
    const e = await herramientas().get('presupuesto_clases_vs_real')!({
      ejercicio: 2026,
      centroId: D,
    });
    expect(e.isError).toBe(true);
    expect(JSON.stringify(e)).toContain('COST_CENTER_NOT_FOUND');
  });

  it('segmentos recíprocos y reimputación con reparto multi-centro', async () => {
    fetchMock
      .mockResolvedValueOnce(json({ id: C, version: 4 }))
      .mockResolvedValueOnce(json({ id: C, version: 5, reciproco: true }));
    const seg = await herramientas().get('definir_segmentos_reparto')!({
      cicloId: C,
      reciproco: true,
      maxIteraciones: 50,
      segmentos: [
        {
          nombre: 'ADM',
          criterio: 'porcentaje',
          emisores: [D],
          receptores: [
            { costCenterId: L, pesoPct: 10 },
            { projectId: P, pesoPct: 90 },
          ],
        },
      ],
    });
    const [, init] = fetchMock.mock.calls[1] as [string, RequestInit];
    expect(JSON.parse(init.body as string)).toMatchObject({
      reciproco: true,
      maxIteraciones: 50,
    });
    expect((init.headers as Record<string, string>)['If-Match']).toBe('"4"');
    expect(seg.structuredContent).toMatchObject({ reciproco: true });

    fetchMock.mockReset();
    fetchMock
      .mockResolvedValueOnce(json({ id: F, version: 2 }))
      .mockResolvedValueOnce(
        json({
          invoiceId: F,
          version: 3,
          cambios: [],
          traslados: [],
          asientoId: null,
          asientoAnuladoId: null,
        }),
      );
    await herramientas().get('reimputar_centros_factura')!({
      invoiceId: F,
      lineas: [
        {
          lineaId: L,
          reparto: [
            { costCenterId: C, pct: 50 },
            { costCenterId: D, pct: 50 },
          ],
        },
      ],
      motivo: 'Reparto por uso',
    });
    const [, init2] = fetchMock.mock.calls[1] as [string, RequestInit];
    expect(JSON.parse(init2.body as string).lineas[0].reparto).toHaveLength(2);
  });
});
