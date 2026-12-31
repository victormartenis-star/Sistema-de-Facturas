import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { expect, it, vi } from 'vitest';
import { registrarCotejoRecepciones } from './cotejo-recepciones';

it('devuelve los contratos de recepción y cotejo y respeta las precondiciones HTTP', async () => {
  const id = '11111111-1111-4111-8111-111111111111';
  const datos = {
    fecha: '2026-12-01',
    almacenId: id,
    albaranNumero: 'ALB',
    lineas: [{ lineaId: id, cantidad: 1 }],
  };
  const recepcion = {
    id,
    obraId: id,
    pedidoId: id,
    versionPedido: 2,
    version: 1,
    fecha: datos.fecha,
    almacenId: id,
    albaranId: id,
    totalCentimos: '9007199254740993',
    lineas: [],
  };
  const cotejo = {
    facturaId: id,
    version: 1,
    bloqueada: false,
    aplicado: false,
    motivos: [],
    lineas: [],
  };
  const problema = {
    status: 412,
    errorCode: 'VERSION_CONFLICT',
    detail: 'Versión obsoleta',
    correlationId: 'ref-cotejo',
  };
  const peticiones = vi
    .fn()
    .mockResolvedValueOnce(Response.json(recepcion))
    .mockResolvedValueOnce(Response.json(cotejo))
    .mockResolvedValueOnce(Response.json(problema, { status: 412 }));
  vi.stubGlobal('fetch', peticiones);
  const servidor = new McpServer({ name: 'cotejo', version: '1' });
  registrarCotejoRecepciones(servidor);
  const cliente = new Client({ name: 'prueba', version: '1' });
  const [ladoCliente, ladoServidor] = InMemoryTransport.createLinkedPair();
  await servidor.connect(ladoServidor);
  await cliente.connect(ladoCliente);
  try {
    const { tools } = await cliente.listTools();
    expect(tools).toHaveLength(3);
    expect(tools.every((t) => t.outputSchema?.type === 'object')).toBe(true);
    expect(
      await cliente.callTool({
        name: 'registrar_recepcion_obra',
        arguments: { pedidoId: id, version: 1, datos, clave: 'recepcion' },
      }),
    ).toMatchObject({ structuredContent: { resultado: recepcion } });
    expect(
      await cliente.callTool({
        name: 'consultar_cotejo_recepciones',
        arguments: { facturaId: id },
      }),
    ).toMatchObject({ structuredContent: { resultado: cotejo } });
    const aprobar = (version: number) =>
      cliente.callTool({
        name: 'aprobar_cotejo_recepciones',
        arguments: { facturaId: id, version, clave: 'aprobacion' },
      });
    expect(await aprobar(1)).toMatchObject({
      isError: true,
      structuredContent: { resultado: problema },
    });
    expect(await aprobar(0)).toMatchObject({ isError: true });
    expect(peticiones.mock.calls.map(([url]) => new URL(url).pathname)).toEqual(
      [
        `/compras/pedidos/${id}/recepciones-obra`,
        `/invoices/${id}/cotejo-recepciones`,
        `/invoices/${id}/aprobar-cotejo-recepciones`,
      ],
    );
    expect(peticiones.mock.calls[0][1]).toMatchObject({
      method: 'POST',
      headers: { 'If-Match': '"1"', 'Idempotency-Key': 'recepcion' },
    });
    expect(peticiones.mock.calls[2][1]).toMatchObject({
      method: 'POST',
      headers: { 'If-Match': '"1"', 'Idempotency-Key': 'aprobacion' },
    });
  } finally {
    await cliente.close();
    await servidor.close();
    vi.unstubAllGlobals();
  }
});
