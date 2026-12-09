import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { expect, it, vi } from 'vitest';
import { registrarCierreMensual } from './cierre-mensual';

it('expone el cierre mensual asistido con contratos, If-Match e idempotencia', async () => {
  const id = '11111111-1111-4111-8111-111111111111';
  const propuesta = {
    ejercicio: 2026,
    mes: 10,
    fechaCorte: '2026-10-31',
    fechaReversion: '2026-11-01',
    totalCentimos: '9007199254740993',
    lineas: [
      {
        posicion: 1,
        albaranId: id,
        numeroAlbaran: 'ALB-1',
        obraId: id,
        proveedorId: id,
        fecha: '2026-10-05',
        importeCentimos: '9007199254740993',
        cuenta: '6000',
      },
    ],
    obras: [
      {
        obraId: id,
        presupuestoCentimos: '100000',
        incurridoCentimos: '0',
        devengadoCentimos: '9007199254740993',
        totalCentimos: '9007199254740993',
        desviacionCentimos: '9007199254640993',
        desviacionBp: '900719925464099300',
      },
    ],
    cuadre: {
      debeCentimos: '9007199254740993',
      haberCentimos: '9007199254740993',
    },
  };
  const periodificacion = {
    ...propuesta,
    id,
    estado: 'borrador',
    asientoId: null,
    asientoReversionId: null,
    preparadaPor: id,
    aprobadaPor: null,
    aprobadaEn: null,
    anuladaEn: null,
    motivoAnulacion: null,
    version: 1,
  };
  const reapertura = {
    id,
    ejercicio: 2026,
    mes: 10,
    motivo: 'Factura de octubre recibida tarde',
    reabiertoPor: id,
    cerradoPorAnterior: id,
    cerradoEnAnterior: '2026-11-05T10:00:00.000Z',
    creadoEn: '2026-11-06T10:00:00.000Z',
    versionPeriodo: 3,
  };
  const sod = {
    status: 403,
    errorCode: 'SOD_CONFLICT',
    detail: 'Quien prepara la periodificación no puede aprobarla',
    correlationId: 'ref-403',
  };
  const peticiones = vi
    .fn()
    .mockResolvedValueOnce(Response.json(propuesta))
    .mockResolvedValueOnce(Response.json([periodificacion]))
    .mockResolvedValueOnce(Response.json(periodificacion))
    .mockResolvedValueOnce(Response.json(periodificacion, { status: 201 }))
    .mockResolvedValueOnce(Response.json({ ...periodificacion, version: 2 }))
    .mockResolvedValueOnce(Response.json(sod, { status: 403 }))
    .mockResolvedValueOnce(
      Response.json({
        ...periodificacion,
        estado: 'anulada',
        anuladaEn: '2026-11-02T10:00:00.000Z',
        motivoAnulacion: 'Albarán duplicado',
        version: 3,
      }),
    )
    .mockResolvedValueOnce(Response.json(reapertura))
    .mockResolvedValueOnce(Response.json([reapertura]));
  vi.stubGlobal('fetch', peticiones);
  const servidor = new McpServer({ name: 'cierre-mensual', version: '1' });
  registrarCierreMensual(servidor);
  const cliente = new Client({ name: 'prueba', version: '1' });
  const [ladoCliente, ladoServidor] = InMemoryTransport.createLinkedPair();
  await servidor.connect(ladoServidor);
  await cliente.connect(ladoCliente);
  const llamar = (name: string, args: Record<string, unknown>) =>
    cliente.callTool({ name, arguments: args });
  try {
    const { tools } = await cliente.listTools();
    expect(tools).toHaveLength(9);
    expect(tools.every((t) => t.outputSchema?.type === 'object')).toBe(true);
    expect(
      await llamar('propuesta_periodificacion', { ejercicio: 2026, mes: 10 }),
    ).toMatchObject({ structuredContent: { resultado: propuesta } });
    expect(
      await llamar('listar_periodificaciones', { ejercicio: 2026, mes: 10 }),
    ).toMatchObject({
      structuredContent: { resultado: { items: [periodificacion] } },
    });
    expect(
      await llamar('consultar_periodificacion', { periodificacionId: id }),
    ).toMatchObject({ structuredContent: { resultado: { id, version: 1 } } });
    expect(
      await llamar('preparar_periodificacion', {
        ejercicio: 2026,
        mes: 10,
        clave: 'prep',
      }),
    ).toMatchObject({
      structuredContent: { resultado: { estado: 'borrador' } },
    });
    expect(
      await llamar('recalcular_periodificacion', {
        periodificacionId: id,
        version: 1,
        clave: 'rec',
      }),
    ).toMatchObject({ structuredContent: { resultado: { version: 2 } } });
    expect(
      await llamar('aprobar_periodificacion', {
        periodificacionId: id,
        version: 2,
        clave: 'apr',
      }),
    ).toMatchObject({ isError: true, structuredContent: { resultado: sod } });
    expect(
      await llamar('anular_periodificacion', {
        periodificacionId: id,
        version: 2,
        motivo: 'Albarán duplicado',
      }),
    ).toMatchObject({
      structuredContent: { resultado: { estado: 'anulada' } },
    });
    expect(
      await llamar('reabrir_periodo', {
        ejercicio: 2026,
        mes: 10,
        version: 2,
        motivo: reapertura.motivo,
        clave: 'reab',
      }),
    ).toMatchObject({ structuredContent: { resultado: reapertura } });
    expect(
      await llamar('listar_reaperturas', { ejercicio: 2026, mes: 10 }),
    ).toMatchObject({
      structuredContent: { resultado: { items: [reapertura] } },
    });
    // Versión no positiva o motivo corto: se rechaza sin llamar a la API.
    expect(
      await llamar('aprobar_periodificacion', {
        periodificacionId: id,
        version: 0,
      }),
    ).toMatchObject({ isError: true });
    expect(
      await llamar('reabrir_periodo', {
        ejercicio: 2026,
        mes: 10,
        version: 2,
        motivo: 'corto',
      }),
    ).toMatchObject({ isError: true });
    expect(peticiones).toHaveBeenCalledTimes(9);
    expect(peticiones.mock.calls.map(([url]) => new URL(url).pathname)).toEqual(
      [
        '/cierre-mensual/2026/10/periodificacion/propuesta',
        '/cierre-mensual/2026/10/periodificaciones',
        `/cierre-mensual/periodificaciones/${id}`,
        '/cierre-mensual/2026/10/periodificacion',
        `/cierre-mensual/periodificaciones/${id}/recalcular`,
        `/cierre-mensual/periodificaciones/${id}/aprobar`,
        `/cierre-mensual/periodificaciones/${id}/anular`,
        '/cierre-mensual/2026/10/reabrir',
        '/cierre-mensual/2026/10/reaperturas',
      ],
    );
    expect(peticiones.mock.calls[3][1]).toMatchObject({
      method: 'POST',
      headers: { 'Idempotency-Key': 'prep' },
    });
    expect(peticiones.mock.calls[3][1].headers).not.toHaveProperty('If-Match');
    expect(peticiones.mock.calls[5][1]).toMatchObject({
      headers: { 'If-Match': '"2"', 'Idempotency-Key': 'apr' },
    });
    expect(peticiones.mock.calls[7][1]).toMatchObject({
      method: 'POST',
      body: JSON.stringify({ motivo: reapertura.motivo }),
      headers: { 'If-Match': '"2"', 'Idempotency-Key': 'reab' },
    });
  } finally {
    await cliente.close();
    await servidor.close();
    vi.unstubAllGlobals();
  }
});
