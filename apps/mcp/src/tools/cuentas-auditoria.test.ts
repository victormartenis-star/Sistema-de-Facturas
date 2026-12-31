import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { registrarCuentasAuditoria } from './cuentas-auditoria';

const id = 'a1111111-1111-4111-8111-111111111111';
const motivo = 'Motivo sintético de prueba';
const huella = 'a'.repeat(64);
// Por encima de 2^53: no puede pasar por number.
const grande = '900719925474099300';
const en = '2026-03-31T10:00:00.000Z';
const cuenta = {
  id,
  ejercicio: 2025,
  edicion: 1,
  modelo: 'normal',
  motivoModelo: null,
  estado: 'formulada',
  cierreId: id,
  huella,
  creadaPor: id,
  creadaEn: en,
  formulacion: { fecha: '2026-03-31', por: id, en },
  aprobacion: null,
  deposito: null,
  motivo: null,
  version: 2,
};
const borrador = {
  ...cuenta,
  estado: 'borrador',
  cierreId: null,
  huella: null,
  formulacion: null,
};
const estados = { balance: { cuadra: true, totalActivo: 10.5 } };
const nota = {
  codigo: 'existencias',
  titulo: 'Existencias',
  texto: '',
  datos: { cuentas: [], totalCentimos: grande },
};
const notaEditada = {
  id,
  codigo: 'existencias',
  texto: 'Texto',
  actualizadaPor: id,
  actualizadaEn: en,
  version: 2,
  versionCuentas: 3,
};
const solicitud = {
  id,
  ejercicio: 2025,
  tipo: 'sumas_saldos',
  descripcion: 'Sumas y saldos',
  vencimiento: '2026-04-30',
  responsableId: null,
  estado: 'entregada',
  entrega: { por: id, en, documentoId: null, huella },
  motivo: null,
  creadaPor: id,
  version: 2,
};
const confirmacion = {
  id,
  ejercicio: 2025,
  corte: '2025-12-31',
  tipo: 'cliente',
  terceroId: id,
  cuentaBancariaId: null,
  destinatario: 'Cliente sintético',
  librosCentimos: grande,
  confirmadoCentimos: null,
  partidas: [],
  diferencia: null,
  estado: 'preparada',
  enviada: null,
  respondida: null,
  documentoId: null,
  documentoHash: null,
  motivo: null,
  version: 1,
};
const lineas = [
  { cuenta: '6210', debeCentimos: '100', haberCentimos: '0' },
  { cuenta: '4100', debeCentimos: '0', haberCentimos: '100' },
];
const ajuste = {
  id,
  ejercicio: 2025,
  tipo: 'ajuste',
  descripcion: 'Gasto sin registrar',
  referencia: 'AJ-1',
  lineas: lineas.map((l) => ({ ...l, obraId: null })),
  efectoResultadoCentimos: '-100',
  estado: 'propuesto',
  propuestoPor: id,
  decididoPor: null,
  decididoEn: null,
  asientoId: null,
  contabilizadoPor: null,
  motivo: null,
  version: 1,
};
const acceso = {
  id,
  usuarioId: id,
  ejercicio: 2025,
  hasta: '2027-01-31',
  revocado: null,
  version: 1,
};
const firma = {
  id,
  entityId: id,
  titulo: 'Cuentas de 2025',
  estado: 'completada',
  firmantes: [{ nombre: 'Persona sintética', estado: 'firmado' }],
};

const anual = { ejercicio: 2025 };
const CUENTAS = '/cuentas-anuales/2025';
const AUDITORIA = '/auditoria-externa';
const consultas: [
  string,
  string,
  Record<string, unknown>,
  unknown,
  unknown?,
][] = [
  [
    'cuentas_anuales_formuladas',
    CUENTAS,
    anual,
    {
      ejercicio: 2025,
      modeloPropuesto: null,
      ediciones: [cuenta, borrador],
      formulada: {
        ...cuenta,
        contenido: {
          version: 'erp-dintel/cuentas-formuladas@1',
          ejercicio: 2025,
          edicion: 1,
          modelo: 'normal',
          cierreId: id,
          estados,
          notas: [nota],
        },
        integra: true,
        vigente: true,
      },
      borrador: {
        ...borrador,
        estados,
        notas: [{ ...nota, version: 1 }],
        impedimentos: [
          { codigo: 'ejercicio_abierto' },
          { codigo: 'notas_vacias', notas: ['existencias'] },
        ],
        avisos: ['pmp_parcial'],
      },
    },
  ],
  [
    'deposito_cuentas_anuales',
    `${CUENTAS}/deposito`,
    anual,
    {
      cuentas: cuenta,
      formatoOficial: false,
      archivos: [{ nombre: 'a.txt', contenido: 'x', sha256: huella }],
      huella,
    },
  ],
  [
    'transicion_libro_oficial',
    `${CUENTAS}/transicion`,
    anual,
    {
      ejercicio: 2025,
      puntos: [{ codigo: 'numeracion_correlativa', cumple: null }],
      listo: false,
    },
  ],
  [
    'firmas_cuentas_anuales',
    '/e-signature/requests',
    {},
    { firmas: [firma] },
    [firma],
  ],
  [
    'ejercicios_auditor',
    `${AUDITORIA}/ejercicios`,
    {},
    { ejercicios: [{ ejercicio: 2025, hasta: '2027-01-31' }] },
  ],
  [
    'solicitudes_auditoria',
    `${AUDITORIA}/solicitudes`,
    anual,
    { ejercicio: 2025, solicitudes: [solicitud] },
  ],
  [
    'entrega_solicitud_auditoria',
    `${AUDITORIA}/solicitudes/${id}/entrega`,
    { id },
    {
      solicitud,
      contenido: {
        version: 'erp-dintel/extracto-auditoria@1',
        tipo: 'sumas_saldos',
        ejercicio: 2025,
        corte: '2025-12-31',
        datos: [{ cuenta: '5720', saldoCentimos: grande }],
      },
      integra: true,
    },
  ],
  [
    'muestra_auditoria',
    `${AUDITORIA}/muestra`,
    { ejercicio: 2025, poblacion: 'asientos', tamano: 1, semilla: 's' },
    {
      ejercicio: 2025,
      poblacion: 'asientos',
      tamano: 1,
      semilla: 's',
      totalPoblacion: 3,
      importePoblacionCentimos: grande,
      huellaPoblacion: huella,
      elementos: [
        { id, numero: '1', fecha: '2025-01-10', importeCentimos: grande },
      ],
    },
  ],
  [
    'confirmaciones_saldo',
    `${AUDITORIA}/confirmaciones`,
    anual,
    {
      ejercicio: 2025,
      confirmaciones: [{ ...confirmacion, carta: 'Carta' }],
    },
  ],
  [
    'ajustes_auditoria',
    `${AUDITORIA}/ajustes`,
    anual,
    { ejercicio: 2025, ajustes: [ajuste] },
  ],
  ['accesos_auditor', `${AUDITORIA}/accesos`, {}, { accesos: [acceso] }],
];

// nombre, método, ruta, datos de la ruta, cuerpo, ¿con versión?
const escrituras: [
  string,
  string,
  string,
  Record<string, unknown>,
  Record<string, unknown>,
  boolean,
][] = [
  [
    'abrir_borrador_cuentas',
    'POST',
    CUENTAS,
    anual,
    { modelo: 'normal', motivo },
    false,
  ],
  [
    'editar_nota_memoria',
    'PUT',
    `${CUENTAS}/notas/existencias`,
    { ...anual, codigo: 'existencias' },
    { texto: 'Texto' },
    true,
  ],
  [
    'descartar_borrador_cuentas',
    'POST',
    `${CUENTAS}/descartar`,
    anual,
    { motivo },
    true,
  ],
  [
    'formular_cuentas_anuales',
    'POST',
    `${CUENTAS}/formular`,
    anual,
    { fecha: '2026-03-31' },
    true,
  ],
  [
    'aprobar_cuentas_anuales',
    'POST',
    `${CUENTAS}/aprobar`,
    anual,
    { fecha: '2026-06-30', documentoId: id, firmaId: id },
    true,
  ],
  [
    'registrar_deposito_cuentas',
    'POST',
    `${CUENTAS}/depositar`,
    anual,
    { fecha: '2026-07-15', documentoId: id, referencia: 'Depósito 1' },
    true,
  ],
  [
    'crear_solicitud_auditoria',
    'POST',
    `${AUDITORIA}/solicitudes`,
    {},
    {
      ejercicio: 2025,
      tipo: 'otro',
      descripcion: 'Contratos',
      vencimiento: '2026-04-30',
    },
    false,
  ],
  [
    'entregar_solicitud_auditoria',
    'POST',
    `${AUDITORIA}/solicitudes/${id}/entregar`,
    { id },
    {},
    true,
  ],
  [
    'resolver_solicitud_auditoria',
    'PATCH',
    `${AUDITORIA}/solicitudes/${id}`,
    { id },
    { estado: 'devuelta', motivo },
    true,
  ],
  [
    'crear_confirmacion_saldo',
    'POST',
    `${AUDITORIA}/confirmaciones`,
    {},
    { ejercicio: 2025, tipo: 'cliente', terceroId: id },
    false,
  ],
  [
    'avanzar_confirmacion_saldo',
    'PATCH',
    `${AUDITORIA}/confirmaciones/${id}`,
    { id },
    {
      accion: 'responder',
      fecha: '2026-02-01',
      documentoId: id,
      confirmadoCentimos: '-100',
    },
    true,
  ],
  [
    'proponer_ajuste_auditoria',
    'POST',
    `${AUDITORIA}/ajustes`,
    {},
    {
      ejercicio: 2025,
      tipo: 'ajuste',
      descripcion: 'Gasto',
      referencia: 'AJ-1',
      lineas,
    },
    false,
  ],
  [
    'decidir_ajuste_auditoria',
    'PATCH',
    `${AUDITORIA}/ajustes/${id}`,
    { id },
    { estado: 'aceptado' },
    true,
  ],
  [
    'dar_acceso_auditor',
    'POST',
    `${AUDITORIA}/accesos`,
    {},
    { usuarioId: id, ejercicio: 2025, hasta: '2027-01-31' },
    false,
  ],
  [
    'revocar_acceso_auditor',
    'POST',
    `${AUDITORIA}/accesos/${id}/revocar`,
    { id },
    { motivo },
    true,
  ],
];
const http = vi.fn(async (url: string, init?: RequestInit) => {
  const { pathname } = new URL(url);
  if (!init?.method || init.method === 'GET') {
    const c = consultas.find((x) => x[1] === pathname)!;
    return Response.json(c[4] ?? c[3]);
  }
  if (pathname.includes('/notas/')) return Response.json(notaEditada);
  if (pathname.startsWith(CUENTAS)) return Response.json(cuenta);
  return Response.json(
    pathname.includes('/solicitudes')
      ? solicitud
      : pathname.includes('/confirmaciones')
        ? confirmacion
        : pathname.includes('/ajustes')
          ? ajuste
          : acceso,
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
  servidor = new McpServer({ name: 'cuentas', version: '1' });
  registrarCuentasAuditoria(servidor);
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

it('publica once consultas y quince escrituras', async () => {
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
    expect(r.isError).toBeFalsy();
    expect(r.structuredContent).toEqual({ resultado: esperado });
    expect(new URL(http.mock.calls[0][0]).pathname).toBe(ruta);
    expect(cabeceras()).not.toHaveProperty('Idempotency-Key');
    const invalidas = Object.keys(entrada).map((k) => ({ [k]: '' }));
    for (const extra of [...invalidas, { companyId: id }])
      expect(await llamar(nombre, { ...entrada, ...extra })).toMatchObject(
        INVALIDO,
      );
    expect(http).toHaveBeenCalledTimes(1);
  },
);

it('pasa los filtros de la muestra y el tipo de firma', async () => {
  await llamar('muestra_auditoria', {
    ejercicio: 2025,
    poblacion: 'asientos',
    tamano: 5,
    semilla: 'a b',
  });
  await llamar('firmas_cuentas_anuales');
  expect(
    http.mock.calls.map((c) => Object.fromEntries(new URL(c[0]).searchParams)),
  ).toEqual([
    { ejercicio: '2025', poblacion: 'asientos', tamano: '5', semilla: 'a b' },
    { entityTipo: 'cuentas_anuales' },
  ]);
});

it('una respuesta que no cumple el contrato es un error, no un dato', async () => {
  http.mockResolvedValueOnce(
    Response.json({ ejercicio: 2025, ajustes: [{ ...ajuste, version: 0 }] }),
  );
  expect(await llamar('ajustes_auditoria', anual)).toMatchObject(
    problema(502, 'INVALID_API_RESPONSE'),
  );
});

it.each(escrituras)(
  '%s manda su cuerpo, su clave y su versión',
  async (nombre, metodo, ruta, enRuta, cuerpo, conVersion) => {
    const entrada = {
      ...enRuta,
      ...cuerpo,
      ...(conVersion && { version: 3 }),
    };
    expect((await llamar(nombre, { ...entrada, clave: 'k' })).isError).toBe(
      undefined,
    );
    const [url, init] = http.mock.calls[0];
    expect(new URL(url).pathname).toBe(ruta);
    expect(init!.method).toBe(metodo);
    expect(JSON.parse(init!.body as string)).toEqual(cuerpo);
    expect(cabeceras()['Idempotency-Key']).toBe('k');
    expect(cabeceras()['If-Match']).toBe(conVersion ? '"3"' : undefined);
    const malas = [
      { otro: 1 },
      ...Object.keys(enRuta).map((k) => ({ [k]: '../x' })),
      ...(conVersion ? [] : [{ version: 3 }]),
    ];
    for (const extra of malas)
      expect(await llamar(nombre, { ...entrada, ...extra })).toMatchObject(
        INVALIDO,
      );
    if (conVersion)
      expect(await llamar(nombre, { ...entrada, version: 0 })).toMatchObject(
        problema(428, 'PRECONDITION_REQUIRED'),
      );
    expect(http).toHaveBeenCalledTimes(1);
  },
);

it('sin motivo, con importes que no son texto o datos de otra acción no llama', async () => {
  const base = { id, version: 1 };
  for (const [nombre, d] of [
    ['resolver_solicitud_auditoria', { ...base, estado: 'devuelta' }],
    ['decidir_ajuste_auditoria', { ...base, estado: 'anulado' }],
    [
      'avanzar_confirmacion_saldo',
      { ...base, accion: 'enviar', fecha: '2026-01-10', motivo },
    ],
    [
      'avanzar_confirmacion_saldo',
      {
        ...base,
        accion: 'responder',
        fecha: '2026-01-10',
        documentoId: id,
        confirmadoCentimos: 10.5,
      },
    ],
    [
      'crear_confirmacion_saldo',
      { ejercicio: 2025, tipo: 'banco', terceroId: id },
    ],
  ] as const)
    expect(await llamar(nombre, d)).toMatchObject(INVALIDO);
  expect(http).not.toHaveBeenCalled();
});
