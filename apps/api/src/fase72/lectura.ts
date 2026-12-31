import { and, desc, eq, inArray, lte, ne } from 'drizzle-orm';
import {
  controlTests as pruebas,
  internalControls as controles,
  projects,
  riskActions as acciones,
  riskAssessments as evaluaciones,
  risks as riesgos,
  users,
  type Tx,
} from '@erp/db';
import {
  limitePrueba,
  nivelRiesgo,
  riesgoResidual,
  situacionControl,
  type FrecuenciaControl,
} from '@erp/shared';
import { agrupar } from './comun';
import { leerCoberturas } from './cobertura';

export type FilaControl = typeof controles.$inferSelect;

/**
 * Controles con la situación que tenían en `fecha` según sus pruebas. No cuenta
 * la prueba de quien es ahora su responsable: reasignarlo un momento no sirve
 * para darse por bueno el trabajo propio. `situacion` es `null` si el control
 * no estaba en marcha ese día.
 */
export async function leerControles(
  tx: Tx,
  companyId: string,
  fecha: string,
  riesgoIds: string[] | null,
) {
  if (riesgoIds?.length === 0) return [];
  const filas = await tx
    .select({ c: controles, responsable: users.fullName })
    .from(controles)
    .innerJoin(
      users,
      and(
        eq(users.companyId, controles.companyId),
        eq(users.id, controles.ownerId),
      ),
    )
    .where(
      and(
        eq(controles.companyId, companyId),
        riesgoIds ? inArray(controles.riskId, riesgoIds) : undefined,
      ),
    )
    .orderBy(controles.code);
  const ultimas = filas.length
    ? await tx
        .selectDistinctOn([pruebas.controlId], {
          controlId: pruebas.controlId,
          fecha: pruebas.testedOn,
          resultado: pruebas.result,
        })
        .from(pruebas)
        .innerJoin(
          controles,
          and(
            eq(controles.companyId, pruebas.companyId),
            eq(controles.id, pruebas.controlId),
            ne(controles.ownerId, pruebas.createdBy),
          ),
        )
        .where(
          and(eq(pruebas.companyId, companyId), lte(pruebas.testedOn, fecha)),
        )
        .orderBy(pruebas.controlId, desc(pruebas.sequence))
    : [];
  const porControl = new Map(ultimas.map((u) => [u.controlId, u]));
  return filas.map(({ c, responsable }) => {
    const u = porControl.get(c.id);
    const evaluable = {
      frecuencia: c.frequency as FrecuenciaControl,
      fechaInicio: c.startDate,
      ultimaPrueba: u
        ? { fecha: u.fecha, resultado: u.resultado as 'eficaz' | 'ineficaz' }
        : null,
    };
    return {
      ...dtoControl(c),
      responsable,
      ...evaluable,
      limitePrueba: limitePrueba(evaluable),
      situacion:
        c.startDate <= fecha && (c.closedOn === null || fecha < c.closedOn)
          ? situacionControl(evaluable, fecha)
          : null,
    };
  });
}

export const dtoControl = (c: FilaControl) => ({
  id: c.id,
  riesgoId: c.riskId,
  codigo: c.code,
  nombre: c.name,
  descripcion: c.description,
  frecuencia: c.frequency as FrecuenciaControl,
  responsableId: c.ownerId,
  mitigacionPb: c.mitigationBp,
  fechaInicio: c.startDate,
  estado: c.status,
  fechaBaja: c.closedOn,
  motivoBaja: c.closeReason,
  version: c.version,
});

/** Los que de verdad bajan el riesgo: en marcha, probados, eficaces y en plazo. */
export const mitigan = (cs: Awaited<ReturnType<typeof leerControles>>) =>
  cs.filter((c) => c.situacion === 'eficaz');

export const dtoRiesgo = (r: typeof riesgos.$inferSelect) => ({
  id: r.id,
  codigo: r.code,
  titulo: r.title,
  descripcion: r.description,
  ambito: r.scope,
  obraId: r.projectId,
  proceso: r.process,
  categoria: r.category,
  responsableId: r.ownerId,
  alertas: r.alertNumbers,
  seguros: r.insuranceKinds,
  estado: r.status,
  fechaCierre: r.closedOn,
  motivoCierre: r.closeReason,
  version: r.version,
});

export const dtoEvaluacion = (e: typeof evaluaciones.$inferSelect) => ({
  id: e.id,
  secuencia: e.sequence,
  fecha: e.assessedOn,
  probabilidad: e.probability,
  impacto: e.impact,
  inherente: e.inherent,
  residual: e.residual,
  nivel: nivelRiesgo(e.residual),
  controles: e.controls,
  justificacion: e.rationale,
  evaluadaPor: e.createdBy,
});

export const dtoAccion = (a: typeof acciones.$inferSelect) => ({
  id: a.id,
  riesgoId: a.riskId,
  descripcion: a.description,
  responsableId: a.ownerId,
  fechaLimite: a.dueDate,
  estado: a.status,
  fechaCierre: a.closedOn,
  resultado: a.closeReason,
  version: a.version,
});

/**
 * Mapa de riesgos en `fecha`. El inherente es el de la última evaluación; el
 * residual se recalcula con los controles que mitigan ese día.
 */
export async function leerRiesgos(
  tx: Tx,
  companyId: string,
  fecha: string,
  o: { obras: string[] | null; id?: string },
) {
  if (o.obras?.length === 0) return [];
  const filas = await tx
    .select({ r: riesgos, responsable: users.fullName, obra: projects.code })
    .from(riesgos)
    .innerJoin(
      users,
      and(
        eq(users.companyId, riesgos.companyId),
        eq(users.id, riesgos.ownerId),
      ),
    )
    .leftJoin(
      projects,
      and(
        eq(projects.companyId, riesgos.companyId),
        eq(projects.id, riesgos.projectId),
      ),
    )
    .where(
      and(
        eq(riesgos.companyId, companyId),
        // Quien solo ve sus obras no ve los riesgos de empresa ni de proceso.
        o.obras ? inArray(riesgos.projectId, o.obras) : undefined,
        o.id ? eq(riesgos.id, o.id) : undefined,
      ),
    )
    .orderBy(riesgos.code);
  if (!filas.length) return [];
  const ids = filas.map((f) => f.r.id);
  const evs = await tx
    .selectDistinctOn([evaluaciones.riskId])
    .from(evaluaciones)
    .where(
      and(
        eq(evaluaciones.companyId, companyId),
        inArray(evaluaciones.riskId, ids),
        lte(evaluaciones.assessedOn, fecha),
      ),
    )
    .orderBy(evaluaciones.riskId, desc(evaluaciones.sequence));
  const evaluacion = new Map(evs.map((e) => [e.riskId, e]));
  const cs = agrupar(
    await leerControles(tx, companyId, fecha, ids),
    (c) => c.riesgoId,
  );
  const as = agrupar(
    await tx
      .select({ a: acciones, responsable: users.fullName })
      .from(acciones)
      .innerJoin(
        users,
        and(
          eq(users.companyId, acciones.companyId),
          eq(users.id, acciones.ownerId),
        ),
      )
      .where(
        and(eq(acciones.companyId, companyId), inArray(acciones.riskId, ids)),
      )
      .orderBy(acciones.dueDate, acciones.id),
    (f) => f.a.riskId,
  );
  const { contratadas } = await leerCoberturas(tx, companyId, o.obras, fecha);
  return filas.map(({ r, responsable, obra }) => {
    const e = evaluacion.get(r.id);
    const controlesRiesgo = cs.get(r.id) ?? [];
    const residual = e
      ? riesgoResidual(
          e.inherent,
          mitigan(controlesRiesgo).map((c) => c.mitigacionPb),
        )
      : null;
    return {
      ...dtoRiesgo(r),
      responsable,
      obra,
      evaluacion: e ? dtoEvaluacion(e) : null,
      inherente: e?.inherent ?? null,
      residual,
      nivel: residual === null ? null : nivelRiesgo(residual),
      controles: controlesRiesgo,
      acciones: (as.get(r.id) ?? []).map((f) => ({
        ...dtoAccion(f.a),
        responsable: f.responsable,
      })),
      polizas: contratadas
        .filter(
          (c) =>
            r.insuranceKinds.includes(c.tipo) &&
            c.desde <= fecha &&
            fecha <= c.hasta &&
            (c.obraId === null || c.obraId === r.projectId),
        )
        .map((c) => ({
          polizaId: c.polizaId,
          numero: c.numero,
          tipo: c.tipo,
          sumaCentimos: c.sumaCentimos,
          hasta: c.hasta,
        })),
    };
  });
}
