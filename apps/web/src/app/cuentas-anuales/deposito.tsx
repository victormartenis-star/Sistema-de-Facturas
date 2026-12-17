'use client';

import { useQuery } from '@tanstack/react-query';
import { btnGhostCls, TableSkeleton } from '@/components/ui';
import { cuentasAnualesApi } from '@/lib/api';
import { descargar } from '@/lib/descarga';
import { AvisoError, celda } from '../fiscal/comunes';
import { Tabla } from '../liquidez/paneles';
import type { Props64 } from './comunes';

export function Deposito({ ejercicio, usuario }: Props64) {
  const q = useQuery({
    queryKey: ['fase64', 'deposito', usuario.id, ejercicio],
    queryFn: () => cuentasAnualesApi.deposito(ejercicio),
    retry: false,
  });
  return (
    <>
      <p className="text-sm text-slate-600">
        Contenido de las cuentas aprobadas, ordenado para preparar el depósito.
        No es el fichero oficial del Registro Mercantil.
      </p>
      <AvisoError error={q.error} />
      {q.isLoading && <TableSkeleton rows={4} />}
      {q.data && (
        <>
          <Tabla
            nombre={`Ficheros de ${ejercicio}`}
            columnas={['Fichero', 'SHA-256', 'Acciones']}
          >
            {q.data.archivos.map((a) => (
              <tr key={a.nombre}>
                <th scope="row" className={`${celda} text-left font-medium`}>
                  {a.nombre}
                </th>
                <td className={`${celda} text-xs break-all`}>{a.sha256}</td>
                <td className={celda}>
                  <button
                    type="button"
                    className={btnGhostCls}
                    aria-label={`Descargar ${a.nombre}`}
                    // Sin marca BOM: los bytes son los de la huella.
                    onClick={() =>
                      descargar(
                        `${ejercicio}-${a.nombre}`,
                        new Blob([a.contenido], {
                          type: 'text/plain;charset=utf-8',
                        }),
                      )
                    }
                  >
                    Descargar
                  </button>
                </td>
              </tr>
            ))}
          </Tabla>
          <p className="text-xs break-all text-slate-600">
            Huella del conjunto: {q.data.huella}
          </p>
        </>
      )}
    </>
  );
}
