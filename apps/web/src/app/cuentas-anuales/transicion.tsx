'use client';

import { useQuery } from '@tanstack/react-query';
import { TableSkeleton } from '@/components/ui';
import { cuentasAnualesApi } from '@/lib/api';
import { PUNTOS_TRANSICION } from '@/lib/cuentas-auditoria';
import { AvisoError, formCls } from '../fiscal/comunes';
import { Etiqueta } from '../umbrales/comunes';
import type { Props64 } from './comunes';

const cumple = (v: boolean | null) =>
  v === null
    ? { texto: 'Sin medir', clase: 'bg-slate-100 text-slate-700' }
    : v
      ? { texto: 'Cumple', clase: 'bg-emerald-100 text-emerald-800' }
      : { texto: 'No cumple', clase: 'bg-red-100 text-red-800' };

export function Transicion({ ejercicio, usuario }: Props64) {
  const q = useQuery({
    queryKey: ['fase64', 'transicion', usuario.id, ejercicio],
    queryFn: () => cuentasAnualesApi.transicion(ejercicio),
    retry: false,
  });
  return (
    <>
      <AvisoError error={q.error} />
      {q.isLoading && <TableSkeleton rows={5} />}
      {q.data && (
        <section aria-label="Condiciones" className={formCls}>
          <h2 className="font-semibold">
            {q.data.listo
              ? `El ERP puede ser el libro oficial en ${ejercicio}`
              : `Qué falta para que el ERP sea el libro oficial en ${ejercicio}`}
          </h2>
          <ul className="space-y-1">
            {q.data.puntos.map((x) => {
              const { texto, clase } = cumple(x.cumple);
              return (
                <li key={x.codigo} data-testid={`punto-${x.codigo}`}>
                  <Etiqueta texto={texto} clase={`mr-2 ${clase}`} />
                  {PUNTOS_TRANSICION[x.codigo] ?? x.codigo}
                </li>
              );
            })}
          </ul>
        </section>
      )}
    </>
  );
}
