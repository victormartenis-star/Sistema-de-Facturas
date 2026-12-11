'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useMemo, useRef, useState } from 'react';
import {
  METODOS_REPARTO_PLAN,
  NIVELES_CONTROL_PLAN,
  type MetodoRepartoPlan,
  type NivelControlPlan,
  type PlanCosteDto,
  type PlanCosteLineaInput,
  type TipoPlanCoste,
} from '@erp/shared';
import { controlAnaliticoApi, planesCosteApi } from '@/lib/api';
import { nuevoUuid } from '@/lib/api-error';
import { eurosCentimos, pctBps } from '@/lib/importes';
import { usePermisos } from '@/lib/permisos';
import {
  ESTILO_SEMAFORO,
  MESES_CORTOS,
  TEXTO_SEMAFORO,
  eurosACentimosPlan,
  pesosEstacionales,
  rejillaCentroMes,
  semaforosPorCentro,
} from '@/lib/plan-costes';
import { IconCalculator } from '@/components/icons';
import { useAvisarError, useToast } from '@/components/toast';
import {
  EmptyState,
  ErrorBanner,
  PageHeader,
  TableSkeleton,
  btnGhostCls,
  btnPrimaryCls,
  inputCls,
  labelCls,
  selectCls,
} from '@/components/ui';

const ESTADO_PLAN: Record<PlanCosteDto['estado'], string> = {
  borrador: 'bg-gray-100 text-gray-600',
  aprobado: 'bg-emerald-100 text-emerald-700',
  sustituido: 'bg-slate-100 text-slate-500',
};

const thCls =
  'px-3 py-2 text-left text-xs font-medium tracking-wide text-gray-500 uppercase';
const tdNum = 'px-3 py-2 text-right tabular-nums whitespace-nowrap';

/**
 * Opción 4 · Fase 41 (Bloque B) — Plan de costes por centro y clase:
 * rejilla centro × mes con semáforo (verde / ámbar desde el 90 % / rojo),
 * seguimiento contra el real del mayor y lo comprometido, comparativa de
 * versiones, reglas de control y la consulta «¿cuánto queda?». Dirección
 * (admin, gerente) crea, carga líneas, aprueba y fija reglas; el resto
 * consulta. Importes en céntimos BigInt; If-Match solo con versión entera
 * positiva; Idempotency-Key estable entre reintentos.
 */
export default function PlanCostesPage() {
  const { can } = usePermisos();
  const gestiona = can('editar', 'control_analitico');
  const toast = useToast();
  const avisarError = useAvisarError();
  const qc = useQueryClient();
  const claveCrear = useRef(nuevoUuid());
  const claveLineas = useRef(nuevoUuid());
  const claveAprobar = useRef(nuevoUuid());
  const claveRegla = useRef(nuevoUuid());

  const [ejercicio, setEjercicio] = useState(new Date().getFullYear());
  const [planId, setPlanId] = useState('');
  const [mes, setMes] = useState(new Date().getMonth() + 1);
  const [conId, setConId] = useState('');
  const [nuevo, setNuevo] = useState({
    nombre: '',
    tipo: 'inicial' as TipoPlanCoste,
    basePlanId: '',
  });
  const [linea, setLinea] = useState({
    centroId: '',
    clase: '6',
    metodo: 'lineal' as MetodoRepartoPlan,
    anual: '',
    pesos: '',
  });
  const [regla, setRegla] = useState({
    tipo: 'presupuesto' as 'presupuesto' | 'cuenta_cajon',
    nivel: 'avisar' as NivelControlPlan,
    centroId: '',
    clase: '629',
    umbral: '0',
  });
  const [consulta, setConsulta] = useState({
    centroId: '',
    fecha: new Date().toISOString().slice(0, 10),
    importe: '',
  });

  const planes = useQuery({
    queryKey: ['planes-coste', ejercicio],
    queryFn: () => planesCosteApi.listar({ ejercicio }),
  });
  const seleccionado =
    planes.data?.find((p) => p.id === planId) ?? planes.data?.[0];
  const idActual = seleccionado?.id ?? '';
  const detalle = useQuery({
    queryKey: ['planes-coste', 'detalle', idActual],
    queryFn: () => planesCosteApi.obtener(idActual),
    enabled: idActual !== '',
  });
  const seguible =
    seleccionado !== undefined && seleccionado.estado !== 'borrador';
  const seguimiento = useQuery({
    queryKey: ['planes-coste', 'seguimiento', idActual, mes],
    queryFn: () => planesCosteApi.seguimiento(idActual, mes),
    enabled: seguible,
    retry: false,
  });
  const comparacion = useQuery({
    queryKey: ['planes-coste', 'comparar', idActual, conId],
    queryFn: () => planesCosteApi.comparar(idActual, conId),
    enabled: idActual !== '' && conId !== '' && conId !== idActual,
    retry: false,
  });
  const centros = useQuery({
    queryKey: ['control-analitico', 'centros'],
    queryFn: controlAnaliticoApi.centros,
  });
  const reglas = useQuery({
    queryKey: ['planes-coste', 'reglas'],
    queryFn: planesCosteApi.reglas,
  });

  const nombreCentro = useMemo(() => {
    const m = new Map(
      (centros.data ?? []).map((c) => [c.id, `${c.codigo} · ${c.nombre}`]),
    );
    return (id: string | null) => (id ? (m.get(id) ?? id.slice(0, 8)) : '—');
  }, [centros.data]);
  const rejilla = useMemo(
    () => rejillaCentroMes(detalle.data?.lineas ?? []),
    [detalle.data],
  );
  const semaforos = useMemo(
    () => semaforosPorCentro(seguimiento.data),
    [seguimiento.data],
  );

  const refrescar = () =>
    void qc.invalidateQueries({ queryKey: ['planes-coste'] });

  const crear = useMutation({
    mutationFn: () =>
      planesCosteApi.crear(
        {
          ejercicio,
          nombre: nuevo.nombre.trim(),
          tipo: nuevo.tipo,
          ...(nuevo.tipo !== 'inicial' && nuevo.basePlanId
            ? { basePlanId: nuevo.basePlanId }
            : {}),
        },
        claveCrear.current,
      ),
    onSuccess: (p) => {
      claveCrear.current = nuevoUuid();
      setNuevo({ nombre: '', tipo: 'inicial', basePlanId: '' });
      setPlanId(p.id);
      toast('Plan creado en borrador');
      refrescar();
    },
    onError: (e) => avisarError(e, refrescar),
  });

  const guardarLinea = useMutation({
    mutationFn: ({
      plan,
      lineas,
    }: {
      plan: PlanCosteDto;
      lineas: PlanCosteLineaInput[];
    }) =>
      planesCosteApi.fijarLineas(
        plan.id,
        { lineas },
        plan.version,
        claveLineas.current,
      ),
    onSuccess: () => {
      claveLineas.current = nuevoUuid();
      setLinea((l) => ({ ...l, anual: '', pesos: '' }));
      toast('Línea guardada');
      refrescar();
    },
    onError: (e) => avisarError(e, refrescar),
  });

  const aprobar = useMutation({
    mutationFn: (p: PlanCosteDto) =>
      planesCosteApi.aprobar(p.id, p.version, claveAprobar.current),
    onSuccess: () => {
      claveAprobar.current = nuevoUuid();
      toast('Plan aprobado');
      refrescar();
    },
    onError: (e) => avisarError(e, refrescar),
  });

  const crearRegla = useMutation({
    mutationFn: () =>
      planesCosteApi.crearRegla(
        regla.tipo === 'presupuesto'
          ? {
              tipo: 'presupuesto',
              nivel: regla.nivel,
              umbralPct: regla.umbral.trim().replace(',', '.'),
              ...(regla.centroId ? { centroId: regla.centroId } : {}),
            }
          : {
              tipo: 'cuenta_cajon',
              nivel: regla.nivel,
              clase: regla.clase.trim(),
              umbralCentimos: eurosACentimosPlan(regla.umbral) ?? '',
            },
        claveRegla.current,
      ),
    onSuccess: () => {
      claveRegla.current = nuevoUuid();
      toast('Regla creada');
      refrescar();
    },
    onError: (e) => avisarError(e, refrescar),
  });

  const alternarRegla = useMutation({
    mutationFn: (r: { id: string; activa: boolean; version: number }) =>
      planesCosteApi.actualizarRegla(r.id, { activa: !r.activa }, r.version),
    onSuccess: refrescar,
    onError: (e) => avisarError(e, refrescar),
  });

  const preguntar = useMutation({
    mutationFn: () =>
      planesCosteApi.controlPreventivo({
        fecha: consulta.fecha,
        importeCentimos: eurosACentimosPlan(consulta.importe) ?? '0',
        centroId: consulta.centroId,
      }),
    onError: (e) => avisarError(e),
  });

  // --- Fin de hooks: a partir de aquí, solo render. ---

  const editable =
    gestiona &&
    detalle.data !== undefined &&
    detalle.data.estado === 'borrador';

  const enviarLinea = () => {
    const plan = detalle.data;
    if (!plan || !editable || guardarLinea.isPending) return;
    const anual = eurosACentimosPlan(linea.anual);
    const pesos =
      linea.metodo === 'estacional' ? pesosEstacionales(linea.pesos) : null;
    if (
      !linea.centroId ||
      !anual ||
      (linea.metodo === 'estacional' && !pesos)
    ) {
      toast(
        'Indica centro, importe anual y, si es estacional, 12 pesos',
        'error',
      );
      return;
    }
    const resto: PlanCosteLineaInput[] = (plan.lineas ?? [])
      .filter(
        (l) => !(l.centroId === linea.centroId && l.clase === linea.clase),
      )
      .map((l) => ({
        centroId: l.centroId,
        clase: l.clase,
        metodo: 'manual',
        mesesCentimos: l.mesesCentimos,
      }));
    guardarLinea.mutate({
      plan,
      lineas: [
        ...resto,
        {
          centroId: linea.centroId,
          clase: linea.clase.trim(),
          metodo: linea.metodo === 'manual' ? 'lineal' : linea.metodo,
          anualCentimos: anual,
          ...(pesos ? { pesos } : {}),
        },
      ],
    });
  };

  return (
    <div>
      <PageHeader
        title="Plan de costes por centro"
        subtitle="Plan mensual por centro y clase, seguimiento con semáforo y control preventivo"
        count={planes.data?.length}
      >
        <label className="text-sm text-gray-600">
          Ejercicio{' '}
          <input
            type="number"
            className={`${inputCls} w-24`}
            value={ejercicio}
            min={2000}
            max={2100}
            onChange={(e) => {
              setEjercicio(Number(e.target.value) || ejercicio);
              setPlanId('');
            }}
          />
        </label>
        <select
          aria-label="Plan"
          className={selectCls}
          value={idActual}
          onChange={(e) => setPlanId(e.target.value)}
        >
          {(planes.data ?? []).map((p) => (
            <option key={p.id} value={p.id}>
              {p.nombre} · {p.tipo} · {p.estado}
            </option>
          ))}
        </select>
      </PageHeader>

      {planes.error && <ErrorBanner message={planes.error.message} />}
      {planes.isLoading && <TableSkeleton />}

      {gestiona && (
        <section className="mb-6 rounded-2xl border border-gray-200 bg-white p-4">
          <h2 className="mb-3 text-sm font-semibold">Nuevo plan</h2>
          <div className="flex flex-wrap items-end gap-3">
            <div>
              <label className={labelCls} htmlFor="plan-nombre">
                Nombre
              </label>
              <input
                id="plan-nombre"
                className={inputCls}
                value={nuevo.nombre}
                onChange={(e) => setNuevo({ ...nuevo, nombre: e.target.value })}
              />
            </div>
            <div>
              <label className={labelCls} htmlFor="plan-tipo">
                Tipo
              </label>
              <select
                id="plan-tipo"
                className={selectCls}
                value={nuevo.tipo}
                onChange={(e) =>
                  setNuevo({ ...nuevo, tipo: e.target.value as TipoPlanCoste })
                }
              >
                <option value="inicial">Inicial</option>
                <option value="revisada">Revisada</option>
                <option value="forecast">Forecast</option>
              </select>
            </div>
            {nuevo.tipo !== 'inicial' && (
              <div>
                <label className={labelCls} htmlFor="plan-base">
                  Plan base
                </label>
                <select
                  id="plan-base"
                  className={selectCls}
                  value={nuevo.basePlanId}
                  onChange={(e) =>
                    setNuevo({ ...nuevo, basePlanId: e.target.value })
                  }
                >
                  <option value="">—</option>
                  {(planes.data ?? [])
                    .filter((p) => p.estado !== 'borrador')
                    .map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.nombre}
                      </option>
                    ))}
                </select>
              </div>
            )}
            <button
              className={btnPrimaryCls}
              disabled={!nuevo.nombre.trim() || crear.isPending}
              onClick={() => {
                if (gestiona && !crear.isPending) crear.mutate();
              }}
            >
              Crear plan
            </button>
          </div>
        </section>
      )}

      {planes.data && planes.data.length === 0 && (
        <EmptyState
          icon={<IconCalculator size={26} />}
          title={`Sin planes de costes en ${ejercicio}`}
        />
      )}

      {seleccionado && (
        <section className="mb-6 rounded-2xl border border-gray-200 bg-white p-4">
          <div className="mb-3 flex flex-wrap items-center gap-3">
            <h2 className="text-sm font-semibold">
              Rejilla centro × mes · {seleccionado.nombre}
            </h2>
            <span
              className={`rounded-full px-2 py-0.5 text-xs font-medium ${ESTADO_PLAN[seleccionado.estado]}`}
            >
              {seleccionado.estado}
            </span>
            <span className="text-sm text-gray-500">
              Total {eurosCentimos(seleccionado.totalCentimos)} · v
              {seleccionado.version}
            </span>
            {gestiona && seleccionado.estado === 'borrador' && detalle.data && (
              <button
                className={`${btnPrimaryCls} ml-auto`}
                disabled={aprobar.isPending}
                onClick={() => {
                  if (gestiona && detalle.data && !aprobar.isPending)
                    aprobar.mutate(detalle.data);
                }}
              >
                Aprobar plan
              </button>
            )}
          </div>
          {detalle.isLoading ? (
            <TableSkeleton rows={3} />
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm" data-testid="rejilla-plan">
                <thead className="bg-gray-50/60">
                  <tr>
                    <th className={thCls}>Centro</th>
                    {MESES_CORTOS.map((m) => (
                      <th key={m} className={`${thCls} text-right`}>
                        {m}
                      </th>
                    ))}
                    <th className={`${thCls} text-right`}>Anual</th>
                    <th className={thCls}>Semáforo</th>
                  </tr>
                </thead>
                <tbody>
                  {rejilla.filas.map((f) => {
                    const s = semaforos.get(f.centroId);
                    return (
                      <tr key={f.centroId} className="border-t border-gray-100">
                        <td className="px-3 py-2 whitespace-nowrap">
                          {nombreCentro(f.centroId)}
                        </td>
                        {f.meses.map((v, i) => (
                          <td
                            key={i}
                            className={`${tdNum} ${i < mes ? '' : 'text-gray-400'}`}
                          >
                            {eurosCentimos(v.toString())}
                          </td>
                        ))}
                        <td className={`${tdNum} font-semibold`}>
                          {eurosCentimos(f.anual.toString())}
                        </td>
                        <td className="px-3 py-2">
                          {s ? (
                            <span
                              className={`rounded-full px-2 py-0.5 text-xs font-medium ${ESTILO_SEMAFORO[s]}`}
                            >
                              {TEXTO_SEMAFORO[s]}
                            </span>
                          ) : (
                            '—'
                          )}
                        </td>
                      </tr>
                    );
                  })}
                  {rejilla.filas.length > 0 && (
                    <tr className="border-t border-gray-200 font-semibold">
                      <td className="px-3 py-2">Total</td>
                      {rejilla.totalMeses.map((v, i) => (
                        <td key={i} className={tdNum}>
                          {eurosCentimos(v.toString())}
                        </td>
                      ))}
                      <td className={tdNum}>
                        {eurosCentimos(rejilla.total.toString())}
                      </td>
                      <td />
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          )}

          {editable && (
            <div className="mt-4 flex flex-wrap items-end gap-3 border-t border-gray-100 pt-4">
              <div>
                <label className={labelCls} htmlFor="linea-centro">
                  Centro
                </label>
                <select
                  id="linea-centro"
                  className={selectCls}
                  value={linea.centroId}
                  onChange={(e) =>
                    setLinea({ ...linea, centroId: e.target.value })
                  }
                >
                  <option value="">—</option>
                  {(centros.data ?? []).map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.codigo} · {c.nombre}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className={labelCls} htmlFor="linea-clase">
                  Clase (6…)
                </label>
                <input
                  id="linea-clase"
                  className={`${inputCls} w-24`}
                  value={linea.clase}
                  onChange={(e) =>
                    setLinea({ ...linea, clase: e.target.value })
                  }
                />
              </div>
              <div>
                <label className={labelCls} htmlFor="linea-metodo">
                  Reparto
                </label>
                <select
                  id="linea-metodo"
                  className={selectCls}
                  value={linea.metodo}
                  onChange={(e) =>
                    setLinea({
                      ...linea,
                      metodo: e.target.value as MetodoRepartoPlan,
                    })
                  }
                >
                  {METODOS_REPARTO_PLAN.filter((m) => m !== 'manual').map(
                    (m) => (
                      <option key={m} value={m}>
                        {m}
                      </option>
                    ),
                  )}
                </select>
              </div>
              <div>
                <label className={labelCls} htmlFor="linea-anual">
                  Importe anual (€)
                </label>
                <input
                  id="linea-anual"
                  className={`${inputCls} w-36`}
                  inputMode="decimal"
                  value={linea.anual}
                  onChange={(e) =>
                    setLinea({ ...linea, anual: e.target.value })
                  }
                />
              </div>
              {linea.metodo === 'estacional' && (
                <div>
                  <label className={labelCls} htmlFor="linea-pesos">
                    12 pesos
                  </label>
                  <input
                    id="linea-pesos"
                    className={`${inputCls} w-64`}
                    placeholder="1,1,2,2,1,1,0,0,1,1,1,1"
                    value={linea.pesos}
                    onChange={(e) =>
                      setLinea({ ...linea, pesos: e.target.value })
                    }
                  />
                </div>
              )}
              <button
                className={btnPrimaryCls}
                disabled={guardarLinea.isPending}
                onClick={enviarLinea}
              >
                Guardar línea
              </button>
            </div>
          )}
        </section>
      )}

      {seguible && (
        <section className="mb-6 rounded-2xl border border-gray-200 bg-white p-4">
          <div className="mb-3 flex flex-wrap items-center gap-3">
            <h2 className="text-sm font-semibold">Seguimiento hasta</h2>
            <select
              aria-label="Mes de seguimiento"
              className={selectCls}
              value={mes}
              onChange={(e) => setMes(Number(e.target.value))}
            >
              {MESES_CORTOS.map((m, i) => (
                <option key={m} value={i + 1}>
                  {m}
                </option>
              ))}
            </select>
          </div>
          {seguimiento.error && (
            <ErrorBanner message={seguimiento.error.message} />
          )}
          {seguimiento.data && (
            <div className="overflow-x-auto">
              <table className="w-full text-sm" data-testid="seguimiento-plan">
                <thead className="bg-gray-50/60">
                  <tr>
                    <th className={thCls}>Centro</th>
                    <th className={`${thCls} text-right`}>Plan a la fecha</th>
                    <th className={`${thCls} text-right`}>Real</th>
                    <th className={`${thCls} text-right`}>Comprometido</th>
                    <th className={`${thCls} text-right`}>Disponible año</th>
                    <th className={`${thCls} text-right`}>Consumo</th>
                    <th className={thCls}>Semáforo</th>
                  </tr>
                </thead>
                <tbody>
                  {seguimiento.data.centros.map((c) => (
                    <tr key={c.centroId} className="border-t border-gray-100">
                      <td className="px-3 py-2">
                        {c.codigo} · {c.nombre}
                      </td>
                      <td className={tdNum}>
                        {eurosCentimos(c.planHastaCentimos)}
                      </td>
                      <td className={tdNum}>
                        {eurosCentimos(c.realHastaCentimos)}
                      </td>
                      <td className={tdNum}>
                        {eurosCentimos(c.comprometidoCentimos)}
                      </td>
                      <td className={tdNum}>
                        {eurosCentimos(c.disponibleAnualCentimos)}
                      </td>
                      <td className={tdNum}>{pctBps(c.consumoBp)}</td>
                      <td className="px-3 py-2">
                        <span
                          className={`rounded-full px-2 py-0.5 text-xs font-medium ${ESTILO_SEMAFORO[c.semaforo]}`}
                        >
                          {TEXTO_SEMAFORO[c.semaforo]}
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <p className="mt-3 text-sm text-gray-600">
                Compras sobre ventas:{' '}
                {pctBps(seguimiento.data.ratioCompras.agregado.ratioBp)}{' '}
                (objetivo{' '}
                {pctBps(seguimiento.data.ratioCompras.agregado.objetivoBp)})
              </p>
            </div>
          )}
        </section>
      )}

      {seleccionado && (planes.data?.length ?? 0) > 1 && (
        <section className="mb-6 rounded-2xl border border-gray-200 bg-white p-4">
          <div className="mb-3 flex flex-wrap items-center gap-3">
            <h2 className="text-sm font-semibold">Comparar con</h2>
            <select
              aria-label="Comparar con"
              className={selectCls}
              value={conId}
              onChange={(e) => setConId(e.target.value)}
            >
              <option value="">—</option>
              {(planes.data ?? [])
                .filter((p) => p.id !== idActual)
                .map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.nombre} · {p.tipo}
                  </option>
                ))}
            </select>
          </div>
          {comparacion.data && (
            <table className="w-full text-sm" data-testid="comparacion-plan">
              <thead className="bg-gray-50/60">
                <tr>
                  <th className={thCls}>Centro</th>
                  <th className={thCls}>Clase</th>
                  <th className={`${thCls} text-right`}>Este plan</th>
                  <th className={`${thCls} text-right`}>Comparado</th>
                  <th className={`${thCls} text-right`}>Diferencia</th>
                </tr>
              </thead>
              <tbody>
                {comparacion.data.filas.map((f) => (
                  <tr
                    key={`${f.centroId}-${f.clase}`}
                    className="border-t border-gray-100"
                  >
                    <td className="px-3 py-2">{nombreCentro(f.centroId)}</td>
                    <td className="px-3 py-2">{f.clase}</td>
                    <td className={tdNum}>
                      {eurosCentimos(f.importeACentimos)}
                    </td>
                    <td className={tdNum}>
                      {eurosCentimos(f.importeBCentimos)}
                    </td>
                    <td className={tdNum}>
                      {eurosCentimos(f.diferenciaCentimos)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </section>
      )}

      <section className="mb-6 rounded-2xl border border-gray-200 bg-white p-4">
        <h2 className="mb-3 text-sm font-semibold">¿Cuánto queda?</h2>
        <div className="flex flex-wrap items-end gap-3">
          <div>
            <label className={labelCls} htmlFor="consulta-centro">
              Centro
            </label>
            <select
              id="consulta-centro"
              className={selectCls}
              value={consulta.centroId}
              onChange={(e) =>
                setConsulta({ ...consulta, centroId: e.target.value })
              }
            >
              <option value="">—</option>
              {(centros.data ?? []).map((c) => (
                <option key={c.id} value={c.id}>
                  {c.codigo} · {c.nombre}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className={labelCls} htmlFor="consulta-fecha">
              Fecha
            </label>
            <input
              id="consulta-fecha"
              type="date"
              className={inputCls}
              value={consulta.fecha}
              onChange={(e) =>
                setConsulta({ ...consulta, fecha: e.target.value })
              }
            />
          </div>
          <div>
            <label className={labelCls} htmlFor="consulta-importe">
              Gasto previsto (€, opcional)
            </label>
            <input
              id="consulta-importe"
              className={`${inputCls} w-36`}
              inputMode="decimal"
              value={consulta.importe}
              onChange={(e) =>
                setConsulta({ ...consulta, importe: e.target.value })
              }
            />
          </div>
          <button
            className={btnGhostCls}
            disabled={!consulta.centroId || preguntar.isPending}
            onClick={() => {
              if (consulta.centroId && !preguntar.isPending) preguntar.mutate();
            }}
          >
            Consultar
          </button>
        </div>
        {preguntar.data && (
          <div className="mt-3 text-sm" data-testid="resultado-disponible">
            {preguntar.data.presupuesto ? (
              <p>
                Disponible:{' '}
                <strong>
                  {eurosCentimos(
                    preguntar.data.presupuesto.disponibleAntesCentimos,
                  )}
                </strong>{' '}
                · tras el gasto{' '}
                {eurosCentimos(
                  preguntar.data.presupuesto.disponibleTrasCentimos,
                )}{' '}
                · resultado <strong>{preguntar.data.resultado}</strong>
              </p>
            ) : (
              <p>
                Sin plan aprobado para ese centro ({preguntar.data.resultado}).
              </p>
            )}
          </div>
        )}
      </section>

      <section className="rounded-2xl border border-gray-200 bg-white p-4">
        <h2 className="mb-3 text-sm font-semibold">Reglas de control</h2>
        <table className="mb-4 w-full text-sm" data-testid="reglas-plan">
          <thead className="bg-gray-50/60">
            <tr>
              <th className={thCls}>Tipo</th>
              <th className={thCls}>Nivel</th>
              <th className={thCls}>Ámbito</th>
              <th className={`${thCls} text-right`}>Umbral</th>
              <th className={thCls}>Activa</th>
            </tr>
          </thead>
          <tbody>
            {(reglas.data ?? []).map((r) => (
              <tr key={r.id} className="border-t border-gray-100">
                <td className="px-3 py-2">{r.tipo}</td>
                <td className="px-3 py-2">{r.nivel}</td>
                <td className="px-3 py-2">
                  {r.clase ?? (r.centroId ? nombreCentro(r.centroId) : 'Todos')}
                </td>
                <td className={tdNum}>
                  {r.umbralCentimos !== null
                    ? eurosCentimos(r.umbralCentimos)
                    : `${r.umbralPct ?? '—'} %`}
                </td>
                <td className="px-3 py-2">
                  <input
                    type="checkbox"
                    aria-label={`Regla ${r.tipo} activa`}
                    checked={r.activa}
                    disabled={!gestiona || alternarRegla.isPending}
                    onChange={() => {
                      if (gestiona && !alternarRegla.isPending)
                        alternarRegla.mutate(r);
                    }}
                  />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        {gestiona && (
          <div className="flex flex-wrap items-end gap-3">
            <div>
              <label className={labelCls} htmlFor="regla-tipo">
                Tipo
              </label>
              <select
                id="regla-tipo"
                className={selectCls}
                value={regla.tipo}
                onChange={(e) => {
                  const tipo = e.target.value as typeof regla.tipo;
                  setRegla({
                    ...regla,
                    tipo,
                    umbral: tipo === 'presupuesto' ? '0' : '',
                  });
                }}
              >
                <option value="presupuesto">Presupuesto del centro</option>
                <option value="cuenta_cajon">Cuenta cajón</option>
              </select>
            </div>
            <div>
              <label className={labelCls} htmlFor="regla-nivel">
                Nivel
              </label>
              <select
                id="regla-nivel"
                className={selectCls}
                value={regla.nivel}
                onChange={(e) =>
                  setRegla({
                    ...regla,
                    nivel: e.target.value as NivelControlPlan,
                  })
                }
              >
                {NIVELES_CONTROL_PLAN.map((n) => (
                  <option key={n} value={n}>
                    {n}
                  </option>
                ))}
              </select>
            </div>
            {regla.tipo === 'presupuesto' ? (
              <div>
                <label className={labelCls} htmlFor="regla-centro">
                  Centro (vacío = todos)
                </label>
                <select
                  id="regla-centro"
                  className={selectCls}
                  value={regla.centroId}
                  onChange={(e) =>
                    setRegla({ ...regla, centroId: e.target.value })
                  }
                >
                  <option value="">Todos</option>
                  {(centros.data ?? []).map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.codigo} · {c.nombre}
                    </option>
                  ))}
                </select>
              </div>
            ) : (
              <div>
                <label className={labelCls} htmlFor="regla-clase">
                  Cuenta (prefijo 6…)
                </label>
                <input
                  id="regla-clase"
                  className={`${inputCls} w-24`}
                  value={regla.clase}
                  onChange={(e) =>
                    setRegla({ ...regla, clase: e.target.value })
                  }
                />
              </div>
            )}
            <div>
              <label className={labelCls} htmlFor="regla-umbral">
                {regla.tipo === 'presupuesto' ? 'Tolerancia (%)' : 'Umbral (€)'}
              </label>
              <input
                id="regla-umbral"
                className={`${inputCls} w-28`}
                inputMode="decimal"
                value={regla.umbral}
                onChange={(e) => setRegla({ ...regla, umbral: e.target.value })}
              />
            </div>
            <button
              className={btnPrimaryCls}
              disabled={crearRegla.isPending}
              onClick={() => {
                if (gestiona && !crearRegla.isPending) crearRegla.mutate();
              }}
            >
              Crear regla
            </button>
          </div>
        )}
      </section>
    </div>
  );
}
