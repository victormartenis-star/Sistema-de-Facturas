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

  it('Fase 38.2: excepción justificada del devengo de intereses con su versión', async () => {
    fetchMock
      .mockResolvedValueOnce(
        json({
          tareas: [
            { codigo: 'revaloracion_divisas', version: 0 },
            { codigo: 'devengo_intereses_polizas', version: 1 },
          ],
        }),
      )
      .mockResolvedValueOnce(json({ estado: 'listo' }));
    await herramientas().get('firmar_tarea_cierre')!({
      ejercicio: 2026,
      mes: 11,
      codigo: 'devengo_intereses_polizas',
      estado: 'completada',
      evidencia: 'Póliza liquidada por el banco el día 30',
    });
    expect(new URL(fetchMock.mock.calls[1][0] as string).pathname).toBe(
      '/cierre/2026/11/tareas/devengo_intereses_polizas',
    );
    expect(cabeceras(1)['If-Match']).toBe('"1"');
  });

  it('Fase 39: excepción de periodificacion_complementaria y cierre_copa; código inexistente rechazado', async () => {
    for (const [codigo, version] of [
      ['periodificacion_complementaria', 0],
      ['cierre_copa', 3],
    ] as const) {
      fetchMock.mockReset();
      fetchMock
        .mockResolvedValueOnce(json({ tareas: [{ codigo, version }] }))
        .mockResolvedValueOnce(json({ estado: 'listo' }));
      const r = await herramientas().get('firmar_tarea_cierre')!({
        ejercicio: 2026,
        mes: 12,
        codigo,
        estado: 'completada',
        evidencia: 'CO-PA congelado antes de la complementaria; revisado',
      });
      expect(r.isError).toBeFalsy();
      expect(new URL(fetchMock.mock.calls[1][0] as string).pathname).toBe(
        `/cierre/2026/12/tareas/${codigo}`,
      );
      expect(cabeceras(1)['If-Match']).toBe(
        version > 0 ? `"${version}"` : undefined,
      );
    }
    fetchMock.mockReset();
    const ko = await herramientas().get('firmar_tarea_cierre')!({
      ejercicio: 2026,
      mes: 12,
      codigo: 'tarea_inventada',
      estado: 'completada',
      evidencia: 'x',
    });
    expect(ko.isError).toBe(true);
    expect(fetchMock).not.toHaveBeenCalled();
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

  it('cambiar política: sin If-Match en versión 0; con If-Match si existe', async () => {
    fetchMock
      .mockResolvedValueOnce(json({ modo: 'compatible', version: 0 }))
      .mockResolvedValueOnce(json({ modo: 'estricto', version: 1 }));
    const r = await herramientas().get('cambiar_politica_cierre')!({
      modo: 'estricto',
    });
    expect(r.structuredContent).toMatchObject({ modo: 'estricto', version: 1 });
    expect(cabeceras(1)['If-Match']).toBeUndefined();
    fetchMock.mockReset();
    fetchMock
      .mockResolvedValueOnce(json({ modo: 'estricto', version: 3 }))
      .mockResolvedValueOnce(json({ modo: 'compatible', version: 4 }));
    await herramientas().get('cambiar_politica_cierre')!({
      modo: 'compatible',
    });
    expect(cabeceras(1)['If-Match']).toBe('"3"');
  });

  it('cierre técnico en estricto: CLOSE_TECHNICAL_FORBIDDEN estructurado; bypass con motivo en el cuerpo', async () => {
    fetchMock.mockResolvedValueOnce(
      json(
        {
          status: 409,
          errorCode: 'CLOSE_TECHNICAL_FORBIDDEN',
          detail: 'Usa el cockpit',
        },
        409,
      ),
    );
    const r = await herramientas().get('cerrar_periodo_tecnico')!({
      ejercicio: 2026,
      mes: 5,
    });
    expect(r.isError).toBe(true);
    expect(r.structuredContent).toMatchObject({
      errorCode: 'CLOSE_TECHNICAL_FORBIDDEN',
    });
    fetchMock.mockResolvedValueOnce(json({ mes: 5, estado: 'cerrado' }));
    await herramientas().get('cerrar_periodo_tecnico')!({
      ejercicio: 2026,
      mes: 5,
      forzar: true,
      motivo: 'Migración de saldos iniciales',
    });
    const [url, init] = fetchMock.mock.calls[1] as [string, RequestInit];
    expect(url).toContain('/contabilidad/periodos/2026/5/cerrar');
    expect(JSON.parse(String(init.body))).toEqual({
      forzar: true,
      motivo: 'Migración de saldos iniciales',
    });
  });

  it('CLOSE_BLOCKED_CONCURRENT llega con sus nuevos bloqueos', async () => {
    fetchMock.mockResolvedValueOnce(
      json(
        {
          status: 409,
          errorCode: 'CLOSE_BLOCKED_CONCURRENT',
          detail: 'Cambio concurrente',
          nuevosBloqueos: ['interfaz_contable'],
        },
        409,
      ),
    );
    const r = await herramientas().get('cerrar_periodo_cockpit')!({
      ejercicio: 2026,
      mes: 3,
    });
    expect(r.structuredContent).toMatchObject({
      errorCode: 'CLOSE_BLOCKED_CONCURRENT',
    });
  });
});
