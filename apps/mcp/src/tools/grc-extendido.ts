import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import {
  anularPropuestaLiberacionSchema,
  propuestaLiberacionSchema,
  type PropuestaLiberacionDto,
} from '@erp/shared';
import { ErrorApi, pedir, pedirVersionado } from '../api';
import { ejecutar } from '../comun';

const id = z.string().uuid();
const idem = () => ({ 'Idempotency-Key': randomUUID() });

/** Versión entera positiva de una propuesta de la obra (sin ella no hay If-Match). */
async function versionPropuesta(
  projectId: string,
  propuestaId: string,
): Promise<number> {
  const p = (
    await pedir<PropuestaLiberacionDto[]>(
      `/project-system/obras/${projectId}/liberaciones/propuestas`,
    )
  ).find((x) => x.id === propuestaId);
  if (!p || !Number.isInteger(p.version) || p.version < 1) {
    throw new ErrorApi(
      404,
      { errorCode: 'PS_PROPOSAL_NOT_FOUND' },
      'Propuesta no encontrada en esa obra',
    );
  }
  return p.version;
}

/**
 * GRC extendido (Fase 17): propuestas de liberación o sustitución de
 * retenciones que alcanzan un umbral de aprobación. Las remesas SEPA y la
 * decisión de las solicitudes van por las herramientas de banca y de
 * aprobaciones (`operacion: remesa_sepa | liberacion_retencion`).
 */
export function registrarGrcExtendido(server: McpServer) {
  server.registerTool(
    'propuestas_liberacion_retenciones',
    {
      title: 'Propuestas de liberación de retenciones de una obra',
      description:
        'Propuestas pendientes de aprobación, ejecutadas (con la liberación creada) o anuladas, con su importe aprobable, vencimientos y quién las creó.',
      inputSchema: { projectId: id },
      annotations: { readOnlyHint: true },
    },
    async ({ projectId }) =>
      ejecutar(() =>
        pedir<PropuestaLiberacionDto[]>(
          `/project-system/obras/${projectId}/liberaciones/propuestas`,
        ),
      ),
  );

  server.registerTool(
    'proponer_liberacion_retenciones',
    {
      title: 'Proponer una liberación o sustitución de retenciones',
      description:
        'Cuando liberar_retenciones responde PS_RELEASE_APPROVAL_REQUIRED: crea la propuesta (no toca los vencimientos) y, si alcanza un umbral, abre la solicitud multinivel `liberacion_retencion` avisando solo a quien puede decidir. Errores: PS_RETENTION_ALREADY_RELEASED (ya liberada o en otra propuesta pendiente), PS_GUARANTEE_INVALID, FISCAL_PERIOD_CLOSED.',
      inputSchema: {
        projectId: id,
        ...propuestaLiberacionSchema.innerType().shape,
      },
      annotations: { readOnlyHint: false, idempotentHint: false },
    },
    async ({ projectId, ...body }) =>
      ejecutar(() =>
        pedir<PropuestaLiberacionDto>(
          `/project-system/obras/${projectId}/liberaciones/propuestas`,
          {
            method: 'POST',
            body: JSON.stringify(propuestaLiberacionSchema.parse(body)),
            headers: idem(),
          },
        ),
      ),
  );

  server.registerTool(
    'ejecutar_propuesta_liberacion',
    {
      title: 'Ejecutar una propuesta de liberación aprobada',
      description:
        'Aplica la liberación si la solicitud está aprobada (si no: APPROVAL_REQUIRED, APPROVAL_PENDING o APPROVAL_REJECTED) y el importe de hoy es exactamente el aprobado (si no: PS_PROPOSAL_STALE, hay que anularla y proponer de nuevo). Lee la versión y envía If-Match.',
      inputSchema: {
        projectId: id,
        id: id.describe('Id de la propuesta'),
      },
      annotations: { readOnlyHint: false, idempotentHint: false },
    },
    async ({ projectId, id: pid }) =>
      ejecutar(() =>
        pedirVersionado<PropuestaLiberacionDto>(
          `/project-system/liberaciones/propuestas/${pid}/ejecutar`,
          { method: 'POST', headers: idem() },
          () => versionPropuesta(projectId, pid),
          'propuesta',
        ),
      ),
  );

  server.registerTool(
    'anular_propuesta_liberacion',
    {
      title: 'Anular una propuesta de liberación pendiente',
      description:
        'La retira con motivo e invalida su solicitud de aprobación viva. Solo pendientes (PS_PROPOSAL_NOT_PENDING).',
      inputSchema: {
        projectId: id,
        id: id.describe('Id de la propuesta'),
        ...anularPropuestaLiberacionSchema.shape,
      },
      annotations: { readOnlyHint: false, destructiveHint: true },
    },
    async ({ projectId, id: pid, motivo }) =>
      ejecutar(() =>
        pedirVersionado<PropuestaLiberacionDto>(
          `/project-system/liberaciones/propuestas/${pid}/anular`,
          {
            method: 'POST',
            body: JSON.stringify(
              anularPropuestaLiberacionSchema.parse({ motivo }),
            ),
            headers: idem(),
          },
          () => versionPropuesta(projectId, pid),
          'propuesta',
        ),
      ),
  );
}
