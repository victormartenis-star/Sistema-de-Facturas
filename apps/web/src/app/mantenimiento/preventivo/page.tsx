'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useMemo, useState } from 'react';
import {
  MANT_TAREA_TIPO_LABELS,
  addDays,
  addMonths,
  todayIso,
  type MantCalendarioItemDto,
  type MantVencimientoEstado,
} from '@erp/shared';
import { mantenimientoApi } from '@/lib/api';
import { useToast } from '@/components/toast';
import { IconCalendar } from '@/components/icons';
import {
  EmptyState,
  ErrorBanner,
  PageHeader,
  TableSkeleton,
  btnPrimaryCls,
  selectCls,
} from '@/components/ui';

const errText = (e: unknown) =>
  e instanceof Error ? e.message : 'Error inesperado';

const VENCIMIENTO: Record<
  MantVencimientoEstado,
  { label: string; cls: string }
> = {
  vencida: { label: 'Vencida', cls: 'bg-red-100 text-red-800' },
  proxima: { label: 'Próxima', cls: 'bg-amber-100 text-amber-800' },
  al_dia: { label: 'Al día', cls: 'bg-emerald-100 text-emerald-800' },
};

const MESES = new Intl.DateTimeFormat('es-ES', {
  month: 'long',
  year: 'numeric',
  timeZone: 'UTC',
});

export default function PreventivoPage() {
  const qc = useQueryClient();
  const toast = useToast();
  const hoy = todayIso();
  const [dias, setDias] = useState('30');

  const vencimientos = useQuery({
    queryKey: ['mant-tareas', 'vencimientos'],
    queryFn: () => mantenimientoApi.tareas(),
  });
  const calendario = useQuery({
    queryKey: ['mant-tareas', 'calendario', hoy],
    queryFn: () =>
      mantenimientoApi.calendario(hoy, addDays(addMonths(hoy, 12), -1)),
  });
  const generar = useMutation({
    mutationFn: () =>
      mantenimientoApi.generarOrdenes(addDays(hoy, Number(dias))),
    onSuccess: (r) => {
      toast(
        `${r.generadas} órdenes preventivas abiertas` +
          (r.yaAbiertas ? ` · ${r.yaAbiertas} ya tenían OT` : ''),
      );
      qc.invalidateQueries({ queryKey: ['mant-tareas'] });
      qc.invalidateQueries({ queryKey: ['mant-ordenes'] });
    },
    onError: (e) => toast(errText(e), 'error'),
  });

  const porMes = useMemo(() => {
    const grupos = new Map<string, MantCalendarioItemDto[]>();
    for (const item of calendario.data ?? []) {
      const mes = item.fecha.slice(0, 7);
      grupos.set(mes, [...(grupos.get(mes) ?? []), item]);
    }
    return [...grupos.entries()];
  }, [calendario.data]);

  const tareas = vencimientos.data ?? [];

  return (
    <div>
      <PageHeader
        title="Plan preventivo y revisiones reglamentarias"
        subtitle="Calendario anual por edificio; las tareas que vencen se convierten en órdenes de trabajo"
        count={tareas.length}
      >
        <select
          className={selectCls}
          value={dias}
          onChange={(e) => setDias(e.target.value)}
        >
          <option value="7">Próximos 7 días</option>
          <option value="30">Próximos 30 días</option>
          <option value="60">Próximos 60 días</option>
        </select>
        <button
          type="button"
          className={btnPrimaryCls}
          disabled={generar.isPending}
          onClick={() => generar.mutate()}
        >
          Generar órdenes
        </button>
      </PageHeader>

      <div className="space-y-8">
        <section>
          <h2 className="mb-2 text-sm font-semibold">Tareas del plan</h2>
          {vencimientos.isError && (
            <ErrorBanner message={errText(vencimientos.error)} />
          )}
          {vencimientos.isLoading && <TableSkeleton rows={3} />}
          {!vencimientos.isLoading && tareas.length === 0 && (
            <EmptyState
              icon={<IconCalendar size={26} />}
              title="Sin plan preventivo"
            >
              <p className="mx-auto max-w-md text-sm text-gray-500">
                Inventaría las instalaciones de un edificio y pulsa «Generar
                plan reglamentario» en la pestaña de edificios.
              </p>
            </EmptyState>
          )}
          {tareas.length > 0 && (
            <div className="overflow-x-auto rounded-2xl border border-gray-200 bg-white shadow-sm">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b border-gray-200 bg-gray-50/60 text-left text-xs tracking-wide text-gray-500 uppercase">
                    <th className="px-4 py-2.5 font-medium">Tarea</th>
                    <th className="px-4 py-2.5 font-medium">Edificio</th>
                    <th className="px-4 py-2.5 font-medium">Cada</th>
                    <th className="px-4 py-2.5 font-medium">Próxima</th>
                    <th className="px-4 py-2.5 font-medium">Responsable</th>
                    <th className="px-4 py-2.5 font-medium">Estado</th>
                  </tr>
                </thead>
                <tbody>
                  {tareas.map((t) => {
                    const v = VENCIMIENTO[t.estadoVencimiento];
                    return (
                      <tr
                        key={t.id}
                        className="border-b border-gray-100 last:border-0"
                      >
                        <td className="px-4 py-2.5">
                          <div className="font-medium">{t.nombre}</div>
                          <div className="text-xs text-gray-400">
                            {MANT_TAREA_TIPO_LABELS[t.tipo]}
                            {t.normativa && ` · ${t.normativa}`}
                          </div>
                        </td>
                        <td className="px-4 py-2.5 text-xs">
                          {t.edificioNombre}
                          {t.instalacionDescripcion && (
                            <div className="text-gray-400">
                              {t.instalacionDescripcion}
                            </div>
                          )}
                        </td>
                        <td className="px-4 py-2.5 text-xs tabular-nums">
                          {t.periodicidadMeses} meses
                        </td>
                        <td className="px-4 py-2.5 text-xs tabular-nums">
                          {t.proximaFecha}
                          {t.ultimaRealizacion && (
                            <div className="text-gray-400">
                              última {t.ultimaRealizacion}
                            </div>
                          )}
                        </td>
                        <td className="px-4 py-2.5 text-xs">
                          {t.responsable === 'propio'
                            ? 'Equipo propio'
                            : (t.proveedorNombre ?? 'Subcontrata sin asignar')}
                        </td>
                        <td className="px-4 py-2.5 text-xs">
                          <span className={`rounded-full px-2 py-0.5 ${v.cls}`}>
                            {v.label}
                          </span>
                          {t.ordenAbiertaId && (
                            <div className="mt-1 text-gray-500">OT abierta</div>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </section>

        <section>
          <h2 className="mb-2 text-sm font-semibold">
            Calendario de los próximos 12 meses
          </h2>
          {calendario.isError && (
            <ErrorBanner message={errText(calendario.error)} />
          )}
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {porMes.map(([mes, items]) => (
              <div
                key={mes}
                className="rounded-2xl border border-gray-200 bg-white p-3 shadow-sm"
              >
                <h3 className="mb-1 text-xs font-semibold text-gray-600 capitalize">
                  {MESES.format(new Date(`${mes}-01T00:00:00Z`))} ·{' '}
                  {items.length}
                </h3>
                <ul className="space-y-0.5 text-xs">
                  {items.map((i) => (
                    <li key={`${i.tareaId}-${i.fecha}`} className="flex gap-2">
                      <span className="w-6 text-gray-400 tabular-nums">
                        {i.fecha.slice(8)}
                      </span>
                      <span className="flex-1 truncate" title={i.tareaNombre}>
                        {i.tareaNombre}
                      </span>
                      <span className="truncate text-gray-400">
                        {i.edificioNombre}
                      </span>
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </div>
        </section>
      </div>
    </div>
  );
}
