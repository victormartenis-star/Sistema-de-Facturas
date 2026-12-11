'use client';

import { useQuery } from '@tanstack/react-query';
import type { InversionPatrimonioDto } from '@erp/shared';
import { holdingApi } from '@/lib/api';
import {
  eurDeCentimos,
  filasParticipacion,
} from '@/lib/participaciones-indirectas';
import { ErrorBanner, TableSkeleton } from '@/components/ui';

/**
 * Fase 40.1: cadena de titulares de cada miembro con el % directo, el %
 * efectivo de la dominante, el % de socios externos y el importe de socios
 * externos indirectos del periodo (céntimos en BigInt, sin flotantes).
 */
export function ParticipacionesIndirectas({
  grupoId,
  hasta,
  inversiones,
}: {
  grupoId: string;
  hasta: string;
  inversiones: InversionPatrimonioDto[];
}) {
  const q = useQuery({
    queryKey: ['holding', 'participaciones', grupoId, hasta],
    queryFn: () => holdingApi.participaciones(grupoId, hasta),
    enabled: Boolean(grupoId && hasta),
    retry: false,
  });
  const filas = q.data ? filasParticipacion(q.data, inversiones) : [];

  return (
    <section className="mt-6" aria-labelledby="participaciones-titulo">
      <h2 id="participaciones-titulo" className="mb-2 text-sm font-semibold">
        Cadena de participaciones
      </h2>
      {q.isLoading && <TableSkeleton />}
      {q.isError && <ErrorBanner message={(q.error as Error).message} />}
      {q.isSuccess && filas.length === 0 && (
        <p className="text-sm text-gray-500">Sin sociedades dependientes.</p>
      )}
      {filas.length > 0 && (
        <div className="overflow-x-auto rounded-xl border bg-white shadow-sm">
          <table className="w-full text-sm">
            <thead className="bg-gray-50 text-xs uppercase text-gray-500">
              <tr>
                <th className="px-3 py-2 text-left">Sociedad</th>
                <th className="px-3 py-2 text-left">Titular</th>
                <th className="px-3 py-2 text-left">Cadena</th>
                <th className="px-3 py-2 text-right">% directo</th>
                <th className="px-3 py-2 text-right">% efectivo</th>
                <th className="px-3 py-2 text-right">% socios externos</th>
                <th className="px-3 py-2 text-right">
                  Socios externos indirectos
                </th>
              </tr>
            </thead>
            <tbody className="divide-y">
              {filas.map((f) => (
                <tr
                  key={f.companyId}
                  data-testid={`participacion-${f.companyId}`}
                >
                  <td className="px-3 py-2 font-medium">{f.nombre}</td>
                  <td className="px-3 py-2">{f.titular}</td>
                  <td className="px-3 py-2 text-xs text-gray-600">
                    {f.cadena}
                  </td>
                  <td className="px-3 py-2 text-right tabular-nums">
                    {f.directa}
                  </td>
                  <td className="px-3 py-2 text-right tabular-nums">
                    {f.efectiva}
                  </td>
                  <td className="px-3 py-2 text-right tabular-nums">
                    {f.sociosExternos}
                  </td>
                  <td className="px-3 py-2 text-right tabular-nums">
                    {f.sociosExternosIndirectosCentimos === null
                      ? '—'
                      : eurDeCentimos(f.sociosExternosIndirectosCentimos)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
