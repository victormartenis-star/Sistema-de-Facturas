import type { ReactNode } from 'react';
import { ROLES_ADMINISTRACION, ROLES_DIRECCION, tieneRol } from '@erp/shared';
import type { UserDto } from '@erp/shared';
import { btnGhostCls, btnPrimaryCls } from '@/components/ui';
import type { Operacion } from '@/lib/riesgos-formularios';

export interface Props72 {
  usuario: UserDto;
  fecha: string;
  operar: (o: Operacion) => void;
}
export const clave72 = (u: UserDto, ...resto: unknown[]) => [
  'fase72',
  u.companyId,
  u.id,
  u.role,
  ...resto,
];
export const escribe = (u: UserDto) => tieneRol(u.role, ROLES_ADMINISTRACION);
export const dirige = (u: UserDto) => tieneRol(u.role, ROLES_DIRECCION);

export const Boton = ({
  children,
  principal,
  onClick,
}: {
  children: ReactNode;
  principal?: boolean;
  onClick: () => void;
}) => (
  <button
    type="button"
    className={principal ? btnPrimaryCls : btnGhostCls}
    onClick={onClick}
  >
    {children}
  </button>
);
