'use client';

import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { NOMBRE_TIPOLOGIA_OBRA, type TipologiaObra } from '@erp/shared';
import { btnPrimaryCls, TableSkeleton } from '@/components/ui';
import { comercialApi } from '@/lib/api';
import { ETAPA, importe68, margenDe, pb68 } from '@/lib/comercial';
import { usePermisos } from '@/lib/permisos';
import { Campo, ModalFormulario } from '../cuentas-anuales/comunes';
import { AvisoError, celda, cifra, SinFilas } from '../fiscal/comunes';
import { Tabla } from '../liquidez/paneles';
import { useCambio68, type Props68 } from './comunes';

const Kpi = ({ t, v, id }: { t: string; v: string; id: string }) => (
  <div
    data-testid={id}
    className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm"
  >
    <p className="text-xs text-slate-500">{t}</p>
    <p className="text-xl font-semibold tabular-nums">{v}</p>
  </div>
);

export function Indicadores({ usuario }: Props68) {
  const { can } = usePermisos();
  const [cambiando, setCambiando] = useState(false);
  const q = useQuery({
    queryKey: ['fase68', 'indicadores', usuario.companyId, usuario.id],
    queryFn: () => comercialApi.indicadores(),
    retry: false,
  });
  const p = useQuery({
    queryKey: ['fase68', 'parametros', usuario.companyId, usuario.id],
    queryFn: () => comercialApi.parametros(),
    retry: false,
  });
  const d = q.data;
  return (
    <>
      <AvisoError error={q.error ?? p.error} />
      {p.data && (
        <div className="flex flex-wrap items-center gap-3 text-sm">
          <span data-testid="margen-minimo">
            Margen mínimo de oferta:{' '}
            <strong>{pb68(p.data.margenMinimoPb)}</strong>
            {p.data.porDefecto && ' (por defecto)'}
          </span>
          {can('cambiarEstado', 'comercial') && (
            <button
              type="button"
              className={btnPrimaryCls}
              onClick={() => setCambiando(true)}
            >
              Cambiar margen mínimo
            </button>
          )}
        </div>
      )}
      {q.isLoading && <TableSkeleton rows={4} />}
      {d && (
        <>
          <div className="grid gap-3 sm:grid-cols-4">
            <Kpi
              id="kpi-ponderado"
              t="Embudo ponderado"
              v={importe68(d.embudoPonderadoCentimos)}
            />
            <Kpi
              id="kpi-exito-numero"
              t="Tasa de éxito (número)"
              v={pb68(d.tasaExito.total.tasaNumeroPb)}
            />
            <Kpi
              id="kpi-exito-importe"
              t="Tasa de éxito (importe)"
              v={pb68(d.tasaExito.total.tasaImportePb)}
            />
            <Kpi
              id="kpi-estudios"
              t="Estudios en curso"
              v={String(d.cargaEstudios.borradores)}
            />
          </div>
          <Tabla
            nombre="Embudo por etapa"
            columnas={['Etapa', 'Oportunidades', 'Importe', 'Ponderado']}
          >
            {d.embudo.map((e) => (
              <tr key={e.etapa}>
                <th scope="row" className={`${celda} text-left font-medium`}>
                  {ETAPA[e.etapa].texto}
                </th>
                <td className={cifra}>{e.oportunidades}</td>
                <td className={cifra}>{importe68(e.importeCentimos)}</td>
                <td className={cifra}>{importe68(e.ponderadoCentimos)}</td>
              </tr>
            ))}
          </Tabla>
          <Tabla
            nombre="Tasa de éxito por tipología"
            columnas={[
              'Tipología',
              'Decididas',
              'Adjudicadas',
              'En número',
              'En importe',
            ]}
          >
            {d.tasaExito.porTipologia.map((t) => (
              <tr key={t.clave}>
                <th scope="row" className={`${celda} text-left font-medium`}>
                  {NOMBRE_TIPOLOGIA_OBRA[t.clave as TipologiaObra] ?? t.clave}
                </th>
                <td className={cifra}>{t.decididas}</td>
                <td className={cifra}>{t.adjudicadas}</td>
                <td className={cifra}>{pb68(t.tasaNumeroPb)}</td>
                <td className={cifra}>{pb68(t.tasaImportePb)}</td>
              </tr>
            ))}
            {d.tasaExito.porTipologia.length === 0 && (
              <SinFilas columnas={5} texto="Ninguna oferta decidida todavía." />
            )}
          </Tabla>
          <Tabla
            nombre="Previsión de ventas ponderada"
            columnas={['Mes', 'Oportunidades', 'Importe', 'Ponderado']}
          >
            {[
              ...d.prevision.meses,
              { ...d.prevision.vencidas, periodo: 'Decisión vencida' },
              { ...d.prevision.posteriores, periodo: 'Más adelante' },
              { ...d.prevision.sinFecha, periodo: 'Sin fecha' },
            ]
              .filter((m) => m.oportunidades > 0)
              .map((m) => (
                <tr key={m.periodo}>
                  <th scope="row" className={`${celda} text-left font-medium`}>
                    {m.periodo}
                  </th>
                  <td className={cifra}>{m.oportunidades}</td>
                  <td className={cifra}>{importe68(m.importeCentimos)}</td>
                  <td className={cifra}>{importe68(m.ponderadoCentimos)}</td>
                </tr>
              ))}
            {d.prevision.totalPonderadoCentimos === '0' && (
              <SinFilas columnas={4} texto="Sin oportunidades abiertas." />
            )}
          </Tabla>
          <Tabla
            nombre="Margen ofertado frente al real"
            columnas={[
              'Oportunidad',
              'Obra',
              'Ofertado',
              'Real a fin de obra',
              'Desviación',
            ]}
          >
            {d.margenOfertadoVsReal.obras.map((o) => (
              <tr key={o.ofertaId}>
                <th scope="row" className={`${celda} text-left font-medium`}>
                  {o.oportunidad}
                </th>
                <td className={celda}>{o.obra.codigo ?? '—'}</td>
                <td className={cifra}>{pb68(o.ofertadoPb)}</td>
                <td className={cifra}>{pb68(o.realPb)}</td>
                <td className={cifra}>{pb68(o.desviacionPb)}</td>
              </tr>
            ))}
            {d.margenOfertadoVsReal.obras.length === 0 && (
              <SinFilas
                columnas={5}
                texto="Ninguna oferta adjudicada todavía."
              />
            )}
          </Tabla>
        </>
      )}
      {cambiando && p.data && (
        <FormMargen
          inicial={p.data.margenMinimoPb}
          version={p.data.version}
          onCerrar={() => setCambiando(false)}
        />
      )}
    </>
  );
}

function FormMargen({
  inicial,
  version,
  onCerrar,
}: {
  inicial: number;
  version: number | null;
  onCerrar: () => void;
}) {
  const [texto, setTexto] = useState(pb68(inicial).replace(/\s?%$/, ''));
  const pb = margenDe(texto);
  const guardar = useCambio68(
    (margen: number, clave) =>
      comercialApi.guardarParametros(margen, clave, version ?? undefined),
    () => {
      onCerrar();
      return 'Margen mínimo guardado';
    },
  );
  return (
    <ModalFormulario
      titulo="Margen mínimo de oferta"
      texto="Guardar"
      datos={pb === null ? null : { m: pb }}
      ocupado={guardar.isPending}
      onCerrar={onCerrar}
      onEnviar={(d) => guardar.mutate(d.m)}
    >
      <p className="text-sm text-slate-600">
        Por debajo de este margen sobre la venta, la oferta necesita la
        aprobación de dirección antes de presentarse.
      </p>
      <Campo etiqueta="Margen mínimo (%)" valor={texto} onCambio={setTexto} />
    </ModalFormulario>
  );
}
