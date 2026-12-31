import {
  asignarEdtSubcontrataSchema,
  centsToNumeric,
  toCents,
  type ExpedienteEdtSubcontrataDto,
} from '@erp/shared';

export interface FilaEdt {
  actividadId: string;
  lineaMedicionId: string;
  partidaId: string;
  cantidad: string;
  importe: string;
}

export function filaEdt(
  a?: ExpedienteEdtSubcontrataDto['asignaciones'][number],
): FilaEdt {
  return {
    actividadId: a?.actividadId ?? '',
    lineaMedicionId: a?.lineaMedicionId ?? '',
    partidaId: a?.partidaId ?? '',
    cantidad: a?.cantidad ?? '',
    importe: a ? centsToNumeric(BigInt(a.importeCentimos)) : '',
  };
}

export function datosEdt(
  tipo: ExpedienteEdtSubcontrataDto['tipo'],
  lineaBaseId: string,
  filas: readonly FilaEdt[],
) {
  const numero = (v: string) => v.trim().replace(',', '.');
  return asignarEdtSubcontrataSchema.safeParse({
    tipo,
    lineaBaseId: lineaBaseId || null,
    asignaciones: filas.map(
      ({ actividadId, lineaMedicionId, partidaId, cantidad, importe }) => {
        if (tipo === 'medicion')
          return { actividadId, lineaMedicionId, cantidad: numero(cantidad) };
        const importeCentimos = /^(0|[1-9]\d{0,11})(\.\d{1,2})?$/.test(
          numero(importe),
        )
          ? toCents(numero(importe)).toString()
          : '';
        return {
          actividadId,
          importeCentimos,
          ...(partidaId && { partidaId, cantidad: numero(cantidad) }),
        };
      },
    ),
  });
}
