'use client';

import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import type { AgrupacionYoY, UserDto } from '@erp/shared';
import { IconChart } from '@/components/icons';
import {
  EmptyState,
  PageHeader,
  TableSkeleton,
  inputCls,
  labelCls,
  selectCls,
} from '@/components/ui';
import {
  analisisFinancieroApi,
  controlAnaliticoApi,
  projectsApi,
  ApiError,
} from '@/lib/api';
import { refSoporte } from '@/lib/api-error';
import { useAuth } from '@/lib/auth';
import {
  accesoAnalisis,
  AGRUPACIONES,
  consultaAnalisis,
  MESES,
  type FiltrosAnalisis,
} from '@/lib/analisis-financiero';
import {
  InformeEstados,
  INFORMES_ESTADOS,
  type InformeEstado,
} from './informes';
import { TablaComparativa } from './tabla';

const informes = { yoy: 'Comparativa YoY', pyg: 'PyG comparable' };
const selector = `${selectCls} block w-full min-w-0 disabled:bg-slate-50`;
const campo = `${inputCls} w-full min-w-0`;

function iniciales(): FiltrosAnalisis {
  const hoy = new Date();
  return {
    ejercicio: String(hoy.getFullYear()),
    mes: String(hoy.getMonth() + 1),
    informe: 'yoy',
    agrupacion: 'cuenta',
    cuenta: '',
    grupo: '',
    obra: '',
    centro: '',
  };
}

export default function AnalisisFinancieroPage() {
  const { user } = useAuth();
  if (!user || !accesoAnalisis(user.role).yoy) {
    return (
      <p role="alert">
        No tienes permiso para consultar el análisis financiero.
      </p>
    );
  }
  return (
    <Panel key={`${user.companyId}:${user.id}:${user.role}`} usuario={user} />
  );
}

function Panel({ usuario }: { usuario: UserDto }) {
  const acceso = accesoAnalisis(usuario.role);
  const [f, setFiltros] = useState(iniciales);
  const [clave, setClave] = useState('');
  const [todos, setTodos] = useState(false);
  const [estado, setEstado] = useState<InformeEstado | null>(null);
  const ambito = [
    'analisis-financiero',
    usuario.companyId,
    usuario.id,
    usuario.role,
  ];
  // Para obra el selector de obra delimita los centros disponibles. Una vez
  // elegido centro se envía solo ese UUID, como exige el contrato de la API.
  const { q, aviso } = consultaAnalisis(
    acceso.porObra && f.centro ? { ...f, obra: '' } : f,
    acceso,
  );
  const obras = useQuery({
    queryKey: [...ambito, 'obras'],
    queryFn: () => projectsApi.list('', ''),
    enabled: acceso.yoy,
    retry: false,
  });
  const centros = useQuery({
    queryKey: [
      ...ambito,
      'centros',
      acceso.porObra ? [f.obra, f.ejercicio, f.mes] : null,
    ],
    enabled: acceso.pyg || (acceso.porObra && !!f.obra && !!q),
    retry: false,
    queryFn: async () => {
      if (acceso.pyg) {
        const lista = await controlAnaliticoApi.centros();
        return lista.map((c) => ({
          id: c.id,
          nombre: `${c.codigo} · ${c.nombre}`,
        }));
      }
      if (!q || !f.obra) return [];
      const r = await analisisFinancieroApi.yoy({
        ejercicio: q.ejercicio,
        mes: q.mes,
        agrupacion: 'centro',
        obra: f.obra,
      });
      return r.series.map((s) => ({ id: s.clave, nombre: s.nombre }));
    },
  });
  const informe = useQuery({
    queryKey: [...ambito, f.informe, q],
    queryFn: () => analisisFinancieroApi[f.informe](q!),
    enabled: !!q && acceso[f.informe] && !estado,
    retry: false,
  });

  function cambiar(cambio: Partial<FiltrosAnalisis>) {
    setFiltros((prev) => ({ ...prev, ...cambio }));
    // Navegar entre cortes no debe ampliar la consulta a todas las series.
    if (cambio.mes === undefined && cambio.ejercicio === undefined)
      setClave('');
  }
  const datos = informe.data;
  const series = datos?.series.filter((s) => !clave || s.clave === clave) ?? [];
  const error = informe.error ?? obras.error ?? centros.error;
  const desglose = f.agrupacion === '629';
  return (
    <>
      <PageHeader title="Análisis financiero">
        {acceso.pyg && (
          <div
            className="inline-flex flex-wrap rounded-xl border border-slate-200 bg-white p-1 shadow-sm"
            role="group"
            aria-label="Informe"
          >
            {(['yoy', 'pyg'] as const).map((tipo) => (
              <button
                type="button"
                key={tipo}
                aria-pressed={!estado && tipo === f.informe}
                className={`rounded-lg px-3 py-2 text-sm font-medium transition ${!estado && tipo === f.informe ? 'bg-slate-900 text-white' : 'text-slate-600 hover:bg-slate-100'}`}
                onClick={() => {
                  setEstado(null);
                  cambiar({
                    informe: tipo,
                    agrupacion: tipo === 'yoy' ? 'cuenta' : 'epigrafe',
                  });
                }}
              >
                {informes[tipo]}
              </button>
            ))}
            {(Object.keys(INFORMES_ESTADOS) as InformeEstado[]).map((tipo) => (
              <button
                type="button"
                key={tipo}
                aria-pressed={tipo === estado}
                className={`rounded-lg px-3 py-2 text-sm font-medium transition ${tipo === estado ? 'bg-slate-900 text-white' : 'text-slate-600 hover:bg-slate-100'}`}
                onClick={() => setEstado(tipo)}
              >
                {INFORMES_ESTADOS[tipo]}
              </button>
            ))}
          </div>
        )}
      </PageHeader>
      {estado ? (
        <InformeEstados key={estado} tipo={estado} ambito={ambito} />
      ) : (
        <>
          <section
            aria-label="Filtros de la comparativa"
            className="mb-5 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm"
          >
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
              <label className="min-w-0">
                <span className={labelCls}>Ejercicio</span>
                <input
                  inputMode="numeric"
                  maxLength={4}
                  className={campo}
                  value={f.ejercicio}
                  onChange={(e) => cambiar({ ejercicio: e.target.value })}
                />
              </label>
              <label className="min-w-0">
                <span className={labelCls}>Mes de corte</span>
                <select
                  className={selector}
                  value={f.mes}
                  onChange={(e) => cambiar({ mes: e.target.value })}
                >
                  {MESES.map((mes, i) => (
                    <option key={mes} value={i + 1}>
                      {mes}
                    </option>
                  ))}
                </select>
              </label>
              <label className="min-w-0">
                <span className={labelCls}>Agrupación</span>
                <select
                  className={selector}
                  value={f.agrupacion}
                  onChange={(e) =>
                    cambiar({ agrupacion: e.target.value as AgrupacionYoY })
                  }
                >
                  {Object.entries(AGRUPACIONES).map(([id, nombre]) => (
                    <option key={id} value={id}>
                      {nombre}
                    </option>
                  ))}
                </select>
              </label>
              <label className="min-w-0">
                <span className={labelCls}>
                  {desglose
                    ? 'Subcuenta 629'
                    : f.agrupacion === 'epigrafe'
                      ? 'Epígrafe'
                      : 'Serie'}
                </span>
                <select
                  className={selector}
                  value={clave}
                  disabled={!clave && !datos?.series.length}
                  onChange={(e) => setClave(e.target.value)}
                >
                  <option value="">Todas las series</option>
                  {clave && !series.length && (
                    <option value={clave}>
                      {datos
                        ? 'Serie sin datos en este periodo'
                        : 'Serie seleccionada'}
                    </option>
                  )}
                  {datos?.series.map((s) => (
                    <option key={s.clave} value={s.clave}>
                      {/^\d+$/.test(s.clave) && s.nombre !== s.clave
                        ? `${s.clave} · ${s.nombre}`
                        : s.nombre}
                    </option>
                  ))}
                </select>
              </label>
              <label className="min-w-0">
                <span className={labelCls}>Grupo</span>
                <input
                  inputMode="numeric"
                  maxLength={3}
                  className={campo}
                  placeholder="Prefijo de 1 a 3 dígitos"
                  value={f.grupo}
                  onChange={(e) => cambiar({ grupo: e.target.value })}
                />
              </label>
              <label className="min-w-0">
                <span className={labelCls}>Cuenta exacta</span>
                <input
                  inputMode="numeric"
                  maxLength={12}
                  className={campo}
                  placeholder="Código de 3 a 12 dígitos"
                  value={f.cuenta}
                  onChange={(e) => cambiar({ cuenta: e.target.value })}
                />
              </label>
              <label className="min-w-0">
                <span className={labelCls}>Obra</span>
                <select
                  className={selector}
                  value={f.obra}
                  onChange={(e) =>
                    cambiar({ obra: e.target.value, centro: '' })
                  }
                >
                  <option value="">
                    {acceso.porObra ? 'Selecciona una obra' : 'Todas las obras'}
                  </option>
                  {obras.data?.map((o) => (
                    <option key={o.id} value={o.id}>
                      {o.code} · {o.name}
                    </option>
                  ))}
                </select>
              </label>
              <label className="min-w-0">
                <span className={labelCls}>Centro de coste</span>
                <select
                  className={selector}
                  value={f.centro}
                  disabled={!centros.data?.length}
                  onChange={(e) =>
                    cambiar({
                      centro: e.target.value,
                      obra: acceso.porObra ? f.obra : '',
                    })
                  }
                >
                  <option value="">Todos los centros</option>
                  {centros.data?.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.nombre}
                    </option>
                  ))}
                </select>
              </label>
            </div>
            <div className="mt-4 flex flex-wrap items-center justify-between gap-3 border-t border-slate-100 pt-3">
              <p className="text-xs text-slate-600">
                Mismos meses del año anterior, sin extrapolación.
              </p>
              <label className="flex items-center gap-2 text-sm text-slate-700">
                <input
                  type="checkbox"
                  className="size-4 accent-slate-800"
                  checked={todos}
                  onChange={(e) => setTodos(e.target.checked)}
                />
                Mostrar todos los meses
              </label>
            </div>
          </section>
          {error && (
            <p
              role="alert"
              className="mb-4 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800"
            >
              {error instanceof ApiError && error.code && `${error.code} · `}
              {error.message} {refSoporte(error)}
            </p>
          )}
          {aviso && (
            <p
              role="status"
              className="rounded-xl bg-amber-50 p-4 text-sm text-amber-900"
            >
              {aviso}
            </p>
          )}
          {q && informe.isLoading && <TableSkeleton rows={4} />}
          {q &&
            !informe.error &&
            datos &&
            (series.length ? (
              <TablaComparativa
                datos={datos}
                series={series}
                todosLosMeses={todos}
              />
            ) : (
              <EmptyState
                icon={<IconChart />}
                title="Sin series para estos filtros"
              >
                Prueba con otro periodo, cuenta o ámbito.
              </EmptyState>
            ))}
        </>
      )}
    </>
  );
}
