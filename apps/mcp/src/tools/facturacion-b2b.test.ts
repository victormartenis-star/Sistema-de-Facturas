import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { expect, it, vi } from 'vitest';
import { registrarFacturacionB2b } from './facturacion-b2b';

it('expone series, facturas B2B y transporte fiscal con contratos y precondiciones', async () => {
  const id = '11111111-1111-4111-8111-111111111111';
  const factura = {
    id,
    serieId: id,
    numero: 'FB-2026-000001',
    contactId: id,
    fechaEmision: '2026-12-08',
    fechaVencimiento: null,
    isp: false,
    retencionBp: 500,
    estado: 'emitida',
    rectificaId: null,
    claseRectificacion: null,
    motivoRectificacion: null,
    codigoFacturae: null,
    baseCentimos: '9007199254740993',
    ivaCentimos: '0',
    ivaAutorrepercutidoCentimos: '0',
    retencionCentimos: '0',
    totalCentimos: '9007199254740993',
    liquidoCentimos: '9007199254740993',
    desgloseIva: [],
    lineas: [],
    invoiceId: id,
    emitidaEn: '2026-12-08T10:00:00.000Z',
    version: 2,
  };
  const transporte = {
    id,
    numero: 'CP-2026-000001',
    projectId: id,
    facturaB2bId: id,
    cargadorNombre: 'Áridos',
    cargadorNif: 'B12345674',
    transportistaId: id,
    transportistaNif: 'B12345674',
    consignatarioId: id,
    matricula: '1234BCD',
    matriculaRemolque: null,
    origenDireccion: 'Cantera',
    origenCp: '41001',
    destinoDireccion: 'Obra',
    destinoCp: '28001',
    fechaCarga: '2026-12-08',
    fechaEntrega: null,
    estado: 'expedido',
    estadoFiscal: 'facturado',
    pesoTotalGramos: '25000000',
    valorMercanciaCentimos: '57005',
    motivoAnulacion: null,
    lineas: [],
    version: 3,
  };
  const problema = {
    status: 409,
    errorCode: 'B2B_HAS_DIFFERENCE_RECTIFICATIONS',
    detail: 'La factura ya tiene rectificativas por diferencias',
    correlationId: 'ref-rect',
  };
  const peticiones = vi
    .fn()
    .mockResolvedValueOnce(Response.json(factura))
    .mockResolvedValueOnce(Response.json(problema, { status: 409 }))
    .mockResolvedValueOnce(Response.json(transporte))
    .mockResolvedValueOnce(Response.json([transporte]));
  vi.stubGlobal('fetch', peticiones);
  const servidor = new McpServer({ name: 'b2b', version: '1' });
  registrarFacturacionB2b(servidor);
  const cliente = new Client({ name: 'prueba', version: '1' });
  const [ladoCliente, ladoServidor] = InMemoryTransport.createLinkedPair();
  await servidor.connect(ladoServidor);
  await cliente.connect(ladoCliente);
  try {
    const { tools } = await cliente.listTools();
    expect(tools).toHaveLength(15);
    expect(tools.every((t) => t.outputSchema?.type === 'object')).toBe(true);
    expect(
      await cliente.callTool({
        name: 'emitir_factura_b2b',
        arguments: { facturaId: id, version: 1, clave: 'emitir' },
      }),
    ).toMatchObject({ structuredContent: { resultado: factura } });
    expect(
      await cliente.callTool({
        name: 'rectificar_factura_b2b',
        arguments: {
          facturaId: id,
          version: 2,
          datos: {
            clase: 'total',
            serieId: id,
            fechaEmision: '2026-12-08',
            motivo: 'Error de precio',
            motivoRectificacion: 'R1',
            codigoFacturae: '80',
          },
          clave: 'rect',
        },
      }),
    ).toMatchObject({
      isError: true,
      structuredContent: { resultado: problema },
    });
    expect(
      await cliente.callTool({
        name: 'vincular_transporte_factura_b2b',
        arguments: {
          transporteId: id,
          version: 2,
          datos: { facturaB2bId: id },
          clave: 'vincular',
        },
      }),
    ).toMatchObject({ structuredContent: { resultado: transporte } });
    expect(
      await cliente.callTool({
        name: 'listar_transportes_fiscales',
        arguments: { obraId: id },
      }),
    ).toMatchObject({
      structuredContent: { resultado: { items: [transporte] } },
    });
    expect(
      await cliente.callTool({
        name: 'expedir_transporte_fiscal',
        arguments: { transporteId: id, version: 0 },
      }),
    ).toMatchObject({ isError: true });
    expect(
      peticiones.mock.calls.map(([url]) => {
        const u = new URL(url);
        return `${u.pathname}${u.search}`;
      }),
    ).toEqual([
      `/facturacion-b2b/facturas/${id}/emitir`,
      `/facturacion-b2b/facturas/${id}/rectificar`,
      `/facturacion-b2b/transportes/${id}/vincular-factura`,
      `/facturacion-b2b/transportes?obraId=${id}`,
    ]);
    expect(peticiones.mock.calls[0][1]).toMatchObject({
      method: 'POST',
      headers: { 'If-Match': '"1"', 'Idempotency-Key': 'emitir' },
    });
    expect(peticiones.mock.calls[1][1]).toMatchObject({
      headers: { 'If-Match': '"2"', 'Idempotency-Key': 'rect' },
    });
    expect(JSON.parse(peticiones.mock.calls[1][1].body)).toMatchObject({
      clase: 'total',
      motivoRectificacion: 'R1',
    });
    expect(JSON.parse(peticiones.mock.calls[2][1].body)).toEqual({
      facturaB2bId: id,
    });
  } finally {
    await cliente.close();
    await servidor.close();
    vi.unstubAllGlobals();
  }
});
