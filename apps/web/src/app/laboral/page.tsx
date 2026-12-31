'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import Link from 'next/link';
import { useRef, useState } from 'react';
import {
  ESTADO_CONTROL_PRL_CAE_LABELS,
  REQUISITO_PRL_TIPOS,
  REQUISITO_PRL_TIPO_LABELS,
  hoyMadrid,
  type EstadoControlPrlCae,
  type RequisitoPrlTipo,
  type ResultadoControlPrlCae,
} from '@erp/shared';
import { formatEur, laboralApi, projectsApi, trabajadoresApi } from '@/lib/api';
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
  btnPrimaryCls,
  fieldCls,
  selectCls,
} from '@/components/ui';

/**
 * Gestión laboral de obra (Fase 20): asignación de personal, documentación
 * PRL por trabajador, habilitación CAE de subcontratas y panel de estado con
 * el coste laboral imputado. Los permisos se comprueban antes de cada acción
 * (cosmético: la autoridad es la API).
 */

const TONO: Record<EstadoControlPrlCae, string> = {
  conforme: 'bg-emerald-50 text-emerald-700',
  con_avisos: 'bg-amber-50 text-amber-700',
  no_conforme: 'bg-red-50 text-red-700',
};

function Estado({ control }: { control: ResultadoControlPrlCae }) {
  return (
    <div>
      <span
        className={`inline-block rounded px-2 py-0.5 text-xs font-medium ${TONO[control.estado]}`}
      >
        {ESTADO_CONTROL_PRL_CAE_LABELS[control.estado]}
      </span>
      {[...control.bloqueos, ...control.avisos].map((i, n) => (
        <p key={n} className="mt-1 text-xs text-gray-600">
          {i.mensaje}
        </p>
      ))}
    </div>
  );
}

/** Mutación con guarda de envío único e Idempotency-Key estable entre reintentos. */
function useEnvio<A, T>(
  fn: (args: A, clave: string) => Promise<T>,
  ok: (r: T) => void,
) {
  const clave = useRef(nuevoUuid());
  const qc = useQueryClient();
  const refrescar = () => void qc.invalidateQueries({ queryKey: ['laboral'] });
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

export default function LaboralPage() {
  const toast = useToast();
  const { can } = usePermisos();
  const [projectId, setProjectId] = useState('');
  const [fecha, setFecha] = useState(hoyMadrid());
  const [trabajadorAsignar, setTrabajadorAsignar] = useState('');
  const [desde, setDesde] = useState(hoyMadrid());
  const [proveedorId, setProveedorId] = useState('');
  const [caeDesde, setCaeDesde] = useState(hoyMadrid());
  const [caeHasta, setCaeHasta] = useState('');
  const [trabajadorPrl, setTrabajadorPrl] = useState('');
  const [tipoPrl, setTipoPrl] = useState<RequisitoPrlTipo>('formacion_prl');
  const [emision, setEmision] = useState(hoyMadrid());
  const [caducidad, setCaducidad] = useState('');

  const puedePersonal = can('crear', 'personal_obra');
  const puedeCae = can('crear', 'cae');
  const puedeControl = can('cambiarEstado', 'cae');

  const obras = useQuery({
    queryKey: ['projects', '', ''],
    queryFn: () => projectsApi.list('', ''),
    staleTime: 5 * 60_000,
  });
  const trabajadores = useQuery({
    queryKey: ['trabajadores', undefined, true],
    queryFn: () => trabajadoresApi.list({ activo: true }),
  });
  const subcontratas = useQuery({
    queryKey: ['laboral', 'subcontratas'],
    queryFn: () => laboralApi.subcontratas(),
    enabled: puedeCae,
  });
  const estado = useQuery({
    queryKey: ['laboral', 'estado', projectId, fecha],
    queryFn: () => laboralApi.estado(projectId, fecha || undefined),
    enabled: Boolean(projectId),
  });
  const asignaciones = useQuery({
    queryKey: ['laboral', 'asignaciones', projectId],
    queryFn: () => laboralApi.asignaciones(projectId),
    enabled: Boolean(projectId),
  });
  const cae = useQuery({
    queryKey: ['laboral', 'cae', projectId],
    queryFn: () => laboralApi.cae(projectId),
    enabled: Boolean(projectId),
  });
  const prl = useQuery({
    queryKey: ['laboral', 'prl', trabajadorPrl, fecha],
    queryFn: () => laboralApi.requisitos(trabajadorPrl, fecha || undefined),
    enabled: Boolean(trabajadorPrl),
  });

  const control = useEnvio(
    (a: { activo: boolean; version: number }) =>
      laboralApi.fijarControl(projectId, a.activo, a.version),
    (r) =>
      toast(
        r.controlActivo
          ? 'Control PRL/CAE activado'
          : 'Control PRL/CAE desactivado',
      ),
  );
  const asignar = useEnvio(
    (_: void, clave: string) =>
      laboralApi.asignar(
        projectId,
        { trabajadorId: trabajadorAsignar, fechaDesde: desde },
        clave,
      ),
    (r) => {
      setTrabajadorAsignar('');
      toast(
        r.control?.estado === 'no_conforme'
          ? 'Asignado con documentación PRL/CAE pendiente (obra sin control bloqueante)'
          : 'Trabajador asignado a la obra',
      );
    },
  );
  const finalizar = useEnvio(
    (a: { id: string; version: number }, clave: string) =>
      laboralApi.finalizarAsignacion(
        a.id,
        { fechaHasta: fecha },
        a.version,
        clave,
      ),
    () => toast('Asignación finalizada'),
  );
  const habilitar = useEnvio(
    (_: void, clave: string) =>
      laboralApi.habilitarCae(
        projectId,
        { proveedorId, fechaDesde: caeDesde, fechaHasta: caeHasta },
        clave,
      ),
    () => {
      setProveedorId('');
      toast('Subcontrata habilitada (CAE)');
    },
  );
  const cambiarCae = useEnvio(
    (a: { id: string; version: number; suspender: boolean; motivo?: string }) =>
      laboralApi.editarCae(
        a.id,
        a.suspender
          ? { estado: 'suspendida', motivo: a.motivo }
          : { estado: 'habilitada' },
        a.version,
      ),
    () => toast('Habilitación CAE actualizada'),
  );
  const altaPrl = useEnvio(
    (_: void, clave: string) =>
      laboralApi.crearRequisito(
        trabajadorPrl,
        {
          tipo: tipoPrl,
          fechaEmision: emision,
          fechaCaducidad: caducidad || null,
        },
        clave,
      ),
    () => {
      setCaducidad('');
      toast('Requisito PRL registrado');
    },
  );
  const rechazarPrl = useEnvio(
    (a: { id: string; version: number; rechazado: boolean }) =>
      laboralApi.editarRequisito(a.id, { rechazado: a.rechazado }, a.version),
    () => toast('Requisito PRL actualizado'),
  );

  const e = estado.data;

  return (
    <div className="space-y-6">
      <PageHeader
        title="Gestión laboral de obra · PRL / CAE"
        subtitle="Asignación de personal, documentación PRL por trabajador, habilitación CAE de subcontratas y coste laboral imputado."
      />
      <Link
        href="/laboral/control"
        className="text-sm text-blue-700 hover:underline"
      >
        Control PRL/CAE configurable, alertas e imputación laboral →
      </Link>

      <div className="flex flex-wrap items-end gap-3">
        <label className="text-sm">
          <span className="mb-1 block text-xs text-gray-500">Obra</span>
          <select
            className={selectCls}
            value={projectId}
            onChange={(ev) => setProjectId(ev.target.value)}
          >
            <option value="">Selecciona una obra…</option>
            {(obras.data ?? []).map((o) => (
              <option key={o.id} value={o.id}>
                {o.code} · {o.name}
              </option>
            ))}
          </select>
        </label>
        <label className="text-sm">
          <span className="mb-1 block text-xs text-gray-500">
            Fecha de control
          </span>
          <input
            type="date"
            className={fieldCls}
            value={fecha}
            onChange={(ev) => setFecha(ev.target.value)}
          />
        </label>
      </div>

      {!projectId ? (
        <EmptyState
          icon={<IconShield size={20} />}
          title="Selecciona una obra para ver su estado laboral, PRL y CAE"
        />
      ) : estado.isError ? (
        <ErrorBanner message={(estado.error as Error).message} />
      ) : !e ? (
        <TableSkeleton rows={4} />
      ) : (
        <>
          <section className="grid gap-3 sm:grid-cols-4">
            <div className="rounded-lg border border-gray-200 p-3">
              <p className="text-xs text-gray-500">Control bloqueante</p>
              <p className="text-sm font-semibold">
                {e.controlActivo ? 'Activo' : 'Solo avisos'}
              </p>
              {puedeControl && (
                <button
                  className={`${btnGhostCls} mt-2`}
                  disabled={control.pendiente}
                  onClick={() =>
                    control.enviar({
                      activo: !e.controlActivo,
                      version: e.projectVersion,
                    })
                  }
                >
                  {e.controlActivo ? 'Desactivar' : 'Activar'}
                </button>
              )}
            </div>
            {(['conforme', 'con_avisos', 'no_conforme'] as const).map((k) => (
              <div key={k} className={`rounded-lg p-3 ${TONO[k]}`}>
                <p className="text-xs">{ESTADO_CONTROL_PRL_CAE_LABELS[k]}</p>
                <p className="text-lg font-semibold tabular-nums">
                  {e.resumen[k]}
                </p>
              </div>
            ))}
          </section>

          <section className="rounded-lg border border-gray-200 p-3 text-sm">
            <h2 className="mb-2 font-semibold">Coste laboral imputado</h2>
            <p>
              {e.costeLaboral.partes} partes ({e.costeLaboral.partesAprobados}{' '}
              aprobados) · {e.costeLaboral.horas} h ·{' '}
              {formatEur(e.costeLaboral.coste)} (aprobado{' '}
              {formatEur(e.costeLaboral.costeAprobado)})
            </p>
          </section>

          <section>
            <h2 className="mb-2 text-sm font-semibold">Personal asignado</h2>
            {puedePersonal && (
              <div className="mb-3 flex flex-wrap items-end gap-2">
                <select
                  className={selectCls}
                  value={trabajadorAsignar}
                  onChange={(ev) => setTrabajadorAsignar(ev.target.value)}
                >
                  <option value="">Trabajador…</option>
                  {(trabajadores.data ?? []).map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.nombre}
                    </option>
                  ))}
                </select>
                <input
                  type="date"
                  className={fieldCls}
                  value={desde}
                  onChange={(ev) => setDesde(ev.target.value)}
                />
                <button
                  className={btnPrimaryCls}
                  disabled={!trabajadorAsignar || asignar.pendiente}
                  onClick={() => asignar.enviar(undefined)}
                >
                  Asignar a la obra
                </button>
              </div>
            )}
            {asignaciones.isError && (
              <ErrorBanner message={(asignaciones.error as Error).message} />
            )}
            <table className="w-full text-sm">
              <thead>
                <tr className="text-left text-xs text-gray-500">
                  <th className="py-1">Trabajador</th>
                  <th>Vigencia</th>
                  <th>PRL / CAE en {e.fecha}</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {(asignaciones.data ?? []).map((a) => {
                  const ev = e.trabajadores.find(
                    (t) => t.asignacionId === a.id,
                  );
                  return (
                    <tr
                      key={a.id}
                      className="border-t border-gray-100 align-top"
                    >
                      <td className="py-2">
                        {a.trabajadorNombre}
                        {a.trabajadorTipo === 'subcontratado' && (
                          <span className="ml-1 text-xs text-gray-500">
                            (subcontrata)
                          </span>
                        )}
                      </td>
                      <td className="text-xs">
                        {a.fechaDesde} → {a.fechaHasta ?? 'abierta'}
                      </td>
                      <td>
                        {ev ? (
                          <Estado control={ev.control} />
                        ) : (
                          <span className="text-xs text-gray-400">
                            Fuera de vigencia
                          </span>
                        )}
                      </td>
                      <td className="text-right">
                        {puedePersonal && a.estado === 'activa' && (
                          <button
                            className="text-xs text-red-600 hover:text-red-800"
                            disabled={finalizar.pendiente}
                            onClick={() =>
                              finalizar.enviar({ id: a.id, version: a.version })
                            }
                          >
                            Finalizar en {fecha}
                          </button>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </section>

          <section>
            <h2 className="mb-2 text-sm font-semibold">Subcontratas (CAE)</h2>
            {puedeCae && (
              <div className="mb-3 flex flex-wrap items-end gap-2">
                <select
                  className={selectCls}
                  value={proveedorId}
                  onChange={(ev) => setProveedorId(ev.target.value)}
                >
                  <option value="">Subcontrata…</option>
                  {(subcontratas.data ?? [])
                    .filter((p) => p.tipo === 'subcontrata')
                    .map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.razonSocial}
                      </option>
                    ))}
                </select>
                <input
                  type="date"
                  className={fieldCls}
                  value={caeDesde}
                  onChange={(ev) => setCaeDesde(ev.target.value)}
                />
                <input
                  type="date"
                  className={fieldCls}
                  value={caeHasta}
                  onChange={(ev) => setCaeHasta(ev.target.value)}
                />
                <button
                  className={btnPrimaryCls}
                  disabled={!proveedorId || !caeHasta || habilitar.pendiente}
                  onClick={() => habilitar.enviar(undefined)}
                >
                  Habilitar en la obra
                </button>
              </div>
            )}
            <table className="w-full text-sm">
              <thead>
                <tr className="text-left text-xs text-gray-500">
                  <th className="py-1">Subcontrata</th>
                  <th>Habilitación</th>
                  <th>Estado en {e.fecha}</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {e.subcontratas.map((s) => {
                  const h = (cae.data ?? []).find(
                    (x) => x.proveedorId === s.proveedorId,
                  );
                  return (
                    <tr
                      key={s.proveedorId}
                      className="border-t border-gray-100 align-top"
                    >
                      <td className="py-2">{s.proveedorNombre}</td>
                      <td className="text-xs">
                        {h
                          ? `${h.fechaDesde} → ${h.fechaHasta} (${h.estado})`
                          : 'Sin habilitación'}
                      </td>
                      <td>
                        <Estado control={s.control} />
                      </td>
                      <td className="text-right">
                        {h && can('cambiarEstado', 'cae') && (
                          <button
                            className="text-xs text-amber-700 hover:text-amber-900"
                            disabled={cambiarCae.pendiente}
                            onClick={() => {
                              if (h.estado === 'habilitada') {
                                const motivo = window.prompt(
                                  'Motivo de la suspensión',
                                );
                                if (!motivo) return;
                                cambiarCae.enviar({
                                  id: h.id,
                                  version: h.version,
                                  suspender: true,
                                  motivo,
                                });
                              } else {
                                cambiarCae.enviar({
                                  id: h.id,
                                  version: h.version,
                                  suspender: false,
                                });
                              }
                            }}
                          >
                            {h.estado === 'habilitada'
                              ? 'Suspender'
                              : 'Rehabilitar'}
                          </button>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </section>
        </>
      )}

      <section>
        <h2 className="mb-2 text-sm font-semibold">
          Documentación PRL del trabajador
        </h2>
        <select
          className={selectCls}
          value={trabajadorPrl}
          onChange={(ev) => setTrabajadorPrl(ev.target.value)}
        >
          <option value="">Trabajador…</option>
          {(trabajadores.data ?? []).map((t) => (
            <option key={t.id} value={t.id}>
              {t.nombre}
            </option>
          ))}
        </select>
        {trabajadorPrl && prl.isError && (
          <ErrorBanner message={(prl.error as Error).message} />
        )}
        {trabajadorPrl && prl.data && (
          <div className="mt-3 space-y-3">
            <Estado control={prl.data.control} />
            {puedePersonal && (
              <div className="flex flex-wrap items-end gap-2">
                <select
                  className={selectCls}
                  value={tipoPrl}
                  onChange={(ev) =>
                    setTipoPrl(ev.target.value as RequisitoPrlTipo)
                  }
                >
                  {REQUISITO_PRL_TIPOS.map((t) => (
                    <option key={t} value={t}>
                      {REQUISITO_PRL_TIPO_LABELS[t]}
                    </option>
                  ))}
                </select>
                <input
                  type="date"
                  className={fieldCls}
                  value={emision}
                  onChange={(ev) => setEmision(ev.target.value)}
                />
                <input
                  type="date"
                  className={fieldCls}
                  value={caducidad}
                  onChange={(ev) => setCaducidad(ev.target.value)}
                  title="Caducidad (vacío = permanente)"
                />
                <button
                  className={btnPrimaryCls}
                  disabled={altaPrl.pendiente}
                  onClick={() => altaPrl.enviar(undefined)}
                >
                  Registrar
                </button>
              </div>
            )}
            <table className="w-full text-sm">
              <tbody>
                {prl.data.requisitos.map((r) => (
                  <tr key={r.id} className="border-t border-gray-100">
                    <td className="py-1.5">
                      {REQUISITO_PRL_TIPO_LABELS[r.tipo]}
                    </td>
                    <td className="text-xs">
                      {r.fechaEmision} → {r.fechaCaducidad ?? 'permanente'}
                    </td>
                    <td className="text-xs">
                      {r.rechazado ? 'Rechazado' : 'Aceptado'}
                    </td>
                    <td className="text-right">
                      {can('editar', 'personal_obra') && (
                        <button
                          className="text-xs text-gray-600 hover:text-gray-900"
                          disabled={rechazarPrl.pendiente}
                          onClick={() =>
                            rechazarPrl.enviar({
                              id: r.id,
                              version: r.version,
                              rechazado: !r.rechazado,
                            })
                          }
                        >
                          {r.rechazado ? 'Aceptar' : 'Rechazar'}
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
