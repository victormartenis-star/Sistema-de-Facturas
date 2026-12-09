'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useRef, useState } from 'react';
import type {
  AlertaDesviacionDto,
  ControlObraDto,
  ModificacionPresupuestoDto,
} from '@erp/shared';
import { controlObraApi, formatDate, projectsApi } from '@/lib/api';
import { nuevoUuid } from '@/lib/api-error';
import { useAuth } from '@/lib/auth';
import { eurosATextoCentimos, eurosCentimos, pctBps } from '@/lib/importes';
import { usePermisos } from '@/lib/permisos';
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

const seccionCls = 'mt-6 space-y-3 rounded-xl border bg-white p-3 text-sm';
const NIVEL: Record<string, { texto: string; cls: string }> = {
  sin_presupuesto: {
    texto: 'Sin presupuesto',
    cls: 'bg-gray-200 text-gray-700',
  },
  ok: { texto: 'En presupuesto', cls: 'bg-emerald-100 text-emerald-800' },
  aviso: { texto: 'Aviso', cls: 'bg-amber-100 text-amber-800' },
  critico: { texto: 'Crítico', cls: 'bg-red-100 text-red-800' },
};
const ESTADO_MOD: Record<string, string> = {
  borrador: 'bg-amber-100 text-amber-800',
  aprobada: 'bg-emerald-100 text-emerald-800',
  rechazada: 'bg-red-100 text-red-800',
  anulada: 'bg-gray-200 text-gray-700',
};

/** Opción 2 · Tramo 2: control presupuestario por obra. */
export default function ControlPresupuestarioPage() {
  const [projectId, setProjectId] = useState('');
  const [periodo, setPeriodo] = useState('');
  const obras = useQuery({
    queryKey: ['projects', '', ''],
    queryFn: () => projectsApi.list('', ''),
    staleTime: 5 * 60_000,
  });
  const [ejercicio, mes] = periodo ? periodo.split('-').map(Number) : [];
  const control = useQuery({
    queryKey: ['control-obra', projectId, periodo],
    queryFn: () => controlObraApi.consultar(projectId, ejercicio, mes),
    enabled: !!projectId,
    retry: false,
  });

  return (
    <div>
      <PageHeader
        title="Control presupuestario por obra"
        subtitle="Presupuesto vigente (activo + modificaciones aprobadas) frente a comprometido, coste real y periodificado; desviación, umbrales, fotos mensuales y alertas."
      >
        <select
          aria-label="Obra"
          className={selectCls}
          value={projectId}
          onChange={(e) => setProjectId(e.target.value)}
        >
          <option value="">Selecciona una obra…</option>
          {obras.data?.map((p) => (
            <option key={p.id} value={p.id}>
              {p.code} · {p.name}
            </option>
          ))}
        </select>
        <input
          type="month"
          aria-label="Periodo de corte"
          className={fieldCls}
          value={periodo}
          onChange={(e) => setPeriodo(e.target.value)}
        />
      </PageHeader>
      {obras.error && <ErrorBanner message={obras.error.message} />}
      {!projectId ? (
        <p className="text-sm text-gray-500">
          Elige una obra para ver su control presupuestario.
        </p>
      ) : control.isLoading ? (
        <TableSkeleton />
      ) : control.error ? (
        <ErrorBanner message={control.error.message} />
      ) : control.data ? (
        <>
          <Cifras c={control.data} />
          <Capitulos c={control.data} />
          <Modificaciones projectId={projectId} />
          <Umbrales c={control.data} />
          <FotosYAlertas projectId={projectId} />
        </>
      ) : null}
    </div>
  );
}

function Cifras({ c }: { c: ControlObraDto }) {
  const filas: [string, string][] = [
    ['Original', c.originalCentimos],
    ['Modificaciones', c.modificacionesCentimos],
    ['Vigente', c.vigenteCentimos],
    ['Comprometido', c.comprometidoCentimos],
    ['Coste real', c.costeRealCentimos],
    ['Periodificado', c.periodificadoCentimos],
    ['Total previsto', c.totalCentimos],
    ['Disponible', c.disponibleCentimos],
    ['Desviación', c.desviacionCentimos],
    ['Certificado', c.certificadoCentimos],
    ['Facturado', c.facturadoCentimos],
  ];
  const n = NIVEL[c.nivel];
  return (
    <section className={seccionCls} aria-label="Cifras del control">
      <div className="flex flex-wrap items-center gap-2">
        <h2 className="font-semibold">Control a {formatDate(c.fechaCorte)}</h2>
        <span className={`rounded px-2 py-0.5 text-xs ${n.cls}`}>
          {n.texto}
        </span>
        <span className="text-gray-600">
          Consumo {pctBps(c.consumoBps)} · desviación {pctBps(c.desviacionBps)}{' '}
          · umbrales {pctBps(c.umbrales.avisoBps)} /{' '}
          {pctBps(c.umbrales.criticoBps)}
          {c.umbrales.porDefecto ? ' (por defecto)' : ''}
        </span>
      </div>
      <dl className="grid grid-cols-2 gap-2 md:grid-cols-4">
        {filas.map(([k, v]) => (
          <div key={k} className="rounded border p-2">
            <dt className="text-xs text-gray-500">{k}</dt>
            <dd className="font-mono" aria-label={k}>
              {eurosCentimos(v)}
            </dd>
          </div>
        ))}
      </dl>
    </section>
  );
}

function Capitulos({ c }: { c: ControlObraDto }) {
  return (
    <section className={seccionCls} aria-label="Vigente por capítulo">
      <h2 className="font-semibold">Vigente por capítulo</h2>
      {c.capitulos.length === 0 ? (
        <p className="text-gray-500">La obra no tiene presupuesto activo.</p>
      ) : (
        <table className="w-full">
          <thead className="text-left text-xs text-gray-500">
            <tr>
              <th>Capítulo</th>
              <th className="text-right">Original</th>
              <th className="text-right">Modificaciones</th>
              <th className="text-right">Vigente</th>
            </tr>
          </thead>
          <tbody>
            {c.capitulos.map((x) => (
              <tr key={x.capitulo} className="border-t">
                <td>{x.capitulo}</td>
                <td className="text-right font-mono">
                  {eurosCentimos(x.originalCentimos)}
                </td>
                <td className="text-right font-mono">
                  {eurosCentimos(x.modificacionesCentimos)}
                </td>
                <td className="text-right font-mono">
                  {eurosCentimos(x.vigenteCentimos)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </section>
  );
}

function useRefrescar() {
  const qc = useQueryClient();
  return () => void qc.invalidateQueries({ queryKey: ['control-obra'] });
}

/**
 * Modificaciones: quien la preparó no ve aprobar ni rechazar (segregación);
 * la API lo exige igualmente (403 SOD_CONFLICT).
 */
function Modificaciones({ projectId }: { projectId: string }) {
  const { can } = usePermisos();
  const { user } = useAuth();
  const toast = useToast();
  const avisarError = useAvisarError();
  const refrescar = useRefrescar();
  const clave = useRef(nuevoUuid());
  const [nueva, setNueva] = useState(false);
  const [motivo, setMotivo] = useState('');
  const [lineas, setLineas] = useState([{ capitulo: '', importe: '' }]);
  const [decision, setDecision] = useState<{
    m: ModificacionPresupuestoDto;
    accion: 'rechazar' | 'anular';
  } | null>(null);
  const [motivoDecision, setMotivoDecision] = useState('');
  const lista = useQuery({
    queryKey: ['control-obra', 'modificaciones', projectId],
    queryFn: () => controlObraApi.modificaciones(projectId),
    retry: false,
  });
  const hecho = (texto: string) => {
    clave.current = nuevoUuid();
    toast(texto);
    setNueva(false);
    setMotivo('');
    setLineas([{ capitulo: '', importe: '' }]);
    setDecision(null);
    setMotivoDecision('');
    refrescar();
  };
  const centimos = lineas.map((l) => eurosATextoCentimos(l.importe));
  const valida =
    motivo.trim().length >= 5 &&
    lineas.every((l, i) => l.capitulo.trim() && centimos[i]);
  const preparar = useMutation({
    mutationFn: () =>
      controlObraApi.preparar(
        projectId,
        {
          motivo: motivo.trim(),
          lineas: lineas.map((l, i) => ({
            capitulo: l.capitulo.trim(),
            importeCentimos: centimos[i]!,
          })),
        },
        clave.current,
      ),
    onSuccess: () => hecho('Modificación preparada en borrador'),
    onError: (e) => avisarError(e, refrescar),
  });
  const decidir = useMutation({
    mutationFn: (v: {
      m: ModificacionPresupuestoDto;
      accion: 'aprobar' | 'rechazar' | 'anular';
      motivo?: string;
    }) =>
      controlObraApi.decidir(
        v.m.id,
        v.accion,
        v.m.version,
        clave.current,
        v.motivo,
      ),
    onSuccess: (m) => hecho(`Modificación ${m.estado}`),
    onError: (e) => avisarError(e, refrescar),
  });
  const puedePreparar = can('crear', 'modificacion_presupuesto');
  const puedeDecidir = can('cambiarEstado', 'modificacion_presupuesto');
  const puedeAnular = can('anular', 'modificacion_presupuesto');
  const ocupado = preparar.isPending || decidir.isPending;

  return (
    <section className={seccionCls} aria-label="Modificaciones presupuestarias">
      <div className="flex items-center gap-2">
        <h2 className="font-semibold">Modificaciones presupuestarias</h2>
        {puedePreparar && (
          <button
            type="button"
            className={btnGhostCls}
            onClick={() => setNueva(true)}
          >
            Preparar modificación
          </button>
        )}
      </div>
      {lista.error && <ErrorBanner message={lista.error.message} />}
      {lista.data?.length === 0 && (
        <p className="text-gray-500">Sin modificaciones.</p>
      )}
      <ul className="space-y-2">
        {lista.data?.map((m) => {
          const propia = m.preparadaPor === user?.id;
          return (
            <li key={m.id} className="rounded border p-2">
              <div className="flex flex-wrap items-center gap-2">
                <span
                  className={`rounded px-2 py-0.5 text-xs ${ESTADO_MOD[m.estado]}`}
                >
                  {m.estado}
                </span>
                <span className="font-medium">{m.motivo}</span>
                <span className="font-mono">
                  {eurosCentimos(m.totalCentimos)}
                </span>
                <span className="text-xs text-gray-500">
                  {m.lineas
                    .map(
                      (l) =>
                        `${l.capitulo}: ${eurosCentimos(l.importeCentimos)}`,
                    )
                    .join(' · ')}
                </span>
                {m.estado === 'borrador' && (
                  <span className="ml-auto flex gap-2">
                    {puedeDecidir && !propia && (
                      <>
                        <button
                          type="button"
                          className={btnPrimaryCls}
                          disabled={ocupado}
                          onClick={() =>
                            decidir.mutate({ m, accion: 'aprobar' })
                          }
                        >
                          Aprobar
                        </button>
                        <button
                          type="button"
                          className={btnGhostCls}
                          disabled={ocupado}
                          onClick={() => setDecision({ m, accion: 'rechazar' })}
                        >
                          Rechazar
                        </button>
                      </>
                    )}
                    {puedeDecidir && propia && (
                      <span className="text-xs text-gray-500">
                        La aprueba otra persona
                      </span>
                    )}
                    {puedeAnular && (
                      <button
                        type="button"
                        className={btnGhostCls}
                        disabled={ocupado}
                        onClick={() => setDecision({ m, accion: 'anular' })}
                      >
                        Anular
                      </button>
                    )}
                  </span>
                )}
              </div>
              {m.motivoDecision && (
                <p className="text-xs text-gray-500">
                  Motivo: {m.motivoDecision}
                </p>
              )}
            </li>
          );
        })}
      </ul>

      <Modal
        open={nueva}
        title="Preparar modificación presupuestaria"
        onClose={() => setNueva(false)}
      >
        <form
          className="space-y-3"
          onSubmit={(e) => {
            e.preventDefault();
            if (valida) preparar.mutate();
          }}
        >
          <label className={labelCls}>
            Motivo
            <input
              className={fieldCls}
              value={motivo}
              minLength={5}
              maxLength={500}
              onChange={(e) => setMotivo(e.target.value)}
            />
          </label>
          {lineas.map((l, i) => (
            <div key={i} className="flex gap-2">
              <input
                aria-label={`Capítulo ${i + 1}`}
                placeholder="Capítulo"
                className={fieldCls}
                value={l.capitulo}
                onChange={(e) =>
                  setLineas(
                    lineas.map((x, j) =>
                      j === i ? { ...x, capitulo: e.target.value } : x,
                    ),
                  )
                }
              />
              <input
                aria-label={`Importe ${i + 1}`}
                placeholder="Importe € (con signo)"
                className={fieldCls}
                value={l.importe}
                onChange={(e) =>
                  setLineas(
                    lineas.map((x, j) =>
                      j === i ? { ...x, importe: e.target.value } : x,
                    ),
                  )
                }
              />
            </div>
          ))}
          <div className="flex gap-2">
            <button
              type="button"
              className={btnGhostCls}
              onClick={() =>
                setLineas([...lineas, { capitulo: '', importe: '' }])
              }
            >
              Añadir línea
            </button>
            <button
              type="submit"
              className={btnPrimaryCls}
              disabled={!valida || preparar.isPending}
            >
              Guardar borrador
            </button>
          </div>
        </form>
      </Modal>

      <Modal
        open={!!decision}
        title={
          decision?.accion === 'anular'
            ? 'Anular modificación'
            : 'Rechazar modificación'
        }
        onClose={() => setDecision(null)}
      >
        <form
          className="space-y-3"
          onSubmit={(e) => {
            e.preventDefault();
            if (decision && motivoDecision.trim().length >= 5)
              decidir.mutate({
                m: decision.m,
                accion: decision.accion,
                motivo: motivoDecision.trim(),
              });
          }}
        >
          <label className={labelCls}>
            Motivo de la decisión
            <input
              className={fieldCls}
              value={motivoDecision}
              minLength={5}
              maxLength={500}
              onChange={(e) => setMotivoDecision(e.target.value)}
            />
          </label>
          <button
            type="submit"
            className={btnPrimaryCls}
            disabled={motivoDecision.trim().length < 5 || decidir.isPending}
          >
            Confirmar
          </button>
        </form>
      </Modal>
    </section>
  );
}

function Umbrales({ c }: { c: ControlObraDto }) {
  const { can } = usePermisos();
  const toast = useToast();
  const avisarError = useAvisarError();
  const refrescar = useRefrescar();
  const [aviso, setAviso] = useState(String(c.umbrales.avisoBps / 100));
  const [critico, setCritico] = useState(String(c.umbrales.criticoBps / 100));
  const aBps = (s: string) => {
    const m = /^(\d{1,4})(?:[.,](\d{1,2}))?$/.exec(s.trim());
    return m ? Number(m[1]) * 100 + Number((m[2] ?? '').padEnd(2, '0')) : NaN;
  };
  const avisoBps = aBps(aviso);
  const criticoBps = aBps(critico);
  const valido = avisoBps > 0 && criticoBps > avisoBps && criticoBps <= 100_000;
  const guardar = useMutation({
    mutationFn: () =>
      controlObraApi.fijarUmbrales(
        c.projectId,
        { avisoBps, criticoBps },
        c.umbrales.version,
      ),
    onSuccess: () => {
      toast('Umbrales guardados');
      refrescar();
    },
    onError: (e) => avisarError(e, refrescar),
  });
  if (!can('editar', 'umbral_presupuesto')) return null;
  return (
    <section className={seccionCls} aria-label="Umbrales de desviación">
      <h2 className="font-semibold">Umbrales de consumo (%)</h2>
      <form
        className="flex flex-wrap items-end gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          if (valido) guardar.mutate();
        }}
      >
        <label className={labelCls}>
          Aviso
          <input
            className={fieldCls}
            value={aviso}
            onChange={(e) => setAviso(e.target.value)}
          />
        </label>
        <label className={labelCls}>
          Crítico
          <input
            className={fieldCls}
            value={critico}
            onChange={(e) => setCritico(e.target.value)}
          />
        </label>
        <button
          type="submit"
          className={btnPrimaryCls}
          disabled={!valido || guardar.isPending}
        >
          Guardar umbrales
        </button>
      </form>
    </section>
  );
}

function FotosYAlertas({ projectId }: { projectId: string }) {
  const { can } = usePermisos();
  const toast = useToast();
  const avisarError = useAvisarError();
  const refrescar = useRefrescar();
  const clave = useRef(nuevoUuid());
  const [periodo, setPeriodo] = useState('');
  const [reconociendo, setReconociendo] = useState<AlertaDesviacionDto | null>(
    null,
  );
  const [nota, setNota] = useState('');
  const fotos = useQuery({
    queryKey: ['control-obra', 'fotos', projectId],
    queryFn: () => controlObraApi.fotos(projectId),
    retry: false,
  });
  const alertas = useQuery({
    queryKey: ['control-obra', 'alertas', projectId],
    queryFn: () => controlObraApi.alertas(projectId),
    retry: false,
  });
  const evaluar = useMutation({
    mutationFn: () => {
      const [e, m] = periodo.split('-').map(Number);
      return controlObraApi.evaluar(projectId, e, m, clave.current);
    },
    onSuccess: (r) => {
      clave.current = nuevoUuid();
      toast(
        `Foto registrada (${NIVEL[r.foto.nivel].texto}); alerta: ${r.transicion}`,
      );
      refrescar();
    },
    onError: (e) => avisarError(e, refrescar),
  });
  const reconocer = useMutation({
    mutationFn: (a: AlertaDesviacionDto) =>
      controlObraApi.reconocer(a.id, nota.trim(), a.version, clave.current),
    onSuccess: () => {
      clave.current = nuevoUuid();
      toast('Alerta reconocida');
      setReconociendo(null);
      setNota('');
      refrescar();
    },
    onError: (e) => avisarError(e, refrescar),
  });
  const puede = can('crear', 'control_presupuesto_obra');

  return (
    <section className={seccionCls} aria-label="Fotos mensuales y alertas">
      <div className="flex flex-wrap items-center gap-2">
        <h2 className="font-semibold">Fotos mensuales y alertas</h2>
        {puede && (
          <>
            <input
              type="month"
              aria-label="Mes a evaluar"
              className={fieldCls}
              value={periodo}
              onChange={(e) => setPeriodo(e.target.value)}
            />
            <button
              type="button"
              className={btnPrimaryCls}
              disabled={!periodo || evaluar.isPending}
              onClick={() => evaluar.mutate()}
            >
              Evaluar mes
            </button>
          </>
        )}
      </div>
      {(fotos.error ?? alertas.error) && (
        <ErrorBanner message={(fotos.error ?? alertas.error)!.message} />
      )}
      <ul aria-label="Alertas de desviación" className="space-y-1">
        {alertas.data?.map((a) => (
          <li
            key={a.id}
            className="flex flex-wrap items-center gap-2 rounded border p-2"
          >
            <span
              className={`rounded px-2 py-0.5 text-xs ${NIVEL[a.nivel].cls}`}
            >
              {NIVEL[a.nivel].texto}
            </span>
            <span>{a.estado}</span>
            <span>
              Consumo {pctBps(a.observadoBps)} / umbral {pctBps(a.umbralBps)}
            </span>
            {a.nota && <span className="text-xs text-gray-500">{a.nota}</span>}
            {puede && a.estado === 'abierta' && (
              <button
                type="button"
                className={`${btnGhostCls} ml-auto`}
                onClick={() => setReconociendo(a)}
              >
                Reconocer
              </button>
            )}
          </li>
        ))}
      </ul>
      <table className="w-full" aria-label="Fotos del control">
        <thead className="text-left text-xs text-gray-500">
          <tr>
            <th>Mes</th>
            <th className="text-right">Vigente</th>
            <th className="text-right">Total</th>
            <th className="text-right">Desviación</th>
            <th className="text-right">Consumo</th>
            <th>Nivel</th>
          </tr>
        </thead>
        <tbody>
          {fotos.data?.map((f) => (
            <tr key={f.id} className="border-t">
              <td>
                {String(f.mes).padStart(2, '0')}/{f.ejercicio}
              </td>
              <td className="text-right font-mono">
                {eurosCentimos(f.vigenteCentimos)}
              </td>
              <td className="text-right font-mono">
                {eurosCentimos(f.totalCentimos)}
              </td>
              <td className="text-right font-mono">
                {eurosCentimos(f.desviacionCentimos)}
              </td>
              <td className="text-right">{pctBps(f.consumoBps)}</td>
              <td>{NIVEL[f.nivel].texto}</td>
            </tr>
          ))}
        </tbody>
      </table>

      <Modal
        open={!!reconociendo}
        title="Reconocer alerta"
        onClose={() => setReconociendo(null)}
      >
        <form
          className="space-y-3"
          onSubmit={(e) => {
            e.preventDefault();
            if (reconociendo && nota.trim().length >= 5)
              reconocer.mutate(reconociendo);
          }}
        >
          <label className={labelCls}>
            Nota
            <input
              className={fieldCls}
              value={nota}
              minLength={5}
              maxLength={500}
              onChange={(e) => setNota(e.target.value)}
            />
          </label>
          <button
            type="submit"
            className={btnPrimaryCls}
            disabled={nota.trim().length < 5 || reconocer.isPending}
          >
            Confirmar
          </button>
        </form>
      </Modal>
    </section>
  );
}
