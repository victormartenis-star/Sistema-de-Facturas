'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useRef, useState } from 'react';
import {
  CRITERIOS_REPARTO,
  CRITERIO_REPARTO_LABELS,
  ESTADO_PRESUPUESTO_LABELS,
  type CicloRepartoDto,
  type CriterioReparto,
  type EstadoPresupuesto,
  type SegmentoRepartoDto,
} from '@erp/shared';
import { controlAnaliticoApi, formatEur, projectsApi } from '@/lib/api';
import { nuevoUuid } from '@/lib/api-error';
import { usePermisos } from '@/lib/permisos';
import { useAvisarError, useToast } from '@/components/toast';
import {
  ErrorBanner,
  TableSkeleton,
  btnGhostCls,
  btnPrimaryCls,
  fieldCls,
  inputCls,
  labelCls,
  selectCls,
} from '@/components/ui';

/** Mutación con guarda de envío único e Idempotency-Key estable entre reintentos. */
function useEnvio<A, T>(
  fn: (args: A, clave: string) => Promise<T>,
  ok: (r: T) => void,
) {
  const clave = useRef(nuevoUuid());
  const qc = useQueryClient();
  const refrescar = () =>
    void qc.invalidateQueries({ queryKey: ['control-analitico'] });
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

/* ─────────────────────── segmentos de reparto ─────────────────────── */

interface ReceptorBorrador {
  tipo: 'obra' | 'centro';
  id: string;
  peso: string;
}
interface SegmentoBorrador {
  nombre: string;
  criterio: CriterioReparto;
  emisores: string[];
  receptores: ReceptorBorrador[];
}

const aBorrador = (s: SegmentoRepartoDto): SegmentoBorrador => ({
  nombre: s.nombre,
  criterio: s.criterio,
  emisores: s.emisores.map((e) => e.centroId),
  receptores: s.receptores.map((r) => ({
    tipo: r.tipo,
    id: r.id,
    peso: r.pesoPct === null ? '' : String(r.pesoPct),
  })),
});

function ResumenSegmento({
  titulo,
  criterio,
  emisores,
  receptores,
}: {
  titulo: string;
  criterio: CriterioReparto;
  emisores: { codigo: string }[];
  receptores: { tipo: string; codigo: string; pesoPct: number | null }[];
}) {
  return (
    <li className="px-3 py-2 text-sm">
      <span className="font-medium">{titulo}</span>{' '}
      <span className="text-xs text-gray-500">
        {CRITERIO_REPARTO_LABELS[criterio]}
      </span>
      <span className="block text-xs text-gray-600">
        {emisores.map((e) => e.codigo).join(', ')} →{' '}
        {receptores
          .map(
            (r) =>
              `${r.tipo === 'obra' ? 'obra' : 'centro'} ${r.codigo}${r.pesoPct ? ` (${r.pesoPct} %)` : ''}`,
          )
          .join(', ')}
      </span>
    </li>
  );
}

/**
 * Segmentos de un ciclo de reparto (Fase 19): el ciclo es el segmento 1; los
 * siguientes se ejecutan en orden y reparten lo que reciben de los
 * anteriores. Solo admin y gerente editan (`If-Match` con la versión).
 */
export function SegmentosReparto({ gestiona }: { gestiona: boolean }) {
  const { can } = usePermisos();
  const toast = useToast();
  const [cicloId, setCicloId] = useState('');
  const [borrador, setBorrador] = useState<SegmentoBorrador[] | null>(null);
  // Ciclo recíproco (Fase 24): método iterativo con máximo de iteraciones.
  const [reciproco, setReciproco] = useState(false);
  const [maxIter, setMaxIter] = useState('200');
  const ciclos = useQuery({
    queryKey: ['control-analitico', 'ciclos'],
    queryFn: controlAnaliticoApi.ciclos,
  });
  const centros = useQuery({
    queryKey: ['control-analitico', 'centros'],
    queryFn: controlAnaliticoApi.centros,
  });
  const obras = useQuery({
    queryKey: ['projects', '', ''],
    queryFn: () => projectsApi.list('', ''),
    enabled: borrador !== null,
  });
  const ciclo: CicloRepartoDto | undefined =
    ciclos.data?.find((c) => c.id === cicloId) ?? ciclos.data?.[0];
  const guardar = useEnvio(
    (
      b: {
        c: CicloRepartoDto;
        segs: SegmentoBorrador[];
        reciproco: boolean;
        maxIteraciones: number;
      },
      clave,
    ) =>
      controlAnaliticoApi.definirSegmentos(
        b.c.id,
        {
          ...(b.reciproco && {
            reciproco: true,
            maxIteraciones: b.maxIteraciones,
          }),
          segmentos: b.segs.map((s) => ({
            nombre: s.nombre.trim(),
            criterio: s.criterio,
            emisores: s.emisores,
            receptores: s.receptores.map((r) => ({
              projectId: r.tipo === 'obra' ? r.id : null,
              costCenterId: r.tipo === 'centro' ? r.id : null,
              pesoPct: s.criterio === 'porcentaje' ? aNumero(r.peso) : null,
            })),
          })),
        },
        b.c.version,
        clave,
      ),
    (c) => {
      toast(
        c.segmentos?.length
          ? `Ciclo ${c.codigo}: ${c.segmentos.length + 1} segmentos${c.reciproco ? ' (recíproco)' : ''}`
          : `Ciclo ${c.codigo}: vuelve a ser simple`,
      );
      setBorrador(null);
    },
  );

  if (ciclos.isLoading) return <TableSkeleton />;
  if (ciclos.isError) {
    return <ErrorBanner message={(ciclos.error as Error).message} />;
  }
  if (!ciclo) {
    return (
      <p className="rounded-xl border bg-white p-3 text-sm text-gray-500">
        Crea antes un ciclo de reparto: será el segmento 1.
      </p>
    );
  }
  const listaCentros = (centros.data ?? []).filter((c) => c.activo);
  const cambiar = (i: number, p: Partial<SegmentoBorrador>) =>
    setBorrador((b) => b && b.map((s, j) => (j === i ? { ...s, ...p } : s)));

  return (
    <section className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <select
          className={selectCls}
          value={ciclo.id}
          aria-label="Ciclo"
          onChange={(e) => {
            setCicloId(e.target.value);
            setBorrador(null);
          }}
        >
          {ciclos.data!.map((c) => (
            <option key={c.id} value={c.id}>
              {c.codigo} · {c.nombre}
            </option>
          ))}
        </select>
        {gestiona && borrador === null && (
          <button
            type="button"
            className={btnGhostCls}
            onClick={() => {
              setBorrador((ciclo.segmentos ?? []).map(aBorrador));
              setReciproco(ciclo.reciproco === true);
              setMaxIter(String(ciclo.maxIteraciones ?? 200));
            }}
          >
            Editar segmentos
          </button>
        )}
        {ciclo.reciproco && (
          <span className="rounded-full bg-violet-100 px-2 py-0.5 text-xs font-medium text-violet-700">
            Recíproco · máx. {ciclo.maxIteraciones} iteraciones
          </span>
        )}
      </div>
      <ul className="divide-y rounded-xl border bg-white shadow-sm">
        <ResumenSegmento
          titulo={`1 · ${ciclo.nombre} (el propio ciclo)`}
          criterio={ciclo.criterio}
          emisores={ciclo.emisores}
          receptores={ciclo.receptores}
        />
        {(ciclo.segmentos ?? []).map((s) => (
          <ResumenSegmento
            key={s.seq}
            titulo={`${s.seq} · ${s.nombre}`}
            criterio={s.criterio}
            emisores={s.emisores}
            receptores={s.receptores}
          />
        ))}
      </ul>
      {borrador !== null && (
        <form
          className="space-y-3"
          onSubmit={(e) => {
            e.preventDefault();
            if (can('editar', 'control_analitico')) {
              guardar.enviar({
                c: ciclo,
                segs: borrador,
                reciproco,
                maxIteraciones: Math.min(
                  1000,
                  Math.max(1, Math.trunc(Number(maxIter)) || 200),
                ),
              });
            }
          }}
        >
          <div className="flex flex-wrap items-center gap-3 rounded-xl border bg-white p-3 text-sm shadow-sm">
            <label className="flex items-center gap-2">
              <input
                type="checkbox"
                checked={reciproco}
                onChange={(e) => setReciproco(e.target.checked)}
              />
              Ciclo recíproco (los segmentos se reparten entre sí; método
              iterativo hasta converger al céntimo)
            </label>
            {reciproco && (
              <label className="flex items-center gap-1 text-xs text-gray-600">
                Máx. iteraciones
                <input
                  type="number"
                  min={1}
                  max={1000}
                  className={`${inputCls} w-24`}
                  value={maxIter}
                  onChange={(e) => setMaxIter(e.target.value)}
                />
              </label>
            )}
          </div>
          {borrador.map((s, i) => (
            <div
              key={i}
              className="grid gap-2 rounded-xl border bg-white p-3 shadow-sm sm:grid-cols-2"
            >
              <div>
                <label className={labelCls}>Segmento {i + 2}</label>
                <input
                  className={fieldCls}
                  value={s.nombre}
                  required
                  maxLength={160}
                  onChange={(e) => cambiar(i, { nombre: e.target.value })}
                />
              </div>
              <div>
                <label className={labelCls}>Criterio</label>
                <select
                  className={fieldCls}
                  value={s.criterio}
                  onChange={(e) =>
                    cambiar(i, { criterio: e.target.value as CriterioReparto })
                  }
                >
                  {CRITERIOS_REPARTO.map((c) => (
                    <option key={c} value={c}>
                      {CRITERIO_REPARTO_LABELS[c]}
                    </option>
                  ))}
                </select>
              </div>
              <fieldset className="sm:col-span-2">
                <legend className={labelCls}>Centros emisores</legend>
                <div className="flex flex-wrap gap-3 text-sm">
                  {listaCentros.map((c) => (
                    <label key={c.id} className="flex items-center gap-1">
                      <input
                        type="checkbox"
                        checked={s.emisores.includes(c.id)}
                        onChange={(e) =>
                          cambiar(i, {
                            emisores: e.target.checked
                              ? [...s.emisores, c.id]
                              : s.emisores.filter((x) => x !== c.id),
                          })
                        }
                      />
                      {c.codigo}
                    </label>
                  ))}
                </div>
              </fieldset>
              <div className="space-y-2 sm:col-span-2">
                <span className={labelCls}>Receptores</span>
                {s.receptores.map((r, k) => (
                  <div key={k} className="flex flex-wrap gap-2">
                    <select
                      className={selectCls}
                      value={r.tipo}
                      onChange={(e) =>
                        cambiar(i, {
                          receptores: s.receptores.map((x, j) =>
                            j === k
                              ? {
                                  ...x,
                                  tipo: e.target.value as 'obra' | 'centro',
                                  id: '',
                                }
                              : x,
                          ),
                        })
                      }
                    >
                      <option value="obra">Obra</option>
                      <option value="centro">Centro</option>
                    </select>
                    <select
                      className={selectCls}
                      value={r.id}
                      required
                      onChange={(e) =>
                        cambiar(i, {
                          receptores: s.receptores.map((x, j) =>
                            j === k ? { ...x, id: e.target.value } : x,
                          ),
                        })
                      }
                    >
                      <option value="">Selecciona</option>
                      {r.tipo === 'obra'
                        ? (obras.data ?? []).map((o) => (
                            <option key={o.id} value={o.id}>
                              {o.code} · {o.name}
                            </option>
                          ))
                        : listaCentros.map((c) => (
                            <option key={c.id} value={c.id}>
                              {c.codigo} · {c.nombre}
                            </option>
                          ))}
                    </select>
                    {s.criterio === 'porcentaje' && (
                      <input
                        className={`${inputCls} w-24`}
                        inputMode="decimal"
                        placeholder="%"
                        required
                        value={r.peso}
                        onChange={(e) =>
                          cambiar(i, {
                            receptores: s.receptores.map((x, j) =>
                              j === k ? { ...x, peso: e.target.value } : x,
                            ),
                          })
                        }
                      />
                    )}
                    <button
                      type="button"
                      className="text-xs text-red-700 hover:underline"
                      onClick={() =>
                        cambiar(i, {
                          receptores: s.receptores.filter((_, j) => j !== k),
                        })
                      }
                    >
                      Quitar
                    </button>
                  </div>
                ))}
                <div className="flex gap-3">
                  <button
                    type="button"
                    className="text-xs text-gray-700 hover:underline"
                    onClick={() =>
                      cambiar(i, {
                        receptores: [
                          ...s.receptores,
                          { tipo: 'obra', id: '', peso: '' },
                        ],
                      })
                    }
                  >
                    Añadir receptor
                  </button>
                  <button
                    type="button"
                    className="text-xs text-red-700 hover:underline"
                    onClick={() =>
                      setBorrador((b) => b && b.filter((_, j) => j !== i))
                    }
                  >
                    Quitar segmento
                  </button>
                </div>
              </div>
            </div>
          ))}
          <div className="flex flex-wrap justify-between gap-2">
            <button
              type="button"
              className={btnGhostCls}
              disabled={borrador.length >= 20}
              onClick={() =>
                setBorrador((b) => [
                  ...(b ?? []),
                  {
                    nombre: '',
                    criterio: 'porcentaje',
                    emisores: [],
                    receptores: [],
                  },
                ])
              }
            >
              Añadir segmento
            </button>
            <span className="flex gap-2">
              <button
                type="button"
                className={btnGhostCls}
                onClick={() => setBorrador(null)}
              >
                Cancelar
              </button>
              <button
                type="submit"
                className={btnPrimaryCls}
                disabled={guardar.pendiente}
              >
                {guardar.pendiente ? 'Guardando…' : 'Guardar segmentos'}
              </button>
            </span>
          </div>
        </form>
      )}
    </section>
  );
}

/* ─────────────────── presupuesto por centro de coste ─────────────────── */

const ESTILO_ESTADO: Record<EstadoPresupuesto, string> = {
  sin_presupuesto: 'bg-gray-100 text-gray-600',
  dentro: 'bg-emerald-100 text-emerald-700',
  alerta: 'bg-amber-100 text-amber-700',
  excedido: 'bg-red-100 text-red-700',
};

/**
 * Presupuesto por centro (anual = mes 0 y mensual) frente a real, con
 * desviación y semáforo. Admin y gerente cargan importes; el resto consulta.
 */
export function PresupuestoCentros({ gestiona }: { gestiona: boolean }) {
  const { can } = usePermisos();
  const toast = useToast();
  const [ejercicio, setEjercicio] = useState(new Date().getFullYear());
  const [mesHasta, setMesHasta] = useState(12);
  const [f, setF] = useState({ centroId: '', mes: '0', importe: '' });
  const control = useQuery({
    queryKey: ['control-analitico', 'presupuesto', ejercicio, mesHasta],
    queryFn: () => controlAnaliticoApi.controlPresupuesto(ejercicio, mesHasta),
    retry: false,
  });
  const cargados = useQuery({
    queryKey: ['control-analitico', 'presupuestos', ejercicio],
    queryFn: () => controlAnaliticoApi.presupuestos(ejercicio),
  });
  const centros = useQuery({
    queryKey: ['control-analitico', 'centros'],
    queryFn: controlAnaliticoApi.centros,
  });
  const guardar = useEnvio(
    (_: null, clave) => {
      const importe = aNumero(f.importe) ?? 0;
      const mes = Number(f.mes);
      const existente = (cargados.data ?? []).find(
        (p) => p.centroId === f.centroId && p.mes === mes,
      );
      return existente
        ? controlAnaliticoApi.actualizarPresupuesto(
            existente.id,
            importe,
            existente.version,
          )
        : controlAnaliticoApi.crearPresupuesto(
            { centroId: f.centroId, ejercicio, mes, importe },
            clave,
          );
    },
    () => {
      toast('Presupuesto guardado');
      setF({ ...f, importe: '' });
    },
  );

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
      {d && (
        <div className="overflow-x-auto rounded-xl border bg-white shadow-sm">
          <table className="w-full text-sm">
            <thead className="bg-gray-50 text-xs uppercase text-gray-500">
              <tr>
                <th className="px-3 py-2 text-left">Centro</th>
                <th className="px-3 py-2 text-right">Presupuesto anual</th>
                <th className="px-3 py-2 text-right">Presupuesto periodo</th>
                <th className="px-3 py-2 text-right">Real</th>
                <th className="px-3 py-2 text-right">Desviación</th>
                <th className="px-3 py-2 text-right">Consumo</th>
                <th className="px-3 py-2 text-left">Estado</th>
              </tr>
            </thead>
            <tbody className="divide-y">
              {d.centros.map((c) => (
                <tr key={c.centroId}>
                  <td className="px-3 py-2">
                    {c.codigo} · {c.nombre}
                    {c.descuadreAnual !== 0 && (
                      <span className="block text-xs text-amber-700">
                        Los meses no cuadran con el anual (
                        {formatEur(c.descuadreAnual)})
                      </span>
                    )}
                  </td>
                  <td className="px-3 py-2 text-right tabular-nums">
                    {formatEur(c.presupuestoAnual)}
                  </td>
                  <td className="px-3 py-2 text-right tabular-nums">
                    {formatEur(c.presupuesto)}
                  </td>
                  <td className="px-3 py-2 text-right tabular-nums">
                    {formatEur(c.real)}
                  </td>
                  <td
                    className={`px-3 py-2 text-right tabular-nums ${c.desviacion > 0 ? 'text-red-700' : ''}`}
                  >
                    {formatEur(c.desviacion)}
                  </td>
                  <td className="px-3 py-2 text-right tabular-nums">
                    {c.consumoPct === null ? '—' : `${c.consumoPct} %`}
                  </td>
                  <td className="px-3 py-2">
                    <span
                      className={`rounded-full px-2 py-0.5 text-xs font-medium ${ESTILO_ESTADO[c.estado]}`}
                    >
                      {ESTADO_PRESUPUESTO_LABELS[c.estado]}
                    </span>
                  </td>
                </tr>
              ))}
              {d.centros.length === 0 && (
                <tr>
                  <td colSpan={7} className="px-3 py-3 text-gray-500">
                    Sin presupuesto ni coste en el ejercicio.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      )}
      {gestiona && (
        <form
          className="grid gap-3 rounded-xl border bg-white p-3 shadow-sm sm:grid-cols-4"
          onSubmit={(e) => {
            e.preventDefault();
            if (can('editar', 'control_analitico')) guardar.enviar(null);
          }}
        >
          <div>
            <label className={labelCls} htmlFor="pc-centro">
              Centro
            </label>
            <select
              id="pc-centro"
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
            <label className={labelCls} htmlFor="pc-mes">
              Periodo
            </label>
            <select
              id="pc-mes"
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
            <label className={labelCls} htmlFor="pc-importe">
              Importe
            </label>
            <input
              id="pc-importe"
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
              disabled={guardar.pendiente}
            >
              {guardar.pendiente ? 'Guardando…' : 'Guardar importe'}
            </button>
          </div>
        </form>
      )}
    </section>
  );
}
