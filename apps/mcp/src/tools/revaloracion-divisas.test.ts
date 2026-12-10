import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { expect, it, vi } from 'vitest';
import { registrarRevaloracionDivisas } from './revaloracion-divisas';

it('expone la revaloración de divisas con contratos, If-Match, idempotencia y SoD', async () => {
  const id = '11111111-1111-4111-8111-111111111111';
  const tipo = {
    id,
    ejercicio: 2026,
    mes: 11,
    moneda: 'USD',
    tipo: '1.050000',
    fuente: 'BCE',
    fijadoPor: id,
    actualizadoEn: '2026-11-30T10:00:00.000Z',
    version: 1,
  };
  const linea = {
    posicion: 1,
    bankAccountId: id,
    nombre: 'Cuenta USD',
    moneda: 'USD',
    saldoDivisaCentimos: '9007199254740993',
    contravalorHistoricoCentimos: '9007199254740993',
    tipo: '1.050000',
    contravalorCierreCentimos: '8578284052134279',
    diferenciaCentimos: '-428915202606714',
    cuenta: '6680',
  };
  const propuesta = {
    ejercicio: 2026,
    mes: 11,
    fechaCorte: '2026-11-30',
    fechaReversion: '2026-12-01',
    tipos: [tipo],
    lineas: [linea],
    gananciasCentimos: '0',
    perdidasCentimos: '428915202606714',
    netoCentimos: '-428915202606714',
    cuentasSinDiferencia: 0,
    monedasSinTipo: [],
  };
  const revaloracion = {
    id,
    ejercicio: 2026,
    mes: 11,
    estado: 'borrador',
    fechaCorte: '2026-11-30',
    fechaReversion: '2026-12-01',
    gananciasCentimos: '0',
    perdidasCentimos: '428915202606714',
    netoCentimos: '-428915202606714',
    lineas: [linea],
    preparadaPor: id,
    aprobadaPor: null,
    aprobadaEn: null,
    asientoId: null,
    asientoReversionId: null,
    motivoAnulacion: null,
    version: 1,
  };
  const sod = {
    status: 403,
    errorCode: 'SOD_CONFLICT',
    detail: 'Quien prepara la revaloración no puede aprobarla',
    correlationId: 'ref-403',
  };
  const peticiones = vi
    .fn()
    .mockResolvedValueOnce(Response.json([tipo]))
    .mockResolvedValueOnce(Response.json(tipo))
    .mockResolvedValueOnce(Response.json({ ...tipo, version: 2 }))
    .mockResolvedValueOnce(Response.json(propuesta))
    .mockResolvedValueOnce(Response.json([revaloracion]))
    .mockResolvedValueOnce(Response.json(revaloracion))
    .mockResolvedValueOnce(Response.json(revaloracion, { status: 201 }))
    .mockResolvedValueOnce(Response.json({ ...revaloracion, version: 2 }))
    .mockResolvedValueOnce(Response.json(sod, { status: 403 }))
    .mockResolvedValueOnce(
      Response.json({
        ...revaloracion,
        estado: 'anulada',
        motivoAnulacion: 'Tipo mal fijado',
        version: 3,
      }),
    );
  vi.stubGlobal('fetch', peticiones);
  const servidor = new McpServer({ name: 'revaloracion', version: '1' });
  registrarRevaloracionDivisas(servidor);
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
      await llamar('listar_tipos_cierre_divisa', { ejercicio: 2026, mes: 11 }),
    ).toMatchObject({ structuredContent: { resultado: { items: [tipo] } } });
    expect(
      await llamar('fijar_tipo_cierre_divisa', {
        ejercicio: 2026,
        mes: 11,
        moneda: 'USD',
        tipo: '1.05',
        fuente: 'BCE',
        clave: 'alta',
      }),
    ).toMatchObject({ structuredContent: { resultado: { version: 1 } } });
    expect(
      await llamar('fijar_tipo_cierre_divisa', {
        ejercicio: 2026,
        mes: 11,
        moneda: 'USD',
        tipo: '1.06',
        version: 1,
        clave: 'corr',
      }),
    ).toMatchObject({ structuredContent: { resultado: { version: 2 } } });
    expect(
      await llamar('propuesta_revaloracion_divisas', {
        ejercicio: 2026,
        mes: 11,
      }),
    ).toMatchObject({ structuredContent: { resultado: propuesta } });
    expect(
      await llamar('listar_revaloraciones_divisas', {
        ejercicio: 2026,
        mes: 11,
      }),
    ).toMatchObject({
      structuredContent: { resultado: { items: [revaloracion] } },
    });
    expect(
      await llamar('consultar_revaloracion_divisas', { revaloracionId: id }),
    ).toMatchObject({ structuredContent: { resultado: { id, version: 1 } } });
    expect(
      await llamar('preparar_revaloracion_divisas', {
        ejercicio: 2026,
        mes: 11,
        clave: 'prep',
      }),
    ).toMatchObject({
      structuredContent: { resultado: { estado: 'borrador' } },
    });
    expect(
      await llamar('recalcular_revaloracion_divisas', {
        revaloracionId: id,
        version: 1,
        clave: 'rec',
      }),
    ).toMatchObject({ structuredContent: { resultado: { version: 2 } } });
    expect(
      await llamar('aprobar_revaloracion_divisas', {
        revaloracionId: id,
        version: 2,
        clave: 'apr',
      }),
    ).toMatchObject({ isError: true, structuredContent: { resultado: sod } });
    expect(
      await llamar('anular_revaloracion_divisas', {
        revaloracionId: id,
        version: 2,
        motivo: 'Tipo mal fijado',
      }),
    ).toMatchObject({
      structuredContent: { resultado: { estado: 'anulada' } },
    });
    // Versión no positiva, euro, tipo no válido o motivo corto: se rechaza sin llamar a la API.
    expect(
      await llamar('aprobar_revaloracion_divisas', {
        revaloracionId: id,
        version: 0,
      }),
    ).toMatchObject({ isError: true });
    expect(
      await llamar('fijar_tipo_cierre_divisa', {
        ejercicio: 2026,
        mes: 11,
        moneda: 'USD',
        tipo: '1.05',
        version: 0,
      }),
    ).toMatchObject({ isError: true });
    expect(
      await llamar('fijar_tipo_cierre_divisa', {
        ejercicio: 2026,
        mes: 11,
        moneda: 'EUR',
        tipo: '1',
      }),
    ).toMatchObject({ isError: true });
    expect(
      await llamar('fijar_tipo_cierre_divisa', {
        ejercicio: 2026,
        mes: 11,
        moneda: 'USD',
        tipo: '0',
      }),
    ).toMatchObject({ isError: true });
    expect(
      await llamar('anular_revaloracion_divisas', {
        revaloracionId: id,
        version: 2,
        motivo: 'no',
      }),
    ).toMatchObject({ isError: true });
    expect(peticiones).toHaveBeenCalledTimes(10);
    expect(peticiones.mock.calls.map(([url]) => new URL(url).pathname)).toEqual(
      [
        '/revaloracion-divisas/periodos/2026/11/tipos',
        '/revaloracion-divisas/periodos/2026/11/tipos/USD',
        '/revaloracion-divisas/periodos/2026/11/tipos/USD',
        '/revaloracion-divisas/periodos/2026/11/propuesta',
        '/revaloracion-divisas/periodos/2026/11/revaloraciones',
        `/revaloracion-divisas/revaloraciones/${id}`,
        '/revaloracion-divisas/periodos/2026/11/revaloraciones',
        `/revaloracion-divisas/revaloraciones/${id}/recalcular`,
        `/revaloracion-divisas/revaloraciones/${id}/aprobar`,
        `/revaloracion-divisas/revaloraciones/${id}/anular`,
      ],
    );
    // Alta del tipo: sin If-Match (la API responde 412 si llega con uno).
    expect(peticiones.mock.calls[1][1]).toMatchObject({
      method: 'PUT',
      body: JSON.stringify({ tipo: '1.05', fuente: 'BCE' }),
      headers: { 'Idempotency-Key': 'alta' },
    });
    expect(peticiones.mock.calls[1][1].headers).not.toHaveProperty('If-Match');
    expect(peticiones.mock.calls[2][1]).toMatchObject({
      method: 'PUT',
      body: JSON.stringify({ tipo: '1.06' }),
      headers: { 'If-Match': '"1"', 'Idempotency-Key': 'corr' },
    });
    expect(peticiones.mock.calls[6][1]).toMatchObject({
      method: 'POST',
      body: '{}',
      headers: { 'Idempotency-Key': 'prep' },
    });
    expect(peticiones.mock.calls[6][1].headers).not.toHaveProperty('If-Match');
    expect(peticiones.mock.calls[8][1]).toMatchObject({
      headers: { 'If-Match': '"2"', 'Idempotency-Key': 'apr' },
    });
    expect(peticiones.mock.calls[9][1]).toMatchObject({
      body: JSON.stringify({ motivo: 'Tipo mal fijado' }),
      headers: { 'If-Match': '"2"' },
    });
    expect(peticiones.mock.calls[9][1].headers['Idempotency-Key']).toBeTruthy();
  } finally {
    await cliente.close();
    await servidor.close();
    vi.unstubAllGlobals();
  }
});
