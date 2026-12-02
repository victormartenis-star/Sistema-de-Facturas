import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import {
  asignacionObraCreateSchema,
  caeHabilitacionCreateSchema,
  caeHabilitacionUpdateSchema,
  parteMaquinariaCreateSchema,
  partePersonalCreateSchema,
  requisitoPrlCreateSchema,
  type AsignacionObraDto,
  type CaeHabilitacionDto,
  type EstadoPrlCaeObraDto,
  type ParteMaquinariaDto,
  type PartePersonalDto,
  type RequisitoPrlDto,
} from '@erp/shared';
import { ErrorApi, pedir, pedirVersionado, query } from '../api';
import { ejecutar } from '../comun';

const idem = () => ({ 'Idempotency-Key': randomUUID() });
const uuid = z.string().uuid();
const fechaIso = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'AAAA-MM-DD');

/** Versión entera positiva o error con código (nunca un If-Match inventado). */
function versionValida(v: unknown, codigo: string, mensaje: string): number {
  if (typeof v !== 'number' || !Number.isInteger(v) || v < 1) {
    throw new ErrorApi(
      404,
      { status: 404, errorCode: codigo, detail: mensaje },
      mensaje,
    );
  }
  return v;
}

/**
 * Gestión laboral de obra, partes de personal y control PRL / CAE (Fase 20).
 * Los bloqueos llegan con `errorCode` (PRL_DOCUMENTACION_NO_CONFORME,
 * CAE_HABILITACION_NO_CONFORME, TRABAJADOR_NO_ASIGNADO_OBRA…) y el detalle
 * en `bloqueos` dentro de `structuredContent`.
 */
export function registrarLaboral(server: McpServer) {
  server.registerTool(
    'estado_prl_cae_obra',
    {
      title: 'Estado laboral, PRL y CAE de una obra',
      description:
        'Estado PRL/CAE en una fecha de cada trabajador asignado y de cada subcontrata de la ' +
        'obra (conforme / con avisos / no conforme, con bloqueos y avisos), si el control ' +
        'bloqueante está activo y el coste laboral imputado (todos los partes y aprobados).',
      inputSchema: { projectId: uuid, fecha: fechaIso.optional() },
      annotations: { readOnlyHint: true },
    },
    async ({ projectId, fecha }) =>
      ejecutar(() =>
        pedir<EstadoPrlCaeObraDto>(
          `/laboral/obras/${projectId}/estado${query({ fecha })}`,
        ),
      ),
  );

  server.registerTool(
    'registrar_requisito_prl',
    {
      title: 'Registrar un requisito PRL de un trabajador',
      description:
        'Admin, gerente u obra. Formación PRL, reconocimiento médico, entrega de EPIs u otros ' +
        'con fecha de emisión y caducidad (sin caducidad = permanente). Obligatorios para ' +
        'trabajar en una obra con control activo: formacion_prl, reconocimiento_medico y entrega_epi.',
      inputSchema: {
        trabajadorId: uuid,
        ...requisitoPrlCreateSchema.innerType().shape,
      },
      annotations: { readOnlyHint: false, idempotentHint: true },
    },
    async ({ trabajadorId, ...body }) =>
      ejecutar(() =>
        pedir<RequisitoPrlDto>(`/laboral/trabajadores/${trabajadorId}/prl`, {
          method: 'POST',
          body: JSON.stringify(requisitoPrlCreateSchema.parse(body)),
          headers: idem(),
        }),
      ),
  );

  server.registerTool(
    'asignar_trabajador_obra',
    {
      title: 'Asignar un trabajador a una obra',
      description:
        'Admin, gerente u obra. Con el control PRL/CAE de la obra activo exige documentación ' +
        'conforme en la fecha de inicio (422 PRL_DOCUMENTACION_NO_CONFORME / ' +
        'CAE_HABILITACION_NO_CONFORME); sin él asigna y devuelve la evaluación en `control`. ' +
        'Error ASIGNACION_OBRA_DUPLICADA si ya tiene una asignación activa.',
      inputSchema: {
        projectId: uuid,
        ...asignacionObraCreateSchema.innerType().shape,
      },
      annotations: { readOnlyHint: false, idempotentHint: true },
    },
    async ({ projectId, ...body }) =>
      ejecutar(() =>
        pedir<AsignacionObraDto>(`/laboral/obras/${projectId}/asignaciones`, {
          method: 'POST',
          body: JSON.stringify(asignacionObraCreateSchema.parse(body)),
          headers: idem(),
        }),
      ),
  );

  server.registerTool(
    'habilitar_subcontrata_cae',
    {
      title: 'Habilitar una subcontrata en una obra (CAE)',
      description:
        'Admin o gerente. Habilitación CAE con vigencia (desde–hasta). Además, la subcontrata ' +
        'necesita plan de seguridad, seguro RC y certificado de la Seguridad Social vigentes. ' +
        'Error CAE_HABILITACION_DUPLICADA si ya existe: usa cambiar_habilitacion_cae.',
      inputSchema: {
        projectId: uuid,
        ...caeHabilitacionCreateSchema.innerType().shape,
      },
      annotations: { readOnlyHint: false, idempotentHint: true },
    },
    async ({ projectId, ...body }) =>
      ejecutar(() =>
        pedir<CaeHabilitacionDto>(`/laboral/obras/${projectId}/cae`, {
          method: 'POST',
          body: JSON.stringify(caeHabilitacionCreateSchema.parse(body)),
          headers: idem(),
        }),
      ),
  );

  server.registerTool(
    'cambiar_habilitacion_cae',
    {
      title: 'Suspender, rehabilitar o prorrogar una habilitación CAE',
      description:
        'Admin o gerente. Suspender exige motivo; bloquea en la obra a los trabajadores de esa ' +
        'subcontrata si el control está activo. Lee la versión y envía If-Match.',
      inputSchema: {
        projectId: uuid,
        habilitacionId: uuid,
        ...caeHabilitacionUpdateSchema.innerType().shape,
      },
      annotations: { readOnlyHint: false, idempotentHint: true },
    },
    async ({ projectId, habilitacionId, ...body }) =>
      ejecutar(() =>
        pedirVersionado<CaeHabilitacionDto>(
          `/laboral/cae/${habilitacionId}`,
          {
            method: 'PATCH',
            body: JSON.stringify(caeHabilitacionUpdateSchema.parse(body)),
          },
          async () => {
            const lista = await pedir<CaeHabilitacionDto[]>(
              `/laboral/obras/${projectId}/cae`,
            );
            return versionValida(
              lista.find((h) => h.id === habilitacionId)?.version,
              'CAE_AUTHORIZATION_NOT_FOUND',
              'Habilitación CAE no encontrada en esa obra',
            );
          },
          'habilitación CAE',
        ),
      ),
  );

  server.registerTool(
    'registrar_parte_personal',
    {
      title: 'Registrar un parte de horas de personal en obra',
      description:
        'Horas ordinarias y extra de un trabajador en una obra/partida y fecha; el coste se ' +
        'calcula en céntimos. Errores: FISCAL_PERIOD_CLOSED, PARTE_HORAS_DIA_EXCEDIDAS (más de ' +
        '24 h/día entre obras) y, con control PRL/CAE activo, PARTE_TRABAJADOR_REQUERIDO, ' +
        'TRABAJADOR_NO_ASIGNADO_OBRA, PRL_DOCUMENTACION_NO_CONFORME o CAE_HABILITACION_NO_CONFORME.',
      inputSchema: partePersonalCreateSchema.shape,
      annotations: { readOnlyHint: false, idempotentHint: true },
    },
    async (args) =>
      ejecutar(() =>
        pedir<PartePersonalDto>('/partes-diarios/personal', {
          method: 'POST',
          body: JSON.stringify(partePersonalCreateSchema.parse(args)),
          headers: idem(),
        }),
      ),
  );

  server.registerTool(
    'aprobar_parte_personal',
    {
      title: 'Aprobar un parte de personal',
      description:
        'Aprueba una sola vez (PARTE_PERSONAL_YA_APROBADO si se repite) y revalida período y ' +
        'PRL/CAE en la fecha del parte. Lee la versión del parte y envía If-Match.',
      inputSchema: { projectId: uuid, parteId: uuid },
      annotations: { readOnlyHint: false, idempotentHint: true },
    },
    async ({ projectId, parteId }) =>
      ejecutar(() =>
        pedirVersionado<PartePersonalDto>(
          `/partes-diarios/personal/${parteId}/aprobar`,
          { method: 'POST', headers: idem() },
          async () => {
            const lista = await pedir<PartePersonalDto[]>(
              `/partes-diarios/personal${query({ projectId })}`,
            );
            return versionValida(
              lista.find((p) => p.id === parteId)?.version,
              'PERSONNEL_REPORT_NOT_FOUND',
              'Parte de personal no encontrado en esa obra',
            );
          },
          'parte de personal',
        ),
      ),
  );

  server.registerTool(
    'registrar_parte_maquinaria',
    {
      title: 'Registrar un parte de maquinaria en obra',
      description:
        'Horas de uso de una máquina en una obra/partida y fecha; coste en céntimos. Con ' +
        '`equipoId`, la propiedad se toma de la ficha y, sin `hourlyRate`, se aplica la tarifa ' +
        'interna TCO vigente. Queda PENDIENTE: solo al aprobarlo es coste imputado. Errores: ' +
        'FISCAL_PERIOD_CLOSED, PARTE_MAQUINARIA_TARIFA_REQUERIDA, ' +
        'PARTE_MAQUINARIA_PROPIEDAD_INCOHERENTE, PARTE_MAQUINARIA_EQUIPO_BAJA y ' +
        'PARTE_MAQUINARIA_EQUIPO_EN_OTRA_OBRA (409).',
      inputSchema: parteMaquinariaCreateSchema.shape,
      annotations: { readOnlyHint: false, idempotentHint: true },
    },
    async (args) =>
      ejecutar(() =>
        pedir<ParteMaquinariaDto>('/partes-diarios/maquinaria', {
          method: 'POST',
          body: JSON.stringify(parteMaquinariaCreateSchema.parse(args)),
          headers: idem(),
        }),
      ),
  );

  server.registerTool(
    'aprobar_parte_maquinaria',
    {
      title: 'Aprobar un parte de maquinaria',
      description:
        'Aprueba una sola vez (PARTE_MAQUINARIA_YA_APROBADO si se repite): el coste pasa de ' +
        'pendiente a imputado sin duplicarse. Revalida período y equipo (baja, asignación a ' +
        'otra obra). Lee la versión del parte y envía If-Match.',
      inputSchema: { projectId: uuid, parteId: uuid },
      annotations: { readOnlyHint: false, idempotentHint: true },
    },
    async ({ projectId, parteId }) =>
      ejecutar(() =>
        pedirVersionado<ParteMaquinariaDto>(
          `/partes-diarios/maquinaria/${parteId}/aprobar`,
          { method: 'POST', headers: idem() },
          async () => {
            const lista = await pedir<ParteMaquinariaDto[]>(
              `/partes-diarios/maquinaria${query({ projectId })}`,
            );
            return versionValida(
              lista.find((p) => p.id === parteId)?.version,
              'MACHINERY_REPORT_NOT_FOUND',
              'Parte de maquinaria no encontrado en esa obra',
            );
          },
          'parte de maquinaria',
        ),
      ),
  );
}
