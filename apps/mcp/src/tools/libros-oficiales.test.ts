import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { afterEach, expect, it, vi } from 'vitest';
import { registrarLibrosOficiales } from './libros-oficiales';

afterEach(() => vi.unstubAllGlobals());

it('consulta, valida y muta libros con idempotencia, versión positiva y errores de dominio', async () => {
  const id = '11111111-1111-4111-8111-111111111111';
  const libro = {
    id,
    version: 2,
    estado: 'generado',
    hash: 'a'.repeat(64),
    totalDebeCentimos: '9007199254740993',
  };
  const peticiones = vi.fn(async (url: string, init?: RequestInit) => {
    if (url.includes('/correlatividad'))
      return Response.json({ ejercicio: 2026, correlativa: true, asientos: 1 });
    if (url.includes('/saldos?'))
      return Response.json([
        {
          mes: 1,
          cuentaId: id,
          cuenta: '6210',
          debeCentimos: '9007199254740993',
          haberCentimos: '0',
          lineas: 1,
        },
      ]);
    if (url.endsWith(`/libros/${id}`)) return Response.json(libro);
    if (url.endsWith(`/libros/${id}/estado`)) {
      expect((init?.headers as Record<string, string>)['If-Match']).toBe('"2"');
      expect((init?.headers as Record<string, string>)['Idempotency-Key']).toBe(
        'prueba',
      );
      return Response.json({ ...libro, estado: 'presentado', version: 3 });
    }
    return Response.json(
      { status: 409, errorCode: 'OFFICIAL_BOOK_STALE', detail: 'Obsoleto' },
      { status: 409 },
    );
  });
  vi.stubGlobal('fetch', peticiones);
  const servidor = new McpServer({ name: 'libros', version: '1' });
  registrarLibrosOficiales(servidor);
  const cliente = new Client({ name: 'prueba', version: '1' });
  const [ladoCliente, ladoServidor] = InMemoryTransport.createLinkedPair();
  await servidor.connect(ladoServidor);
  await cliente.connect(ladoCliente);
  const llamar = (name: string, args: Record<string, unknown>) =>
    cliente.callTool({ name, arguments: args });
  expect((await cliente.listTools()).tools).toHaveLength(9);
  expect(await llamar('saldos_mensuales', { ejercicio: 2026 })).toMatchObject({
    structuredContent: { items: [{ debeCentimos: '9007199254740993' }] },
  });
  expect(
    await llamar('verificar_correlatividad', { ejercicio: 2026 }),
  ).toMatchObject({ structuredContent: { correlativa: true } });
  const antes = peticiones.mock.calls.length;
  expect(
    await llamar('generar_libro_oficial', {
      ejercicio: 2026,
      libro: 'inventarios_cuentas_anuales',
      oficial: true,
    }),
  ).toMatchObject({
    isError: true,
    structuredContent: { errorCode: 'OFFICIAL_BOOK_STALE' },
  });
  expect(peticiones.mock.calls.length).toBe(antes + 1);
  expect(
    await llamar('cambiar_estado_libro', {
      id,
      estado: 'presentado',
      clave: 'prueba',
    }),
  ).toMatchObject({ structuredContent: { version: 3 } });
  expect(await llamar('comprobar_integridad_libro', { id })).toMatchObject({
    isError: true,
    structuredContent: { errorCode: 'OFFICIAL_BOOK_STALE' },
  });
  await cliente.close();
  await servidor.close();
});
