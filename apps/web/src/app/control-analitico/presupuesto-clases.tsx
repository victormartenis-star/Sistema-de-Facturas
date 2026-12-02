'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useRef, useState } from 'react';
import { ESTADO_PRESUPUESTO_LABELS, type EstadoPresupuesto } from '@erp/shared';
import { controlAnaliticoApi, formatEur } from '@/lib/api';
import { nuevoUuid } from '@/lib/api-error';
import { usePermisos } from '@/lib/permisos';
import { useAvisarError, useToast } from '@/components/toast';
import {
  ErrorBanner,
  TableSkeleton,
  btnPrimaryCls,
  fieldCls,
  inputCls,
  labelCls,
  selectCls,
} from '@/components/ui';

const ESTILO_ESTADO: Record<EstadoPresupuesto, string> = {
  sin_presupuesto: 'bg-gray-100 text-gray-600',
  dentro: 'bg-emerald-100 text-emerald-700',
  alerta: 'bg-amber-100 text-amber-700',
  excedido: 'bg-red-100 text-red-700',
};

/** `"1.234,5"` → 1234.5; vacío o inválido → null. */
function aNumero(texto: string): number | null {
  const limpio = texto.trim();
  const t = limpio.includes(',')
    ? limpio.replace(/\./g, '').replace(',', '.')
    : limpio;
  if (!t) return null;
  const n = Number(t);
  return Number.isFinite(n) ? n : null;
}

/**
 * Presupuesto por centro y clase de coste (Fase 24): desglose del
 * presupuesto del centro por prefijo de cuenta de gasto (6, 62, 621…),
 * frente al real del mayor analítico y al presupuesto general del centro.
 * Admin y gerente cargan importes (permiso comprobado antes de enviar); el
 * resto consulta. Guarda de envío único, Idempotency-Key estable entre
 * reintentos e If-Match solo con versión entera positiva.
 */
export function PresupuestoClases({ gestiona }: { gestiona: boolean }) {
  const { can } = usePermisos();
  const toast = useToast();
  const qc = useQueryClient();
  const avisarError = useAvisarError();
  const clave = useRef(nuevoUuid());
  const [ejercicio, setEjercicio] = useState(new Date().getFullYear());
  const [mesHasta, setMesHasta] = useState(12);
  const [f, setF] = useState({
    centroId: '',
    clase: '',
    mes: '0',
    importe: '',
  });
  const control = useQuery({
    queryKey: ['control-analitico', 'clases', ejercicio, mesHasta],
    queryFn: () =>
      controlAnaliticoApi.controlPresupuestoClases(ejercicio, mesHasta),
    retry: false,
  });
  const cargados = useQuery({
    queryKey: ['control-analitico', 'presupuestos-clase', ejercicio],
    queryFn: () => controlAnaliticoApi.presupuestosClase(ejercicio),
    enabled: gestiona,
  });
  const centros = useQuery({
    queryKey: ['control-analitico', 'centros'],
    queryFn: controlAnaliticoApi.centros,
    enabled: gestiona,
  });
  const refrescar = () =>
    void qc.invalidateQueries({ queryKey: ['control-analitico'] });
  const guardar = useMutation({
    mutationFn: () => {
      const importe = aNumero(f.importe) ?? 0;
      const mes = Number(f.mes);
      const clase = f.clase.trim();
      const existente = (cargados.data ?? []).find(
        (p) => p.centroId === f.centroId && p.clase === clase && p.mes === mes,
      );
      return existente
        ? controlAnaliticoApi.actualizarPresupuestoClase(
            existente.id,
            importe,
            existente.version,
          )
        : controlAnaliticoApi.crearPresupuestoClase(
            { centroId: f.centroId, clase, ejercicio, mes, importe },
            clave.current,
          );
    },
    onSuccess: () => {
      clave.current = nuevoUuid();
      toast('Presupuesto por clase guardado');
      setF({ ...f, importe: '' });
      refrescar();
    },
    onError: (err) => avisarError(err, refrescar),
  });

  const d = control.data;
  return (
    <section className="space-y-4">
      <div className="flex flex-wrap items-center gap-3 text-xs text-gray-600">
        <label className="flex items-center gap-1">
          Ejercicio
          <input
            type="number"
            className={`${inputCls} w-24`}
            value={ejercicio}
            min={2000}
            max={2100}
            onChange={(e) => setEjercicio(Number(e.target.value))}
          />
        </label>
        <label className="flex items-center gap-1">
          Hasta el mes
          <select
            className={selectCls}
            value={mesHasta}
            onChange={(e) => setMesHasta(Number(e.target.value))}
          >
            {Array.from({ length: 12 }, (_, i) => (
              <option key={i + 1} value={i + 1}>
                {i + 1}
              </option>
            ))}
          </select>
        </label>
      </div>
      {control.isLoading && <TableSkeleton />}
      {control.isError && (
        <ErrorBanner message={(control.error as Error).message} />
      )}
      {d && d.centros.length === 0 && (
        <p className="rounded-xl border bg-white p-3 text-sm text-gray-500">
          Ningún centro tiene presupuesto por clase de coste en el ejercicio.
        </p>
      )}
      {d?.centros.map((c) => (
        <div
          key={c.centroId}
          className="overflow-x-auto rounded-xl border bg-white shadow-sm"
        >
          <div className="flex flex-wrap items-baseline justify-between gap-2 border-b px-3 py-2">
            <p className="text-sm font-semibold">
              {c.codigo} · {c.nombre}
            </p>
            <p className="text-xs text-gray-600">
              {c.presupuestoCentro === null
                ? 'Sin presupuesto general del centro'
                : `General del centro ${formatEur(c.presupuestoCentro)} · sin desglosar ${formatEur(c.diferenciaConCentro ?? 0)}`}
            </p>
          </div>
          <table className="w-full text-sm">
            <thead className="bg-gray-50 text-xs uppercase text-gray-500">
              <tr>
                <th className="px-3 py-2 text-left">Clase</th>
                <th className="px-3 py-2 text-right">Anual</th>
                <th className="px-3 py-2 text-right">Periodo</th>
                <th className="px-3 py-2 text-right">Real</th>
                <th className="px-3 py-2 text-right">Desviación</th>
                <th className="px-3 py-2 text-right">Consumo</th>
                <th className="px-3 py-2 text-left">Estado</th>
              </tr>
            </thead>
            <tbody className="divide-y">
              {c.clases.map((k) => (
                <tr key={k.clase}>
                  <td className="px-3 py-2 font-mono">
                    {k.clase}
                    {k.cuentas.length > 0 && (
                      <span className="block font-sans text-xs text-gray-500">
                        {k.cuentas.join(', ')}
                      </span>
                    )}
                    {k.descuadreAnual !== 0 && (
                      <span className="block font-sans text-xs text-amber-700">
                        Los meses no cuadran con el anual (
                        {formatEur(k.descuadreAnual)})
                      </span>
                    )}
                  </td>
                  <td className="px-3 py-2 text-right tabular-nums">
                    {formatEur(k.presupuestoAnual)}
                  </td>
                  <td className="px-3 py-2 text-right tabular-nums">
                    {formatEur(k.presupuesto)}
                  </td>
                  <td className="px-3 py-2 text-right tabular-nums">
                    {formatEur(k.real)}
                  </td>
                  <td
                    className={`px-3 py-2 text-right tabular-nums ${k.desviacion > 0 ? 'text-red-700' : ''}`}
                  >
                    {formatEur(k.desviacion)}
                  </td>
                  <td className="px-3 py-2 text-right tabular-nums">
                    {k.consumoPct === null ? '—' : `${k.consumoPct} %`}
                  </td>
                  <td className="px-3 py-2">
                    <span
                      className={`rounded-full px-2 py-0.5 text-xs font-medium ${ESTILO_ESTADO[k.estado]}`}
                    >
                      {ESTADO_PRESUPUESTO_LABELS[k.estado]}
                    </span>
                  </td>
                </tr>
              ))}
              {c.sinClase.real !== 0 && (
                <tr className="text-gray-600">
                  <td className="px-3 py-2">
                    Sin clase
                    <span className="block text-xs">
                      {c.sinClase.cuentas.join(', ')}
                    </span>
                  </td>
                  <td colSpan={2} />
                  <td className="px-3 py-2 text-right tabular-nums">
                    {formatEur(c.sinClase.real)}
                  </td>
                  <td colSpan={3} />
                </tr>
              )}
              <tr className="bg-gray-50 font-medium">
                <td className="px-3 py-2">Total</td>
                <td className="px-3 py-2 text-right tabular-nums">
                  {formatEur(c.totales.presupuestoAnual)}
                </td>
                <td className="px-3 py-2 text-right tabular-nums">
                  {formatEur(c.totales.presupuesto)}
                </td>
                <td className="px-3 py-2 text-right tabular-nums">
                  {formatEur(c.totales.real)}
                </td>
                <td className="px-3 py-2 text-right tabular-nums">
                  {formatEur(c.totales.desviacion)}
                </td>
                <td className="px-3 py-2 text-right tabular-nums">
                  {c.totales.consumoPct === null
                    ? '—'
                    : `${c.totales.consumoPct} %`}
                </td>
                <td className="px-3 py-2">
                  <span
                    className={`rounded-full px-2 py-0.5 text-xs font-medium ${ESTILO_ESTADO[c.totales.estado]}`}
                  >
                    {ESTADO_PRESUPUESTO_LABELS[c.totales.estado]}
                  </span>
                </td>
              </tr>
            </tbody>
          </table>
        </div>
      ))}
      {gestiona && (
        <form
          className="grid gap-3 rounded-xl border bg-white p-3 shadow-sm sm:grid-cols-5"
          onSubmit={(e) => {
            e.preventDefault();
            if (guardar.isPending || !can('editar', 'control_analitico')) {
              return;
            }
            guardar.mutate();
          }}
        >
          <div>
            <label className={labelCls} htmlFor="pk-centro">
              Centro
            </label>
            <select
              id="pk-centro"
              className={fieldCls}
              required
              value={f.centroId}
              onChange={(e) => setF({ ...f, centroId: e.target.value })}
            >
              <option value="">Selecciona</option>
              {(centros.data ?? []).map((c) => (
                <option key={c.id} value={c.id}>
                  {c.codigo} · {c.nombre}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className={labelCls} htmlFor="pk-clase">
              Clase de coste
            </label>
            <input
              id="pk-clase"
              className={fieldCls}
              required
              placeholder="62, 621…"
              pattern="6[0-9]{0,9}"
              maxLength={10}
              value={f.clase}
              onChange={(e) => setF({ ...f, clase: e.target.value })}
            />
          </div>
          <div>
            <label className={labelCls} htmlFor="pk-mes">
              Periodo
            </label>
            <select
              id="pk-mes"
              className={fieldCls}
              value={f.mes}
              onChange={(e) => setF({ ...f, mes: e.target.value })}
            >
              <option value="0">Anual</option>
              {Array.from({ length: 12 }, (_, i) => (
                <option key={i + 1} value={String(i + 1)}>
                  Mes {i + 1}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className={labelCls} htmlFor="pk-importe">
              Importe
            </label>
            <input
              id="pk-importe"
              className={fieldCls}
              inputMode="decimal"
              required
              value={f.importe}
              onChange={(e) => setF({ ...f, importe: e.target.value })}
            />
          </div>
          <div className="flex items-end">
            <button
              type="submit"
              className={btnPrimaryCls}
              disabled={guardar.isPending}
            >
              {guardar.isPending ? 'Guardando…' : 'Guardar importe'}
            </button>
          </div>
        </form>
      )}
    </section>
  );
}
