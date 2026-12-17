'use client';

import { useQuery } from '@tanstack/react-query';
import { useState, type ComponentType, type ReactNode } from 'react';
import {
  ROLES_LECTURA_AUDITORIA,
  ejercicio63Schema,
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
  Modal,
  PageHeader,
  selectCls,
} from '@/components/ui';
import { auditoriaExternaApi } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { AvisoError } from '../fiscal/comunes';
import { Botones, useCambio } from '../umbrales/comunes';

export interface Props64 {
  ejercicio: number;
  usuario: UserDto;
}

export const useCambio64 = <T,>(
  fn: (datos: T, clave: string) => Promise<unknown>,
  alTerminar: (d: T) => string,
) => useCambio(fn, alTerminar, 'fase64');

interface Vista {
  texto: string;
  /** Sin él, la ve cualquiera que entre en la página. */
  roles?: readonly UserRole[];
  Componente: ComponentType<Props64>;
}

/** Permiso, ejercicio y apartados de una página por ejercicios. */
export function Pagina64(p: {
  titulo: string;
  subtitulo: string;
  vistas: Record<string, Vista>;
  /** Quién entra y qué lee el resto; por defecto, las de la Fase 64. */
  roles?: readonly UserRole[];
  sinPermiso?: string;
}) {
  const { user } = useAuth();
  if (!user || !tieneRol(user.role, p.roles ?? ROLES_LECTURA_AUDITORIA))
    return (
      <p role="alert">
        {p.sinPermiso ??
          'No tienes permiso para consultar las cuentas anuales ni la auditoría externa.'}
      </p>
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
}: Parameters<typeof Pagina64>[0] & { usuario: UserDto }) {
  const auditor = usuario.role === 'auditor';
  // Las cuentas que se trabajan son las del último ejercicio terminado.
  const [texto, setTexto] = useState(() =>
    auditor ? '' : String(new Date().getFullYear() - 1),
  );
  const visibles = Object.entries(vistas).filter(
    ([, v]) => !v.roles || tieneRol(usuario.role, v.roles),
  );
  const [vista, setVista] = useState(visibles[0][0]);
  const concedidos = useQuery({
    queryKey: ['fase64', 'mis-ejercicios', usuario.id],
    queryFn: () => auditoriaExternaApi.misEjercicios(),
    enabled: auditor,
    retry: false,
  });
  const anios = concedidos.data?.ejercicios ?? [];
  const r = ejercicio63Schema.safeParse(
    auditor ? texto || anios.at(-1)?.ejercicio : texto,
  );
  const Actual = vistas[vista].Componente;
  return (
    <div className="space-y-5">
      <PageHeader title={titulo} subtitle={subtitulo} />
      <AvisoError error={concedidos.error} />
      <div className="flex flex-wrap items-end gap-3">
        <label>
          <span className={labelCls}>Ejercicio</span>
          {auditor ? (
            <select
              className={selectCls}
              value={r.data ?? ''}
              onChange={(e) => setTexto(e.target.value)}
            >
              {anios.map((a) => (
                <option key={a.ejercicio} value={a.ejercicio}>
                  {a.ejercicio} (hasta el {a.hasta})
                </option>
              ))}
            </select>
          ) : (
            <input
              type="number"
              min={2000}
              max={2099}
              className={inputCls}
              value={texto}
              onChange={(e) => setTexto(e.target.value)}
            />
          )}
        </label>
        <nav aria-label="Apartados" className="flex flex-wrap gap-1">
          {visibles.map(([id, v]) => (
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
          <Actual ejercicio={r.data} usuario={usuario} />
        </div>
      ) : auditor ? (
        concedidos.data && (
          <p role="status">
            Todavía no tienes acceso a ningún ejercicio. Pídelo a la empresa.
          </p>
        )
      ) : (
        <p role="status">Indica un ejercicio entre 2000 y 2099.</p>
      )}
    </div>
  );
}

/** Formulario en un modal; `datos` vacío es que todavía no es válido. */
export function ModalFormulario<T>({
  titulo,
  texto,
  datos,
  ocupado,
  onEnviar,
  onCerrar,
  children,
}: {
  titulo: string;
  texto: string;
  datos: T | null | undefined;
  ocupado: boolean;
  onEnviar: (d: T) => void;
  onCerrar: () => void;
  children: ReactNode;
}) {
  return (
    <Modal open title={titulo} onClose={onCerrar}>
      <form
        className="space-y-4"
        onSubmit={(e) => {
          e.preventDefault();
          if (datos && !ocupado) onEnviar(datos);
        }}
      >
        {children}
        <Botones
          valido={!!datos && !ocupado}
          texto={texto}
          onCerrar={onCerrar}
        />
      </form>
    </Modal>
  );
}

export const Campo = ({
  etiqueta,
  valor,
  onCambio,
  ...resto
}: {
  etiqueta: string;
  valor: string;
  onCambio: (v: string) => void;
  type?: string;
  max?: string;
  placeholder?: string;
}) => (
  <label className="block">
    <span className={labelCls}>{etiqueta}</span>
    <input
      className={fieldCls}
      value={valor}
      onChange={(e) => onCambio(e.target.value)}
      {...resto}
    />
  </label>
);
