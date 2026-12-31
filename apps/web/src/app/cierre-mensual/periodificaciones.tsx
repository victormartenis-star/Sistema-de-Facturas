'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useRef, useState } from 'react';
import type { CockpitCierreDto, PeriodificacionDto } from '@erp/shared';
import { cierreMensualApi, formatDate } from '@/lib/api';
import { nuevoUuid } from '@/lib/api-error';
import { useAuth } from '@/lib/auth';
import { eurosCentimos } from '@/lib/importes';
import { usePermisos } from '@/lib/permisos';
import { useAvisarError, useToast } from '@/components/toast';
import {
  ErrorBanner,
  Modal,
  btnGhostCls,
  btnPrimaryCls,
  fieldCls,
  labelCls,
} from '@/components/ui';

const ESTADO_PERIODIFICACION: Record<string, string> = {
  borrador: 'bg-amber-100 text-amber-800',
  aprobada: 'bg-emerald-100 text-emerald-800',
  anulada: 'bg-gray-200 text-gray-700',
};
const corto = (id: string) => id.slice(0, 8);
const seccionCls = 'mt-6 space-y-3 rounded-xl border bg-white p-3 text-sm';

/**
 * Opción 2: periodificación de costes devengados no facturados del mes.
 * Quien prepara (o recalcula) no ve el botón de aprobar (segregación); la
 * API lo exige igualmente (403 SOD_CONFLICT).
 */
export function PanelPeriodificacion({
  ejercicio,
  mes,
  abierto,
}: {
  ejercicio: number;
  mes: number;
  abierto: boolean;
}) {
  const qc = useQueryClient();
  const { can } = usePermisos();
  const { user } = useAuth();
  const toast = useToast();
  const avisarError = useAvisarError();
  const [anulando, setAnulando] = useState<PeriodificacionDto | null>(null);
  const [motivo, setMotivo] = useState('');
  const clave = useRef(nuevoUuid());
  const puedePreparar = can('crear', 'periodificacion');
  const puedeAprobar = can('cambiarEstado', 'periodificacion');
  const puedeAnular = can('anular', 'periodificacion');
  const refrescar = () => {
    void qc.invalidateQueries({ queryKey: ['cierre'] });
    void qc.invalidateQueries({ queryKey: ['cierre-mensual'] });
  };
  const hecho = (texto: string) => () => {
    clave.current = nuevoUuid();
    toast(texto);
    setAnulando(null);
    setMotivo('');
    refrescar();
  };

  const propuesta = useQuery({
    queryKey: ['cierre-mensual', 'propuesta', ejercicio, mes],
    queryFn: () => cierreMensualApi.propuesta(ejercicio, mes),
    retry: false,
  });
  const lista = useQuery({
    queryKey: ['cierre-mensual', 'periodificaciones', ejercicio, mes],
    queryFn: () => cierreMensualApi.listar(ejercicio, mes),
    retry: false,
  });
  const preparar = useMutation({
    mutationFn: () => cierreMensualApi.preparar(ejercicio, mes, clave.current),
    onSuccess: hecho('Periodificación preparada en borrador'),
    onError: (e) => avisarError(e, refrescar),
  });
  const accion = useMutation({
    mutationFn: (v: { p: PeriodificacionDto; a: 'recalcular' | 'aprobar' }) =>
      cierreMensualApi.accion(v.p.id, v.a, v.p.version, clave.current),
    onSuccess: (p) =>
      hecho(
        p.estado === 'aprobada'
          ? 'Periodificación aprobada: asiento y reversión contabilizados'
          : 'Periodificación recalculada',
      )(),
    onError: (e) => avisarError(e, refrescar),
  });
  const anular = useMutation({
    mutationFn: (p: PeriodificacionDto) =>
      cierreMensualApi.anular(p.id, motivo.trim(), p.version, clave.current),
    onSuccess: hecho('Periodificación anulada'),
    onError: (e) => avisarError(e, refrescar),
  });

  const p = propuesta.data;
  const viva = lista.data?.find((x) => x.estado !== 'anulada');
  const ocupado = preparar.isPending || accion.isPending || anular.isPending;
  const esPreparador = !!viva && viva.preparadaPor === user?.id;

  return (
    <section
      className={seccionCls}
      aria-label="Periodificación de costes devengados"
    >
      <div className="flex flex-wrap items-center gap-2">
        <h2 className="font-semibold">Periodificación de costes devengados</h2>
        {p && (
          <span className="text-xs text-gray-600">
            Corte {formatDate(p.fechaCorte)} · reversión{' '}
            {formatDate(p.fechaReversion)} · 6000 → 4009
          </span>
        )}
        <div className="ml-auto flex gap-2">
          {abierto && !viva && puedePreparar && (
            <button
              type="button"
              className={btnPrimaryCls}
              disabled={ocupado || !p?.lineas.length}
              title={
                p?.lineas.length ? undefined : 'No hay albaranes sin factura'
              }
              onClick={() => {
                if (puedePreparar && !ocupado) preparar.mutate();
              }}
            >
              Preparar periodificación
            </button>
          )}
        </div>
      </div>
      {(propuesta.error || lista.error) && (
        <ErrorBanner message={(propuesta.error ?? lista.error)!.message} />
      )}
      {p && (
        <>
          <p>
            Propuesta en vivo: {p.lineas.length} albarán(es) ·{' '}
            <strong>{eurosCentimos(p.totalCentimos)}</strong> · cuadre debe{' '}
            {eurosCentimos(p.cuadre.debeCentimos)} = haber{' '}
            {eurosCentimos(p.cuadre.haberCentimos)}
          </p>
          {p.lineas.length > 0 && (
            <table className="w-full text-xs">
              <thead className="text-left text-gray-500">
                <tr>
                  <th>Albarán</th>
                  <th>Fecha</th>
                  <th>Obra</th>
                  <th>Proveedor</th>
                  <th>Cuenta</th>
                  <th className="text-right">Importe</th>
                </tr>
              </thead>
              <tbody>
                {p.lineas.map((l) => (
                  <tr key={l.albaranId} className="border-t">
                    <td>{l.numeroAlbaran}</td>
                    <td>{formatDate(l.fecha)}</td>
                    <td title={l.obraId}>{corto(l.obraId)}</td>
                    <td title={l.proveedorId}>{corto(l.proveedorId)}</td>
                    <td>{l.cuenta}</td>
                    <td className="text-right">
                      {eurosCentimos(l.importeCentimos)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
          {p.obras.length > 0 && (
            <table className="w-full text-xs" data-testid="desviacion-obras">
              <thead className="text-left text-gray-500">
                <tr>
                  <th>Obra</th>
                  <th className="text-right">Presupuesto</th>
                  <th className="text-right">Incurrido</th>
                  <th className="text-right">Devengado</th>
                  <th className="text-right">Desviación</th>
                </tr>
              </thead>
              <tbody>
                {p.obras.map((o) => (
                  <tr key={o.obraId} className="border-t">
                    <td title={o.obraId}>{corto(o.obraId)}</td>
                    <td className="text-right">
                      {o.presupuestoCentimos
                        ? eurosCentimos(o.presupuestoCentimos)
                        : 'Sin presupuesto'}
                    </td>
                    <td className="text-right">
                      {eurosCentimos(o.incurridoCentimos)}
                    </td>
                    <td className="text-right">
                      {eurosCentimos(o.devengadoCentimos)}
                    </td>
                    <td
                      className={`text-right ${
                        o.desviacionCentimos &&
                        BigInt(o.desviacionCentimos) > 0n
                          ? 'text-red-700'
                          : ''
                      }`}
                    >
                      {o.desviacionCentimos
                        ? `${eurosCentimos(o.desviacionCentimos)} (${o.desviacionBp} pb)`
                        : '—'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </>
      )}
      {lista.data?.map((x) => (
        <div
          key={x.id}
          className="flex flex-wrap items-center gap-2 border-t pt-2"
          data-testid="periodificacion"
        >
          <span
            className={`rounded px-2 py-0.5 text-xs font-semibold ${ESTADO_PERIODIFICACION[x.estado]}`}
          >
            {x.estado}
          </span>
          <span>
            {x.lineas.length} albarán(es) · {eurosCentimos(x.totalCentimos)} · v
            {x.version}
          </span>
          {x.motivoAnulacion && (
            <span className="text-xs text-gray-500">{x.motivoAnulacion}</span>
          )}
          {x.estado === 'borrador' && abierto && (
            <div className="ml-auto flex gap-2">
              {puedePreparar && (
                <button
                  type="button"
                  className={btnGhostCls}
                  disabled={ocupado}
                  onClick={() => {
                    if (puedePreparar && !ocupado)
                      accion.mutate({ p: x, a: 'recalcular' });
                  }}
                >
                  Recalcular
                </button>
              )}
              {puedeAprobar && !esPreparador && (
                <button
                  type="button"
                  className={btnPrimaryCls}
                  disabled={ocupado}
                  onClick={() => {
                    if (puedeAprobar && !esPreparador && !ocupado)
                      accion.mutate({ p: x, a: 'aprobar' });
                  }}
                >
                  Aprobar y contabilizar
                </button>
              )}
              {puedeAnular && (
                <button
                  type="button"
                  className={`${btnGhostCls} text-red-700`}
                  disabled={ocupado}
                  onClick={() => setAnulando(x)}
                >
                  Anular
                </button>
              )}
            </div>
          )}
          {x.estado === 'borrador' && esPreparador && (
            <span className="w-full text-xs text-amber-700">
              La preparaste tú: la aprueba otra persona de dirección
              (segregación de funciones).
            </span>
          )}
        </div>
      ))}
      <Modal
        open={anulando !== null}
        title="Anular periodificación"
        onClose={() => setAnulando(null)}
      >
        <form
          className="grid gap-3"
          onSubmit={(e) => {
            e.preventDefault();
            if (anulando && puedeAnular && !ocupado) anular.mutate(anulando);
          }}
        >
          <label className={labelCls}>
            Motivo
            <input
              className={fieldCls}
              value={motivo}
              minLength={5}
              maxLength={240}
              required
              onChange={(e) => setMotivo(e.target.value)}
            />
          </label>
          <button
            type="submit"
            className={btnPrimaryCls}
            disabled={ocupado || motivo.trim().length < 5}
          >
            Anular
          </button>
        </form>
      </Modal>
    </section>
  );
}

/**
 * Opción 2: reapertura justificada de un mes cerrado e historial. Solo
 * dirección y nunca quien cerró el mes (la API lo exige: 403 SOD_CONFLICT).
 */
export function PanelReapertura({
  ejercicio,
  mes,
  periodo,
}: {
  ejercicio: number;
  mes: number;
  periodo: CockpitCierreDto['periodo'];
}) {
  const qc = useQueryClient();
  const { can } = usePermisos();
  const { user } = useAuth();
  const toast = useToast();
  const avisarError = useAvisarError();
  const [abierta, setAbierta] = useState(false);
  const [motivo, setMotivo] = useState('');
  const clave = useRef(nuevoUuid());
  const puedeReabrir = can('cambiarEstado', 'reapertura_periodo');
  const cerroYo =
    periodo.cerradoPor !== null && periodo.cerradoPor === user?.id;

  const historial = useQuery({
    queryKey: ['cierre-mensual', 'reaperturas', ejercicio, mes],
    queryFn: () => cierreMensualApi.reaperturas(ejercicio, mes),
    retry: false,
  });
  const reabrir = useMutation({
    mutationFn: () =>
      cierreMensualApi.reabrir(
        ejercicio,
        mes,
        motivo.trim(),
        periodo.version,
        clave.current,
      ),
    onSuccess: () => {
      clave.current = nuevoUuid();
      toast(`Periodo ${mes}/${ejercicio} reabierto`);
      setAbierta(false);
      setMotivo('');
      void qc.invalidateQueries({ queryKey: ['cierre'] });
      void qc.invalidateQueries({ queryKey: ['cierre-mensual'] });
      void qc.invalidateQueries({ queryKey: ['contabilidad'] });
    },
    onError: (e) =>
      avisarError(e, () => void qc.invalidateQueries({ queryKey: ['cierre'] })),
  });

  const cerrado = periodo.estado === 'cerrado';
  return (
    <section className={seccionCls} aria-label="Reaperturas del periodo">
      <div className="flex flex-wrap items-center gap-2">
        <h2 className="font-semibold">Reaperturas del periodo</h2>
        {cerrado && puedeReabrir && !cerroYo && (
          <button
            type="button"
            className={`${btnGhostCls} ml-auto`}
            onClick={() => setAbierta(true)}
          >
            Reabrir periodo
          </button>
        )}
        {cerrado && puedeReabrir && cerroYo && (
          <span className="ml-auto text-xs text-amber-700">
            Lo cerraste tú: lo reabre otra persona de dirección.
          </span>
        )}
      </div>
      {historial.error && <ErrorBanner message={historial.error.message} />}
      {historial.data?.length === 0 && (
        <p className="text-xs text-gray-500">Sin reaperturas.</p>
      )}
      {historial.data && historial.data.length > 0 && (
        <ul className="space-y-1 text-xs" data-testid="historial-reaperturas">
          {historial.data.map((r) => (
            <li key={r.id} className="border-t pt-1">
              {formatDate(r.creadoEn)} · {r.motivo}
              {r.cerradoEnAnterior &&
                ` · cerrado el ${formatDate(r.cerradoEnAnterior)}`}
            </li>
          ))}
        </ul>
      )}
      <Modal
        open={abierta}
        title={`Reabrir ${mes}/${ejercicio}`}
        onClose={() => setAbierta(false)}
      >
        <form
          className="grid gap-3"
          onSubmit={(e) => {
            e.preventDefault();
            if (
              puedeReabrir &&
              !cerroYo &&
              !reabrir.isPending &&
              motivo.trim().length >= 10
            )
              reabrir.mutate();
          }}
        >
          <label className={labelCls}>
            Motivo (mínimo 10 caracteres; queda en auditoría)
            <textarea
              className={fieldCls}
              value={motivo}
              minLength={10}
              maxLength={500}
              required
              onChange={(e) => setMotivo(e.target.value)}
            />
          </label>
          <button
            type="submit"
            className={btnPrimaryCls}
            disabled={reabrir.isPending || motivo.trim().length < 10}
          >
            Reabrir
          </button>
        </form>
      </Modal>
    </section>
  );
}
