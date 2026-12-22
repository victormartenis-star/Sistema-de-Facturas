'use client';

import { useQuery } from '@tanstack/react-query';
import { riesgosApi as api } from '@/lib/api';
import { TIPO_DEPENDENCIA } from '@/lib/riesgos';
import { AvisoError } from '../fiscal/comunes';
import { Seccion } from '../personal/comunes';
import { Tabla } from '../riesgo-clientes/comunes';
import { Boton, clave72, dirige, escribe, type Props72 } from './comunes';

export function Continuidad({ usuario, fecha, operar }: Props72) {
  const continuidad = useQuery({
    queryKey: clave72(usuario, 'continuidad'),
    queryFn: () => api.continuidad(),
    retry: false,
  });
  const ds = continuidad.data?.dependencias;
  return (
    <Seccion
      titulo="Continuidad del negocio"
      acciones={
        escribe(usuario) && (
          <Boton
            principal
            onClick={() =>
              operar({ accion: 'dependencia', ruta: '/continuidad' })
            }
          >
            Registrar dependencia
          </Boton>
        )
      }
    >
      <AvisoError error={continuidad.error} />
      {ds?.length === 0 && <p>Sin dependencias críticas registradas.</p>}
      <Tabla
        etiqueta="Dependencias críticas"
        columnas={[
          'Dependencia',
          'Tipo',
          'Criticidad',
          'Plan',
          'Responsable',
          'Revisión',
          'Acciones',
        ]}
      >
        {ds?.map((d) => (
          <tr key={d.id} className="border-t">
            <td className="p-2">
              {d.nombre}
              {d.estado === 'baja' && ` · baja: ${d.motivoBaja ?? ''}`}
            </td>
            <td>{TIPO_DEPENDENCIA[d.tipo]}</td>
            <td>{d.criticidad} de 5</td>
            <td>{d.plan}</td>
            <td>{d.responsable}</td>
            <td>
              {d.fechaRevision}
              {d.estado === 'activa' && d.fechaRevision < fecha && ' · vencida'}
            </td>
            <td>
              {escribe(usuario) && d.estado === 'activa' && (
                <Boton
                  onClick={() =>
                    operar({
                      accion: 'editarDependencia',
                      ruta: `/continuidad/${d.id}`,
                      version: d.version,
                      sobre: d.nombre,
                      inicial: {
                        criticidad: String(d.criticidad),
                        plan: d.plan,
                        responsableId: d.responsableId,
                        fechaRevision: d.fechaRevision,
                      },
                    })
                  }
                >
                  Editar
                </Boton>
              )}
              {dirige(usuario) && d.estado === 'activa' && (
                <Boton
                  onClick={() =>
                    operar({
                      accion: 'bajaDependencia',
                      ruta: `/continuidad/${d.id}/baja`,
                      version: d.version,
                      sobre: d.nombre,
                    })
                  }
                >
                  Dar de baja
                </Boton>
              )}
            </td>
          </tr>
        ))}
      </Tabla>
    </Seccion>
  );
}
