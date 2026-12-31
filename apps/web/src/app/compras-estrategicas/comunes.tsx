'use client';

import { useQuery } from '@tanstack/react-query';
import { useState, type ComponentType } from 'react';
import {
  ROLES_INTERNOS,
  periodoComprasSchema,
  tieneRol,
  type UserDto,
  type UserRole,
} from '@erp/shared';
import {
  btnGhostCls,
  btnPrimaryCls,
  inputCls,
  labelCls,
  PageHeader,
} from '@/components/ui';
import { contactsApi } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { mesAnterior } from '@/lib/economia-obra';
import { Selector } from '../vinculadas/comunes';
import { useCambio } from '../umbrales/comunes';

export interface Props66 {
  /** Mes del cuadro de compras, AAAA-MM. */
  periodo: string;
  usuario: UserDto;
}

export const useCambio66 = <T,>(
  fn: (datos: T, clave: string) => Promise<unknown>,
  alTerminar: (d: T) => string,
) => useCambio(fn, alTerminar, 'fase66');

/** Proveedores de la empresa, para elegir en los formularios. */
export function useProveedores() {
  const q = useQuery({
    queryKey: ['fase66', 'proveedores'],
    queryFn: () => contactsApi.list('', ''),
    retry: false,
  });
  return (q.data ?? []).filter((c) => c.kind !== 'cliente');
}

export const SelectorProveedor = ({
  proveedores,
  valor,
  onCambio,
  vacio = 'Elige un proveedor',
}: {
  proveedores: readonly { id: string; legalName: string }[];
  valor: string;
  onCambio: (id: string) => void;
  vacio?: string;
}) => (
  <Selector
    etiqueta="Proveedor"
    valor={valor}
    onCambio={onCambio}
    vacio={vacio}
    opciones={Object.fromEntries(proveedores.map((p) => [p.id, p.legalName]))}
  />
);

interface Vista {
  texto: string;
  Componente: ComponentType<Props66>;
  /** Quién ve el apartado; como en la API. */
  roles: readonly UserRole[];
}

/** Permiso, mes y apartados de la compra estratégica. */
export function Pagina66(p: { vistas: Record<string, Vista> }) {
  const { user } = useAuth();
  if (!user || !tieneRol(user.role, ROLES_INTERNOS))
    return (
      <p role="alert">
        No tienes permiso para consultar la compra estratégica.
      </p>
    );
  return (
    <Panel
      key={`${user.companyId}:${user.id}:${user.role}`}
      vistas={Object.fromEntries(
        Object.entries(p.vistas).filter(([, v]) =>
          tieneRol(user.role, v.roles),
        ),
      )}
      usuario={user}
    />
  );
}

function Panel({
  vistas,
  usuario,
}: {
  vistas: Record<string, Vista>;
  usuario: UserDto;
}) {
  const [texto, setTexto] = useState(mesAnterior);
  const [vista, setVista] = useState(Object.keys(vistas)[0]);
  const r = periodoComprasSchema.safeParse(texto);
  const Actual = vistas[vista].Componente;
  return (
    <div className="space-y-5">
      <PageHeader
        title="Compra estratégica"
        subtitle="Banco de precios propio, ahorro y disciplina de ofertas, evaluación de proveedores, acuerdos marco y excepciones. Importes sin IVA."
      />
      <div className="flex flex-wrap items-end gap-3">
        <label>
          <span className={labelCls}>Mes del cuadro</span>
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
        <p role="status">Indica un mes como AAAA-MM.</p>
      )}
    </div>
  );
}
