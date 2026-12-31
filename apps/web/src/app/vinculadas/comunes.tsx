'use client';

import { useQuery } from '@tanstack/react-query';
import type { PartesVinculadasDto, UserDto } from '@erp/shared';
import { fieldCls, labelCls } from '@/components/ui';
import { vinculadasApi } from '@/lib/api';
import { NOMBRE_PARTE } from '@/lib/vinculadas';
import { useCambio } from '../umbrales/comunes';

export interface Props60 {
  ejercicio: number;
  usuario: UserDto;
}
export type Parte = PartesVinculadasDto['partes'][number];

export const useCambio60 = <T,>(
  fn: (datos: T, clave: string) => Promise<unknown>,
  alTerminar: (d: T) => string,
) => useCambio(fn, alTerminar, 'fase60');

/** Partes y cuentas de la empresa, con el nombre de cada una. */
export function usePartes(usuario: UserDto) {
  const q = useQuery({
    queryKey: ['fase60', 'partes', usuario.id],
    queryFn: () => vinculadasApi.partes(),
    retry: false,
  });
  const partes = q.data?.partes ?? [];
  return {
    ...q,
    partes,
    cuentas: q.data?.cuentas ?? [],
    nombre: (id: string) => partes.find((p) => p.id === id)?.nombre ?? '—',
  };
}

export const Selector = <T extends string>({
  etiqueta,
  valor,
  onCambio,
  opciones,
  vacio,
}: {
  etiqueta: string;
  valor: T | '';
  onCambio: (v: T) => void;
  opciones: Partial<Record<T, string>>;
  /** Texto sin elegir; sin él, siempre hay algo elegido. */
  vacio?: string;
}) => (
  <label className="block">
    <span className={labelCls}>{etiqueta}</span>
    <select
      className={fieldCls}
      value={valor}
      onChange={(e) => onCambio(e.target.value as T)}
    >
      {vacio !== undefined && <option value="">{vacio}</option>}
      {Object.entries<string | undefined>(opciones).map(([v, texto]) => (
        <option key={v} value={v}>
          {texto}
        </option>
      ))}
    </select>
  </label>
);

/** Una persona puede repetirse si dejó de serlo y volvió: lleva sus fechas. */
export const SelectorParte = ({
  partes,
  valor,
  onCambio,
  vacio = 'Sin elegir',
}: {
  partes: readonly Parte[];
  valor: string;
  onCambio: (id: string) => void;
  vacio?: string;
}) => (
  <Selector
    etiqueta="Parte vinculada"
    valor={valor}
    onCambio={onCambio}
    vacio={vacio}
    opciones={Object.fromEntries(
      partes.map((p) => [
        p.id,
        `${p.nombre} · ${NOMBRE_PARTE[p.tipo]}${p.hasta ? ` (hasta el ${p.hasta})` : ''}`,
      ]),
    )}
  />
);

export const Area = ({
  etiqueta,
  valor,
  onCambio,
}: {
  etiqueta: string;
  valor: string;
  onCambio: (v: string) => void;
}) => (
  <label className="block">
    <span className={labelCls}>{etiqueta}</span>
    <textarea
      className={fieldCls}
      rows={4}
      maxLength={4000}
      value={valor}
      onChange={(e) => onCambio(e.target.value)}
    />
  </label>
);
