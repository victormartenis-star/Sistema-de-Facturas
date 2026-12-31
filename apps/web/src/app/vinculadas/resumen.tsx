'use client';

import { useQuery } from '@tanstack/react-query';
import { Fragment } from 'react';
import { NOMBRE_OPERACION_VINCULADA } from '@erp/shared';
import { TableSkeleton } from '@/components/ui';
import { vinculadasApi } from '@/lib/api';
import { importeFiscal } from '@/lib/fiscal';
import {
  NOMBRE_PARTE,
  textoAvisoVinculadas,
  textoSaldo,
} from '@/lib/vinculadas';
import { AvisoError, celda, cifra, SinFilas } from '../fiscal/comunes';
import { Tabla } from '../liquidez/paneles';
import type { Props60 } from './comunes';

export function Resumen({ ejercicio, usuario }: Props60) {
  const q = useQuery({
    queryKey: ['fase60', 'resumen', usuario.id, ejercicio],
    queryFn: () => vinculadasApi.resumen(ejercicio),
    retry: false,
  });
  if (q.isLoading) return <TableSkeleton rows={4} />;
  if (!q.data) return <AvisoError error={q.error} />;
  const r = q.data;
  const nombre = (id: string) =>
    r.partes.find((p) => p.id === id)?.nombre ?? '—';
  return (
    <>
      <section
        aria-label="Avisos"
        className="space-y-2 rounded-2xl border border-slate-200 bg-white p-4 text-sm shadow-sm"
      >
        <h2 className="font-semibold">Avisos a {r.corte}</h2>
        {r.avisos.map((a, i) => (
          <p key={i} data-testid={`aviso-${a.codigo}`}>
            {textoAvisoVinculadas(a, nombre)}
          </p>
        ))}
        {r.avisos.length === 0 && <p className="text-slate-600">Sin avisos.</p>}
      </section>
      <Tabla
        nombre={`Operaciones por persona de ${ejercicio}`}
        columnas={[
          'Persona y tipo',
          'Documentos',
          'Ingresos',
          'Pagos',
          'Total',
        ]}
      >
        {r.partes.map((p) => (
          <Fragment key={p.id}>
            <tr className="bg-slate-50" data-testid="total-parte">
              <th
                scope="row"
                colSpan={4}
                className={`${celda} text-left font-medium`}
              >
                {p.nombre}
                <span className="block text-xs font-normal text-slate-600">
                  {NOMBRE_PARTE[p.tipo]}
                  {p.nif && ` · ${p.nif}`}
                </span>
              </th>
              <td className={`${cifra} font-medium`}>
                {importeFiscal(p.totalCentimos)}
              </td>
            </tr>
            {p.operaciones.map((o) => (
              <tr key={o.tipo}>
                <td className={`${celda} pl-6`}>
                  {NOMBRE_OPERACION_VINCULADA[o.tipo]}
                </td>
                <td className={cifra}>{o.operaciones}</td>
                <td className={cifra}>{importeFiscal(o.ingresosCentimos)}</td>
                <td className={cifra}>{importeFiscal(o.pagosCentimos)}</td>
                <td className={cifra}>{importeFiscal(o.totalCentimos)}</td>
              </tr>
            ))}
          </Fragment>
        ))}
        {r.partes.length === 0 && (
          <SinFilas
            columnas={5}
            texto="No hay partes vinculadas. Añádelas en «Partes y cuentas»."
          />
        )}
      </Tabla>
      <p className="text-sm text-slate-600">
        Los ingresos y los pagos se suman, no se compensan.
      </p>
      <Tabla
        nombre={`Saldos a ${r.corte}`}
        columnas={['Cuenta', 'Parte vinculada', 'Saldo']}
      >
        {r.saldos.map((s) => (
          <tr key={s.cuenta}>
            <th scope="row" className={`${celda} text-left font-medium`}>
              {s.cuenta} {s.nombre}
            </th>
            <td className={celda}>
              {s.parteId ? nombre(s.parteId) : 'Sin asignar'}
            </td>
            <td className={cifra}>{textoSaldo(s.saldoCentimos)}</td>
          </tr>
        ))}
        {r.saldos.length === 0 && (
          <SinFilas columnas={3} texto="No hay saldos con partes vinculadas." />
        )}
      </Tabla>
    </>
  );
}
