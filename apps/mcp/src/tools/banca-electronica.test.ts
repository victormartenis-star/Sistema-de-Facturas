import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { registrarBancaElectronica } from './banca-electronica';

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
  registrarBancaElectronica(server);
  return mapa;
}

const json = (b: unknown, status = 200) =>
  new Response(JSON.stringify(b), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
const R = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const C = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const XML = '<Document><BkToCstmrStmt/></Document>';
const cabeceras = (n: number, fetchMock: ReturnType<typeof vi.fn>) =>
  (fetchMock.mock.calls[n][1] as RequestInit).headers as Record<string, string>;

describe('herramientas MCP de banca electrónica (Fase 15)', () => {
  const fetchMock = vi.fn();
  beforeEach(() => {
    fetchMock.mockReset();
    vi.stubGlobal('fetch', fetchMock);
  });
  afterEach(() => vi.unstubAllGlobals());

  it('camt.053: envía el XML con Idempotency-Key y devuelve el resumen; errores con código', async () => {
    fetchMock
      .mockResolvedValueOnce(
        json({ statementId: R, duplicado: false, imported: 2, omitidos: 1 }),
      )
      .mockResolvedValueOnce(
        json(
          {
            status: 422,
            errorCode: 'BANK_STATEMENT_ACCOUNT_MISMATCH',
            detail: 'Otra cuenta',
          },
          422,
        ),
      );
    const h = herramientas();
    const ok = await h.get('importar_camt053')!({ bankAccountId: C, xml: XML });
    expect(String(fetchMock.mock.calls[0][0])).toContain(
      '/bank-reconciliation/importar-camt053',
    );
    expect(cabeceras(0, fetchMock)['Idempotency-Key']).toMatch(
      /^[0-9a-f-]{36}$/,
    );
    expect(ok.structuredContent).toMatchObject({ imported: 2, omitidos: 1 });
    const mal = await h.get('importar_camt053')!({
      bankAccountId: C,
      xml: XML,
    });
    expect(mal.isError).toBe(true);
    expect(mal.structuredContent).toMatchObject({
      errorCode: 'BANK_STATEMENT_ACCOUNT_MISMATCH',
    });
  });

  it('pain.002: lee la versión de la remesa y envía If-Match', async () => {
    fetchMock
      .mockResolvedValueOnce(json({ id: R, version: 4 }))
      .mockResolvedValueOnce(
        json({ duplicado: false, informe: { id: C, devueltas: 1 } }),
      );
    const r = await herramientas().get('estado_remesa_pain002')!({
      id: R,
      xml: XML,
    });
    expect(String(fetchMock.mock.calls[1][0])).toContain(
      `/tesoreria/remesas/${R}/estado-banco`,
    );
    expect(cabeceras(1, fetchMock)['If-Match']).toBe('"4"');
    expect(r.structuredContent).toMatchObject({
      informe: { devueltas: 1 },
    });
  });

  it('configuración de liquidez: sin versión guardada no envía If-Match; con versión, sí', async () => {
    const cfg = {
      horizontes: '7,30,120',
      plazoCobroDias: 90,
      plazoPagoDias: 45,
      pesimistaCobrosPct: 70,
      pesimistaRetrasoDias: 30,
      optimistaComprasPct: 90,
    };
    fetchMock
      .mockResolvedValueOnce(json({ ...cfg, version: 0 }))
      .mockResolvedValueOnce(json({ ...cfg, version: 1 }))
      .mockResolvedValueOnce(json({ ...cfg, version: 1 }))
      .mockResolvedValueOnce(json({ ...cfg, version: 2 }));
    const h = herramientas();
    const r1 = await h.get('guardar_configuracion_liquidez')!(cfg);
    expect(
      ((fetchMock.mock.calls[1][1] as RequestInit).headers ?? {}) as Record<
        string,
        string
      >,
    ).not.toHaveProperty('If-Match');
    expect(r1.structuredContent).toMatchObject({ version: 1 });
    await h.get('guardar_configuracion_liquidez')!(cfg);
    expect(cabeceras(3, fetchMock)['If-Match']).toBe('"1"');
    // Alta: sin el supuesto, por defecto se restan los intereses de pólizas.
    expect(
      JSON.parse((fetchMock.mock.calls[1][1] as RequestInit).body as string),
    ).toMatchObject({ interesesPolizas: true });
    expect(
      JSON.parse((fetchMock.mock.calls[3][1] as RequestInit).body as string),
    ).toMatchObject({ interesesPolizas: true });
  });

  it('configuración: el supuesto interesesPolizas omitido conserva el guardado; explícito, lo cambia', async () => {
    const cfg = {
      horizontes: '7,30',
      plazoCobroDias: 60,
      plazoPagoDias: 60,
      pesimistaCobrosPct: 80,
      pesimistaRetrasoDias: 30,
      optimistaComprasPct: 90,
    };
    fetchMock
      .mockResolvedValueOnce(
        json({ ...cfg, interesesPolizas: false, version: 3 }),
      )
      .mockResolvedValueOnce(
        json({ ...cfg, interesesPolizas: false, version: 4 }),
      )
      .mockResolvedValueOnce(
        json({ ...cfg, interesesPolizas: false, version: 4 }),
      )
      .mockResolvedValueOnce(
        json({ ...cfg, interesesPolizas: true, version: 5 }),
      );
    const h = herramientas();
    const r1 = await h.get('guardar_configuracion_liquidez')!(cfg);
    expect(r1.structuredContent).toMatchObject({
      interesesPolizas: false,
      version: 4,
    });
    const cuerpo = (i: number) =>
      JSON.parse((fetchMock.mock.calls[i][1] as RequestInit).body as string);
    expect(cuerpo(1)).toMatchObject({ interesesPolizas: false });
    expect(cabeceras(1, fetchMock)['If-Match']).toBe('"3"');
    await h.get('guardar_configuracion_liquidez')!({
      ...cfg,
      interesesPolizas: true,
    });
    expect(cuerpo(3)).toMatchObject({ interesesPolizas: true });
    expect(cabeceras(3, fetchMock)['If-Match']).toBe('"4"');
  });

  it('pólizas: lista envuelta en structuredContent y actualización versionada', async () => {
    fetchMock
      .mockResolvedValueOnce(json([{ id: C, version: 3, disponible: 30000 }]))
      .mockResolvedValueOnce(json([{ id: C, version: 3 }]))
      .mockResolvedValueOnce(
        json(
          {
            status: 409,
            errorCode: 'CREDIT_LINE_DRAWN',
            detail: 'Tiene dispuesto',
          },
          409,
        ),
      );
    const h = herramientas();
    const l = await h.get('polizas_credito')!({});
    expect(l.structuredContent).toMatchObject({
      polizas: [{ disponible: 30000 }],
    });
    const c = await h.get('actualizar_poliza_credito')!({
      id: C,
      cancelar: { fecha: '2026-12-01', motivo: 'Fin' },
    });
    expect(cabeceras(2, fetchMock)['If-Match']).toBe('"3"');
    expect(c.structuredContent).toMatchObject({
      errorCode: 'CREDIT_LINE_DRAWN',
    });
  });

  it('Fase 39: periodicidad de liquidación en alta (Idempotency-Key) y edición (If-Match)', async () => {
    fetchMock
      .mockResolvedValueOnce(
        json({ id: C, version: 1, periodicidadIntereses: 'trimestral' }, 201),
      )
      .mockResolvedValueOnce(json([{ id: C, version: 1 }]))
      .mockResolvedValueOnce(
        json({ id: C, version: 2, periodicidadIntereses: 'anual' }),
      );
    const h = herramientas();
    const alta = await h.get('crear_poliza_credito')!({
      entidad: 'Banco Uno',
      referencia: 'POL-T',
      limite: 100000,
      inicio: '2026-01-01',
      vencimiento: '2027-12-31',
      periodicidadIntereses: 'trimestral',
    });
    const cuerpo = (n: number) =>
      JSON.parse(String((fetchMock.mock.calls[n][1] as RequestInit).body));
    expect(cuerpo(0)).toMatchObject({ periodicidadIntereses: 'trimestral' });
    expect(cabeceras(0, fetchMock)['Idempotency-Key']).toBeDefined();
    expect(cabeceras(0, fetchMock)['If-Match']).toBeUndefined();
    expect(alta.structuredContent).toMatchObject({
      periodicidadIntereses: 'trimestral',
    });
    const ed = await h.get('actualizar_poliza_credito')!({
      id: C,
      periodicidadIntereses: 'anual',
    });
    expect(cuerpo(2)).toEqual({ periodicidadIntereses: 'anual' });
    expect(cabeceras(2, fetchMock)['If-Match']).toBe('"1"');
    expect(ed.structuredContent).toMatchObject({ version: 2 });
  });

  it('Fase 39: periodicidad inválida falla sin llamar a la API', async () => {
    const r = await herramientas().get('actualizar_poliza_credito')!({
      id: C,
      periodicidadIntereses: 'quincenal',
    });
    expect(r.isError).toBe(true);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
