import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { expect, it, vi } from 'vitest';
import { registrarTesoreriaObra } from './tesoreria-obra';

it('expone previsión, remesas de obra y Norma 43 con contratos y precondiciones', async () => {
  const id = '11111111-1111-4111-8111-111111111111';
  const prevision = {
    obraId: id,
    desde: '2026-12-07',
    hasta: '2026-12-13',
    atrasadoNetoCentimos: '0',
    cobrosCentimos: '9007199254740993',
    pagosProveedoresCentimos: '0',
    pagosSubcontratasCentimos: '0',
    retencionesCobrarCentimos: '0',
    retencionesPagarCentimos: '0',
    netoCentimos: '9007199254740993',
    periodos: [],
  };
  const remesa = {
    id,
    obraId: id,
    numero: 'REM-2026-0001',
    cuentaId: id,
    estado: 'borrador',
    version: 1,
    fechaEjecucion: '2026-12-10',
    totalCentimos: '12345',
    numeroOperaciones: 1,
    aprobada: false,
    aprobadaPor: null,
    ibanOrdenante: null,
    xmlHash: null,
    partidas: [],
  };
  const conciliacion = {
    extractoId: id,
    version: 2,
    lineas: [],
    resumen: {
      exactas: 0,
      conDiferencia: 0,
      ambiguas: 0,
      sinCandidato: 0,
      conciliadoCentimos: '0',
      diferenciaCentimos: '0',
    },
  };
  const problema = {
    status: 403,
    errorCode: 'SOD_CONFLICT',
    detail: 'Quien prepara la remesa no puede aprobarla',
    correlationId: 'ref-sod',
  };
  const peticiones = vi
    .fn()
    .mockResolvedValueOnce(Response.json(prevision))
    .mockResolvedValueOnce(Response.json(remesa, { status: 201 }))
    .mockResolvedValueOnce(Response.json(problema, { status: 403 }))
    .mockResolvedValueOnce(Response.json(conciliacion));
  vi.stubGlobal('fetch', peticiones);
  const servidor = new McpServer({ name: 'tesoreria', version: '1' });
  registrarTesoreriaObra(servidor);
  const cliente = new Client({ name: 'prueba', version: '1' });
  const [ladoCliente, ladoServidor] = InMemoryTransport.createLinkedPair();
  await servidor.connect(ladoServidor);
  await cliente.connect(ladoCliente);
  try {
    const { tools } = await cliente.listTools();
    expect(tools).toHaveLength(8);
    expect(tools.every((t) => t.outputSchema?.type === 'object')).toBe(true);
    expect(
      await cliente.callTool({
        name: 'consultar_prevision_tesoreria_obra',
        arguments: { obraId: id, desde: '2026-12-07', hasta: '2026-12-13' },
      }),
    ).toMatchObject({ structuredContent: { resultado: prevision } });
    expect(
      await cliente.callTool({
        name: 'crear_remesa_obra',
        arguments: {
          obraId: id,
          datos: {
            bankAccountId: id,
            fechaEjecucion: '2026-12-10',
            vencimientoIds: [id],
          },
          clave: 'remesa',
        },
      }),
    ).toMatchObject({ structuredContent: { resultado: remesa } });
    expect(
      await cliente.callTool({
        name: 'aprobar_remesa_obra',
        arguments: { remesaId: id, version: 1, clave: 'aprobar' },
      }),
    ).toMatchObject({
      isError: true,
      structuredContent: { resultado: problema },
    });
    expect(
      await cliente.callTool({
        name: 'conciliar_extracto_norma43',
        arguments: { extractoId: id, version: 1, clave: 'conciliar' },
      }),
    ).toMatchObject({ structuredContent: { resultado: conciliacion } });
    expect(
      await cliente.callTool({
        name: 'emitir_remesa_obra',
        arguments: { remesaId: id, version: 0 },
      }),
    ).toMatchObject({ isError: true });
    expect(
      peticiones.mock.calls.map(([url]) => {
        const u = new URL(url);
        return `${u.pathname}${u.search}`;
      }),
    ).toEqual([
      `/tesoreria/obras/${id}/prevision?desde=2026-12-07&hasta=2026-12-13`,
      `/tesoreria/obras/${id}/remesas`,
      `/tesoreria/remesas-obra/${id}/aprobar`,
      `/tesoreria/extractos-norma43/${id}/conciliar`,
    ]);
    expect(peticiones.mock.calls[1][1]).toMatchObject({
      method: 'POST',
      headers: { 'Idempotency-Key': 'remesa' },
    });
    expect(peticiones.mock.calls[2][1]).toMatchObject({
      method: 'POST',
      headers: { 'If-Match': '"1"', 'Idempotency-Key': 'aprobar' },
    });
    expect(peticiones.mock.calls[3][1]).toMatchObject({
      headers: { 'If-Match': '"1"', 'Idempotency-Key': 'conciliar' },
    });
  } finally {
    await cliente.close();
    await servidor.close();
    vi.unstubAllGlobals();
  }
});
