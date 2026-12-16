import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { registrarCumplimientoLegal } from './cumplimiento-legal';

const id = 'a1111111-1111-4111-8111-111111111111';
const motivo = 'Motivo sintético de prueba';
const huella = 'a'.repeat(64);
// Por encima de 2^53: no puede pasar por number.
const grande = '900719925474099300';
const norma = 'Norma sintética';
const umbralEntrada = {
  limites: [{ magnitud: 'cifra_negocios', valor: '1000' }],
  minimoLimites: 1,
  ejerciciosConsecutivos: 2,
  mide: 'anterior',
  comparador: 'mayor',
  rige: 'superado',
  fechaExigible: null,
  consecuencia: 'Consecuencia sintética',
  norma,
};
const umbral = {
  id,
  ejercicio: 2027,
  codigo: 'auditoria',
  ...umbralEntrada,
  actualizadoPor: id,
  actualizadoEn: '2026-12-01T00:00:00.000Z',
  version: 1,
};
const evaluacion = {
  id,
  ejercicio: 2025,
  cifras: [{ magnitud: 'activo', calculado: grande, declarado: null }],
  resultados: [{ codigo: 'auditoria', supera: null }],
  huella,
  referencia: 'Documento sintético',
  estado: 'propuesta',
  creadoPor: id,
  creadoEn: '2026-01-10T00:00:00.000Z',
  decididoPor: null,
  decididoEn: null,
  motivoDecision: null,
  version: 1,
};
const obligacion = {
  id,
  ejercicio: 2026,
  tipo: 'formulacion',
  descripcion: null,
  vencimiento: '2027-03-31',
  plazo: { meses: 3, desde: 'cierre' },
  norma,
  responsableId: null,
  estado: 'pendiente',
  motivo: null,
  evidencia: null,
  version: 1,
};
const cifra = {
  calculado: grande,
  declarado: null,
  valor: grande,
  proyectado: null,
};
const consultas: [string, string, Record<string, unknown>, object][] = [
  [
    'alertas_cumplimiento',
    '/cumplimiento/umbrales/alertas',
    { ejercicio: 2027, diasAviso: 30, mesesAviso: 6 },
    {
      ejercicio: 2027,
      fecha: '2026-12-16',
      alertas: [
        {
          codigo: 'umbral_cruzado',
          severidad: 'critica',
          detalle: 'Detalle',
          referencias: ['Auditoría obligatoria'],
        },
      ],
    },
  ],
  [
    'situacion_umbrales',
    '/cumplimiento/umbrales',
    { ejercicio: 2027 },
    {
      ejercicio: 2027,
      fecha: '2026-12-16',
      umbrales: [
        {
          id,
          codigo: 'auditoria',
          ejercicioMedido: 2026,
          limites: [
            {
              magnitud: 'cifra_negocios',
              limite: '1000',
              valor: grande,
              proyectado: null,
              superado: true,
              superadoPrevisto: true,
              fechaCruce: '2026-05-01',
            },
          ],
          ejercicios: [{ ejercicio: 2026, supera: true, superaPrevisto: true }],
          superado: null,
          previsto: true,
          anterior: false,
          cambia: true,
          fechaCruce: null,
          vigente: null,
          vigentePrevisto: true,
          consecuencia: 'Consecuencia sintética',
          norma,
          avisos: [],
          version: 1,
        },
      ],
      sinCatalogo: ['plantilla'],
      magnitudes: [
        {
          ejercicio: 2026,
          terminado: false,
          huella,
          cifras: {
            cifra_negocios: cifra,
            activo: cifra,
            plantilla_media: cifra,
            volumen_operaciones: cifra,
            operaciones_vinculadas: cifra,
          },
          trabajadoresSinFecha: 0,
          evaluacion: null,
        },
      ],
    },
  ],
  [
    'catalogo_umbrales',
    '/cumplimiento/umbrales/catalogo',
    { ejercicio: 2027 },
    { ejercicio: 2027, umbrales: [umbral] },
  ],
  [
    'evaluaciones_umbrales',
    '/cumplimiento/evaluaciones',
    { ejercicio: 2025 },
    { ejercicio: 2025, evaluaciones: [evaluacion] },
  ],
  [
    'calendario_societario',
    '/cumplimiento/calendario',
    { anio: 2027, diasAviso: 30 },
    {
      fecha: '2026-12-16',
      diasAviso: 30,
      obligaciones: [
        {
          ...obligacion,
          responsable: null,
          semaforo: 'en_plazo',
          diasRestantes: 105,
          estimado: false,
        },
      ],
    },
  ],
  [
    'responsables_cumplimiento',
    '/cumplimiento/responsables',
    {},
    { responsables: [{ id, nombre: 'Persona sintética' }] },
  ],
];
const generado = { ejercicio: 2026, creadas: [obligacion], omitidas: [] };
const http = vi.fn(async (url: string, init?: RequestInit) => {
  const { pathname } = new URL(url);
  if (!init?.method || init.method === 'GET')
    return Response.json(consultas.find((c) => c[1] === pathname)?.[3]);
  if (pathname.includes('/umbrales/')) return Response.json(umbral);
  if (pathname.includes('/evaluaciones')) return Response.json(evaluacion);
  return Response.json(
    pathname.includes('/calendario/') ? generado : obligacion,
  );
});
let servidor: McpServer;
let cliente: Client;
const llamar = (name: string, args: Record<string, unknown> = {}) =>
  cliente.callTool({ name, arguments: args });
const cabeceras = (i = 0) =>
  http.mock.calls[i][1]?.headers as Record<string, string>;
const cuerpo = (i = 0) => JSON.parse(http.mock.calls[i][1]!.body as string);
const rutas = () => http.mock.calls.map((c) => new URL(c[0]).pathname);
const problema = (status: number, errorCode: string) => ({
  isError: true,
  structuredContent: { resultado: { status, errorCode } },
});
const INVALIDO = problema(400, 'VALIDATION_ERROR');
const SIN_VERSION = problema(428, 'PRECONDITION_REQUIRED');

beforeEach(async () => {
  http.mockClear();
  vi.stubGlobal('fetch', http);
  servidor = new McpServer({ name: 'cumplimiento', version: '1' });
  registrarCumplimientoLegal(servidor);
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

it('publica catorce herramientas y solo ocho escriben', async () => {
  const { tools } = await cliente.listTools();
  expect(tools).toHaveLength(14);
  expect(
    tools.filter((t) => !t.annotations?.readOnlyHint).map((t) => t.name),
  ).toEqual([
    'fijar_umbral_legal',
    'proponer_evaluacion_umbrales',
    'generar_calendario_societario',
    'decidir_evaluacion_umbrales',
    'editar_obligacion_societaria',
    'aportar_evidencia_societaria',
    'reabrir_obligacion_societaria',
    'descartar_obligacion_societaria',
  ]);
});

it.each(consultas)(
  '%s valida antes de llamar y conserva las cifras exactas',
  async (nombre, ruta, entrada, esperado) => {
    const r = await llamar(nombre, entrada);
    expect(r.isError).toBeFalsy();
    expect(r.structuredContent).toEqual({ resultado: esperado });
    expect(rutas()).toEqual([ruta]);
    expect(
      Object.fromEntries(new URL(http.mock.calls[0][0]).searchParams),
    ).toEqual(
      Object.fromEntries(Object.entries(entrada).map(([k, v]) => [k, `${v}`])),
    );
    expect(cabeceras()).not.toHaveProperty('Idempotency-Key');
    const invalidas = Object.keys(entrada).map((k) => ({ [k]: '../x' }));
    for (const extra of [...invalidas, { companyId: id }])
      expect(await llamar(nombre, { ...entrada, ...extra })).toMatchObject(
        INVALIDO,
      );
    expect(http).toHaveBeenCalledTimes(1);
  },
);

it('una respuesta que no cumple el contrato es un error, no un dato', async () => {
  http.mockResolvedValueOnce(
    Response.json({ ejercicio: 2027, umbrales: [{ ...umbral, limites: 3 }] }),
  );
  expect(await llamar('catalogo_umbrales', { ejercicio: 2027 })).toMatchObject(
    problema(502, 'INVALID_API_RESPONSE'),
  );
});

it('fija un umbral: sin versión la primera vez y con If-Match después', async () => {
  const nombre = 'fijar_umbral_legal';
  const alta = {
    ejercicio: 2027,
    codigo: 'auditoria',
    ...umbralEntrada,
    clave: 'k',
  };
  expect((await llamar(nombre, alta)).isError).toBeFalsy();
  expect(rutas()).toEqual(['/cumplimiento/umbrales/2027/auditoria']);
  expect(http.mock.calls[0][1]).toMatchObject({ method: 'PUT' });
  expect(cabeceras(0)).toMatchObject({ 'Idempotency-Key': 'k' });
  expect(cabeceras(0)).not.toHaveProperty('If-Match');
  expect(cuerpo(0)).toEqual(umbralEntrada);
  await llamar(nombre, { ...alta, version: 1 });
  expect(cabeceras(1)['If-Match']).toBe('"1"');
  expect(await llamar(nombre, { ...alta, version: 0 })).toMatchObject(
    SIN_VERSION,
  );
  for (const extra of [
    { codigo: '../x' },
    { norma: '' },
    { limites: [] },
    { limites: [{ magnitud: 'activo', valor: 10.5 }] },
    { companyId: id },
  ])
    expect(await llamar(nombre, { ...alta, ...extra })).toMatchObject(INVALIDO);
  expect(http).toHaveBeenCalledTimes(2);
});

it('propone una evaluación y genera el calendario con su clave', async () => {
  const propuesta = {
    ejercicio: 2025,
    huella,
    declaradas: [{ magnitud: 'activo', valor: '5' }],
    referencia: 'Documento sintético',
  };
  await llamar('proponer_evaluacion_umbrales', { ...propuesta, clave: 'k' });
  expect(cuerpo(0)).toEqual(propuesta);
  expect(cabeceras(0)['Idempotency-Key']).toBe('k');
  const o = { tipo: 'formulacion', meses: 3, desde: 'cierre', norma };
  await llamar('generar_calendario_societario', {
    ejercicio: 2026,
    obligaciones: [o],
  });
  expect(rutas()[1]).toBe('/cumplimiento/calendario/2026');
  expect(cuerpo(1)).toEqual({
    obligaciones: [{ ...o, descripcion: null, responsableId: null }],
  });
  expect(cabeceras(1)['Idempotency-Key']).toMatch(/^[0-9a-f-]{36}$/);
  expect(
    await llamar('proponer_evaluacion_umbrales', { ...propuesta, huella: 'x' }),
  ).toMatchObject(INVALIDO);
  expect(
    await llamar('generar_calendario_societario', {
      ejercicio: 2026,
      obligaciones: [o, o],
    }),
  ).toMatchObject(INVALIDO);
});

it.each([
  [
    'decidir_evaluacion_umbrales',
    'PATCH',
    `evaluaciones/${id}`,
    { estado: 'aprobada' },
  ],
  [
    'editar_obligacion_societaria',
    'PATCH',
    `obligaciones/${id}`,
    { responsableId: null },
  ],
  [
    'aportar_evidencia_societaria',
    'POST',
    `obligaciones/${id}/evidencia`,
    { documentoId: id, fecha: '2027-03-01', referencia: 'Acta 1' },
  ],
  [
    'reabrir_obligacion_societaria',
    'POST',
    `obligaciones/${id}/reabrir`,
    { motivo },
  ],
  [
    'descartar_obligacion_societaria',
    'POST',
    `obligaciones/${id}/no-aplica`,
    { motivo },
  ],
] as const)(
  '%s exige la versión leída y un UUID',
  async (nombre, metodo, ruta, datos) => {
    const entrada = { id, version: 3, ...datos };
    expect((await llamar(nombre, entrada)).isError).toBeFalsy();
    expect(rutas()).toEqual([`/cumplimiento/${ruta}`]);
    expect(http.mock.calls[0][1]).toMatchObject({ method: metodo });
    expect(cabeceras(0)['If-Match']).toBe('"3"');
    expect(cuerpo(0)).toEqual(datos);
    expect(await llamar(nombre, { ...entrada, id: '../x' })).toMatchObject(
      INVALIDO,
    );
    expect(await llamar(nombre, { ...entrada, otro: 1 })).toMatchObject(
      INVALIDO,
    );
    expect(await llamar(nombre, { ...entrada, version: 0 })).toMatchObject(
      SIN_VERSION,
    );
    expect(http).toHaveBeenCalledTimes(1);
  },
);

it('rechazar sin motivo no llega a la API', async () => {
  expect(
    await llamar('decidir_evaluacion_umbrales', {
      id,
      version: 1,
      estado: 'rechazada',
    }),
  ).toMatchObject(INVALIDO);
  expect(http).not.toHaveBeenCalled();
});
