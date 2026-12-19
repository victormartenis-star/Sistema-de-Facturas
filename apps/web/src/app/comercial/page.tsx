'use client';

import { useState } from 'react';
import {
  ROLES_LECTURA_ADMINISTRACION,
  tieneRol,
  type UserDto,
} from '@erp/shared';
import { btnGhostCls, btnPrimaryCls, PageHeader } from '@/components/ui';
import { useAuth } from '@/lib/auth';
import { Embudo } from './embudo';
import { Indicadores } from './indicadores';
import { Licitaciones } from './licitaciones';

// Como en la API: lectura para administración, dirección y lector; las
// escrituras las filtra `can(…, 'comercial')`.
const VISTAS = {
  embudo: { texto: 'Embudo', Componente: Embudo },
  licitaciones: { texto: 'Licitaciones', Componente: Licitaciones },
  indicadores: { texto: 'Indicadores', Componente: Indicadores },
};
type Vista = keyof typeof VISTAS;

export default function ComercialPage() {
  const { user } = useAuth();
  if (!user || !tieneRol(user.role, ROLES_LECTURA_ADMINISTRACION))
    return (
      <p role="alert">No tienes permiso para consultar el área comercial.</p>
    );
  return (
    <Panel key={`${user.companyId}:${user.id}:${user.role}`} usuario={user} />
  );
}

function Panel({ usuario }: { usuario: UserDto }) {
  const [vista, setVista] = useState<Vista>('embudo');
  const Actual = VISTAS[vista].Componente;
  return (
    <div className="space-y-5">
      <PageHeader
        title="Comercial"
        subtitle="Oportunidades, ofertas con su estudio de costes, licitaciones públicas, adjudicación a obra e indicadores. Importes sin IVA."
      />
      <nav aria-label="Apartados" className="flex flex-wrap gap-1">
        {(Object.keys(VISTAS) as Vista[]).map((id) => (
          <button
            key={id}
            type="button"
            aria-current={id === vista ? 'page' : undefined}
            className={id === vista ? btnPrimaryCls : btnGhostCls}
            onClick={() => setVista(id)}
          >
            {VISTAS[id].texto}
          </button>
        ))}
      </nav>
      <div key={vista} className="space-y-5">
        <Actual usuario={usuario} />
      </div>
    </div>
  );
}
