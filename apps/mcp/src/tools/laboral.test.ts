import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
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
  return mapa;
}

const json = (b: unknown, status = 200) =>
  new Response(JSON.stringify(b), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
const O = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const T = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const H = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
const P = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';

describe('herramientas MCP laborales PRL / CAE (Fase 20)', () => {
  const fetchMock = vi.fn();
  beforeEach(() => {
    fetchMock.mockReset();
    vi.stubGlobal('fetch', fetchMock);
  });
  afterEach(() => vi.unstubAllGlobals());

  it('registra las nueve herramientas (Fase 22: partes de maquinaria)', () => {
    expect([...herramientas().keys()].sort()).toEqual([
      'aprobar_parte_maquinaria',
      'aprobar_parte_personal',
      'asignar_trabajador_obra',
      'cambiar_habilitacion_cae',
      'estado_prl_cae_obra',
      'habilitar_subcontrata_cae',
      'registrar_parte_maquinaria',
      'registrar_parte_personal',
      'registrar_requisito_prl',
    ]);
  });

  it('estado: consulta con fecha y devuelve structuredContent completo', async () => {
    const estado = {
      projectId: O,
      fecha: '2026-10-15',
      controlActivo: true,
      projectVersion: 2,
      trabajadores: [],
      subcontratas: [],
      costeLaboral: {
        partes: 1,
        partesAprobados: 0,
        horas: 8,
        horasAprobadas: 0,
        coste: 160,
        costeAprobado: 0,
      },
      resumen: { conforme: 0, con_avisos: 0, no_conforme: 0 },
    };
    fetchMock.mockResolvedValueOnce(json(estado));
    const r = await herramientas().get('estado_prl_cae_obra')!({
      projectId: O,
      fecha: '2026-10-15',
    });
    expect(fetchMock.mock.calls[0][0]).toContain(
      `/laboral/obras/${O}/estado?fecha=2026-10-15`,
    );
    expect(r.structuredContent).toEqual(estado);
  });

  it('asignar: envía Idempotency-Key y devuelve el bloqueo PRL con código y detalle', async () => {
    fetchMock.mockResolvedValueOnce(
      json(
        {
          status: 422,
          errorCode: 'PRL_DOCUMENTACION_NO_CONFORME',
          detail: 'Documentación PRL no conforme',
          bloqueos: [{ codigo: 'PRL_CADUCADO', mensaje: 'caducado' }],
        },
        422,
      ),
    );
    const r = await herramientas().get('asignar_trabajador_obra')!({
      projectId: O,
      trabajadorId: T,
      fechaDesde: '2026-10-01',
    });
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toContain(`/laboral/obras/${O}/asignaciones`);
    expect((init.headers as Record<string, string>)['Idempotency-Key']).toMatch(
      /^[0-9a-f-]{36}$/,
    );
    expect(JSON.parse(init.body as string)).not.toHaveProperty('projectId');
    expect(r.isError).toBe(true);
    expect(r.content[0].text).toContain('PRL_DOCUMENTACION_NO_CONFORME');
    expect(r.structuredContent).toMatchObject({
      errorCode: 'PRL_DOCUMENTACION_NO_CONFORME',
    });
  });

  it('cambiar habilitación: lee la versión de la lista y envía If-Match', async () => {
    fetchMock
      .mockResolvedValueOnce(json([{ id: H, version: 4 }]))
      .mockResolvedValueOnce(json({ id: H, version: 5, estado: 'suspendida' }));
    const r = await herramientas().get('cambiar_habilitacion_cae')!({
      projectId: O,
      habilitacionId: H,
      estado: 'suspendida',
      motivo: 'TC2 caducado',
    });
    const [url, init] = fetchMock.mock.calls[1] as [string, RequestInit];
    expect(url).toContain(`/laboral/cae/${H}`);
    expect(init.method).toBe('PATCH');
    expect((init.headers as Record<string, string>)['If-Match']).toBe('"4"');
    expect(r.structuredContent).toMatchObject({ version: 5 });
  });

  it('aprobar parte: sin versión válida no envía la aprobación', async () => {
    fetchMock.mockResolvedValueOnce(json([{ id: P, version: 0 }]));
    const r = await herramientas().get('aprobar_parte_personal')!({
      projectId: O,
      parteId: P,
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(r.isError).toBe(true);
    expect(r.content[0].text).toContain('PERSONNEL_REPORT_NOT_FOUND');
  });

  it('registrar parte: POST con Idempotency-Key', async () => {
    fetchMock.mockResolvedValueOnce(
      json({ id: P, totalCost: 213.35, version: 1 }, 201),
    );
    const r = await herramientas().get('registrar_parte_personal')!({
      projectId: O,
      workerName: 'Ana',
      workDate: '2026-10-15',
      ordinaryHours: 8,
      overtimeHours: 1.5,
      ordinaryRate: 21.4,
      overtimeRate: 28.1,
    });
    const [, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(init.method).toBe('POST');
    expect(
      (init.headers as Record<string, string>)['Idempotency-Key'],
    ).toBeDefined();
    expect(r.structuredContent).toMatchObject({ totalCost: 213.35 });
  });
});
