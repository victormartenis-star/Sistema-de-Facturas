'use client';

import { btnPrimaryCls, TableSkeleton } from '@/components/ui';
import { personalApi } from '@/lib/api';
import { usePermisos } from '@/lib/permisos';
import { fteTexto, NOMBRE_CONTRATO } from '@/lib/personal';
import { AvisoError, celda, cifra, SinFilas } from '../fiscal/comunes';
import { Tabla } from '../liquidez/paneles';
import { Kpi } from '../plan-financiero/comunes';
import { Seccion, useCambio58, usePlantilla, type Props58 } from './comunes';

type Grupo = { clave: string | null; ftePb: string };

const Grupos = ({ t, g }: { t: string; g: Grupo[] }) => (
  <div className="rounded-2xl border border-slate-200 bg-white p-4 text-sm shadow-sm">
    <p className="mb-2 text-xs text-slate-500">{t}</p>
    <ul className="space-y-1">
      {g.map((x) => (
        <li key={x.clave ?? '—'} className="flex justify-between gap-3">
          <span>
            {x.clave && x.clave in NOMBRE_CONTRATO
              ? NOMBRE_CONTRATO[x.clave as keyof typeof NOMBRE_CONTRATO]
              : (x.clave ?? 'Sin informar')}
          </span>
          <span className="tabular-nums">{fteTexto(x.ftePb)}</span>
        </li>
      ))}
      {g.length === 0 && <li className="text-slate-500">—</li>}
    </ul>
  </div>
);

/**
 * Plantilla del mes. El detalle por trabajador solo llega (y se pinta) si la
 * API lo manda, es decir, para administración.
 */
export function Plantilla({ usuario, periodo }: Props58 & { periodo: string }) {
  const { can } = usePermisos();
  const q = usePlantilla(usuario, periodo);
  const calcular = useCambio58(
    (p: string, clave) => personalApi.calcular(p, clave),
    (p) => `Plantilla de ${p} calculada`,
  );
  const d = q.data;
  return (
    <Seccion
      titulo={`Plantilla de ${periodo}`}
      acciones={
        can('crear', 'personal_productividad') && (
          <button
            type="button"
            className={btnPrimaryCls}
            disabled={calcular.isPending}
            onClick={() => calcular.mutate(periodo)}
          >
            {d?.calculada ? 'Recalcular plantilla' : 'Calcular plantilla'}
          </button>
        )
      }
    >
      <AvisoError error={q.error} />
      {q.isLoading && <TableSkeleton rows={2} />}
      {d && !d.calculada && (
        <p className="text-sm text-slate-600">
          La plantilla de este mes aún no se ha calculado.
        </p>
      )}
      {d?.calculada && (
        <>
          <div className="grid gap-3 sm:grid-cols-4">
            <Kpi id="kpi-plantilla-fte" t="FTE del mes" v={fteTexto(d.ftePb)} />
            <Kpi id="kpi-personas" t="Personas" v={String(d.personas)} />
            <Kpi id="kpi-altas" t="Altas" v={String(d.altas)} />
            <Kpi id="kpi-bajas" t="Bajas" v={String(d.bajas)} />
          </div>
          {d.sinFechaAlta > 0 && (
            <p role="status" className="text-sm text-amber-700">
              {d.sinFechaAlta} trabajador(es) propios sin fecha de alta no
              cuentan: complétala en su ficha.
            </p>
          )}
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <Grupos t="FTE por categoría" g={d.porCategoria} />
            <Grupos t="FTE por sexo" g={d.porSexo} />
            <Grupos t="FTE por contrato" g={d.porContrato} />
            <Grupos t="FTE por centro" g={d.porCentro} />
          </div>
          {d.trabajadores && (
            <Tabla
              nombre="Plantilla por trabajador"
              columnas={[
                'Trabajador',
                'Categoría',
                'Contrato',
                'Días',
                'Jornada',
                'FTE',
                '',
              ]}
            >
              {d.trabajadores.map((t) => (
                <tr key={t.trabajadorId}>
                  <th scope="row" className={`${celda} text-left font-medium`}>
                    {t.nombre ?? '—'}
                  </th>
                  <td className={celda}>{t.categoria ?? '—'}</td>
                  <td className={celda}>{NOMBRE_CONTRATO[t.contrato]}</td>
                  <td className={cifra}>{t.dias}</td>
                  <td className={cifra}>{fteTexto(t.jornadaPb)}</td>
                  <td className={cifra}>{fteTexto(t.ftePb)}</td>
                  <td className={celda}>
                    {t.alta ? 'Alta en el mes' : t.baja ? 'Baja en el mes' : ''}
                  </td>
                </tr>
              ))}
              {d.trabajadores.length === 0 && (
                <SinFilas columnas={7} texto="Nadie de alta en el mes." />
              )}
            </Tabla>
          )}
        </>
      )}
    </Seccion>
  );
}
