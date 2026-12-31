'use client';

import { useQuery } from '@tanstack/react-query';
import { ROLES_ADMINISTRACION, tieneRol, type UserDto } from '@erp/shared';
import { personalApi } from '@/lib/api';
import { useCambio } from '../umbrales/comunes';

export interface Props58 {
  usuario: UserDto;
}

export const useCambio58 = <T,>(
  fn: (datos: T, clave: string) => Promise<unknown>,
  alTerminar: (d: T) => string,
) => useCambio(fn, alTerminar, 'fase58');

/** Clave de caché por empresa, usuario y rol: un cambio de rol no reutiliza datos. */
export const clave58 = (usuario: UserDto, ...resto: unknown[]) => [
  'fase58',
  usuario.companyId,
  usuario.id,
  usuario.role,
  ...resto,
];

/**
 * La misma consulta para la tarjeta de plantilla y el alta de nóminas. El
 * detalle por trabajador se descarta si el rol actual no es administración
 * (RGPD), aunque viniera de una caché anterior.
 */
export const usePlantilla = (usuario: UserDto, periodo: string) =>
  useQuery({
    queryKey: clave58(usuario, 'plantilla', periodo),
    queryFn: () => personalApi.plantilla(periodo),
    select: (d) =>
      tieneRol(usuario.role, ROLES_ADMINISTRACION)
        ? d
        : { ...d, trabajadores: undefined },
    enabled: periodo !== '',
    retry: false,
  });

export const Seccion = ({
  titulo,
  children,
  acciones,
}: {
  titulo: string;
  children: React.ReactNode;
  acciones?: React.ReactNode;
}) => (
  <section aria-label={titulo} className="space-y-3">
    <div className="flex flex-wrap items-center justify-between gap-3">
      <h2 className="text-lg font-semibold text-slate-900">{titulo}</h2>
      {acciones}
    </div>
    {children}
  </section>
);
