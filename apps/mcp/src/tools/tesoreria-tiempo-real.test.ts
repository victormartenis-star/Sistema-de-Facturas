import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { registrarTesoreriaTiempoReal } from './tesoreria-tiempo-real';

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
  registrarTesoreriaTiempoReal(server);
  return mapa;
}

const json = (b: unknown, status = 200) =>
  new Response(JSON.stringify(b), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
const P = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const C = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const M = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
const XML = '<Document><BkToCstmrAcctRpt/></Document>';

describe('herramientas MCP de tesorería en tiempo real (Fase 25)', () => {
  const fetchMock = vi.fn();
  const cabeceras = (n: number) =>
    (fetchMock.mock.calls[n][1] as RequestInit).headers as Record<
      string,
      string
    >;
  const cuerpo = (n: number) =>
    JSON.parse(String((fetchMock.mock.calls[n][1] as RequestInit).body));
  beforeEach(() => {
    fetchMock.mockReset();
    vi.stubGlobal('fetch', fetchMock);
  });
  afterEach(() => vi.unstubAllGlobals());

  it('registra las 11 herramientas', () => {
    expect([...herramientas().keys()].sort()).toEqual([
      'actualizar_regla_conciliacion',
      'anular_movimiento_poliza',
      'conciliacion_automatica',
      'crear_regla_conciliacion',
      'importar_camt_iso',
      'intereses_poliza',
      'marcar_impresion_talones',
      'movimientos_poliza',
      'posicion_divisas',
      'registrar_movimiento_poliza',
      'reglas_conciliacion',
    ]);
  });

  it('camt.052 en divisa: Idempotency-Key, resumen estructurado y error con código', async () => {
    fetchMock
      .mockResolvedValueOnce(
        json({ statementId: P, tipo: 'camt052', moneda: 'USD', imported: 1 }),
      )
      .mockResolvedValueOnce(
        json(
          { status: 422, errorCode: 'BANK_FX_RATE_REQUIRED', detail: 'Tipo' },
          422,
        ),
      );
    const h = herramientas();
    const ok = await h.get('importar_camt_iso')!({
      bankAccountId: C,
      xml: XML,
      tipoCambio: 1.1,
    });
    expect(String(fetchMock.mock.calls[0][0])).toContain(
      '/bank-reconciliation/importar-camt',
    );
    expect(cabeceras(0)['Idempotency-Key']).toMatch(/^[0-9a-f-]{36}$/);
    expect(cuerpo(0)).toMatchObject({ tipoCambio: 1.1 });
    expect(ok.structuredContent).toMatchObject({
      tipo: 'camt052',
      imported: 1,
    });
    const mal = await h.get('importar_camt_iso')!({
      bankAccountId: C,
      xml: XML,
    });
    expect(mal.isError).toBe(true);
    expect(mal.structuredContent).toMatchObject({
      errorCode: 'BANK_FX_RATE_REQUIRED',
    });
  });

  it('reglas: crea con valores por defecto y actualiza con If-Match de la versión leída', async () => {
    fetchMock
      .mockResolvedValueOnce(json({ id: P, version: 1 }))
      .mockResolvedValueOnce(json([{ id: P, version: 3 }]))
      .mockResolvedValueOnce(json({ id: P, version: 4, activa: false }));
    const h = herramientas();
    await h.get('crear_regla_conciliacion')!({ nombre: 'Exacta' });
    expect(cuerpo(0)).toMatchObject({
      nombre: 'Exacta',
      prioridad: 100,
      puntuacionMinima: 75,
    });
    const r = await h.get('actualizar_regla_conciliacion')!({
      id: P,
      activa: false,
    });
    expect(cabeceras(2)['If-Match']).toBe('"3"');
    expect(r.structuredContent).toMatchObject({ version: 4, activa: false });
  });

  it('conciliación automática y posición en divisa devuelven structuredContent completo', async () => {
    fetchMock
      .mockResolvedValueOnce(
        json({
          bankAccountId: C,
          simulado: true,
          conciliados: 0,
          resultados: [{ estado: 'simulado', diferenciaCambio: -10 }],
          asistidos: [],
          sinCandidato: [],
        }),
      )
      .mockResolvedValueOnce(
        json({ cuentas: [], diferenciaLatenteTotal: 0, monedasSinTipo: [] }),
      );
    const h = herramientas();
    const r = await h.get('conciliacion_automatica')!({
      bankAccountId: C,
      simular: true,
    });
    expect(cuerpo(0)).toEqual({ bankAccountId: C, simular: true });
    expect(r.structuredContent).toMatchObject({
      simulado: true,
      resultados: [{ estado: 'simulado', diferenciaCambio: -10 }],
    });
    const pos = await h.get('posicion_divisas')!({ tipos: 'USD:1.1' });
    expect(String(fetchMock.mock.calls[1][0])).toContain('tipos=USD%3A1.1');
    expect(pos.structuredContent).toMatchObject({ diferenciaLatenteTotal: 0 });
  });

  it('pólizas: movimiento con If-Match de la póliza y anulación con la del movimiento', async () => {
    fetchMock
      .mockResolvedValueOnce(json([{ id: P, version: 2 }]))
      .mockResolvedValueOnce(
        json({ poliza: { id: P, version: 3 }, movimiento: { id: M } }),
      )
      .mockResolvedValueOnce(json([{ id: M, version: 1 }]))
      .mockResolvedValueOnce(
        json({ poliza: { id: P }, movimiento: { id: M, estado: 'anulado' } }),
      )
      .mockResolvedValueOnce(json({ intereses: 60, tramos: [] }));
    const h = herramientas();
    const r = await h.get('registrar_movimiento_poliza')!({
      id: P,
      tipo: 'disposicion',
      fecha: '2026-11-02',
      importe: 1000,
    });
    expect(cabeceras(1)['If-Match']).toBe('"2"');
    expect(cabeceras(1)['Idempotency-Key']).toBeDefined();
    expect(r.structuredContent).toMatchObject({ poliza: { version: 3 } });
    const a = await h.get('anular_movimiento_poliza')!({
      id: P,
      movimientoId: M,
      motivo: 'Duplicado',
    });
    expect(String(fetchMock.mock.calls[3][0])).toContain(
      `/movimientos/${M}/anular`,
    );
    expect(cabeceras(3)['If-Match']).toBe('"1"');
    expect(a.structuredContent).toMatchObject({
      movimiento: { estado: 'anulado' },
    });
    const i = await h.get('intereses_poliza')!({
      id: P,
      desde: '2026-11-01',
      hasta: '2026-12-01',
    });
    expect(String(fetchMock.mock.calls[4][0])).toContain(
      'desde=2026-11-01&hasta=2026-12-01',
    );
    expect(i.structuredContent).toMatchObject({ intereses: 60 });
  });

  it('Fase 39: liquidación del periodo pactado; periodo abierto con errorCode', async () => {
    fetchMock
      .mockResolvedValueOnce(json([{ id: P, version: 4 }]))
      .mockResolvedValueOnce(
        json({ poliza: { id: P, version: 5 }, movimiento: { id: M } }, 201),
      )
      .mockResolvedValueOnce(json([{ id: P, version: 5 }]))
      .mockResolvedValueOnce(
        json(
          {
            status: 422,
            errorCode: 'CREDIT_INTEREST_PERIOD_OPEN',
            detail: 'El periodo pactado no ha terminado',
            periodoDesde: '2027-01-01',
            periodoHasta: '2027-04-01',
            fechaLiquidacion: '2027-03-31',
          },
          422,
        ),
      );
    const h = herramientas();
    const ok = await h.get('registrar_movimiento_poliza')!({
      id: P,
      tipo: 'intereses',
      fecha: '2026-12-31',
      periodoPactado: true,
    });
    expect(cuerpo(1)).toEqual({
      tipo: 'intereses',
      fecha: '2026-12-31',
      periodoPactado: true,
    });
    expect(cabeceras(1)['If-Match']).toBe('"4"');
    expect(cabeceras(1)['Idempotency-Key']).toBeDefined();
    expect(ok.isError).toBeFalsy();
    const ko = await h.get('registrar_movimiento_poliza')!({
      id: P,
      tipo: 'intereses',
      fecha: '2027-01-15',
      periodoPactado: true,
    });
    expect(ko.isError).toBe(true);
    expect(ko.structuredContent).toMatchObject({
      errorCode: 'CREDIT_INTEREST_PERIOD_OPEN',
    });
  });

  it('marcar impresión: lee la versión de cada talón si falta', async () => {
    fetchMock
      .mockResolvedValueOnce(json({ id: M, version: 5 }))
      .mockResolvedValueOnce(
        json({ huella: 'h', talones: [{ id: M, impresiones: 1 }] }),
      );
    const h = herramientas();
    const r = await h.get('marcar_impresion_talones')!({
      talones: [{ id: M }],
      soporte: 'banco',
    });
    expect(cuerpo(1)).toMatchObject({
      talones: [{ id: M, version: 5 }],
      soporte: 'banco',
      reimpresion: false,
    });
    expect(r.structuredContent).toMatchObject({ huella: 'h' });
  });
});
