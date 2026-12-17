'use client';

import { ROLES_DIRECCION } from '@erp/shared';
import { Pagina64 } from '../cuentas-anuales/comunes';
import { Accesos } from './accesos';
import { Ajustes } from './ajustes';
import { Confirmaciones } from './confirmaciones';
import { Muestreo } from './muestreo';
import { Solicitudes } from './solicitudes';

const VISTAS = {
  solicitudes: { texto: 'Solicitudes', Componente: Solicitudes },
  confirmaciones: { texto: 'Confirmaciones', Componente: Confirmaciones },
  muestreo: { texto: 'Muestreo', Componente: Muestreo },
  ajustes: { texto: 'Ajustes', Componente: Ajustes },
  accesos: { texto: 'Accesos', roles: ROLES_DIRECCION, Componente: Accesos },
};

export default function AuditoriaExternaPage() {
  return (
    <Pagina64
      titulo="Auditoría externa"
      subtitulo="Lo que pide el auditor, las confirmaciones de saldos, las muestras y los ajustes propuestos."
      vistas={VISTAS}
    />
  );
}
