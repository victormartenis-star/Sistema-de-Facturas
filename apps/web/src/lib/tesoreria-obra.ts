import {
  fromCents,
  remesaObraDtoSchema,
  type ConciliacionNorma43Dto,
  type RemesaObraDto,
} from '@erp/shared';

const versionPositiva = (v: number) =>
  remesaObraDtoSchema.shape.version.safeParse(v).success;

/** Céntimos en texto → euros para mostrar (el cálculo sigue en BigInt). */
export const euros = (centimos: string) => fromCents(BigInt(centimos));

/**
 * Aprobación de una remesa de obra: borrador sin aprobar, permiso, versión
 * entera positiva y nunca por quien la preparó en esta sesión (segregación;
 * el servidor lo vuelve a comprobar con SOD_CONFLICT).
 */
export function puedeAprobarRemesaObra(
  r: RemesaObraDto,
  {
    permitido,
    preparadaPorMi,
  }: { permitido: boolean; preparadaPorMi: boolean },
): boolean {
  return (
    permitido &&
    !preparadaPorMi &&
    r.estado === 'borrador' &&
    !r.aprobada &&
    versionPositiva(r.version)
  );
}

/** Emisión del pain.001: solo un borrador ya aprobado y con versión válida. */
export function puedeEmitirRemesaObra(
  r: RemesaObraDto,
  permitido: boolean,
): boolean {
  return (
    permitido &&
    r.estado === 'borrador' &&
    r.aprobada &&
    versionPositiva(r.version)
  );
}

/** Separa lo aplicado de lo que queda para revisión manual. */
export function clasificarConciliacion(c: ConciliacionNorma43Dto) {
  return {
    aplicadas: c.lineas.filter((l) => l.aplicada),
    pendientes: c.lineas.filter(
      (l) => !l.aplicada && l.estado !== 'ya_conciliado',
    ),
  };
}
