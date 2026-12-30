import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { registrarVinculadas } from './vinculadas';

const id = 'a1111111-1111-4111-8111-111111111111';
const motivo = 'Motivo sintético de prueba';
const huella = 'a'.repeat(64);
// Por encima de 2^53: no puede pasar por number.
const grande = '900719925474099300';
const anual = { ejercicio: 2025 };
const V = '/vinculadas';

const parte = {
  id,
  contactoId: id,
  tipo: 'socio_unico',
  motivo,
  desde: '2020-01-01',
  hasta: null,
  motivoFin: null,
  version: 1,
};
const operacion = {
  id,
  origen: 'factura',
  origenId: id,
  tipo: 'bienes',
  descripcion: motivo,
  parteId: null,
  fecha: null,
  sentido: null,
  importeCentimos: null,
  estado: 'vigente',
  motivo: null,
  version: 1,
};
const limite = {
  id,
  ejercicio: 2025,
  finalidad: 'informacion',
  ambito: 'persona',
  limiteCentimos: grande,
  baseLegal: 'Norma sintética',
  version: 1,
};
const comparables = [
  { descripcion: 'Comparable', fuente: 'Fuente', valor: '5 %' },
];
const expediente = {
  id,
  ejercicio: 2025,
  parteId: id,
  tipo: 'prestamo',
  metodo: 'otro',
  comparables,
  conclusion: 'Conclusión',
  documentoId: id,
  documentoHash: huella,
  estado: 'borrador',
  motivo: null,
  preparadoPor: id,
  revisadoPor: null,
  revisadoEn: null,
  version: 1,
};
const contrato = {
  id,
  numero: null,
  parteId: id,
  fecha: '2025-01-10',
  objeto: 'Préstamo',
  condiciones: 'Condiciones',
  importeCentimos: null,
  documentoId: id,
  documentoHash: huella,
  estado: 'pendiente',
  inscripcion: null,
  motivo: null,
  version: 1,
};
const interes = {
  id,
  cuentaVinculadaId: id,
  cuenta: '5510',
  desde: '2025-01-01',
  hasta: '2025-12-31',
  tipoPb: 500,
  baseDias: 365,
  fundamento: motivo,
  retencionPb: 1900,
  saldoInicialCentimos: '0',
  saldoFinalCentimos: `-${grande}`,
  aFavorCentimos: '0',
  enContraCentimos: '100',
  retencionCentimos: '19',
  apuntes: [{ cuenta: '6620', debeCentimos: '100', haberCentimos: '0' }],
  estado: 'propuesto',
  propuestoPor: id,
  revisadoPor: null,
  revisadoEn: null,
  asientoId: null,
  motivo: null,
  version: 1,
};
const superacion = {
  parteId: id,
  tipo: null,
  importeCentimos: grande,
  limiteCentimos: '1',
};
const aviso = { codigo: 'umbral_informacion', ...superacion };
const cabecera = { ejercicio: 2025, corte: '2025-12-31' };

const consultas: [string, string, Record<string, unknown>, unknown][] = [
  [
    'partes_vinculadas',
    `${V}/partes`,
    {},
    {
      partes: [{ ...parte, nombre: 'Socio sintético', nif: null }],
      cuentas: [
        {
          id,
          parteId: id,
          cuentaId: id,
          cuenta: '5510',
          nombre: 'Cuenta corriente',
          version: 1,
        },
      ],
    },
  ],
  [
    'operaciones_vinculadas',
    `${V}/operaciones`,
    { ...anual, parteId: id, tipo: 'excluida', limite: 2, desplazamiento: 1 },
    {
      ...cabecera,
      total: 3,
      operaciones: [
        {
          origen: 'apunte',
          origenId: id,
          fecha: '2025-07-01',
          parteId: id,
          tipo: 'excluida',
          sentido: 'pago',
          importeCentimos: grande,
          descripcion: 'Liquidación',
          version: null,
        },
      ],
    },
  ],
  [
    'resumen_vinculadas',
    `${V}/resumen`,
    anual,
    {
      ...cabecera,
      partes: [
        {
          id,
          nombre: 'Socio sintético',
          nif: null,
          tipo: 'socio_unico',
          operaciones: [
            {
              tipo: 'prestamo',
              ingresosCentimos: grande,
              pagosCentimos: '0',
              totalCentimos: grande,
              operaciones: 1,
            },
          ],
          totalCentimos: grande,
        },
      ],
      saldos: [
        { cuenta: '5510', nombre: 'C/c', parteId: null, saldoCentimos: '-1' },
      ],
      limites: [limite],
      superaciones: [
        { finalidad: 'informacion', ambito: 'persona', ...superacion },
      ],
      contratosInscritos: 0,
      avisos: [aviso],
    },
  ],
  [
    'alertas_vinculadas',
    `${V}/alertas`,
    anual,
    { ...cabecera, alertas: [aviso, { codigo: 'sin_limites' }] },
  ],
  [
    'cuadre_vinculadas_consolidacion',
    `${V}/cuadre`,
    { ...anual, grupoId: id },
    {
      ejercicio: 2025,
      grupoId: id,
      moneda: 'EUR',
      sociedades: [{ id, nombre: 'Sociedad sintética', moneda: 'USD' }],
      pares: [
        {
          vendedorId: id,
          compradorId: id,
          eliminacion: {
            ventasCentimos: grande,
            comprasCentimos: '0',
            aplicadaCentimos: null,
          },
          vinculadas: { ventasCentimos: grande, comprasCentimos: '0' },
          diferenciaVentasCentimos: '0',
          diferenciaComprasCentimos: '0',
          cuadra: true,
        },
      ],
      cuadra: true,
    },
  ],
  [
    'limites_vinculadas',
    `${V}/limites`,
    anual,
    { ejercicio: 2025, limites: [limite] },
  ],
  [
    'expedientes_valor_mercado',
    `${V}/expedientes`,
    anual,
    { ejercicio: 2025, expedientes: [expediente] },
  ],
  [
    'libro_contratos_socio_unico',
    `${V}/libro-contratos`,
    {},
    {
      contratos: [contrato],
      decisiones: [
        {
          id,
          ejercicio: 2025,
          descripcion: 'Aprobación',
          vencimiento: '2026-06-30',
          estado: 'pendiente',
          fecha: null,
          documentoId: null,
          referencia: null,
        },
      ],
    },
  ],
  [
    'intereses_vinculados',
    `${V}/intereses`,
    anual,
    { ejercicio: 2025, intereses: [interes] },
  ],
];

const nuevaOperacion = {
  parteId: id,
  fecha: '2025-09-01',
  tipo: 'cesion_personal',
  sentido: 'pago',
  importeCentimos: '30000',
  descripcion: 'Cesión',
};
const propuesta = {
  cuentaVinculadaId: id,
  desde: '2025-01-01',
  hasta: '2025-12-31',
  tipoPb: 500,
  baseDias: 360,
  fundamento: motivo,
  retencionPb: 0,
  cuentaGasto: '6620',
};
// nombre, método, recurso, cuerpo, ¿lleva versión?
const escrituras: [
  string,
  string,
  string,
  Record<string, unknown>,
  'no' | 'si' | 'opcional',
][] = [
  [
    'crear_parte_vinculada',
    'POST',
    'partes',
    { contactoId: id, tipo: 'socio_unico', motivo, desde: '2020-01-01' },
    'no',
  ],
  [
    'cerrar_parte_vinculada',
    'PATCH',
    `partes/${id}`,
    { hasta: '2025-12-31', motivo },
    'si',
  ],
  [
    'marcar_cuenta_vinculada',
    'POST',
    'cuentas',
    { parteId: id, cuenta: '5510' },
    'no',
  ],
  ['retirar_cuenta_vinculada', 'PATCH', `cuentas/${id}`, { motivo }, 'si'],
  [
    'registrar_operacion_vinculada',
    'POST',
    'operaciones',
    nuevaOperacion,
    'no',
  ],
  [
    'clasificar_operacion_vinculada',
    'PUT',
    'operaciones/clasificacion',
    { origen: 'factura', origenId: id, tipo: 'bienes', motivo },
    'opcional',
  ],
  [
    'anular_operacion_vinculada',
    'PATCH',
    `operaciones/${id}`,
    { motivo },
    'si',
  ],
  [
    'fijar_limite_vinculadas',
    'PUT',
    'limites',
    {
      ejercicio: 2025,
      finalidad: 'informacion',
      ambito: 'persona',
      limiteCentimos: '100',
      baseLegal: 'Norma sintética',
    },
    'opcional',
  ],
  [
    'crear_expediente_valor',
    'POST',
    'expedientes',
    {
      ejercicio: 2025,
      parteId: id,
      tipo: 'prestamo',
      metodo: 'otro',
      comparables,
      conclusion: 'Conclusión',
      documentoId: id,
    },
    'no',
  ],
  [
    'decidir_expediente_valor',
    'PATCH',
    `expedientes/${id}`,
    { estado: 'aprobado' },
    'si',
  ],
  [
    'crear_contrato_socio_unico',
    'POST',
    'libro-contratos',
    {
      parteId: id,
      fecha: '2025-01-10',
      objeto: 'Préstamo',
      condiciones: 'Condiciones',
      documentoId: id,
    },
    'no',
  ],
  [
    'decidir_contrato_socio_unico',
    'PATCH',
    `libro-contratos/${id}`,
    { estado: 'inscrito', fecha: '2025-02-01' },
    'si',
  ],
  ['proponer_intereses_vinculados', 'POST', 'intereses', propuesta, 'no'],
  [
    'decidir_intereses_vinculados',
    'PATCH',
    `intereses/${id}`,
    { estado: 'contabilizado' },
    'si',
  ],
];
const RESPUESTAS: Record<string, unknown> = {
  partes: parte,
  cuentas: { id, parteId: id, cuentaId: id, retirada: null, version: 1 },
  operaciones: operacion,
  limites: limite,
  expedientes: expediente,
  'libro-contratos': contrato,
  intereses: interes,
};

const http = vi.fn(async (url: string, init?: RequestInit) => {
  const { pathname } = new URL(url);
  return Response.json(
    !init?.method || init.method === 'GET'
      ? consultas.find((c) => c[1] === pathname)![3]
      : RESPUESTAS[pathname.split('/')[2]],
  );
});
let servidor: McpServer;
let cliente: Client;
const llamar = (name: string, args: Record<string, unknown> = {}) =>
  cliente.callTool({ name, arguments: args });
const cabeceras = (i = 0) =>
  http.mock.calls[i][1]?.headers as Record<string, string>;
const problema = (status: number, errorCode: string) => ({
  isError: true,
  structuredContent: { resultado: { status, errorCode } },
});
const INVALIDO = problema(400, 'VALIDATION_ERROR');

beforeEach(async () => {
  http.mockClear();
  vi.stubGlobal('fetch', http);
  servidor = new McpServer({ name: 'vinculadas', version: '1' });
  registrarVinculadas(servidor);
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

it('publica nueve consultas y catorce escrituras', async () => {
  const { tools } = await cliente.listTools();
  const nombres = (lectura: boolean) =>
    tools
      .filter((t) => !!t.annotations?.readOnlyHint === lectura)
      .map((t) => t.name);
  expect(nombres(true)).toEqual(consultas.map((c) => c[0]));
  expect(nombres(false)).toEqual(escrituras.map((c) => c[0]));
});

it.each(consultas)(
  '%s valida antes de llamar y conserva las cifras exactas',
  async (nombre, ruta, entrada, esperado) => {
    const r = await llamar(nombre, entrada);
    expect(r.structuredContent).toEqual({ resultado: esperado });
    expect(r.isError).toBeFalsy();
    const url = new URL(http.mock.calls[0][0]);
    expect(url.pathname).toBe(ruta);
    expect(Object.fromEntries(url.searchParams)).toEqual(
      Object.fromEntries(
        Object.entries(entrada).map(([k, v]) => [k, String(v)]),
      ),
    );
    const invalidas = Object.keys(entrada).map((k) => ({ [k]: '' }));
    for (const extra of [...invalidas, { companyId: id }])
      expect(await llamar(nombre, { ...entrada, ...extra })).toMatchObject(
        INVALIDO,
      );
    expect(http).toHaveBeenCalledTimes(1);
  },
);

it('una respuesta que no cumple el contrato es un error, no un dato', async () => {
  http.mockResolvedValueOnce(
    Response.json({ ejercicio: 2025, limites: [{ ...limite, version: 0 }] }),
  );
  expect(await llamar('limites_vinculadas', anual)).toMatchObject(
    problema(502, 'INVALID_API_RESPONSE'),
  );
});

it.each(escrituras)(
  '%s manda su cuerpo, su clave y su versión',
  async (nombre, metodo, recurso, cuerpo, versionado) => {
    const enRuta = metodo === 'PATCH' ? { id } : {};
    const sinVersion = { ...enRuta, ...cuerpo };
    const entrada =
      versionado === 'no' ? sinVersion : { ...sinVersion, version: 3 };
    const r = await llamar(nombre, { ...entrada, clave: 'k' });
    expect(r.isError, JSON.stringify(r.structuredContent)).toBeFalsy();
    const [url, init] = http.mock.calls[0];
    expect(new URL(url).pathname).toBe(`${V}/${recurso}`);
    expect(init!.method).toBe(metodo);
    expect(JSON.parse(init!.body as string)).toEqual(cuerpo);
    expect(cabeceras()['Idempotency-Key']).toBe('k');
    expect(cabeceras()['If-Match']).toBe(
      versionado === 'no' ? undefined : '"3"',
    );
    const malas = [
      { otro: 1 },
      ...Object.keys(enRuta).map((k) => ({ [k]: '../x' })),
      ...(versionado === 'no' ? [{ version: 3 }] : []),
    ];
    for (const extra of malas)
      expect(await llamar(nombre, { ...entrada, ...extra })).toMatchObject(
        INVALIDO,
      );
    if (versionado !== 'no')
      expect(await llamar(nombre, { ...entrada, version: 0 })).toMatchObject(
        problema(428, 'PRECONDITION_REQUIRED'),
      );
    if (versionado === 'si')
      expect((await llamar(nombre, sinVersion)).isError).toBe(true);
    expect(http).toHaveBeenCalledTimes(1);

    // La primera clasificación o el primer límite no tienen versión.
    if (versionado === 'opcional') {
      expect((await llamar(nombre, sinVersion)).isError).toBeFalsy();
      expect(cabeceras(1)).not.toHaveProperty('If-Match');
    }
  },
);

it('sin motivo, con importes que no son texto o datos de otra acción no llama', async () => {
  const base = { id, version: 1 };
  for (const [nombre, d] of [
    ['decidir_expediente_valor', { ...base, estado: 'descartado' }],
    ['decidir_intereses_vinculados', { ...base, estado: 'anulado' }],
    ['decidir_contrato_socio_unico', { ...base, estado: 'inscrito' }],
    [
      'decidir_contrato_socio_unico',
      { ...base, estado: 'anulado', motivo, fecha: '2025-01-01' },
    ],
    [
      'registrar_operacion_vinculada',
      { ...nuevaOperacion, importeCentimos: 10.5 },
    ],
    ['registrar_operacion_vinculada', { ...nuevaOperacion, tipo: 'excluida' }],
    ['marcar_cuenta_vinculada', { parteId: id, cuenta: '4300' }],
    ['proponer_intereses_vinculados', { ...propuesta, tipoPb: 0 }],
    ['proponer_intereses_vinculados', { ...propuesta, hasta: '2026-01-31' }],
  ] as [string, Record<string, unknown>][])
    expect(await llamar(nombre, d), nombre).toMatchObject(INVALIDO);
  expect(http).not.toHaveBeenCalled();
});
