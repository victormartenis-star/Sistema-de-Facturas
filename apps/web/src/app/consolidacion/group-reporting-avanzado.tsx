'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useRef, useState } from 'react';
import {
  CLASE_CASACION_LABELS,
  CLASES_CASACION_INTRAGRUPO,
  type DeterioroFondoComercioDto,
  type EliminacionIntragrupoDto,
  type LineaNofcac,
} from '@erp/shared';
import {
  descargarEstadosNofcac,
  formatDate,
  formatEur,
  holdingApi,
} from '@/lib/api';
import { nuevoUuid } from '@/lib/api-error';
import { usePermisos } from '@/lib/permisos';
import { useAvisarError, useToast } from '@/components/toast';
import {
  ErrorBanner,
  TableSkeleton,
  btnGhostCls,
  btnPrimaryCls,
  fieldCls,
  labelCls,
} from '@/components/ui';

type Pestana = 'casacion' | 'fondo' | 'nofcac';
const PESTANAS: { id: Pestana; texto: string }[] = [
  { id: 'casacion', texto: 'Casación intragrupo' },
  { id: 'fondo', texto: 'Fondo de comercio' },
  { id: 'nofcac', texto: 'Estados NOFCAC' },
];

/** Mutación con guarda de envío único e Idempotency-Key estable entre reintentos. */
function useEnvio<A, T>(
  fn: (args: A, clave: string) => Promise<T>,
  ok: (r: T) => void,
) {
  const clave = useRef(nuevoUuid());
  const qc = useQueryClient();
  const refrescar = () => void qc.invalidateQueries({ queryKey: ['holding'] });
  const avisarError = useAvisarError();
  const m = useMutation({
    mutationFn: (args: A) => fn(args, clave.current),
    onSuccess: (r) => {
      clave.current = nuevoUuid();
      refrescar();
      ok(r);
    },
    onError: (err) => avisarError(err, refrescar),
  });
  return {
    pendiente: m.isPending,
    enviar: (args: A) => {
      if (!m.isPending) m.mutate(args);
    },
  };
}

/**
 * Group Reporting avanzado (Fase 18): casación intragrupo con eliminaciones
 * aplicadas, fondo de comercio (amortización y deterioro) y estados NOFCAC.
 * Las acciones exigen gestionar el grupo y permiso de edición contable.
 */
export function GroupReportingAvanzado({
  grupoId,
  periodo,
  gestiona,
  cerrado,
}: {
  grupoId: string;
  periodo: { desde: string; hasta: string };
  gestiona: boolean;
  cerrado: boolean;
}) {
  const [pestana, setPestana] = useState<Pestana>('casacion');
  const { can } = usePermisos();
  const puede = gestiona && !cerrado && can('editar', 'contabilidad');
  if (!grupoId) return null;
  return (
    <section className="mt-6">
      <div className="mb-2 flex flex-wrap items-center gap-2">
        <h2 className="mr-2 text-sm font-semibold">Group Reporting avanzado</h2>
        {PESTANAS.map((p) => (
          <button
            key={p.id}
            type="button"
            onClick={() => setPestana(p.id)}
            className={`rounded-md px-2 py-1 text-xs font-medium ${
              pestana === p.id
                ? 'bg-gray-900 text-white'
                : 'text-gray-600 hover:bg-gray-100'
            }`}
          >
            {p.texto}
          </button>
        ))}
      </div>
      {pestana === 'casacion' && (
        <Casacion grupoId={grupoId} periodo={periodo} puede={puede} />
      )}
      {pestana === 'fondo' && (
        <FondoComercio grupoId={grupoId} periodo={periodo} puede={puede} />
      )}
      {pestana === 'nofcac' && <Nofcac grupoId={grupoId} periodo={periodo} />}
    </section>
  );
}

/* ───────────────────────── casación intragrupo ───────────────────────── */

function Casacion({
  grupoId,
  periodo,
  puede,
}: {
  grupoId: string;
  periodo: { desde: string; hasta: string };
  puede: boolean;
}) {
  const toast = useToast();
  const { can } = usePermisos();
  const casacion = useQuery({
    queryKey: ['holding', 'casacion', grupoId, periodo.desde, periodo.hasta],
    queryFn: () => holdingApi.casacion(grupoId, periodo.desde, periodo.hasta),
    retry: false,
  });
  const eliminaciones = useQuery({
    queryKey: [
      'holding',
      'eliminaciones',
      grupoId,
      periodo.desde,
      periodo.hasta,
    ],
    queryFn: () =>
      holdingApi.eliminaciones(grupoId, periodo.desde, periodo.hasta),
    retry: false,
  });
  const aplicar = useEnvio(
    (_: null, clave) =>
      holdingApi.aplicarEliminaciones(grupoId, periodo, clave),
    (r) =>
      toast(
        `Eliminaciones: ${r.creadas} nuevas, ${r.sustituidas} sustituidas, ${r.sinCambios} sin cambios, ${r.anuladas} anuladas`,
      ),
  );
  const anular = useEnvio(
    (e: EliminacionIntragrupoDto, clave) =>
      holdingApi.anularEliminacion(
        grupoId,
        e.id,
        'Anulada desde la casación intragrupo',
        e.version,
        clave,
      ),
    () => toast('Eliminación anulada: vuelve a la eliminación viva'),
  );
  const nombre = (id: string) => {
    const par = casacion.data?.pares.find(
      (p) => p.vendedor === id || p.comprador === id,
    );
    if (!par) return id.slice(0, 8);
    return par.vendedor === id ? par.vendedorNombre : par.compradorNombre;
  };

  if (casacion.isLoading) return <TableSkeleton />;
  if (casacion.isError) {
    return <ErrorBanner message={(casacion.error as Error).message} />;
  }
  const c = casacion.data!;
  const aplicadas = (eliminaciones.data ?? []).filter(
    (e) => e.estado === 'aplicada',
  );
  return (
    <div className="grid gap-4">
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border bg-white p-3 text-sm shadow-sm">
        <span>
          {c.pares.length === 0
            ? 'Sin operaciones intragrupo en el periodo.'
            : c.conDiferencias
              ? 'Hay diferencias intragrupo: cada una queda explicada por partida.'
              : 'Todas las partidas intragrupo casan.'}{' '}
          {aplicadas.length > 0 &&
            `${aplicadas.length} eliminación(es) aplicada(s) en el periodo.`}
        </span>
        {puede && (
          <button
            type="button"
            className={btnPrimaryCls}
            disabled={aplicar.pendiente}
            onClick={() => {
              if (can('editar', 'contabilidad')) aplicar.enviar(null);
            }}
          >
            {aplicar.pendiente ? 'Aplicando…' : 'Aplicar eliminaciones'}
          </button>
        )}
      </div>
      {c.pares.map((p) => (
        <div
          key={`${p.vendedor}|${p.comprador}`}
          className="overflow-x-auto rounded-xl border bg-white shadow-sm"
        >
          <div className="flex flex-wrap justify-between gap-2 border-b px-3 py-2 text-sm">
            <span className="font-medium">
              {p.vendedorNombre} → {p.compradorNombre}
            </span>
            <span className="tabular-nums">
              Ventas {formatEur(p.ventas)} · compras {formatEur(p.compras)} ·{' '}
              <span
                className={
                  p.diferencia !== 0 ? 'font-semibold text-red-700' : ''
                }
              >
                diferencia {formatEur(p.diferencia)}
              </span>
            </span>
          </div>
          <div className="flex flex-wrap gap-3 border-b px-3 py-2 text-xs text-gray-600">
            {CLASES_CASACION_INTRAGRUPO.filter(
              (k) => p.porClase[k].partidas > 0,
            ).map((k) => (
              <span key={k}>
                {CLASE_CASACION_LABELS[k]}: {p.porClase[k].partidas} ·{' '}
                {formatEur(p.porClase[k].importe)}
              </span>
            ))}
          </div>
          <table className="w-full text-sm">
            <thead className="bg-gray-50 text-xs uppercase text-gray-500">
              <tr>
                <th className="px-3 py-2 text-left">Factura</th>
                <th className="px-3 py-2 text-left">Clase</th>
                <th className="px-3 py-2 text-right">Vendedor</th>
                <th className="px-3 py-2 text-right">Comprador</th>
                <th className="px-3 py-2 text-right">Diferencia</th>
                <th className="px-3 py-2 text-left">Explicación</th>
              </tr>
            </thead>
            <tbody className="divide-y">
              {p.partidas.map((x, i) => (
                <tr key={`${x.numero}-${i}`}>
                  <td className="px-3 py-2">{x.numero}</td>
                  <td className="px-3 py-2">
                    {CLASE_CASACION_LABELS[x.clase]}
                  </td>
                  <td className="px-3 py-2 text-right tabular-nums">
                    {x.vendedor
                      ? `${formatEur(x.vendedor.base)} · ${formatDate(x.vendedor.fecha)}`
                      : '—'}
                  </td>
                  <td className="px-3 py-2 text-right tabular-nums">
                    {x.comprador
                      ? `${formatEur(x.comprador.base)} · ${formatDate(x.comprador.fecha)}`
                      : '—'}
                  </td>
                  <td
                    className={`px-3 py-2 text-right tabular-nums ${x.impacto !== 0 ? 'text-red-700' : ''}`}
                  >
                    {formatEur(x.impacto)}
                  </td>
                  <td className="px-3 py-2 text-xs text-gray-600">
                    {x.explicacion}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ))}
      {eliminaciones.isError && (
        <ErrorBanner message={(eliminaciones.error as Error).message} />
      )}
      {(eliminaciones.data ?? []).length > 0 && (
        <ul className="divide-y rounded-xl border bg-white text-sm shadow-sm">
          {eliminaciones.data!.map((e) => (
            <li
              key={e.id}
              className={`flex flex-wrap items-center justify-between gap-2 px-3 py-2 ${e.estado === 'anulada' ? 'text-gray-400 line-through' : ''}`}
            >
              <span>
                {e.tipo === 'operaciones' ? 'Operaciones' : 'Saldos'}{' '}
                {nombre(e.vendedor)} → {nombre(e.comprador)} ·{' '}
                {formatEur(e.importe)}
                {e.diferencia !== 0 && ` · a 5550 ${formatEur(e.diferencia)}`}
              </span>
              {puede && e.estado === 'aplicada' && (
                <button
                  type="button"
                  className="text-xs text-red-700 hover:underline"
                  disabled={anular.pendiente}
                  onClick={() => {
                    if (can('editar', 'contabilidad')) anular.enviar(e);
                  }}
                >
                  Anular
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/* ───────────────────────── fondo de comercio ───────────────────────── */

function FondoComercio({
  grupoId,
  periodo,
  puede,
}: {
  grupoId: string;
  periodo: { desde: string; hasta: string };
  puede: boolean;
}) {
  const toast = useToast();
  const { can } = usePermisos();
  const [f, setF] = useState({
    companyId: '',
    fecha: periodo.hasta,
    importe: '',
    motivo: '',
  });
  const fc = useQuery({
    queryKey: [
      'holding',
      'fondo-comercio',
      grupoId,
      periodo.desde,
      periodo.hasta,
    ],
    queryFn: () =>
      holdingApi.fondoComercio(grupoId, periodo.desde, periodo.hasta),
    retry: false,
  });
  const registrar = useEnvio(
    (_: null, clave) =>
      holdingApi.registrarDeterioro(
        grupoId,
        {
          companyId: f.companyId,
          fecha: f.fecha,
          importe: Number(f.importe.replace(',', '.')),
          motivo: f.motivo.trim(),
        },
        clave,
      ),
    () => {
      toast('Deterioro registrado');
      setF({ ...f, importe: '', motivo: '' });
    },
  );
  const anular = useEnvio(
    (d: DeterioroFondoComercioDto, clave) =>
      holdingApi.anularDeterioro(
        grupoId,
        d.id,
        'Anulado desde el fondo de comercio',
        d.version,
        clave,
      ),
    () => toast('Deterioro anulado'),
  );

  if (fc.isLoading) return <TableSkeleton />;
  if (fc.isError) return <ErrorBanner message={(fc.error as Error).message} />;
  const g = fc.data!;
  if (g.sociedades.length === 0) {
    return (
      <p className="rounded-xl border bg-white p-3 text-sm text-gray-500">
        Ninguna dependiente con coste de inversión: sin primera consolidación ni
        fondo de comercio.
      </p>
    );
  }
  return (
    <div className="grid gap-4">
      <div className="overflow-x-auto rounded-xl border bg-white shadow-sm">
        <table className="w-full text-sm">
          <thead className="bg-gray-50 text-xs uppercase text-gray-500">
            <tr>
              <th className="px-3 py-2 text-left">Sociedad</th>
              <th className="px-3 py-2 text-right">PN a valor razonable</th>
              <th className="px-3 py-2 text-right">Socios externos</th>
              <th className="px-3 py-2 text-right">Fondo de comercio</th>
              <th className="px-3 py-2 text-right">Amortización periodo</th>
              <th className="px-3 py-2 text-right">Deterioro periodo</th>
              <th className="px-3 py-2 text-right">Valor neto</th>
            </tr>
          </thead>
          <tbody className="divide-y">
            {g.sociedades.map((s) => (
              <tr key={s.companyId}>
                <td className="px-3 py-2">
                  {s.nombre}
                  <span className="block text-xs text-gray-500">
                    {s.participacionPct} % · control{' '}
                    {formatDate(s.fechaAdquisicion)} ·{' '}
                    {s.vidaUtilMeses
                      ? `vida útil ${s.vidaUtilMeses} meses`
                      : 'sin amortizar'}
                    {s.diferenciaNegativa > 0 &&
                      ` · diferencia negativa ${formatEur(s.diferenciaNegativa)}`}
                  </span>
                </td>
                <td className="px-3 py-2 text-right tabular-nums">
                  {formatEur(s.patrimonioValorRazonable)}
                </td>
                <td className="px-3 py-2 text-right tabular-nums">
                  {formatEur(s.sociosExternosAdquisicion)}
                </td>
                <td className="px-3 py-2 text-right tabular-nums">
                  {formatEur(s.fondoComercio)}
                </td>
                <td className="px-3 py-2 text-right tabular-nums">
                  {formatEur(s.amortizacionPeriodo)}
                </td>
                <td className="px-3 py-2 text-right tabular-nums">
                  {formatEur(s.deterioroPeriodo)}
                </td>
                <td className="px-3 py-2 text-right font-semibold tabular-nums">
                  {formatEur(s.valorNetoCierre)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {g.sociedades.some((s) => s.deterioros.length > 0) && (
        <ul className="divide-y rounded-xl border bg-white text-sm shadow-sm">
          {g.sociedades.flatMap((s) =>
            s.deterioros.map((d) => (
              <li
                key={d.id}
                className={`flex flex-wrap items-center justify-between gap-2 px-3 py-2 ${d.estado === 'anulado' ? 'text-gray-400 line-through' : ''}`}
              >
                <span>
                  {formatDate(d.fecha)} · {s.nombre} · {d.motivo} ·{' '}
                  {formatEur(d.importe)}
                </span>
                {puede && d.estado === 'vigente' && (
                  <button
                    type="button"
                    className="text-xs text-red-700 hover:underline"
                    disabled={anular.pendiente}
                    onClick={() => {
                      if (can('editar', 'contabilidad')) anular.enviar(d);
                    }}
                  >
                    Anular
                  </button>
                )}
              </li>
            )),
          )}
        </ul>
      )}
      {puede && (
        <form
          className="grid gap-3 rounded-xl border bg-white p-3 shadow-sm sm:grid-cols-4"
          onSubmit={(ev) => {
            ev.preventDefault();
            if (can('editar', 'contabilidad')) registrar.enviar(null);
          }}
        >
          <div>
            <label className={labelCls} htmlFor="det-soc">
              Sociedad
            </label>
            <select
              id="det-soc"
              className={fieldCls}
              required
              value={f.companyId}
              onChange={(ev) => setF({ ...f, companyId: ev.target.value })}
            >
              <option value="">Selecciona</option>
              {g.sociedades
                .filter((s) => s.fondoComercio > 0)
                .map((s) => (
                  <option key={s.companyId} value={s.companyId}>
                    {s.nombre}
                  </option>
                ))}
            </select>
          </div>
          <div>
            <label className={labelCls} htmlFor="det-fecha">
              Fecha
            </label>
            <input
              id="det-fecha"
              type="date"
              className={fieldCls}
              required
              value={f.fecha}
              onChange={(ev) => setF({ ...f, fecha: ev.target.value })}
            />
          </div>
          <div>
            <label className={labelCls} htmlFor="det-imp">
              Pérdida por deterioro
            </label>
            <input
              id="det-imp"
              className={fieldCls}
              inputMode="decimal"
              required
              value={f.importe}
              onChange={(ev) => setF({ ...f, importe: ev.target.value })}
            />
          </div>
          <div>
            <label className={labelCls} htmlFor="det-mot">
              Motivo
            </label>
            <input
              id="det-mot"
              className={fieldCls}
              required
              minLength={3}
              maxLength={240}
              value={f.motivo}
              onChange={(ev) => setF({ ...f, motivo: ev.target.value })}
            />
          </div>
          <div className="flex justify-end sm:col-span-4">
            <button
              type="submit"
              className={btnPrimaryCls}
              disabled={registrar.pendiente}
            >
              {registrar.pendiente ? 'Guardando…' : 'Registrar deterioro'}
            </button>
          </div>
        </form>
      )}
    </div>
  );
}

/* ─────────────────────────── estados NOFCAC ─────────────────────────── */

function TablaNofcac({
  titulo,
  lineas,
}: {
  titulo: string;
  lineas: LineaNofcac[];
}) {
  return (
    <div className="overflow-x-auto rounded-xl border bg-white shadow-sm">
      <p className="border-b px-3 py-2 text-xs font-semibold uppercase text-gray-500">
        {titulo}
      </p>
      <table className="w-full text-sm">
        <tbody className="divide-y">
          {lineas.map((l) => (
            <tr key={l.clave} className={l.nivel === 0 ? 'bg-gray-50' : ''}>
              <td
                className={`py-1.5 pr-3 ${l.subtotal || l.nivel === 0 ? 'font-semibold' : ''}`}
                style={{ paddingLeft: `${0.75 + l.nivel}rem` }}
                title={l.cuentas
                  .map((c) => `${c.codigo}: ${c.importe}`)
                  .join('\n')}
              >
                {l.texto}
              </td>
              <td
                className={`px-3 py-1.5 text-right tabular-nums ${l.importe < 0 ? 'text-red-700' : ''} ${l.subtotal || l.nivel === 0 ? 'font-semibold' : ''}`}
              >
                {formatEur(l.importe)}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function Nofcac({
  grupoId,
  periodo,
}: {
  grupoId: string;
  periodo: { desde: string; hasta: string };
}) {
  const toast = useToast();
  const avisarError = useAvisarError();
  const { can } = usePermisos();
  const [descargando, setDescargando] = useState(false);
  const n = useQuery({
    queryKey: ['holding', 'nofcac', grupoId, periodo.desde, periodo.hasta],
    queryFn: () => holdingApi.nofcac(grupoId, periodo.desde, periodo.hasta),
    retry: false,
  });
  const exportar = async (formato: 'csv' | 'json') => {
    if (descargando || !can('exportar', 'contabilidad')) return;
    setDescargando(true);
    try {
      const sha = await descargarEstadosNofcac(
        grupoId,
        periodo.desde,
        periodo.hasta,
        formato,
      );
      toast(
        `Exportado (${formato.toUpperCase()})${sha ? ` · SHA-256 ${sha.slice(0, 12)}…` : ''}`,
      );
    } catch (err) {
      avisarError(err);
    } finally {
      setDescargando(false);
    }
  };

  if (n.isLoading) return <TableSkeleton />;
  if (n.isError) return <ErrorBanner message={(n.error as Error).message} />;
  const d = n.data!;
  return (
    <div className="grid gap-4">
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border bg-white p-3 text-sm shadow-sm">
        <span>
          NOFCAC (RD 1159/2010) · {d.monedaPresentacion} ·{' '}
          <span
            className={
              d.cuadraBalance ? 'text-green-700' : 'font-semibold text-red-700'
            }
          >
            {d.cuadraBalance ? 'balance cuadrado' : 'balance descuadrado'}
          </span>
          {d.cerrado && ' · periodo cerrado'}
        </span>
        <span className="flex gap-2">
          <button
            type="button"
            className={btnGhostCls}
            disabled={descargando}
            onClick={() => void exportar('csv')}
          >
            Exportar CSV
          </button>
          <button
            type="button"
            className={btnGhostCls}
            disabled={descargando}
            onClick={() => void exportar('json')}
          >
            Exportar JSON
          </button>
        </span>
      </div>
      {d.avisos.length > 0 && (
        <ul className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs text-amber-800">
          {d.avisos.map((a) => (
            <li key={a}>{a}</li>
          ))}
        </ul>
      )}
      <div className="grid gap-4 lg:grid-cols-2">
        <TablaNofcac titulo="Activo" lineas={d.activo} />
        <TablaNofcac
          titulo="Patrimonio neto y pasivo"
          lineas={d.patrimonioNetoPasivo}
        />
      </div>
      <TablaNofcac
        titulo="Cuenta de pérdidas y ganancias consolidada"
        lineas={d.pyg}
      />
    </div>
  );
}
