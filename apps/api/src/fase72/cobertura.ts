import { and, eq, gt, inArray, isNull, or } from 'drizzle-orm';
import {
  insuranceCoverages as coberturas,
  insurancePolicies as polizas,
  projectInsuranceRequirements as requisitos,
  type Tx,
} from '@erp/db';
import {
  CODIGOS_ERROR_FASE72 as E,
  TIPO_SEGURO_LABELS,
  coberturaObra,
  type TipoSeguro,
} from '@erp/shared';
import { conflicto } from '../fase64/comun';

/** Requisitos y coberturas que no estaban de baja en `fecha`. */
export async function leerCoberturas(
  tx: Tx,
  companyId: string,
  obras: string[] | null,
  fecha: string,
  bloquear = false,
) {
  if (obras?.length === 0) return { exigidos: [], contratadas: [] };
  const exigidos = await tx
    .select()
    .from(requisitos)
    .where(
      and(
        eq(requisitos.companyId, companyId),
        or(isNull(requisitos.closedOn), gt(requisitos.closedOn, fecha)),
        obras ? inArray(requisitos.projectId, obras) : undefined,
      ),
    )
    .orderBy(requisitos.projectId, requisitos.kind);
  const q = tx
    .select({
      id: coberturas.id,
      polizaId: polizas.id,
      numero: polizas.policyNumber,
      obraId: coberturas.projectId,
      tipo: coberturas.kind,
      sumaCentimos: coberturas.insuredCents,
      franquiciaCentimos: coberturas.deductibleCents,
      desde: polizas.startDate,
      hasta: polizas.endDate,
    })
    .from(coberturas)
    .innerJoin(
      polizas,
      and(
        eq(polizas.companyId, coberturas.companyId),
        eq(polizas.id, coberturas.policyId),
      ),
    )
    .where(
      and(
        eq(coberturas.companyId, companyId),
        or(isNull(coberturas.closedOn), gt(coberturas.closedOn, fecha)),
        eq(polizas.status, 'activa'),
        obras
          ? or(
              isNull(coberturas.projectId),
              inArray(coberturas.projectId, obras),
            )
          : undefined,
      ),
    )
    .orderBy(polizas.endDate, coberturas.id);
  // `share`: ni la cobertura ni su póliza se dan de baja mientras se decide.
  const filas = bloquear ? await q.for('share') : await q;
  return {
    exigidos,
    contratadas: filas.map((f) => ({ ...f, tipo: f.tipo as TipoSeguro })),
  };
}

export function evaluarObra(
  datos: Awaited<ReturnType<typeof leerCoberturas>>,
  obra: string,
  fecha: string,
) {
  // Un UUID en mayúsculas en la ruta no debe dejar la obra sin exigencias.
  const obraId = obra.toLowerCase();
  return coberturaObra(
    datos.exigidos
      .filter((r) => r.projectId === obraId)
      .map((r) => ({
        tipo: r.kind as TipoSeguro,
        minimoCentimos: r.minimumCents,
      })),
    datos.contratadas.filter((c) => c.obraId === null || c.obraId === obraId),
    fecha,
  );
}

/** Una obra no arranca sin los seguros que exige su contrato. */
export async function exigirCoberturaObra(
  tx: Tx,
  companyId: string,
  obraId: string,
  fecha: string,
) {
  const r = evaluarObra(
    await leerCoberturas(tx, companyId, [obraId], fecha, true),
    obraId,
    fecha,
  );
  if (r.cubierta) return;
  throw conflicto(
    E.OBRA_SIN_SEGURO,
    `La obra no puede empezar sin el seguro que exige su contrato: ${r.detalle
      .filter((d) => !d.cubierto)
      .map((d) => TIPO_SEGURO_LABELS[d.tipo])
      .join(', ')}`,
  );
}
