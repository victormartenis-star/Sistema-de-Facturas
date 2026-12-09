'use client';

import { useQuery } from '@tanstack/react-query';
import { analiticaObraApi } from '@/lib/api';
import { eurosCentimos, pctBps } from '@/lib/importes';
import { ErrorBanner, TableSkeleton } from '@/components/ui';

const NIVEL_CLS: Record<string, string> = {
  sin_presupuesto: 'text-gray-500',
  ok: 'text-emerald-700',
  aviso: 'text-amber-700',
  critico: 'text-red-700 font-semibold',
};

/**
 * Opción 2 · Tramo 3: desglose del control por capítulo (vigente,
 * comprometido, real, periodificado y desviación). El coste de cada fase se
 * reparte entre sus capítulos; lo que no tiene fase y las subcontratas van a
 * «Sin capítulo». Los totales cuadran con las cifras del control.
 */
export function PanelDesgloseCapitulos({
  projectId,
  ejercicio,
  mes,
}: {
  projectId: string;
  ejercicio?: number;
  mes?: number;
}) {
  const desglose = useQuery({
    queryKey: ['control-obra', 'capitulos', projectId, ejercicio, mes],
    queryFn: () => analiticaObraApi.desglose(projectId, ejercicio, mes),
    retry: false,
  });
  const d = desglose.data;
  const filas = d ? [...d.capitulos, { ...d.totales, total: true }] : [];
  return (
    <section
      className="mt-6 space-y-3 rounded-xl border bg-white p-3 text-sm"
      aria-label="Desglose por capítulo"
    >
      <h2 className="font-semibold">Desglose por capítulo</h2>
      {desglose.isLoading && <TableSkeleton rows={3} />}
      {desglose.error && <ErrorBanner message={desglose.error.message} />}
      {d && (
        <table className="w-full" aria-label="Capítulos">
          <thead className="text-left text-xs text-gray-500">
            <tr>
              <th>Capítulo</th>
              <th className="text-right">Vigente</th>
              <th className="text-right">Comprometido</th>
              <th className="text-right">Coste real</th>
              <th className="text-right">Periodificado</th>
              <th className="text-right">Desviación</th>
              <th className="text-right">Consumo</th>
            </tr>
          </thead>
          <tbody>
            {filas.map((f) => {
              const esTotal = 'total' in f;
              const nombre = esTotal ? 'Total' : (f.capitulo ?? 'Sin capítulo');
              return (
                <tr
                  key={nombre}
                  aria-label={nombre}
                  className={`border-t ${esTotal ? 'font-semibold' : ''}`}
                >
                  <td>{nombre}</td>
                  <td className="text-right font-mono">
                    {eurosCentimos(f.vigenteCentimos)}
                  </td>
                  <td className="text-right font-mono">
                    {eurosCentimos(f.comprometidoCentimos)}
                  </td>
                  <td className="text-right font-mono">
                    {eurosCentimos(f.costeRealCentimos)}
                  </td>
                  <td className="text-right font-mono">
                    {eurosCentimos(f.periodificadoCentimos)}
                  </td>
                  <td className="text-right font-mono">
                    {eurosCentimos(f.desviacionCentimos)} (
                    {pctBps(f.desviacionBps)})
                  </td>
                  <td className={`text-right ${NIVEL_CLS[f.nivel]}`}>
                    {pctBps(f.consumoBps)}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}
    </section>
  );
}
