import {
  facturaB2bDtoSchema,
  fromCents,
  toScaled,
  type FacturaB2bDto,
  type TransporteDto,
} from '@erp/shared';

const versionPositiva = (v: number) =>
  facturaB2bDtoSchema.shape.version.safeParse(v).success;

/** Céntimos en texto → euros para mostrar (el cálculo sigue en BigInt). */
export const euros = (centimos: string) => fromCents(BigInt(centimos));

/**
 * Texto decimal con coma o punto → entero escalado en texto (milésimas,
 * diezmilésimas, gramos, céntimos…). Sin flotantes; null si no es válido o
 * tiene más decimales de los que admite la escala.
 */
export function aEscalado(
  texto: string,
  escala: number,
  { negativo = false }: { negativo?: boolean } = {},
): string | null {
  const limpio = texto.trim().replace(',', '.');
  const re = negativo ? /^-?\d+(\.\d+)?$/ : /^\d+(\.\d+)?$/;
  if (!re.test(limpio)) return null;
  const decimales = limpio.split('.')[1]?.length ?? 0;
  if (decimales > escala) return null;
  try {
    return toScaled(limpio, escala).toString();
  } catch {
    return null;
  }
}

export function puedeEmitirFacturaB2b(
  f: FacturaB2bDto,
  permitido: boolean,
): boolean {
  return permitido && f.estado === 'borrador' && versionPositiva(f.version);
}

/** Solo una factura emitida, ordinaria, se rectifica (la original manda la versión). */
export function puedeRectificarFacturaB2b(
  f: FacturaB2bDto,
  permitido: boolean,
): boolean {
  return (
    permitido &&
    f.estado === 'emitida' &&
    f.rectificaId === null &&
    versionPositiva(f.version)
  );
}

export type AccionTransporte = 'expedir' | 'entregar' | 'anular' | 'vincular';

/** Mismas transiciones que `exigirTransicionTransporte`; la API es la autoridad. */
export function puedeTransporte(
  t: TransporteDto,
  accion: AccionTransporte,
  permitido: boolean,
): boolean {
  if (!permitido || !versionPositiva(t.version)) return false;
  switch (accion) {
    case 'expedir':
      return t.estado === 'borrador';
    case 'entregar':
      return t.estado === 'expedido';
    case 'anular':
      return (
        (t.estado === 'borrador' || t.estado === 'expedido') &&
        t.estadoFiscal === 'sin_factura'
      );
    case 'vincular':
      return (
        (t.estado === 'expedido' || t.estado === 'entregado') &&
        t.estadoFiscal === 'sin_factura'
      );
  }
}
