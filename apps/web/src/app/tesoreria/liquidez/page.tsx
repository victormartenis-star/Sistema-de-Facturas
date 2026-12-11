'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';
import {
  CATEGORIAS_LIQUIDEZ,
  CATEGORIA_LIQUIDEZ_LABELS,
  ESCENARIO_LIQUIDEZ_LABELS,
  PERIODICIDADES_INTERESES,
  PERIODICIDAD_INTERESES_LABELS,
  TIPOS_MOVIMIENTO_POLIZA,
  TIPO_MOVIMIENTO_POLIZA_LABELS,
  type ConfiguracionLiquidezDto,
  type LineaCreditoDto,
  type LiquidezDto,
  type MovimientoPolizaDto,
  type PeriodicidadIntereses,
  type TipoMovimientoPoliza,
  periodoLiquidacionPactado,
} from '@erp/shared';
import {
  bancaApi,
  devengoInteresesPolizasApi,
  formatDate,
  formatEur,
  projectsApi,
  treasuryApi,
} from '@/lib/api';
import { nuevoUuid } from '@/lib/api-error';
import { crearGuardaEnvio } from '@/lib/envio-unico';
import { eurosCentimos } from '@/lib/importes';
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

function useRefrescar() {
  const qc = useQueryClient();
  return () => {
    void qc.invalidateQueries({ queryKey: ['treasury', 'liquidez'] });
    void qc.invalidateQueries({ queryKey: ['tesoreria', 'polizas'] });
    void qc.invalidateQueries({ queryKey: ['tesoreria', 'config-liquidez'] });
  };
}

/** Previsión de liquidez por horizontes, categorías, semanas y escenarios. */
export default function LiquidezPage() {
  const [desde, setDesde] = useState(hoy);
  // Vacío = los supuestos guardados (Fase 15): sin plazos fijos de 60 días.
  const [horizontes, setHorizontes] = useState('');
  const [cuentaId, setCuentaId] = useState('');
  const [projectId, setProjectId] = useState('');
  const [plazoCobro, setPlazoCobro] = useState('');
  const [plazoPago, setPlazoPago] = useState('');
  // Pólizas y supuestos: lectores y tesorería (no el jefe de obra, que solo ve sus obras).
  const { can, soloLectura } = usePermisos();
  const veTesoreria = soloLectura || can('crear', 'banca');
  const cuentas = useQuery({
    queryKey: ['treasury', 'cuentas', 'activas'],
    queryFn: () => treasuryApi.listBankAccounts(true),
  });
  const obras = useQuery({
    queryKey: ['projects', 'liquidez'],
    queryFn: () => projectsApi.list('', ''),
  });
  const entero = (s: string) =>
    s.trim() !== '' && Number.isInteger(Number(s)) ? Number(s) : undefined;
  const filtros = {
    desde,
    horizontes: horizontes.trim() || undefined,
    bankAccountId: cuentaId || undefined,
    projectId: projectId || undefined,
    plazoCobroDias: entero(plazoCobro),
    plazoPagoDias: entero(plazoPago),
  };
  const p = useQuery({
    queryKey: ['treasury', 'liquidez', filtros],
    queryFn: () => bancaApi.liquidez(filtros),
    enabled: /^\d{4}-\d{2}-\d{2}$/.test(desde),
  });
  const d = p.data;

  return (
    <div>
      <PageHeader
        title="Previsión de liquidez"
        subtitle="Saldo de bancos (572x sin los talones en tránsito) más cobros y pagos de cartera, talones, certificaciones por facturar, pedidos comprometidos y comisiones de avales."
      />
      <div className="mb-4 flex flex-wrap items-end gap-2">
        <input
          type="date"
          className={inputCls}
          value={desde}
          onChange={(e) => setDesde(e.target.value)}
          aria-label="Desde"
        />
        <input
          className={`${inputCls} w-36`}
          value={horizontes}
          placeholder={d?.supuestos.horizontes.join(',') ?? 'Guardados'}
          onChange={(e) => setHorizontes(e.target.value)}
          aria-label="Horizontes en días"
          title="Días separados por comas; vacío: los guardados"
        />
        <select
          className={selectCls}
          value={cuentaId}
          onChange={(e) => setCuentaId(e.target.value)}
          aria-label="Cuenta"
        >
          <option value="">Consolidado de la empresa</option>
          {(cuentas.data ?? []).map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}
            </option>
          ))}
        </select>
        <select
          className={selectCls}
          value={projectId}
          onChange={(e) => setProjectId(e.target.value)}
          aria-label="Obra"
        >
          <option value="">Todas las obras</option>
          {(obras.data ?? []).map((o) => (
            <option key={o.id} value={o.id}>
              {o.code} · {o.name}
            </option>
          ))}
        </select>
        <label className="text-xs text-gray-600">
          Plazo cobro
          <input
            className={`${inputCls} ml-1 w-16`}
            inputMode="numeric"
            value={plazoCobro}
            placeholder={String(d?.supuestos.plazoCobroDias ?? '')}
            onChange={(e) => setPlazoCobro(e.target.value)}
          />
        </label>
        <label className="text-xs text-gray-600">
          Plazo pago
          <input
            className={`${inputCls} ml-1 w-16`}
            inputMode="numeric"
            value={plazoPago}
            placeholder={String(d?.supuestos.plazoPagoDias ?? '')}
            onChange={(e) => setPlazoPago(e.target.value)}
          />
        </label>
      </div>
      {p.isError && <ErrorBanner message={(p.error as Error).message} />}
      {d && (
        <>
          <div className="mb-4 grid gap-3 sm:grid-cols-3">
            <div className="rounded-xl border bg-white p-3 text-sm shadow-sm">
              <p className="text-xs uppercase text-gray-500">Saldo inicial</p>
              <p className="text-lg font-semibold tabular-nums">
                {formatEur(d.saldoInicial)}
              </p>
              <p className="text-xs text-gray-500">
                {d.fuenteSaldo === 'contable'
                  ? 'Contabilidad: 572x sin 5729'
                  : d.fuenteSaldo === 'cuenta'
                    ? 'Saldo declarado de la cuenta'
                    : 'Por obra: sin saldo de bancos'}
              </p>
            </div>
            <div className="rounded-xl border bg-white p-3 text-sm shadow-sm">
              <p className="text-xs uppercase text-gray-500">
                Talones en tránsito (5729)
              </p>
              <p className="text-lg font-semibold tabular-nums">
                {formatEur(d.saldoTransito5729)}
              </p>
            </div>
            <div className="rounded-xl border bg-white p-3 text-sm shadow-sm">
              <p className="text-xs uppercase text-gray-500">
                Atrasados (proyectados el primer día)
              </p>
              <p className="tabular-nums">
                +{formatEur(d.atrasados.entradas)} / −
                {formatEur(d.atrasados.salidas)}
              </p>
            </div>
          </div>
          <div className="mb-6 overflow-x-auto rounded-xl border bg-white shadow-sm">
            <table className="w-full text-sm">
              <thead className="bg-gray-50 text-left text-xs text-gray-500">
                <tr>
                  <th className="px-3 py-2">Concepto</th>
                  {d.horizontes.map((h) => (
                    <th key={h.dias} className="px-3 py-2 text-right">
                      {h.dias} días{' '}
                      <span className="block font-normal">
                        {formatDate(h.hasta)}
                      </span>
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {CATEGORIAS_LIQUIDEZ.map((c) => (
                  <tr key={c} className="border-t border-gray-100">
                    <td className="px-3 py-1.5">
                      {CATEGORIA_LIQUIDEZ_LABELS[c]}
                    </td>
                    {d.horizontes.map((h) => {
                      const v = h.porCategoria[c];
                      const neto = v.entradas - v.salidas;
                      return (
                        <td
                          key={h.dias}
                          className={`px-3 py-1.5 text-right tabular-nums ${neto < 0 ? 'text-red-700' : ''}`}
                        >
                          {neto === 0 ? '—' : formatEur(neto)}
                        </td>
                      );
                    })}
                  </tr>
                ))}
                <tr className="border-t font-semibold">
                  <td className="px-3 py-1.5">Saldo final</td>
                  {d.horizontes.map((h) => (
                    <td
                      key={h.dias}
                      className={`px-3 py-1.5 text-right tabular-nums ${h.saldoFinal < 0 ? 'text-red-700' : ''}`}
                    >
                      {formatEur(h.saldoFinal)}
                    </td>
                  ))}
                </tr>
                <tr className="text-xs text-gray-600">
                  <td className="px-3 py-1.5">Mínimo (fecha)</td>
                  {d.horizontes.map((h) => (
                    <td
                      key={h.dias}
                      className={`px-3 py-1.5 text-right tabular-nums ${h.tension ? 'font-semibold text-red-700' : ''}`}
                    >
                      {formatEur(h.saldoMinimo)} ({formatDate(h.fechaMinimo)})
                    </td>
                  ))}
                </tr>
              </tbody>
            </table>
          </div>
          <h2 className="mb-2 text-sm font-semibold">Por semanas</h2>
          <div className="overflow-x-auto rounded-xl border bg-white shadow-sm">
            <table className="w-full text-sm">
              <thead className="bg-gray-50 text-left text-xs text-gray-500">
                <tr>
                  <th className="px-3 py-2">Semana</th>
                  <th className="px-3 py-2 text-right">Entradas</th>
                  <th className="px-3 py-2 text-right">Salidas</th>
                  <th className="px-3 py-2 text-right">Saldo</th>
                </tr>
              </thead>
              <tbody>
                {d.semanas.map((s) => (
                  <tr key={s.desde} className="border-t border-gray-100">
                    <td className="px-3 py-1.5 tabular-nums">
                      {formatDate(s.desde)} – {formatDate(s.hasta)}
                    </td>
                    <td className="px-3 py-1.5 text-right tabular-nums">
                      {formatEur(s.entradas)}
                    </td>
                    <td className="px-3 py-1.5 text-right tabular-nums">
                      {formatEur(s.salidas)}
                    </td>
                    <td
                      className={`px-3 py-1.5 text-right tabular-nums ${s.saldo < 0 ? 'font-semibold text-red-700' : ''}`}
                    >
                      {formatEur(s.saldo)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="mt-2 text-xs text-gray-500">
            Supuestos (
            {d.supuestos.origen === 'consulta'
              ? 'de esta consulta'
              : d.supuestos.origen === 'configuracion'
                ? 'guardados'
                : 'por defecto'}
            ): certificaciones cobradas a {d.supuestos.plazoCobroDias} días y
            pedidos pagados a {d.supuestos.plazoPagoDias} días de su fecha. Con
            una cuenta elegida solo cuentan las remesas, talones, avales y
            pólizas de esa cuenta.{' '}
            {d.supuestos.interesesPolizas
              ? 'Incluye los intereses previstos de las pólizas (lo devengado sin liquidar y lo de cada mes, pagado a fin de mes).'
              : 'Sin intereses de pólizas (supuesto desactivado).'}
          </p>
          <Escenarios d={d} />
        </>
      )}
      {veTesoreria && (
        <>
          <PrevisionIntereses desde={desde} />
          <Polizas cuentas={cuentas.data ?? []} />
          <Supuestos />
        </>
      )}
    </div>
  );
}

/** Optimista, base y pesimista con el disponible de las pólizas. */
function Escenarios({ d }: { d: LiquidezDto }) {
  return (
    <section className="mt-6">
      <h2 className="mb-2 text-sm font-semibold">
        Escenarios con pólizas de crédito
      </h2>
      <p className="mb-2 text-xs text-gray-600">
        Disponible hoy en pólizas: {formatEur(d.credito.disponibleHoy)} (límite{' '}
        {formatEur(d.credito.limiteTotal)}, dispuesto{' '}
        {formatEur(d.credito.dispuestoTotal)}).
      </p>
      <div className="overflow-x-auto rounded-xl border bg-white shadow-sm">
        <table className="w-full text-sm">
          <thead className="bg-gray-50 text-left text-xs text-gray-500">
            <tr>
              <th className="px-3 py-2">Escenario</th>
              {d.horizontes.map((h) => (
                <th key={h.dias} className="px-3 py-2 text-right">
                  {h.dias} días
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {d.escenarios.map((e) => (
              <tr key={e.escenario} className="border-t border-gray-100">
                <td className="px-3 py-1.5">
                  {ESCENARIO_LIQUIDEZ_LABELS[e.escenario]}
                  <span className="block text-[11px] text-gray-500">
                    cobros {e.parametros.cobrosPct} %
                    {e.parametros.retrasoCobrosDias > 0 &&
                      ` +${e.parametros.retrasoCobrosDias} d`}{' '}
                    · compras {e.parametros.comprasPct} %
                  </span>
                </td>
                {e.horizontes.map((h) => (
                  <td
                    key={h.dias}
                    className={`px-3 py-1.5 text-right tabular-nums ${
                      h.tensionConCredito
                        ? 'font-semibold text-red-700'
                        : h.cubiertaConCredito
                          ? 'text-amber-700'
                          : ''
                    }`}
                    title={`Saldo mínimo ${formatEur(h.saldoMinimo)} el ${formatDate(h.fechaMinimo)}`}
                  >
                    {formatEur(h.liquidezMinima)}
                    <span className="block text-[11px] font-normal text-gray-500">
                      {h.tensionConCredito
                        ? 'falta liquidez'
                        : h.cubiertaConCredito
                          ? 'cubierta con póliza'
                          : 'sin tensión'}
                    </span>
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="mt-1 text-xs text-gray-500">
        Liquidez mínima = mínimo diario de saldo + disponible de pólizas
        vigentes; al vencer, la póliza deja de contar y su dispuesto se
        devuelve.
      </p>
    </section>
  );
}

/** Pólizas (líneas) de crédito: alta, dispuesto y cancelación. */
function Polizas({ cuentas }: { cuentas: { id: string; name: string }[] }) {
  const [entidad, setEntidad] = useState('');
  const [referencia, setReferencia] = useState('');
  const [cuenta, setCuenta] = useState('');
  const [limite, setLimite] = useState('');
  const [dispuesto, setDispuesto] = useState('');
  const [inicio, setInicio] = useState(hoy);
  const [vencimiento, setVencimiento] = useState('');
  const [periodicidad, setPeriodicidad] =
    useState<PeriodicidadIntereses>('mensual');
  const [nuevoDispuesto, setNuevoDispuesto] = useState<Record<string, string>>(
    {},
  );
  const [motivo, setMotivo] = useState('');
  const clave = useRef(nuevoUuid());
  const [guarda] = useState(crearGuardaEnvio);
  const { can } = usePermisos();
  const toast = useToast();
  const avisarError = useAvisarError();
  const refrescar = useRefrescar();
  const lista = useQuery({
    queryKey: ['tesoreria', 'polizas'],
    queryFn: () => bancaApi.polizas(),
  });
  const crear = useMutation({
    mutationFn: () =>
      bancaApi.crearPoliza(
        {
          entidad,
          referencia,
          bankAccountId: cuenta || null,
          limite: num(limite),
          dispuesto: dispuesto.trim() ? num(dispuesto) : 0,
          inicio,
          vencimiento,
          periodicidadIntereses: periodicidad,
        },
        clave.current,
      ),
    onSuccess: (p) => {
      clave.current = nuevoUuid();
      setReferencia('');
      setLimite('');
      setDispuesto('');
      toast(`Póliza ${p.referencia}: disponible ${formatEur(p.disponible)}`);
      refrescar();
    },
    onError: (e) => avisarError(e, refrescar),
  });
  const actualizar = useMutation({
    mutationFn: ({
      p,
      cambio,
    }: {
      p: LineaCreditoDto;
      cambio: Parameters<typeof bancaApi.actualizarPoliza>[1];
    }) => bancaApi.actualizarPoliza(p.id, cambio, p.version),
    onSuccess: (p) => {
      setNuevoDispuesto((m) => ({ ...m, [p.id]: '' }));
      setMotivo('');
      toast(
        p.activa
          ? `Póliza ${p.referencia}: dispuesto ${formatEur(p.dispuesto)} · liquidación ${p.periodicidadIntereses}`
          : `Póliza ${p.referencia} cancelada`,
      );
      refrescar();
    },
    onError: (e) => avisarError(e, refrescar),
  });
  const ocupado = crear.isPending || actualizar.isPending;
  useEffect(() => {
    if (!ocupado) guarda.liberar();
  }, [ocupado, guarda]);
  const valido =
    entidad.trim().length >= 2 &&
    referencia.trim() !== '' &&
    num(limite) > 0 &&
    (!dispuesto.trim() ||
      (num(dispuesto) >= 0 && num(dispuesto) <= num(limite))) &&
    /^\d{4}-\d{2}-\d{2}$/.test(vencimiento) &&
    vencimiento > inicio;

  return (
    <section className="mt-8">
      <h2 className="mb-2 text-sm font-semibold">Pólizas de crédito</h2>
      {lista.isError && (
        <ErrorBanner message={(lista.error as Error).message} />
      )}
      <Autorizado accion="crear" recurso="banca">
        <form
          className="mb-3 flex flex-wrap items-end gap-2 rounded-lg bg-gray-50 p-3"
          onSubmit={(e) => {
            e.preventDefault();
            if (
              !can('crear', 'banca') ||
              !valido ||
              ocupado ||
              !guarda.intentar()
            )
              return;
            crear.mutate();
          }}
        >
          <input
            className={`${inputCls} w-40`}
            placeholder="Entidad"
            value={entidad}
            onChange={(e) => setEntidad(e.target.value)}
            aria-label="Entidad"
          />
          <input
            className={`${inputCls} w-32`}
            placeholder="Referencia"
            value={referencia}
            onChange={(e) => setReferencia(e.target.value)}
            aria-label="Referencia de la póliza"
          />
          <select
            className={selectCls}
            value={cuenta}
            onChange={(e) => setCuenta(e.target.value)}
            aria-label="Cuenta de disposición"
          >
            <option value="">Sin cuenta</option>
            {cuentas.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
          <input
            className={`${inputCls} w-28`}
            placeholder="Límite"
            inputMode="decimal"
            value={limite}
            onChange={(e) => setLimite(e.target.value)}
            aria-label="Límite"
          />
          <input
            className={`${inputCls} w-28`}
            placeholder="Dispuesto"
            inputMode="decimal"
            value={dispuesto}
            onChange={(e) => setDispuesto(e.target.value)}
            aria-label="Dispuesto"
          />
          <input
            type="date"
            className={inputCls}
            value={inicio}
            onChange={(e) => setInicio(e.target.value)}
            aria-label="Inicio"
          />
          <input
            type="date"
            className={inputCls}
            value={vencimiento}
            min={inicio}
            onChange={(e) => setVencimiento(e.target.value)}
            aria-label="Vencimiento"
          />
          <select
            className={selectCls}
            value={periodicidad}
            onChange={(e) =>
              setPeriodicidad(e.target.value as PeriodicidadIntereses)
            }
            aria-label="Periodicidad de liquidación de intereses"
          >
            {PERIODICIDADES_INTERESES.map((x) => (
              <option key={x} value={x}>
                {PERIODICIDAD_INTERESES_LABELS[x]}
              </option>
            ))}
          </select>
          <button
            type="submit"
            className={btnPrimaryCls}
            disabled={!valido || ocupado}
          >
            Alta de póliza
          </button>
        </form>
      </Autorizado>
      <Autorizado accion="anular" recurso="banca">
        <input
          className={`${inputCls} mb-2 w-full`}
          placeholder="Motivo de cancelación (solo pólizas sin dispuesto)"
          value={motivo}
          onChange={(e) => setMotivo(e.target.value)}
          aria-label="Motivo de cancelación"
        />
      </Autorizado>
      <div className="overflow-x-auto rounded-xl border bg-white shadow-sm">
        <table className="w-full text-sm">
          <thead className="bg-gray-50 text-left text-xs text-gray-500">
            <tr>
              <th className="px-3 py-2">Póliza</th>
              <th className="px-3 py-2 text-right">Límite</th>
              <th className="px-3 py-2 text-right">Dispuesto</th>
              <th className="px-3 py-2 text-right">Disponible</th>
              <th className="px-3 py-2">Vigencia</th>
              <th className="px-3 py-2" />
            </tr>
          </thead>
          <tbody>
            {(lista.data ?? []).map((p) => {
              const nd = nuevoDispuesto[p.id] ?? '';
              const ndValido =
                nd.trim() !== '' && num(nd) >= 0 && num(nd) <= p.limite;
              return (
                <tr key={p.id} className="border-t border-gray-100">
                  <td className="px-3 py-1.5">
                    {p.entidad} · {p.referencia}
                    <span
                      className="block text-xs text-gray-500"
                      data-testid={`periodicidad-${p.referencia}`}
                    >
                      Liquidación {p.periodicidadIntereses}
                    </span>
                    {!p.activa && (
                      <span className="block text-xs text-gray-500">
                        cancelada {p.canceladaEl && formatDate(p.canceladaEl)}
                      </span>
                    )}
                  </td>
                  <td className="px-3 py-1.5 text-right tabular-nums">
                    {formatEur(p.limite)}
                  </td>
                  <td className="px-3 py-1.5 text-right tabular-nums">
                    {formatEur(p.dispuesto)}
                  </td>
                  <td className="px-3 py-1.5 text-right tabular-nums">
                    {formatEur(p.disponible)}
                  </td>
                  <td className="px-3 py-1.5 text-xs">
                    {formatDate(p.inicio)} – {formatDate(p.vencimiento)}
                  </td>
                  <td className="px-3 py-1.5 text-right">
                    {p.activa && (
                      <span className="flex flex-wrap justify-end gap-1">
                        <Autorizado accion="editar" recurso="banca">
                          <select
                            className={selectCls}
                            value={p.periodicidadIntereses}
                            disabled={ocupado}
                            onChange={(e) => {
                              const v = e.target.value as PeriodicidadIntereses;
                              if (
                                !can('editar', 'banca') ||
                                v === p.periodicidadIntereses ||
                                ocupado ||
                                !guarda.intentar()
                              )
                                return;
                              actualizar.mutate({
                                p,
                                cambio: { periodicidadIntereses: v },
                              });
                            }}
                            aria-label={`Periodicidad de ${p.referencia}`}
                          >
                            {PERIODICIDADES_INTERESES.map((x) => (
                              <option key={x} value={x}>
                                {x}
                              </option>
                            ))}
                          </select>
                          <input
                            className={`${inputCls} w-24`}
                            placeholder="Dispuesto"
                            inputMode="decimal"
                            value={nd}
                            onChange={(e) =>
                              setNuevoDispuesto((m) => ({
                                ...m,
                                [p.id]: e.target.value,
                              }))
                            }
                            aria-label={`Nuevo dispuesto de ${p.referencia}`}
                          />
                          <button
                            type="button"
                            className={btnGhostCls}
                            disabled={!ndValido || ocupado}
                            onClick={() => {
                              if (
                                !can('editar', 'banca') ||
                                !ndValido ||
                                ocupado ||
                                !guarda.intentar()
                              )
                                return;
                              actualizar.mutate({
                                p,
                                cambio: { dispuesto: num(nd) },
                              });
                            }}
                          >
                            Actualizar
                          </button>
                        </Autorizado>
                        <Autorizado accion="anular" recurso="banca">
                          <button
                            type="button"
                            className={btnGhostCls}
                            disabled={ocupado || motivo.trim().length < 3}
                            title="Escribe el motivo arriba"
                            onClick={() => {
                              if (
                                !can('anular', 'banca') ||
                                ocupado ||
                                motivo.trim().length < 3 ||
                                !guarda.intentar()
                              )
                                return;
                              actualizar.mutate({
                                p,
                                cambio: {
                                  cancelar: {
                                    fecha: hoy(),
                                    motivo: motivo.trim(),
                                  },
                                },
                              });
                            }}
                          >
                            Cancelar
                          </button>
                        </Autorizado>
                      </span>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <MovimientosPoliza polizas={(lista.data ?? []).filter((p) => p.activa)} />
    </section>
  );
}

/**
 * Movimientos contabilizados de una póliza (Fase 25): disposición (5720 a
 * 5201), amortización, intereses del período (6623; sin importe se calculan)
 * y comisiones (6260), con anulación por contraasiento.
 */
function MovimientosPoliza({ polizas }: { polizas: LineaCreditoDto[] }) {
  const [polizaId, setPolizaId] = useState('');
  const [tipo, setTipo] = useState<TipoMovimientoPoliza>('disposicion');
  const [fecha, setFecha] = useState(hoy);
  const [importe, setImporte] = useState('');
  const [desde, setDesde] = useState('');
  const [hasta, setHasta] = useState(hoy);
  const [motivo, setMotivo] = useState('');
  const clave = useRef(nuevoUuid());
  const [guarda] = useState(crearGuardaEnvio);
  const { can } = usePermisos();
  const toast = useToast();
  const avisarError = useAvisarError();
  const refrescar = useRefrescar();
  const qc = useQueryClient();
  const poliza = polizas.find((p) => p.id === polizaId) ?? null;
  const movimientos = useQuery({
    queryKey: ['tesoreria', 'polizas', polizaId, 'movimientos'],
    queryFn: () => bancaApi.movimientosPoliza(polizaId),
    enabled: polizaId !== '',
  });
  const periodoValido =
    /^\d{4}-\d{2}-\d{2}$/.test(desde) && /^\d{4}-\d{2}-\d{2}$/.test(hasta)
      ? hasta > desde
      : false;
  const propuesta = useQuery({
    queryKey: ['tesoreria', 'polizas', polizaId, 'intereses', desde, hasta],
    queryFn: () => bancaApi.interesesPoliza(polizaId, desde, hasta),
    enabled: polizaId !== '' && tipo === 'intereses' && periodoValido,
    retry: false,
  });
  const tras = () => {
    refrescar();
    void qc.invalidateQueries({
      queryKey: ['tesoreria', 'polizas', polizaId, 'movimientos'],
    });
  };
  // Fase 39: siguiente periodo pactado (desde la última liquidación vigente).
  const liquidadoHasta =
    (movimientos.data ?? [])
      .filter(
        (m) =>
          m.tipo === 'intereses' && m.estado === 'vigente' && m.periodoHasta,
      )
      .map((m) => m.periodoHasta!)
      .sort()
      .at(-1) ?? null;
  const pactado =
    poliza && movimientos.isSuccess
      ? periodoLiquidacionPactado({
          inicio: poliza.inicio,
          vencimiento: poliza.vencimiento,
          liquidadoHasta,
          periodicidad: poliza.periodicidadIntereses,
        })
      : null;
  const registrar = useMutation({
    mutationFn: (periodoPactado: boolean) =>
      bancaApi.registrarMovimientoPoliza(
        polizaId,
        periodoPactado
          ? { tipo: 'intereses', fecha, periodoPactado: true }
          : {
              tipo,
              fecha,
              ...(importe.trim() ? { importe: num(importe) } : {}),
              ...(tipo === 'intereses'
                ? { periodoDesde: desde, periodoHasta: hasta }
                : {}),
            },
        poliza?.version,
        clave.current,
      ),
    onSuccess: (r) => {
      clave.current = nuevoUuid();
      setImporte('');
      toast(
        `${TIPO_MOVIMIENTO_POLIZA_LABELS[r.movimiento.tipo]} de ${formatEur(r.movimiento.importe)}: dispuesto ${formatEur(r.poliza.dispuesto)}`,
      );
      tras();
    },
    onError: (e) => {
      clave.current = nuevoUuid();
      avisarError(e, tras);
    },
  });
  const anular = useMutation({
    mutationFn: (m: MovimientoPolizaDto) =>
      bancaApi.anularMovimientoPoliza(
        polizaId,
        m.id,
        { motivo: motivo.trim() },
        m.version,
        nuevoUuid(),
      ),
    onSuccess: () => {
      setMotivo('');
      toast('Movimiento anulado con su contraasiento');
      tras();
    },
    onError: (e) => avisarError(e, tras),
  });
  const ocupado = registrar.isPending || anular.isPending;
  useEffect(() => {
    if (!ocupado) guarda.liberar();
  }, [ocupado, guarda]);
  const valido =
    poliza !== null &&
    /^\d{4}-\d{2}-\d{2}$/.test(fecha) &&
    (tipo === 'intereses'
      ? periodoValido && (!importe.trim() || num(importe) > 0)
      : num(importe) > 0);

  if (polizas.length === 0) return null;
  return (
    <div className="mt-4">
      <h3 className="mb-2 text-xs font-semibold text-gray-700">
        Movimientos contabilizados
      </h3>
      <div className="mb-2 flex flex-wrap items-end gap-2 rounded-lg bg-gray-50 p-3">
        <select
          className={selectCls}
          value={polizaId}
          onChange={(e) => setPolizaId(e.target.value)}
          aria-label="Póliza"
        >
          <option value="">Póliza…</option>
          {polizas.map((p) => (
            <option key={p.id} value={p.id}>
              {p.entidad} · {p.referencia}
            </option>
          ))}
        </select>
        <Autorizado accion="crear" recurso="banca">
          <select
            className={selectCls}
            value={tipo}
            onChange={(e) => setTipo(e.target.value as TipoMovimientoPoliza)}
            aria-label="Tipo de movimiento"
          >
            {TIPOS_MOVIMIENTO_POLIZA.map((t) => (
              <option key={t} value={t}>
                {TIPO_MOVIMIENTO_POLIZA_LABELS[t]}
              </option>
            ))}
          </select>
          <input
            type="date"
            className={inputCls}
            value={fecha}
            max={hoy()}
            onChange={(e) => setFecha(e.target.value)}
            aria-label="Fecha del movimiento"
          />
          {tipo === 'intereses' && (
            <>
              <input
                type="date"
                className={inputCls}
                value={desde}
                onChange={(e) => setDesde(e.target.value)}
                aria-label="Período desde"
              />
              <input
                type="date"
                className={inputCls}
                value={hasta}
                onChange={(e) => setHasta(e.target.value)}
                aria-label="Período hasta (excluido)"
              />
            </>
          )}
          <input
            className={`${inputCls} w-28`}
            placeholder={
              tipo === 'intereses' && propuesta.data
                ? String(propuesta.data.intereses)
                : 'Importe'
            }
            inputMode="decimal"
            value={importe}
            onChange={(e) => setImporte(e.target.value)}
            aria-label="Importe del movimiento"
          />
          <button
            type="button"
            className={btnPrimaryCls}
            disabled={!valido || ocupado}
            onClick={() => {
              if (
                !can('crear', 'banca') ||
                !valido ||
                ocupado ||
                !guarda.intentar()
              )
                return;
              registrar.mutate(false);
            }}
          >
            Contabilizar
          </button>
          {tipo === 'intereses' && poliza && (
            <button
              type="button"
              className={btnGhostCls}
              disabled={
                ocupado || !pactado || !/^\d{4}-\d{2}-\d{2}$/.test(fecha)
              }
              title={
                pactado
                  ? `${formatDate(pactado.desde)} – ${formatDate(pactado.fechaLiquidacion)}`
                  : 'Liquidada hasta el vencimiento'
              }
              onClick={() => {
                if (!can('crear', 'banca') || ocupado || !guarda.intentar())
                  return;
                registrar.mutate(true);
              }}
            >
              Liquidar periodo pactado
            </button>
          )}
          {tipo === 'intereses' && pactado && (
            <span
              className="text-xs text-gray-600"
              data-testid="periodo-pactado"
            >
              Periodo pactado ({poliza!.periodicidadIntereses}):{' '}
              {formatDate(pactado.desde)} –{' '}
              {formatDate(pactado.fechaLiquidacion)}
            </span>
          )}
          {tipo === 'intereses' && propuesta.data && (
            <span className="text-xs text-gray-600">
              Propuesta: {formatEur(propuesta.data.intereses)} (
              {propuesta.data.dias} días, base {propuesta.data.base})
            </span>
          )}
          {tipo === 'intereses' && propuesta.isError && (
            <span className="text-xs text-red-700">
              {(propuesta.error as Error).message}
            </span>
          )}
        </Autorizado>
      </div>
      {movimientos.isError && (
        <ErrorBanner message={(movimientos.error as Error).message} />
      )}
      {polizaId !== '' && (
        <>
          <Autorizado accion="anular" recurso="banca">
            <input
              className={`${inputCls} mb-2 w-full`}
              placeholder="Motivo para anular un movimiento"
              value={motivo}
              onChange={(e) => setMotivo(e.target.value)}
              aria-label="Motivo de anulación del movimiento"
            />
          </Autorizado>
          <table className="w-full text-sm">
            <thead className="bg-gray-50 text-left text-xs text-gray-500">
              <tr>
                <th className="px-3 py-2">Fecha</th>
                <th className="px-3 py-2">Movimiento</th>
                <th className="px-3 py-2 text-right">Importe</th>
                <th className="px-3 py-2 text-right">Dispuesto tras</th>
                <th className="px-3 py-2" />
              </tr>
            </thead>
            <tbody>
              {(movimientos.data ?? []).map((m) => (
                <tr key={m.id} className="border-t border-gray-100">
                  <td className="px-3 py-1.5 text-xs">{formatDate(m.fecha)}</td>
                  <td className="px-3 py-1.5">
                    {TIPO_MOVIMIENTO_POLIZA_LABELS[m.tipo]}
                    {m.periodoDesde && m.periodoHasta && (
                      <span className="block text-[11px] text-gray-500">
                        {formatDate(m.periodoDesde)} –{' '}
                        {formatDate(m.periodoHasta)}
                      </span>
                    )}
                    {m.estado === 'anulado' && (
                      <span className="block text-xs text-red-700">
                        anulado: {m.motivoAnulacion}
                      </span>
                    )}
                  </td>
                  <td className="px-3 py-1.5 text-right tabular-nums">
                    {formatEur(m.importe)}
                  </td>
                  <td className="px-3 py-1.5 text-right tabular-nums">
                    {formatEur(m.dispuestoTras)}
                  </td>
                  <td className="px-3 py-1.5 text-right">
                    {m.estado === 'vigente' && (
                      <Autorizado accion="anular" recurso="banca">
                        <button
                          type="button"
                          className={btnGhostCls}
                          disabled={ocupado || motivo.trim().length < 3}
                          title="Escribe el motivo arriba"
                          onClick={() => {
                            if (
                              !can('anular', 'banca') ||
                              ocupado ||
                              motivo.trim().length < 3 ||
                              !guarda.intentar()
                            )
                              return;
                            anular.mutate(m);
                          }}
                        >
                          Anular
                        </button>
                      </Autorizado>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </>
      )}
    </div>
  );
}

/** Supuestos guardados de la previsión (horizontes, plazos y escenarios). */
function Supuestos() {
  const [form, setForm] = useState<Omit<
    ConfiguracionLiquidezDto,
    'version'
  > | null>(null);
  const [guarda] = useState(crearGuardaEnvio);
  const { can } = usePermisos();
  const toast = useToast();
  const avisarError = useAvisarError();
  const refrescar = useRefrescar();
  const cfg = useQuery({
    queryKey: ['tesoreria', 'config-liquidez'],
    queryFn: () => bancaApi.configuracionLiquidez(),
  });
  useEffect(() => {
    if (cfg.data && form === null) {
      const { version: _v, ...resto } = cfg.data;
      setForm(resto);
    }
  }, [cfg.data, form]);
  const guardar = useMutation({
    mutationFn: () =>
      bancaApi.guardarConfiguracionLiquidez(form!, cfg.data?.version ?? 0),
    onSuccess: (c) => {
      const { version: _v, ...resto } = c;
      setForm(resto);
      toast(`Supuestos guardados (horizontes ${c.horizontes})`);
      refrescar();
    },
    onError: (e) => avisarError(e, refrescar),
  });
  useEffect(() => {
    if (!guardar.isPending) guarda.liberar();
  }, [guardar.isPending, guarda]);
  if (!form) return null;
  const campo = (
    k: Exclude<keyof typeof form, 'horizontes' | 'interesesPolizas'>,
    texto: string,
  ) => (
    <label className="text-xs text-gray-600">
      {texto}
      <input
        className={`${inputCls} ml-1 w-16`}
        inputMode="numeric"
        value={String(form[k])}
        onChange={(e) => setForm({ ...form, [k]: num(e.target.value) || 0 })}
      />
    </label>
  );

  return (
    <section className="mt-8">
      <h2 className="mb-2 text-sm font-semibold">Supuestos de la previsión</h2>
      <Autorizado accion="editar" recurso="banca">
        <form
          className="flex flex-wrap items-end gap-3 rounded-lg bg-gray-50 p-3"
          onSubmit={(e) => {
            e.preventDefault();
            if (
              !can('editar', 'banca') ||
              guardar.isPending ||
              !guarda.intentar()
            )
              return;
            guardar.mutate();
          }}
        >
          <label className="text-xs text-gray-600">
            Horizontes
            <input
              className={`${inputCls} ml-1 w-36`}
              value={form.horizontes}
              onChange={(e) => setForm({ ...form, horizontes: e.target.value })}
              title="Hasta 8 plazos de 1 a 365 días, separados por comas"
            />
          </label>
          {campo('plazoCobroDias', 'Cobro certificaciones (días)')}
          {campo('plazoPagoDias', 'Pago pedidos (días)')}
          {campo('pesimistaCobrosPct', 'Pesimista: % cobrado')}
          {campo('pesimistaRetrasoDias', 'Pesimista: retraso (días)')}
          {campo('optimistaComprasPct', 'Optimista: % compras')}
          <label className="flex items-center gap-1 text-xs text-gray-600">
            <input
              type="checkbox"
              checked={form.interesesPolizas}
              onChange={(e) =>
                setForm({ ...form, interesesPolizas: e.target.checked })
              }
            />
            Restar intereses de pólizas
          </label>
          <button
            type="submit"
            className={btnPrimaryCls}
            disabled={guardar.isPending}
          >
            Guardar supuestos
          </button>
          <span className="text-xs text-gray-500">
            {cfg.data?.version
              ? `versión ${cfg.data.version}`
              : 'aún por defecto'}
          </span>
        </form>
      </Autorizado>
    </section>
  );
}

/** Primer día del mes `n` meses después del de `iso` (YYYY-MM-DD). */
function inicioMesMas(iso: string, n: number): string {
  const total = Number(iso.slice(0, 4)) * 12 + Number(iso.slice(5, 7)) - 1 + n;
  return `${Math.floor(total / 12)}-${String((total % 12) + 1).padStart(2, '0')}-01`;
}

/**
 * Opción 3 · Fase 38.1: intereses futuros de las pólizas activas por mes con
 * el dispuesto actual y su tipo pactado (base 360), del día elegido al
 * cierre del tercer mes. Importes en céntimos sin flotantes.
 */
function PrevisionIntereses({ desde }: { desde: string }) {
  const valida = /^\d{4}-\d{2}-\d{2}$/.test(desde);
  const hasta = valida ? inicioMesMas(desde, 3) : '';
  const q = useQuery({
    queryKey: ['devengo-intereses-polizas', 'prevision', desde, hasta],
    queryFn: () => devengoInteresesPolizasApi.prevision(hasta, desde),
    enabled: valida,
    retry: false,
  });
  const d = q.data;
  return (
    <section className="mt-8" aria-label="Previsión de intereses de pólizas">
      <h2 className="mb-2 text-sm font-semibold">
        Intereses previstos de pólizas
      </h2>
      {q.error && <ErrorBanner message={q.error.message} />}
      {d && d.tramos.length === 0 && (
        <p className="text-sm text-gray-500">
          Sin intereses previstos: ninguna póliza activa con dispuesto y tipo
          pactado.
        </p>
      )}
      {d && d.tramos.length > 0 && (
        <div className="overflow-x-auto rounded-xl border bg-white shadow-sm">
          <table className="w-full text-sm" data-testid="prevision-intereses">
            <thead className="bg-gray-50 text-left text-xs text-gray-500">
              <tr>
                <th className="px-3 py-2">Póliza</th>
                <th className="px-3 py-2">Mes</th>
                <th className="px-3 py-2">Periodo</th>
                <th className="px-3 py-2 text-right">Días</th>
                <th className="px-3 py-2 text-right">Intereses</th>
              </tr>
            </thead>
            <tbody>
              {d.tramos.map((t) => (
                <tr key={`${t.creditLineId}-${t.mes}`} className="border-t">
                  <td className="px-3 py-1.5">{t.referencia}</td>
                  <td className="px-3 py-1.5">{t.mes}</td>
                  <td className="px-3 py-1.5">
                    {formatDate(t.desde)} → {formatDate(t.hasta)}
                  </td>
                  <td className="px-3 py-1.5 text-right tabular-nums">
                    {t.dias}
                  </td>
                  <td className="px-3 py-1.5 text-right tabular-nums">
                    {eurosCentimos(t.importeCentimos)}
                  </td>
                </tr>
              ))}
              <tr className="border-t font-semibold">
                <td className="px-3 py-1.5" colSpan={4}>
                  Total hasta {formatDate(d.hasta)} (excluido)
                </td>
                <td className="px-3 py-1.5 text-right tabular-nums">
                  {eurosCentimos(d.totalCentimos)}
                </td>
              </tr>
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
