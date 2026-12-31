'use client';

import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { ROLES_ADMINISTRACION, tieneRol } from '@erp/shared';
import { bancosApi as api } from '@/lib/api';
import { importe68 } from '@/lib/comercial';
import { btnGhostCls, btnPrimaryCls } from '@/components/ui';
import { AvisoError } from '../fiscal/comunes';
import { Seccion } from '../personal/comunes';
import { Tabla } from '../riesgo-clientes/comunes';
import { clave71, type Props71 } from './comunes';

export function Cirbe({ usuario, operar }: Props71) {
  const [eleccion, elegir] = useState({ id: '', tras: '' });
  const informes = useQuery({
    queryKey: clave71(usuario, 'cirbe'),
    queryFn: () => api.informesCirbe(),
    retry: false,
  });
  // Se ve el último importado; importar otro deja sin efecto la elección.
  const ultimo =
    informes.data?.reduce(
      (a, b) => (b.importadoEn > a.importadoEn ? b : a),
      informes.data[0]!,
    )?.id ?? '';
  const id = eleccion.tras === ultimo ? eleccion.id : ultimo;
  const conciliacion = useQuery({
    queryKey: clave71(usuario, 'cirbe', id),
    queryFn: () => api.conciliacionCirbe(id),
    enabled: !!id,
    retry: false,
  });
  const c = conciliacion.data;
  return (
    <Seccion
      titulo="Conciliación con la CIRBE"
      acciones={
        tieneRol(usuario.role, ROLES_ADMINISTRACION) && (
          <button
            className={btnPrimaryCls}
            onClick={() => operar({ accion: 'cirbe' })}
          >
            Importar CIRBE
          </button>
        )
      }
    >
      <AvisoError error={informes.error ?? conciliacion.error} />
      {informes.data?.length === 0 && <p>Sin informes importados.</p>}
      <ul className="text-sm">
        {informes.data?.map((i) => (
          <li key={i.id}>
            <button
              className={btnGhostCls}
              aria-pressed={i.id === id}
              onClick={() => elegir({ id: i.id, tras: ultimo })}
            >
              Informe de {i.fecha}
              {i.fichero && ` · ${i.fichero}`} · importado el{' '}
              {new Date(i.importadoEn).toLocaleString('es-ES')}
            </button>
          </li>
        ))}
      </ul>
      {c && (
        <>
          <p>
            {c.cuadra
              ? `🟢 La CIRBE de ${c.fecha} cuadra con el pool.`
              : `🔴 La CIRBE de ${c.fecha} no cuadra con el pool.`}
          </p>
          <Tabla
            etiqueta="Conciliación con la CIRBE"
            columnas={[
              'Entidad',
              'Clase',
              'Dispuesto pool',
              'Dispuesto CIRBE',
              'Diferencia dispuesto',
              'Disponible pool',
              'Disponible CIRBE',
              'Diferencia disponible',
              'Situación',
            ]}
          >
            {c.lineas.map((l) => (
              <tr key={`${l.entidad}:${l.clase}`} className="border-t">
                <td className="p-2">{l.entidad}</td>
                <td>{l.clase === 'avales' ? 'Avales' : 'Financiero'}</td>
                <td>{importe68(l.dispuestoPoolCentimos)}</td>
                <td>{importe68(l.dispuestoCirbeCentimos)}</td>
                <td>{importe68(l.diferenciaDispuestoCentimos)}</td>
                <td>{importe68(l.disponiblePoolCentimos)}</td>
                <td>{importe68(l.disponibleCirbeCentimos)}</td>
                <td>{importe68(l.diferenciaDisponibleCentimos)}</td>
                <td>{l.cuadra ? '🟢 Cuadra' : '🔴 No cuadra'}</td>
              </tr>
            ))}
          </Tabla>
        </>
      )}
    </Seccion>
  );
}
