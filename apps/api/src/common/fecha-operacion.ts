import { Logger } from '@nestjs/common';
import { hoyMadrid } from '@erp/shared';

const logger = new Logger('FechaOperacion');

/**
 * Fecha informada por el cliente o, si falta (clientes y e2e que aún no la
 * envían), el día de Madrid. El valor por defecto queda en el log para poder
 * localizar a quien todavía depende de él. La validación contra el período
 * cerrado la hace siempre el llamador.
 */
export function fechaOperacion(
  fecha: string | undefined,
  operacion: string,
): string {
  if (fecha) return fecha;
  const hoy = hoyMadrid();
  logger.warn(
    JSON.stringify({
      msg: 'fecha.operacion.por_defecto',
      operacion,
      fecha: hoy,
    }),
  );
  return hoy;
}
