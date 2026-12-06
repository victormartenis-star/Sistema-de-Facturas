import {
  certificacionesSubcontrata as certs,
  imputacionesEdtSubcontrata as imputaciones,
  revisionesEdtSubcontrata as revisiones,
  type DbOrTx,
} from '@erp/db';
import { CERT_SUBCONTRATA_VIGENTES } from '@erp/shared';
import { and, desc, eq, inArray, isNull } from 'drizzle-orm';

/** La última revisión sustituye a las anteriores, incluso cuando queda vacía. */
export function imputacionesVigentesEdt(
  db: DbOrTx,
  companyId: string,
  obraId: string,
) {
  const ultima = db
    .selectDistinctOn([revisiones.certId], {
      certId: revisiones.certId,
      version: revisiones.version,
    })
    .from(revisiones)
    .where(
      and(eq(revisiones.companyId, companyId), eq(revisiones.obraId, obraId)),
    )
    .orderBy(revisiones.certId, desc(revisiones.version))
    .as('revision_edt_vigente');
  return db
    .select({
      ...columnasImputacion,
      certId: imputaciones.certId,
      contratoId: certs.contratoId,
    })
    .from(imputaciones)
    .innerJoin(
      ultima,
      and(
        eq(ultima.certId, imputaciones.certId),
        eq(ultima.version, imputaciones.version),
      ),
    )
    .innerJoin(
      certs,
      and(eq(certs.id, imputaciones.certId), eq(certs.companyId, companyId)),
    )
    .where(
      and(
        eq(imputaciones.companyId, companyId),
        inArray(certs.status, [...CERT_SUBCONTRATA_VIGENTES]),
        isNull(certs.deletedAt),
      ),
    );
}

export const columnasImputacion = {
  actividadId: imputaciones.actividadId,
  lineaMedicionId: imputaciones.lineaMedicionId,
  partidaId: imputaciones.partidaId,
  unidad: imputaciones.unidad,
  cantidad: imputaciones.cantidad,
  importeCentimos: imputaciones.importeCentimos,
};
