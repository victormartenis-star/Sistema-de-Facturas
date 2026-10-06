'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import {
  MANT_CONTRATO_ESTADO_LABELS,
  MANT_CONTRATO_MODALIDAD_LABELS,
  MANT_CONTRATO_MODALIDADES,
  MANT_CUOTA_ESTADO_LABELS,
  addMonths,
  todayIso,
  type MantContratoDto,
  type MantContratoModalidad,
  type MantVigencia,
} from '@erp/shared';
import { mantenimientoApi } from '@/lib/api';
import { useToast } from '@/components/toast';
import { IconEuro } from '@/components/icons';
import {
  EmptyState,
  ErrorBanner,
  PageHeader,
  TableSkeleton,
  btnGhostCls,
  btnPrimaryCls,
  fieldCls,
  labelCls,
  selectCls,
} from '@/components/ui';

const errText = (e: unknown) =>
  e instanceof Error ? e.message : 'Error inesperado';
const eur = (n: number) =>
  n.toLocaleString('es-ES', { style: 'currency', currency: 'EUR' });

const VIGENCIA: Record<MantVigencia, { label: string; cls: string }> = {
  vigente: { label: 'Vigente', cls: 'text-emerald-700' },
  por_vencer: { label: 'Vence pronto', cls: 'text-amber-700' },
  se_renueva: { label: 'Se renueva', cls: 'text-sky-700' },
  vencido: { label: 'Vencido', cls: 'text-red-700' },
};

function ContratoForm() {
  const qc = useQueryClient();
  const toast = useToast();
  const edificios = useQuery({
    queryKey: ['mant-edificios', ''],
    queryFn: () => mantenimientoApi.edificios(),
  });
  const hoy = todayIso();
  const [edificioId, setEdificioId] = useState('');
  const [codigo, setCodigo] = useState('');
  const [modalidad, setModalidad] = useState<MantContratoModalidad>('piloto');
  const [fechaInicio, setFechaInicio] = useState(hoy);
  const [meses, setMeses] = useState('12');
  const [cuota, setCuota] = useState('');
  const [horas, setHoras] = useState('8');
  const [precioExtra, setPrecioExtra] = useState('35');

  const mutation = useMutation({
    mutationFn: () =>
      mantenimientoApi.createContrato({
        edificioId,
        codigo,
        modalidad,
        fechaInicio,
        fechaFin: addMonths(fechaInicio, Number(meses)),
        renovacionAutomatica: modalidad === 'anual',
        permanenciaMeses: modalidad === 'anual' ? 12 : 0,
        cuotaMensual: Number(cuota.replace(',', '.')),
        horasIncluidasMes: Number(horas.replace(',', '.')),
        precioHoraExtra: Number(precioExtra.replace(',', '.')),
      }),
    onSuccess: () => {
      toast('Contrato creado en borrador');
      setCodigo('');
      setCuota('');
      qc.invalidateQueries({ queryKey: ['mant-contratos'] });
    },
    onError: (e) => toast(errText(e), 'error'),
  });

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        if (edificioId && codigo.trim() && cuota.trim()) mutation.mutate();
      }}
      className="grid grid-cols-2 gap-3 sm:grid-cols-4"
    >
      <div className="col-span-2">
        <label className={labelCls}>Edificio</label>
        <select
          className={`${selectCls} w-full`}
          value={edificioId}
          onChange={(e) => setEdificioId(e.target.value)}
          required
        >
          <option value="">Elige edificio…</option>
          {(edificios.data ?? []).map((e) => (
            <option key={e.id} value={e.id}>
              {e.codigo} · {e.nombre}
            </option>
          ))}
        </select>
      </div>
      <div>
        <label className={labelCls}>Código</label>
        <input
          className={fieldCls}
          placeholder="MC-2026-01"
          value={codigo}
          onChange={(e) => setCodigo(e.target.value)}
          required
        />
      </div>
      <div>
        <label className={labelCls}>Modalidad</label>
        <select
          className={`${selectCls} w-full`}
          value={modalidad}
          onChange={(e) =>
            setModalidad(e.target.value as MantContratoModalidad)
          }
        >
          {MANT_CONTRATO_MODALIDADES.map((m) => (
            <option key={m} value={m}>
              {MANT_CONTRATO_MODALIDAD_LABELS[m]}
            </option>
          ))}
        </select>
      </div>
      <div>
        <label className={labelCls}>Inicio</label>
        <input
          className={fieldCls}
          type="date"
          value={fechaInicio}
          onChange={(e) => setFechaInicio(e.target.value)}
        />
      </div>
      <div>
        <label className={labelCls}>Duración (meses)</label>
        <input
          className={fieldCls}
          inputMode="numeric"
          value={meses}
          onChange={(e) => setMeses(e.target.value)}
        />
      </div>
      <div>
        <label className={labelCls}>Cuota mensual €</label>
        <input
          className={fieldCls}
          inputMode="decimal"
          value={cuota}
          onChange={(e) => setCuota(e.target.value)}
          required
        />
      </div>
      <div>
        <label className={labelCls}>Horas incluidas/mes · €/h extra</label>
        <div className="flex gap-2">
          <input
            className={fieldCls}
            inputMode="decimal"
            value={horas}
            onChange={(e) => setHoras(e.target.value)}
          />
          <input
            className={fieldCls}
            inputMode="decimal"
            value={precioExtra}
            onChange={(e) => setPrecioExtra(e.target.value)}
          />
        </div>
      </div>
      <button
        type="submit"
        disabled={mutation.isPending}
        className={`${btnPrimaryCls} col-span-2 justify-center sm:col-span-4`}
      >
        {mutation.isPending ? 'Guardando…' : 'Crear contrato'}
      </button>
    </form>
  );
}

function FilaContrato({ c }: { c: MantContratoDto }) {
  const qc = useQueryClient();
  const toast = useToast();
  const refrescar = () =>
    qc.invalidateQueries({ queryKey: ['mant-contratos'] });
  const estado = useMutation({
    mutationFn: (nuevo: 'activo' | 'suspendido' | 'finalizado') =>
      mantenimientoApi.updateContrato(c.id, { estado: nuevo }),
    onSuccess: refrescar,
    onError: (e) => toast(errText(e), 'error'),
  });
  const ipc = useMutation({
    mutationFn: (pct: number) =>
      mantenimientoApi.revisionIpc(c.id, pct, todayIso()),
    onSuccess: (r) => {
      toast(`Nueva cuota: ${eur(r.cuotaMensual)}`);
      refrescar();
    },
    onError: (e) => toast(errText(e), 'error'),
  });
  const v = VIGENCIA[c.vigencia];
  return (
    <tr className="border-b border-gray-100 last:border-0 hover:bg-gray-50/60">
      <td className="px-4 py-2.5">
        <div className="font-medium">{c.codigo}</div>
        <div className="text-xs text-gray-400">
          {c.edificioNombre}
          {c.clienteNombre && ` · ${c.clienteNombre}`}
        </div>
      </td>
      <td className="px-4 py-2.5 text-xs text-gray-500">
        {MANT_CONTRATO_MODALIDAD_LABELS[c.modalidad]}
        <div>
          {c.fechaInicio} → {c.fechaFin}{' '}
          <span className={v.cls}>· {v.label}</span>
        </div>
      </td>
      <td className="px-4 py-2.5 text-xs tabular-nums">
        {eur(c.cuotaMensual)}
        <div className="text-gray-400">
          {c.horasIncluidasMes} h incl. · {eur(c.precioHoraExtra)}/h extra
        </div>
      </td>
      <td className="px-4 py-2.5 text-xs">
        SLA {c.slaUrgenteHoras} h / {c.slaNormalHoras} h
      </td>
      <td className="px-4 py-2.5 text-xs font-medium">
        {MANT_CONTRATO_ESTADO_LABELS[c.estado]}
      </td>
      <td className="space-x-1 px-4 py-2.5 text-right whitespace-nowrap">
        {(c.estado === 'borrador' || c.estado === 'suspendido') && (
          <button
            type="button"
            className={btnGhostCls}
            onClick={() => estado.mutate('activo')}
          >
            Activar
          </button>
        )}
        {c.estado === 'activo' && c.revisionIpc && (
          <button
            type="button"
            className={btnGhostCls}
            onClick={() => {
              const pct = window.prompt('IPC interanual a aplicar (%)', '2.5');
              if (pct !== null && pct.trim())
                ipc.mutate(Number(pct.replace(',', '.')));
            }}
          >
            Revisar IPC
          </button>
        )}
        {c.estado === 'activo' && (
          <button
            type="button"
            className={btnGhostCls}
            onClick={() => estado.mutate('suspendido')}
          >
            Suspender
          </button>
        )}
      </td>
    </tr>
  );
}

function CuotasSection() {
  const qc = useQueryClient();
  const toast = useToast();
  const [periodo, setPeriodo] = useState(todayIso().slice(0, 7));
  const cuotas = useQuery({
    queryKey: ['mant-cuotas'],
    queryFn: () => mantenimientoApi.cuotas(),
  });
  const generar = useMutation({
    mutationFn: () => mantenimientoApi.generarCuotas(periodo),
    onSuccess: (r) => {
      toast(
        `${r.generadas.length} cuotas emitidas · ${r.omitidos.length} omitidos`,
      );
      qc.invalidateQueries({ queryKey: ['mant-cuotas'] });
    },
    onError: (e) => toast(errText(e), 'error'),
  });
  const estado = useMutation({
    mutationFn: (p: { id: string; estado: 'cobrada' | 'impagada' }) =>
      mantenimientoApi.cuotaEstado(p.id, { estado: p.estado }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['mant-cuotas'] }),
    onError: (e) => toast(errText(e), 'error'),
  });

  return (
    <section>
      <div className="mb-2 flex flex-wrap items-center gap-2">
        <h2 className="text-sm font-semibold">Cuotas emitidas</h2>
        <input
          type="month"
          className={`${selectCls} ml-auto`}
          value={periodo}
          onChange={(e) => setPeriodo(e.target.value)}
        />
        <button
          type="button"
          className={btnPrimaryCls}
          disabled={generar.isPending}
          onClick={() => generar.mutate()}
        >
          Emitir cuotas del mes
        </button>
      </div>
      {cuotas.isError && <ErrorBanner message={errText(cuotas.error)} />}
      {(cuotas.data ?? []).length > 0 && (
        <div className="overflow-x-auto rounded-2xl border border-gray-200 bg-white shadow-sm">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-gray-200 bg-gray-50/60 text-left text-xs tracking-wide text-gray-500 uppercase">
                <th className="px-4 py-2.5 font-medium">Periodo</th>
                <th className="px-4 py-2.5 font-medium">Contrato</th>
                <th className="px-4 py-2.5 font-medium">Cuota</th>
                <th className="px-4 py-2.5 font-medium">Extras</th>
                <th className="px-4 py-2.5 font-medium">Total</th>
                <th className="px-4 py-2.5 font-medium">Estado</th>
                <th className="px-4 py-2.5 font-medium" />
              </tr>
            </thead>
            <tbody>
              {(cuotas.data ?? []).map((q) => (
                <tr
                  key={q.id}
                  className="border-b border-gray-100 last:border-0"
                >
                  <td className="px-4 py-2 font-mono text-xs">{q.periodo}</td>
                  <td className="px-4 py-2 text-xs">
                    {q.contratoCodigo}
                    <div className="text-gray-400">{q.edificioNombre}</div>
                  </td>
                  <td className="px-4 py-2 text-xs tabular-nums">
                    {eur(q.importeCuota)}
                  </td>
                  <td className="px-4 py-2 text-xs tabular-nums">
                    {eur(q.importeExtras)}
                    {q.horasExceso > 0 && (
                      <div className="text-amber-700">
                        {q.horasExceso} h sobre el tope
                      </div>
                    )}
                  </td>
                  <td className="px-4 py-2 text-xs font-semibold tabular-nums">
                    {eur(q.total)}
                  </td>
                  <td
                    className={`px-4 py-2 text-xs font-medium ${
                      q.estado === 'impagada' || q.vencida
                        ? 'text-red-700'
                        : q.estado === 'cobrada'
                          ? 'text-emerald-700'
                          : ''
                    }`}
                  >
                    {MANT_CUOTA_ESTADO_LABELS[q.estado]}
                    {q.vencida && ' · vencida'}
                  </td>
                  <td className="px-4 py-2 text-right whitespace-nowrap">
                    {(q.estado === 'emitida' || q.estado === 'impagada') && (
                      <button
                        type="button"
                        className={btnGhostCls}
                        onClick={() =>
                          estado.mutate({ id: q.id, estado: 'cobrada' })
                        }
                      >
                        Cobrada
                      </button>
                    )}
                    {q.estado === 'emitida' && (
                      <button
                        type="button"
                        className={btnGhostCls}
                        onClick={() =>
                          estado.mutate({ id: q.id, estado: 'impagada' })
                        }
                      >
                        Impagada
                      </button>
                    )}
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

export default function ContratosPage() {
  const query = useQuery({
    queryKey: ['mant-contratos'],
    queryFn: () => mantenimientoApi.contratos(),
  });
  const contratos = query.data ?? [];
  return (
    <div>
      <PageHeader
        title="Contratos y cuotas"
        subtitle="Cuota fija + extras, tope de horas, SLA, IPC y facturación mensual"
        count={contratos.length}
      />
      <div className="space-y-8">
        <section className="rounded-2xl border border-gray-200 bg-white p-4 shadow-sm">
          <h2 className="mb-3 text-sm font-semibold">Nuevo contrato</h2>
          <ContratoForm />
        </section>
        <section>
          {query.isError && <ErrorBanner message={errText(query.error)} />}
          {query.isLoading && <TableSkeleton rows={3} />}
          {!query.isLoading && contratos.length === 0 && (
            <EmptyState icon={<IconEuro size={26} />} title="Sin contratos" />
          )}
          {contratos.length > 0 && (
            <div className="overflow-x-auto rounded-2xl border border-gray-200 bg-white shadow-sm">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b border-gray-200 bg-gray-50/60 text-left text-xs tracking-wide text-gray-500 uppercase">
                    <th className="px-4 py-2.5 font-medium">Contrato</th>
                    <th className="px-4 py-2.5 font-medium">Vigencia</th>
                    <th className="px-4 py-2.5 font-medium">Cuota</th>
                    <th className="px-4 py-2.5 font-medium">SLA</th>
                    <th className="px-4 py-2.5 font-medium">Estado</th>
                    <th className="px-4 py-2.5 font-medium" />
                  </tr>
                </thead>
                <tbody>
                  {contratos.map((c) => (
                    <FilaContrato key={c.id} c={c} />
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
        <CuotasSection />
      </div>
    </div>
  );
}
