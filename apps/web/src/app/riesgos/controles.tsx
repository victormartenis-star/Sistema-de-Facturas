'use client';

import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { riesgosApi as api } from '@/lib/api';
import { pctBps } from '@/lib/importes';
import { FRECUENCIA, SITUACION, situacionControl } from '@/lib/riesgos';
import { AvisoError } from '../fiscal/comunes';
import { Seccion } from '../personal/comunes';
import { Tabla } from '../riesgo-clientes/comunes';
import { Boton, clave72, dirige, escribe, type Props72 } from './comunes';

const MODO = {
  bloquear: 'Bloquea',
  justificar: 'Pide justificación',
  auditar: 'Solo deja rastro',
} as const;

export function Controles({ usuario, fecha, operar }: Props72) {
  const [elegido, elegir] = useState<string | null>(null);
  const controles = useQuery({
    queryKey: clave72(usuario, 'controles', fecha),
    queryFn: () => api.controles(fecha),
    retry: false,
  });
  const pruebas = useQuery({
    queryKey: clave72(usuario, 'pruebas', elegido, fecha),
    queryFn: () => api.pruebas(elegido!, fecha),
    enabled: !!elegido,
    retry: false,
  });
  const d = controles.data;
  return (
    <Seccion titulo="Controles clave">
      <AvisoError error={controles.error} />
      <p className="text-sm">
        Un control solo baja el riesgo si otra persona lo ha probado, es eficaz
        y sigue en plazo. Se crean desde la ficha de su riesgo.
      </p>
      {d?.controles.length === 0 && <p>Sin controles registrados.</p>}
      <Tabla
        etiqueta="Controles clave"
        columnas={[
          'Código',
          'Control',
          'Responsable',
          'Frecuencia',
          'Mitigación',
          'Situación',
          'Probar antes de',
          'Acciones',
        ]}
      >
        {d?.controles.map((c) => {
          const sobre = `${c.codigo} · ${c.nombre}`;
          return (
            <tr key={c.id} className="border-t">
              <td className="p-2">{c.codigo}</td>
              <td>{c.nombre}</td>
              <td>{c.responsable}</td>
              <td>{FRECUENCIA[c.frecuencia]}</td>
              <td>{pctBps(c.mitigacionPb)}</td>
              <td>{situacionControl(c)}</td>
              <td>{c.situacion ? c.limitePrueba : '—'}</td>
              <td className="space-x-1">
                <Boton
                  onClick={() => elegir((x) => (x === c.id ? null : c.id))}
                >
                  {elegido === c.id ? 'Ocultar pruebas' : 'Ver pruebas'}
                </Boton>
                {escribe(usuario) && c.estado === 'activo' && (
                  <>
                    {c.responsableId === usuario.id ? (
                      <span>Lo prueba otra persona</span>
                    ) : (
                      <Boton
                        onClick={() =>
                          operar({
                            accion: 'probar',
                            ruta: `/controles/${c.id}/pruebas`,
                            sobre,
                          })
                        }
                      >
                        Probar
                      </Boton>
                    )}
                    <Boton
                      onClick={() =>
                        operar({
                          accion: 'editarControl',
                          ruta: `/controles/${c.id}`,
                          version: c.version,
                          sobre,
                          inicial: {
                            nombre: c.nombre,
                            descripcion: c.descripcion,
                            responsableId: c.responsableId,
                          },
                        })
                      }
                    >
                      Editar
                    </Boton>
                    {dirige(usuario) && (
                      <Boton
                        onClick={() =>
                          operar({
                            accion: 'bajaControl',
                            ruta: `/controles/${c.id}/baja`,
                            version: c.version,
                            sobre,
                          })
                        }
                      >
                        Dar de baja
                      </Boton>
                    )}
                  </>
                )}
              </td>
            </tr>
          );
        })}
      </Tabla>
      <AvisoError error={elegido ? pruebas.error : null} />
      {elegido && pruebas.data && (
        <Tabla
          etiqueta={`Pruebas de ${pruebas.data.codigo}`}
          columnas={['Fecha', 'Resultado', 'Evidencia']}
        >
          {pruebas.data.pruebas.map((p) => (
            <tr key={p.id} className="border-t">
              <td className="p-2">{p.fecha}</td>
              <td>{SITUACION[p.resultado]}</td>
              <td>{p.evidencia}</td>
            </tr>
          ))}
        </Tabla>
      )}
      <details className="text-sm">
        <summary>Segregación de funciones</summary>
        <Tabla
          etiqueta="Segregación de funciones"
          columnas={['Conflicto', 'Qué hace el ERP']}
        >
          {d?.segregacion.map((s) => (
            <tr key={s.conflicto} className="border-t">
              <td className="p-2">{s.descripcion}</td>
              <td>{MODO[s.modo]}</td>
            </tr>
          ))}
        </Tabla>
      </details>
    </Seccion>
  );
}
