'use client';

import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { riesgoClientesApi as api } from '@/lib/api';
import { centimos68, importe68, pb68 } from '@/lib/comercial';
import { Campo } from '../cuentas-anuales/comunes';
import { AvisoError } from '../fiscal/comunes';
import { Seccion } from '../personal/comunes';
import { ESTADO_LIMITE, Tabla } from './comunes';

const FACTORES: Record<string, string> = {
  retraso: 'Retraso medio',
  vencido: 'Deuda vencida',
  incidencias: 'Incidencias',
  antiguedad: 'Antigüedad',
  tamano: 'Volumen',
};

/** Ficha de riesgo de un cliente, con la simulación de una operación nueva. */
export function FichaRiesgo({
  clienteId,
  fecha,
  clave,
}: {
  clienteId: string;
  fecha: string;
  clave: (...partes: unknown[]) => unknown[];
}) {
  const [texto, setTexto] = useState('');
  const importe = texto === '' ? undefined : centimos68(texto);
  const ficha = useQuery({
    queryKey: clave('ficha', clienteId, fecha, importe),
    queryFn: () => api.riesgo(clienteId, { fecha, importe }),
    enabled: importe !== null,
    retry: false,
  });
  const f = ficha.data;
  return (
    <Seccion titulo="Ficha de riesgo del cliente">
      <AvisoError error={ficha.error} />
      <div className="max-w-xs">
        <Campo
          etiqueta="Simular una operación nueva (€)"
          valor={texto}
          onCambio={setTexto}
          placeholder="Oferta, pedido o certificación"
        />
        {importe === null && <p className="text-sm">Importe no válido.</p>}
      </div>
      {ficha.isLoading && <p>Cargando ficha…</p>}
      {f && (
        <>
          <h3 className="font-medium">
            {f.cliente.nombre} · scoring {f.scoring.clase} ({f.scoring.puntos}{' '}
            puntos)
            {f.scoring.anterior &&
              ` · anterior ${f.scoring.anterior.clase} el ${f.scoring.anterior.fecha}`}
          </h3>
          <dl className="grid grid-cols-2 gap-2 text-sm md:grid-cols-4">
            <dt>Pendiente de cobro</dt>
            <dd>{importe68(f.exposicion.pendienteCobro)}</dd>
            <dt>Retenciones</dt>
            <dd>{importe68(f.exposicion.retenciones)}</dd>
            <dt>Producción sin facturar</dt>
            <dd>{importe68(f.exposicion.produccionSinFacturar)}</dd>
            <dt>Avales</dt>
            <dd>{importe68(f.exposicion.avales)}</dd>
            <dt>Ofertas ponderadas</dt>
            <dd>{importe68(f.exposicion.ofertasPonderadas)}</dd>
            <dt>Abonos pendientes (restan)</dt>
            <dd>{importe68(f.exposicion.abonosPendientes)}</dd>
            <dt>Exposición total</dt>
            <dd>{importe68(f.exposicion.total)}</dd>
            <dt>{importe ? 'Con la operación nueva' : 'Frente al límite'}</dt>
            <dd>
              {importe68(f.evaluacion.exposicion)} ·{' '}
              {ESTADO_LIMITE[f.evaluacion.estado]}
              {f.evaluacion.bloquea && ' (bloquea)'}
            </dd>
            <dt>Límite · disponible</dt>
            <dd>
              {importe68(f.evaluacion.limite)} ·{' '}
              {importe68(f.evaluacion.disponible)}
            </dd>
            <dt>Retraso medio</dt>
            <dd>{f.historial.retrasoMedioDias} días</dd>
            <dt>Facturado en 12 meses</dt>
            <dd>{importe68(f.historial.volumen12m)}</dd>
          </dl>
          {f.revisionVencida && (
            <p className="text-sm text-amber-800">
              La revisión del límite está vencida.
            </p>
          )}
          <p className="text-sm">
            Scoring:{' '}
            {f.scoring.factores
              .map((x) => `${FACTORES[x.factor] ?? x.factor} ${x.puntos}`)
              .join(' · ')}
          </p>
          <Tabla
            etiqueta="Vencimientos pendientes"
            columnas={[
              'Factura',
              'Tipo',
              'Vencimiento',
              'Días vencido',
              'Pendiente',
              'Intereses de demora',
              'Nivel',
            ]}
          >
            {f.vencimientos.map((x) => (
              <tr key={x.milestoneId} className="border-t">
                <td className="p-2">{x.numero}</td>
                <td>{x.kind === 'retencion' ? 'Retención' : 'Ordinario'}</td>
                <td>{x.vencimiento}</td>
                <td>{x.diasVencido}</td>
                <td>{importe68(x.pendiente)}</td>
                <td>{importe68(x.interesesDemora)}</td>
                <td>
                  {x.dudoso
                    ? 'Dudoso'
                    : x.nivel === 4
                      ? 'Candidato a dudoso'
                      : x.nivel}
                </td>
              </tr>
            ))}
          </Tabla>
          {f.seguro ? (
            <>
              <p className="text-sm">
                Seguro {f.seguro.poliza} de {f.seguro.aseguradora}: cubre{' '}
                {importe68(f.seguro.cubierto)} ({pb68(f.seguro.coberturaPb)},
                máximo {importe68(f.seguro.cobertura)}).
              </p>
              {f.seguro.impagadosAComunicar.map((x) => (
                <p
                  key={`${x.invoiceId}-${x.vencimiento}`}
                  className="text-sm text-amber-800"
                >
                  Comunicar a la aseguradora la factura {x.numero} (
                  {importe68(x.pendiente)}) antes del {x.fechaLimiteAviso}
                  {x.plazoVencido && ': plazo vencido'}
                </p>
              ))}
            </>
          ) : (
            <p className="text-sm">Sin seguro de crédito vigente.</p>
          )}
        </>
      )}
    </Seccion>
  );
}
