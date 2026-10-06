'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import {
  LOE_TIPO_DEFECTO_LABELS,
  MANT_EDIFICIO_ORIGEN_LABELS,
  MANT_EDIFICIO_ORIGENES,
  MANT_EDIFICIO_USO_LABELS,
  MANT_EDIFICIO_USOS,
  MANT_ESTADO_COMERCIAL_LABELS,
  MANT_ESTADOS_COMERCIALES,
  MANT_INSTALACION_TIPO_LABELS,
  MANT_INSTALACION_TIPOS,
  todayIso,
  type MantEdificioDto,
  type MantEdificioOrigen,
  type MantEdificioUso,
  type MantEstadoComercial,
  type MantInstalacionTipo,
} from '@erp/shared';
import { mantenimientoApi } from '@/lib/api';
import { useToast } from '@/components/toast';
import { IconBuilding, IconTrash } from '@/components/icons';
import {
  EmptyState,
  ErrorBanner,
  PageHeader,
  TableSkeleton,
  btnGhostCls,
  btnPrimaryCls,
  fieldCls,
  selectCls,
} from '@/components/ui';

const errText = (e: unknown) =>
  e instanceof Error ? e.message : 'Error inesperado';
const num = (s: string) => (s.trim() ? Number(s.replace(',', '.')) : null);

function EdificioQuickForm() {
  const qc = useQueryClient();
  const toast = useToast();
  const [codigo, setCodigo] = useState('');
  const [nombre, setNombre] = useState('');
  const [uso, setUso] = useState<MantEdificioUso>('residencial');
  const [origen, setOrigen] = useState<MantEdificioOrigen>('obra_propia');
  const [superficie, setSuperficie] = useState('');
  const [fechaEntrega, setFechaEntrega] = useState('');
  const [estado, setEstado] = useState<MantEstadoComercial>('prospecto');

  const mutation = useMutation({
    mutationFn: () =>
      mantenimientoApi.createEdificio({
        codigo,
        nombre,
        uso,
        origen,
        superficieM2: num(superficie),
        fechaEntrega: fechaEntrega || null,
        estadoComercial: estado,
      }),
    onSuccess: () => {
      toast('Edificio dado de alta');
      setCodigo('');
      setNombre('');
      setSuperficie('');
      setFechaEntrega('');
      qc.invalidateQueries({ queryKey: ['mant-edificios'] });
    },
    onError: (e) => toast(errText(e), 'error'),
  });

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        if (codigo.trim() && nombre.trim()) mutation.mutate();
      }}
      className="grid grid-cols-2 gap-3 sm:grid-cols-4"
    >
      <input
        className={fieldCls}
        placeholder="Código (ED-01)"
        value={codigo}
        onChange={(e) => setCodigo(e.target.value)}
        required
      />
      <input
        className={`${fieldCls} col-span-1 sm:col-span-3`}
        placeholder="Nombre del edificio"
        value={nombre}
        onChange={(e) => setNombre(e.target.value)}
        required
      />
      <select
        className={selectCls}
        value={uso}
        onChange={(e) => setUso(e.target.value as MantEdificioUso)}
      >
        {MANT_EDIFICIO_USOS.map((u) => (
          <option key={u} value={u}>
            {MANT_EDIFICIO_USO_LABELS[u]}
          </option>
        ))}
      </select>
      <select
        className={selectCls}
        value={origen}
        onChange={(e) => setOrigen(e.target.value as MantEdificioOrigen)}
      >
        {MANT_EDIFICIO_ORIGENES.map((o) => (
          <option key={o} value={o}>
            {MANT_EDIFICIO_ORIGEN_LABELS[o]}
          </option>
        ))}
      </select>
      <input
        className={fieldCls}
        inputMode="decimal"
        placeholder="Superficie m²"
        value={superficie}
        onChange={(e) => setSuperficie(e.target.value)}
      />
      <input
        className={fieldCls}
        type="date"
        title="Fecha de entrega (inicio garantías LOE)"
        value={fechaEntrega}
        onChange={(e) => setFechaEntrega(e.target.value)}
      />
      <select
        className={selectCls}
        value={estado}
        onChange={(e) => setEstado(e.target.value as MantEstadoComercial)}
      >
        {MANT_ESTADOS_COMERCIALES.map((s) => (
          <option key={s} value={s}>
            {MANT_ESTADO_COMERCIAL_LABELS[s]}
          </option>
        ))}
      </select>
      <button
        type="submit"
        disabled={mutation.isPending}
        className={`${btnPrimaryCls} col-span-2 justify-center sm:col-span-3`}
      >
        {mutation.isPending ? 'Guardando…' : 'Dar de alta edificio'}
      </button>
    </form>
  );
}

/** Obras entregadas sin ficha: el punto de partida del análisis de cartera. */
function ObrasSinFicha() {
  const qc = useQueryClient();
  const toast = useToast();
  const query = useQuery({
    queryKey: ['mant-obras-sin-ficha'],
    queryFn: mantenimientoApi.obrasSinFicha,
  });
  const alta = useMutation({
    mutationFn: (o: {
      projectId: string;
      code: string;
      name: string;
      expectedEnd: string | null;
    }) =>
      mantenimientoApi.createEdificio({
        codigo: o.code,
        nombre: o.name,
        projectId: o.projectId,
        fechaEntrega: o.expectedEnd,
      }),
    onSuccess: () => {
      toast('Ficha creada desde la obra');
      qc.invalidateQueries({ queryKey: ['mant-edificios'] });
      qc.invalidateQueries({ queryKey: ['mant-obras-sin-ficha'] });
    },
    onError: (e) => toast(errText(e), 'error'),
  });
  const obras = query.data ?? [];
  if (obras.length === 0) return null;
  return (
    <section className="rounded-2xl border border-amber-200 bg-amber-50/50 p-4">
      <h2 className="mb-2 text-sm font-semibold">
        Obras entregadas sin ficha de mantenimiento ({obras.length})
      </h2>
      <ul className="divide-y divide-amber-100 text-sm">
        {obras.map((o) => (
          <li key={o.projectId} className="flex items-center gap-3 py-1.5">
            <span className="font-mono text-xs text-gray-500">{o.code}</span>
            <span className="flex-1">{o.name}</span>
            <button
              type="button"
              className={btnGhostCls}
              disabled={alta.isPending}
              onClick={() => alta.mutate(o)}
            >
              Dar de alta
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}

function InstalacionesPanel({ edificio }: { edificio: MantEdificioDto }) {
  const qc = useQueryClient();
  const toast = useToast();
  const [tipo, setTipo] = useState<MantInstalacionTipo>('ascensor');
  const [descripcion, setDescripcion] = useState('');
  const key = ['mant-instalaciones', edificio.id];
  const query = useQuery({
    queryKey: key,
    queryFn: () => mantenimientoApi.instalaciones(edificio.id),
  });
  const refrescar = () => {
    qc.invalidateQueries({ queryKey: key });
    qc.invalidateQueries({ queryKey: ['mant-edificios'] });
  };
  const alta = useMutation({
    mutationFn: () =>
      mantenimientoApi.createInstalacion({
        edificioId: edificio.id,
        tipo,
        descripcion,
      }),
    onSuccess: () => {
      setDescripcion('');
      refrescar();
    },
    onError: (e) => toast(errText(e), 'error'),
  });
  const baja = useMutation({
    mutationFn: mantenimientoApi.removeInstalacion,
    onSuccess: refrescar,
    onError: (e) => toast(errText(e), 'error'),
  });
  const plan = useMutation({
    mutationFn: () =>
      mantenimientoApi.planReglamentario(edificio.id, todayIso()),
    onSuccess: (tareas) => {
      toast(
        tareas.length
          ? `${tareas.length} revisiones añadidas al plan preventivo`
          : 'El plan ya estaba completo',
      );
      qc.invalidateQueries({ queryKey: ['mant-tareas'] });
    },
    onError: (e) => toast(errText(e), 'error'),
  });

  return (
    <div className="space-y-3 bg-gray-50/70 px-4 py-3">
      {edificio.garantias.length > 0 && (
        <div className="flex flex-wrap gap-2 text-xs">
          {edificio.garantias.map((g) => (
            <span
              key={g.tipo}
              className={`rounded-full px-2 py-0.5 ${
                g.vigente
                  ? 'bg-emerald-100 text-emerald-800'
                  : 'bg-gray-200 text-gray-500'
              }`}
            >
              {LOE_TIPO_DEFECTO_LABELS[g.tipo]} · hasta {g.hasta}
            </span>
          ))}
        </div>
      )}
      <ul className="text-sm">
        {(query.data ?? []).map((i) => (
          <li key={i.id} className="flex items-center gap-2 py-1">
            <span className="w-52 text-xs text-gray-500">
              {MANT_INSTALACION_TIPO_LABELS[i.tipo]}
              {i.regulada && (
                <span className="ml-1 rounded bg-red-100 px-1 text-[10px] text-red-700">
                  regulada
                </span>
              )}
            </span>
            <span className="flex-1">{i.descripcion}</span>
            {i.mantenedorNombre && (
              <span className="text-xs text-gray-500">
                {i.mantenedorNombre}
              </span>
            )}
            <button
              type="button"
              onClick={() => baja.mutate(i.id)}
              className="text-gray-400 hover:text-red-600"
              title="Quitar"
            >
              <IconTrash size={12} />
            </button>
          </li>
        ))}
      </ul>
      <form
        className="flex flex-wrap gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          if (descripcion.trim()) alta.mutate();
        }}
      >
        <select
          className={selectCls}
          value={tipo}
          onChange={(e) => setTipo(e.target.value as MantInstalacionTipo)}
        >
          {MANT_INSTALACION_TIPOS.map((t) => (
            <option key={t} value={t}>
              {MANT_INSTALACION_TIPO_LABELS[t]}
            </option>
          ))}
        </select>
        <input
          className={`${fieldCls} max-w-xs`}
          placeholder="Descripción (p. ej. ascensor portal 1)"
          value={descripcion}
          onChange={(e) => setDescripcion(e.target.value)}
        />
        <button type="submit" className={btnGhostCls}>
          Añadir instalación
        </button>
        <button
          type="button"
          className={`${btnGhostCls} ml-auto`}
          disabled={plan.isPending || (query.data ?? []).length === 0}
          onClick={() => plan.mutate()}
        >
          Generar plan reglamentario
        </button>
      </form>
    </div>
  );
}

export default function EdificiosPage() {
  const [estadoFiltro, setEstadoFiltro] = useState('');
  const [abierto, setAbierto] = useState<string | null>(null);
  const query = useQuery({
    queryKey: ['mant-edificios', estadoFiltro],
    queryFn: () =>
      mantenimientoApi.edificios({
        estadoComercial: estadoFiltro || undefined,
      }),
  });
  const edificios = query.data ?? [];

  return (
    <div>
      <PageHeader
        title="Edificios y cartera"
        subtitle="Ficha de cada edificio, garantías LOE e inventario de instalaciones"
        count={edificios.length}
      >
        <select
          className={selectCls}
          value={estadoFiltro}
          onChange={(e) => setEstadoFiltro(e.target.value)}
        >
          <option value="">Todos los estados</option>
          {MANT_ESTADOS_COMERCIALES.map((s) => (
            <option key={s} value={s}>
              {MANT_ESTADO_COMERCIAL_LABELS[s]}
            </option>
          ))}
        </select>
      </PageHeader>

      <div className="space-y-8">
        <ObrasSinFicha />
        <section className="rounded-2xl border border-gray-200 bg-white p-4 shadow-sm">
          <h2 className="mb-3 text-sm font-semibold">Nuevo edificio</h2>
          <EdificioQuickForm />
        </section>

        <section>
          {query.isError && <ErrorBanner message={errText(query.error)} />}
          {query.isLoading && <TableSkeleton rows={3} />}
          {!query.isLoading && edificios.length === 0 && (
            <EmptyState
              icon={<IconBuilding size={26} />}
              title="Sin edificios todavía"
            />
          )}
          {edificios.length > 0 && (
            <div className="overflow-x-auto rounded-2xl border border-gray-200 bg-white shadow-sm">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b border-gray-200 bg-gray-50/60 text-left text-xs tracking-wide text-gray-500 uppercase">
                    <th className="px-4 py-2.5 font-medium">Edificio</th>
                    <th className="px-4 py-2.5 font-medium">Uso / origen</th>
                    <th className="px-4 py-2.5 font-medium">m²</th>
                    <th className="px-4 py-2.5 font-medium">Instalaciones</th>
                    <th className="px-4 py-2.5 font-medium">Estado</th>
                  </tr>
                </thead>
                <tbody>
                  {edificios.map((e) => (
                    <FilaEdificio
                      key={e.id}
                      edificio={e}
                      abierto={abierto === e.id}
                      onToggle={() =>
                        setAbierto(abierto === e.id ? null : e.id)
                      }
                    />
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      </div>
    </div>
  );
}

function FilaEdificio({
  edificio: e,
  abierto,
  onToggle,
}: {
  edificio: MantEdificioDto;
  abierto: boolean;
  onToggle: () => void;
}) {
  return (
    <>
      <tr
        onClick={onToggle}
        className="cursor-pointer border-b border-gray-100 hover:bg-gray-50/60"
      >
        <td className="px-4 py-2.5">
          <div className="font-medium">{e.nombre}</div>
          <div className="text-xs text-gray-400">
            {e.codigo}
            {e.projectNombre && ` · obra ${e.projectNombre}`}
            {e.clienteNombre && ` · ${e.clienteNombre}`}
          </div>
        </td>
        <td className="px-4 py-2.5 text-xs text-gray-500">
          {MANT_EDIFICIO_USO_LABELS[e.uso]} ·{' '}
          {MANT_EDIFICIO_ORIGEN_LABELS[e.origen]}
        </td>
        <td className="px-4 py-2.5 text-xs tabular-nums">
          {e.superficieM2?.toLocaleString('es-ES') ?? '—'}
        </td>
        <td className="px-4 py-2.5 text-xs tabular-nums">
          {e.numInstalaciones}
        </td>
        <td className="px-4 py-2.5 text-xs font-medium">
          {MANT_ESTADO_COMERCIAL_LABELS[e.estadoComercial]}
        </td>
      </tr>
      {abierto && (
        <tr className="border-b border-gray-100">
          <td colSpan={5} className="p-0">
            <InstalacionesPanel edificio={e} />
          </td>
        </tr>
      )}
    </>
  );
}
