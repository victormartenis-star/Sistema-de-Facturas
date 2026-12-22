import type { UserDto } from '@erp/shared';
import type { OperacionBancos } from './formulario';

export interface Props71 {
  usuario: UserDto;
  fecha: string;
  operar: (o: OperacionBancos) => void;
}
export const clave71 = (u: UserDto, ...resto: unknown[]) => [
  'fase71',
  u.companyId,
  u.id,
  u.role,
  ...resto,
];
