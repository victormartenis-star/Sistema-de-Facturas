'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import Link from 'next/link';
import { useRef, useState } from 'react';
import {
  ACCION_CONTROL_PRL_CAE_LABELS,
  MODOS_CONTROL_PRL_CAE,
  MODO_CONTROL_PRL_CAE_LABELS,
  type AlertaPrlCaeDto,
  type ConfigPrlCaeUpdateInput,
  type ModoControlPrlCae,
  type TotalesLaboralesDto,
} from '@erp/shared';
import { formatEur, laboralApi, projectsApi } from '@/lib/api';
import { nuevoUuid } from '@/lib/api-error';
import { usePermisos } from '@/lib/permisos';
import { useAvisarError, useToast } from '@/components/toast';
import { IconShield } from '@/components/icons';
import {
  EmptyState,
  ErrorBanner,
  PageHeader,
  TableSkeleton,
  btnGhostCls,
  fieldCls,
  selectCls,
} from '@/components/ui';

/**
 * Control PRL/CAE configurable e imputación laboral (Fase 27): modo de
 * bloqueo por acción, alertas trazables de intentos bloqueados o permitidos
 * con aviso, y horas/coste de la obra separando aprobado y pendiente, propio
 * y subcontrata, e importe cubierto por certificaciones (sin duplicar).
 * Permisos comprobados antes de cada acción (la autoridad es la API).
 */

const CAMPOS_MODO = [
  ['modoPartes', 'Imputar y aprobar horas'],
  ['modoAsignaciones', 'Asignar personal'],
  ['modoCertificaciones', 'Aprobar certificaciones de subcontrata'],
] as const;

function Totales({ t }: { t: TotalesLaboralesDto }) {
  return (
    <span className="tabular-nums">
      {t.partes} partes · {t.horas} h · {formatEur(t.coste)}
    </span>
  );
}

export default function ControlLaboralPage() {
  const toast = useToast();
  const qc = useQueryClient();
  const avisarError = useAvisarError();
  const { can } = usePermisos();
  const [projectId, setProjectId] = useState('');
  const [desde, setDesde] = useState('');
  const [hasta, setHasta] = useState('');
  const [estadoAlerta, setEstadoAlerta] = useState('abierta');
  const [notas, setNotas] = useState<Record<string, string>>({});
  const claveRevision = useRef(nuevoUuid());

  const puedeConfigurar = can('cambiarEstado', 'cae');
  const puedeRevisar = can('cambiarEstado', 'cae');

  const refrescar = () => void qc.invalidateQueries({ queryKey: ['laboral'] });

  const obras = useQuery({
    queryKey: ['projects', '', ''],
    queryFn: () => projectsApi.list('', ''),
    staleTime: 5 * 60_000,
  });
  const config = useQuery({
    queryKey: ['laboral', 'configuracion'],
    queryFn: () => laboralApi.configuracion(),
  });
  const alertas = useQuery({
    queryKey: ['laboral', 'alertas', projectId, estadoAlerta],
    queryFn: () =>
      laboralApi.alertas({
        projectId: projectId || undefined,
        estado: estadoAlerta || undefined,
      }),
  });
  const imputacion = useQuery({
    queryKey: ['laboral', 'imputacion', projectId, desde, hasta],
    queryFn: () =>
      laboralApi.imputacion(projectId, desde || undefined, hasta || undefined),
    enabled: Boolean(projectId) && (!desde || !hasta || desde <= hasta),
  });

  const configurar = useMutation({
    mutationFn: (input: ConfigPrlCaeUpdateInput) =>
      laboralApi.configurar(input, config.data?.version),
    onSuccess: () => {
      refrescar();
      toast('Configuración PRL/CAE guardada');
    },
    onError: (err) => avisarError(err, refrescar),
  });
  const revisar = useMutation({
    mutationFn: (a: AlertaPrlCaeDto) =>
      laboralApi.revisarAlerta(
        a.id,
        (notas[a.id] ?? '').trim(),
        a.version,
        claveRevision.current,
      ),
    onSuccess: (r) => {
      claveRevision.current = nuevoUuid();
      setNotas((n) => ({ ...n, [r.id]: '' }));
      refrescar();
      toast('Alerta revisada');
    },
    onError: (err) => avisarError(err, refrescar),
  });

  const guardar = (input: ConfigPrlCaeUpdateInput) => {
    if (!puedeConfigurar || configurar.isPending) return;
    configurar.mutate(input);
  };
  const marcarRevisada = (a: AlertaPrlCaeDto) => {
    if (!puedeRevisar || revisar.isPending) return;
    if (!(notas[a.id] ?? '').trim()) {
      toast('Indica una nota para revisar la alerta');
      return;
    }
    revisar.mutate(a);
  };

  const c = config.data;
  const imp = imputacion.data;

  return (
    <div className="space-y-6">
      <PageHeader
        title="Control PRL/CAE e imputación laboral"
        subtitle="Modo de bloqueo por acción, alertas trazables y horas/coste de obra sin duplicar las certificaciones de subcontrata."
      />
      <Link href="/laboral" className="text-sm text-blue-700 hover:underline">
        ← Gestión laboral de obra
      </Link>

      <section className="rounded-lg border border-gray-200 p-4">
        <h2 className="mb-3 text-sm font-semibold">Configuración PRL/CAE</h2>
        {config.isError ? (
          <ErrorBanner message={(config.error as Error).message} />
        ) : !c ? (
          <TableSkeleton rows={2} />
        ) : (
          <div className="grid gap-3 sm:grid-cols-3">
            {CAMPOS_MODO.map(([campo, etiqueta]) => (
              <label key={campo} className="text-sm">
                <span className="mb-1 block text-xs text-gray-500">
                  {etiqueta}
                </span>
                <select
                  className={selectCls}
                  value={c[campo]}
                  disabled={!puedeConfigurar || configurar.isPending}
                  onChange={(ev) =>
                    guardar({ [campo]: ev.target.value as ModoControlPrlCae })
                  }
                >
                  {MODOS_CONTROL_PRL_CAE.map((m) => (
                    <option key={m} value={m}>
                      {MODO_CONTROL_PRL_CAE_LABELS[m]}
                    </option>
                  ))}
                </select>
              </label>
            ))}
            <label className="flex items-center gap-2 text-sm">
              <input
                type="checkbox"
                checked={c.exigirTc}
                disabled={!puedeConfigurar || configurar.isPending}
                onChange={(ev) => guardar({ exigirTc: ev.target.checked })}
              />
              Exigir TC1/TC2 (RLC/RNT) a las subcontratas
            </label>
            <label className="text-sm">
              <span className="mb-1 block text-xs text-gray-500">
                Preaviso de caducidad (días)
              </span>
              <input
                type="number"
                min={0}
                max={365}
                className={fieldCls}
                defaultValue={c.diasAviso}
                key={`dias-${c.version}`}
                disabled={!puedeConfigurar || configurar.isPending}
                onBlur={(ev) => {
                  const n = Number(ev.target.value);
                  if (
                    Number.isInteger(n) &&
                    n !== c.diasAviso &&
                    n >= 0 &&
                    n <= 365
                  )
                    guardar({ diasAviso: n });
                }}
              />
            </label>
            <p className="text-xs text-gray-500">
              {c.version > 0
                ? `Versión ${c.version}`
                : 'Valores por defecto (Fase 20): bloquea solo en obras con control activo.'}
            </p>
          </div>
        )}
      </section>

      <div className="flex flex-wrap items-end gap-3">
        <label className="text-sm">
          <span className="mb-1 block text-xs text-gray-500">Obra</span>
          <select
            className={selectCls}
            value={projectId}
            onChange={(ev) => setProjectId(ev.target.value)}
          >
            <option value="">Todas / selecciona una obra…</option>
            {(obras.data ?? []).map((o) => (
              <option key={o.id} value={o.id}>
                {o.code} · {o.name}
              </option>
            ))}
          </select>
        </label>
        <label className="text-sm">
          <span className="mb-1 block text-xs text-gray-500">Desde</span>
          <input
            type="date"
            className={fieldCls}
            value={desde}
            onChange={(ev) => setDesde(ev.target.value)}
          />
        </label>
        <label className="text-sm">
          <span className="mb-1 block text-xs text-gray-500">Hasta</span>
          <input
            type="date"
            className={fieldCls}
            value={hasta}
            onChange={(ev) => setHasta(ev.target.value)}
          />
        </label>
      </div>

      <section>
        <h2 className="mb-2 text-sm font-semibold">Imputación laboral</h2>
        {!projectId ? (
          <EmptyState
            icon={<IconShield size={20} />}
            title="Selecciona una obra para ver su imputación laboral"
          />
        ) : imputacion.isError ? (
          <ErrorBanner message={(imputacion.error as Error).message} />
        ) : !imp ? (
          <TableSkeleton rows={3} />
        ) : (
          <div className="space-y-3 text-sm">
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="rounded-lg border border-gray-200 p-3">
                <p className="text-xs text-gray-500">Aprobado</p>
                <Totales t={imp.aprobado} />
                <p className="mt-1 text-xs text-gray-500">
                  Propio: <Totales t={imp.propio.aprobado} /> · Subcontrata:{' '}
                  <Totales t={imp.subcontrata.aprobado} />
                </p>
              </div>
              <div className="rounded-lg border border-amber-200 bg-amber-50 p-3">
                <p className="text-xs text-amber-700">
                  Pendiente de aprobar (no es coste)
                </p>
                <Totales t={imp.pendiente} />
              </div>
              <div className="rounded-lg bg-emerald-50 p-3">
                <p className="text-xs text-emerald-700">
                  Coste imputable a la obra
                </p>
                <p className="text-lg font-semibold tabular-nums">
                  {formatEur(imp.costeImputableObra)}
                </p>
              </div>
              <div className="rounded-lg bg-gray-50 p-3">
                <p className="text-xs text-gray-600">
                  Cubierto por certificaciones de subcontrata (informativo)
                </p>
                <p className="text-lg font-semibold tabular-nums">
                  {formatEur(imp.costeCubiertoCertificacion)}
                </p>
              </div>
            </div>
            {imp.porSubcontrata.length > 0 && (
              <table className="w-full text-left text-sm">
                <thead className="text-xs text-gray-500">
                  <tr>
                    <th className="py-1">Subcontrata</th>
                    <th className="text-right">Horas aprobadas</th>
                    <th className="text-right">Pendientes</th>
                    <th className="text-right">Certificadas</th>
                    <th className="text-right">Coste informativo</th>
                  </tr>
                </thead>
                <tbody>
                  {imp.porSubcontrata.map((s) => (
                    <tr
                      key={s.proveedorId}
                      className="border-t border-gray-100"
                    >
                      <td className="py-1">{s.proveedorNombre ?? '—'}</td>
                      <td className="text-right tabular-nums">
                        {s.horasAprobadas}
                      </td>
                      <td className="text-right tabular-nums">
                        {s.horasPendientes}
                      </td>
                      <td className="text-right tabular-nums">
                        {s.horasVinculadas}
                      </td>
                      <td className="text-right tabular-nums">
                        {formatEur(s.costeInformativo)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        )}
      </section>

      <section>
        <div className="mb-2 flex items-center gap-3">
          <h2 className="text-sm font-semibold">Alertas PRL/CAE</h2>
          <select
            className={selectCls}
            value={estadoAlerta}
            onChange={(ev) => setEstadoAlerta(ev.target.value)}
          >
            <option value="abierta">Abiertas</option>
            <option value="revisada">Revisadas</option>
            <option value="">Todas</option>
          </select>
        </div>
        {alertas.isError ? (
          <ErrorBanner message={(alertas.error as Error).message} />
        ) : !alertas.data ? (
          <TableSkeleton rows={3} />
        ) : alertas.data.length === 0 ? (
          <EmptyState
            icon={<IconShield size={20} />}
            title="Sin alertas PRL/CAE"
          />
        ) : (
          <ul className="space-y-2">
            {alertas.data.map((a) => (
              <li
                key={a.id}
                className={`rounded-lg border p-3 text-sm ${
                  a.resultado === 'bloqueado'
                    ? 'border-red-200 bg-red-50'
                    : 'border-amber-200 bg-amber-50'
                }`}
              >
                <p className="font-medium">
                  {ACCION_CONTROL_PRL_CAE_LABELS[a.accion]} ·{' '}
                  {a.resultado === 'bloqueado'
                    ? 'Bloqueado'
                    : 'Permitido con aviso'}{' '}
                  · {a.fecha} · {a.projectCodigo ?? ''}
                </p>
                <p className="text-xs text-gray-600">
                  {[a.trabajadorNombre, a.proveedorNombre]
                    .filter(Boolean)
                    .join(' · ')}
                </p>
                {a.incidencias.map((i, n) => (
                  <p key={n} className="text-xs text-gray-700">
                    {i.mensaje}
                  </p>
                ))}
                {a.estado === 'revisada' ? (
                  <p className="mt-1 text-xs text-emerald-700">
                    Revisada: {a.nota}
                  </p>
                ) : (
                  puedeRevisar && (
                    <div className="mt-2 flex gap-2">
                      <input
                        className={fieldCls}
                        placeholder="Nota de revisión"
                        value={notas[a.id] ?? ''}
                        onChange={(ev) =>
                          setNotas((n) => ({ ...n, [a.id]: ev.target.value }))
                        }
                      />
                      <button
                        className={btnGhostCls}
                        disabled={revisar.isPending}
                        onClick={() => marcarRevisada(a)}
                      >
                        Marcar revisada
                      </button>
                    </div>
                  )
                )}
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
