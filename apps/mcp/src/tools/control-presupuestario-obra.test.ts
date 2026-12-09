import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { expect, it, vi } from 'vitest';
import { registrarControlPresupuestarioObra } from './control-presupuestario-obra';

it('expone el control presupuestario por obra con contratos, If-Match e idempotencia', async () => {
  const id = '11111111-1111-4111-8111-111111111111';
  const cifras = {
    originalCentimos: '9007199254740993',
    modificacionesCentimos: '-150000',
    vigenteCentimos: '9007199254590993',
    comprometidoCentimos: '200000',
    costeRealCentimos: '500000',
    periodificadoCentimos: '100000',
    totalCentimos: '800000',
    disponibleCentimos: '9007199253790993',
    desviacionCentimos: '-9007199253790993',
    desviacionBps: '-9999',
    consumoBps: '1',
    certificadoCentimos: '0',
    facturadoCentimos: '0',
    nivel: 'ok',
  };
  const umbrales = {
    projectId: id,
    avisoBps: 9000,
    criticoBps: 10000,
    version: 0,
    porDefecto: true,
  };
  const control = {
    projectId: id,
    fechaCorte: '2026-12-31',
    periodo: { ejercicio: 2026, mes: 12 },
    ...cifras,
    umbrales,
    capitulos: [
      {
        capitulo: '01',
        originalCentimos: '600000',
        modificacionesCentimos: '200000',
        vigenteCentimos: '800000',
      },
    ],
    modificacionesPendientes: 1,
    alerta: null,
  };
  const modificacion = {
    id,
    projectId: id,
    budgetId: id,
    motivo: 'Modificado nº 1',
    estado: 'borrador',
    totalCentimos: '-150000',
    lineas: [
      {
        posicion: 1,
        capitulo: '02',
        descripcion: null,
        importeCentimos: '-150000',
      },
    ],
    preparadaPor: id,
    decididaPor: null,
    decididaEn: null,
    motivoDecision: null,
    creadaEn: '2026-12-09T10:00:00.000Z',
    version: 1,
  };
  const alerta = {
    id,
    projectId: id,
    snapshotId: id,
    nivel: 'aviso',
    estado: 'abierta',
    observadoBps: '6957',
    umbralBps: 6500,
    desviacionCentimos: '-350000',
    abiertaEn: '2026-12-09T10:00:00.000Z',
    reconocidaPor: null,
    reconocidaEn: null,
    nota: null,
    resueltaEn: null,
    version: 1,
  };
  const foto = {
    id,
    projectId: id,
    ejercicio: 2026,
    mes: 12,
    fechaCorte: '2026-12-31',
    ...cifras,
    umbrales: { avisoBps: 6500, criticoBps: 9000 },
    creadaPor: id,
    creadaEn: '2026-12-09T10:00:00.000Z',
  };
  const sod = {
    status: 403,
    errorCode: 'SOD_CONFLICT',
    detail: 'Quien prepara la modificación presupuestaria no puede aprobarla',
    correlationId: 'ref-403',
  };
  const peticiones = vi
    .fn()
    .mockResolvedValueOnce(Response.json(control))
    .mockResolvedValueOnce(Response.json(umbrales))
    .mockResolvedValueOnce(
      Response.json({
        ...umbrales,
        avisoBps: 6500,
        version: 1,
        porDefecto: false,
      }),
    )
    .mockResolvedValueOnce(
      Response.json({
        ...umbrales,
        avisoBps: 6000,
        version: 2,
        porDefecto: false,
      }),
    )
    .mockResolvedValueOnce(Response.json([modificacion]))
    .mockResolvedValueOnce(Response.json(modificacion))
    .mockResolvedValueOnce(Response.json(modificacion, { status: 201 }))
    .mockResolvedValueOnce(Response.json(sod, { status: 403 }))
    .mockResolvedValueOnce(
      Response.json({ ...modificacion, estado: 'rechazada', version: 2 }),
    )
    .mockResolvedValueOnce(
      Response.json({ ...modificacion, estado: 'anulada', version: 2 }),
    )
    .mockResolvedValueOnce(
      Response.json({ foto, alerta, transicion: 'abrir' }, { status: 201 }),
    )
    .mockResolvedValueOnce(Response.json([foto]))
    .mockResolvedValueOnce(Response.json([alerta]))
    .mockResolvedValueOnce(
      Response.json({ ...alerta, estado: 'reconocida', version: 2 }),
    );
  vi.stubGlobal('fetch', peticiones);
  const servidor = new McpServer({ name: 'control-obra', version: '1' });
  registrarControlPresupuestarioObra(servidor);
  const cliente = new Client({ name: 'prueba', version: '1' });
  const [ladoCliente, ladoServidor] = InMemoryTransport.createLinkedPair();
  await servidor.connect(ladoServidor);
  await cliente.connect(ladoCliente);
  const llamar = (name: string, args: Record<string, unknown>) =>
    cliente.callTool({ name, arguments: args });
  try {
    const { tools } = await cliente.listTools();
    expect(tools).toHaveLength(13);
    expect(tools.every((t) => t.outputSchema?.type === 'object')).toBe(true);
    expect(
      await llamar('control_presupuestario_obra', {
        projectId: id,
        ejercicio: 2026,
        mes: 12,
      }),
    ).toMatchObject({ structuredContent: { resultado: control } });
    expect(
      await llamar('umbrales_presupuesto_obra', { projectId: id }),
    ).toMatchObject({ structuredContent: { resultado: umbrales } });
    // Versión 0: alta sin If-Match; versión 1: cambio con If-Match.
    await llamar('fijar_umbrales_presupuesto_obra', {
      projectId: id,
      avisoBps: 6500,
      criticoBps: 9000,
      version: 0,
    });
    expect(
      await llamar('fijar_umbrales_presupuesto_obra', {
        projectId: id,
        avisoBps: 6000,
        criticoBps: 9000,
        version: 1,
      }),
    ).toMatchObject({ structuredContent: { resultado: { version: 2 } } });
    expect(
      await llamar('listar_modificaciones_presupuesto', { projectId: id }),
    ).toMatchObject({
      structuredContent: { resultado: { items: [modificacion] } },
    });
    await llamar('consultar_modificacion_presupuesto', { modificacionId: id });
    expect(
      await llamar('preparar_modificacion_presupuesto', {
        projectId: id,
        motivo: 'Modificado nº 1',
        lineas: [{ capitulo: '02', importeCentimos: '-150000' }],
        clave: 'prep',
      }),
    ).toMatchObject({
      structuredContent: { resultado: { estado: 'borrador' } },
    });
    expect(
      await llamar('aprobar_modificacion_presupuesto', {
        modificacionId: id,
        version: 1,
        clave: 'apr',
      }),
    ).toMatchObject({ isError: true, structuredContent: { resultado: sod } });
    expect(
      await llamar('rechazar_modificacion_presupuesto', {
        modificacionId: id,
        version: 1,
        motivo: 'No procede',
      }),
    ).toMatchObject({
      structuredContent: { resultado: { estado: 'rechazada' } },
    });
    await llamar('anular_modificacion_presupuesto', {
      modificacionId: id,
      version: 1,
      motivo: 'Duplicada',
    });
    expect(
      await llamar('evaluar_control_presupuestario_obra', {
        projectId: id,
        ejercicio: 2026,
        mes: 12,
        clave: 'eval',
      }),
    ).toMatchObject({
      structuredContent: { resultado: { transicion: 'abrir', alerta } },
    });
    expect(
      await llamar('listar_fotos_control_obra', { projectId: id }),
    ).toMatchObject({ structuredContent: { resultado: { items: [foto] } } });
    expect(
      await llamar('listar_alertas_desviacion', { projectId: id }),
    ).toMatchObject({ structuredContent: { resultado: { items: [alerta] } } });
    expect(
      await llamar('reconocer_alerta_desviacion', {
        alertaId: id,
        version: 1,
        nota: 'Revisado con el jefe de obra',
        clave: 'rec',
      }),
    ).toMatchObject({
      structuredContent: { resultado: { estado: 'reconocida' } },
    });
    // Sin versión válida o rechazo sin motivo: no se llama a la API.
    expect(
      await llamar('aprobar_modificacion_presupuesto', {
        modificacionId: id,
        version: 0,
      }),
    ).toMatchObject({ isError: true });
    expect(
      await llamar('rechazar_modificacion_presupuesto', {
        modificacionId: id,
        version: 1,
      }),
    ).toMatchObject({ isError: true });
    expect(peticiones).toHaveBeenCalledTimes(14);
    const llamadas = peticiones.mock.calls.map(([url, init]) => ({
      ruta: `${new URL(url).pathname}${new URL(url).search}`,
      init,
    }));
    expect(llamadas[0].ruta).toBe(
      `/control-presupuestario/obras/${id}?ejercicio=2026&mes=12`,
    );
    expect(llamadas[2].init).toMatchObject({ method: 'PUT' });
    expect(llamadas[2].init.headers ?? {}).not.toHaveProperty('If-Match');
    expect(llamadas[3].init).toMatchObject({
      method: 'PUT',
      headers: { 'If-Match': '"1"' },
    });
    expect(llamadas[6].init).toMatchObject({
      method: 'POST',
      headers: { 'Idempotency-Key': 'prep' },
    });
    expect(llamadas[6].init.headers).not.toHaveProperty('If-Match');
    expect(llamadas[7]).toMatchObject({
      ruta: `/control-presupuestario/modificaciones/${id}/aprobar`,
      init: { headers: { 'If-Match': '"1"', 'Idempotency-Key': 'apr' } },
    });
    expect(llamadas[8].init).toMatchObject({
      body: JSON.stringify({ motivo: 'No procede' }),
    });
    expect(llamadas[13]).toMatchObject({
      ruta: `/control-presupuestario/alertas/${id}/reconocer`,
      init: { headers: { 'If-Match': '"1"', 'Idempotency-Key': 'rec' } },
    });
  } finally {
    await cliente.close();
    await servidor.close();
    vi.unstubAllGlobals();
  }
});
