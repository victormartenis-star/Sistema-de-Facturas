'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useRef, useState } from 'react';
import type { CopaDto } from '@erp/shared';
import { analiticaObraApi, formatDate } from '@/lib/api';
import { nuevoUuid } from '@/lib/api-error';
import { eurosCentimos, pctBps } from '@/lib/importes';
import { usePermisos } from '@/lib/permisos';
import { useAvisarError, useToast } from '@/components/toast';
import {
  ErrorBanner,
  PageHeader,
  TableSkeleton,
  btnPrimaryCls,
  fieldCls,
} from '@/components/ui';

type Cifras = CopaDto['totales'];
const COLUMNAS: [keyof Cifras, string][] = [
  ['ingresosCentimos', 'Ingresos devengados'],
  ['costesCentimos', 'Costes devengados'],
  ['margenCentimos', 'Margen'],
  ['margenCajaCentimos', 'Margen en caja'],
  ['desviacionCentimos', 'Desviación'],
];

function mesAnterior(): string {
  const d = new Date();
  d.setDate(1);
  d.setMonth(d.getMonth() - 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}

function Fila({ nombre, c }: { nombre: string; c: Cifras }) {
  return (
    <>
      <td>{nombre}</td>
      {COLUMNAS.map(([k]) => (
        <td key={k} className="text-right font-mono">
          {eurosCentimos(c[k] as string)}
        </td>
      ))}
      <td className="text-right">{pctBps(c.margenBps)}</td>
    </>
  );
}

/**
 * Opción 2 · Tramo 3: cuadro ejecutivo CO-PA por obra y mes. Ingresos
 * devengados (certificado + obra no certificada periodificada), costes
 * devengados (real + periodificado), margen devengado y en caja y
 * desviación frente al vigente. El cierre del mes congela las cifras.
 */
export default function CopaPage() {
  const qc = useQueryClient();
  const { can } = usePermisos();
  const toast = useToast();
  const avisarError = useAvisarError();
  const clave = useRef(nuevoUuid());
  const [periodo, setPeriodo] = useState(mesAnterior);
  const [ejercicio, mes] = periodo.split('-').map(Number);
  const valido = !!ejercicio && !!mes;
  const copa = useQuery({
    queryKey: ['copa', ejercicio, mes],
    queryFn: () => analiticaObraApi.copa(ejercicio, mes),
    enabled: valido,
    retry: false,
  });
  const cierres = useQuery({
    queryKey: ['copa', 'cierres', ejercicio, mes],
    queryFn: () => analiticaObraApi.cierres(ejercicio, mes),
    enabled: valido,
    retry: false,
  });
  const cerrar = useMutation({
    mutationFn: () => analiticaObraApi.cerrar(ejercicio, mes, clave.current),
    onSuccess: (r) => {
      clave.current = nuevoUuid();
      toast(`CO-PA cerrado: ${r.cierres.length} obras`);
      void qc.invalidateQueries({ queryKey: ['copa'] });
    },
    onError: (e) =>
      avisarError(e, () => void qc.invalidateQueries({ queryKey: ['copa'] })),
  });
  const cerrado = (cierres.data?.cierres.length ?? 0) > 0;
  const d = copa.data;

  return (
    <div>
      <PageHeader
        title="Cuadro ejecutivo CO-PA"
        subtitle="Margen devengado y en caja por obra a fin de mes, con desviación frente al presupuesto vigente y cierre ejecutivo inmutable."
      >
        <input
          type="month"
          aria-label="Mes"
          className={fieldCls}
          value={periodo}
          onChange={(e) => setPeriodo(e.target.value)}
        />
        {can('crear', 'cierre_copa') && !cerrado && (
          <button
            type="button"
            className={btnPrimaryCls}
            disabled={!valido || cerrar.isPending || !d}
            onClick={() => cerrar.mutate()}
          >
            Cerrar CO-PA del mes
          </button>
        )}
      </PageHeader>
      {(copa.error ?? cierres.error) && (
        <ErrorBanner message={(copa.error ?? cierres.error)!.message} />
      )}
      {copa.isLoading ? (
        <TableSkeleton />
      ) : d ? (
        <section
          className="space-y-2 rounded-xl border bg-white p-3 text-sm"
          aria-label="CO-PA por obra"
        >
          <p className="text-gray-500">Corte {formatDate(d.fechaCorte)}</p>
          <table className="w-full" aria-label="Obras">
            <thead className="text-left text-xs text-gray-500">
              <tr>
                <th>Obra</th>
                {COLUMNAS.map(([k, t]) => (
                  <th key={k} className="text-right">
                    {t}
                  </th>
                ))}
                <th className="text-right">Margen %</th>
              </tr>
            </thead>
            <tbody>
              {d.obras.map((o) => (
                <tr
                  key={o.projectId}
                  aria-label={o.codigo}
                  className="border-t"
                >
                  <Fila nombre={`${o.codigo} · ${o.nombre}`} c={o} />
                </tr>
              ))}
              <tr aria-label="Total" className="border-t font-semibold">
                <Fila nombre="Total" c={d.totales} />
              </tr>
            </tbody>
          </table>
        </section>
      ) : null}
      <section
        className="mt-6 space-y-2 rounded-xl border bg-white p-3 text-sm"
        aria-label="Cierre CO-PA"
      >
        <h2 className="font-semibold">Cierre ejecutivo del mes</h2>
        {cerrado ? (
          <ul className="space-y-1">
            {cierres.data!.cierres.map((c) => (
              <li key={c.id} className="flex gap-2">
                <span>{c.codigo}</span>
                <span>Margen {eurosCentimos(c.margenCentimos)}</span>
                <span className="text-xs text-gray-500">
                  Cerrado el {formatDate(c.creadoEn.slice(0, 10))}
                </span>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-gray-500">Mes sin cerrar.</p>
        )}
      </section>
    </div>
  );
}
