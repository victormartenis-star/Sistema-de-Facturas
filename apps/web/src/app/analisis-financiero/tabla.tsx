import type { ReactNode } from 'react';
import type { ComparativaYoYDto } from '@erp/shared';
import {
  importesComparativa,
  MESES,
  type Periodo,
  type Serie,
} from '../../lib/analisis-financiero';
import { MESES_CORTOS } from '../../lib/plan-costes';

const cobertura = {
  comparable: {
    texto: 'Comparable',
    clase: 'bg-emerald-50 text-emerald-800 ring-emerald-600/20',
  },
  sin_base_anterior: {
    texto: 'Sin base anterior',
    clase: 'bg-slate-100 text-slate-700 ring-slate-300',
  },
  parcial: {
    texto: 'Parcial',
    clase: 'bg-amber-50 text-amber-900 ring-amber-500/30',
  },
};

const criterio = {
  natural: 'Signo natural de cada cuenta',
  coste: 'Costes del grupo 6',
  pyg: 'Aportación al resultado · Haber − Debe de los grupos 6 y 7',
};

function mesesPendientes(meses: number[], ejercicio: number) {
  if (!meses.length) return null;
  const lista = meses.map((m) => MESES_CORTOS[m - 1]).join(', ');
  return (
    <span className="mt-1 block text-xs font-normal text-slate-600">
      Sin datos en {ejercicio} · {lista}
    </span>
  );
}

function FilaPeriodo({
  periodo,
  datos,
  children,
}: {
  periodo: Periodo;
  datos: ComparativaYoYDto;
  children?: ReactNode;
}) {
  const ytd = !('mes' in periodo);
  const c = cobertura[periodo.estado];
  const v = importesComparativa(periodo);
  const numero =
    'px-3 py-2.5 text-right whitespace-nowrap tabular-nums max-md:flex max-md:items-baseline max-md:justify-between max-md:gap-2 max-md:py-1 max-md:whitespace-normal max-md:[overflow-wrap:anywhere] max-md:before:shrink-0 max-md:before:text-xs max-md:before:font-normal max-md:before:text-slate-600 max-md:before:content-[attr(data-campo)]';
  return (
    <tr
      className={`max-md:block ${ytd ? 'bg-slate-50/80 font-semibold' : 'bg-white'}`}
    >
      {children}
      <th
        scope="row"
        className="px-3 py-2.5 text-left font-medium whitespace-nowrap max-md:block max-md:pb-1"
      >
        {ytd ? 'Acum. YTD' : MESES[periodo.mes - 1]}
      </th>
      <td className={numero} data-campo={datos.ejercicioAnterior}>
        {v.anterior}
      </td>
      <td className={numero} data-campo={datos.ejercicio}>
        {v.actual}
      </td>
      <td className={numero} data-campo="Variación €">
        {v.diferencia}
      </td>
      <td className={numero} data-campo="Variación %">
        <span>
          {v.tasa}
          {v.baseCero && (
            <span className="block text-xs font-normal text-slate-600">
              Base cero
            </span>
          )}
        </span>
      </td>
      <td className="px-3 py-2.5 text-left max-md:block md:max-w-56">
        <span
          className={`inline-flex items-center gap-1.5 rounded-full px-2 py-1 text-xs font-medium whitespace-nowrap ring-1 ring-inset ${c.clase}`}
        >
          <span
            aria-hidden="true"
            className="size-1.5 rounded-full bg-current"
          />
          {c.texto}
        </span>
        {ytd &&
          mesesPendientes(
            periodo.mesesSinBaseAnterior,
            datos.ejercicioAnterior,
          )}
        {ytd && mesesPendientes(periodo.mesesSinDatoActual, datos.ejercicio)}
      </td>
    </tr>
  );
}

export function TablaComparativa({
  datos,
  series,
  todosLosMeses,
}: {
  datos: ComparativaYoYDto;
  series: Serie[];
  todosLosMeses: boolean;
}) {
  const comparables = series.filter(
    (s) => s.ytd.estado === 'comparable',
  ).length;
  const corte = MESES[datos.mes - 1];
  return (
    <section className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
      <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-4">
        <div>
          <h2 className="font-semibold text-slate-900">
            {corte} de {datos.ejercicio} frente a {datos.ejercicioAnterior}
          </h2>
          <p className="mt-1 text-xs text-slate-600">
            {criterio[datos.criterio]}
          </p>
        </div>
        <p className="text-sm text-slate-700" aria-live="polite">
          <strong className="tabular-nums">
            {comparables} de {series.length}
          </strong>{' '}
          con acumulado comparable
        </p>
      </div>
      <div
        role="region"
        aria-label="Comparativa mensual y acumulada"
        tabIndex={0}
        className="overflow-x-auto"
      >
        <table className="w-full text-sm text-slate-800 max-md:block">
          <caption className="sr-only">
            Saldos, variaciones y cobertura por serie, mes y acumulado desde
            enero
          </caption>
          <thead className="border-y border-slate-200 bg-slate-100 text-left text-xs text-slate-600 max-md:sr-only">
            <tr>
              <th scope="col" className="px-4 py-3">
                Serie
              </th>
              <th scope="col" className="px-3 py-3">
                Periodo
              </th>
              {[
                datos.ejercicioAnterior,
                datos.ejercicio,
                'Variación €',
                'Variación %',
              ].map((titulo) => (
                <th
                  scope="col"
                  key={titulo}
                  className="px-3 py-3 text-right whitespace-nowrap"
                >
                  {titulo}
                </th>
              ))}
              <th scope="col" className="px-3 py-3">
                Cobertura
              </th>
            </tr>
          </thead>
          {series.map((s) => {
            const meses = todosLosMeses
              ? s.meses
              : s.meses.filter((m) => m.mes === datos.mes);
            return (
              <tbody
                key={s.clave}
                className="divide-y divide-slate-100 border-b border-slate-200 max-md:block"
              >
                {[...meses, s.ytd].map((p, i) => (
                  <FilaPeriodo
                    key={'mes' in p ? p.mes : 'ytd'}
                    datos={datos}
                    periodo={p}
                  >
                    {i === 0 && (
                      <th
                        scope="rowgroup"
                        rowSpan={meses.length + 1}
                        className="border-slate-100 px-4 py-3 text-left align-top font-medium max-md:block max-md:bg-slate-100 max-md:[overflow-wrap:anywhere] md:min-w-40 md:max-w-64 md:border-r md:bg-white"
                      >
                        {datos.agrupacion !== 'centro' &&
                          s.clave !== s.nombre &&
                          /^\d+$/.test(s.clave) && (
                            <span className="mb-1 block text-xs font-semibold text-slate-500 tabular-nums">
                              {s.clave}
                            </span>
                          )}
                        {s.nombre}
                      </th>
                    )}
                  </FilaPeriodo>
                ))}
              </tbody>
            );
          })}
        </table>
      </div>
      <p className="px-4 py-3 text-xs leading-5 text-slate-600">
        El acumulado (YTD) exige todos los meses desde enero. Un guion indica
        que falta un dato o que no se puede comparar. Con base cero solo se
        calcula la diferencia en euros. La tasa usa el valor absoluto del año
        anterior.
      </p>
    </section>
  );
}
