'use client';

import { useQuery } from '@tanstack/react-query';
import { useState, type ComponentType } from 'react';
import {
  ROLES_INTERNOS,
  periodoEconomiaSchema,
  tieneRol,
  type UserDto,
  type UserRole,
} from '@erp/shared';
import {
  btnGhostCls,
  btnPrimaryCls,
  fieldCls,
  inputCls,
  labelCls,
  PageHeader,
} from '@/components/ui';
import { economiaObraApi } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { mesAnterior } from '@/lib/economia-obra';
import { useCambio } from '../umbrales/comunes';

export interface Props65 {
  /** Mes de corte, AAAA-MM. */
  periodo: string;
  usuario: UserDto;
}

export const useCambio65 = <T,>(
  fn: (datos: T, clave: string) => Promise<unknown>,
  alTerminar: (d: T) => string,
) => useCambio(fn, alTerminar, 'fase65');

/** Obras con producción (sin las de oferta) que ve el usuario. */
export function useObras({ periodo, usuario }: Props65) {
  const q = useQuery({
    queryKey: ['fase65', 'cartera', usuario.id, periodo],
    queryFn: () => economiaObraApi.cartera(periodo),
    retry: false,
  });
  return { ...q, obras: q.data?.obras.map((o) => o.obra) ?? [] };
}

export function SelectorObra({
  obras,
  valor,
  onCambio,
}: {
  obras: readonly { id: string; codigo: string; nombre: string }[];
  valor: string;
  onCambio: (id: string) => void;
}) {
  return (
    <label className="block max-w-md">
      <span className={labelCls}>Obra</span>
      <select
        className={fieldCls}
        value={valor}
        onChange={(e) => onCambio(e.target.value)}
      >
        <option value="">Elige una obra</option>
        {obras.map((o) => (
          <option key={o.id} value={o.id}>
            {o.codigo} · {o.nombre}
          </option>
        ))}
      </select>
    </label>
  );
}

interface Vista {
  texto: string;
  Componente: ComponentType<Props65>;
}

/** Permiso, mes de corte y apartados de la economía de obra. */
export function Pagina65(p: {
  titulo: string;
  subtitulo: string;
  vistas: Record<string, Vista>;
  roles?: readonly UserRole[];
}) {
  const { user } = useAuth();
  if (!user || !tieneRol(user.role, p.roles ?? ROLES_INTERNOS))
    return (
      <p role="alert">No tienes permiso para consultar la economía de obra.</p>
    );
  return (
    <Panel
      key={`${user.companyId}:${user.id}:${user.role}`}
      {...p}
      usuario={user}
    />
  );
}

function Panel({
  titulo,
  subtitulo,
  vistas,
  usuario,
}: Parameters<typeof Pagina65>[0] & { usuario: UserDto }) {
  const [texto, setTexto] = useState(mesAnterior);
  const [vista, setVista] = useState(Object.keys(vistas)[0]);
  const r = periodoEconomiaSchema.safeParse(texto);
  const Actual = vistas[vista].Componente;
  return (
    <div className="space-y-5">
      <PageHeader title={titulo} subtitle={subtitulo} />
      <div className="flex flex-wrap items-end gap-3">
        <label>
          <span className={labelCls}>Mes de corte</span>
          <input
            className={inputCls}
            placeholder="AAAA-MM"
            value={texto}
            onChange={(e) => setTexto(e.target.value)}
          />
        </label>
        <nav aria-label="Apartados" className="flex flex-wrap gap-1">
          {Object.entries(vistas).map(([id, v]) => (
            <button
              key={id}
              type="button"
              aria-current={id === vista ? 'page' : undefined}
              className={id === vista ? btnPrimaryCls : btnGhostCls}
              onClick={() => setVista(id)}
            >
              {v.texto}
            </button>
          ))}
        </nav>
      </div>
      {r.success ? (
        <div key={r.data} className="space-y-5">
          <Actual periodo={r.data} usuario={usuario} />
        </div>
      ) : (
        <p role="status">Indica un mes ya empezado, como AAAA-MM.</p>
      )}
    </div>
  );
}
