'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useRef, useState } from 'react';
import type { RevaloracionDto, TipoCierreDto } from '@erp/shared';
import { formatDate, revaloracionDivisasApi } from '@/lib/api';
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
  aprobada: 'bg-emerald-100 text-emerald-800',
  anulada: 'bg-gray-200 text-gray-700',
};
const seccionCls = 'mt-6 space-y-3 rounded-xl border bg-white p-3 text-sm';
const corto = (id: string | null) => (id ? id.slice(0, 8) : '—');
const MONEDA_RE = /^[A-Z]{3}$/;
const TIPO_RE = /^\d{1,7}(\.\d{1,6})?$/;

/** Céntimos de divisa en texto → "1.234,56 USD" sin pasar por flotantes. */
function importeDivisa(centimos: string, moneda: string): string {
  return eurosCentimos(centimos).replace(/ €$/, ` ${moneda}`);
}

/** Diferencia con signo explícito (+ ganancia 7680, − pérdida 6680). */
function diferencia(centimos: string): string {
  return BigInt(centimos) > 0n
    ? `+${eurosCentimos(centimos)}`
    : eurosCentimos(centimos);
}

/**
 * Opción 3 · Fase 38: revaloración de los saldos bancarios en divisa al
 * cierre del mes. Tipos de cierre por moneda (divisa por 1 EUR), propuesta
 * en vivo y revaloración (5720 ↔ 7680/6680) con contra-asiento el día 1.
 * Quien prepara o recalcula no ve el botón de aprobar (segregación); la API
 * lo exige igualmente (403 SOD_CONFLICT). Aprobada, los tipos del mes quedan
 * bloqueados (FX_RATE_LOCKED).
 */
export function PanelRevaloracionDivisas({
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
  const [moneda, setMoneda] = useState('');
  const [tipo, setTipo] = useState('');
  const [fuente, setFuente] = useState('');
  const [corrigiendo, setCorrigiendo] = useState<TipoCierreDto | null>(null);
  const [anulando, setAnulando] = useState<RevaloracionDto | null>(null);
  const [motivo, setMotivo] = useState('');
  const puedePreparar = can('crear', 'revaloracion_divisas');
  const puedeAprobar = can('cambiarEstado', 'revaloracion_divisas');
  const puedeAnular = can('anular', 'revaloracion_divisas');
  const refrescar = () =>
    void qc.invalidateQueries({ queryKey: ['revaloracion-divisas'] });
  const limpiarTipo = () => {
    setMoneda('');
    setTipo('');
    setFuente('');
    setCorrigiendo(null);
  };
  const hecho = (texto: string) => {
    clave.current = nuevoUuid();
    toast(texto);
    limpiarTipo();
    setAnulando(null);
    setMotivo('');
    refrescar();
  };

  const tipos = useQuery({
    queryKey: ['revaloracion-divisas', 'tipos', ejercicio, mes],
    queryFn: () => revaloracionDivisasApi.tipos(ejercicio, mes),
    retry: false,
  });
  const propuesta = useQuery({
    queryKey: ['revaloracion-divisas', 'propuesta', ejercicio, mes],
    queryFn: () => revaloracionDivisasApi.propuesta(ejercicio, mes),
    retry: false,
  });
  const lista = useQuery({
    queryKey: ['revaloracion-divisas', 'lista', ejercicio, mes],
    queryFn: () => revaloracionDivisasApi.listar(ejercicio, mes),
    retry: false,
  });
  const fijar = useMutation({
    mutationFn: () =>
      revaloracionDivisasApi.fijarTipo(
        ejercicio,
        mes,
        moneda.trim().toUpperCase(),
        fuente.trim()
          ? { tipo: tipo.trim(), fuente: fuente.trim() }
          : { tipo: tipo.trim() },
        clave.current,
        corrigiendo?.version,
      ),
    onSuccess: (t) => hecho(`Tipo de cierre ${t.moneda} fijado`),
    onError: (e) => avisarError(e, refrescar),
  });
  const preparar = useMutation({
    mutationFn: () =>
      revaloracionDivisasApi.preparar(ejercicio, mes, clave.current),
    onSuccess: () => hecho('Revaloración de divisas preparada'),
    onError: (e) => avisarError(e, refrescar),
  });
  const accion = useMutation({
    mutationFn: (v: { r: RevaloracionDto; a: 'recalcular' | 'aprobar' }) =>
      revaloracionDivisasApi.accion(v.r.id, v.a, v.r.version, clave.current),
    onSuccess: (r) =>
      hecho(
        r.estado === 'aprobada'
          ? 'Contabilizada con contra-asiento el día 1'
          : 'Revaloración de divisas recalculada',
      ),
    onError: (e) => avisarError(e, refrescar),
  });
  const anular = useMutation({
    mutationFn: (r: RevaloracionDto) =>
      revaloracionDivisasApi.anular(
        r.id,
        motivo.trim(),
        r.version,
        clave.current,
      ),
    onSuccess: () => hecho('Revaloración de divisas anulada'),
    onError: (e) => avisarError(e, refrescar),
  });

  const p = propuesta.data;
  const viva = lista.data?.find((x) => x.estado !== 'anulada');
  const aprobada = viva?.estado === 'aprobada';
  const ocupado =
    fijar.isPending ||
    preparar.isPending ||
    accion.isPending ||
    anular.isPending;
  const esPreparador = !!viva && viva.preparadaPor === user?.id;
  const tipoValido =
    MONEDA_RE.test(moneda.trim().toUpperCase()) &&
    moneda.trim().toUpperCase() !== 'EUR' &&
    TIPO_RE.test(tipo.trim()) &&
    /[1-9]/.test(tipo.trim());
  const editarTipos = puedePreparar && abierto && !aprobada;
  const error = tipos.error ?? propuesta.error ?? lista.error;
  const lineas = viva ? viva.lineas : (p?.lineas ?? []);

  return (
    <section className={seccionCls} aria-label="Revaloración de divisas">
      <h2 className="font-semibold">
        Revaloración de saldos bancarios en divisa
      </h2>
      {error && <ErrorBanner message={error.message} />}

      <div className="space-y-2" data-testid="tipos-cierre">
        <h3 className="text-xs font-semibold uppercase text-gray-500">
          Tipos de cierre (divisa por 1 EUR)
        </h3>
        {tipos.data && tipos.data.length > 0 ? (
          <table className="w-full">
            <thead className="text-left text-xs text-gray-500">
              <tr>
                <th>Moneda</th>
                <th className="text-right">Tipo</th>
                <th>Fuente</th>
                <th>Actualizado</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {tipos.data.map((t) => (
                <tr key={t.id} className="border-t">
                  <td>{t.moneda}</td>
                  <td className="text-right font-mono">{t.tipo}</td>
                  <td>{t.fuente ?? '—'}</td>
                  <td>{formatDate(t.actualizadoEn.slice(0, 10))}</td>
                  <td className="text-right">
                    {editarTipos && (
                      <button
                        type="button"
                        className={btnGhostCls}
                        disabled={ocupado}
                        onClick={() => {
                          setCorrigiendo(t);
                          setMoneda(t.moneda);
                          setTipo(t.tipo);
                          setFuente(t.fuente ?? '');
                        }}
                      >
                        Corregir {t.moneda}
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : (
          <p className="text-gray-500">Sin tipos de cierre en este mes.</p>
        )}
        {aprobada && (
          <p className="text-xs text-gray-500">
            Tipos bloqueados: la revaloración del mes ya está aprobada.
          </p>
        )}
        {p && p.monedasSinTipo.length > 0 && (
          <p className="text-xs text-amber-700">
            Falta tipo de cierre para: {p.monedasSinTipo.join(', ')}
          </p>
        )}
        {editarTipos && (
          <form
            className="flex flex-wrap items-end gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              if (tipoValido) fijar.mutate();
            }}
          >
            <label className={labelCls}>
              Moneda
              <input
                aria-label="Moneda"
                className={fieldCls}
                value={moneda}
                maxLength={3}
                disabled={!!corrigiendo}
                onChange={(e) => setMoneda(e.target.value.toUpperCase())}
              />
            </label>
            <label className={labelCls}>
              Tipo
              <input
                aria-label="Tipo de cierre"
                className={fieldCls}
                value={tipo}
                placeholder="1.083450"
                onChange={(e) => setTipo(e.target.value)}
              />
            </label>
            <label className={labelCls}>
              Fuente
              <input
                aria-label="Fuente"
                className={fieldCls}
                value={fuente}
                maxLength={120}
                onChange={(e) => setFuente(e.target.value)}
              />
            </label>
            <button
              type="submit"
              className={btnPrimaryCls}
              disabled={!tipoValido || ocupado}
            >
              {corrigiendo ? 'Guardar corrección' : 'Fijar tipo'}
            </button>
            {corrigiendo && (
              <button
                type="button"
                className={btnGhostCls}
                onClick={limpiarTipo}
              >
                Cancelar
              </button>
            )}
          </form>
        )}
      </div>

      {lineas.length > 0 && (
        <table className="w-full" data-testid="lineas-revaloracion">
          <thead className="text-left text-xs text-gray-500">
            <tr>
              <th>Cuenta bancaria</th>
              <th className="text-right">Saldo divisa</th>
              <th className="text-right">Tipo</th>
              <th className="text-right">Histórico</th>
              <th className="text-right">Al cierre</th>
              <th className="text-right">Diferencia</th>
              <th>Cuenta</th>
            </tr>
          </thead>
          <tbody>
            {lineas.map((l) => (
              <tr key={l.posicion} className="border-t">
                <td>{l.nombre}</td>
                <td className="text-right font-mono">
                  {importeDivisa(l.saldoDivisaCentimos, l.moneda)}
                </td>
                <td className="text-right font-mono">{l.tipo}</td>
                <td className="text-right font-mono">
                  {eurosCentimos(l.contravalorHistoricoCentimos)}
                </td>
                <td className="text-right font-mono">
                  {eurosCentimos(l.contravalorCierreCentimos)}
                </td>
                <td className="text-right font-mono">
                  {diferencia(l.diferenciaCentimos)}
                </td>
                <td>5720 / {l.cuenta}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}

      {viva ? (
        <div
          className="space-y-2 rounded border p-2"
          data-testid="revaloracion"
        >
          <div className="flex flex-wrap items-center gap-2">
            <span
              className={`rounded px-2 py-0.5 text-xs ${ESTADO[viva.estado]}`}
            >
              {viva.estado}
            </span>
            <span>
              Ganancias {eurosCentimos(viva.gananciasCentimos)} · pérdidas{' '}
              {eurosCentimos(viva.perdidasCentimos)} · neto{' '}
              <span className="font-mono">{diferencia(viva.netoCentimos)}</span>
            </span>
            <span className="text-xs text-gray-500">
              Corte {formatDate(viva.fechaCorte)} · contra-asiento{' '}
              {formatDate(viva.fechaReversion)}
            </span>
            {aprobada && (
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
                  Recalcular revaloración
                </button>
              )}
              {puedeAprobar && !esPreparador && (
                <button
                  type="button"
                  className={btnPrimaryCls}
                  disabled={ocupado}
                  onClick={() => accion.mutate({ r: viva, a: 'aprobar' })}
                >
                  Aprobar revaloración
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
                  Anular revaloración
                </button>
              )}
            </div>
          )}
        </div>
      ) : p && puedePreparar && abierto ? (
        <div className="flex flex-wrap items-center gap-2">
          <span>
            Propuesta: ganancias {eurosCentimos(p.gananciasCentimos)} · pérdidas{' '}
            {eurosCentimos(p.perdidasCentimos)} · neto{' '}
            <span className="font-mono">{diferencia(p.netoCentimos)}</span>
          </span>
          <button
            type="button"
            className={btnPrimaryCls}
            disabled={
              ocupado || p.lineas.length === 0 || p.monedasSinTipo.length > 0
            }
            onClick={() => preparar.mutate()}
          >
            Preparar revaloración
          </button>
        </div>
      ) : (
        <p className="text-gray-500">
          {abierto
            ? 'Sin revaloración de divisas en este mes.'
            : 'Mes cerrado: sin cambios.'}
        </p>
      )}

      <Modal
        open={!!anulando}
        title="Anular revaloración de divisas"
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
