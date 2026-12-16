'use client';

import { NOMBRE_UMBRAL } from '@erp/shared';
import { TableSkeleton } from '@/components/ui';
import {
  NOMBRE_MAGNITUD,
  semaforoUmbral,
  textoMagnitud,
  textoVigencia,
} from '@/lib/cumplimiento-legal';
import { AvisoError, celda, SinFilas } from '../fiscal/comunes';
import { Tabla } from '../liquidez/paneles';
import { Etiqueta, useSituacion, type Props63 } from './comunes';

/** Cada umbral con la cifra que lo decide, su previsión y su consecuencia. */
export function Situacion(p: Props63) {
  const q = useSituacion(p);
  return (
    <>
      <AvisoError error={q.error} />
      {q.isLoading && <TableSkeleton rows={5} />}
      {q.data && (
        <Tabla
          nombre={`Umbrales de ${p.ejercicio}`}
          columnas={[
            'Umbral',
            'Semáforo',
            'Cifra, límite y previsión',
            'Hoy',
            'Previsto',
            'Cruce estimado',
            'Consecuencia',
          ]}
        >
          {q.data.umbrales.map((u) => (
            <tr key={u.codigo} data-testid={`umbral-${u.codigo}`}>
              <th scope="row" className={`${celda} text-left font-medium`}>
                {NOMBRE_UMBRAL[u.codigo]}
                <span className="block text-xs font-normal text-slate-600">
                  Mide {u.ejercicioMedido}
                </span>
              </th>
              <td className={celda}>
                <Etiqueta {...semaforoUmbral(u)} />
              </td>
              <td className={celda}>
                {u.limites.length === 0 && 'Depende de una fecha'}
                {u.limites.map((l) => (
                  <p key={l.magnitud}>
                    {NOMBRE_MAGNITUD[l.magnitud]}:{' '}
                    {textoMagnitud(l.magnitud, l.valor)} de{' '}
                    {textoMagnitud(l.magnitud, l.limite)}
                    {l.proyectado !== l.valor &&
                      ` · previsto ${textoMagnitud(l.magnitud, l.proyectado)}`}
                  </p>
                ))}
              </td>
              <td className={`${celda} whitespace-nowrap`}>
                {textoVigencia(u.vigente)}
              </td>
              <td className={`${celda} whitespace-nowrap`}>
                {textoVigencia(u.vigentePrevisto)}
              </td>
              <td className={`${celda} whitespace-nowrap`}>
                {u.fechaCruce ?? '—'}
              </td>
              <td className={celda}>
                {u.consecuencia}
                <span className="block text-xs text-slate-600">{u.norma}</span>
              </td>
            </tr>
          ))}
          {q.data.umbrales.length === 0 && (
            <SinFilas
              columnas={7}
              texto="Sin límites cargados en el ejercicio: añádelos en «Límites»."
            />
          )}
        </Tabla>
      )}
      {q.data && q.data.sinCatalogo.length > 0 && (
        <p className="text-sm text-slate-600">
          Sin límites cargados:{' '}
          {q.data.sinCatalogo.map((c) => NOMBRE_UMBRAL[c]).join(', ')}.
        </p>
      )}
    </>
  );
}
