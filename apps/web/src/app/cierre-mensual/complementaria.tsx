'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useRef, useState } from 'react';
import type { ComplementariaDto } from '@erp/shared';
import { analiticaObraApi, formatDate } from '@/lib/api';
import { nuevoUuid } from '@/lib/api-error';
import { useAuth } from '@/lib/auth';
import { eurosATextoCentimos, eurosCentimos } from '@/lib/importes';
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
  aprobada: 'bg-emerald-100 text-emerald-800',
  anulada: 'bg-gray-200 text-gray-700',
};
const seccionCls = 'mt-6 space-y-3 rounded-xl border bg-white p-3 text-sm';
const corto = (id: string | null) => (id ? id.slice(0, 8) : '—');

/** Euros positivos → céntimos en texto (null si vacío o no válido). */
function centimosPositivos(entrada: string): string | null {
  const c = eurosATextoCentimos(entrada);
  return c && !c.startsWith('-') ? c : null;
}

/**
 * Opción 2 · Tramo 3: periodificación complementaria del mes. Producción
 * ejecutada pendiente de certificar (4309/7050, declarada por obra) y
 * servicios de subcontrata sin factura (6070/4009), revertidas el día 1.
 * Quien prepara o recalcula no ve el botón de aprobar (segregación); la API
 * lo exige igualmente (403 SOD_CONFLICT).
 */
export function PanelComplementaria({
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
  const [ejecutado, setEjecutado] = useState<Record<string, string>>({});
  const [servicios, setServicios] = useState(true);
  const [anulando, setAnulando] = useState<ComplementariaDto | null>(null);
  const [motivo, setMotivo] = useState('');
  const puedePreparar = can('crear', 'periodificacion_complementaria');
  const puedeAprobar = can('cambiarEstado', 'periodificacion_complementaria');
  const puedeAnular = can('anular', 'periodificacion_complementaria');
  const refrescar = () =>
    void qc.invalidateQueries({ queryKey: ['complementaria'] });
  const hecho = (texto: string) => {
    clave.current = nuevoUuid();
    toast(texto);
    setEjecutado({});
    setAnulando(null);
    setMotivo('');
    refrescar();
  };

  const propuesta = useQuery({
    queryKey: ['complementaria', 'propuesta', ejercicio, mes],
    queryFn: () => analiticaObraApi.propuesta(ejercicio, mes),
    retry: false,
  });
  const lista = useQuery({
    queryKey: ['complementaria', 'lista', ejercicio, mes],
    queryFn: () => analiticaObraApi.listar(ejercicio, mes),
    retry: false,
  });
  const produccion = Object.entries(ejecutado)
    .filter(([, v]) => v.trim() !== '')
    .map(([projectId, v]) => ({
      projectId,
      ejecutadoOrigenCentimos: centimosPositivos(v),
    }));
  const validos = produccion.every((p) => p.ejecutadoOrigenCentimos);
  const preparar = useMutation({
    mutationFn: () =>
      analiticaObraApi.preparar(
        ejercicio,
        mes,
        {
          produccion: produccion.map((p) => ({
            projectId: p.projectId,
            ejecutadoOrigenCentimos: p.ejecutadoOrigenCentimos!,
          })),
          incluirServicios: servicios,
        },
        clave.current,
      ),
    onSuccess: () => hecho('Periodificación complementaria preparada'),
    onError: (e) => avisarError(e, refrescar),
  });
  const accion = useMutation({
    mutationFn: (v: { p: ComplementariaDto; a: 'recalcular' | 'aprobar' }) =>
      analiticaObraApi.accion(v.p.id, v.a, v.p.version, clave.current),
    onSuccess: (p) =>
      hecho(
        p.estado === 'aprobada'
          ? 'Contabilizada con reversión el día 1'
          : 'Periodificación complementaria recalculada',
      ),
    onError: (e) => avisarError(e, refrescar),
  });
  const anular = useMutation({
    mutationFn: (p: ComplementariaDto) =>
      analiticaObraApi.anular(p.id, motivo.trim(), p.version, clave.current),
    onSuccess: () => hecho('Periodificación complementaria anulada'),
    onError: (e) => avisarError(e, refrescar),
  });

  const p = propuesta.data;
  const viva = lista.data?.find((x) => x.estado !== 'anulada');
  const ocupado = preparar.isPending || accion.isPending || anular.isPending;
  const esPreparador = !!viva && viva.preparadaPor === user?.id;
  const obra = (id: string) =>
    p?.obras.find((o) => o.projectId === id)?.codigo ?? corto(id);

  return (
    <section className={seccionCls} aria-label="Periodificación complementaria">
      <h2 className="font-semibold">
        Periodificación complementaria (obra no certificada y servicios)
      </h2>
      {(propuesta.error ?? lista.error) && (
        <ErrorBanner message={(propuesta.error ?? lista.error)!.message} />
      )}

      {viva ? (
        <div
          className="space-y-2 rounded border p-2"
          data-testid="complementaria"
        >
          <div className="flex flex-wrap items-center gap-2">
            <span
              className={`rounded px-2 py-0.5 text-xs ${ESTADO[viva.estado]}`}
            >
              {viva.estado}
            </span>
            <span>
              Producción {eurosCentimos(viva.produccionCentimos)} · servicios{' '}
              {eurosCentimos(viva.serviciosCentimos)} · total{' '}
              <span className="font-mono">
                {eurosCentimos(viva.totalCentimos)}
              </span>
            </span>
            <span className="text-xs text-gray-500">
              Corte {formatDate(viva.fechaCorte)} · reversión{' '}
              {formatDate(viva.fechaReversion)}
            </span>
            {viva.estado === 'aprobada' && (
              <span className="text-xs text-gray-500">
                Asiento {corto(viva.asientoId)} · reversión{' '}
                {corto(viva.asientoReversionId)}
              </span>
            )}
          </div>
          <table className="w-full">
            <thead className="text-left text-xs text-gray-500">
              <tr>
                <th>Tipo</th>
                <th>Obra</th>
                <th>Descripción</th>
                <th>Cuenta</th>
                <th className="text-right">Importe</th>
              </tr>
            </thead>
            <tbody>
              {viva.lineas.map((l) => (
                <tr key={l.posicion} className="border-t">
                  <td>{l.tipo === 'produccion' ? 'Producción' : 'Servicio'}</td>
                  <td>{obra(l.projectId)}</td>
                  <td>{l.descripcion}</td>
                  <td>
                    {l.tipo === 'produccion' ? '4309 / 7050' : '6070 / 4009'}
                  </td>
                  <td className="text-right font-mono">
                    {eurosCentimos(l.importeCentimos)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {viva.estado === 'borrador' && abierto && (
            <div className="flex flex-wrap items-center gap-2">
              {puedePreparar && (
                <button
                  type="button"
                  className={btnGhostCls}
                  disabled={ocupado}
                  onClick={() => accion.mutate({ p: viva, a: 'recalcular' })}
                >
                  Recalcular
                </button>
              )}
              {puedeAprobar && !esPreparador && (
                <button
                  type="button"
                  className={btnPrimaryCls}
                  disabled={ocupado}
                  onClick={() => accion.mutate({ p: viva, a: 'aprobar' })}
                >
                  Aprobar y contabilizar
                </button>
              )}
              {esPreparador && (
                <span className="text-xs text-gray-500">
                  La preparaste tú: la aprueba otra persona
                </span>
              )}
              {puedeAnular && (
                <button
                  type="button"
                  className={btnGhostCls}
                  disabled={ocupado}
                  onClick={() => setAnulando(viva)}
                >
                  Anular
                </button>
              )}
            </div>
          )}
        </div>
      ) : p && puedePreparar && abierto ? (
        <form
          className="space-y-2"
          onSubmit={(e) => {
            e.preventDefault();
            if (validos) preparar.mutate();
          }}
        >
          <table className="w-full">
            <thead className="text-left text-xs text-gray-500">
              <tr>
                <th>Obra</th>
                <th className="text-right">Vigente</th>
                <th className="text-right">Certificado a origen</th>
                <th>Ejecutado a origen (€)</th>
              </tr>
            </thead>
            <tbody>
              {p.obras.map((o) => (
                <tr key={o.projectId} className="border-t">
                  <td>
                    {o.codigo} · {o.nombre}
                  </td>
                  <td className="text-right font-mono">
                    {eurosCentimos(o.vigenteCentimos)}
                  </td>
                  <td className="text-right font-mono">
                    {eurosCentimos(o.certificadoOrigenCentimos)}
                  </td>
                  <td>
                    <input
                      aria-label={`Ejecutado a origen ${o.codigo}`}
                      className={fieldCls}
                      value={ejecutado[o.projectId] ?? ''}
                      onChange={(e) =>
                        setEjecutado({
                          ...ejecutado,
                          [o.projectId]: e.target.value,
                        })
                      }
                    />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <label className="flex items-center gap-2">
            <input
              type="checkbox"
              checked={servicios}
              onChange={(e) => setServicios(e.target.checked)}
            />
            Incluir servicios de subcontrata sin factura ({p.servicios.length} ·{' '}
            {eurosCentimos(p.serviciosCentimos)})
          </label>
          <button
            type="submit"
            className={btnPrimaryCls}
            disabled={!validos || ocupado}
          >
            Preparar periodificación complementaria
          </button>
        </form>
      ) : (
        <p className="text-gray-500">
          {abierto
            ? 'Sin periodificación complementaria en este mes.'
            : 'Mes cerrado: sin cambios.'}
        </p>
      )}

      <Modal
        open={!!anulando}
        title="Anular periodificación complementaria"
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
