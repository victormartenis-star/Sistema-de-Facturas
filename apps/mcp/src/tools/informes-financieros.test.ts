import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { registrarInformesFinancieros } from './informes-financieros';

const flujos = {
  moneda: 'EUR',
  filas: [],
  avisos: [],
  desde: '2026-01-01',
  hasta: '2026-01-31',
  meses: [1],
  efectivoInicialCentimos: ['0', '0'],
  efectivoFinalCentimos: ['9007199254740993', '9007199254740993'],
  variacionEfectivoCentimos: ['9007199254740993', '9007199254740993'],
  balanceFinalCentimos: '9007199254740993',
  cuadra: true,
};
const http = vi.fn(async (_url: string) => Response.json(flujos));
let servidor: McpServer;
let cliente: Client;

beforeEach(async () => {
  http.mockClear();
  vi.stubGlobal('fetch', http);
  servidor = new McpServer({ name: 'informes', version: '1' });
  registrarInformesFinancieros(servidor);
  cliente = new Client({ name: 'prueba', version: '1' });
  const [a, b] = InMemoryTransport.createLinkedPair();
  await servidor.connect(b);
  await cliente.connect(a);
  await cliente.listTools();
});
afterEach(async () => {
  await cliente.close();
  await servidor.close();
  vi.unstubAllGlobals();
});

it('publica una herramienta de solo lectura por ruta', async () => {
  const { tools } = await cliente.listTools();
  expect(tools.map((t) => t.name)).toEqual([
    'balance_por_masas',
    'cambios_patrimonio_neto',
    'flujos_efectivo_mensuales',
    'sensibilidad_resultado',
  ]);
  expect(tools.every((t) => t.annotations?.readOnlyHint)).toBe(true);
});

it('completa el periodo y conserva los céntimos sin redondear', async () => {
  const r = await cliente.callTool({
    name: 'flujos_efectivo_mensuales',
    arguments: { hasta: '2026-01-31' },
  });
  expect(r.isError).toBeFalsy();
  expect(r.structuredContent).toMatchObject({
    resultado: { balanceFinalCentimos: '9007199254740993' },
  });
  const url = new URL(http.mock.calls[0][0]);
  expect(url.pathname).toMatch(/\/analisis-financiero\/flujos$/);
  expect(Object.fromEntries(url.searchParams)).toEqual({
    desde: '2026-01-01',
    hasta: '2026-01-31',
  });
});

it('rechaza sin llamar a la API filtros no válidos o desconocidos', async () => {
  for (const [name, args] of [
    ['balance_por_masas', {}],
    ['balance_por_masas', { fecha: '2026-01-31', tercero: 'x' }],
    ['cambios_patrimonio_neto', { desde: '2025-12-01', hasta: '2026-01-31' }],
  ] as const) {
    const r = await cliente.callTool({ name, arguments: args });
    expect(r.isError).toBe(true);
    expect(JSON.stringify(r)).toContain('VALIDATION_ERROR');
  }
  expect(http).not.toHaveBeenCalled();
});

it('no entrega un informe que incumple el contrato', async () => {
  http.mockResolvedValueOnce(Response.json({ ...flujos, cuadra: 'sí' }));
  const r = await cliente.callTool({
    name: 'flujos_efectivo_mensuales',
    arguments: { hasta: '2026-01-31' },
  });
  expect(r.isError).toBe(true);
  expect(JSON.stringify(r)).toContain('INVALID_API_RESPONSE');
});
