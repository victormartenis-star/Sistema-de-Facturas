'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useRef, useState } from 'react';
import {
  CONTROLES_VOLATILES_CIERRE,
  MODO_CIERRE_TECNICO_LABELS,
  ROLES_LECTURA_ADMINISTRACION,
  tieneRol,
  type EstadoFirmaCierre,
  type ModoCierreTecnico,
  type TareaCierreDto,
} from '@erp/shared';
import { cierreApi, formatDate, formatEur } from '@/lib/api';
import { nuevoUuid } from '@/lib/api-error';
import { useAuth } from '@/lib/auth';
import { usePermisos } from '@/lib/permisos';
import { IconAlertTriangle, IconCheck, IconLock } from '@/components/icons';
import { PanelPeriodificacion, PanelReapertura } from './periodificaciones';
import { PanelComplementaria } from './complementaria';
import { PanelRevaloracionDivisas } from './revaloracion-divisas';
import { PanelDevengoInteresesPolizas } from './devengo-intereses-polizas';
import { PanelDevengosMes } from './devengos-mes';
import { AlertasCierre } from '@/components/alertas-cierre';
import { useAvisarError, useToast } from '@/components/toast';
import {
  ErrorBanner,
  Modal,
  PageHeader,
  TableSkeleton,
  btnGhostCls,
  btnPrimaryCls,
  fieldCls,
  labelCls,
  selectCls,
} from '@/components/ui';

const MESES = [
  'Ene',
  'Feb',
  'Mar',
  'Abr',
  'May',
  'Jun',
  'Jul',
  'Ago',
  'Sep',
  'Oct',
  'Nov',
  'Dic',
];

const COLOR_CONTROL: Record<string, string> = {
  ok: 'bg-emerald-100 text-emerald-800',
  aviso: 'bg-amber-100 text-amber-800',
  pendiente: 'bg-amber-100 text-amber-800',
  error: 'bg-red-100 text-red-800',
};

const ETIQUETA_ESTADO: Record<string, string> = {
  listo: 'Listo para cerrar',
  bloqueado: 'Bloqueado',
  cerrado: 'Cerrado',
};

export default function CierreMensualPage() {
  const hoy = new Date();
  const [ejercicio, setEjercicio] = useState(hoy.getFullYear());
  const [mes, setMes] = useState(hoy.getMonth() + 1);
  const [firmando, setFirmando] = useState<TareaCierreDto | null>(null);
  const claveVerificar = useRef(nuevoUuid());
  const claveCerrar = useRef(nuevoUuid());
  const qc = useQueryClient();
  const { can } = usePermisos();
  const { user } = useAuth();
  const toast = useToast();
  const avisarError = useAvisarError();
  const puedeFirmar = can('crear', 'contabilidad');
  const esDireccion = can('editar', 'cierre_ejercicio');
  const esAdmin = esDireccion && user?.role === 'admin';
  const leeDevengos = tieneRol(user?.role, ROLES_LECTURA_ADMINISTRACION);
  const refrescar = () => void qc.invalidateQueries({ queryKey: ['cierre'] });

  const resumen = useQuery({
    queryKey: ['cierre', 'resumen', ejercicio],
    queryFn: () => cierreApi.resumen(ejercicio),
  });
  const cockpit = useQuery({
    queryKey: ['cierre', 'cockpit', ejercicio, mes],
    queryFn: () => cierreApi.cockpit(ejercicio, mes),
    retry: false,
  });
  const verificar = useMutation({
    mutationFn: () =>
      cierreApi.verificar(ejercicio, mes, claveVerificar.current),
    onSuccess: () => {
      claveVerificar.current = nuevoUuid();
      toast('Cadena de auditoría verificada y conciliación registrada');
      refrescar();
    },
    onError: (e) => avisarError(e, refrescar),
  });
  const cerrar = useMutation({
    mutationFn: () => cierreApi.cerrar(ejercicio, mes, claveCerrar.current),
    onSuccess: () => {
      claveCerrar.current = nuevoUuid();
      toast(`Periodo ${mes}/${ejercicio} cerrado`);
      refrescar();
    },
    onError: (e) => avisarError(e, refrescar),
  });
  const retirar = useMutation({
    mutationFn: (t: TareaCierreDto) =>
      cierreApi.firmar(
        ejercicio,
        mes,
        t.codigo,
        { estado: 'pendiente' },
        t.version,
      ),
    onSuccess: () => {
      toast('Firma retirada');
      refrescar();
    },
    onError: (e) => avisarError(e, refrescar),
  });
  const politica = useQuery({
    queryKey: ['cierre', 'politica'],
    queryFn: cierreApi.politica,
  });
  const cambiarPolitica = useMutation({
    mutationFn: (modo: ModoCierreTecnico) =>
      cierreApi.fijarPolitica(modo, politica.data?.version ?? 0),
    onSuccess: (p) => {
      toast(`Política de cierre: ${p.modo}`);
      refrescar();
    },
    onError: (e) => avisarError(e, refrescar),
  });

  const c = cockpit.data;
  const abierto = c?.periodo.estado === 'abierto';
  const firmable = (t: TareaCierreDto) =>
    abierto &&
    puedeFirmar &&
    (t.tipo === 'manual' || t.admiteExcepcion) &&
    (!t.soloDireccion || esDireccion);

  return (
    <div>
      <PageHeader
        title="Cierre mensual (Close Cockpit)"
        subtitle="Checklist de cierre por mes con controles de integridad en vivo, evidencias firmadas, excepciones justificadas y cierre del periodo solo sin bloqueos."
      >
        <select
          className={selectCls}
          aria-label="Ejercicio"
          value={ejercicio}
          onChange={(e) => setEjercicio(Number(e.target.value))}
        >
          {[
            hoy.getFullYear() - 1,
            hoy.getFullYear(),
            hoy.getFullYear() + 1,
          ].map((y) => (
            <option key={y} value={y}>
              {y}
            </option>
          ))}
        </select>
      </PageHeader>

      <div className="mb-4 grid grid-cols-6 gap-2 sm:grid-cols-12">
        {MESES.map((nombre, i) => {
          const m = resumen.data?.meses[i];
          const sel = mes === i + 1;
          return (
            <button
              key={nombre}
              type="button"
              onClick={() => setMes(i + 1)}
              className={`rounded-lg border px-2 py-1.5 text-xs ${
                sel ? 'border-gray-900 bg-gray-900 text-white' : 'bg-white'
              }`}
            >
              <span className="block font-semibold">{nombre}</span>
              <span className="flex items-center justify-center gap-1">
                {m?.estado === 'cerrado' ? (
                  <>
                    <IconLock size={10} /> cerrado
                  </>
                ) : (
                  `${m?.firmas ?? 0} firmas`
                )}
              </span>
            </button>
          );
        })}
      </div>

      {(cockpit.isError || resumen.isError) && (
        <ErrorBanner
          message={((cockpit.error ?? resumen.error) as Error).message}
        />
      )}
      {cockpit.isLoading && <TableSkeleton />}
      {c && (
        <>
          <div className="mb-4 flex flex-wrap items-center gap-3">
            <span
              className={`rounded px-2 py-1 text-sm font-semibold ${
                c.estado === 'listo'
                  ? 'bg-emerald-100 text-emerald-800'
                  : c.estado === 'cerrado'
                    ? 'bg-gray-800 text-white'
                    : 'bg-red-100 text-red-800'
              }`}
            >
              {ETIQUETA_ESTADO[c.estado]}
            </span>
            <span className="text-sm text-gray-600">
              {formatDate(c.desde)} – {formatDate(c.hasta)} · progreso{' '}
              {c.progresoPct} %
              {c.bloqueos.length > 0 && ` · ${c.bloqueos.length} bloqueo(s)`}
              {c.avisos.length > 0 && ` · ${c.avisos.length} aviso(s)`}
            </span>
            <div className="ml-auto flex gap-2">
              {esAdmin && abierto && (
                <button
                  type="button"
                  className={btnGhostCls}
                  disabled={verificar.isPending}
                  onClick={() => {
                    if (esAdmin && !verificar.isPending) verificar.mutate();
                  }}
                >
                  {verificar.isPending
                    ? 'Verificando…'
                    : 'Verificar integridad'}
                </button>
              )}
              {esDireccion && abierto && (
                <button
                  type="button"
                  className={btnPrimaryCls}
                  disabled={cerrar.isPending || c.estado !== 'listo'}
                  title={
                    c.estado !== 'listo'
                      ? 'Quedan tareas obligatorias pendientes'
                      : undefined
                  }
                  onClick={() => {
                    if (esDireccion && !cerrar.isPending) cerrar.mutate();
                  }}
                >
                  Cerrar periodo
                </button>
              )}
            </div>
          </div>
          <div className="mb-4 h-2 overflow-hidden rounded bg-gray-100">
            <div
              className={`h-2 ${c.bloqueos.length ? 'bg-amber-500' : 'bg-emerald-600'}`}
              style={{ width: `${c.progresoPct}%` }}
            />
          </div>
          <div className="mb-4 flex flex-wrap items-center gap-3 rounded-lg border bg-white px-3 py-2 text-xs text-gray-600">
            <span>
              Cierre atómico: al cerrar se vuelven a comprobar{' '}
              {CONTROLES_VOLATILES_CIERRE.length} controles bajo el bloqueo del
              periodo; si un cambio concurrente los rompe, el mes sigue abierto
              (CLOSE_BLOCKED_CONCURRENT).
            </span>
            {politica.data && (
              <span className="ml-auto flex items-center gap-2">
                <span
                  className={`rounded px-1.5 py-0.5 font-semibold ${
                    politica.data.modo === 'estricto'
                      ? 'bg-gray-900 text-white'
                      : 'bg-gray-100 text-gray-700'
                  }`}
                  title={MODO_CIERRE_TECNICO_LABELS[politica.data.modo]}
                >
                  Política {politica.data.modo}
                </span>
                {esAdmin && (
                  <button
                    type="button"
                    className="underline"
                    disabled={cambiarPolitica.isPending}
                    onClick={() => {
                      if (esAdmin && !cambiarPolitica.isPending)
                        cambiarPolitica.mutate(
                          politica.data!.modo === 'estricto'
                            ? 'compatible'
                            : 'estricto',
                        );
                    }}
                  >
                    {politica.data.modo === 'estricto'
                      ? 'Pasar a compatible'
                      : 'Exigir el cockpit (estricto)'}
                  </button>
                )}
              </span>
            )}
          </div>

          {leeDevengos && <AlertasCierre ejercicio={ejercicio} mes={mes} />}
          <ul className="divide-y rounded-xl border bg-white text-sm shadow-sm">
            {c.tareas.map((t) => (
              <li key={t.codigo} className="flex flex-wrap gap-3 px-3 py-3">
                <span className="mt-0.5">
                  {t.satisfecha ? (
                    <IconCheck size={16} className="text-emerald-600" />
                  ) : (
                    <IconAlertTriangle
                      size={16}
                      className={
                        t.obligatoria ? 'text-red-600' : 'text-amber-600'
                      }
                    />
                  )}
                </span>
                <div className="min-w-0 flex-1">
                  <p className="font-medium">
                    {t.etiqueta}
                    {!t.obligatoria && (
                      <span className="ml-2 text-xs font-normal text-gray-500">
                        recomendada
                      </span>
                    )}
                  </p>
                  <p className="text-xs text-gray-500">{t.descripcion}</p>
                  {t.automatico && (
                    <p className="mt-1 text-xs">
                      <span
                        className={`mr-2 rounded px-1.5 py-0.5 ${COLOR_CONTROL[t.automatico.estado]}`}
                      >
                        {t.automatico.estado}
                      </span>
                      {t.automatico.detalle}
                      {t.automatico.importe !== null &&
                        ` · ${formatEur(t.automatico.importe)}`}
                      {t.automatico.verificadoEn &&
                        ` · verificado ${formatDate(t.automatico.verificadoEn)}`}
                    </p>
                  )}
                  {t.firma && (
                    <p className="mt-1 text-xs text-gray-700">
                      Firmada (
                      {t.firma.estado === 'no_aplica'
                        ? 'no aplica'
                        : 'completada'}
                      ) por {t.firma.firmadoPorNombre ?? '—'} el{' '}
                      {formatDate(t.firma.firmadoEn)}: {t.firma.evidencia}
                      {t.firma.referencia && ` · ref. ${t.firma.referencia}`}
                    </p>
                  )}
                  <p className="mt-1 text-xs text-gray-500">{t.motivo}</p>
                </div>
                {firmable(t) && (
                  <div className="flex items-start gap-2">
                    {t.firma ? (
                      <button
                        type="button"
                        className="text-xs text-red-700 hover:underline"
                        disabled={retirar.isPending}
                        onClick={() => {
                          if (firmable(t) && !retirar.isPending)
                            retirar.mutate(t);
                        }}
                      >
                        Retirar firma
                      </button>
                    ) : (
                      !(t.tipo === 'automatica' && t.satisfecha) && (
                        <button
                          type="button"
                          className={btnGhostCls}
                          onClick={() => setFirmando(t)}
                        >
                          {t.tipo === 'manual' ? 'Firmar' : 'Firmar excepción'}
                        </button>
                      )
                    )}
                  </div>
                )}
              </li>
            ))}
          </ul>
          <PanelPeriodificacion
            ejercicio={ejercicio}
            mes={mes}
            abierto={abierto}
          />
          <PanelComplementaria
            ejercicio={ejercicio}
            mes={mes}
            abierto={abierto}
          />
          <PanelRevaloracionDivisas
            ejercicio={ejercicio}
            mes={mes}
            abierto={abierto}
          />
          <PanelDevengoInteresesPolizas
            ejercicio={ejercicio}
            mes={mes}
            abierto={abierto}
          />
          {leeDevengos && user && (
            <PanelDevengosMes
              key={`${user.id}:${ejercicio}:${mes}`}
              ejercicio={ejercicio}
              mes={mes}
              abierto={abierto}
              usuarioId={user.id}
            />
          )}
          <PanelReapertura
            ejercicio={ejercicio}
            mes={mes}
            periodo={c.periodo}
          />
        </>
      )}

      <FirmaModal
        ejercicio={ejercicio}
        mes={mes}
        tarea={firmando}
        puede={(t) => firmable(t)}
        onClose={() => setFirmando(null)}
      />
    </div>
  );
}

function FirmaModal({
  ejercicio,
  mes,
  tarea,
  puede,
  onClose,
}: {
  ejercicio: number;
  mes: number;
  tarea: TareaCierreDto | null;
  puede: (t: TareaCierreDto) => boolean;
  onClose: () => void;
}) {
  const [estado, setEstado] = useState<EstadoFirmaCierre>('completada');
  const [evidencia, setEvidencia] = useState('');
  const [referencia, setReferencia] = useState('');
  const qc = useQueryClient();
  const toast = useToast();
  const avisarError = useAvisarError();
  const firmar = useMutation({
    mutationFn: (t: TareaCierreDto) =>
      cierreApi.firmar(
        ejercicio,
        mes,
        t.codigo,
        {
          estado,
          evidencia: evidencia.trim(),
          referencia: referencia.trim() || null,
        },
        t.version,
      ),
    onSuccess: () => {
      toast('Tarea firmada');
      setEvidencia('');
      setReferencia('');
      void qc.invalidateQueries({ queryKey: ['cierre'] });
      onClose();
    },
    onError: (e) =>
      avisarError(e, () => void qc.invalidateQueries({ queryKey: ['cierre'] })),
  });
  return (
    <Modal
      open={tarea !== null}
      title={tarea ? `Firmar: ${tarea.etiqueta}` : ''}
      onClose={onClose}
    >
      {tarea && (
        <form
          className="grid gap-3"
          onSubmit={(e) => {
            e.preventDefault();
            if (puede(tarea) && !firmar.isPending) firmar.mutate(tarea);
          }}
        >
          {tarea.tipo === 'automatica' && (
            <p className="rounded bg-amber-50 p-2 text-xs text-amber-800">
              El control no se cumple: la firma será una excepción justificada y
              quedará en la auditoría.
            </p>
          )}
          <div>
            <label className={labelCls} htmlFor="fc-estado">
              Resultado
            </label>
            <select
              id="fc-estado"
              className={fieldCls}
              value={estado}
              onChange={(e) => setEstado(e.target.value as EstadoFirmaCierre)}
            >
              <option value="completada">Completada</option>
              <option value="no_aplica">No aplica</option>
            </select>
          </div>
          <div>
            <label className={labelCls} htmlFor="fc-evidencia">
              Evidencia o justificación
            </label>
            <textarea
              id="fc-evidencia"
              className={fieldCls}
              rows={3}
              minLength={3}
              maxLength={1000}
              required
              value={evidencia}
              onChange={(e) => setEvidencia(e.target.value)}
            />
          </div>
          <div>
            <label className={labelCls} htmlFor="fc-ref">
              Referencia (acta, documento…)
            </label>
            <input
              id="fc-ref"
              className={fieldCls}
              maxLength={240}
              value={referencia}
              onChange={(e) => setReferencia(e.target.value)}
            />
          </div>
          <div className="flex justify-end gap-2">
            <button type="button" className={btnGhostCls} onClick={onClose}>
              Cancelar
            </button>
            <button
              type="submit"
              className={btnPrimaryCls}
              disabled={firmar.isPending}
            >
              {firmar.isPending ? 'Guardando…' : 'Firmar'}
            </button>
          </div>
        </form>
      )}
    </Modal>
  );
}
