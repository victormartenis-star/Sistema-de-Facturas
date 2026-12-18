'use client';

import { useState } from 'react';
import { ROLES_INTERNOS, tieneRol, type UserDto } from '@erp/shared';
import { btnGhostCls, btnPrimaryCls, PageHeader } from '@/components/ui';
import { useAuth } from '@/lib/auth';
import { Clasificacion } from './clasificacion';
import { Contratos } from './contrato';
import { Indices } from './indices';

// Los tres apartados se leen con ROLES_INTERNOS, como en la API; garantías y
// demora, dentro del contrato, solo administración y dirección.
const VISTAS = {
  contratos: { texto: 'Contratos', Componente: Contratos },
  indices: { texto: 'Índices oficiales', Componente: Indices },
  clasificacion: { texto: 'Clasificación', Componente: Clasificacion },
};
type Vista = keyof typeof VISTAS;

export default function RevisionPreciosPage() {
  const { user } = useAuth();
  if (!user || !tieneRol(user.role, ROLES_INTERNOS))
    return (
      <p role="alert">
        No tienes permiso para consultar la revisión de precios.
      </p>
    );
  return (
    <Panel key={`${user.companyId}:${user.id}:${user.role}`} usuario={user} />
  );
}

function Panel({ usuario }: { usuario: UserDto }) {
  const [vista, setVista] = useState<Vista>('contratos');
  const Actual = VISTAS[vista].Componente;
  return (
    <div className="space-y-5">
      <PageHeader
        title="Revisión de precios y contratación pública"
        subtitle="Fórmulas de revisión, índices oficiales, garantías, intereses de demora y clasificación del contratista. Importes sin IVA."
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
