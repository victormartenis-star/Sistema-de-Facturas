'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import type { UserDto } from '@erp/shared';
import { useAvisarError, useToast } from '@/components/toast';
import {
  btnGhostCls,
  btnPrimaryCls,
  fieldCls,
  labelCls,
} from '@/components/ui';
import { cumplimientoLegalApi } from '@/lib/api';
import { clavesPorPeticion } from '@/lib/liquidez';

export interface Props63 {
  ejercicio: number;
  usuario: UserDto;
}

/** Mutación con su clave por petición y refresco de todo el apartado. */
export function useCambio<T>(
  fn: (datos: T, clave: string) => Promise<unknown>,
  alTerminar: (d: T) => string,
  apartado = 'umbrales',
) {
  const qc = useQueryClient();
  const toast = useToast();
  const avisar = useAvisarError();
  const [claves] = useState(() => clavesPorPeticion());
  const refrescar = () => qc.invalidateQueries({ queryKey: [apartado] });
  return useMutation({
    mutationFn: (d: T) => fn(d, claves.de(d)),
    onSuccess: async (_r, d) => {
      claves.completar(d);
      toast(alTerminar(d));
      await refrescar();
    },
    onError: (e) => avisar(e, refrescar),
  });
}

export const useSituacion = ({ ejercicio, usuario }: Props63) =>
  useQuery({
    queryKey: ['umbrales', 'situacion', usuario.id, ejercicio],
    queryFn: () => cumplimientoLegalApi.situacion(ejercicio),
    retry: false,
  });

export const Etiqueta = ({
  texto,
  clase,
}: {
  texto: string;
  clase: string;
}) => (
  <span className={`rounded px-2 py-0.5 text-xs whitespace-nowrap ${clase}`}>
    {texto}
  </span>
);

export type Responsables = { id: string; nombre: string }[];
export const SelectorPersona = ({
  personas,
  valor,
  onCambio,
}: {
  personas: Responsables;
  valor: string;
  onCambio: (id: string) => void;
}) => (
  <label>
    <span className={labelCls}>Responsable</span>
    <select
      className={fieldCls}
      value={valor}
      onChange={(e) => onCambio(e.target.value)}
    >
      <option value="">Sin asignar</option>
      {personas.map((p) => (
        <option key={p.id} value={p.id}>
          {p.nombre}
        </option>
      ))}
    </select>
  </label>
);

export const Botones = ({
  valido,
  texto,
  onCerrar,
}: {
  valido: boolean;
  texto: string;
  onCerrar: () => void;
}) => (
  <div className="flex justify-end gap-2">
    <button type="button" className={btnGhostCls} onClick={onCerrar}>
      Cancelar
    </button>
    <button
      type="submit"
      className={`${btnPrimaryCls} disabled:opacity-50`}
      disabled={!valido}
    >
      {texto}
    </button>
  </div>
);
