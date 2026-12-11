'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useRef, useState } from 'react';
import type { DevengoInteresesDto } from '@erp/shared';
import { devengoInteresesPolizasApi, formatDate } from '@/lib/api';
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

const ESTADO: Record<string, string> = {
  borrador: 'bg-amber-100 text-amber-800',
  aprobado: 'bg-emerald-100 text-emerald-800',
  anulado: 'bg-gray-200 text-gray-700',
};
const seccionCls = 'mt-6 space-y-3 rounded-xl border bg-white p-3 text-sm';
const corto = (id: string | null) => (id ? id.slice(0, 8) : '—');

/**
 * Opción 3 · Fase 38.1: devengo a fin de mes de los intereses de pólizas aún
 * no liquidados por el banco (6623 ↔ 5270) con contra-asiento el día 1.
 * Quien prepara o recalcula no ve el botón de aprobar (segregación); la API
 * lo exige igualmente (403 SOD_CONFLICT).
 */
export function PanelDevengoInteresesPolizas({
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
  const clave = useRef(nuevoUuid());
  const [anulando, setAnulando] = useState<DevengoInteresesDto | null>(null);
  const [motivo, setMotivo] = useState('');
  const puedePreparar = can('crear', 'devengo_intereses_poliza');
  const puedeAprobar = can('cambiarEstado', 'devengo_intereses_poliza');
  const puedeAnular = can('anular', 'devengo_intereses_poliza');
  const refrescar = () =>
    void qc.invalidateQueries({ queryKey: ['devengo-intereses-polizas'] });
  const hecho = (texto: string) => {
    clave.current = nuevoUuid();
    toast(texto);
    setAnulando(null);
    setMotivo('');
    refrescar();
  };

  const propuesta = useQuery({
    queryKey: ['devengo-intereses-polizas', 'propuesta', ejercicio, mes],
    queryFn: () => devengoInteresesPolizasApi.propuesta(ejercicio, mes),
    retry: false,
  });
  const lista = useQuery({
    queryKey: ['devengo-intereses-polizas', 'lista', ejercicio, mes],
    queryFn: () => devengoInteresesPolizasApi.listar(ejercicio, mes),
    retry: false,
  });
  const preparar = useMutation({
    mutationFn: () =>
      devengoInteresesPolizasApi.preparar(ejercicio, mes, clave.current),
    onSuccess: () => hecho('Devengo de intereses preparado'),
    onError: (e) => avisarError(e, refrescar),
  });
  const accion = useMutation({
    mutationFn: (v: { r: DevengoInteresesDto; a: 'recalcular' | 'aprobar' }) =>
      devengoInteresesPolizasApi.accion(
        v.r.id,
        v.a,
        v.r.version,
        clave.current,
      ),
    onSuccess: (r) =>
      hecho(
        r.estado === 'aprobado'
          ? 'Intereses devengados con contra-asiento el día 1'
          : 'Devengo de intereses recalculado',
      ),
    onError: (e) => avisarError(e, refrescar),
  });
  const anular = useMutation({
    mutationFn: (r: DevengoInteresesDto) =>
      devengoInteresesPolizasApi.anular(
        r.id,
        motivo.trim(),
        r.version,
        clave.current,
      ),
    onSuccess: () => hecho('Devengo de intereses anulado'),
    onError: (e) => avisarError(e, refrescar),
  });

  const p = propuesta.data;
  const viva = lista.data?.find((x) => x.estado !== 'anulado');
  const aprobado = viva?.estado === 'aprobado';
  const ocupado = preparar.isPending || accion.isPending || anular.isPending;
  const esPreparador = !!viva && viva.preparadoPor === user?.id;
  const error = propuesta.error ?? lista.error;
  const lineas = viva ? viva.lineas : (p?.lineas ?? []);
  // Fase 39: fin del periodo pactado de liquidación (solo viene en la propuesta).
  const prevista = new Map(
    (p?.lineas ?? []).map((l) => [l.creditLineId, l.liquidacionPrevista]),
  );

  return (
    <section
      className={seccionCls}
      aria-label="Devengo de intereses de pólizas"
    >
      <h2 className="font-semibold">Devengo de intereses de pólizas</h2>
      {error && <ErrorBanner message={error.message} />}
      {p && p.polizasSinTipo.length > 0 && (
        <p className="text-xs text-amber-700">
          Pólizas sin tipo pactado: {p.polizasSinTipo.join(', ')}
        </p>
      )}
      {p && p.avisos.length > 0 && (
        <p className="text-xs text-amber-700">
          Dispuesto reconstruido negativo en: {p.avisos.join(', ')}
        </p>
      )}

      {lineas.length > 0 && (
        <table className="w-full" data-testid="lineas-devengo-intereses">
          <thead className="text-left text-xs text-gray-500">
            <tr>
              <th>Póliza</th>
              <th>Periodo</th>
              <th className="text-right">Días</th>
              <th className="text-right">Tipo</th>
              <th className="text-right">Intereses</th>
              <th>Liquidación prevista</th>
              <th>Cuenta</th>
            </tr>
          </thead>
          <tbody>
            {lineas.map((l) => (
              <tr key={l.posicion} className="border-t">
                <td>
                  {l.referencia} · {l.entidad}
                </td>
                <td>
                  {formatDate(l.desde)} → {formatDate(l.hasta)}
                </td>
                <td className="text-right font-mono">{l.dias}</td>
                <td className="text-right font-mono">{l.tipo} %</td>
                <td className="text-right font-mono">
                  {eurosCentimos(l.importeCentimos)}
                </td>
                <td data-testid={`liquidacion-prevista-${l.referencia}`}>
                  {(() => {
                    const d =
                      l.liquidacionPrevista ?? prevista.get(l.creditLineId);
                    return d ? formatDate(d) : '—';
                  })()}
                </td>
                <td>
                  {l.cuenta} / {l.contrapartida}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}

      {viva ? (
        <div
          className="space-y-2 rounded border p-2"
          data-testid="devengo-intereses"
        >
          <div className="flex flex-wrap items-center gap-2">
            <span
              className={`rounded px-2 py-0.5 text-xs ${ESTADO[viva.estado]}`}
            >
              {viva.estado}
            </span>
            <span>
              Total{' '}
              <span className="font-mono">
                {eurosCentimos(viva.totalCentimos)}
              </span>{' '}
              · base {viva.base}
            </span>
            <span className="text-xs text-gray-500">
              Corte {formatDate(viva.fechaCorte)} · contra-asiento{' '}
              {formatDate(viva.fechaReversion)}
            </span>
            {aprobado && (
              <span className="text-xs text-gray-500">
                Asiento {corto(viva.asientoId)} · contra-asiento día 1{' '}
                {corto(viva.asientoReversionId)}
              </span>
            )}
          </div>
          {viva.estado === 'borrador' && abierto && (
            <div className="flex flex-wrap items-center gap-2">
              {puedePreparar && (
                <button
                  type="button"
                  className={btnGhostCls}
                  disabled={ocupado}
                  onClick={() => accion.mutate({ r: viva, a: 'recalcular' })}
                >
                  Recalcular devengo
                </button>
              )}
              {puedeAprobar && !esPreparador && (
                <button
                  type="button"
                  className={btnPrimaryCls}
                  disabled={ocupado}
                  onClick={() => accion.mutate({ r: viva, a: 'aprobar' })}
                >
                  Aprobar devengo
                </button>
              )}
              {esPreparador && (
                <span className="text-xs text-gray-500">
                  Lo preparaste tú: lo aprueba otra persona
                </span>
              )}
              {puedeAnular && (
                <button
                  type="button"
                  className={btnGhostCls}
                  disabled={ocupado}
                  onClick={() => setAnulando(viva)}
                >
                  Anular devengo
                </button>
              )}
            </div>
          )}
        </div>
      ) : p && puedePreparar && abierto ? (
        <div className="flex flex-wrap items-center gap-2">
          <span>
            Propuesta:{' '}
            <span className="font-mono">{eurosCentimos(p.totalCentimos)}</span>
          </span>
          <button
            type="button"
            className={btnPrimaryCls}
            disabled={ocupado || p.lineas.length === 0}
            onClick={() => preparar.mutate()}
          >
            Preparar devengo
          </button>
        </div>
      ) : (
        <p className="text-gray-500">
          {abierto
            ? 'Sin devengo de intereses en este mes.'
            : 'Mes cerrado: sin cambios.'}
        </p>
      )}

      <Modal
        open={!!anulando}
        title="Anular devengo de intereses"
        onClose={() => setAnulando(null)}
      >
        <form
          className="space-y-3"
          onSubmit={(e) => {
            e.preventDefault();
            if (anulando && motivo.trim().length >= 5) anular.mutate(anulando);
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
          <button
            type="submit"
            className={btnPrimaryCls}
            disabled={motivo.trim().length < 5 || anular.isPending}
          >
            Confirmar
          </button>
        </form>
      </Modal>
    </section>
  );
}
