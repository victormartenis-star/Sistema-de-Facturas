'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';
import {
  IOT_ALERTA_ESTADO_LABELS,
  IOT_ALERTA_GRAVEDAD_LABELS,
  IOT_ALERTA_TIPO_LABELS,
  MOTIVO_PREVENTIVO_LABELS,
  TIPOS_COSTE_OPERATIVO,
  TIPO_COSTE_OPERATIVO_LABELS,
  type EvaluacionPreventivoDto,
  type IotAlertaDto,
  type OrdenTrabajoDto,
  type TipoCosteOperativo,
} from '@erp/shared';
import {
  almacenApi,
  eamApi,
  fleetIotApi,
  formatDate,
  formatEur,
} from '@/lib/api';
import { nuevoUuid } from '@/lib/api-error';
import { crearGuardaEnvio } from '@/lib/envio-unico';
import { usePermisos } from '@/lib/permisos';
import { Autorizado } from '@/components/autorizado';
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
const num = (s: string) => Number(s.trim().replace(',', '.'));
const VIVAS = ['abierta', 'planificada', 'en_curso'];

function useRefrescar() {
  const qc = useQueryClient();
  return () => {
    void qc.invalidateQueries({ queryKey: ['eam'] });
    void qc.invalidateQueries({ queryKey: ['fleet-iot'] });
    void qc.invalidateQueries({ queryKey: ['almacen'] });
  };
}

/** Guarda de envío único liberada al terminar cualquier mutación de la sección. */
function useGuarda(ocupado: boolean) {
  const [guarda] = useState(crearGuardaEnvio);
  useEffect(() => {
    if (!ocupado) guarda.liberar();
  }, [ocupado, guarda]);
  return guarda;
}

export default function MantenimientoPredictivoPage() {
  return (
    <div>
      <PageHeader
        title="Mantenimiento predictivo"
        subtitle="Telemetría IoT con plausibilidad de contadores (horas, km y ciclos), preventivo automático por contador o calendario sin duplicar órdenes vivas, reservas y devoluciones de repuestos en las órdenes y TCO con combustible, seguro y otros costes operativos."
      />
      <AlertasIot />
      <Preventivo />
      <RepuestosOrden />
      <CostesOperativos />
    </div>
  );
}

/* ───────────────────────────── alertas IoT ───────────────────────────── */

function AlertasIot() {
  const [estado, setEstado] = useState('abierta');
  const [notas, setNotas] = useState('');
  const { can } = usePermisos();
  const toast = useToast();
  const avisarError = useAvisarError();
  const refrescar = useRefrescar();
  const alertas = useQuery({
    queryKey: ['fleet-iot', 'alertas', estado],
    queryFn: () => fleetIotApi.alertas({ estado: estado || undefined }),
  });
  const reconocer = useMutation({
    mutationFn: (a: IotAlertaDto) => fleetIotApi.reconocer(a.id, a.version),
    onSuccess: () => {
      toast('Alerta reconocida');
      refrescar();
    },
    onError: (e) => avisarError(e, refrescar),
  });
  const cerrar = useMutation({
    mutationFn: (a: IotAlertaDto) =>
      fleetIotApi.cerrar(a.id, notas.trim() || null, a.version),
    onSuccess: () => {
      setNotas('');
      toast('Alerta cerrada');
      refrescar();
    },
    onError: (e) => avisarError(e, refrescar),
  });
  const ocupado = reconocer.isPending || cerrar.isPending;
  const guarda = useGuarda(ocupado);
  const puede = can('crear', 'aviso_averia');

  return (
    <section className="mb-8">
      <h2 className="mb-2 text-sm font-semibold">Alertas IoT</h2>
      <div className="mb-2 flex flex-wrap items-center gap-2 text-xs">
        <select
          className={selectCls}
          value={estado}
          onChange={(e) => setEstado(e.target.value)}
          aria-label="Estado de las alertas"
        >
          <option value="">Todas</option>
          {Object.entries(IOT_ALERTA_ESTADO_LABELS).map(([k, v]) => (
            <option key={k} value={k}>
              {v}
            </option>
          ))}
        </select>
        {puede && (
          <input
            className={`${inputCls} flex-1`}
            placeholder="Notas de cierre"
            value={notas}
            maxLength={500}
            onChange={(e) => setNotas(e.target.value)}
            aria-label="Notas de cierre"
          />
        )}
      </div>
      {alertas.isError && (
        <ErrorBanner message={(alertas.error as Error).message} />
      )}
      <ul className="text-sm">
        {(alertas.data ?? []).map((a) => (
          <li
            key={a.id}
            className="flex items-center justify-between gap-2 border-b border-gray-100 py-1"
          >
            <span>
              <span className="font-medium">{a.equipoNombre}</span> ·{' '}
              {IOT_ALERTA_TIPO_LABELS[a.tipo]} ·{' '}
              {IOT_ALERTA_GRAVEDAD_LABELS[a.gravedad]} · {a.mensaje}
              <span className="ml-2 text-xs text-gray-500">
                {IOT_ALERTA_ESTADO_LABELS[a.estado]} ·{' '}
                {formatDate(a.createdAt.slice(0, 10))}
              </span>
            </span>
            {puede && a.estado !== 'cerrada' && (
              <span className="flex gap-1">
                {a.estado === 'abierta' && (
                  <button
                    type="button"
                    className={btnGhostCls}
                    disabled={ocupado}
                    onClick={() => {
                      if (ocupado || !guarda.intentar()) return;
                      reconocer.mutate(a);
                    }}
                  >
                    Reconocer
                  </button>
                )}
                <button
                  type="button"
                  className={btnGhostCls}
                  disabled={ocupado}
                  onClick={() => {
                    if (ocupado || !guarda.intentar()) return;
                    cerrar.mutate(a);
                  }}
                >
                  Cerrar
                </button>
              </span>
            )}
          </li>
        ))}
        {alertas.data?.length === 0 && (
          <li className="py-1 text-xs text-gray-500">Sin alertas.</li>
        )}
      </ul>
    </section>
  );
}

/* ───────────────────────── preventivo automático ───────────────────────── */

function Preventivo() {
  const [soloAutomaticos, setSoloAutomaticos] = useState(true);
  const [resultado, setResultado] = useState<EvaluacionPreventivoDto | null>(
    null,
  );
  const clave = useRef(nuevoUuid());
  const { can } = usePermisos();
  const toast = useToast();
  const avisarError = useAvisarError();
  const refrescar = useRefrescar();
  const evaluar = useMutation({
    mutationFn: (simular: boolean) =>
      eamApi.evaluarPreventivo(
        { soloAutomaticos, simular },
        simular ? nuevoUuid() : clave.current,
      ),
    onSuccess: (r) => {
      if (!r.simulacion) clave.current = nuevoUuid();
      setResultado(r);
      toast(
        r.simulacion
          ? `Simulación: ${r.lineas.filter((l) => l.motivo === 'GENERAR').length} orden(es) a generar`
          : `${r.generadas} orden(es) preventiva(s) generada(s)`,
      );
      refrescar();
    },
    onError: (e) => avisarError(e, refrescar),
  });
  const guarda = useGuarda(evaluar.isPending);
  const puede = can('crear', 'mantenimiento');

  return (
    <section className="mb-8">
      <h2 className="mb-2 text-sm font-semibold">Preventivo automático</h2>
      <p className="mb-2 text-xs text-gray-600">
        Los planes con generación automática crean su orden al recibir una
        lectura que los hace vencer. Los de calendario vencen sin lecturas: la
        evaluación los dispara. Nunca se duplica una orden viva del mismo plan.
      </p>
      <Autorizado accion="crear" recurso="mantenimiento">
        <div className="mb-3 flex flex-wrap items-center gap-2 rounded-lg bg-gray-50 p-3 text-sm">
          <label className="flex items-center gap-1 text-xs">
            <input
              type="checkbox"
              checked={soloAutomaticos}
              onChange={(e) => setSoloAutomaticos(e.target.checked)}
            />
            Solo planes automáticos
          </label>
          <button
            type="button"
            className={btnGhostCls}
            disabled={evaluar.isPending}
            onClick={() => {
              if (!puede || evaluar.isPending || !guarda.intentar()) return;
              evaluar.mutate(true);
            }}
          >
            Simular
          </button>
          <button
            type="button"
            className={btnPrimaryCls}
            disabled={evaluar.isPending}
            onClick={() => {
              if (!puede || evaluar.isPending || !guarda.intentar()) return;
              evaluar.mutate(false);
            }}
          >
            Evaluar y generar
          </button>
        </div>
      </Autorizado>
      {resultado && (
        <div className="overflow-x-auto rounded-xl border bg-white shadow-sm">
          <table className="w-full text-sm">
            <thead className="bg-gray-50 text-left text-xs text-gray-500">
              <tr>
                <th className="px-3 py-2">Equipo</th>
                <th className="px-3 py-2">Plan</th>
                <th className="px-3 py-2">Estado</th>
                <th className="px-3 py-2">Resultado</th>
                <th className="px-3 py-2">Orden</th>
              </tr>
            </thead>
            <tbody>
              {resultado.lineas.map((l) => (
                <tr key={l.planId} className="border-t border-gray-100">
                  <td className="px-3 py-1.5">{l.equipoNombre}</td>
                  <td className="px-3 py-1.5">{l.planNombre}</td>
                  <td className="px-3 py-1.5 text-xs">
                    {l.estado}
                    {l.criterio && ` · ${l.criterio}`}
                  </td>
                  <td className="px-3 py-1.5 text-xs">
                    {MOTIVO_PREVENTIVO_LABELS[l.motivo]}
                  </td>
                  <td className="px-3 py-1.5 text-xs">
                    {l.ordenNumero ?? (l.ordenId ? 'viva' : '—')}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

/* ───────────────────── repuestos: reserva y devolución ───────────────────── */

function RepuestosOrden() {
  const [ordenId, setOrdenId] = useState('');
  const [almacenId, setAlmacenId] = useState('');
  const [articuloId, setArticuloId] = useState('');
  const [cantidad, setCantidad] = useState('');
  const [fecha, setFecha] = useState(hoy);
  const clave = useRef(nuevoUuid());
  const { can } = usePermisos();
  const toast = useToast();
  const avisarError = useAvisarError();
  const refrescar = useRefrescar();
  const ordenes = useQuery({
    queryKey: ['eam', 'ordenes', 'vivas'],
    queryFn: () => eamApi.ordenes(),
  });
  const orden = useQuery({
    queryKey: ['eam', 'orden', ordenId],
    queryFn: () => eamApi.orden(ordenId),
    enabled: ordenId !== '',
  });
  const almacenes = useQuery({
    queryKey: ['almacen', 'almacenes'],
    queryFn: () => almacenApi.almacenes(),
  });
  const articulos = useQuery({
    queryKey: ['almacen', 'articulos'],
    queryFn: () => almacenApi.articulos(),
  });
  const hecho = (texto: string) => (o: OrdenTrabajoDto) => {
    clave.current = nuevoUuid();
    setCantidad('');
    toast(`${o.numero}: ${texto}`);
    refrescar();
  };
  const reservar = useMutation({
    mutationFn: (o: OrdenTrabajoDto) =>
      eamApi.reservarRepuestos(
        o.id,
        { almacenId, lineas: [{ articuloId, cantidad: num(cantidad) }] },
        o.version,
        clave.current,
      ),
    onSuccess: hecho('repuesto reservado'),
    onError: (e) => avisarError(e, refrescar),
  });
  const devolver = useMutation({
    mutationFn: (o: OrdenTrabajoDto) =>
      eamApi.devolverRepuestos(
        o.id,
        {
          almacenId,
          fecha,
          lineas: [{ articuloId, cantidad: num(cantidad) }],
        },
        o.version,
        clave.current,
      ),
    onSuccess: hecho('repuesto devuelto al almacén'),
    onError: (e) => avisarError(e, refrescar),
  });
  const liberar = useMutation({
    mutationFn: ({ o, reservaId }: { o: OrdenTrabajoDto; reservaId: string }) =>
      eamApi.liberarReserva(o.id, { reservaId }, o.version, nuevoUuid()),
    onSuccess: hecho('reserva liberada'),
    onError: (e) => avisarError(e, refrescar),
  });
  const ocupado = reservar.isPending || devolver.isPending || liberar.isPending;
  const guarda = useGuarda(ocupado);
  const o = orden.data;
  const puede = can('crear', 'mantenimiento');
  const valido =
    !!o && almacenId !== '' && articuloId !== '' && num(cantidad) > 0;

  return (
    <section className="mb-8">
      <h2 className="mb-2 text-sm font-semibold">Repuestos de la orden</h2>
      <div className="mb-2 flex flex-wrap items-center gap-2 text-sm">
        <select
          className={selectCls}
          value={ordenId}
          onChange={(e) => setOrdenId(e.target.value)}
          aria-label="Orden de trabajo"
        >
          <option value="">Orden viva…</option>
          {(ordenes.data ?? [])
            .filter((x) => VIVAS.includes(x.estado))
            .map((x) => (
              <option key={x.id} value={x.id}>
                {x.numero} · {x.equipoNombre} · {x.descripcion.slice(0, 40)}
              </option>
            ))}
        </select>
      </div>
      {orden.isError && (
        <ErrorBanner message={(orden.error as Error).message} />
      )}
      {o && (
        <>
          <Autorizado accion="crear" recurso="mantenimiento">
            <form
              className="mb-3 flex flex-wrap items-end gap-2 rounded-lg bg-gray-50 p-3"
              onSubmit={(e) => e.preventDefault()}
            >
              <select
                className={selectCls}
                value={almacenId}
                onChange={(e) => setAlmacenId(e.target.value)}
                aria-label="Almacén"
              >
                <option value="">Almacén…</option>
                {(almacenes.data ?? []).map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.codigo} · {a.nombre}
                  </option>
                ))}
              </select>
              <select
                className={selectCls}
                value={articuloId}
                onChange={(e) => setArticuloId(e.target.value)}
                aria-label="Artículo"
              >
                <option value="">Artículo…</option>
                {(articulos.data ?? []).map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.codigo} · {a.nombre}
                  </option>
                ))}
              </select>
              <input
                className={`${inputCls} w-24`}
                inputMode="decimal"
                placeholder="Cantidad"
                value={cantidad}
                onChange={(e) => setCantidad(e.target.value)}
                aria-label="Cantidad"
              />
              <input
                type="date"
                className={inputCls}
                value={fecha}
                max={hoy()}
                min={o.fechaAviso}
                onChange={(e) => setFecha(e.target.value)}
                aria-label="Fecha de la devolución"
              />
              <button
                type="button"
                className={btnGhostCls}
                disabled={!valido || ocupado}
                onClick={() => {
                  if (!puede || !valido || ocupado || !guarda.intentar())
                    return;
                  reservar.mutate(o);
                }}
              >
                Reservar
              </button>
              <button
                type="button"
                className={btnPrimaryCls}
                disabled={!valido || ocupado}
                onClick={() => {
                  if (!puede || !valido || ocupado || !guarda.intentar())
                    return;
                  devolver.mutate(o);
                }}
              >
                Devolver al almacén
              </button>
            </form>
          </Autorizado>
          <div className="grid gap-4 text-sm md:grid-cols-2">
            <div>
              <h3 className="mb-1 text-xs font-semibold text-gray-600">
                Reservas
              </h3>
              <ul>
                {o.reservas.map((r) => (
                  <li
                    key={r.id}
                    className="flex items-center justify-between border-b border-gray-100 py-1"
                  >
                    <span>
                      {r.articuloCodigo} en {r.almacenCodigo}: reservado{' '}
                      {r.cantidad}, consumido {r.consumida}, liberado{' '}
                      {r.liberada} · <strong>pendiente {r.pendiente}</strong>
                    </span>
                    {puede && r.pendiente > 0 && (
                      <button
                        type="button"
                        className={btnGhostCls}
                        disabled={ocupado}
                        onClick={() => {
                          if (ocupado || !guarda.intentar()) return;
                          liberar.mutate({ o, reservaId: r.id });
                        }}
                      >
                        Liberar
                      </button>
                    )}
                  </li>
                ))}
                {o.reservas.length === 0 && (
                  <li className="text-xs text-gray-500">Sin reservas.</li>
                )}
              </ul>
            </div>
            <div>
              <h3 className="mb-1 text-xs font-semibold text-gray-600">
                Consumos y devoluciones · neto{' '}
                {formatEur(o.costeRepuestosAlmacen)}
              </h3>
              <ul>
                {o.repuestos.map((r) => (
                  <li
                    key={r.movimientoId}
                    className="border-b border-gray-100 py-1"
                  >
                    {r.tipo === 'devolucion' ? 'Devolución' : 'Consumo'} ·{' '}
                    {formatDate(r.fecha)} · {r.articuloCodigo} · {r.cantidad} ·{' '}
                    {formatEur(r.valor)}
                    {r.lotes.length > 0 &&
                      ` · lotes ${r.lotes.map((l) => `${l.codigo} (${l.cantidad})`).join(', ')}`}
                  </li>
                ))}
              </ul>
            </div>
          </div>
        </>
      )}
    </section>
  );
}

/* ──────────────────────── costes operativos y TCO ──────────────────────── */

function CostesOperativos() {
  const [equipoId, setEquipoId] = useState('');
  const [tipo, setTipo] = useState<TipoCosteOperativo>('combustible');
  const [fechaCoste, setFechaCoste] = useState(hoy);
  const [desde, setDesde] = useState('');
  const [hasta, setHasta] = useState('');
  const [importe, setImporte] = useState('');
  const [litros, setLitros] = useState('');
  const [motivo, setMotivo] = useState('');
  const anio = hoy().slice(0, 4);
  const [periodo, setPeriodo] = useState({
    desde: `${anio}-01-01`,
    hasta: hoy(),
  });
  const clave = useRef(nuevoUuid());
  const { can } = usePermisos();
  const toast = useToast();
  const avisarError = useAvisarError();
  const refrescar = useRefrescar();
  const equipos = useQuery({
    queryKey: ['eam', 'equipos'],
    queryFn: () => eamApi.equipos(),
  });
  const costes = useQuery({
    queryKey: ['eam', 'costes-operativos', equipoId],
    queryFn: () => eamApi.costesOperativos(equipoId),
    enabled: equipoId !== '',
  });
  const tco = useQuery({
    queryKey: ['eam', 'tarifa-sugerida', equipoId, periodo],
    queryFn: () => eamApi.tarifaSugerida(equipoId, periodo),
    enabled: equipoId !== '' && periodo.desde <= periodo.hasta,
  });
  const crear = useMutation({
    mutationFn: () =>
      eamApi.crearCosteOperativo(
        equipoId,
        {
          tipo,
          fecha: fechaCoste,
          importe: num(importe),
          ...(desde && hasta ? { desde, hasta } : {}),
          ...(tipo === 'combustible' && num(litros) > 0
            ? { litros: num(litros) }
            : {}),
        },
        clave.current,
      ),
    onSuccess: () => {
      clave.current = nuevoUuid();
      setImporte('');
      setLitros('');
      toast('Coste operativo registrado');
      refrescar();
    },
    onError: (e) => avisarError(e, refrescar),
  });
  const anular = useMutation({
    mutationFn: (c: { id: string; version: number }) =>
      eamApi.anularCosteOperativo(c.id, motivo.trim(), c.version, nuevoUuid()),
    onSuccess: () => {
      setMotivo('');
      toast('Coste anulado');
      refrescar();
    },
    onError: (e) => avisarError(e, refrescar),
  });
  const ocupado = crear.isPending || anular.isPending;
  const guarda = useGuarda(ocupado);
  const puede = can('crear', 'mantenimiento');
  const valido =
    equipoId !== '' &&
    num(importe) > 0 &&
    (tipo !== 'seguro' || (desde !== '' && hasta !== '' && hasta >= desde));
  const t = tco.data;

  return (
    <section className="mb-8">
      <h2 className="mb-2 text-sm font-semibold">
        Costes operativos y TCO del equipo
      </h2>
      <p className="mb-2 text-xs text-gray-600">
        Registro analítico: no crea asientos ni carga coste a la obra (lo
        contable entra por la factura de compra). El seguro se reparte por días
        de cobertura.
      </p>
      <div className="mb-2 flex flex-wrap items-center gap-2 text-sm">
        <select
          className={selectCls}
          value={equipoId}
          onChange={(e) => setEquipoId(e.target.value)}
          aria-label="Equipo"
        >
          <option value="">Equipo…</option>
          {(equipos.data ?? []).map((e) => (
            <option key={e.id} value={e.id}>
              {e.codigo ? `${e.codigo} · ` : ''}
              {e.nombre}
            </option>
          ))}
        </select>
        <input
          type="date"
          className={inputCls}
          value={periodo.desde}
          onChange={(e) => setPeriodo((p) => ({ ...p, desde: e.target.value }))}
          aria-label="TCO desde"
        />
        <input
          type="date"
          className={inputCls}
          value={periodo.hasta}
          onChange={(e) => setPeriodo((p) => ({ ...p, hasta: e.target.value }))}
          aria-label="TCO hasta"
        />
      </div>
      {tco.isError && <ErrorBanner message={(tco.error as Error).message} />}
      {t && (
        <dl className="mb-3 grid grid-cols-2 gap-2 rounded-lg border bg-white p-3 text-sm md:grid-cols-4">
          {(
            [
              ['Amortización', t.amortizacion],
              ['Mantenimiento y repuestos', t.mantenimiento],
              ['Combustible', t.combustible],
              ['Seguro', t.seguro],
              ['Otros', t.otros],
              ['TCO total', t.costeTotal],
            ] as const
          ).map(([k, v]) => (
            <div key={k}>
              <dt className="text-xs text-gray-500">{k}</dt>
              <dd className="tabular-nums">{formatEur(v)}</dd>
            </div>
          ))}
          <div>
            <dt className="text-xs text-gray-500">Horas trabajadas</dt>
            <dd className="tabular-nums">{t.horasTrabajadas}</dd>
          </div>
          <div>
            <dt className="text-xs text-gray-500">Tarifa sugerida (€/h)</dt>
            <dd className="tabular-nums">
              {t.tarifaSugerida === null
                ? 'sin horas'
                : formatEur(t.tarifaSugerida)}
            </dd>
          </div>
        </dl>
      )}
      {equipoId && (
        <Autorizado accion="crear" recurso="mantenimiento">
          <form
            className="mb-3 flex flex-wrap items-end gap-2 rounded-lg bg-gray-50 p-3"
            onSubmit={(e) => {
              e.preventDefault();
              if (!puede || !valido || ocupado || !guarda.intentar()) return;
              crear.mutate();
            }}
          >
            <select
              className={selectCls}
              value={tipo}
              onChange={(e) => setTipo(e.target.value as TipoCosteOperativo)}
              aria-label="Tipo de coste"
            >
              {TIPOS_COSTE_OPERATIVO.map((x) => (
                <option key={x} value={x}>
                  {TIPO_COSTE_OPERATIVO_LABELS[x]}
                </option>
              ))}
            </select>
            <input
              type="date"
              className={inputCls}
              value={fechaCoste}
              max={hoy()}
              onChange={(e) => setFechaCoste(e.target.value)}
              aria-label="Fecha"
            />
            <input
              type="date"
              className={inputCls}
              value={desde}
              onChange={(e) => setDesde(e.target.value)}
              aria-label="Cobertura desde"
            />
            <input
              type="date"
              className={inputCls}
              value={hasta}
              min={desde}
              onChange={(e) => setHasta(e.target.value)}
              aria-label="Cobertura hasta"
            />
            <input
              className={`${inputCls} w-28`}
              inputMode="decimal"
              placeholder="Importe €"
              value={importe}
              onChange={(e) => setImporte(e.target.value)}
              aria-label="Importe"
            />
            {tipo === 'combustible' && (
              <input
                className={`${inputCls} w-24`}
                inputMode="decimal"
                placeholder="Litros"
                value={litros}
                onChange={(e) => setLitros(e.target.value)}
                aria-label="Litros"
              />
            )}
            <button
              type="submit"
              className={btnPrimaryCls}
              disabled={!valido || ocupado}
            >
              Registrar coste
            </button>
          </form>
          <input
            className={`${inputCls} mb-2 w-full`}
            placeholder="Motivo para anular un coste"
            value={motivo}
            onChange={(e) => setMotivo(e.target.value)}
            aria-label="Motivo de anulación"
          />
        </Autorizado>
      )}
      {costes.isError && (
        <ErrorBanner message={(costes.error as Error).message} />
      )}
      <ul className="text-sm">
        {(costes.data ?? []).map((c) => (
          <li
            key={c.id}
            className={`flex items-center justify-between border-b border-gray-100 py-1 ${c.anulado ? 'text-gray-400 line-through' : ''}`}
          >
            <span>
              {TIPO_COSTE_OPERATIVO_LABELS[c.tipo]} · {formatDate(c.fecha)}
              {c.desde &&
                c.hasta &&
                ` · cobertura ${formatDate(c.desde)}–${formatDate(c.hasta)}`}{' '}
              · {formatEur(c.importe)}
              {c.litros !== null &&
                ` · ${c.litros} l (${c.precioLitro === null ? '—' : formatEur(c.precioLitro)}/l)`}
            </span>
            {puede && !c.anulado && (
              <button
                type="button"
                className={btnGhostCls}
                disabled={ocupado || motivo.trim().length < 3}
                onClick={() => {
                  if (ocupado || motivo.trim().length < 3 || !guarda.intentar())
                    return;
                  anular.mutate(c);
                }}
              >
                Anular
              </button>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}
