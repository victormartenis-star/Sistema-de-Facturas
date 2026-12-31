'use client';

import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import {
  ROLES_INTERNOS,
  ROLES_LECTURA_ADMINISTRACION,
  fechaRiesgosQuerySchema,
  tieneRol,
  hoyMadrid,
  type UserDto,
} from '@erp/shared';
import { useAuth } from '@/lib/auth';
import { riesgosApi as api } from '@/lib/api';
import { PageHeader } from '@/components/ui';
import { Campo } from '../cuentas-anuales/comunes';
import { AvisoError } from '../fiscal/comunes';
import { Seccion } from '../personal/comunes';
import { clave72 } from './comunes';
import { Continuidad } from './continuidad';
import { Controles } from './controles';
import { FormularioRiesgos } from './formulario';
import { Informes } from './informes';
import { Mapa } from './mapa';
import type { Operacion } from '@/lib/riesgos-formularios';
import { Polizas, SegurosObra } from './seguros';

export default function RiesgosPage() {
  const { user } = useAuth();
  if (!user || !tieneRol(user.role, ROLES_INTERNOS))
    return <p>No tienes permiso para consultar los riesgos.</p>;
  return (
    <Panel key={`${user.companyId}:${user.id}:${user.role}`} usuario={user} />
  );
}

function Panel({ usuario }: { usuario: UserDto }) {
  const [fecha, setFecha] = useState(hoyMadrid);
  const [operacion, operar] = useState<Operacion | null>(null);
  const valida =
    !!fecha && fechaRiesgosQuerySchema.safeParse({ fecha }).success;
  // El jefe de obra solo ve lo de sus obras; el resto abarca la empresa.
  const empresa = tieneRol(usuario.role, ROLES_LECTURA_ADMINISTRACION);
  const props = { usuario, fecha, operar };
  return (
    <div className="space-y-6">
      <PageHeader
        title="Riesgos y seguros"
        subtitle="Mapa de riesgos, controles probados por otra persona, seguros exigidos por obra, continuidad e informe trimestral."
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
          <Mapa {...props} />
          {empresa && <Controles {...props} />}
          {empresa && <Polizas {...props} />}
          <SegurosObra {...props} />
        </>
      ) : (
        <p role="status">Indica una fecha válida.</p>
      )}
      {empresa && <Continuidad {...props} />}
      {empresa && <Informes {...props} />}
      {operacion && (
        <FormularioRiesgos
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
    queryKey: clave72(usuario, 'alertas', fecha),
    queryFn: () => api.alertas(fecha),
    retry: false,
  });
  const d = alertas.data;
  return (
    <Seccion titulo="Alertas de riesgos">
      <AvisoError error={alertas.error} />
      {d?.alertas.length === 0 && <p>Sin alertas a esta fecha.</p>}
      <ul className="space-y-1 text-sm">
        {d?.alertas.map((a) => (
          <li key={`${a.codigo}:${a.entidadId}`}>
            <strong>
              {a.severidad === 'alta' ? 'Prioridad alta' : 'Prioridad media'}
            </strong>{' '}
            · {a.mensaje}
            {a.riesgos.length > 0 &&
              ` · riesgo ${a.riesgos.map((r) => r.codigo).join(', ')}`}
          </li>
        ))}
      </ul>
      {d && (d.riesgosSinEvaluar > 0 || d.obrasSinRequisitos > 0) && (
        <p className="text-sm">
          Sin datos para avisar: {d.riesgosSinEvaluar} riesgos sin evaluar y{' '}
          {d.obrasSinRequisitos} obras en curso sin seguros exigidos
          registrados.
        </p>
      )}
    </Seccion>
  );
}
