'use client';

import { useQuery } from '@tanstack/react-query';
import { TableSkeleton } from '@/components/ui';
import { personalApi } from '@/lib/api';
import { importe68 } from '@/lib/comercial';
import { AVISO_CUADRE, fteTexto, horasTexto, pctTexto } from '@/lib/personal';
import { VERDE } from '@/lib/cuentas-auditoria';
import { AvisoError, celda, cifra, SinFilas } from '../fiscal/comunes';
import { Tabla } from '../liquidez/paneles';
import { Kpi } from '../plan-financiero/comunes';
import { Etiqueta } from '../umbrales/comunes';
import { clave58, Seccion, type Props58 } from './comunes';

/** Indicadores del año: solo agregados, también para el lector. */
export function Indicadores({
  usuario,
  ejercicio,
}: Props58 & { ejercicio: number }) {
  const q = useQuery({
    queryKey: clave58(usuario, 'indicadores', ejercicio),
    queryFn: () => personalApi.indicadores(ejercicio),
    retry: false,
  });
  const a = q.data?.anual;
  const v = q.data?.variacion;
  return (
    <Seccion titulo={`Productividad ${ejercicio}`}>
      <AvisoError error={q.error} />
      {q.isLoading && <TableSkeleton rows={3} />}
      {q.data && a && v && (
        <>
          <p className="text-sm text-slate-600">
            Sobre {a.mesesComputados} mes(es) con plantilla calculada.{' '}
            {a.diferenciaMayorCentimos === '0' ? (
              <Etiqueta texto="Nóminas cuadradas con el mayor" clase={VERDE} />
            ) : (
              <Etiqueta
                {...AVISO_CUADRE}
                texto={`${AVISO_CUADRE.texto}: ${importe68(a.diferenciaMayorCentimos)}`}
              />
            )}
          </p>
          <div className="grid gap-3 sm:grid-cols-3 lg:grid-cols-5">
            <Kpi id="kpi-fte" t="FTE medio" v={fteTexto(a.fteMedioPb)} />
            <Kpi
              id="kpi-coste"
              t="Coste de personal"
              v={importe68(a.costeCentimos)}
            />
            <Kpi
              id="kpi-coste-fte"
              t={`Coste medio por FTE (${pctTexto(v.costeMedioFteCentimos)} vs. ${ejercicio - 1})`}
              v={importe68(a.costeMedioFteCentimos)}
            />
            <Kpi
              id="kpi-ventas-fte"
              t="Ventas por FTE"
              v={importe68(a.ventasPorFteCentimos)}
            />
            <Kpi
              id="kpi-resultado-fte"
              t="Resultado por FTE"
              v={importe68(a.resultadoPorFteCentimos)}
            />
            <Kpi
              id="kpi-ss"
              t="SS empresa / sueldos"
              v={pctTexto(a.ratioSsSueldosPb)}
            />
            <Kpi
              id="kpi-coste-hora"
              t="Coste hora real"
              v={importe68(a.costeHoraRealCentimos)}
            />
            <Kpi
              id="kpi-absentismo"
              t="Absentismo"
              v={pctTexto(a.absentismoPb)}
            />
            <Kpi
              id="kpi-cobertura"
              t="Horas en obra / pagadas"
              v={pctTexto(a.coberturaHorasObraPb)}
            />
            <Kpi
              id="kpi-mayor"
              t="Gasto de personal en el mayor"
              v={importe68(a.gastoPersonalMayorCentimos)}
            />
          </div>
          <Tabla
            nombre="Productividad por mes"
            columnas={[
              'Mes',
              'FTE',
              'Nóminas',
              'Coste',
              'Horas pagadas',
              'Horas en obra',
              'Ventas',
              'Gasto en el mayor',
            ]}
          >
            {q.data.meses
              .filter((m) => m.plantillaCalculada || m.nominas)
              .map((m) => (
                <tr key={m.periodo}>
                  <th scope="row" className={`${celda} text-left font-medium`}>
                    {m.periodo}
                  </th>
                  <td className={cifra}>
                    {m.plantillaCalculada ? fteTexto(m.ftePb) : '—'}
                  </td>
                  <td className={cifra}>{m.nominas}</td>
                  <td className={cifra}>{importe68(m.costeCentimos)}</td>
                  <td className={cifra}>
                    {horasTexto(m.horasPagadasCentesimas)}
                  </td>
                  <td className={cifra}>
                    {horasTexto(m.horasImputadasCentesimas)}
                  </td>
                  <td className={cifra}>{importe68(m.ventasCentimos)}</td>
                  <td className={cifra}>
                    {importe68(m.gastoPersonalMayorCentimos)}
                  </td>
                </tr>
              ))}
            {!q.data.meses.some((m) => m.plantillaCalculada || m.nominas) && (
              <SinFilas
                columnas={8}
                texto="Sin plantilla ni nóminas en este ejercicio."
              />
            )}
          </Tabla>
          <p className="text-xs text-slate-500">
            Año anterior: FTE medio {fteTexto(q.data.anterior.fteMedioPb)},
            coste {importe68(q.data.anterior.costeCentimos)}, coste medio por
            FTE {importe68(q.data.anterior.costeMedioFteCentimos)}.
          </p>
        </>
      )}
    </Seccion>
  );
}
