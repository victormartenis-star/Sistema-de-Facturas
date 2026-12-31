'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useRef, useState } from 'react';
import {
  CLASE_CASACION_DIVISA_LABELS,
  CLASE_CASACION_SALDOS_LABELS,
  CLASES_CASACION_SALDOS,
  INSTRUMENTO_TRANSITO_LABELS,
  type AjusteTransitoDto,
  type CasacionDivisaDto,
  type LineaNofcacComparada,
  type ParCasacionSaldosDto,
} from '@erp/shared';
import {
  descargarEstadosNofcac,
  formatDate,
  formatEur,
  holdingApi,
} from '@/lib/api';
import { nuevoUuid } from '@/lib/api-error';
import { eurosCentimos } from '@/lib/importes';
import { usePermisos } from '@/lib/permisos';
import { useAvisarError, useToast } from '@/components/toast';
import {
  ErrorBanner,
  TableSkeleton,
  btnGhostCls,
  btnPrimaryCls,
} from '@/components/ui';

type Pestana = 'saldos' | 'peq' | 'completo';
const PESTANAS: { id: Pestana; texto: string }[] = [
  { id: 'saldos', texto: 'Saldos y tránsito' },
  { id: 'peq', texto: 'Puesta en equivalencia' },
  { id: 'completo', texto: 'Cuentas anuales NOFCAC' },
];

/** Céntimos en texto con su moneda, sin pasar por flotantes. */
const importeMoneda = (centimos: string, moneda: string) =>
  eurosCentimos(centimos).replace(/ €$/, ` ${moneda}`);

/**
 * Fase 40: par con monedas distintas, casado en la moneda de presentación
 * con los tipos de cierre del grupo (o aviso si falta alguno).
 */
function CasacionDivisa({ p }: { p: ParCasacionSaldosDto }) {
  if (p.faltaTipoCierre || !p.divisa) {
    return (
      <p
        className="border-b bg-amber-50 px-3 py-2 text-xs text-amber-800"
        data-testid="falta-tipo-cierre"
      >
        Falta el tipo de cierre de consolidación de {p.monedaVendedor} o{' '}
        {p.monedaComprador}: añádelo en los tipos de cambio del grupo para casar
        el par en divisa y ajustarlo.
      </p>
    );
  }
  const d: CasacionDivisaDto = p.divisa;
  const pres = d.monedaPresentacion;
  return (
    <div className="border-b" data-testid="casacion-divisa">
      <div className="flex flex-wrap gap-3 px-3 py-2 text-xs text-gray-600">
        <span>
          Tipos de cierre: {p.monedaVendedor} {d.tasaVendedor} ·{' '}
          {p.monedaComprador} {d.tasaComprador}
        </span>
        <span>
          Cobrar {importeMoneda(d.cobrarNativoCentimos, p.monedaVendedor)} →{' '}
          {importeMoneda(d.cobrarCentimos, pres)} · pagar{' '}
          {importeMoneda(d.pagarNativoCentimos, p.monedaComprador)} →{' '}
          {importeMoneda(d.pagarCentimos, pres)}
        </span>
        <span>Diferencia {importeMoneda(d.diferenciaCentimos, pres)}</span>
        {d.cobroEnTransitoCentimos !== '0' && (
          <span>
            Cobro en tránsito{' '}
            {importeMoneda(d.cobroEnTransitoCentimos, p.monedaVendedor)}
          </span>
        )}
        {d.pagoEnTransitoCentimos !== '0' && (
          <span>
            Pago en tránsito{' '}
            {importeMoneda(d.pagoEnTransitoCentimos, p.monedaComprador)}
          </span>
        )}
        <span className="font-semibold" data-testid="diferencia-cambio">
          Diferencia de cambio {importeMoneda(d.diferenciaCambioCentimos, pres)}
        </span>
      </div>
      <table className="w-full text-sm">
        <thead className="bg-gray-50 text-xs uppercase text-gray-500">
          <tr>
            <th className="px-3 py-2 text-left">Factura</th>
            <th className="px-3 py-2 text-left">Clase</th>
            <th className="px-3 py-2 text-right">
              Pendiente vendedor ({p.monedaVendedor})
            </th>
            <th className="px-3 py-2 text-right">
              Pendiente comprador ({p.monedaComprador})
            </th>
            <th className="px-3 py-2 text-right">Impacto ({pres})</th>
          </tr>
        </thead>
        <tbody className="divide-y">
          {d.partidas.map((x, i) => (
            <tr key={`${x.numero}-${x.clase}-${i}`}>
              <td className="px-3 py-2">{x.numero}</td>
              <td className="px-3 py-2">
                {CLASE_CASACION_DIVISA_LABELS[x.clase]}
                {x.instrumento && (
                  <span className="block text-xs text-gray-500">
                    {INSTRUMENTO_TRANSITO_LABELS[x.instrumento]}
                    {x.fechaMovimiento && ` · ${formatDate(x.fechaMovimiento)}`}
                  </span>
                )}
              </td>
              <td className="px-3 py-2 text-right tabular-nums">
                {x.vendedorPendienteCentimos
                  ? importeMoneda(x.vendedorPendienteCentimos, p.monedaVendedor)
                  : '—'}
              </td>
              <td className="px-3 py-2 text-right tabular-nums">
                {x.compradorPendienteCentimos
                  ? importeMoneda(
                      x.compradorPendienteCentimos,
                      p.monedaComprador,
                    )
                  : '—'}
              </td>
              <td
                className={`px-3 py-2 text-right tabular-nums ${x.impactoCentimos !== '0' ? 'text-red-700' : ''}`}
              >
                {importeMoneda(x.impactoCentimos, pres)}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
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
 * Group Reporting completo (Fase 23): casación de saldos con partidas en
 * tránsito, puesta en equivalencia (plusvalías y fondo de comercio
 * implícito) y cuentas anuales NOFCAC completas. Las acciones exigen
 * gestionar el grupo, periodo abierto y permiso de edición contable.
 */
export function GroupReportingCompleto({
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
  const [pestana, setPestana] = useState<Pestana>('saldos');
  const { can } = usePermisos();
  const puede = gestiona && !cerrado && can('editar', 'contabilidad');
  if (!grupoId) return null;
  return (
    <section className="mt-6">
      <div className="mb-2 flex flex-wrap items-center gap-2">
        <h2 className="mr-2 text-sm font-semibold">Group Reporting completo</h2>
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
      {pestana === 'saldos' && (
        <SaldosTransito grupoId={grupoId} periodo={periodo} puede={puede} />
      )}
      {pestana === 'peq' && (
        <PuestaEquivalencia grupoId={grupoId} periodo={periodo} />
      )}
      {pestana === 'completo' && (
        <NofcacCompleto grupoId={grupoId} periodo={periodo} />
      )}
    </section>
  );
}

/* ──────────────────── casación de saldos y tránsito ──────────────────── */

function SaldosTransito({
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
  const q = useQuery({
    queryKey: [
      'holding',
      'casacion-saldos',
      grupoId,
      periodo.desde,
      periodo.hasta,
    ],
    queryFn: () =>
      holdingApi.casacionSaldos(grupoId, periodo.desde, periodo.hasta),
    retry: false,
  });
  const aplicar = useEnvio(
    (_: null, clave) =>
      holdingApi.aplicarAjustesTransito(grupoId, periodo, clave),
    (r) =>
      toast(
        `Tránsito: ${r.creados} nuevos, ${r.sustituidos} sustituidos, ${r.sinCambios} sin cambios, ${r.anulados} anulados` +
          (r.eliminacionesSaldosAnuladas > 0
            ? ` · ${r.eliminacionesSaldosAnuladas} eliminación(es) de saldos desfasada(s) anulada(s)`
            : ''),
      ),
  );
  const anular = useEnvio(
    (a: AjusteTransitoDto, clave) =>
      holdingApi.anularAjusteTransito(
        grupoId,
        a.id,
        'Anulado desde la casación de saldos',
        a.version,
        clave,
      ),
    () => toast('Ajuste de tránsito anulado'),
  );

  if (q.isLoading) return <TableSkeleton />;
  if (q.isError) return <ErrorBanner message={(q.error as Error).message} />;
  const c = q.data!;
  const hayTransito =
    c.totales.cobroEnTransito > 0 || c.totales.pagoEnTransito > 0;
  return (
    <div className="grid gap-4">
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border bg-white p-3 text-sm shadow-sm">
        <span className="tabular-nums">
          A cobrar {formatEur(c.totales.cobrar)} · a pagar{' '}
          {formatEur(c.totales.pagar)} ·{' '}
          <span
            className={
              c.totales.diferencia !== 0 ? 'font-semibold text-red-700' : ''
            }
          >
            diferencia {formatEur(c.totales.diferencia)}
          </span>
          {hayTransito &&
            ` · en tránsito: cobros ${formatEur(c.totales.cobroEnTransito)}, pagos ${formatEur(c.totales.pagoEnTransito)}`}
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
            {aplicar.pendiente ? 'Aplicando…' : 'Ajustar partidas en tránsito'}
          </button>
        )}
      </div>
      {c.pares.length === 0 && (
        <p className="rounded-xl border bg-white p-3 text-sm text-gray-500">
          Sin saldos intragrupo pendientes a {formatDate(c.hasta)}.
        </p>
      )}
      {c.pares.map((p) => (
        <div
          key={`${p.vendedor}|${p.comprador}`}
          className="overflow-x-auto rounded-xl border bg-white shadow-sm"
        >
          <div className="flex flex-wrap justify-between gap-2 border-b px-3 py-2 text-sm">
            <span className="font-medium">
              {p.vendedorNombre} → {p.compradorNombre}
              {p.monedasDistintas &&
                ` · ${p.monedaVendedor}/${p.monedaComprador}: casado en divisa`}
            </span>
            <span className="tabular-nums">
              Cobrar {formatEur(p.cobrar)} · pagar {formatEur(p.pagar)} ·{' '}
              <span
                className={
                  p.diferencia !== 0 ? 'font-semibold text-red-700' : ''
                }
              >
                diferencia {formatEur(p.diferencia)}
              </span>
              {!p.explicada && ' · sin explicar'}
            </span>
          </div>
          {p.monedasDistintas && <CasacionDivisa p={p} />}
          {!p.monedasDistintas && (
            <>
              <div className="flex flex-wrap gap-3 border-b px-3 py-2 text-xs text-gray-600">
                {CLASES_CASACION_SALDOS.filter(
                  (k) => p.porClase[k].partidas > 0,
                ).map((k) => (
                  <span key={k}>
                    {CLASE_CASACION_SALDOS_LABELS[k]}: {p.porClase[k].partidas}{' '}
                    · {formatEur(p.porClase[k].importe)}
                  </span>
                ))}
                {p.diferenciaAnticipos !== 0 && (
                  <span>
                    Anticipos sin reciprocidad:{' '}
                    {formatEur(p.diferenciaAnticipos)}
                  </span>
                )}
              </div>
              <table className="w-full text-sm">
                <thead className="bg-gray-50 text-xs uppercase text-gray-500">
                  <tr>
                    <th className="px-3 py-2 text-left">Factura</th>
                    <th className="px-3 py-2 text-left">Clase</th>
                    <th className="px-3 py-2 text-right">Pendiente vendedor</th>
                    <th className="px-3 py-2 text-right">
                      Pendiente comprador
                    </th>
                    <th className="px-3 py-2 text-right">Impacto</th>
                    <th className="px-3 py-2 text-left">Explicación</th>
                  </tr>
                </thead>
                <tbody className="divide-y">
                  {p.partidas.map((x, i) => (
                    <tr key={`${x.numero}-${x.clase}-${i}`}>
                      <td className="px-3 py-2">{x.numero}</td>
                      <td className="px-3 py-2">
                        {CLASE_CASACION_SALDOS_LABELS[x.clase]}
                        {x.instrumento && (
                          <span className="block text-xs text-gray-500">
                            {INSTRUMENTO_TRANSITO_LABELS[x.instrumento]}
                            {x.fechaMovimiento &&
                              ` · ${formatDate(x.fechaMovimiento)}`}
                          </span>
                        )}
                      </td>
                      <td className="px-3 py-2 text-right tabular-nums">
                        {x.vendedor ? formatEur(x.vendedor.pendiente) : '—'}
                      </td>
                      <td className="px-3 py-2 text-right tabular-nums">
                        {x.comprador ? formatEur(x.comprador.pendiente) : '—'}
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
            </>
          )}
          {p.aplicado && (
            <div className="flex flex-wrap items-center justify-between gap-2 border-t px-3 py-2 text-xs">
              <span>
                {p.aplicado.divisa ? (
                  <span data-testid="ajuste-divisa">
                    Ajuste en divisa aplicado: cobros{' '}
                    {importeMoneda(
                      p.aplicado.divisa.cobroEnTransitoCentimos,
                      p.aplicado.divisa.monedaVendedor,
                    )}{' '}
                    · pagos{' '}
                    {importeMoneda(
                      p.aplicado.divisa.pagoEnTransitoCentimos,
                      p.aplicado.divisa.monedaComprador,
                    )}{' '}
                    · diferencia de cambio{' '}
                    {importeMoneda(
                      p.aplicado.divisa.diferenciaCambioCentimos,
                      p.aplicado.divisa.monedaPresentacion,
                    )}{' '}
                    al tipo {p.aplicado.divisa.tasaComprador}
                  </span>
                ) : (
                  <>
                    Ajuste aplicado: cobros{' '}
                    {formatEur(p.aplicado.cobroEnTransito)} · pagos{' '}
                    {formatEur(p.aplicado.pagoEnTransito)}
                  </>
                )}
                {p.aplicadoDesfasado && (
                  <span className="font-semibold text-amber-700">
                    {' '}
                    · desfasado: vuelve a ajustar para sustituirlo
                  </span>
                )}
              </span>
              {puede && (
                <button
                  type="button"
                  className="text-red-700 hover:underline"
                  disabled={anular.pendiente}
                  onClick={() => {
                    if (can('editar', 'contabilidad') && p.aplicado)
                      anular.enviar(p.aplicado);
                  }}
                >
                  Anular ajuste
                </button>
              )}
            </div>
          )}
        </div>
      ))}
    </div>
  );
}

/* ───────────────────────── puesta en equivalencia ───────────────────────── */

function PuestaEquivalencia({
  grupoId,
  periodo,
}: {
  grupoId: string;
  periodo: { desde: string; hasta: string };
}) {
  const q = useQuery({
    queryKey: [
      'holding',
      'puesta-equivalencia',
      grupoId,
      periodo.desde,
      periodo.hasta,
    ],
    queryFn: () =>
      holdingApi.puestaEquivalencia(grupoId, periodo.desde, periodo.hasta),
    retry: false,
  });
  if (q.isLoading) return <TableSkeleton />;
  if (q.isError) return <ErrorBanner message={(q.error as Error).message} />;
  const g = q.data!;
  if (g.sociedades.length === 0) {
    return (
      <p className="rounded-xl border bg-white p-3 text-sm text-gray-500">
        Ninguna participación puesta en equivalencia en el perímetro.
      </p>
    );
  }
  return (
    <div className="overflow-x-auto rounded-xl border bg-white shadow-sm">
      <table className="w-full text-sm">
        <thead className="bg-gray-50 text-xs uppercase text-gray-500">
          <tr>
            <th className="px-3 py-2 text-left">Sociedad</th>
            <th className="px-3 py-2 text-right">Plusvalías</th>
            <th className="px-3 py-2 text-right">F. comercio implícito</th>
            <th className="px-3 py-2 text-right">Amortización periodo</th>
            <th className="px-3 py-2 text-right">Deterioro periodo</th>
            <th className="px-3 py-2 text-right">Resultado atribuido</th>
            <th className="px-3 py-2 text-right">Valor participación</th>
          </tr>
        </thead>
        <tbody className="divide-y">
          {g.sociedades.map((s) => (
            <tr key={s.companyId}>
              <td className="px-3 py-2">
                {s.nombre}
                <span className="block text-xs text-gray-500">
                  {s.participacionPct} % · desde{' '}
                  {formatDate(s.fechaAdquisicion)} · plusvalías{' '}
                  {s.vidaUtilPlusvaliasMeses
                    ? `${s.vidaUtilPlusvaliasMeses} meses`
                    : 'sin amortizar'}{' '}
                  · fondo de comercio{' '}
                  {s.vidaUtilFondoComercioMeses
                    ? `${s.vidaUtilFondoComercioMeses} meses`
                    : 'sin amortizar'}
                </span>
              </td>
              <td className="px-3 py-2 text-right tabular-nums">
                {formatEur(s.plusvaliasAsignadas)}
              </td>
              <td className="px-3 py-2 text-right tabular-nums">
                {formatEur(s.fondoComercioImplicito)}
              </td>
              <td className="px-3 py-2 text-right tabular-nums">
                {formatEur(
                  s.amortizacionPlusvaliasPeriodo +
                    s.amortizacionFondoComercioPeriodo,
                )}
              </td>
              <td className="px-3 py-2 text-right tabular-nums">
                {formatEur(s.deterioroPeriodo)}
              </td>
              <td className="px-3 py-2 text-right tabular-nums">
                {formatEur(s.resultadoAtribuido)}
              </td>
              <td className="px-3 py-2 text-right font-semibold tabular-nums">
                {formatEur(s.valorParticipacion)}
              </td>
            </tr>
          ))}
        </tbody>
        <tfoot className="bg-gray-50 font-semibold">
          <tr>
            <td className="px-3 py-2">Total</td>
            <td className="px-3 py-2 text-right tabular-nums">
              {formatEur(g.totales.plusvaliasAsignadas)}
            </td>
            <td className="px-3 py-2 text-right tabular-nums">
              {formatEur(g.totales.fondoComercioImplicito)}
            </td>
            <td className="px-3 py-2 text-right tabular-nums">
              {formatEur(g.totales.amortizacionPeriodo)}
            </td>
            <td className="px-3 py-2 text-right tabular-nums">
              {formatEur(g.totales.deterioroPeriodo)}
            </td>
            <td className="px-3 py-2 text-right tabular-nums">
              {formatEur(g.totales.resultadoAtribuido)}
            </td>
            <td className="px-3 py-2 text-right tabular-nums">
              {formatEur(g.totales.valorParticipacion)}
            </td>
          </tr>
        </tfoot>
      </table>
    </div>
  );
}

/* ─────────────────────── cuentas anuales NOFCAC ─────────────────────── */

function TablaComparada({
  titulo,
  lineas,
  comparativa,
}: {
  titulo: string;
  lineas: LineaNofcacComparada[];
  comparativa: boolean;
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
              >
                {l.texto}
              </td>
              <td className="px-3 py-1.5 text-right tabular-nums">
                {formatEur(l.importe)}
              </td>
              {comparativa && (
                <td className="px-3 py-1.5 text-right tabular-nums text-gray-500">
                  {l.importeAnterior === null
                    ? '—'
                    : formatEur(l.importeAnterior)}
                </td>
              )}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function NofcacCompleto({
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
    queryKey: [
      'holding',
      'nofcac-completo',
      grupoId,
      periodo.desde,
      periodo.hasta,
    ],
    queryFn: () =>
      holdingApi.nofcacCompleto(grupoId, periodo.desde, periodo.hasta),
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
        'completo',
      );
      toast(
        `Cuentas anuales exportadas (${formato.toUpperCase()})${sha ? ` · SHA-256 ${sha.slice(0, 12)}…` : ''}`,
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
  const comparativa = d.comparativa !== null;
  return (
    <div className="grid gap-4">
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border bg-white p-3 text-sm shadow-sm">
        <span>
          NOFCAC completo · {d.monedaPresentacion}
          {d.comparativa
            ? ` · comparativa ${formatDate(d.comparativa.desde)}–${formatDate(d.comparativa.hasta)} (${d.comparativa.origen})`
            : ' · sin comparativa'}
          {d.cerrado && ' · periodo cerrado'}
        </span>
        {can('exportar', 'contabilidad') && (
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
        )}
      </div>
      {d.avisos.length > 0 && (
        <ul className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs text-amber-800">
          {d.avisos.map((a) => (
            <li key={a}>{a}</li>
          ))}
        </ul>
      )}
      <div className="grid gap-4 lg:grid-cols-2">
        <TablaComparada
          titulo="Activo"
          lineas={d.activo}
          comparativa={comparativa}
        />
        <TablaComparada
          titulo="Patrimonio neto y pasivo"
          lineas={d.patrimonioNetoPasivo}
          comparativa={comparativa}
        />
      </div>
      <TablaComparada
        titulo="Cuenta de pérdidas y ganancias consolidada"
        lineas={d.pyg}
        comparativa={comparativa}
      />

      <div className="overflow-x-auto rounded-xl border bg-white shadow-sm">
        <p className="border-b px-3 py-2 text-xs font-semibold uppercase text-gray-500">
          Estado de cambios en el patrimonio neto consolidado
          {d.ecpn.cuadra ? '' : ' · no concilia'}
        </p>
        <table className="w-full text-xs">
          <thead className="bg-gray-50 text-gray-500">
            <tr>
              <th className="px-2 py-1 text-left" />
              {d.ecpn.columnas.map((c) => (
                <th key={c.clave} className="px-2 py-1 text-right">
                  {c.texto}
                </th>
              ))}
              <th className="px-2 py-1 text-right">Total</th>
            </tr>
          </thead>
          <tbody className="divide-y">
            {d.ecpn.filas.map((f) => (
              <tr key={f.clave} className={f.subtotal ? 'font-semibold' : ''}>
                <td className="px-2 py-1">{f.texto}</td>
                {d.ecpn.columnas.map((c) => (
                  <td
                    key={c.clave}
                    className="px-2 py-1 text-right tabular-nums"
                  >
                    {formatEur(f.importes[c.clave])}
                  </td>
                ))}
                <td className="px-2 py-1 text-right tabular-nums">
                  {formatEur(f.total)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <div className="overflow-x-auto rounded-xl border bg-white shadow-sm">
          <p className="border-b px-3 py-2 text-xs font-semibold uppercase text-gray-500">
            Estado de flujos de efectivo consolidado
            {d.efe.cuadra ? '' : ' · no concilia'}
          </p>
          <table className="w-full text-sm">
            <tbody className="divide-y">
              {d.efe.lineas.map((l) => (
                <tr
                  key={l.clave}
                  className={l.nivel === 0 ? 'bg-gray-50 font-semibold' : ''}
                >
                  <td
                    className="py-1.5 pr-3"
                    style={{ paddingLeft: `${0.75 + l.nivel}rem` }}
                  >
                    {l.texto}
                  </td>
                  <td className="px-3 py-1.5 text-right tabular-nums">
                    {formatEur(l.importe)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div className="rounded-xl border bg-white p-3 text-sm shadow-sm">
          <p className="mb-2 text-xs font-semibold uppercase text-gray-500">
            Memoria consolidada
          </p>
          <ul className="grid gap-1">
            <li>
              Perímetro: {d.memoria.perimetro.length} sociedad(es) ·{' '}
              {d.memoria.perimetro
                .map(
                  (s) => `${s.nombre} (${s.metodo}, ${s.participacionPct} %)`,
                )
                .join('; ')}
            </li>
            <li className="tabular-nums">
              Fondo de comercio neto:{' '}
              {formatEur(d.memoria.totales.fondoComercioNeto)}
            </li>
            <li className="tabular-nums">
              Participaciones puestas en equivalencia:{' '}
              {formatEur(d.memoria.totales.puestaEquivalencia)}
            </li>
            <li className="tabular-nums">
              Socios externos: {formatEur(d.memoria.totales.sociosExternos)}
            </li>
            <li className="tabular-nums">
              Eliminaciones intragrupo: operaciones{' '}
              {formatEur(d.memoria.totales.eliminacionesOperaciones)} · saldos{' '}
              {formatEur(d.memoria.totales.eliminacionesSaldos)} ·{' '}
              {d.memoria.totales.eliminacionesAplicadas} aplicada(s) ·{' '}
              {d.memoria.totales.ajustesTransitoAplicados} ajuste(s) de tránsito
            </li>
            <li className="tabular-nums">
              Diferencias de conversión:{' '}
              {formatEur(d.memoria.totales.diferenciaConversion)}
            </li>
          </ul>
        </div>
      </div>
    </div>
  );
}
