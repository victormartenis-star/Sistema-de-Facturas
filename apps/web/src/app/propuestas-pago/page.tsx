'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useRef, useState } from 'react';
import {
  CRITERIOS_PROPUESTA_PAGO,
  TIPOS_BLOQUEO_PAGO,
  textoMotivosCumplimiento,
  type BloqueoCumplimientoDto,
  type BloqueoPagoDto,
  type CriterioPropuestaPago,
  type PropuestaPagoDto,
  type TipoBloqueoPago,
} from '@erp/shared';
import {
  contactsApi,
  cumplimientoPagosApi,
  formatEur,
  projectsApi,
  propuestasPagoApi,
  treasuryApi,
} from '@/lib/api';
import { nuevoUuid } from '@/lib/api-error';
import { useAuth } from '@/lib/auth';
import { aEscalado, euros } from '@/lib/facturacion-b2b';
import { usePermisos } from '@/lib/permisos';
import {
  AMBITO_LABELS,
  RESOLUCION_LABELS,
  SEMAFORO_CLS,
  SEMAFORO_LABELS,
  bloqueosAutomaticos,
  filasCumplimiento,
  puedeRevisarCumplimiento,
  semaforoCumplimiento,
} from '@/lib/cumplimiento-pagos';
import {
  MOTIVO_EXCLUSION_LABELS,
  lineaRevisable,
  puedeLevantar,
  puedePropuesta,
  totalIncluido,
  type AccionPropuesta,
} from '@/lib/propuestas-pago';
import { useAvisarError, useToast } from '@/components/toast';
import {
  ErrorBanner,
  PageHeader,
  btnGhostCls,
  btnPrimaryCls,
  inputCls,
  selectCls,
} from '@/components/ui';

const hoy = () => new Date().toISOString().slice(0, 10);
const masDias = (dias: number) =>
  new Date(Date.now() + dias * 86_400_000).toISOString().slice(0, 10);
const eur = (centimos: string | bigint) =>
  formatEur(euros(centimos.toString()));
const seccionCls = 'space-y-3 rounded-xl border bg-white p-3 text-sm shadow-sm';
const CRITERIO_LABELS: Record<CriterioPropuestaPago, string> = {
  vencimiento: 'Por vencimiento',
  menor_importe: 'Menor importe primero',
  mayor_importe: 'Mayor importe primero',
};

/** Clave de idempotencia estable por acción y versión (reintentos seguros). */
function useClaves() {
  const claves = useRef(new Map<string, string>());
  return (k: string) => {
    if (!claves.current.has(k)) claves.current.set(k, nuevoUuid());
    return claves.current.get(k)!;
  };
}

/** Opción 1: propuestas de pago a proveedores por obra y bloqueos de pago. */
export default function PropuestasPagoPage() {
  const { user } = useAuth();
  const { can } = usePermisos();
  // El rol `obra` no entra en la tesorería de pagos (la API responde 403).
  const ver = Boolean(user) && user?.role !== 'obra';
  const puedeCrear = can('crear', 'propuesta_pago');
  const puedeAccion = can('cambiarEstado', 'propuesta_pago');
  return (
    <div className="space-y-4">
      <PageHeader
        title="Propuestas de pago a proveedores"
        subtitle="Selecciona los vencimientos de compra de cada obra por criterio y límite de tesorería, revísalos, apruébalos (otra persona) y remésalos en SEPA. Los bloqueos de pago los dejan fuera."
      />
      {!ver && (
        <ErrorBanner message="Tu perfil no tiene acceso a las propuestas de pago." />
      )}
      {ver && puedeCrear && <Generar />}
      {ver && (
        <Propuestas puedeAccion={puedeAccion} usuarioId={user?.id ?? null} />
      )}
      {ver && <Cumplimiento puedeAccion={puedeAccion} />}
      {ver && <Bloqueos puedeCrear={puedeCrear} puedeAccion={puedeAccion} />}
    </div>
  );
}

const CLAVE_CUMPLIMIENTO = ['propuestas-pago', 'cumplimiento'] as const;

/**
 * Semáforo PRL/CAE por proveedor y obra: documentación del proveedor (todas
 * sus obras) y CAE de cada obra. Un bloqueo automático retiene sus
 * vencimientos en las propuestas y la remesa; se resuelve al regularizar.
 */
function Cumplimiento({ puedeAccion }: { puedeAccion: boolean }) {
  const qc = useQueryClient();
  const toast = useToast();
  const avisarError = useAvisarError();
  const clave = useClaves();
  const sincro = useRef(nuevoUuid());
  const [verResueltos, setVerResueltos] = useState(false);
  const evaluacion = useQuery({
    queryKey: [...CLAVE_CUMPLIMIENTO, 'evaluacion'],
    queryFn: () => cumplimientoPagosApi.evaluacion(),
  });
  const bloqueos = useQuery({
    queryKey: [...CLAVE_CUMPLIMIENTO, 'bloqueos'],
    queryFn: () => cumplimientoPagosApi.bloqueos(),
  });
  const obras = useQuery({
    queryKey: ['projects', 'todas'],
    queryFn: () => projectsApi.list('', ''),
  });
  const obra = (id: string | null) => {
    if (!id) return 'Todas las obras';
    const o = (obras.data ?? []).find((p) => p.id === id);
    return o ? `${o.code} · ${o.name}` : id;
  };
  const sincronizar = useMutation({
    mutationFn: () => {
      if (!puedeAccion) throw new Error('Acción no disponible');
      return cumplimientoPagosApi.sincronizar(sincro.current);
    },
    onSuccess: (r) => {
      sincro.current = nuevoUuid();
      toast(
        `Cumplimiento sincronizado: ${r.activados} activados, ${r.resueltos} resueltos, ${r.actualizados} actualizados`,
      );
      void qc.invalidateQueries({ queryKey: ['propuestas-pago'] });
    },
    onError: (e) => avisarError(e),
  });
  const revisar = useMutation({
    mutationFn: (b: BloqueoCumplimientoDto) => {
      if (!puedeRevisarCumplimiento(b, puedeAccion))
        throw new Error('Acción no disponible');
      return cumplimientoPagosApi.revisar(
        b.id,
        b.version,
        clave(`${b.id}:${b.version}`),
      );
    },
    onSuccess: (b) => {
      toast(
        b.estado === 'resuelto'
          ? 'Bloqueo resuelto: los pagos vuelven a ser elegibles'
          : 'El proveedor sigue incumpliendo',
      );
      void qc.invalidateQueries({ queryKey: ['propuestas-pago'] });
    },
    onError: (e) => avisarError(e),
  });
  const lista = bloqueos.data ?? [];
  const historico = lista.filter((b) => b.estado === 'resuelto');
  return (
    <section aria-label="Cumplimiento PRL/CAE" className={seccionCls}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="font-semibold">Cumplimiento PRL/CAE</h2>
        {puedeAccion && (
          <button
            type="button"
            className={btnGhostCls}
            disabled={sincronizar.isPending}
            onClick={() => sincronizar.mutate()}
          >
            Sincronizar cumplimiento
          </button>
        )}
      </div>
      <p className="text-xs text-gray-500">
        La documentación caducada, rechazada o ausente bloquea los pagos al
        proveedor en todas sus obras; la CAE suspendida o caducada, solo en esa
        obra. Sus vencimientos quedan fuera de las propuestas y de la remesa
        hasta regularizar.
      </p>
      {evaluacion.isError && <ErrorBanner message={evaluacion.error.message} />}
      {bloqueos.isError && <ErrorBanner message={bloqueos.error.message} />}
      <table className="w-full text-left">
        <thead className="text-xs text-gray-500">
          <tr>
            <th className="py-1">Proveedor</th>
            <th>Semáforo</th>
            <th>Ámbito</th>
            <th>Motivos</th>
            <th className="text-right">Vencimientos retenidos</th>
            <th className="text-right">Importe retenido</th>
            <th />
          </tr>
        </thead>
        <tbody>
          {(evaluacion.data ?? []).map((e) => {
            const color = semaforoCumplimiento(e);
            return filasCumplimiento(e, lista).map((a, i) => {
              const b = a.bloqueo;
              return (
                <tr
                  key={`${e.contactId}:${a.ambito ?? 'ok'}:${a.obraId ?? ''}`}
                  data-cumplimiento-contacto={e.contactId}
                  data-semaforo={color}
                  className="border-t align-top"
                >
                  <td className="py-1">{i === 0 ? e.proveedor : ''}</td>
                  <td>
                    {i === 0 && (
                      <span
                        className={`rounded px-2 py-0.5 text-xs ${SEMAFORO_CLS[color]}`}
                      >
                        {SEMAFORO_LABELS[color]}
                        {e.exento ? ' · exento' : ''}
                      </span>
                    )}
                  </td>
                  <td>
                    {a.ambito
                      ? `${AMBITO_LABELS[a.ambito]}${a.ambito === 'cae_obra' ? ` · ${obra(a.obraId)}` : ''}`
                      : e.requiere
                        ? 'Documentación al día'
                        : 'Sin homologación exigida'}
                  </td>
                  <td className="text-xs">
                    {a.motivos.length
                      ? textoMotivosCumplimiento(a.motivos)
                      : a.cumpleYa
                        ? 'Ya cumple: pendiente de revisar'
                        : ''}
                  </td>
                  <td className="text-right">
                    {i === 0 ? e.vencimientosAfectados : ''}
                  </td>
                  <td className="text-right">
                    {i === 0 ? eur(e.retenidoCentimos) : ''}
                  </td>
                  <td className="text-right">
                    {b && puedeRevisarCumplimiento(b, puedeAccion) && (
                      <button
                        type="button"
                        className={btnGhostCls}
                        disabled={revisar.isPending}
                        onClick={() => revisar.mutate(b)}
                      >
                        Revisar
                      </button>
                    )}
                  </td>
                </tr>
              );
            });
          })}
        </tbody>
      </table>
      {(evaluacion.data ?? []).length === 0 && !evaluacion.isLoading && (
        <p className="text-gray-500">
          Sin proveedores sujetos a homologación PRL o CAE.
        </p>
      )}
      <label className="flex items-center gap-2 text-xs">
        <input
          type="checkbox"
          checked={verResueltos}
          onChange={(e) => setVerResueltos(e.target.checked)}
        />
        Ver bloqueos resueltos ({historico.length})
      </label>
      {verResueltos && (
        <ul aria-label="Bloqueos PRL/CAE resueltos" className="space-y-1">
          {historico.map((b) => (
            <li key={b.id} data-cumplimiento-id={b.id} className="text-xs">
              {b.proveedor} · {AMBITO_LABELS[b.ambito]} · {obra(b.obraId)} ·{' '}
              {b.resolucion ? RESOLUCION_LABELS[b.resolucion] : ''} ·{' '}
              {b.resueltoEn?.slice(0, 10)}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function Generar() {
  const qc = useQueryClient();
  const toast = useToast();
  const avisarError = useAvisarError();
  const [obraId, setObraId] = useState('');
  const [bankAccountId, setBankAccountId] = useState('');
  const [fechaCorte, setFechaCorte] = useState(() => masDias(15));
  const [fechaEjecucion, setFechaEjecucion] = useState(() => masDias(1));
  const [criterio, setCriterio] =
    useState<CriterioPropuestaPago>('vencimiento');
  const [limite, setLimite] = useState('');
  const [concepto, setConcepto] = useState('');
  const clave = useRef(nuevoUuid());
  const obras = useQuery({
    queryKey: ['projects', 'todas'],
    queryFn: () => projectsApi.list('', ''),
  });
  const cuentas = useQuery({
    queryKey: ['treasury', 'cuentas', 'activas'],
    queryFn: () => treasuryApi.listBankAccounts(true),
  });
  const limiteCentimos = limite.trim() ? aEscalado(limite, 2) : null;
  const limiteValido =
    !limite.trim() || (limiteCentimos !== null && limiteCentimos !== '0');
  const generar = useMutation({
    mutationFn: () =>
      propuestasPagoApi.generar(
        {
          obraId,
          bankAccountId,
          fechaCorte,
          fechaEjecucion,
          criterio,
          limiteCentimos,
          concepto: concepto.trim() || null,
        },
        clave.current,
      ),
    onSuccess: (p) => {
      clave.current = nuevoUuid();
      toast(`Propuesta ${p.numero}: ${p.seleccionados} vencimientos`);
      void qc.invalidateQueries({ queryKey: ['propuestas-pago'] });
    },
    onError: (e) => avisarError(e),
  });
  return (
    <section aria-label="Generar propuesta" className={seccionCls}>
      <h2 className="font-semibold">Generar propuesta</h2>
      {(obras.isError || cuentas.isError) && (
        <ErrorBanner message="No se pudieron cargar obras o cuentas" />
      )}
      <div className="flex flex-wrap items-end gap-2">
        <select
          aria-label="Obra de la propuesta"
          className={selectCls}
          value={obraId}
          onChange={(e) => setObraId(e.target.value)}
        >
          <option value="">Obra…</option>
          {(obras.data ?? []).map((p) => (
            <option key={p.id} value={p.id}>
              {p.code} · {p.name}
            </option>
          ))}
        </select>
        <select
          aria-label="Cuenta de pago"
          className={selectCls}
          value={bankAccountId}
          onChange={(e) => setBankAccountId(e.target.value)}
        >
          <option value="">Cuenta…</option>
          {(cuentas.data ?? []).map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}
            </option>
          ))}
        </select>
        <label className="flex flex-col text-xs">
          Vencimientos hasta
          <input
            aria-label="Fecha de corte"
            type="date"
            className={inputCls}
            value={fechaCorte}
            onChange={(e) => setFechaCorte(e.target.value)}
          />
        </label>
        <label className="flex flex-col text-xs">
          Ejecución
          <input
            aria-label="Fecha de ejecución"
            type="date"
            className={inputCls}
            min={hoy()}
            value={fechaEjecucion}
            onChange={(e) => setFechaEjecucion(e.target.value)}
          />
        </label>
        <select
          aria-label="Criterio de prioridad"
          className={selectCls}
          value={criterio}
          onChange={(e) => setCriterio(e.target.value as CriterioPropuestaPago)}
        >
          {CRITERIOS_PROPUESTA_PAGO.map((c) => (
            <option key={c} value={c}>
              {CRITERIO_LABELS[c]}
            </option>
          ))}
        </select>
        <input
          aria-label="Límite de tesorería (€)"
          className={inputCls}
          inputMode="decimal"
          placeholder="Sin límite"
          value={limite}
          onChange={(e) => setLimite(e.target.value)}
        />
        <input
          aria-label="Concepto de la remesa"
          className={inputCls}
          value={concepto}
          onChange={(e) => setConcepto(e.target.value)}
        />
        <button
          type="button"
          className={btnPrimaryCls}
          disabled={
            !obraId || !bankAccountId || !limiteValido || generar.isPending
          }
          onClick={() => generar.mutate()}
        >
          Generar propuesta
        </button>
      </div>
      {!limiteValido && (
        <p className="text-xs text-red-600">
          Límite no válido: euros con hasta dos decimales.
        </p>
      )}
    </section>
  );
}

function Propuestas({
  puedeAccion,
  usuarioId,
}: {
  puedeAccion: boolean;
  usuarioId: string | null;
}) {
  const qc = useQueryClient();
  const toast = useToast();
  const avisarError = useAvisarError();
  const clave = useClaves();
  const [abierta, setAbierta] = useState<string | null>(null);
  const [seleccion, setSeleccion] = useState<Record<string, boolean>>({});
  const [motivo, setMotivo] = useState('');
  const propuestas = useQuery({
    queryKey: ['propuestas-pago'],
    queryFn: () => propuestasPagoApi.propuestas(),
  });
  const accion = useMutation({
    mutationFn: ({ p, a }: { p: PropuestaPagoDto; a: AccionPropuesta }) => {
      if (!puedePropuesta(p, a, puedeAccion, usuarioId))
        throw new Error('Acción no disponible');
      const datos =
        a === 'revisar'
          ? {
              cambios: p.lineas
                .filter(
                  (l) =>
                    seleccion[l.vencimientoId] !== undefined &&
                    seleccion[l.vencimientoId] !== l.incluido,
                )
                .map((l) => ({
                  vencimientoId: l.vencimientoId,
                  incluir: seleccion[l.vencimientoId],
                })),
            }
          : a === 'anular'
            ? { motivo }
            : undefined;
      return propuestasPagoApi.accion(
        p.id,
        a,
        p.version,
        clave(`${p.id}:${a}:${p.version}`),
        datos,
      );
    },
    onSuccess: (p) => {
      toast(`Propuesta ${p.numero} ${p.estado}`);
      setSeleccion({});
      setMotivo('');
      void qc.invalidateQueries({ queryKey: ['propuestas-pago'] });
    },
    onError: (e) => avisarError(e),
  });
  return (
    <section aria-label="Propuestas de pago" className={seccionCls}>
      <h2 className="font-semibold">Propuestas de pago</h2>
      {propuestas.isError && <ErrorBanner message={propuestas.error.message} />}
      {puedeAccion && (
        <input
          aria-label="Motivo de anulación"
          className={inputCls}
          placeholder="Motivo (mín. 5 caracteres)"
          value={motivo}
          onChange={(e) => setMotivo(e.target.value)}
        />
      )}
      <ul className="space-y-2">
        {(propuestas.data ?? []).map((p) => {
          const lineas = p.lineas.map((l) => ({
            ...l,
            incluido: seleccion[l.vencimientoId] ?? l.incluido,
          }));
          const cambios = p.lineas.some(
            (l) =>
              seleccion[l.vencimientoId] !== undefined &&
              seleccion[l.vencimientoId] !== l.incluido,
          );
          const editable = puedePropuesta(p, 'revisar', puedeAccion);
          return (
            <li
              key={p.id}
              data-propuesta-id={p.id}
              className="rounded border p-2"
            >
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  className="font-medium underline"
                  onClick={() => {
                    setAbierta(abierta === p.id ? null : p.id);
                    setSeleccion({});
                  }}
                >
                  {p.numero}
                </button>
                <span>{p.estado}</span>
                <span>
                  {p.seleccionados} vto. · {eur(p.seleccionadoCentimos)}
                  {p.limiteCentimos && ` de ${eur(p.limiteCentimos)}`}
                </span>
                <span className="text-xs text-gray-500">
                  {CRITERIO_LABELS[p.criterio]} · hasta {p.fechaCorte}
                </span>
                {puedePropuesta(p, 'aprobar', puedeAccion, usuarioId) && (
                  <button
                    type="button"
                    className={btnPrimaryCls}
                    disabled={accion.isPending}
                    onClick={() => accion.mutate({ p, a: 'aprobar' })}
                  >
                    Aprobar
                  </button>
                )}
                {p.estado === 'borrador' &&
                  puedeAccion &&
                  p.creadaPor === usuarioId && (
                    <span className="text-xs text-amber-700">
                      La aprueba otra persona
                    </span>
                  )}
                {puedePropuesta(p, 'remesar', puedeAccion) && (
                  <button
                    type="button"
                    className={btnPrimaryCls}
                    disabled={accion.isPending}
                    onClick={() => accion.mutate({ p, a: 'remesar' })}
                  >
                    Remesar
                  </button>
                )}
                {puedePropuesta(p, 'anular', puedeAccion) && (
                  <button
                    type="button"
                    className={btnGhostCls}
                    disabled={accion.isPending || motivo.trim().length < 5}
                    onClick={() => accion.mutate({ p, a: 'anular' })}
                  >
                    Anular
                  </button>
                )}
              </div>
              {abierta === p.id && (
                <table
                  className="mt-2 w-full text-left"
                  aria-label={`Vencimientos de ${p.numero}`}
                >
                  <thead>
                    <tr>
                      <th>Incluir</th>
                      <th>Factura</th>
                      <th>Proveedor</th>
                      <th>Vence</th>
                      <th>Pendiente</th>
                      <th>Situación</th>
                    </tr>
                  </thead>
                  <tbody>
                    {lineas.map((l) => (
                      <tr key={l.vencimientoId} className="border-t">
                        <td>
                          <input
                            type="checkbox"
                            aria-label={`Incluir ${l.numeroFactura}`}
                            checked={l.incluido}
                            disabled={
                              !editable ||
                              !lineaRevisable(
                                l.incluido,
                                p.lineas.find(
                                  (x) => x.vencimientoId === l.vencimientoId,
                                )!.motivoExclusion ?? 'manual',
                              )
                            }
                            onChange={(e) =>
                              setSeleccion((s) => ({
                                ...s,
                                [l.vencimientoId]: e.target.checked,
                              }))
                            }
                          />
                        </td>
                        <td>{l.numeroFactura}</td>
                        <td>{l.proveedor}</td>
                        <td>{l.fechaVencimiento}</td>
                        <td>{eur(l.pendienteCentimos)}</td>
                        <td>
                          {l.incluido
                            ? 'Incluido'
                            : MOTIVO_EXCLUSION_LABELS[
                                l.motivoExclusion ?? 'manual'
                              ]}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                  {editable && (
                    <tfoot>
                      <tr>
                        <td colSpan={6}>
                          <span aria-label="Total revisado">
                            Total {eur(totalIncluido(lineas))}
                          </span>{' '}
                          <button
                            type="button"
                            className={btnGhostCls}
                            disabled={!cambios || accion.isPending}
                            onClick={() => accion.mutate({ p, a: 'revisar' })}
                          >
                            Guardar revisión
                          </button>
                        </td>
                      </tr>
                    </tfoot>
                  )}
                </table>
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
}

function Bloqueos({
  puedeCrear,
  puedeAccion,
}: {
  puedeCrear: boolean;
  puedeAccion: boolean;
}) {
  const qc = useQueryClient();
  const toast = useToast();
  const avisarError = useAvisarError();
  const clave = useClaves();
  const [contactId, setContactId] = useState('');
  const [projectId, setProjectId] = useState('');
  const [tipo, setTipo] = useState<TipoBloqueoPago>('cumplimiento');
  const [motivo, setMotivo] = useState('');
  const [motivoLevantar, setMotivoLevantar] = useState('');
  const alta = useRef(nuevoUuid());
  const proveedores = useQuery({
    queryKey: ['contacts', 'proveedor'],
    queryFn: () => contactsApi.list('', 'proveedor'),
    enabled: puedeCrear,
  });
  const obras = useQuery({
    queryKey: ['projects', 'todas'],
    queryFn: () => projectsApi.list('', ''),
    enabled: puedeCrear,
  });
  const bloqueos = useQuery({
    queryKey: ['propuestas-pago', 'bloqueos'],
    queryFn: () => propuestasPagoApi.bloqueos(),
  });
  // Los bloqueos del cumplimiento PRL/CAE se resuelven solos (409 si se levantan).
  const cumplimiento = useQuery({
    queryKey: [...CLAVE_CUMPLIMIENTO, 'bloqueos'],
    queryFn: () => cumplimientoPagosApi.bloqueos(),
  });
  const automaticos = bloqueosAutomaticos(cumplimiento.data ?? []);
  const nombre = (id: string) =>
    (proveedores.data ?? []).find((c) => c.id === id)?.legalName ?? id;
  const bloquear = useMutation({
    mutationFn: () =>
      propuestasPagoApi.bloquear(
        { contactId, projectId: projectId || null, tipo, motivo },
        alta.current,
      ),
    onSuccess: () => {
      alta.current = nuevoUuid();
      setMotivo('');
      toast('Pago bloqueado');
      void qc.invalidateQueries({ queryKey: ['propuestas-pago'] });
    },
    onError: (e) => avisarError(e),
  });
  const levantar = useMutation({
    mutationFn: (b: BloqueoPagoDto) => {
      if (!puedeLevantar(b, puedeAccion))
        throw new Error('Acción no disponible');
      return propuestasPagoApi.levantar(
        b.id,
        b.version,
        clave(`${b.id}:${b.version}`),
        motivoLevantar,
      );
    },
    onSuccess: () => {
      setMotivoLevantar('');
      toast('Bloqueo levantado');
      void qc.invalidateQueries({ queryKey: ['propuestas-pago'] });
    },
    onError: (e) => avisarError(e),
  });
  return (
    <section aria-label="Bloqueos de pago" className={seccionCls}>
      <h2 className="font-semibold">Bloqueos de pago</h2>
      {bloqueos.isError && <ErrorBanner message={bloqueos.error.message} />}
      {puedeCrear && (
        <div className="flex flex-wrap items-end gap-2">
          <select
            aria-label="Proveedor a bloquear"
            className={selectCls}
            value={contactId}
            onChange={(e) => setContactId(e.target.value)}
          >
            <option value="">Proveedor…</option>
            {(proveedores.data ?? []).map((c) => (
              <option key={c.id} value={c.id}>
                {c.legalName}
              </option>
            ))}
          </select>
          <select
            aria-label="Obra del bloqueo"
            className={selectCls}
            value={projectId}
            onChange={(e) => setProjectId(e.target.value)}
          >
            <option value="">Todas las obras</option>
            {(obras.data ?? []).map((p) => (
              <option key={p.id} value={p.id}>
                {p.code} · {p.name}
              </option>
            ))}
          </select>
          <select
            aria-label="Tipo de bloqueo"
            className={selectCls}
            value={tipo}
            onChange={(e) => setTipo(e.target.value as TipoBloqueoPago)}
          >
            {TIPOS_BLOQUEO_PAGO.map((t) => (
              <option key={t} value={t}>
                {t}
              </option>
            ))}
          </select>
          <input
            aria-label="Motivo del bloqueo"
            className={inputCls}
            value={motivo}
            onChange={(e) => setMotivo(e.target.value)}
          />
          <button
            type="button"
            className={btnPrimaryCls}
            disabled={
              !contactId || motivo.trim().length < 5 || bloquear.isPending
            }
            onClick={() => bloquear.mutate()}
          >
            Bloquear pagos
          </button>
        </div>
      )}
      {puedeAccion && (
        <input
          aria-label="Motivo para levantar"
          className={inputCls}
          placeholder="Motivo (mín. 5 caracteres)"
          value={motivoLevantar}
          onChange={(e) => setMotivoLevantar(e.target.value)}
        />
      )}
      <ul className="space-y-1">
        {(bloqueos.data ?? []).map((b) => (
          <li
            key={b.id}
            data-bloqueo-id={b.id}
            className="flex flex-wrap items-center gap-2"
          >
            <span>
              {nombre(b.contactId)} · {b.tipo} · {b.estado}
            </span>
            <span className="text-xs text-gray-500">{b.motivo}</span>
            {automaticos.has(b.id) && (
              <span className="rounded bg-red-100 px-2 py-0.5 text-xs text-red-800">
                Automático PRL/CAE
              </span>
            )}
            {puedeLevantar(b, puedeAccion) && !automaticos.has(b.id) && (
              <button
                type="button"
                className={btnGhostCls}
                disabled={
                  levantar.isPending || motivoLevantar.trim().length < 5
                }
                onClick={() => levantar.mutate(b)}
              >
                Levantar
              </button>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}
