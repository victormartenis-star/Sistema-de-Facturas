import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { expect, it, vi } from 'vitest';
import { registrarPropuestasPago } from './propuestas-pago';

it('expone propuestas de pago y bloqueos con contratos, If-Match e idempotencia', async () => {
  const id = '11111111-1111-4111-8111-111111111111';
  const propuesta = {
    id,
    numero: 'PP-2026-0001',
    obraId: id,
    bankAccountId: id,
    fechaCorte: '2026-12-18',
    fechaEjecucion: '2026-12-09',
    criterio: 'vencimiento',
    limiteCentimos: '9007199254740993',
    seleccionadoCentimos: '9007199254740993',
    seleccionados: 1,
    estado: 'aprobada',
    remesaId: null,
    concepto: null,
    creadaPor: id,
    aprobadaPor: id,
    aprobadaEn: '2026-12-08T10:00:00.000Z',
    remesadaEn: null,
    motivoAnulacion: null,
    lineas: [],
    version: 2,
  };
  const bloqueo = {
    id,
    contactId: id,
    projectId: null,
    invoiceId: null,
    tipo: 'cumplimiento',
    motivo: 'TC2 pendiente',
    estado: 'activo',
    levantadoEn: null,
    motivoLevantamiento: null,
    version: 1,
  };
  const sod = {
    status: 403,
    errorCode: 'SOD_CONFLICT',
    detail: 'Quien genera la propuesta de pago no puede aprobarla',
    correlationId: 'ref-sod',
  };
  const peticiones = vi
    .fn()
    .mockResolvedValueOnce(Response.json(sod, { status: 403 }))
    .mockResolvedValueOnce(Response.json(propuesta))
    .mockResolvedValueOnce(Response.json([bloqueo]))
    .mockResolvedValueOnce(Response.json([propuesta]))
    .mockResolvedValueOnce(Response.json({ ...bloqueo, estado: 'levantado' }));
  vi.stubGlobal('fetch', peticiones);
  const servidor = new McpServer({ name: 'pagos', version: '1' });
  registrarPropuestasPago(servidor);
  const cliente = new Client({ name: 'prueba', version: '1' });
  const [ladoCliente, ladoServidor] = InMemoryTransport.createLinkedPair();
  await servidor.connect(ladoServidor);
  await cliente.connect(ladoCliente);
  try {
    const { tools } = await cliente.listTools();
    expect(tools).toHaveLength(10);
    expect(tools.every((t) => t.outputSchema?.type === 'object')).toBe(true);
    expect(
      await cliente.callTool({
        name: 'aprobar_propuesta_pago',
        arguments: { propuestaId: id, version: 1, clave: 'aprobar' },
      }),
    ).toMatchObject({ isError: true, structuredContent: { resultado: sod } });
    expect(
      await cliente.callTool({
        name: 'remesar_propuesta_pago',
        arguments: { propuestaId: id, version: 2, clave: 'remesar' },
      }),
    ).toMatchObject({ structuredContent: { resultado: propuesta } });
    expect(
      await cliente.callTool({
        name: 'listar_bloqueos_pago',
        arguments: { estado: 'activo' },
      }),
    ).toMatchObject({ structuredContent: { resultado: { items: [bloqueo] } } });
    expect(
      await cliente.callTool({
        name: 'listar_propuestas_pago',
        arguments: { obraId: id },
      }),
    ).toMatchObject({
      structuredContent: { resultado: { items: [propuesta] } },
    });
    expect(
      await cliente.callTool({
        name: 'levantar_bloqueo_pago',
        arguments: {
          bloqueoId: id,
          version: 1,
          datos: { motivo: 'Documentación recibida' },
          clave: 'levantar',
        },
      }),
    ).toMatchObject({
      structuredContent: { resultado: { estado: 'levantado' } },
    });
    expect(
      await cliente.callTool({
        name: 'anular_propuesta_pago',
        arguments: {
          propuestaId: id,
          version: 0,
          datos: { motivo: 'Sin uso' },
        },
      }),
    ).toMatchObject({ isError: true });
    expect(
      peticiones.mock.calls.map(([url]) => {
        const u = new URL(url);
        return `${u.pathname}${u.search}`;
      }),
    ).toEqual([
      `/propuestas-pago/${id}/aprobar`,
      `/propuestas-pago/${id}/remesar`,
      '/propuestas-pago/bloqueos?estado=activo',
      `/propuestas-pago?obraId=${id}`,
      `/propuestas-pago/bloqueos/${id}/levantar`,
    ]);
    expect(peticiones.mock.calls[0][1]).toMatchObject({
      method: 'POST',
      headers: { 'If-Match': '"1"', 'Idempotency-Key': 'aprobar' },
    });
    expect(peticiones.mock.calls[4][1]).toMatchObject({
      headers: { 'If-Match': '"1"', 'Idempotency-Key': 'levantar' },
    });
    expect(JSON.parse(peticiones.mock.calls[4][1].body)).toEqual({
      motivo: 'Documentación recibida',
    });
  } finally {
    await cliente.close();
    await servidor.close();
    vi.unstubAllGlobals();
  }
});
