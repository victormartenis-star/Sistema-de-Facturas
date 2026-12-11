import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { expect, it, vi } from 'vitest';
import { registrarDevengoInteresesPolizas } from './devengo-intereses-polizas';

it('expone el devengo de intereses de pólizas con contratos, If-Match, idempotencia y SoD', async () => {
  const id = '11111111-1111-4111-8111-111111111111';
  const linea = {
    posicion: 1,
    creditLineId: id,
    referencia: 'POL-A',
    entidad: 'Banco Uno',
    desde: '2026-11-01',
    hasta: '2026-12-01',
    dias: 30,
    numeros: '9007199254740993',
    tipo: '3.600',
    importeCentimos: '10800',
    cuenta: '6623',
    contrapartida: '5270',
    liquidacionPrevista: '2026-12-31',
  };
  const prevision = {
    desde: '2026-12-10',
    hasta: '2027-02-01',
    base: 365,
    tramos: [
      {
        creditLineId: id,
        referencia: 'POL-A',
        mes: '2026-12',
        desde: '2026-12-10',
        hasta: '2027-01-01',
        dias: 22,
        importeCentimos: '7920',
      },
    ],
    totalCentimos: '7920',
  };
  const propuesta = {
    ejercicio: 2026,
    mes: 11,
    fechaCorte: '2026-11-30',
    fechaReversion: '2026-12-01',
    base: 360,
    lineas: [linea],
    totalCentimos: '10800',
    polizasSinTipo: ['POL-B'],
    polizasSinIntereses: 0,
    avisos: [],
  };
  const devengo = {
    id,
    ejercicio: 2026,
    mes: 11,
    estado: 'borrador',
    fechaCorte: '2026-11-30',
    fechaReversion: '2026-12-01',
    base: 360,
    totalCentimos: '10800',
    lineas: [linea],
    preparadoPor: id,
    aprobadoPor: null,
    aprobadoEn: null,
    asientoId: null,
    asientoReversionId: null,
    motivoAnulacion: null,
    version: 1,
  };
  const sod = {
    status: 403,
    errorCode: 'SOD_CONFLICT',
    detail: 'Quien prepara el devengo no puede aprobarlo',
    correlationId: 'ref-403',
  };
  const peticiones = vi
    .fn()
    .mockResolvedValueOnce(Response.json(prevision))
    .mockResolvedValueOnce(Response.json(propuesta))
    .mockResolvedValueOnce(Response.json([devengo]))
    .mockResolvedValueOnce(Response.json(devengo))
    .mockResolvedValueOnce(Response.json(devengo, { status: 201 }))
    .mockResolvedValueOnce(Response.json({ ...devengo, version: 2 }))
    .mockResolvedValueOnce(Response.json(sod, { status: 403 }))
    .mockResolvedValueOnce(
      Response.json({
        ...devengo,
        estado: 'anulado',
        motivoAnulacion: 'Tipo mal pactado',
        version: 3,
      }),
    );
  vi.stubGlobal('fetch', peticiones);
  const servidor = new McpServer({ name: 'devengo', version: '1' });
  registrarDevengoInteresesPolizas(servidor);
  const cliente = new Client({ name: 'prueba', version: '1' });
  const [ladoCliente, ladoServidor] = InMemoryTransport.createLinkedPair();
  await servidor.connect(ladoServidor);
  await cliente.connect(ladoCliente);
  const llamar = (name: string, args: Record<string, unknown>) =>
    cliente.callTool({ name, arguments: args });
  try {
    const { tools } = await cliente.listTools();
    expect(tools).toHaveLength(8);
    expect(tools.every((t) => t.outputSchema?.type === 'object')).toBe(true);
    expect(
      await llamar('prevision_intereses_polizas', {
        desde: '2026-12-10',
        hasta: '2027-02-01',
        base: 365,
      }),
    ).toMatchObject({ structuredContent: { resultado: prevision } });
    expect(
      await llamar('propuesta_devengo_intereses_polizas', {
        ejercicio: 2026,
        mes: 11,
      }),
    ).toMatchObject({ structuredContent: { resultado: propuesta } });
    expect(
      await llamar('listar_devengos_intereses_polizas', {
        ejercicio: 2026,
        mes: 11,
      }),
    ).toMatchObject({ structuredContent: { resultado: { items: [devengo] } } });
    expect(
      await llamar('consultar_devengo_intereses_polizas', { devengoId: id }),
    ).toMatchObject({ structuredContent: { resultado: { id, version: 1 } } });
    expect(
      await llamar('preparar_devengo_intereses_polizas', {
        ejercicio: 2026,
        mes: 11,
        base: 365,
        clave: 'prep',
      }),
    ).toMatchObject({
      structuredContent: { resultado: { estado: 'borrador' } },
    });
    expect(
      await llamar('recalcular_devengo_intereses_polizas', {
        devengoId: id,
        version: 1,
        clave: 'rec',
      }),
    ).toMatchObject({ structuredContent: { resultado: { version: 2 } } });
    expect(
      await llamar('aprobar_devengo_intereses_polizas', {
        devengoId: id,
        version: 2,
        clave: 'apr',
      }),
    ).toMatchObject({ isError: true, structuredContent: { resultado: sod } });
    expect(
      await llamar('anular_devengo_intereses_polizas', {
        devengoId: id,
        version: 2,
        motivo: 'Tipo mal pactado',
      }),
    ).toMatchObject({
      structuredContent: { resultado: { estado: 'anulado' } },
    });
    // Versión no positiva, base inválida o motivo corto: sin llamar a la API.
    expect(
      await llamar('aprobar_devengo_intereses_polizas', {
        devengoId: id,
        version: 0,
      }),
    ).toMatchObject({ isError: true });
    expect(
      await llamar('preparar_devengo_intereses_polizas', {
        ejercicio: 2026,
        mes: 11,
        base: 300,
      }),
    ).toMatchObject({ isError: true });
    expect(
      await llamar('anular_devengo_intereses_polizas', {
        devengoId: id,
        version: 2,
        motivo: 'no',
      }),
    ).toMatchObject({ isError: true });
    expect(peticiones).toHaveBeenCalledTimes(8);
    const urls = peticiones.mock.calls.map(([url]) => new URL(url));
    expect(urls.map((u) => u.pathname)).toEqual([
      '/devengo-intereses-polizas/prevision',
      '/devengo-intereses-polizas/periodos/2026/11/propuesta',
      '/devengo-intereses-polizas/periodos/2026/11/devengos',
      `/devengo-intereses-polizas/devengos/${id}`,
      '/devengo-intereses-polizas/periodos/2026/11/devengos',
      `/devengo-intereses-polizas/devengos/${id}/recalcular`,
      `/devengo-intereses-polizas/devengos/${id}/aprobar`,
      `/devengo-intereses-polizas/devengos/${id}/anular`,
    ]);
    expect(urls[0].search).toBe('?hasta=2027-02-01&desde=2026-12-10&base=365');
    expect(urls[1].search).toBe('');
    expect(peticiones.mock.calls[4][1]).toMatchObject({
      method: 'POST',
      body: JSON.stringify({ base: 365 }),
      headers: { 'Idempotency-Key': 'prep' },
    });
    expect(peticiones.mock.calls[4][1].headers).not.toHaveProperty('If-Match');
    expect(peticiones.mock.calls[6][1]).toMatchObject({
      headers: { 'If-Match': '"2"', 'Idempotency-Key': 'apr' },
    });
    expect(peticiones.mock.calls[7][1]).toMatchObject({
      body: JSON.stringify({ motivo: 'Tipo mal pactado' }),
      headers: { 'If-Match': '"2"' },
    });
    expect(peticiones.mock.calls[7][1].headers['Idempotency-Key']).toBeTruthy();
  } finally {
    await cliente.close();
    await servidor.close();
    vi.unstubAllGlobals();
  }
});
