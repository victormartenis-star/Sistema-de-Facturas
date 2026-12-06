import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { afterEach, expect, it, vi } from 'vitest';
import type { ExpedienteEdtSubcontrataDto } from '@erp/shared';
import { registrarEdtSubcontrata } from './edt-subcontrata';

afterEach(() => vi.unstubAllGlobals());

it('valida las salidas y delega la escritura EDT y los errores RFC 7807 a la API', async () => {
  const certId = '11111111-1111-4111-8111-111111111111';
  const obraId = '22222222-2222-4222-8222-222222222222';
  const expediente: ExpedienteEdtSubcontrataDto = {
    certId,
    obraId,
    version: 2,
    revision: 2,
    tipo: 'historica',
    lineaBaseId: null,
    asignaciones: [],
    pendienteCentimos: '9007199254740993',
  };
  const avance = { obraId, meses: [] };
  const problema = {
    status: 412,
    errorCode: 'VERSION_CONFLICT',
    detail: 'Versión obsoleta',
    correlationId: 'ref-edt',
  };
  const peticiones = vi
    .fn()
    .mockResolvedValueOnce(Response.json(expediente))
    .mockResolvedValueOnce(Response.json(avance))
    .mockResolvedValueOnce(Response.json(expediente))
    .mockResolvedValueOnce(Response.json(problema, { status: 412 }));
  vi.stubGlobal('fetch', peticiones);
  const servidor = new McpServer({ name: 'edt', version: '1' });
  registrarEdtSubcontrata(servidor);
  const cliente = new Client({ name: 'prueba', version: '1' });
  const [ladoCliente, ladoServidor] = InMemoryTransport.createLinkedPair();
  await servidor.connect(ladoServidor);
  await cliente.connect(ladoCliente);
  const datos = { tipo: 'historica', asignaciones: [] };
  const entrada = { certId, version: 1, datos, clave: 'intento-edt' };
  const put = (version: number) =>
    cliente.callTool({
      name: 'asignar_edt_subcontrata',
      arguments: { ...entrada, version },
    });
  try {
    const { tools } = await cliente.listTools();
    expect(tools).toHaveLength(3);
    expect(tools.every((t) => t.outputSchema?.type === 'object')).toBe(true);
    expect(
      await cliente.callTool({
        name: 'consultar_edt_subcontrata',
        arguments: { certId },
      }),
    ).toMatchObject({ structuredContent: { resultado: expediente } });
    expect(
      await cliente.callTool({
        name: 'consultar_avance_edt_subcontratas',
        arguments: { obraId },
      }),
    ).toMatchObject({ structuredContent: { resultado: avance } });
    expect(await put(1)).toMatchObject({
      structuredContent: { resultado: expediente },
    });
    expect(peticiones.mock.calls.map(([url]) => new URL(url).pathname)).toEqual(
      [
        `/subcontratas/certificaciones/${certId}/edt`,
        `/projects/${obraId}/avance-edt-subcontratas`,
        `/subcontratas/certificaciones/${certId}/edt`,
      ],
    );
    expect(peticiones.mock.calls[2][1]).toMatchObject({
      method: 'PUT',
      body: JSON.stringify(datos),
      headers: { 'If-Match': '"1"', 'Idempotency-Key': 'intento-edt' },
    });
    expect(await put(1)).toMatchObject({
      isError: true,
      structuredContent: { resultado: problema },
    });
    expect(await put(0)).toMatchObject({ isError: true });
    expect(peticiones).toHaveBeenCalledTimes(4);
  } finally {
    await cliente.close();
    await servidor.close();
  }
});
