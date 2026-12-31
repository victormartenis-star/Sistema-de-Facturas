'use client';

import { useQuery } from '@tanstack/react-query';
import { sociedadesApi } from '@/lib/api';
import { importeFiscal, resumenReferencias } from '@/lib/fiscal';
import { SEVERIDADES } from '@/lib/resultado';
import { AvisoError, celda, cifra, Estado } from '../fiscal/comunes';
import { Tabla } from '../liquidez/paneles';

/** Los tres 202 y el 200 del ejercicio, con sus plazos y sus alertas. */
export function EstadoYAvisos({
  ejercicio,
  usuarioId,
}: {
  ejercicio: number;
  usuarioId: string;
}) {
  const q = useQuery({
    queryKey: ['sociedades', 'estado', usuarioId, ejercicio],
    queryFn: () => sociedadesApi.estado(ejercicio),
    retry: false,
  });
  return (
    <section aria-label="Estado y avisos" className="space-y-3">
      <AvisoError error={q.error} />
      <div className="space-y-2 rounded-2xl border border-slate-200 bg-white p-4 text-sm shadow-sm">
        <h2 className="font-semibold">Avisos del impuesto</h2>
        {q.data?.alertas.map((a) => (
          <p key={a.codigo} data-testid={`alerta-${a.codigo}`}>
            <span
              className={`mr-2 rounded px-1.5 py-0.5 text-xs ${SEVERIDADES[a.severidad].clase}`}
            >
              {SEVERIDADES[a.severidad].texto}
            </span>
            {a.detalle}
            {a.referencias.length > 0 && (
              <span className="text-slate-600">: {resumenReferencias(a)}</span>
            )}
          </p>
        ))}
        {q.data?.alertas.length === 0 && (
          <p className="text-slate-600">Sin avisos en este ejercicio.</p>
        )}
      </div>
      {q.data && q.data.modelos.length > 0 && (
        <Tabla
          nombre="Modelos del ejercicio"
          columnas={['Modelo', 'Límite', 'Estado', 'Importe', 'Pago']}
        >
          {q.data.modelos.map((m) => (
            <tr key={`${m.modelo}|${m.periodo}`}>
              <th scope="row" className={`${celda} text-left font-medium`}>
                {m.modelo} · {m.periodo}
              </th>
              <td className={`${celda} whitespace-nowrap`}>
                {m.limite ?? 'Sin fecha'}
                {m.estado !== 'presentado' &&
                  m.diasRestantes !== null &&
                  ` (${m.diasRestantes < 0 ? 'vencido' : `${m.diasRestantes} días`})`}
              </td>
              <td className={celda}>
                <Estado estado={m.estado} />
                {m.desfasado && ' desfasado'}
              </td>
              <td className={cifra}>{importeFiscal(m.importeCentimos)}</td>
              <td className={celda}>{m.pagado ? 'Contabilizado' : '—'}</td>
            </tr>
          ))}
        </Tabla>
      )}
    </section>
  );
}
