'use client';

import { useState } from 'react';
import {
  ROLES_LECTURA_ADMINISTRACION,
  tieneRol,
  type UserDto,
} from '@erp/shared';
import { PageHeader } from '@/components/ui';
import { useAuth } from '@/lib/auth';
import { Ficha } from './ficha';
import { Planes } from './planes';

// Como en la API: lectura para administración, dirección y lector; las
// escrituras las filtra `can(…, 'plan_financiero')`.
export default function PlanFinancieroPage() {
  const { user } = useAuth();
  if (!user || !tieneRol(user.role, ROLES_LECTURA_ADMINISTRACION))
    return (
      <p role="alert">No tienes permiso para consultar el plan financiero.</p>
    );
  return (
    <Panel key={`${user.companyId}:${user.id}:${user.role}`} usuario={user} />
  );
}

function Panel({ usuario }: { usuario: UserDto }) {
  const [abierto, setAbierto] = useState<string | null>(null);
  return (
    <div className="space-y-5">
      <PageHeader
        title="Plan financiero"
        subtitle="Presupuesto y forecast a 12–36 meses con PyG, balance y tesorería enlazados; escenarios, presupuesto congelado, comparativa real/presupuesto/forecast, reestimación tras el cierre y simulación de decisiones. Importes sin IVA."
      />
      {abierto ? (
        <Ficha
          usuario={usuario}
          id={abierto}
          onAbrir={setAbierto}
          onVolver={() => setAbierto(null)}
        />
      ) : (
        <Planes usuario={usuario} onAbrir={setAbierto} />
      )}
    </div>
  );
}
