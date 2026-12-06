'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  cotejoRecepcionesDtoSchema,
  fromCents,
  scaledToNumeric,
} from '@erp/shared';
import { formatEur, invoicesApi } from '@/lib/api';
import { useClaveIntento } from '@/lib/clave-intento';
import { usePermisos } from '@/lib/permisos';
import { useAvisarError, useToast } from '@/components/toast';
import { ErrorBanner, btnPrimaryCls } from '@/components/ui';

export function CotejoRecepciones({
  facturaId,
  borrador,
  alAprobar,
  ocupado = false,
}: {
  facturaId: string;
  borrador: boolean;
  alAprobar?: () => void;
  ocupado?: boolean;
}) {
  const qc = useQueryClient();
  const { can } = usePermisos();
  const toast = useToast();
  const avisarError = useAvisarError();
  const clave = useClaveIntento(true);
  const consulta = useQuery({
    queryKey: ['invoices', 'cotejo-recepciones', facturaId],
    queryFn: () => invoicesApi.cotejoRecepciones(facturaId),
  });
  const aprobar = useMutation({
    mutationFn: async () => {
      const datos = consulta.data;
      if (
        !can('cambiarEstado', 'factura') ||
        !borrador ||
        !datos ||
        datos.bloqueada ||
        datos.aplicado ||
        ocupado
      )
        return false;
      if (datos.lineas.length) {
        if (
          !cotejoRecepcionesDtoSchema.shape.version.safeParse(datos.version)
            .success
        )
          return false;
        await invoicesApi.aprobarCotejoRecepciones(
          facturaId,
          datos.version,
          clave.actual(),
        );
      } else {
        await invoicesApi.approve(facturaId);
      }
      return true;
    },
    onSuccess: (aprobada) => {
      if (!aprobada) return;
      clave.renovar();
      toast('Factura aprobada');
      for (const prefijo of [
        'invoices',
        'compras',
        'economics',
        'cost-control',
        'wip',
      ]) {
        void qc.invalidateQueries({ queryKey: [prefijo] });
      }
      alAprobar?.();
    },
    onError: (e) => {
      avisarError(e, () => {
        void consulta.refetch();
      });
      void consulta.refetch();
    },
  });
  const datos = consulta.data;
  if (consulta.isError) return <ErrorBanner message={consulta.error.message} />;
  if (!datos) return <p className="text-sm text-gray-600">Cargando cotejo…</p>;
  if (!borrador && datos.lineas.length === 0) return null;

  const puedeAprobar =
    borrador &&
    !datos.aplicado &&
    !datos.bloqueada &&
    can('cambiarEstado', 'factura') &&
    (!datos.lineas.length ||
      cotejoRecepcionesDtoSchema.shape.version.safeParse(datos.version)
        .success);
  const importe = (centimos: string) => formatEur(fromCents(BigInt(centimos)));
  const unidades = (milesimas: string) => scaledToNumeric(BigInt(milesimas), 3);

  return (
    <section
      aria-label="Cotejo a tres bandas"
      className="mt-3 space-y-2 rounded-lg border p-3 text-sm"
    >
      <h3 className="font-semibold">Cotejo a tres bandas</h3>
      <p
        role="status"
        className={datos.bloqueada ? 'text-red-700' : 'text-gray-700'}
      >
        {datos.bloqueada
          ? 'Factura bloqueada en borrador'
          : datos.aplicado
            ? 'Cotejo aplicado'
            : borrador
              ? 'Disponible para aprobación'
              : 'Cotejo histórico'}
      </p>
      {datos.motivos.length > 0 && (
        <ul className="list-disc pl-5 text-red-700">
          {datos.motivos.map((m, i) => (
            <li key={i}>{m.detalle}</li>
          ))}
        </ul>
      )}
      {datos.lineas.length > 0 && (
        <>
          <div className="overflow-x-auto">
            <table className="w-full text-left tabular-nums">
              <thead className="bg-gray-50 text-xs">
                <tr>
                  <th scope="col" className="p-2">
                    Pedido
                  </th>
                  <th scope="col" className="p-2">
                    Recepción respaldada
                  </th>
                  <th scope="col" className="p-2">
                    Factura
                  </th>
                  <th scope="col" className="p-2">
                    Diferencia
                  </th>
                  <th scope="col" className="p-2">
                    Coste directo / WIP
                  </th>
                </tr>
              </thead>
              <tbody>
                {datos.lineas.map((l) => (
                  <tr key={l.lineaFacturaId} className="border-t align-top">
                    <td className="p-2">
                      {unidades(l.cantidadPedidaMilesimas)} ×{' '}
                      {l.precioUnitarioPedido} €
                    </td>
                    <td className="p-2">
                      {importe(l.recibidoCentimos)} en {l.imputaciones.length}{' '}
                      {l.imputaciones.length === 1
                        ? 'recepción'
                        : 'recepciones'}
                      {l.sinRecepcionMilesimas !== '0' && (
                        <p className="text-red-700">
                          Sin recibir: {unidades(l.sinRecepcionMilesimas)}
                        </p>
                      )}
                    </td>
                    <td className="p-2">
                      {unidades(l.cantidadFacturadaMilesimas)} ×{' '}
                      {l.precioUnitarioFacturado} €<br />
                      {importe(l.facturaCentimos)}
                    </td>
                    <td className="p-2">{importe(l.diferenciaCentimos)}</td>
                    <td className="p-2">
                      {datos.bloqueada
                        ? 'Sin impacto'
                        : importe(l.costeDirectoCentimos)}
                      <p className="text-xs text-gray-600">
                        Material a imputar al consumo:{' '}
                        {importe(l.valorStockCentimos)}
                      </p>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {borrador && !datos.bloqueada && (
            <p className="text-xs text-gray-700">
              El coste directo se aplicará al aprobar.
            </p>
          )}
        </>
      )}
      {puedeAprobar && (
        <button
          type="button"
          className={btnPrimaryCls}
          disabled={aprobar.isPending || consulta.isFetching || ocupado}
          onClick={() => {
            if (
              !can('cambiarEstado', 'factura') ||
              !puedeAprobar ||
              aprobar.isPending ||
              consulta.isFetching ||
              ocupado
            )
              return;
            aprobar.mutate();
          }}
        >
          {datos.lineas.length ? 'Aprobar cotejo y factura' : 'Aprobar factura'}
        </button>
      )}
    </section>
  );
}
