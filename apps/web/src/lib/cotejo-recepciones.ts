import {
  cotejoRecepcionesDtoSchema,
  type CotejoRecepcionesDto,
} from '@erp/shared';

/** Una factura cotejada solo se aprueba en borrador, sin bloqueo y con versión entera positiva. */
export function puedeAprobarCotejo(
  datos: CotejoRecepcionesDto | undefined,
  { borrador, permitido }: { borrador: boolean; permitido: boolean },
): datos is CotejoRecepcionesDto {
  return (
    !!datos &&
    permitido &&
    borrador &&
    !datos.aplicado &&
    !datos.bloqueada &&
    (!datos.lineas.length ||
      cotejoRecepcionesDtoSchema.shape.version.safeParse(datos.version).success)
  );
}
