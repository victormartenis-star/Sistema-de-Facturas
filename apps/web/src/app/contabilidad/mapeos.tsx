'use client';

import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { type MapeoCuentaDto, mapeoCuentaSchema } from '@erp/shared';
import { pgcApi } from '@/lib/api';
import { usePermisos } from '@/lib/permisos';
import { useAvisarError, useToast } from '@/components/toast';
import {
  btnGhostCls,
  btnPrimaryCls,
  ErrorBanner,
  fieldCls,
} from '@/components/ui';
import { useClavePgc } from './pgc-comun';

export default function Mapeos({
  ambito,
  pendientes,
  alGuardar,
}: {
  ambito: string;
  pendientes: string[];
  alGuardar?: () => void;
}) {
  const [externa, setExterna] = useState(pendientes[0] ?? '');
  const [interna, setInterna] = useState('');
  const [actual, setActual] = useState<MapeoCuentaDto>();
  const { can } = usePermisos();
  const permitido = can(actual ? 'editar' : 'crear', 'contabilidad');
  const clave = useClavePgc();
  const qc = useQueryClient();
  const avisar = useAvisarError();
  const toast = useToast();
  const cuentas = useQuery({
    queryKey: ['pgc', ambito, 'catalogo'],
    queryFn: pgcApi.catalogo,
    enabled: permitido,
  });
  const mapeos = useQuery({
    queryKey: ['pgc', ambito, 'mapeos'],
    queryFn: pgcApi.mapeos,
    enabled: permitido,
  });
  const validas =
    cuentas.data?.filter((c) => c.postable && c.isActive && !c.bloqueada) ?? [];
  const elegir = (codigo: string) => {
    const guardado = mapeos.data?.find((m) => m.externa === codigo);
    setExterna(codigo);
    setInterna(guardado?.interna ?? '');
    setActual(guardado);
  };
  const guardar = useMutation({
    mutationFn: () => {
      const datos = mapeoCuentaSchema.parse({
        cuentaExterna: externa,
        cuentaInterna: interna,
      });
      return pgcApi.guardarMapeo(
        datos,
        clave([actual?.id, actual?.version, datos]),
        actual,
      );
    },
    onSuccess: async () => {
      toast('Mapeo guardado', 'success');
      elegir(pendientes.find((c) => c !== externa) ?? '');
      await qc.invalidateQueries({ queryKey: ['pgc', ambito] });
      alGuardar?.();
    },
    onError: (e) =>
      avisar(e, () => {
        elegir('');
        void mapeos.refetch();
      }),
  });
  const existente = mapeos.data?.find((m) => m.externa === externa);
  const cambioExterno =
    existente?.version !== actual?.version || existente?.id !== actual?.id;
  if (!permitido) return null;
  return (
    <section className="space-y-3 rounded-xl border border-gray-200 p-4 text-sm">
      <h3 className="font-semibold">Mapeo de cuentas</h3>
      <p className="text-gray-600">
        El prefijo identifica las cuentas imputables. Para la 629 genérica y la
        6290 elige el destino. Los mapeos manuales se reutilizan en otros meses.
      </p>
      {pendientes.length > 0 && (
        <label className="grid gap-1 font-medium text-amber-900">
          Pendientes de mapear ({pendientes.length})
          <select
            className={fieldCls}
            value={pendientes.includes(externa) ? externa : ''}
            onChange={(e) => elegir(e.target.value)}
          >
            <option value="">Elegir cuenta pendiente</option>
            {pendientes.map((c) => (
              <option key={c}>{c}</option>
            ))}
          </select>
        </label>
      )}
      {cuentas.error && <ErrorBanner message={cuentas.error.message} />}
      {mapeos.error && <ErrorBanner message={mapeos.error.message} />}
      {cuentas.data && !validas.length && (
        <p>Completa primero el catálogo desde Plan contable.</p>
      )}
      <form
        className="grid items-end gap-3 md:grid-cols-[1fr_2fr_auto]"
        onSubmit={(e) => {
          e.preventDefault();
          if (!guardar.isPending && !cambioExterno && interna) guardar.mutate();
        }}
      >
        <label className="min-w-0">
          Cuenta externa
          <input
            className={fieldCls}
            value={externa}
            required
            inputMode="numeric"
            pattern="[0-9]{3,12}"
            maxLength={12}
            onChange={(e) => elegir(e.target.value)}
          />
        </label>
        <label className="min-w-0">
          Cuenta de destino
          <select
            className={fieldCls}
            required
            value={interna}
            onChange={(e) => setInterna(e.target.value)}
          >
            <option value="">Elige una cuenta</option>
            {validas.map((c) => (
              <option key={c.id} value={c.code}>
                {c.code} · {c.name}
              </option>
            ))}
          </select>
        </label>
        <button
          className={btnPrimaryCls}
          disabled={
            !mapeos.data ||
            !interna ||
            !externa ||
            cambioExterno ||
            guardar.isPending
          }
        >
          {actual ? 'Actualizar mapeo' : 'Guardar mapeo'}
        </button>
      </form>
      {cambioExterno && (
        <button
          className={btnGhostCls}
          type="button"
          onClick={() => elegir(externa)}
        >
          Recargar mapeo actualizado
        </button>
      )}
      {guardar.error && (
        <p role="alert" className="text-red-700">
          {guardar.error.message}
        </p>
      )}
      <details>
        <summary className="cursor-pointer">
          Mapeos guardados ({mapeos.data?.length ?? 0})
        </summary>
        <div className="mt-1 max-h-48 overflow-auto">
          {mapeos.data?.map((m) => (
            <div
              key={m.id}
              className="flex items-center justify-between border-t"
            >
              <span className="font-mono">
                {m.externa} → {m.interna}
              </span>
              <button
                type="button"
                className={btnGhostCls}
                onClick={() => elegir(m.externa)}
              >
                Editar mapeo
              </button>
            </div>
          ))}
        </div>
      </details>
    </section>
  );
}
