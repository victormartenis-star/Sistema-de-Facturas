'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import {
  LOE_TIPO_DEFECTO_LABELS,
  LOE_TIPOS_DEFECTO,
  MANT_OT_COBERTURA_LABELS,
  MANT_OT_ESTADO_LABELS,
  MANT_OT_LINEA_TIPO_LABELS,
  MANT_OT_LINEA_TIPOS,
  MANT_OT_PRIORIDAD_LABELS,
  MANT_OT_PRIORIDADES,
  MANT_OT_TIPO_LABELS,
  MANT_OT_TRANSICIONES,
  todayIso,
  type LoeTipoDefecto,
  type MantOrdenDto,
  type MantOtEstado,
  type MantOtLineaTipo,
  type MantOtPrioridad,
} from '@erp/shared';
import { mantenimientoApi, trabajadoresApi } from '@/lib/api';
import { useToast } from '@/components/toast';
import { IconTrash, IconWrench } from '@/components/icons';
import {
  EmptyState,
  ErrorBanner,
  Modal,
  PageHeader,
  TableSkeleton,
  btnGhostCls,
  btnPrimaryCls,
  fieldCls,
  selectCls,
} from '@/components/ui';

const errText = (e: unknown) =>
  e instanceof Error ? e.message : 'Error inesperado';
const eur = (n: number) =>
  n.toLocaleString('es-ES', { style: 'currency', currency: 'EUR' });
const fechaHora = (iso: string | null) =>
  iso
    ? new Date(iso).toLocaleString('es-ES', {
        dateStyle: 'short',
        timeStyle: 'short',
      })
    : '—';

const ACCION_ESTADO: Partial<Record<MantOtEstado, string>> = {
  asignada: 'Marcar asignada',
  en_curso: 'Técnico en el edificio',
  resuelta: 'Resuelta',
  cerrada: 'Cerrar con el cliente',
  cancelada: 'Cancelar',
};

function SlaBadge({ o }: { o: MantOrdenDto }) {
  if (o.slaCumplido === null) {
    if (!o.fechaLimiteSla) return <span className="text-gray-400">—</span>;
    return (
      <span className="text-gray-500">hasta {fechaHora(o.fechaLimiteSla)}</span>
    );
  }
  return o.slaCumplido ? (
    <span className="text-emerald-700">Cumplido</span>
  ) : (
    <span className="font-semibold text-red-700">Incumplido</span>
  );
}

function AvisoForm() {
  const qc = useQueryClient();
  const toast = useToast();
  const edificios = useQuery({
    queryKey: ['mant-edificios', ''],
    queryFn: () => mantenimientoApi.edificios(),
  });
  const tecnicos = useQuery({
    queryKey: ['trabajadores', '', true],
    queryFn: () => trabajadoresApi.list({ activo: true }),
  });
  const [edificioId, setEdificioId] = useState('');
  const [titulo, setTitulo] = useState('');
  const [prioridad, setPrioridad] = useState<MantOtPrioridad>('normal');
  const [tipoDefecto, setTipoDefecto] = useState('');
  const [tecnicoId, setTecnicoId] = useState('');
  const [solicitante, setSolicitante] = useState('');

  const mutation = useMutation({
    mutationFn: () =>
      mantenimientoApi.createOrden({
        edificioId,
        titulo,
        prioridad,
        tipoDefecto: (tipoDefecto || null) as LoeTipoDefecto | null,
        tecnicoId: tecnicoId || null,
        solicitante: solicitante || null,
      }),
    onSuccess: (ot) => {
      toast(`${ot.codigo} abierta · ${MANT_OT_COBERTURA_LABELS[ot.cobertura]}`);
      setTitulo('');
      setSolicitante('');
      qc.invalidateQueries({ queryKey: ['mant-ordenes'] });
    },
    onError: (e) => toast(errText(e), 'error'),
  });

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        if (edificioId && titulo.trim()) mutation.mutate();
      }}
      className="grid grid-cols-2 gap-3 sm:grid-cols-6"
    >
      <select
        className={`${selectCls} col-span-2`}
        value={edificioId}
        onChange={(e) => setEdificioId(e.target.value)}
        required
      >
        <option value="">Edificio…</option>
        {(edificios.data ?? []).map((e) => (
          <option key={e.id} value={e.id}>
            {e.codigo} · {e.nombre}
          </option>
        ))}
      </select>
      <input
        className={`${fieldCls} col-span-2 sm:col-span-4`}
        placeholder="Qué pasa (p. ej. no funciona la luz del garaje)"
        value={titulo}
        onChange={(e) => setTitulo(e.target.value)}
        required
      />
      <select
        className={selectCls}
        value={prioridad}
        onChange={(e) => setPrioridad(e.target.value as MantOtPrioridad)}
      >
        {MANT_OT_PRIORIDADES.map((p) => (
          <option key={p} value={p}>
            {MANT_OT_PRIORIDAD_LABELS[p]}
          </option>
        ))}
      </select>
      <select
        className={selectCls}
        value={tipoDefecto}
        onChange={(e) => setTipoDefecto(e.target.value)}
        title="Si es un defecto de obra, indica el tipo para comprobar la garantía LOE"
      >
        <option value="">¿Defecto de obra? No</option>
        {LOE_TIPOS_DEFECTO.map((t) => (
          <option key={t} value={t}>
            {LOE_TIPO_DEFECTO_LABELS[t]}
          </option>
        ))}
      </select>
      <select
        className={selectCls}
        value={tecnicoId}
        onChange={(e) => setTecnicoId(e.target.value)}
      >
        <option value="">Sin asignar</option>
        {(tecnicos.data ?? []).map((t) => (
          <option key={t.id} value={t.id}>
            {t.nombre}
          </option>
        ))}
      </select>
      <input
        className={fieldCls}
        placeholder="Quién avisa"
        value={solicitante}
        onChange={(e) => setSolicitante(e.target.value)}
      />
      <button
        type="submit"
        disabled={mutation.isPending}
        className={`${btnPrimaryCls} col-span-2 justify-center`}
      >
        {mutation.isPending ? 'Abriendo…' : 'Registrar aviso'}
      </button>
    </form>
  );
}

function DetalleOrden({ id, onClose }: { id: string; onClose: () => void }) {
  const qc = useQueryClient();
  const toast = useToast();
  const key = ['mant-orden', id];
  const query = useQuery({
    queryKey: key,
    queryFn: () => mantenimientoApi.orden(id),
  });
  const refrescar = () => {
    qc.invalidateQueries({ queryKey: key });
    qc.invalidateQueries({ queryKey: ['mant-ordenes'] });
  };
  const [tipo, setTipo] = useState<MantOtLineaTipo>('mano_obra');
  const [descripcion, setDescripcion] = useState('');
  const [cantidad, setCantidad] = useState('');
  const [coste, setCoste] = useState('');

  const linea = useMutation({
    mutationFn: () =>
      mantenimientoApi.addLinea(id, {
        tipo,
        descripcion,
        cantidad: Number(cantidad.replace(',', '.')),
        costeUnitario: coste.trim()
          ? Number(coste.replace(',', '.'))
          : undefined,
        fecha: todayIso(),
      }),
    onSuccess: () => {
      setDescripcion('');
      setCantidad('');
      setCoste('');
      refrescar();
    },
    onError: (e) => toast(errText(e), 'error'),
  });
  const quitar = useMutation({
    mutationFn: mantenimientoApi.removeLinea,
    onSuccess: refrescar,
    onError: (e) => toast(errText(e), 'error'),
  });
  const transicion = useMutation({
    mutationFn: (estado: MantOtEstado) => {
      if (estado === 'cerrada') {
        const nota = window.prompt('Satisfacción del cliente (0-10)', '9');
        const firmadoPor = window.prompt('Firmado por', '') ?? undefined;
        return mantenimientoApi.transicion(id, {
          estado,
          satisfaccion: nota ? Number(nota) : null,
          firmadoPor: firmadoPor || null,
        });
      }
      if (estado === 'resuelta') {
        const resolucion = window.prompt('¿Qué se ha hecho?', '');
        return mantenimientoApi.transicion(id, { estado, resolucion });
      }
      if (estado === 'cancelada') {
        const motivo = window.prompt('Motivo de la cancelación', '');
        return mantenimientoApi.transicion(id, {
          estado,
          motivoCancelacion: motivo,
        });
      }
      return mantenimientoApi.transicion(id, { estado });
    },
    onSuccess: refrescar,
    onError: (e) => toast(errText(e), 'error'),
  });

  const o = query.data;
  return (
    <Modal
      open
      title={o ? `${o.codigo} · ${o.titulo}` : 'Orden'}
      wide
      onClose={onClose}
    >
      {query.isError && <ErrorBanner message={errText(query.error)} />}
      {o && (
        <div className="space-y-4 text-sm">
          <dl className="grid grid-cols-2 gap-x-4 gap-y-1 text-xs sm:grid-cols-3">
            <div>
              <dt className="text-gray-500">Edificio</dt>
              <dd>{o.edificioNombre}</dd>
            </div>
            <div>
              <dt className="text-gray-500">Tipo / prioridad</dt>
              <dd>
                {MANT_OT_TIPO_LABELS[o.tipo]} ·{' '}
                {MANT_OT_PRIORIDAD_LABELS[o.prioridad]}
              </dd>
            </div>
            <div>
              <dt className="text-gray-500">Cobertura</dt>
              <dd>
                {MANT_OT_COBERTURA_LABELS[o.cobertura]}
                {o.contratoCodigo && ` (${o.contratoCodigo})`}
              </dd>
            </div>
            <div>
              <dt className="text-gray-500">Aviso</dt>
              <dd>{fechaHora(o.fechaAviso)}</dd>
            </div>
            <div>
              <dt className="text-gray-500">SLA</dt>
              <dd>
                <SlaBadge o={o} />
              </dd>
            </div>
            <div>
              <dt className="text-gray-500">Asignada a</dt>
              <dd>{o.tecnicoNombre ?? o.subcontrataNombre ?? '—'}</dd>
            </div>
          </dl>
          {o.resolucion && (
            <p className="rounded-lg bg-gray-50 px-3 py-2 text-xs">
              {o.resolucion}
            </p>
          )}

          <div>
            <h3 className="mb-1 text-xs font-semibold text-gray-600 uppercase">
              Partes de trabajo · coste real {eur(o.coste.total)} ·{' '}
              {o.coste.horas} h
            </h3>
            <ul className="divide-y divide-gray-100">
              {o.lineas.map((l) => (
                <li key={l.id} className="flex items-center gap-2 py-1 text-xs">
                  <span className="w-24 text-gray-500">
                    {MANT_OT_LINEA_TIPO_LABELS[l.tipo]}
                  </span>
                  <span className="flex-1">
                    {l.descripcion}
                    {l.trabajadorNombre && ` · ${l.trabajadorNombre}`}
                  </span>
                  <span className="tabular-nums">
                    {l.cantidad} × {eur(l.costeUnitario)} = {eur(l.importe)}
                  </span>
                  {o.estado !== 'cerrada' && (
                    <button
                      type="button"
                      onClick={() => quitar.mutate(l.id)}
                      className="text-gray-400 hover:text-red-600"
                    >
                      <IconTrash size={12} />
                    </button>
                  )}
                </li>
              ))}
            </ul>
            {o.estado !== 'cerrada' && o.estado !== 'cancelada' && (
              <form
                className="mt-2 flex flex-wrap gap-2"
                onSubmit={(e) => {
                  e.preventDefault();
                  if (descripcion.trim() && cantidad.trim()) linea.mutate();
                }}
              >
                <select
                  className={selectCls}
                  value={tipo}
                  onChange={(e) => setTipo(e.target.value as MantOtLineaTipo)}
                >
                  {MANT_OT_LINEA_TIPOS.map((t) => (
                    <option key={t} value={t}>
                      {MANT_OT_LINEA_TIPO_LABELS[t]}
                    </option>
                  ))}
                </select>
                <input
                  className={`${fieldCls} max-w-[14rem]`}
                  placeholder="Descripción"
                  value={descripcion}
                  onChange={(e) => setDescripcion(e.target.value)}
                />
                <input
                  className={`${fieldCls} w-24`}
                  inputMode="decimal"
                  placeholder={tipo === 'mano_obra' ? 'Horas' : 'Cantidad'}
                  value={cantidad}
                  onChange={(e) => setCantidad(e.target.value)}
                />
                <input
                  className={`${fieldCls} w-28`}
                  inputMode="decimal"
                  placeholder={
                    tipo === 'mano_obra' ? '€/h (tarifa)' : '€/unidad'
                  }
                  value={coste}
                  onChange={(e) => setCoste(e.target.value)}
                />
                <button type="submit" className={btnGhostCls}>
                  Añadir
                </button>
              </form>
            )}
          </div>

          <div className="flex flex-wrap gap-2 border-t border-gray-100 pt-3">
            {MANT_OT_TRANSICIONES[o.estado].map((estado) => (
              <button
                key={estado}
                type="button"
                disabled={transicion.isPending}
                className={estado === 'cancelada' ? btnGhostCls : btnPrimaryCls}
                onClick={() => transicion.mutate(estado)}
              >
                {ACCION_ESTADO[estado] ?? MANT_OT_ESTADO_LABELS[estado]}
              </button>
            ))}
          </div>
        </div>
      )}
    </Modal>
  );
}

export default function OrdenesPage() {
  const [soloAbiertas, setSoloAbiertas] = useState(true);
  const [seleccion, setSeleccion] = useState<string | null>(null);
  const query = useQuery({
    queryKey: ['mant-ordenes', soloAbiertas],
    queryFn: () =>
      mantenimientoApi.ordenes({ abiertas: soloAbiertas || undefined }),
  });
  const ordenes = query.data ?? [];

  return (
    <div>
      <PageHeader
        title="Avisos y órdenes de trabajo"
        subtitle="Cada aviso es una OT con SLA, cobertura y coste real"
        count={ordenes.length}
      >
        <label className="flex items-center gap-1.5 text-xs text-gray-500">
          <input
            type="checkbox"
            checked={soloAbiertas}
            onChange={(e) => setSoloAbiertas(e.target.checked)}
          />
          Solo abiertas
        </label>
      </PageHeader>

      <div className="space-y-8">
        <section className="rounded-2xl border border-gray-200 bg-white p-4 shadow-sm">
          <h2 className="mb-3 text-sm font-semibold">Nuevo aviso</h2>
          <AvisoForm />
        </section>
        <section>
          {query.isError && <ErrorBanner message={errText(query.error)} />}
          {query.isLoading && <TableSkeleton rows={4} />}
          {!query.isLoading && ordenes.length === 0 && (
            <EmptyState
              icon={<IconWrench size={26} />}
              title="Sin órdenes de trabajo"
            />
          )}
          {ordenes.length > 0 && (
            <div className="overflow-x-auto rounded-2xl border border-gray-200 bg-white shadow-sm">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b border-gray-200 bg-gray-50/60 text-left text-xs tracking-wide text-gray-500 uppercase">
                    <th className="px-4 py-2.5 font-medium">OT</th>
                    <th className="px-4 py-2.5 font-medium">Edificio</th>
                    <th className="px-4 py-2.5 font-medium">Prioridad</th>
                    <th className="px-4 py-2.5 font-medium">Cobertura</th>
                    <th className="px-4 py-2.5 font-medium">SLA</th>
                    <th className="px-4 py-2.5 font-medium">Coste</th>
                    <th className="px-4 py-2.5 font-medium">Estado</th>
                  </tr>
                </thead>
                <tbody>
                  {ordenes.map((o) => (
                    <tr
                      key={o.id}
                      onClick={() => setSeleccion(o.id)}
                      className="cursor-pointer border-b border-gray-100 last:border-0 hover:bg-gray-50/60"
                    >
                      <td className="px-4 py-2.5">
                        <div className="font-medium">{o.titulo}</div>
                        <div className="font-mono text-xs text-gray-400">
                          {o.codigo}
                        </div>
                      </td>
                      <td className="px-4 py-2.5 text-xs">
                        {o.edificioNombre}
                      </td>
                      <td
                        className={`px-4 py-2.5 text-xs ${
                          o.prioridad === 'urgente'
                            ? 'font-semibold text-red-700'
                            : ''
                        }`}
                      >
                        {MANT_OT_PRIORIDAD_LABELS[o.prioridad]}
                      </td>
                      <td className="px-4 py-2.5 text-xs text-gray-500">
                        {MANT_OT_COBERTURA_LABELS[o.cobertura]}
                      </td>
                      <td className="px-4 py-2.5 text-xs">
                        <SlaBadge o={o} />
                      </td>
                      <td className="px-4 py-2.5 text-xs tabular-nums">
                        {eur(o.coste.total)}
                      </td>
                      <td className="px-4 py-2.5 text-xs font-medium">
                        {MANT_OT_ESTADO_LABELS[o.estado]}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      </div>
      {seleccion && (
        <DetalleOrden id={seleccion} onClose={() => setSeleccion(null)} />
      )}
    </div>
  );
}
