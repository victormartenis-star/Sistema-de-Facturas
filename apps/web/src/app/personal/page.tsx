'use client';

import { useState } from 'react';
import {
  ROLES_LECTURA_ADMINISTRACION,
  tieneRol,
  type UserDto,
} from '@erp/shared';
import { PageHeader } from '@/components/ui';
import { useAuth } from '@/lib/auth';
import { Campo } from '../cuentas-anuales/comunes';
import { Indicadores } from './indicadores';
import { Nominas } from './nominas';
import { Plantilla } from './plantilla';

// Como en la API: lectura para administración, dirección y lector (solo
// agregados); el detalle por trabajador y las escrituras, administración.
export default function PersonalPage() {
  const { user } = useAuth();
  if (!user || !tieneRol(user.role, ROLES_LECTURA_ADMINISTRACION))
    return (
      <p role="alert">
        No tienes permiso para consultar el personal y la productividad.
      </p>
    );
  return (
    <Panel key={`${user.companyId}:${user.id}:${user.role}`} usuario={user} />
  );
}

const hoy = () => new Date().toISOString().slice(0, 7);

function Panel({ usuario }: { usuario: UserDto }) {
  const [periodo, setPeriodo] = useState(hoy);
  const [ejercicio, setEjercicio] = useState(() => hoy().slice(0, 4));
  const valido = /^\d{4}$/.test(ejercicio);
  return (
    <div className="space-y-6">
      <PageHeader
        title="Personal y productividad"
        subtitle="Plantilla mensual en FTE, resúmenes de nómina con su asiento y su retención del 111, e indicadores de productividad cuadrados con el mayor. Los datos por trabajador solo los ve administración."
      />
      <div className="flex flex-wrap items-end gap-3">
        <div className="w-32">
          <Campo
            etiqueta="Ejercicio"
            valor={ejercicio}
            onCambio={setEjercicio}
            type="number"
          />
        </div>
        <div className="w-44">
          <Campo
            etiqueta="Mes de la plantilla"
            valor={periodo}
            onCambio={setPeriodo}
            type="month"
          />
        </div>
      </div>
      {valido && (
        <Indicadores usuario={usuario} ejercicio={Number(ejercicio)} />
      )}
      {/^\d{4}-\d{2}$/.test(periodo) && (
        <Plantilla usuario={usuario} periodo={periodo} />
      )}
      {valido && (
        <Nominas
          usuario={usuario}
          ejercicio={Number(ejercicio)}
          periodo={periodo}
        />
      )}
    </div>
  );
}
