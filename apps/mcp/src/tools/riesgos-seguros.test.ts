import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { registrarRiesgosSeguros } from './riesgos-seguros';

// Datos sintéticos.
const id = 'a1111111-1111-4111-8111-111111111111';
const otro = 'b2222222-2222-4222-8222-222222222222';
const grande = '9007199254740993';
const fecha = '2026-03-31';
const motivo = 'Motivo sintético de prueba';
const version = 1;

const datosRiesgo = {
  titulo: 'Riesgo sintético',
  descripcion: 'Descripción sintética',
  responsableId: id,
  alertas: [28],
  seguros: ['decenal'],
};
const riesgo = {
  id,
  codigo: 'R-1',
  ...datosRiesgo,
  ambito: 'obra',
  obraId: id,
  proceso: null,
  categoria: 'obra',
  estado: 'abierto',
  fechaCierre: null,
  motivoCierre: null,
  version: 2,
};
const evaluacion = {
  id,
  secuencia: 1,
  fecha,
  probabilidad: 4,
  impacto: 5,
  inherente: 20,
  residual: 10,
  nivel: 'alto',
  controles: [{ id, codigo: 'C-1', mitigacionPb: 5000 }],
  justificacion: 'Justificación sintética',
  evaluadaPor: id,
};
const accion = {
  id,
  riesgoId: id,
  descripcion: 'Acción sintética',
  responsableId: id,
  fechaLimite: fecha,
  estado: 'pendiente',
  fechaCierre: null,
  resultado: null,
  version: 1,
};
const materializacion = {
  id,
  riesgoId: id,
  fecha,
  alerta: 28,
  impactoCentimos: grande,
  descripcion: 'Ha ocurrido',
  registradaPor: id,
};
const datosControl = {
  nombre: 'Conciliación mensual',
  descripcion: 'Cotejar extracto y mayor',
  responsableId: id,
};
const control = {
  id,
  riesgoId: id,
  codigo: 'C-1',
  ...datosControl,
  frecuencia: 'mensual',
  mitigacionPb: 5000,
  fechaInicio: '2026-01-01',
  estado: 'activo',
  fechaBaja: null,
  motivoBaja: null,
  version: 1,
};
const controlSituacion = {
  ...control,
  responsable: 'Persona sintética',
  ultimaPrueba: { fecha, resultado: 'eficaz' },
  limitePrueba: '2026-04-30',
  situacion: 'eficaz',
};
const prueba = {
  id,
  controlId: id,
  secuencia: 1,
  fecha,
  resultado: 'eficaz',
  evidencia: 'Evidencia sintética',
  documentoId: null,
  probadoPor: otro,
};
const cobertura = {
  id,
  polizaId: id,
  tipo: 'decenal',
  obraId: null,
  sumaCentimos: grande,
  franquiciaCentimos: '0',
  estado: 'activa',
  fechaBaja: null,
  motivoBaja: null,
  version: 1,
};
const siniestro = {
  id,
  coberturaId: id,
  obraId: null,
  referencia: 'SIN-1',
  fechaSiniestro: '2026-03-01',
  fechaParte: '2026-03-02',
  descripcion: 'Daños sintéticos',
  reclamadoCentimos: '100000',
  indemnizacionCentimos: null,
  estado: 'abierto',
  ultimaNota: null,
  fechaCierre: null,
  version: 1,
};
const requisito = {
  id,
  obraId: id,
  tipo: 'decenal',
  minimoCentimos: grande,
  origen: 'Cláusula 7',
  estado: 'vigente',
  fechaBaja: null,
  motivoBaja: null,
  version: 1,
};
const situacionObra = {
  cubierta: false,
  detalle: [
    {
      tipo: 'decenal',
      minimoCentimos: grande,
      contratadoCentimos: '0',
      cubierto: false,
    },
  ],
};
const datosDependencia = {
  criticidad: 5,
  plan: 'Plan alternativo sintético',
  responsableId: id,
  fechaRevision: fecha,
};
const dependencia = {
  id,
  tipo: 'sistema',
  nombre: 'Servidor sintético',
  proveedorId: null,
  ...datosDependencia,
  estado: 'activa',
  fechaBaja: null,
  motivoBaja: null,
  version: 1,
};
const riesgoMapa = {
  ...riesgo,
  responsable: 'Persona sintética',
  obra: 'OB-1',
  evaluacion,
  inherente: 20,
  residual: 10,
  nivel: 'alto',
  controles: [controlSituacion],
  acciones: [{ ...accion, responsable: 'Persona sintética' }],
  polizas: [
    {
      polizaId: id,
      numero: 'POL-1',
      tipo: 'decenal',
      sumaCentimos: grande,
      hasta: '2026-12-31',
    },
  ],
};
const alerta = {
  numero: null,
  codigo: 'riesgo_alto_sin_plan',
  severidad: 'alta',
  entidadId: id,
  mensaje: 'Riesgo alto sin plan',
  riesgos: [{ id, codigo: 'R-1' }],
};
const poliza = {
  id,
  numero: 'POL-1',
  descripcion: 'Póliza sintética',
  aseguradora: 'Aseguradora sintética',
  estado: 'activa',
  desde: '2026-01-01',
  hasta: '2026-12-31',
  enVigor: true,
  primaCentimos: '36500',
  primaPendienteCentimos: '27500',
  coberturas: [cobertura],
  siniestros: [siniestro],
};
const informe = {
  id,
  ejercicio: 2026,
  trimestre: 1,
  edicion: 1,
  emitidoEl: fecha,
  emitidoPor: id,
  comentarios: null,
  huella: 'a'.repeat(64),
};
const dependencias = [{ ...dependencia, responsable: 'Persona sintética' }];

type Caso = [string, string, Record<string, unknown>, unknown];
const consultas: Caso[] = [
  [
    'mapa_riesgos',
    `/riesgos?fecha=${fecha}`,
    { fecha },
    { fecha, riesgos: [riesgoMapa] },
  ],
  [
    'ficha_riesgo',
    `/riesgos/${id}?fecha=${fecha}`,
    { riesgoId: id, fecha },
    {
      ...riesgoMapa,
      fecha,
      evaluaciones: [evaluacion],
      materializaciones: [materializacion],
    },
  ],
  [
    'responsables_riesgos',
    '/riesgos/responsables',
    {},
    { responsables: [{ id, nombre: 'Persona sintética' }] },
  ],
  [
    'alertas_riesgos',
    '/riesgos/alertas',
    {},
    { fecha, alertas: [alerta], riesgosSinEvaluar: 9, obrasSinRequisitos: 2 },
  ],
  [
    'controles_internos',
    '/controles',
    {},
    {
      fecha,
      controles: [controlSituacion],
      segregacion: [
        {
          conflicto: 'solicitante_aprueba',
          descripcion: 'Conflicto sintético',
          modo: 'bloquear',
          fija: true,
          configurada: false,
          version: 0,
        },
      ],
    },
  ],
  [
    'pruebas_control',
    `/controles/${id}/pruebas`,
    { controlId: id },
    { ...controlSituacion, pruebas: [prueba] },
  ],
  ['seguros_empresa', '/seguros', {}, { fecha, polizas: [poliza] }],
  [
    'seguros_obra',
    `/obras/${id}/seguros?fecha=${fecha}`,
    { obraId: id, fecha },
    {
      obraId: id,
      fecha,
      ...situacionObra,
      requisitos: [requisito],
      coberturas: [
        {
          id,
          polizaId: id,
          numero: 'POL-1',
          obraId: null,
          tipo: 'decenal',
          sumaCentimos: '1',
          franquiciaCentimos: '0',
          desde: '2026-01-01',
          hasta: '2026-12-31',
        },
      ],
    },
  ],
  ['continuidad_negocio', '/continuidad', {}, { dependencias }],
  ['informes_riesgos', '/riesgos/informes', {}, { informes: [informe] }],
  [
    'informe_riesgos',
    `/riesgos/informes/${id}`,
    { informeId: id },
    {
      ...informe,
      integro: true,
      datos: {
        periodo: { desde: '2026-01-01', hasta: fecha },
        situacionA: fecha,
        resumen: {
          abiertos: 1,
          porNivel: { critico: 0, alto: 1, medio: 0, bajo: 0 },
          sinEvaluar: 0,
          accionesVencidas: 0,
          impactoMaterializadoCentimos: grande,
        },
        riesgos: [riesgoMapa],
        alertas: [alerta],
        materializaciones: [
          {
            riesgo: 'R-1',
            fecha,
            alerta: 28,
            impactoCentimos: grande,
            descripcion: 'Ha ocurrido',
          },
        ],
        polizas: [poliza],
        dependencias,
      },
    },
  ],
];
const escrituras: Caso[] = [
  [
    'cargar_riesgos_informe',
    '/riesgos/plantilla',
    { responsableId: id, responsableControlesId: otro },
    { creados: ['R-1'] },
  ],
  [
    'registrar_riesgo',
    '/riesgos',
    {
      codigo: 'R-1',
      ambito: 'obra',
      obraId: id,
      categoria: 'obra',
      ...datosRiesgo,
    },
    riesgo,
  ],
  [
    'actualizar_riesgo',
    `/riesgos/${id}`,
    { riesgoId: id, version, ...datosRiesgo },
    riesgo,
  ],
  [
    'cerrar_riesgo',
    `/riesgos/${id}/cerrar`,
    { riesgoId: id, version, motivo },
    { ...riesgo, estado: 'cerrado', fechaCierre: fecha, motivoCierre: motivo },
  ],
  [
    'evaluar_riesgo',
    `/riesgos/${id}/evaluaciones`,
    {
      riesgoId: id,
      fecha,
      probabilidad: 4,
      impacto: 5,
      justificacion: 'Justificación sintética',
    },
    evaluacion,
  ],
  [
    'crear_accion_riesgo',
    `/riesgos/${id}/acciones`,
    {
      riesgoId: id,
      descripcion: 'Acción sintética',
      responsableId: id,
      fechaLimite: fecha,
    },
    accion,
  ],
  [
    'cerrar_accion_riesgo',
    `/riesgos/acciones/${id}/cerrar`,
    { accionId: id, version, estado: 'hecha', resultado: motivo },
    { ...accion, estado: 'hecha', fechaCierre: fecha, resultado: motivo },
  ],
  [
    'registrar_materializacion',
    `/riesgos/${id}/materializaciones`,
    {
      riesgoId: id,
      fecha,
      alerta: 28,
      impactoCentimos: '99999999999999',
      descripcion: 'Ha ocurrido',
    },
    materializacion,
  ],
  [
    'emitir_informe_riesgos',
    '/riesgos/informes',
    { ejercicio: 2026, trimestre: 1 },
    informe,
  ],
  [
    'crear_control',
    '/controles',
    {
      riesgoId: id,
      codigo: 'C-1',
      ...datosControl,
      frecuencia: 'mensual',
      mitigacionPb: 5000,
      fechaInicio: '2026-01-01',
    },
    control,
  ],
  [
    'actualizar_control',
    `/controles/${id}`,
    { controlId: id, version, ...datosControl },
    control,
  ],
  [
    'dar_baja_control',
    `/controles/${id}/baja`,
    { controlId: id, version, motivo },
    { ...control, estado: 'baja', fechaBaja: fecha, motivoBaja: motivo },
  ],
  [
    'probar_control',
    `/controles/${id}/pruebas`,
    {
      controlId: id,
      fecha,
      resultado: 'eficaz',
      evidencia: 'Evidencia sintética',
    },
    prueba,
  ],
  [
    'registrar_cobertura_seguro',
    '/seguros',
    {
      polizaId: id,
      tipo: 'decenal',
      sumaCentimos: '99999999999999',
      franquiciaCentimos: '0',
    },
    cobertura,
  ],
  [
    'dar_baja_cobertura_seguro',
    `/seguros/coberturas/${id}/baja`,
    { coberturaId: id, version, motivo },
    { ...cobertura, estado: 'baja', fechaBaja: fecha, motivoBaja: motivo },
  ],
  [
    'abrir_siniestro',
    '/seguros/siniestros',
    {
      coberturaId: id,
      referencia: 'SIN-1',
      fechaSiniestro: '2026-03-01',
      fechaParte: '2026-03-02',
      descripcion: 'Daños sintéticos',
      reclamadoCentimos: '100000',
    },
    siniestro,
  ],
  [
    'seguir_siniestro',
    `/seguros/siniestros/${id}/seguimiento`,
    {
      siniestroId: id,
      version,
      estado: 'cerrado',
      nota: 'Pagado',
      indemnizacionCentimos: '90000',
    },
    {
      ...siniestro,
      estado: 'cerrado',
      indemnizacionCentimos: '90000',
      fechaCierre: fecha,
    },
  ],
  [
    'exigir_seguro_obra',
    `/obras/${id}/seguros`,
    {
      obraId: id,
      tipo: 'decenal',
      minimoCentimos: '99999999999999',
      origen: 'Cláusula 7',
    },
    { ...requisito, cobertura: situacionObra },
  ],
  [
    'quitar_seguro_obra',
    `/obras/${id}/seguros/${otro}/baja`,
    { obraId: id, requisitoId: otro, version, motivo },
    { ...requisito, estado: 'baja', fechaBaja: fecha, motivoBaja: motivo },
  ],
  [
    'registrar_dependencia_critica',
    '/continuidad',
    { tipo: 'sistema', nombre: 'Servidor sintético', ...datosDependencia },
    dependencia,
  ],
  [
    'actualizar_dependencia_critica',
    `/continuidad/${id}`,
    { dependenciaId: id, version, ...datosDependencia },
    dependencia,
  ],
  [
    'dar_baja_dependencia_critica',
    `/continuidad/${id}/baja`,
    { dependenciaId: id, version, motivo },
    { ...dependencia, estado: 'baja', fechaBaja: fecha, motivoBaja: motivo },
  ],
];
const casos = [...consultas, ...escrituras];
/** El primer identificador (o los dos de la obra) va en la ruta, no en el cuerpo. */
const enRuta = (ruta: string, args: Record<string, unknown>) =>
  Object.fromEntries(
    Object.entries(args)
      .filter(([k, v]) => /Id$/.test(k) && ruta.includes(String(v)))
      .slice(0, ruta.includes(otro) ? 2 : 1),
  );

const http = vi.fn<typeof fetch>();
let servidor: McpServer;
let cliente: Client;
beforeEach(async () => {
  http.mockReset();
  vi.stubGlobal('fetch', http);
  servidor = new McpServer({ name: 'riesgos', version: '1' });
  registrarRiesgosSeguros(servidor);
  cliente = new Client({ name: 'prueba', version: '1' });
  const [a, b] = InMemoryTransport.createLinkedPair();
  await servidor.connect(b);
  await cliente.connect(a);
});
afterEach(async () => {
  await cliente.close();
  await servidor.close();
  vi.unstubAllGlobals();
});
it('todas las herramientas tienen caso y las lecturas van marcadas', async () => {
  const { tools } = await cliente.listTools();
  expect(tools.map((t) => t.name).sort()).toEqual(
    casos.map((c) => c[0]).sort(),
  );
  expect(
    tools.filter((t) => t.annotations?.readOnlyHint).map((t) => t.name),
  ).toEqual(consultas.map((c) => c[0]));
});
it.each(casos)(
  '%s mantiene URL, cuerpo, respuesta y cabeceras',
  async (name, ruta, args, respuesta) => {
    http.mockResolvedValueOnce(Response.json(respuesta));
    const escritura = escrituras.some((c) => c[0] === name);
    const r = await cliente.callTool({
      name,
      arguments: {
        ...args,
        ...(escritura ? { clave: 'peticion-sintetica' } : {}),
      },
    });
    expect(r.isError, JSON.stringify(r)).toBeFalsy();
    expect(r.structuredContent).toEqual({
      resultado: Array.isArray(respuesta) ? { items: respuesta } : respuesta,
    });
    const [url, init] = http.mock.calls[0]!;
    const u = new URL(String(url));
    expect(u.pathname + u.search).toBe(ruta);
    if (!escritura) return;
    expect(init?.method).toBe(name.startsWith('actualizar_') ? 'PUT' : 'POST');
    expect(init?.headers).toMatchObject({
      'Idempotency-Key': 'peticion-sintetica',
      ...('version' in args && { 'If-Match': '"1"' }),
    });
    // Ni los identificadores de la ruta ni la versión van en el cuerpo.
    const cuerpo = Object.fromEntries(
      Object.entries(args).filter(
        ([k]) => k !== 'version' && !(k in enRuta(ruta, args)),
      ),
    );
    expect(JSON.parse(String(init?.body))).toEqual(cuerpo);
  },
);
it.each(casos)('%s conserva errores RFC 7807', async (name, _ruta, args) => {
  http.mockResolvedValueOnce(
    Response.json(
      { status: 403, errorCode: 'SOD_CONFLICT', detail: 'Decide otra persona' },
      { status: 403 },
    ),
  );
  expect(await cliente.callTool({ name, arguments: args })).toMatchObject({
    isError: true,
    structuredContent: {
      resultado: { status: 403, errorCode: 'SOD_CONFLICT' },
    },
  });
});
it.each<[string, Record<string, unknown>]>([
  ['cerrar_riesgo', { riesgoId: id, version: 0, motivo }],
  ['cerrar_riesgo', { riesgoId: id, motivo }],
  ['cerrar_riesgo', { riesgoId: id, version, motivo: 'corto' }],
  ['ficha_riesgo', { riesgoId: '../seguros' }],
  ['mapa_riesgos', { fecha: '2026-02-30' }],
  [
    'evaluar_riesgo',
    { riesgoId: id, fecha, probabilidad: 6, impacto: 5, justificacion: 'x' },
  ],
  [
    'registrar_cobertura_seguro',
    {
      polizaId: id,
      tipo: 'decenal',
      sumaCentimos: '1.5',
      franquiciaCentimos: '0',
    },
  ],
  [
    'exigir_seguro_obra',
    { obraId: id, tipo: 'coche', minimoCentimos: '1', origen: 'x' },
  ],
  ['quitar_seguro_obra', { obraId: id, requisitoId: '../x', version, motivo }],
  [
    'registrar_dependencia_critica',
    { tipo: 'sistema', nombre: 'x', ...datosDependencia, companyId: id },
  ],
])('%s rechaza %j antes de HTTP', async (name, args) => {
  expect(await cliente.callTool({ name, arguments: args })).toMatchObject({
    isError: true,
  });
  expect(http).not.toHaveBeenCalled();
});
