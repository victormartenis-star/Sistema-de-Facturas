import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { afterEach, expect, it, vi } from 'vitest';
import type { CurvaSDto, LineaBaseDto } from '@erp/shared';
import { registrarPlanificacion } from './planificacion';

const obraId = '11111111-1111-4111-8111-111111111111';
const lineaBaseId = '22222222-2222-4222-8222-222222222222';
const presupuestoId = '33333333-3333-4333-8333-333333333333';
const mes = '2026-01';
const importe = '9007199254740993';
const resumen = {
  id: lineaBaseId,
  obraId,
  presupuestoId,
  numero: 1,
  version: 1,
  estado: 'borrador',
  fechaInicio: '2026-01-01',
  fechaFin: '2026-01-31',
  creadaEn: '2026-01-01T00:00:00.000Z',
  aprobadaEn: null,
  presupuestoProgramadoCentimos: importe,
  presupuestoSinProgramarCentimos: '1803',
} as const;
const borrador: LineaBaseDto = {
  ...resumen,
  meses: [{ mes, pvLineaBaseCentimos: importe }],
};
const aprobada: LineaBaseDto = {
  ...borrador,
  estado: 'aprobada',
  version: 2,
  aprobadaEn: '2026-01-02T00:00:00.000Z',
};
const resultadoMes = {
  pvLineaBaseCentimos: importe,
  planVigenteCentimos: importe,
  avanceCertificadoCentimos: '0',
  desviacionPlanCentimos: '0',
  desviacionAvanceCentimos: `-${importe}`,
};
const curva: CurvaSDto = {
  lineaBase: {
    ...resumen,
    estado: aprobada.estado,
    version: aprobada.version,
    aprobadaEn: aprobada.aprobadaEn,
  },
  planVigente: {
    presupuestoId,
    fechaInicio: resumen.fechaInicio,
    fechaFin: resumen.fechaFin,
    presupuestoProgramadoCentimos: importe,
    presupuestoSinProgramarCentimos: '1803',
  },
  puntos: [{ mes, mensual: resultadoMes, acumulado: resultadoMes }],
};

afterEach(() => vi.unstubAllGlobals());

it('publica cinco herramientas con salida estructurada y reenvía versión, clave y RFC 7807', async () => {
  const server = new McpServer({ name: 'planificacion-prueba', version: '1' });
  registrarPlanificacion(server);
  const cliente = new Client({ name: 'prueba', version: '1' });
  const [ladoCliente, ladoServidor] = InMemoryTransport.createLinkedPair();
  const peticiones = vi.fn();
  const respuestas = [borrador, aprobada, [resumen], borrador, curva];
  for (const cuerpo of respuestas)
    peticiones.mockResolvedValueOnce(Response.json(cuerpo));
  const problema = {
    status: 412,
    errorCode: 'VERSION_CONFLICT',
    detail: 'Versión obsoleta',
    correlationId: 'ref-fase33',
  };
  peticiones.mockResolvedValueOnce(
    Response.json(problema, {
      status: 412,
      headers: { 'X-Request-Id': 'ref-fase33' },
    }),
  );
  vi.stubGlobal('fetch', peticiones);
  await server.connect(ladoServidor);
  await cliente.connect(ladoCliente);
  const args = { obraId, lineaBaseId };
  const aprobacion = { ...args, version: 1, clave: 'intento-fase33' };
  try {
    const { tools } = await cliente.listTools();
    expect(tools).toHaveLength(5);
    expect(tools.every((tool) => tool.outputSchema?.type === 'object')).toBe(
      true,
    );
    const llamadas = [
      { name: 'generar_linea_base', arguments: { obraId } },
      { name: 'aprobar_linea_base', arguments: aprobacion },
      { name: 'listar_lineas_base', arguments: { obraId } },
      { name: 'consultar_linea_base', arguments: args },
      { name: 'consultar_curva_s', arguments: args },
    ];
    const esperadas = [
      borrador,
      aprobada,
      { items: [resumen] },
      borrador,
      curva,
    ];
    for (const [i, llamada] of llamadas.entries()) {
      expect(await cliente.callTool(llamada)).toMatchObject({
        structuredContent: { resultado: esperadas[i] },
      });
    }
    expect(peticiones.mock.calls.map(([url]) => new URL(url).pathname)).toEqual(
      [
        `/projects/${obraId}/lineas-base`,
        `/projects/${obraId}/lineas-base/${lineaBaseId}/aprobar`,
        `/projects/${obraId}/lineas-base`,
        `/projects/${obraId}/lineas-base/${lineaBaseId}`,
        `/projects/${obraId}/lineas-base/${lineaBaseId}/curva-s`,
      ],
    );
    expect(peticiones.mock.calls[0][1].headers['Idempotency-Key']).toMatch(
      /^[a-f0-9-]{36}$/,
    );
    expect(peticiones.mock.calls[1][1].headers).toMatchObject({
      'If-Match': '"1"',
      'Idempotency-Key': 'intento-fase33',
    });
    expect(
      await cliente.callTool({
        name: 'aprobar_linea_base',
        arguments: aprobacion,
      }),
    ).toMatchObject({
      isError: true,
      structuredContent: { resultado: problema },
    });
    expect(
      await cliente.callTool({
        name: 'aprobar_linea_base',
        arguments: { ...aprobacion, version: 0 },
      }),
    ).toMatchObject({ isError: true });
    expect(peticiones).toHaveBeenCalledTimes(6);
  } finally {
    await cliente.close();
    await server.close();
  }
});
