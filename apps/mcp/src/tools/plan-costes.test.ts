import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { afterEach, expect, it, vi } from 'vitest';
import { registrarPlanCostes } from './plan-costes';

afterEach(() => vi.unstubAllGlobals());

it('expone el plan de costes con validación previa, If-Match, idempotencia y errores de dominio', async () => {
  const id = '11111111-1111-4111-8111-111111111111';
  const meses = Array.from({ length: 12 }, () => '10000');
  const plan = {
    id,
    ejercicio: 2026,
    tipo: 'inicial',
    estado: 'borrador',
    nombre: 'Plan 2026',
    basePlanId: null,
    notas: null,
    totalCentimos: '9007199254740993',
    creadoPor: id,
    aprobadoPor: null,
    aprobadoEn: null,
    sustituidoEn: null,
    version: 1,
  };
  const conLineas = {
    ...plan,
    version: 2,
    lineas: [
      {
        centroId: id,
        clase: '62',
        metodo: 'lineal',
        anualCentimos: '120000',
        mesesCentimos: meses,
      },
    ],
  };
  const regla = {
    id,
    tipo: 'presupuesto',
    nivel: 'avisar',
    centroId: id,
    obraId: null,
    clase: null,
    umbralPct: '0.00',
    umbralCentimos: null,
    activa: true,
    notas: null,
    version: 1,
  };
  const ratio = {
    obraId: null,
    codigo: null,
    objetivoBp: '8200',
    comprasCentimos: '0',
    ventasCentimos: '0',
    ratioBp: null,
    cumple: true,
    excesoCentimos: '0',
    nivel: null,
  };
  const seguimiento = {
    planId: id,
    ejercicio: 2026,
    mes: 6,
    estado: 'aprobado',
    version: 3,
    centros: [],
    totales: {
      planAnualCentimos: '120000',
      planHastaCentimos: '60000',
      realHastaCentimos: '-5',
      comprometidoCentimos: '0',
      disponibleAnualCentimos: '120005',
    },
    ratioCompras: { agregado: ratio, obras: [] },
  };
  const disponible = {
    resultado: 'ok',
    bloquea: false,
    avisa: false,
    planId: id,
    centroId: id,
    presupuesto: {
      resultado: 'ok',
      nivel: 'avisar',
      planCentimos: '120000',
      limiteCentimos: '120000',
      consumidoCentimos: '20000',
      comprometidoCentimos: '0',
      importeCentimos: '0',
      excesoCentimos: '0',
      disponibleAntesCentimos: '100000',
      disponibleTrasCentimos: '100000',
    },
    cuentaCajon: null,
    ratioCompras: null,
    codigos: [],
  };
  const comparacion = {
    planAId: id,
    planBId: id,
    filas: [],
    totalACentimos: '0',
    totalBCentimos: '0',
    diferenciaCentimos: '0',
  };
  const excedido = {
    status: 422,
    errorCode: 'COST_PLAN_EMPTY',
    detail: 'El plan no tiene líneas',
  };
  const peticiones = vi
    .fn()
    .mockResolvedValueOnce(Response.json([plan]))
    .mockResolvedValueOnce(Response.json(plan, { status: 201 }))
    .mockResolvedValueOnce(Response.json(conLineas))
    .mockResolvedValueOnce(
      Response.json(excedido, {
        status: 422,
        headers: { 'content-type': 'application/problem+json' },
      }),
    )
    .mockResolvedValueOnce(Response.json(conLineas))
    .mockResolvedValueOnce(Response.json(seguimiento))
    .mockResolvedValueOnce(Response.json(comparacion))
    .mockResolvedValueOnce(Response.json(disponible))
    .mockResolvedValueOnce(Response.json([regla]))
    .mockResolvedValueOnce(Response.json(regla, { status: 201 }))
    .mockResolvedValueOnce(
      Response.json({ ...regla, nivel: 'bloquear', version: 2 }),
    );
  vi.stubGlobal('fetch', peticiones);
  const servidor = new McpServer({ name: 'plan-costes', version: '1' });
  registrarPlanCostes(servidor);
  const cliente = new Client({ name: 'prueba', version: '1' });
  const [ladoCliente, ladoServidor] = InMemoryTransport.createLinkedPair();
  await servidor.connect(ladoServidor);
  await cliente.connect(ladoCliente);
  const llamar = (name: string, args: Record<string, unknown>) =>
    cliente.callTool({ name, arguments: args });

  const { tools } = await cliente.listTools();
  expect(tools).toHaveLength(11);
  expect(tools.every((t) => t.outputSchema?.type === 'object')).toBe(true);

  expect(
    await llamar('listar_planes_coste', { ejercicio: 2026 }),
  ).toMatchObject({ structuredContent: { resultado: { items: [plan] } } });
  expect(
    await llamar('crear_plan_coste', {
      ejercicio: 2026,
      nombre: 'Plan 2026',
      clave: 'k-1',
    }),
  ).toMatchObject({ structuredContent: { resultado: { estado: 'borrador' } } });
  // Validación previa: una revisada sin plan base no llega a la API.
  expect(
    await llamar('crear_plan_coste', {
      ejercicio: 2026,
      tipo: 'revisada',
      nombre: 'R1',
    }),
  ).toMatchObject({
    isError: true,
    structuredContent: { resultado: { errorCode: 'VALIDATION_ERROR' } },
  });
  // Líneas: céntimos como texto (sin pérdida > 2^53) e If-Match.
  expect(
    await llamar('fijar_lineas_plan_coste', {
      planId: id,
      version: 1,
      lineas: [
        {
          centroId: id,
          clase: '62',
          metodo: 'lineal',
          anualCentimos: '120000',
        },
      ],
    }),
  ).toMatchObject({ structuredContent: { resultado: { version: 2 } } });
  // Línea repetida o versión no positiva: no se llama a la API.
  const repetida = {
    centroId: id,
    clase: '62',
    metodo: 'lineal',
    anualCentimos: '1',
  };
  expect(
    await llamar('fijar_lineas_plan_coste', {
      planId: id,
      version: 2,
      lineas: [repetida, repetida],
    }),
  ).toMatchObject({ isError: true });
  expect(
    await llamar('aprobar_plan_coste', { planId: id, version: 0 }),
  ).toMatchObject({
    isError: true,
    structuredContent: { resultado: { errorCode: 'PRECONDITION_REQUIRED' } },
  });
  // Error de dominio de la API: isError con su código.
  expect(
    await llamar('aprobar_plan_coste', { planId: id, version: 2 }),
  ).toMatchObject({
    isError: true,
    structuredContent: { resultado: { errorCode: 'COST_PLAN_EMPTY' } },
  });
  await llamar('consultar_plan_coste', { planId: id });
  expect(
    await llamar('seguimiento_plan_coste', { planId: id, mes: 6 }),
  ).toMatchObject({
    structuredContent: { resultado: { totales: { realHastaCentimos: '-5' } } },
  });
  await llamar('comparar_planes_coste', { planId: id, conPlanId: id });
  expect(
    await llamar('disponible_plan_coste', {
      fecha: '2026-06-30',
      centroId: id,
    }),
  ).toMatchObject({
    structuredContent: {
      resultado: { presupuesto: { disponibleAntesCentimos: '100000' } },
    },
  });
  // Sin centro ni obra: validación previa.
  expect(
    await llamar('disponible_plan_coste', { fecha: '2026-06-30' }),
  ).toMatchObject({ isError: true });
  await llamar('listar_reglas_control_plan', {});
  expect(
    await llamar('crear_regla_control_plan', {
      tipo: 'presupuesto',
      nivel: 'avisar',
      centroId: id,
      umbralPct: '0',
    }),
  ).toMatchObject({ structuredContent: { resultado: { id } } });
  // Ratio de compras no puede bloquear: no llega a la API.
  expect(
    await llamar('crear_regla_control_plan', {
      tipo: 'ratio_compras',
      nivel: 'bloquear',
      umbralPct: '82',
    }),
  ).toMatchObject({ isError: true });
  expect(
    await llamar('modificar_regla_control_plan', {
      reglaId: id,
      version: 1,
      nivel: 'bloquear',
    }),
  ).toMatchObject({ structuredContent: { resultado: { version: 2 } } });

  expect(peticiones).toHaveBeenCalledTimes(11);
  const llamadas = peticiones.mock.calls.map(([url, init]) => ({
    ruta: `${new URL(url).pathname}${new URL(url).search}`,
    init: init as RequestInit & { headers: Record<string, string> },
  }));
  expect(llamadas[0].ruta).toBe('/planes-coste?ejercicio=2026');
  expect(llamadas[1].init).toMatchObject({
    method: 'POST',
    headers: { 'Idempotency-Key': 'k-1' },
  });
  expect(llamadas[1].init.headers).not.toHaveProperty('If-Match');
  expect(llamadas[2].ruta).toBe(`/planes-coste/${id}/lineas`);
  expect(llamadas[2].init.method).toBe('PUT');
  expect(llamadas[2].init.headers['If-Match']).toBe('"1"');
  expect(llamadas[2].init.headers['Idempotency-Key']).toEqual(
    expect.any(String),
  );
  expect(JSON.parse(String(llamadas[2].init.body))).toEqual({
    lineas: [
      { centroId: id, clase: '62', metodo: 'lineal', anualCentimos: '120000' },
    ],
  });
  expect(llamadas[3].ruta).toBe(`/planes-coste/${id}/aprobar`);
  expect(llamadas[3].init.headers['If-Match']).toBe('"2"');
  expect(llamadas[5].ruta).toBe(`/planes-coste/${id}/seguimiento?mes=6`);
  expect(llamadas[6].ruta).toBe(`/planes-coste/${id}/comparar?con=${id}`);
  expect(llamadas[7].ruta).toBe('/planes-coste/control-preventivo');
  expect(JSON.parse(String(llamadas[7].init.body))).toEqual({
    fecha: '2026-06-30',
    centroId: id,
    importeCentimos: '0',
  });
  expect(llamadas[7].init.headers ?? {}).not.toHaveProperty('If-Match');
  expect(llamadas[9].init.headers['Idempotency-Key']).toEqual(
    expect.any(String),
  );
  expect(llamadas[10].init).toMatchObject({ method: 'PATCH' });
  expect(llamadas[10].init.headers['If-Match']).toBe('"1"');
});
