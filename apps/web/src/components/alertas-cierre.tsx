'use client';

import { useQuery } from '@tanstack/react-query';
import { OBJETIVO_DIAS_CIERRE, TAREAS_CIERRE } from '@erp/shared';
import { resultadoApi } from '@/lib/api';
import { refSoporte } from '@/lib/api-error';
import { textoDeError } from '@/lib/errores';
import { SEVERIDADES } from '@/lib/resultado';

const etiqueta = (codigo: string) =>
  TAREAS_CIERRE.find((t) => t.codigo === codigo)?.etiqueta ?? codigo;

/** Alertas del mes y días hasta su cierre. Se calculan al consultar. */
export function AlertasCierre({
  ejercicio,
  mes,
}: {
  ejercicio: number;
  mes: number;
}) {
  const alertas = useQuery({
    queryKey: ['cierre', 'alertas', ejercicio, mes],
    queryFn: () => resultadoApi.alertas(ejercicio, mes),
    retry: false,
  });
  const metricas = useQuery({
    queryKey: ['cierre', 'metricas', ejercicio],
    queryFn: () => resultadoApi.metricas(ejercicio),
    retry: false,
  });
  const m = metricas.data?.meses.find((x) => x.mes === mes);
  const error = alertas.error ?? metricas.error;
  return (
    <section
      aria-label="Alertas del cierre"
      className="mb-4 space-y-2 rounded-xl border border-gray-200 bg-white p-3 text-sm"
    >
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="font-semibold">Alertas del cierre</h2>
        {m && (
          <p className="text-xs text-gray-600">
            {m.diasLaborables === null
              ? 'Mes sin cerrar'
              : `Cerrado en ${m.diasLaborables} días laborables`}{' '}
            · objetivo {OBJETIVO_DIAS_CIERRE}
            {m.reaperturas > 0 && ` · ${m.reaperturas} reapertura(s)`}
          </p>
        )}
      </div>
      {error && (
        <p role="alert" className="text-red-700">
          {textoDeError(error)} {refSoporte(error)}
        </p>
      )}
      {alertas.data?.alertas.map((a) => (
        <p key={a.codigo} data-testid={`alerta-${a.codigo}`}>
          <span
            className={`mr-2 rounded px-1.5 py-0.5 text-xs ${SEVERIDADES[a.severidad].clase}`}
          >
            {SEVERIDADES[a.severidad].texto}
          </span>
          {a.detalle}
          {a.tareas.length > 0 && (
            <span className="text-gray-500">
              : {a.tareas.map(etiqueta).join(', ')}
            </span>
          )}
        </p>
      ))}
      {alertas.data?.alertas.length === 0 && (
        <p className="text-gray-500">Sin alertas en este mes.</p>
      )}
    </section>
  );
}
