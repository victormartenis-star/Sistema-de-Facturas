'use client';

import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import {
  ROLES_LECTURA_ADMINISTRACION,
  fechaBancosQuerySchema,
  tieneRol,
  hoyMadrid,
  type UserDto,
} from '@erp/shared';
import { useAuth } from '@/lib/auth';
import { bancosApi as api } from '@/lib/api';
import { PageHeader } from '@/components/ui';
import { Campo } from '../cuentas-anuales/comunes';
import { AvisoError } from '../fiscal/comunes';
import { Seccion } from '../personal/comunes';
import { Cierre } from './cierre';
import { Cirbe } from './cirbe';
import { clave71 } from './comunes';
import { Covenants } from './covenants';
import { Excedentes } from './excedentes';
import { FormularioBancos, type OperacionBancos } from './formulario';
import { Pool } from './pool';

export default function BancosPage() {
  const { user } = useAuth();
  if (!user || !tieneRol(user.role, ROLES_LECTURA_ADMINISTRACION))
    return <p>No tienes permiso para consultar la financiación bancaria.</p>;
  return (
    <Panel key={`${user.companyId}:${user.id}:${user.role}`} usuario={user} />
  );
}

function Panel({ usuario }: { usuario: UserDto }) {
  const [fecha, setFecha] = useState(hoyMadrid);
  const [operacion, operar] = useState<OperacionBancos | null>(null);
  const valida = !!fecha && fechaBancosQuerySchema.safeParse({ fecha }).success;
  const props = { usuario, fecha, operar };
  return (
    <div className="space-y-6">
      <PageHeader
        title="Financiación bancaria"
        subtitle="Pool por entidad, covenants, CIRBE, cierre financiero y colocación de excedentes con doble persona."
      />
      <div className="max-w-xs">
        <Campo
          etiqueta="Fecha de consulta"
          type="date"
          valor={fecha}
          onCambio={setFecha}
        />
      </div>
      {valida ? (
        <>
          <Alertas usuario={usuario} fecha={fecha} />
          <Pool {...props} />
        </>
      ) : (
        <p role="status">Indica una fecha válida.</p>
      )}
      <Covenants {...props} />
      <Cirbe {...props} />
      <Cierre {...props} />
      {valida && <Excedentes {...props} />}
      {operacion && (
        <FormularioBancos
          o={operacion}
          usuario={usuario}
          onCerrar={() => operar(null)}
        />
      )}
    </div>
  );
}

function Alertas({ usuario, fecha }: { usuario: UserDto; fecha: string }) {
  const alertas = useQuery({
    queryKey: clave71(usuario, 'alertas', fecha),
    queryFn: () => api.alertas(fecha),
    retry: false,
  });
  return (
    <Seccion titulo="Alertas bancarias">
      <AvisoError error={alertas.error} />
      {alertas.data?.alertas.length === 0 && <p>Sin alertas a esta fecha.</p>}
      <ul className="space-y-1 text-sm">
        {alertas.data?.alertas.map((a, i) => (
          <li key={i}>
            <strong>
              {a.prioridad === 'alta' ? 'Prioridad alta' : 'Prioridad media'}
            </strong>{' '}
            · {a.mensaje}
          </li>
        ))}
      </ul>
    </Seccion>
  );
}
