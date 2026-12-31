import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { expect, it, vi } from 'vitest';
import { registrarAplicacionCobros } from './aplicacion-cobros';

it('expone la aplicación de cobros con contratos, If-Match e idempotencia', async () => {
  const id = '11111111-1111-4111-8111-111111111111';
  const cobro = {
    id,
    contactId: id,
    projectId: null,
    bankAccountId: id,
    bankTransactionId: id,
    fecha: '2026-12-08',
    estado: 'aplicado',
    importeCentimos: '9007199254740993',
    aplicadoCentimos: '9007199254740993',
    diferenciaCentimos: '0',
    remanenteCentimos: '0',
    anticipoId: null,
    referencia: 'TRF',
    notas: null,
    asignaciones: [],
    aplicadoEn: '2026-12-08T10:00:00.000Z',
    revertidoEn: null,
    motivoReversion: null,
    version: 2,
  };
  const propuesta = {
    contactId: id,
    importeCentimos: '40000',
    aplicadoCentimos: '30000',
    remanenteCentimos: '10000',
    lineas: [],
  };
  const problema = {
    status: 409,
    errorCode: 'CASH_APP_ADVANCE_APPLIED',
    detail: 'El anticipo del remanente ya se ha aplicado',
    correlationId: 'ref-rev',
  };
  const peticiones = vi
    .fn()
    .mockResolvedValueOnce(Response.json(propuesta))
    .mockResolvedValueOnce(Response.json(cobro))
    .mockResolvedValueOnce(Response.json(problema, { status: 409 }))
    .mockResolvedValueOnce(Response.json([cobro]));
  vi.stubGlobal('fetch', peticiones);
  const servidor = new McpServer({ name: 'cobros', version: '1' });
  registrarAplicacionCobros(servidor);
  const cliente = new Client({ name: 'prueba', version: '1' });
  const [ladoCliente, ladoServidor] = InMemoryTransport.createLinkedPair();
  await servidor.connect(ladoServidor);
  await cliente.connect(ladoCliente);
  try {
    const { tools } = await cliente.listTools();
    expect(tools).toHaveLength(7);
    expect(tools.every((t) => t.outputSchema?.type === 'object')).toBe(true);
    expect(
      await cliente.callTool({
        name: 'proponer_aplicacion_cobro',
        arguments: {
          contactId: id,
          importeCentimos: '40000',
          referencias: 'FV-1,FV-2',
        },
      }),
    ).toMatchObject({ structuredContent: { resultado: propuesta } });
    expect(
      await cliente.callTool({
        name: 'aplicar_cobro_recibido',
        arguments: { cobroId: id, version: 1, clave: 'aplicar' },
      }),
    ).toMatchObject({ structuredContent: { resultado: cobro } });
    expect(
      await cliente.callTool({
        name: 'revertir_cobro_recibido',
        arguments: {
          cobroId: id,
          version: 2,
          datos: { motivo: 'Cobro duplicado' },
          clave: 'rev',
        },
      }),
    ).toMatchObject({
      isError: true,
      structuredContent: { resultado: problema },
    });
    expect(
      await cliente.callTool({
        name: 'listar_cobros_recibidos',
        arguments: { estado: 'aplicado' },
      }),
    ).toMatchObject({ structuredContent: { resultado: { items: [cobro] } } });
    expect(
      await cliente.callTool({
        name: 'anular_cobro_recibido',
        arguments: { cobroId: id, version: 0 },
      }),
    ).toMatchObject({ isError: true });
    expect(
      peticiones.mock.calls.map(([url]) => {
        const u = new URL(url);
        return `${u.pathname}${u.search}`;
      }),
    ).toEqual([
      `/aplicacion-cobros/propuesta?contactId=${id}&importeCentimos=40000&referencias=FV-1%2CFV-2`,
      `/aplicacion-cobros/${id}/aplicar`,
      `/aplicacion-cobros/${id}/revertir`,
      '/aplicacion-cobros?estado=aplicado',
    ]);
    expect(peticiones.mock.calls[1][1]).toMatchObject({
      method: 'POST',
      headers: { 'If-Match': '"1"', 'Idempotency-Key': 'aplicar' },
    });
    expect(peticiones.mock.calls[2][1]).toMatchObject({
      headers: { 'If-Match': '"2"', 'Idempotency-Key': 'rev' },
    });
    expect(JSON.parse(peticiones.mock.calls[2][1].body)).toEqual({
      motivo: 'Cobro duplicado',
    });
  } finally {
    await cliente.close();
    await servidor.close();
    vi.unstubAllGlobals();
  }
});
