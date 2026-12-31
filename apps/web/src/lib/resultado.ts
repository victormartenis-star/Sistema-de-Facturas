import { cuentaAjustable, toCents, type AsientoDto } from '@erp/shared';
import type {
  AjusteEbitdaDto,
  AlertasCierreDto,
  DocumentoDevengoDto,
  EbitdaDto,
  ParametrosDevengoDto,
} from '@erp/shared';
import { eurosATextoCentimos, eurosCentimos } from './importes';

export const CONCEPTOS: Record<
  DocumentoDevengoDto['lineas'][number]['concepto'] | 'amortizacion',
  string
> = {
  amortizacion: 'Amortización',
  seguros: 'Seguros',
  pagas_extra: 'Pagas extra',
  impuesto: 'Impuesto sobre beneficios',
};
export const ESTADOS_AJUSTE: Record<AjusteEbitdaDto['estado'], string> = {
  propuesta: 'Propuesta',
  aprobada: 'Aprobada',
  rechazada: 'Rechazada',
  revertida: 'Revertida',
};
export const ESTADOS_DEVENGO: Record<DocumentoDevengoDto['estado'], string> = {
  borrador: 'Borrador',
  aprobada: 'Aprobado',
  anulada: 'Anulado',
};
export const SEVERIDADES: Record<
  AlertasCierreDto['alertas'][number]['severidad'],
  { texto: string; clase: string }
> = {
  critica: { texto: 'Crítica', clase: 'bg-red-100 text-red-800' },
  aviso: { texto: 'Aviso', clase: 'bg-amber-100 text-amber-800' },
  info: { texto: 'Información', clase: 'bg-slate-100 text-slate-700' },
};

/** Filas del puente, en orden. Cada una suma a la anterior hasta el total. */
export const PUENTE: readonly [
  Exclude<keyof EbitdaDto['delMes'], 'cuentasNoRecurrentes' | 'calidad'>,
  string,
  boolean?,
][] = [
  ['resultadoExplotacionCentimos', 'Resultado de explotación'],
  ['amortizacionCentimos', '+ Amortización'],
  ['ebitdaCentimos', 'EBITDA', true],
  ['deteriorosCentimos', '+ Deterioros netos'],
  ['cuentasNoRecurrentesCentimos', '± Cuentas no recurrentes'],
  ['ajustesCentimos', '± Ajustes aprobados'],
  ['ebitdaRecurrenteCentimos', 'EBITDA recurrente', true],
];

/** "0" es un importe válido: hay convenios con las pagas prorrateadas. */
export const importeOCero = (texto: string) =>
  /^0+(,0{1,2})?$/.test(texto.trim()) ? '0' : eurosATextoCentimos(texto);

/** Apuntes que la API admite ajustar. Esta vuelve a comprobarlos al proponer. */
export function apuntesAjustables(asientos: readonly AsientoDto[]) {
  return asientos
    .filter(
      (a) =>
        a.estado === 'contabilizado' &&
        !a.anulaAId &&
        a.origen !== 'regularizacion_ejercicio' &&
        a.origen !== 'cierre_ejercicio',
    )
    .flatMap((a) =>
      a.lineas.flatMap((l, i) => {
        if (!cuentaAjustable(l.cuenta)) return [];
        const neto = toCents(l.debe) - toCents(l.haber);
        const importe = eurosCentimos(String(neto < 0n ? -neto : neto));
        return [
          {
            id: l.id,
            texto: `Asiento ${a.numero}, línea ${i + 1} · ${l.cuenta} · ${neto < 0n ? 'haber' : 'debe'} ${importe} · ${l.concepto || a.concepto}`,
          },
        ];
      }),
    );
}

/** Por qué esta persona no puede aprobar. La API lo exige igualmente. */
export function bloqueoAprobacion(
  d: Pick<DocumentoDevengoDto, 'preparadoPor'> & {
    lineas: readonly Pick<DocumentoDevengoDto['lineas'][number], 'concepto'>[];
  },
  parametros: Pick<ParametrosDevengoDto, 'actualizadoPor'> | null | undefined,
  usuarioId: string,
): string | null {
  if (d.preparadoPor === usuarioId)
    return 'Los preparaste tú: los aprueba otra persona';
  if (
    parametros?.actualizadoPor === usuarioId &&
    d.lineas.some((l) => l.concepto !== 'seguros')
  )
    return 'Fijaste los parámetros: los aprueba otra persona';
  return null;
}
