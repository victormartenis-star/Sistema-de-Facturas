'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useRef, useState } from 'react';
import {
  FAMILIAS_COSTE_WHAT_IF,
  FAMILIA_COSTE_WHAT_IF_LABELS,
  type AlertaEjecutivaDto,
  type CuadroEjecutivoQuery,
  type EscenarioWhatIfDto,
  type FamiliaCosteWhatIf,
  type IndicadoresEvmDto,
  type ParametrosWhatIfInput,
  type SemaforoEjecutivo,
} from '@erp/shared';
import { analiticaEjecutivaApi, formatEur, projectsApi } from '@/lib/api';
import { nuevoUuid } from '@/lib/api-error';
import { useAuth } from '@/lib/auth';
import { usePermisos } from '@/lib/permisos';
import { useAvisarError, useToast } from '@/components/toast';
import { IconChart } from '@/components/icons';
import { PlanificacionObra } from '@/components/planificacion-obra';
import {
  EmptyState,
  ErrorBanner,
  PageHeader,
  TableSkeleton,
  btnGhostCls,
  btnPrimaryCls,
  fieldCls,
  selectCls,
} from '@/components/ui';

/**
 * Analítica ejecutiva (Fase 29): cuadro multiempresa con márgenes real y
 * proyectado, desviaciones, EVM, concentraciones y semáforos; EVM por obra
 * y periodo; y simulador what-if que nunca toca datos reales (instantáneas
 * reproducibles con If-Match e Idempotency-Key). Permisos comprobados antes
 * de cada acción; la autoridad es la API.
 */

const COLOR_SEMAFORO: Record<SemaforoEjecutivo, string> = {
  verde: 'bg-green-100 text-green-800',
  ambar: 'bg-amber-100 text-amber-800',
  rojo: 'bg-red-100 text-red-800',
};

function Semaforo({ s }: { s: SemaforoEjecutivo }) {
  return (
    <span
      className={`rounded px-2 py-0.5 text-xs font-medium ${COLOR_SEMAFORO[s]}`}
    >
      {s === 'ambar' ? 'ámbar' : s}
    </span>
  );
}

const indice = (v: number | null) => (v === null ? '—' : v.toFixed(4));
const eurOGuion = (v: number | null) => (v === null ? '—' : formatEur(v));

function Indicadores({ i }: { i: IndicadoresEvmDto }) {
  const filas: [string, string][] = [
    ['BAC', formatEur(i.bac)],
    ['PV', eurOGuion(i.pv)],
    ['EV', formatEur(i.ev)],
    ['AC', formatEur(i.ac)],
    ['CV = EV − AC', formatEur(i.cv)],
    ['SV = EV − PV', eurOGuion(i.sv)],
    ['CPI', indice(i.cpi)],
    ['SPI', indice(i.spi)],
    [`EAC (${i.origenEac})`, formatEur(i.eac)],
    ['ETC', formatEur(i.etc)],
    ['VAC', formatEur(i.vac)],
    [
      'Avance físico',
      i.avanceFisicoPct === null ? '—' : `${i.avanceFisicoPct} %`,
    ],
  ];
  return (
    <div className="space-y-2">
      <div className="grid gap-2 sm:grid-cols-4">
        {filas.map(([k, v]) => (
          <div key={k} className="rounded border border-gray-200 p-2">
            <div className="text-xs text-gray-500">{k}</div>
            <div className="text-sm font-semibold">{v}</div>
          </div>
        ))}
      </div>
      <div className="flex flex-wrap items-center gap-2 text-xs">
        <Semaforo s={i.semaforo} />
        {i.motivos.map((m) => (
          <span
            key={m}
            className="rounded bg-gray-100 px-2 py-0.5 text-gray-700"
          >
            {m}
          </span>
        ))}
      </div>
    </div>
  );
}

const PARAMS_VACIOS: ParametrosWhatIfInput = {
  costes: {},
  ritmoCertificacionPct: 100,
  diasCobro: 60,
  diasPago: 60,
  variacionPlazoMeses: 0,
  tipoFinanciacionPct: 0,
  saldoInicial: 0,
};

export default function AnaliticaEjecutivaPage() {
  const toast = useToast();
  const qc = useQueryClient();
  const avisarError = useAvisarError();
  const { user } = useAuth();
  const { can } = usePermisos();
  const puedeEscenarios = can('crear', 'escenario_what_if');
  const puedeCalcular = can('editar', 'escenario_what_if');
  const puedeBorrar = can('borrar', 'escenario_what_if');
  const verEscenarios =
    user?.role === 'admin' ||
    user?.role === 'gerente' ||
    user?.role === 'administracion' ||
    user?.role === 'lector';
  const verCuadro = verEscenarios || user?.role === 'obra';

  const [filtro, setFiltro] = useState<CuadroEjecutivoQuery>({
    sociedades: 'propia',
  });
  const [obraEvm, setObraEvm] = useState<string | null>(null);
  const [periodo, setPeriodo] = useState('');
  const [nombre, setNombre] = useState('');
  const [obrasSel, setObrasSel] = useState<string[]>([]);
  const [params, setParams] = useState<ParametrosWhatIfInput>(PARAMS_VACIOS);
  const [abierto, setAbierto] = useState<string | null>(null);
  const clave = useRef(nuevoUuid());
  const refrescar = () =>
    void qc.invalidateQueries({ queryKey: ['analitica-ejecutiva'] });

  const cuadro = useQuery({
    queryKey: ['analitica-ejecutiva', 'cuadro', filtro],
    queryFn: () => analiticaEjecutivaApi.cuadro(filtro),
    enabled: verCuadro,
  });
  const evm = useQuery({
    queryKey: ['analitica-ejecutiva', 'evm', obraEvm, periodo],
    queryFn: () => analiticaEjecutivaApi.evm(obraEvm!, periodo || undefined),
    enabled: verCuadro && Boolean(obraEvm),
  });
  const escenarios = useQuery({
    queryKey: ['analitica-ejecutiva', 'escenarios'],
    queryFn: () => analiticaEjecutivaApi.escenarios(),
    enabled: verEscenarios,
  });
  const obras = useQuery({
    queryKey: ['projects', 'list', '', ''],
    queryFn: () => projectsApi.list('', ''),
    enabled: verCuadro,
  });
  const verificacion = useQuery({
    queryKey: ['analitica-ejecutiva', 'verificar', abierto],
    queryFn: () => analiticaEjecutivaApi.verificar(abierto!),
    enabled: false,
  });

  const exito = (msg: string) => {
    clave.current = nuevoUuid();
    refrescar();
    toast(msg);
  };
  const fallo = (err: unknown) => avisarError(err, refrescar);

  const crear = useMutation({
    mutationFn: () =>
      analiticaEjecutivaApi.crear(
        { nombre: nombre.trim(), projectIds: obrasSel, parametros: params },
        clave.current,
      ),
    onSuccess: (e) => {
      setNombre('');
      setObrasSel([]);
      setParams(PARAMS_VACIOS);
      setAbierto(e.id);
      exito('Escenario creado');
    },
    onError: fallo,
  });
  const calcular = useMutation({
    mutationFn: (e: EscenarioWhatIfDto) =>
      analiticaEjecutivaApi.calcular(e.id, e.version, clave.current),
    onSuccess: (e) => {
      setAbierto(e.id);
      exito('Escenario calculado: instantánea guardada');
    },
    onError: fallo,
  });
  const eliminar = useMutation({
    mutationFn: (e: EscenarioWhatIfDto) =>
      analiticaEjecutivaApi.eliminar(e.id, e.version, clave.current),
    onSuccess: () => {
      setAbierto(null);
      exito('Escenario eliminado');
    },
    onError: fallo,
  });
  const ocupado = crear.isPending || calcular.isPending || eliminar.isPending;

  if (!verCuadro) return null;

  const versionValida = (v: number) => Number.isInteger(v) && v > 0;
  const guardar = () => {
    if (!puedeEscenarios || ocupado) return;
    if (!nombre.trim() || obrasSel.length === 0) {
      toast('Indica un nombre y al menos una obra');
      return;
    }
    crear.mutate();
  };
  const lanzarCalculo = (e: EscenarioWhatIfDto) => {
    if (!puedeCalcular || ocupado) return;
    if (!versionValida(e.version)) {
      toast('Versión del escenario no válida: recarga la página');
      return;
    }
    calcular.mutate(e);
  };
  const borrar = (e: EscenarioWhatIfDto) => {
    if (!puedeBorrar || ocupado) return;
    if (!versionValida(e.version)) {
      toast('Versión del escenario no válida: recarga la página');
      return;
    }
    if (!window.confirm(`¿Eliminar el escenario «${e.nombre}»?`)) return;
    eliminar.mutate(e);
  };
  const setCoste = (
    f: FamiliaCosteWhatIf,
    campo: 'pct' | 'importe',
    v: string,
  ) => {
    const n = Number(v) || 0;
    const actual = params.costes?.[f] ?? {};
    setParams({
      ...params,
      costes: { ...params.costes, [f]: { ...actual, [campo]: n } },
    });
  };
  const setNum = (campo: keyof ParametrosWhatIfInput, v: string) =>
    setParams({ ...params, [campo]: Number(v) || 0 });

  const c = cuadro.data;
  const detalle = (escenarios.data ?? []).find((e) => e.id === abierto) ?? null;

  return (
    <div className="space-y-6">
      <PageHeader
        title="Analítica ejecutiva"
        subtitle="EVM, márgenes y desviaciones de la cartera, con semáforos accionables y simulación de escenarios sin tocar los datos reales."
      />

      {/* ───────────── Cuadro ejecutivo ───────────── */}
      <section className="space-y-3 rounded-lg border border-gray-200 p-4">
        <div className="flex flex-wrap items-end gap-3">
          <label className="text-sm">
            <span className="mb-1 block text-xs text-gray-500">
              Corte a fecha
            </span>
            <input
              type="date"
              className={fieldCls}
              value={filtro.hasta ?? ''}
              onChange={(ev) =>
                setFiltro({ ...filtro, hasta: ev.target.value || undefined })
              }
            />
          </label>
          <label className="text-sm">
            <span className="mb-1 block text-xs text-gray-500">Sociedades</span>
            <select
              className={selectCls}
              value={filtro.sociedades ?? 'propia'}
              onChange={(ev) =>
                setFiltro({
                  ...filtro,
                  sociedades: ev.target.value as 'propia' | 'todas',
                })
              }
            >
              <option value="propia">Solo mi sociedad</option>
              <option value="todas">Todas las autorizadas</option>
            </select>
          </label>
          <label className="flex items-center gap-2 text-sm">
            <input
              type="checkbox"
              checked={filtro.soloAlertas === 'true'}
              onChange={(ev) =>
                setFiltro({
                  ...filtro,
                  soloAlertas: ev.target.checked ? 'true' : undefined,
                })
              }
            />
            Solo obras con alertas
          </label>
        </div>

        {cuadro.isLoading ? (
          <TableSkeleton rows={4} />
        ) : cuadro.error ? (
          <ErrorBanner message={(cuadro.error as Error).message} />
        ) : !c || c.sociedades.every((s) => s.obras.length === 0) ? (
          <EmptyState
            icon={<IconChart size={20} />}
            title="No hay obras visibles en tu perímetro"
          />
        ) : (
          <div className="space-y-6">
            {c.avisos.map((a) => (
              <p
                key={a}
                className="rounded bg-amber-50 p-2 text-sm text-amber-800"
              >
                {a}
              </p>
            ))}
            {c.totalGrupo && c.sociedades.length > 1 && (
              <div className="text-sm text-gray-700">
                Total grupo ({c.totalGrupo.moneda}): coste real{' '}
                {formatEur(c.totalGrupo.costeReal)} · margen real{' '}
                {formatEur(c.totalGrupo.margenReal)} · margen proyectado{' '}
                {eurOGuion(c.totalGrupo.margenProyectado)} · CPI{' '}
                {indice(c.totalGrupo.evm.cpi)}
              </div>
            )}
            {c.sociedades.map((s) => (
              <div key={s.companyId} className="space-y-3">
                <div className="flex flex-wrap items-center gap-3">
                  <h2 className="text-sm font-semibold">
                    {s.nombre} {s.propia ? '' : '(consolidada)'}
                  </h2>
                  {(['verde', 'ambar', 'rojo'] as const).map((k) => (
                    <span key={k} className="text-xs">
                      <Semaforo s={k} /> {s.semaforos[k]}
                    </span>
                  ))}
                </div>
                <div className="overflow-x-auto">
                  <table className="min-w-full text-sm">
                    <thead className="text-left text-xs text-gray-500">
                      <tr>
                        <th className="p-2">Obra</th>
                        <th className="p-2 text-right">Contrato</th>
                        <th className="p-2 text-right">Coste real</th>
                        <th className="p-2 text-right">Margen real</th>
                        <th className="p-2 text-right">Margen proyectado</th>
                        <th className="p-2 text-right">Desviación</th>
                        <th className="p-2 text-right">CPI</th>
                        <th className="p-2 text-right">SPI</th>
                        <th className="p-2">Estado</th>
                        <th className="p-2">Alertas</th>
                      </tr>
                    </thead>
                    <tbody>
                      {s.obras.map((o) => (
                        <tr
                          key={o.projectId}
                          className="border-t border-gray-100"
                        >
                          <td className="p-2">
                            <button
                              type="button"
                              className="text-left text-blue-700 hover:underline"
                              onClick={() => setObraEvm(o.projectId)}
                            >
                              {o.codigo} · {o.nombre}
                            </button>
                          </td>
                          <td className="p-2 text-right">
                            {eurOGuion(o.contrato)}
                          </td>
                          <td className="p-2 text-right">
                            {formatEur(o.costeReal)}
                          </td>
                          <td className="p-2 text-right">
                            {formatEur(o.margenReal)}
                          </td>
                          <td className="p-2 text-right">
                            {eurOGuion(o.margenProyectado)}
                          </td>
                          <td className="p-2 text-right">
                            {formatEur(o.desviacion)}
                          </td>
                          <td className="p-2 text-right">
                            {indice(o.evm.cpi)}
                          </td>
                          <td className="p-2 text-right">
                            {indice(o.evm.spi)}
                          </td>
                          <td className="p-2">
                            <Semaforo s={o.semaforo} />
                          </td>
                          <td className="p-2 text-xs">
                            {o.alertas.map((a: AlertaEjecutivaDto) => (
                              <div key={a.codigo} title={a.codigo}>
                                {a.mensaje}
                              </div>
                            ))}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                <div className="grid gap-4 sm:grid-cols-2">
                  {(
                    [
                      [
                        'Concentración por proveedor',
                        s.concentraciones.proveedores,
                      ],
                      [
                        'Concentración por familia de coste',
                        s.concentraciones.familias,
                      ],
                    ] as const
                  ).map(([titulo, items]) => (
                    <div key={titulo}>
                      <h3 className="mb-1 text-xs font-semibold text-gray-600">
                        {titulo}
                      </h3>
                      {items.length === 0 ? (
                        <p className="text-xs text-gray-500">
                          Sin coste imputado
                        </p>
                      ) : (
                        <ul className="space-y-1 text-xs">
                          {items.map((i) => (
                            <li
                              key={i.clave}
                              className="flex justify-between gap-2"
                            >
                              <span>{i.nombre}</span>
                              <span>
                                {formatEur(i.importe)} ·{' '}
                                {i.pesoPct === null ? '—' : `${i.pesoPct} %`}
                              </span>
                            </li>
                          ))}
                        </ul>
                      )}
                    </div>
                  ))}
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      {obraEvm && obras.data?.some((obra) => obra.id === obraEvm) && (
        <PlanificacionObra key={obraEvm} obraId={obraEvm} />
      )}

      {/* ───────────── EVM por obra ───────────── */}
      {obraEvm && (
        <section className="space-y-3 rounded-lg border border-gray-200 p-4">
          <div className="flex flex-wrap items-end gap-3">
            <h2 className="text-sm font-semibold">
              EVM · {evm.data ? `${evm.data.codigo} ${evm.data.nombre}` : '…'}
            </h2>
            <label className="text-sm">
              <span className="mb-1 block text-xs text-gray-500">
                Periodo de corte
              </span>
              <input
                type="month"
                className={fieldCls}
                value={periodo}
                onChange={(ev) => setPeriodo(ev.target.value)}
              />
            </label>
            <button
              type="button"
              className={btnGhostCls}
              onClick={() => setObraEvm(null)}
            >
              Cerrar
            </button>
          </div>
          {evm.isLoading ? (
            <TableSkeleton rows={3} />
          ) : evm.error ? (
            <ErrorBanner message={(evm.error as Error).message} />
          ) : evm.data ? (
            <>
              <Indicadores i={evm.data.actual} />
              <div className="overflow-x-auto">
                <table className="min-w-full text-xs">
                  <thead className="text-left text-gray-500">
                    <tr>
                      <th className="p-1">Periodo</th>
                      <th className="p-1 text-right">PV mes</th>
                      <th className="p-1 text-right">EV mes</th>
                      <th className="p-1 text-right">AC mes</th>
                      <th className="p-1 text-right">CPI</th>
                      <th className="p-1 text-right">SPI</th>
                      <th className="p-1 text-right">EAC</th>
                    </tr>
                  </thead>
                  <tbody>
                    {evm.data.serie.map((p) => (
                      <tr key={p.periodo} className="border-t border-gray-100">
                        <td className="p-1">{p.periodo}</td>
                        <td className="p-1 text-right">
                          {eurOGuion(p.pvPeriodo)}
                        </td>
                        <td className="p-1 text-right">
                          {formatEur(p.evPeriodo)}
                        </td>
                        <td className="p-1 text-right">
                          {formatEur(p.acPeriodo)}
                        </td>
                        <td className="p-1 text-right">
                          {indice(p.indicadores.cpi)}
                        </td>
                        <td className="p-1 text-right">
                          {indice(p.indicadores.spi)}
                        </td>
                        <td className="p-1 text-right">
                          {formatEur(p.indicadores.eac)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          ) : null}
        </section>
      )}

      {/* ───────────── Simulador what-if ───────────── */}
      {verEscenarios && (
        <section className="space-y-4 rounded-lg border border-gray-200 p-4">
          <h2 className="text-sm font-semibold">Simulador what-if</h2>
          {puedeEscenarios && (
            <div className="space-y-3 rounded border border-gray-100 p-3">
              <input
                className={fieldCls}
                placeholder="Nombre del escenario"
                value={nombre}
                onChange={(ev) => setNombre(ev.target.value)}
              />
              <div className="max-h-40 space-y-1 overflow-y-auto text-sm">
                {(obras.data ?? []).map((o) => (
                  <label key={o.id} className="flex items-center gap-2">
                    <input
                      type="checkbox"
                      checked={obrasSel.includes(o.id)}
                      onChange={(ev) =>
                        setObrasSel(
                          ev.target.checked
                            ? [...obrasSel, o.id]
                            : obrasSel.filter((x) => x !== o.id),
                        )
                      }
                    />
                    {o.code} · {o.name}
                  </label>
                ))}
              </div>
              <div className="grid gap-3 sm:grid-cols-4">
                {FAMILIAS_COSTE_WHAT_IF.map((f) => (
                  <div key={f} className="text-sm">
                    <span className="mb-1 block text-xs text-gray-500">
                      {FAMILIA_COSTE_WHAT_IF_LABELS[f]}
                    </span>
                    <div className="flex gap-1">
                      <input
                        type="number"
                        step="0.01"
                        className={fieldCls}
                        placeholder="%"
                        value={params.costes?.[f]?.pct ?? ''}
                        onChange={(ev) => setCoste(f, 'pct', ev.target.value)}
                      />
                      <input
                        type="number"
                        step="0.01"
                        className={fieldCls}
                        placeholder="€"
                        value={params.costes?.[f]?.importe ?? ''}
                        onChange={(ev) =>
                          setCoste(f, 'importe', ev.target.value)
                        }
                      />
                    </div>
                  </div>
                ))}
                {(
                  [
                    ['ritmoCertificacionPct', 'Ritmo de certificación (%)'],
                    ['diasCobro', 'Días de cobro'],
                    ['diasPago', 'Días de pago'],
                    ['variacionPlazoMeses', 'Variación de plazo (meses)'],
                    ['tipoFinanciacionPct', 'Coste financiero anual (%)'],
                    ['saldoInicial', 'Saldo inicial (€)'],
                  ] as const
                ).map(([campo, etiqueta]) => (
                  <label key={campo} className="text-sm">
                    <span className="mb-1 block text-xs text-gray-500">
                      {etiqueta}
                    </span>
                    <input
                      type="number"
                      className={fieldCls}
                      value={String(params[campo] ?? 0)}
                      onChange={(ev) => setNum(campo, ev.target.value)}
                    />
                  </label>
                ))}
              </div>
              <button
                type="button"
                className={btnPrimaryCls}
                disabled={ocupado}
                onClick={guardar}
              >
                Crear escenario
              </button>
            </div>
          )}

          {escenarios.isLoading ? (
            <TableSkeleton rows={3} />
          ) : escenarios.error ? (
            <ErrorBanner message={(escenarios.error as Error).message} />
          ) : (escenarios.data ?? []).length === 0 ? (
            <EmptyState
              icon={<IconChart size={20} />}
              title="Aún no hay escenarios"
            />
          ) : (
            <table className="min-w-full text-sm">
              <thead className="text-left text-xs text-gray-500">
                <tr>
                  <th className="p-2">Escenario</th>
                  <th className="p-2">Alcance</th>
                  <th className="p-2">Estado</th>
                  <th className="p-2 text-right">Δ margen</th>
                  <th className="p-2" />
                </tr>
              </thead>
              <tbody>
                {(escenarios.data ?? []).map((e) => (
                  <tr key={e.id} className="border-t border-gray-100">
                    <td className="p-2">
                      <button
                        type="button"
                        className="text-blue-700 hover:underline"
                        onClick={() =>
                          setAbierto(abierto === e.id ? null : e.id)
                        }
                      >
                        {e.nombre}
                      </button>
                    </td>
                    <td className="p-2">
                      {e.alcance} ({e.projectIds.length})
                    </td>
                    <td className="p-2">{e.estado}</td>
                    <td className="p-2 text-right">
                      {eurOGuion(e.resultado?.totales.deltaMargen ?? null)}
                    </td>
                    <td className="flex justify-end gap-2 p-2">
                      {puedeEscenarios && (
                        <>
                          <button
                            type="button"
                            className={btnPrimaryCls}
                            disabled={ocupado}
                            onClick={() => lanzarCalculo(e)}
                          >
                            Calcular
                          </button>
                          <button
                            type="button"
                            className={btnGhostCls}
                            disabled={ocupado}
                            onClick={() => borrar(e)}
                          >
                            Eliminar
                          </button>
                        </>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}

          {detalle?.resultado && (
            <div className="space-y-3 rounded border border-gray-100 p-3 text-sm">
              <div className="flex flex-wrap items-center gap-3">
                <h3 className="font-semibold">{detalle.nombre}</h3>
                <span
                  className="font-mono text-xs text-gray-500"
                  title="Huella SHA-256"
                >
                  {detalle.huella?.slice(0, 16)}…
                </span>
                <button
                  type="button"
                  className={btnGhostCls}
                  onClick={() => void verificacion.refetch()}
                >
                  Verificar reproducibilidad
                </button>
                {verificacion.data && verificacion.data.id === detalle.id && (
                  <span
                    className={
                      verificacion.data.reproducible
                        ? 'text-green-700'
                        : 'text-red-700'
                    }
                  >
                    {verificacion.data.reproducible
                      ? 'Reproducible'
                      : 'No reproducible'}
                  </span>
                )}
                {verificacion.error && (
                  <ErrorBanner
                    message={(verificacion.error as Error).message}
                  />
                )}
              </div>
              <div className="grid gap-2 sm:grid-cols-4">
                {(
                  [
                    ['EAC base', formatEur(detalle.resultado.totales.eacBase)],
                    [
                      'EAC simulada',
                      formatEur(detalle.resultado.totales.eacSimulado),
                    ],
                    [
                      'Δ margen',
                      eurOGuion(detalle.resultado.totales.deltaMargen),
                    ],
                    [
                      'Coste financiero',
                      formatEur(detalle.resultado.totales.costeFinanciero),
                    ],
                    [
                      'Margen tras financiación',
                      eurOGuion(
                        detalle.resultado.totales.margenTrasFinanciacion,
                      ),
                    ],
                    [
                      'Necesidad máx. financiación',
                      formatEur(
                        detalle.resultado.totales.necesidadMaximaFinanciacion,
                      ),
                    ],
                    [
                      'Meses en negativo',
                      String(detalle.resultado.totales.mesesSaldoNegativo),
                    ],
                    [
                      'Saldo final',
                      formatEur(detalle.resultado.totales.saldoFinal),
                    ],
                  ] as const
                ).map(([k, v]) => (
                  <div key={k} className="rounded border border-gray-200 p-2">
                    <div className="text-xs text-gray-500">{k}</div>
                    <div className="font-semibold">{v}</div>
                  </div>
                ))}
              </div>
              <div className="overflow-x-auto">
                <table className="min-w-full text-xs">
                  <thead className="text-left text-gray-500">
                    <tr>
                      <th className="p-1">Periodo</th>
                      <th className="p-1 text-right">Certificado</th>
                      <th className="p-1 text-right">Cobros</th>
                      <th className="p-1 text-right">Pagos</th>
                      <th className="p-1 text-right">Intereses</th>
                      <th className="p-1 text-right">Saldo</th>
                    </tr>
                  </thead>
                  <tbody>
                    {detalle.resultado.flujos.map((f) => (
                      <tr key={f.mes} className="border-t border-gray-100">
                        <td className="p-1">{f.periodo}</td>
                        <td className="p-1 text-right">
                          {formatEur(f.certificado)}
                        </td>
                        <td className="p-1 text-right">
                          {formatEur(f.cobros)}
                        </td>
                        <td className="p-1 text-right">{formatEur(f.pagos)}</td>
                        <td className="p-1 text-right">
                          {formatEur(f.interes)}
                        </td>
                        <td className="p-1 text-right">{formatEur(f.saldo)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </section>
      )}
    </div>
  );
}
