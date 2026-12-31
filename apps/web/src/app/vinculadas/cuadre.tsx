'use client';

import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { TableSkeleton } from '@/components/ui';
import { holdingApi, vinculadasApi } from '@/lib/api';
import { centimosEnMoneda } from '@/lib/importes';
import { CUADRE } from '@/lib/vinculadas';
import { AvisoError, celda, cifra, SinFilas } from '../fiscal/comunes';
import { Tabla } from '../liquidez/paneles';
import { Etiqueta } from '../umbrales/comunes';
import { Selector, type Props60 } from './comunes';

export function Cuadre({ ejercicio, usuario }: Props60) {
  const [elegido, setElegido] = useState('');
  const grupos = useQuery({
    queryKey: ['fase60', 'grupos', usuario.id],
    queryFn: holdingApi.grupos,
    retry: false,
  });
  const grupoId = elegido || (grupos.data?.[0]?.id ?? '');
  const q = useQuery({
    queryKey: ['fase60', 'cuadre', usuario.id, ejercicio, grupoId],
    queryFn: () => vinculadasApi.cuadre(ejercicio, grupoId),
    enabled: !!grupoId,
    retry: false,
  });
  const sociedad = (id: string) => q.data?.sociedades.find((s) => s.id === id);
  const nombre = (id: string) => sociedad(id)?.nombre ?? '—';
  // Una sociedad ya fuera del grupo solo trae la eliminación aplicada.
  const importe = (centimos: string, id: string) =>
    centimosEnMoneda(centimos, sociedad(id)?.moneda ?? 'EUR');
  return (
    <>
      <AvisoError error={grupos.error ?? q.error} />
      {grupos.data?.length === 0 && (
        <p role="status">
          La empresa no encabeza ningún grupo de consolidación.
        </p>
      )}
      {!!grupos.data?.length && (
        <div className="max-w-sm">
          <Selector
            etiqueta="Grupo"
            valor={grupoId}
            onCambio={setElegido}
            opciones={Object.fromEntries(
              grupos.data.map((g) => [g.id, g.nombre]),
            )}
          />
        </div>
      )}
      {(grupos.isLoading || q.isLoading) && <TableSkeleton rows={4} />}
      {q.data && (
        <>
          <p className="text-sm text-slate-600">
            Compara lo que elimina la consolidación con las facturas de las
            partes vinculadas de cada sociedad. Si falta algo, suele ser una
            sociedad sin marcar como parte vinculada.
          </p>
          <Tabla
            nombre={`Cuadre de ${ejercicio}`}
            columnas={[
              'Vende y compra',
              'Ventas eliminadas',
              'Ventas vinculadas',
              'Compras eliminadas',
              'Compras vinculadas',
              'Eliminación aplicada',
              'Resultado',
            ]}
          >
            {q.data.pares.map((p) => (
              <tr
                key={`${p.vendedorId}-${p.compradorId}`}
                data-testid="par-vinculado"
              >
                <th scope="row" className={`${celda} text-left font-medium`}>
                  {nombre(p.vendedorId)}
                  <span className="block text-xs font-normal text-slate-600">
                    a {nombre(p.compradorId)}
                  </span>
                </th>
                <td className={cifra}>
                  {importe(p.eliminacion.ventasCentimos, p.vendedorId)}
                </td>
                <td className={cifra}>
                  {importe(p.vinculadas.ventasCentimos, p.vendedorId)}
                </td>
                <td className={cifra}>
                  {importe(p.eliminacion.comprasCentimos, p.compradorId)}
                </td>
                <td className={cifra}>
                  {importe(p.vinculadas.comprasCentimos, p.compradorId)}
                </td>
                <td className={cifra}>
                  {p.eliminacion.aplicadaCentimos === null
                    ? 'Sin aplicar'
                    : centimosEnMoneda(
                        p.eliminacion.aplicadaCentimos,
                        q.data.moneda,
                      )}
                </td>
                <td className={celda}>
                  <Etiqueta {...CUADRE[p.cuadra ? 'si' : 'no']} />
                  {!p.cuadra && (
                    <span className="block text-xs whitespace-nowrap text-slate-600">
                      Ventas {importe(p.diferenciaVentasCentimos, p.vendedorId)}
                      , compras{' '}
                      {importe(p.diferenciaComprasCentimos, p.compradorId)}
                    </span>
                  )}
                </td>
              </tr>
            ))}
            {q.data.pares.length === 0 && (
              <SinFilas
                columnas={7}
                texto="No hay operaciones entre las sociedades del grupo."
              />
            )}
          </Tabla>
        </>
      )}
    </>
  );
}
