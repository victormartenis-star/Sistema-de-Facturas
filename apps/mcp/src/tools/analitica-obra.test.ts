import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { expect, it, vi } from 'vitest';
import { registrarAnaliticaObra } from './analitica-obra';

it('expone periodificación complementaria, capítulos y CO-PA con contratos, If-Match e idempotencia', async () => {
  const id = '11111111-1111-4111-8111-111111111111';
  const complementaria = {
    id,
    ejercicio: 2026,
    mes: 12,
    estado: 'borrador',
    fechaCorte: '2026-12-31',
    fechaReversion: '2027-01-01',
    produccionCentimos: '900719925474099',
    serviciosCentimos: '45000',
    totalCentimos: '900719925519099',
    lineas: [
      {
        posicion: 1,
        tipo: 'produccion',
        projectId: id,
        capitulo: '01',
        certificacionSubcontrataId: null,
        proveedorId: null,
        descripcion: 'Obra ejecutada pendiente de certificar',
        ejecutadoOrigenCentimos: '900719925674099',
        certificadoOrigenCentimos: '200000',
        importeCentimos: '900719925474099',
        cuenta: '7050',
      },
    ],
    preparadaPor: id,
    aprobadaPor: null,
    aprobadaEn: null,
    asientoId: null,
    asientoReversionId: null,
    motivoAnulacion: null,
    version: 1,
  };
  const propuesta = {
    ejercicio: 2026,
    mes: 12,
    fechaCorte: '2026-12-31',
    fechaReversion: '2027-01-01',
    obras: [
      {
        projectId: id,
        codigo: 'OB-1',
        nombre: 'Obra',
        vigenteCentimos: '1000000',
        certificadoOrigenCentimos: '200000',
      },
    ],
    servicios: [],
    serviciosCentimos: '0',
  };
  const fila = {
    capitulo: null,
    vigenteCentimos: '0',
    comprometidoCentimos: '55000',
    costeRealCentimos: '0',
    periodificadoCentimos: '45000',
    totalCentimos: '100000',
    disponibleCentimos: '-100000',
    desviacionCentimos: '100000',
    desviacionBps: null,
    consumoBps: null,
    nivel: 'sin_presupuesto',
  };
  const desglose = {
    projectId: id,
    fechaCorte: '2026-12-31',
    periodo: { ejercicio: 2026, mes: 12 },
    capitulos: [fila],
    totales: fila,
  };
  const cifras = {
    vigenteCentimos: '1000000',
    certificadoCentimos: '200000',
    produccionNoCertificadaCentimos: '150000',
    ingresosCentimos: '350000',
    costeRealCentimos: '500000',
    periodificadoCentimos: '45000',
    costesCentimos: '545000',
    margenCentimos: '-195000',
    margenBps: '-5571',
    cobradoCentimos: '0',
    pagadoCentimos: '0',
    margenCajaCentimos: '0',
    desviacionCentimos: '-455000',
    desviacionBps: '-4550',
  };
  const copa = {
    ejercicio: 2026,
    mes: 12,
    fechaCorte: '2026-12-31',
    obras: [{ projectId: id, codigo: 'OB-1', nombre: 'Obra', ...cifras }],
    totales: cifras,
  };
  const cierre = {
    ejercicio: 2026,
    mes: 12,
    fechaCorte: '2026-12-31',
    cierres: [
      {
        id,
        projectId: id,
        codigo: 'OB-1',
        nombre: 'Obra',
        ...cifras,
        creadoPor: id,
        creadoEn: '2026-12-09T10:00:00.000Z',
      },
    ],
  };
  const sod = {
    status: 403,
    errorCode: 'SOD_CONFLICT',
    detail:
      'Quien prepara la periodificación complementaria no puede aprobarla',
    correlationId: 'ref-403',
  };
  const peticiones = vi
    .fn()
    .mockResolvedValueOnce(Response.json(propuesta))
    .mockResolvedValueOnce(Response.json([complementaria]))
    .mockResolvedValueOnce(Response.json(complementaria))
    .mockResolvedValueOnce(Response.json(complementaria, { status: 201 }))
    .mockResolvedValueOnce(Response.json({ ...complementaria, version: 2 }))
    .mockResolvedValueOnce(Response.json(sod, { status: 403 }))
    .mockResolvedValueOnce(
      Response.json({ ...complementaria, estado: 'anulada', version: 3 }),
    )
    .mockResolvedValueOnce(Response.json(desglose))
    .mockResolvedValueOnce(Response.json(copa))
    .mockResolvedValueOnce(Response.json(cierre))
    .mockResolvedValueOnce(Response.json(cierre, { status: 201 }));
  vi.stubGlobal('fetch', peticiones);
  const servidor = new McpServer({ name: 'analitica-obra', version: '1' });
  registrarAnaliticaObra(servidor);
  const cliente = new Client({ name: 'prueba', version: '1' });
  const [ladoCliente, ladoServidor] = InMemoryTransport.createLinkedPair();
  await servidor.connect(ladoServidor);
  await cliente.connect(ladoCliente);
  const llamar = (name: string, args: Record<string, unknown>) =>
    cliente.callTool({ name, arguments: args });
  try {
    const { tools } = await cliente.listTools();
    expect(tools).toHaveLength(11);
    expect(tools.every((t) => t.outputSchema?.type === 'object')).toBe(true);
    const periodo = { ejercicio: 2026, mes: 12 };
    expect(
      await llamar('propuesta_periodificacion_complementaria', periodo),
    ).toMatchObject({ structuredContent: { resultado: propuesta } });
    expect(
      await llamar('listar_periodificaciones_complementarias', periodo),
    ).toMatchObject({
      structuredContent: { resultado: { items: [complementaria] } },
    });
    await llamar('consultar_periodificacion_complementaria', {
      periodificacionId: id,
    });
    expect(
      await llamar('preparar_periodificacion_complementaria', {
        ...periodo,
        produccion: [
          {
            projectId: id,
            capitulo: '01',
            ejecutadoOrigenCentimos: '900719925674099',
          },
        ],
        clave: 'prep',
      }),
    ).toMatchObject({
      structuredContent: {
        resultado: { produccionCentimos: '900719925474099' },
      },
    });
    await llamar('recalcular_periodificacion_complementaria', {
      periodificacionId: id,
      version: 1,
      clave: 'rec',
    });
    expect(
      await llamar('aprobar_periodificacion_complementaria', {
        periodificacionId: id,
        version: 2,
        clave: 'apr',
      }),
    ).toMatchObject({ isError: true, structuredContent: { resultado: sod } });
    expect(
      await llamar('anular_periodificacion_complementaria', {
        periodificacionId: id,
        version: 2,
        motivo: 'Preparada por error',
      }),
    ).toMatchObject({
      structuredContent: { resultado: { estado: 'anulada' } },
    });
    expect(
      await llamar('desglose_capitulos_obra', { projectId: id, ...periodo }),
    ).toMatchObject({ structuredContent: { resultado: desglose } });
    expect(await llamar('cuadro_copa_obras', periodo)).toMatchObject({
      structuredContent: { resultado: copa },
    });
    expect(await llamar('listar_cierres_copa', periodo)).toMatchObject({
      structuredContent: { resultado: { items: cierre.cierres } },
    });
    expect(
      await llamar('cerrar_copa_mes', { ...periodo, clave: 'copa' }),
    ).toMatchObject({ structuredContent: { resultado: cierre } });
    // Versión no positiva o anular sin motivo: no se llama a la API.
    expect(
      await llamar('aprobar_periodificacion_complementaria', {
        periodificacionId: id,
        version: 0,
      }),
    ).toMatchObject({ isError: true });
    expect(
      await llamar('anular_periodificacion_complementaria', {
        periodificacionId: id,
        version: 1,
      }),
    ).toMatchObject({ isError: true });
    expect(peticiones).toHaveBeenCalledTimes(11);
    const llamadas = peticiones.mock.calls.map(([url, init]) => ({
      ruta: `${new URL(url).pathname}${new URL(url).search}`,
      init,
    }));
    expect(llamadas[0].ruta).toBe(
      '/cierre-mensual/2026/12/complementaria/propuesta',
    );
    expect(llamadas[3]).toMatchObject({
      ruta: '/cierre-mensual/2026/12/complementaria',
      init: { method: 'POST', headers: { 'Idempotency-Key': 'prep' } },
    });
    expect(llamadas[3].init.headers).not.toHaveProperty('If-Match');
    expect(llamadas[4]).toMatchObject({
      ruta: `/cierre-mensual/complementarias/${id}/recalcular`,
      init: { headers: { 'If-Match': '"1"', 'Idempotency-Key': 'rec' } },
    });
    expect(llamadas[5].init.headers).toMatchObject({ 'If-Match': '"2"' });
    expect(llamadas[6].init).toMatchObject({
      body: JSON.stringify({ motivo: 'Preparada por error' }),
    });
    expect(llamadas[7].ruta).toBe(
      `/control-presupuestario/obras/${id}/capitulos?ejercicio=2026&mes=12`,
    );
    expect(llamadas[10]).toMatchObject({
      ruta: '/control-presupuestario/copa/cierres',
      init: {
        method: 'POST',
        body: JSON.stringify(periodo),
        headers: { 'Idempotency-Key': 'copa' },
      },
    });
  } finally {
    await cliente.close();
    await servidor.close();
    vi.unstubAllGlobals();
  }
});
