import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { registrarEamPredictivo } from './eam-predictivo';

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
  registrarEamPredictivo(server);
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
const A = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';
const cabeceras = (n: number, f: ReturnType<typeof vi.fn>) =>
  (f.mock.calls[n][1] as RequestInit).headers as Record<string, string>;
const cuerpo = (n: number, f: ReturnType<typeof vi.fn>) =>
  JSON.parse(String((f.mock.calls[n][1] as RequestInit).body));

describe('herramientas MCP de EAM predictivo (Fase 26)', () => {
  const fetchMock = vi.fn();
  beforeEach(() => {
    fetchMock.mockReset();
    vi.stubGlobal('fetch', fetchMock);
  });
  afterEach(() => vi.unstubAllGlobals());

  it('registra las diez herramientas', () => {
    expect([...herramientas().keys()].sort()).toEqual(
      [
        'anular_coste_operativo',
        'costes_operativos_equipo',
        'devolver_repuestos_orden',
        'evaluar_preventivo',
        'gestionar_alerta_iot',
        'ingestar_telemetria_iot',
        'liberar_reserva_repuestos',
        'listar_alertas_iot',
        'registrar_coste_operativo',
        'reservar_repuestos_orden',
      ].sort(),
    );
  });

  it('telemetría IoT: Idempotency-Key, ciclos y referencia; duplicada en structuredContent', async () => {
    fetchMock.mockResolvedValueOnce(
      json({ lectura: { id: A }, duplicada: true, alertas: [] }, 201),
    );
    const r = await herramientas().get('ingestar_telemetria_iot')!({
      equipoId: E,
      horasUso: 160,
      ciclos: 540,
      referencia: 'msg-2',
    });
    expect(String(fetchMock.mock.calls[0][0])).toContain(
      '/fleet-iot/telemetria',
    );
    expect(cabeceras(0, fetchMock)['Idempotency-Key']).toMatch(
      /^[0-9a-f-]{36}$/,
    );
    expect(cuerpo(0, fetchMock)).toMatchObject({
      ciclos: 540,
      referencia: 'msg-2',
    });
    expect(r.structuredContent).toMatchObject({ duplicada: true });
  });

  it('telemetría IoT: lectura futura con código RFC 7807', async () => {
    fetchMock.mockResolvedValueOnce(
      json(
        { status: 422, errorCode: 'IOT_READING_FUTURE', detail: 'Futura' },
        422,
      ),
    );
    const r = await herramientas().get('ingestar_telemetria_iot')!({
      equipoId: E,
      capturadoEn: '2999-01-01T00:00:00Z',
      horasUso: 1,
    });
    expect(r.isError).toBe(true);
    expect(r.structuredContent).toMatchObject({
      errorCode: 'IOT_READING_FUTURE',
    });
  });

  it('alertas: cerrar lee la versión y envía If-Match y notas; inexistente → ALERT_NOT_FOUND', async () => {
    fetchMock
      .mockResolvedValueOnce(json([{ id: A, version: 2 }]))
      .mockResolvedValueOnce(json({ id: A, estado: 'cerrada', version: 3 }));
    const h = herramientas();
    const r = await h.get('gestionar_alerta_iot')!({
      id: A,
      accion: 'cerrar',
      notas: 'Revisado',
    });
    expect(String(fetchMock.mock.calls[1][0])).toContain(
      `/fleet-iot/alertas/${A}/cerrar`,
    );
    expect(cabeceras(1, fetchMock)['If-Match']).toBe('"2"');
    expect(cuerpo(1, fetchMock)).toEqual({ notas: 'Revisado' });
    expect(r.structuredContent).toMatchObject({ estado: 'cerrada' });

    fetchMock.mockResolvedValueOnce(json([]));
    const no = await h.get('gestionar_alerta_iot')!({
      id: A,
      accion: 'reconocer',
    });
    expect(no.isError).toBe(true);
    expect(no.structuredContent).toMatchObject({
      errorCode: 'ALERT_NOT_FOUND',
    });
  });

  it('evaluar preventivo: valores por defecto y resultado estructurado', async () => {
    fetchMock.mockResolvedValueOnce(
      json({ evaluados: 2, generadas: 1, simulacion: false, lineas: [] }),
    );
    const r = await herramientas().get('evaluar_preventivo')!({});
    expect(cuerpo(0, fetchMock)).toMatchObject({
      soloAutomaticos: true,
      simular: false,
    });
    expect(r.structuredContent).toMatchObject({ generadas: 1 });
  });

  it('reservar y devolver: versión de la orden, If-Match; exceso con código', async () => {
    fetchMock
      .mockResolvedValueOnce(json({ id: O, version: 4 }))
      .mockResolvedValueOnce(json({ id: O, version: 5, reservas: [] }))
      .mockResolvedValueOnce(json({ id: O, version: 5 }))
      .mockResolvedValueOnce(
        json(
          {
            status: 422,
            errorCode: 'EAM_PARTS_RETURN_EXCEEDS',
            detail: 'Más de lo consumido',
          },
          422,
        ),
      );
    const h = herramientas();
    await h.get('reservar_repuestos_orden')!({
      id: O,
      almacenId: W,
      lineas: [{ articuloId: E, cantidad: 2 }],
    });
    expect(String(fetchMock.mock.calls[1][0])).toContain(
      `/eam/ordenes/${O}/reservas`,
    );
    expect(cabeceras(1, fetchMock)['If-Match']).toBe('"4"');
    const d = await h.get('devolver_repuestos_orden')!({
      id: O,
      almacenId: W,
      fecha: '2026-10-11',
      lineas: [{ articuloId: E, cantidad: 9 }],
    });
    expect(String(fetchMock.mock.calls[3][0])).toContain(
      `/eam/ordenes/${O}/repuestos/devolucion`,
    );
    expect(cabeceras(3, fetchMock)['If-Match']).toBe('"5"');
    expect(d.isError).toBe(true);
    expect(d.structuredContent).toMatchObject({
      errorCode: 'EAM_PARTS_RETURN_EXCEEDS',
    });
  });

  it('costes operativos: registro, lista envuelta y anulación con If-Match', async () => {
    fetchMock
      .mockResolvedValueOnce(json({ id: A, version: 1, precioLitro: 1.5 }, 201))
      .mockResolvedValueOnce(json([{ id: A, tipo: 'combustible' }]))
      .mockResolvedValueOnce(json({ id: A, anulado: true, version: 2 }));
    const h = herramientas();
    const c = await h.get('registrar_coste_operativo')!({
      id: E,
      tipo: 'combustible',
      fecha: '2026-10-15',
      importe: 150.4,
      litros: 100,
    });
    expect(c.structuredContent).toMatchObject({ precioLitro: 1.5 });
    const l = await h.get('costes_operativos_equipo')!({
      id: E,
      tipo: 'combustible',
    });
    expect(String(fetchMock.mock.calls[1][0])).toContain(
      `/eam/equipos/${E}/costes-operativos?tipo=combustible`,
    );
    expect(l.structuredContent).toMatchObject({
      costes: [{ tipo: 'combustible' }],
    });
    await h.get('anular_coste_operativo')!({
      id: A,
      version: 1,
      motivo: 'Ticket duplicado',
    });
    expect(cabeceras(2, fetchMock)['If-Match']).toBe('"1"');
    expect(cuerpo(2, fetchMock)).toEqual({ motivo: 'Ticket duplicado' });
  });

  it('seguro sin cobertura: la validación compartida lo rechaza sin llamar a la API', async () => {
    const r = await herramientas().get('registrar_coste_operativo')!({
      id: E,
      tipo: 'seguro',
      fecha: '2026-10-01',
      importe: 10,
    });
    expect(r.isError).toBe(true);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
