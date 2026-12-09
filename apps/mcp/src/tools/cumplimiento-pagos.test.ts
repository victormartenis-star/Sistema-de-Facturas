import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { expect, it, vi } from 'vitest';
import { registrarCumplimientoPagos } from './cumplimiento-pagos';

it('expone el cumplimiento PRL/CAE de pagos con contratos, If-Match e idempotencia', async () => {
  const id = '11111111-1111-4111-8111-111111111111';
  const bloqueo = {
    id,
    contactId: id,
    proveedor: 'Andamios Norte SL',
    obraId: null,
    ambito: 'documentacion',
    bloqueoPagoId: id,
    estado: 'activo',
    motivos: [
      {
        codigo: 'doc_vencido',
        documento: 'certificado_ss',
        fecha: '2026-11-30',
      },
    ],
    texto: 'Certificado SS caducado el 2026-11-30',
    detectadoEn: '2026-12-08T10:00:00.000Z',
    resueltoEn: null,
    resolucion: null,
    revisadoEn: null,
    version: 1,
  };
  const evaluacion = {
    contactId: id,
    proveedor: 'Andamios Norte SL',
    requiere: true,
    exento: false,
    ambitos: [
      { obraId: null, ambito: 'documentacion', motivos: bloqueo.motivos },
    ],
    bloqueosActivos: 1,
    vencimientosAfectados: 2,
    retenidoCentimos: '9007199254740993',
  };
  const sincronizacion = {
    id,
    origen: 'manual',
    contactId: null,
    fechaReferencia: '2026-12-09',
    activados: 1,
    resueltos: 0,
    actualizados: 0,
    retenidoCentimos: '9007199254740993',
    cambios: [
      { bloqueoId: id, contactId: id, obraId: null, accion: 'activado' },
    ],
    version: 1,
  };
  const conflicto = {
    status: 412,
    errorCode: 'PRECONDITION_FAILED',
    detail: 'La versión no coincide',
    correlationId: 'ref-412',
  };
  const peticiones = vi
    .fn()
    .mockResolvedValueOnce(Response.json([bloqueo]))
    .mockResolvedValueOnce(Response.json([evaluacion]))
    .mockResolvedValueOnce(Response.json(sincronizacion, { status: 201 }))
    .mockResolvedValueOnce(Response.json(conflicto, { status: 412 }))
    .mockResolvedValueOnce(
      Response.json({
        ...bloqueo,
        estado: 'resuelto',
        resueltoEn: '2026-12-09T10:00:00.000Z',
        resolucion: 'regularizada',
        revisadoEn: '2026-12-09T10:00:00.000Z',
        version: 3,
      }),
    );
  vi.stubGlobal('fetch', peticiones);
  const servidor = new McpServer({ name: 'cumplimiento', version: '1' });
  registrarCumplimientoPagos(servidor);
  const cliente = new Client({ name: 'prueba', version: '1' });
  const [ladoCliente, ladoServidor] = InMemoryTransport.createLinkedPair();
  await servidor.connect(ladoServidor);
  await cliente.connect(ladoCliente);
  try {
    const { tools } = await cliente.listTools();
    expect(tools).toHaveLength(4);
    expect(tools.every((t) => t.outputSchema?.type === 'object')).toBe(true);
    expect(
      await cliente.callTool({
        name: 'listar_bloqueos_cumplimiento_pago',
        arguments: { contactId: id, estado: 'activo' },
      }),
    ).toMatchObject({ structuredContent: { resultado: { items: [bloqueo] } } });
    expect(
      await cliente.callTool({
        name: 'evaluar_cumplimiento_pago',
        arguments: {},
      }),
    ).toMatchObject({
      structuredContent: { resultado: { items: [evaluacion] } },
    });
    expect(
      await cliente.callTool({
        name: 'sincronizar_cumplimiento_pago',
        arguments: { datos: {}, clave: 'sync' },
      }),
    ).toMatchObject({ structuredContent: { resultado: sincronizacion } });
    expect(
      await cliente.callTool({
        name: 'revisar_bloqueo_cumplimiento_pago',
        arguments: { bloqueoId: id, version: 1, clave: 'rev-1' },
      }),
    ).toMatchObject({
      isError: true,
      structuredContent: { resultado: conflicto },
    });
    expect(
      await cliente.callTool({
        name: 'revisar_bloqueo_cumplimiento_pago',
        arguments: { bloqueoId: id, version: 2, clave: 'rev-2' },
      }),
    ).toMatchObject({
      structuredContent: {
        resultado: { estado: 'resuelto', resolucion: 'regularizada' },
      },
    });
    // Versión no positiva: se rechaza en el MCP sin llamar a la API.
    expect(
      await cliente.callTool({
        name: 'revisar_bloqueo_cumplimiento_pago',
        arguments: { bloqueoId: id, version: 0 },
      }),
    ).toMatchObject({ isError: true });
    expect(
      peticiones.mock.calls.map(([url]) => {
        const u = new URL(url);
        return `${u.pathname}${u.search}`;
      }),
    ).toEqual([
      `/cumplimiento-pagos/bloqueos?contactId=${id}&estado=activo`,
      '/cumplimiento-pagos/evaluacion',
      '/cumplimiento-pagos/sincronizar',
      `/cumplimiento-pagos/bloqueos/${id}/revisar`,
      `/cumplimiento-pagos/bloqueos/${id}/revisar`,
    ]);
    expect(peticiones.mock.calls[2][1]).toMatchObject({
      method: 'POST',
      headers: { 'Idempotency-Key': 'sync' },
    });
    expect(peticiones.mock.calls[2][1].headers).not.toHaveProperty('If-Match');
    expect(peticiones.mock.calls[4][1]).toMatchObject({
      method: 'POST',
      headers: { 'If-Match': '"2"', 'Idempotency-Key': 'rev-2' },
    });
  } finally {
    await cliente.close();
    await servidor.close();
    vi.unstubAllGlobals();
  }
});
