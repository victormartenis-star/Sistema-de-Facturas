'use client';

import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import {
  ROLES_OBRA,
  TIPO_SEGURO_LABELS,
  tieneRol,
  type RiesgoMapaDto,
} from '@erp/shared';
import { riesgosApi as api } from '@/lib/api';
import { importe68 } from '@/lib/comercial';
import { pctBps } from '@/lib/importes';
import { CATEGORIA, puntuacion, situacionControl } from '@/lib/riesgos';
import { AvisoError } from '../fiscal/comunes';
import { Seccion } from '../personal/comunes';
import { Tabla } from '../riesgo-clientes/comunes';
import { Boton, clave72, dirige, escribe, type Props72 } from './comunes';

const donde = (r: RiesgoMapaDto) => r.obra ?? r.proceso ?? 'Empresa';

export function Mapa({ usuario, fecha, operar }: Props72) {
  const [elegido, elegir] = useState<string | null>(null);
  const mapa = useQuery({
    queryKey: clave72(usuario, 'mapa', fecha),
    queryFn: () => api.mapa(fecha),
    retry: false,
  });
  const riesgos = mapa.data?.riesgos;
  return (
    <Seccion
      titulo="Mapa de riesgos"
      acciones={
        escribe(usuario) && (
          <>
            {dirige(usuario) && (
              <Boton
                onClick={() =>
                  operar({ accion: 'plantilla', ruta: '/riesgos/plantilla' })
                }
              >
                Cargar los nueve del informe
              </Boton>
            )}
            <Boton
              principal
              onClick={() => operar({ accion: 'riesgo', ruta: '/riesgos' })}
            >
              Registrar riesgo
            </Boton>
          </>
        )
      }
    >
      <AvisoError error={mapa.error} />
      {riesgos?.length === 0 && <p>Sin riesgos registrados.</p>}
      <Tabla
        etiqueta="Mapa de riesgos"
        columnas={[
          'Código',
          'Riesgo',
          'Ámbito',
          'Categoría',
          'Dueño',
          'Inherente',
          'Residual',
          'Plan',
          'Acciones',
        ]}
      >
        {riesgos?.map((r) => (
          <tr key={r.id} className="border-t">
            <td className="p-2">{r.codigo}</td>
            <td>
              {r.titulo}
              {r.estado === 'cerrado' && ` · cerrado: ${r.motivoCierre ?? ''}`}
            </td>
            <td>{donde(r)}</td>
            <td>{CATEGORIA[r.categoria]}</td>
            <td>{r.responsable}</td>
            <td>{r.inherente ?? '—'}</td>
            <td>{puntuacion(r.residual, r.nivel)}</td>
            <td>
              {r.acciones.filter((a) => a.estado === 'pendiente').length}{' '}
              pendientes
            </td>
            <td>
              <Boton onClick={() => elegir((x) => (x === r.id ? null : r.id))}>
                {elegido === r.id ? 'Ocultar ficha' : 'Ver ficha'}
              </Boton>
            </td>
          </tr>
        ))}
      </Tabla>
      {elegido && (
        <Ficha
          key={elegido}
          id={elegido}
          usuario={usuario}
          fecha={fecha}
          operar={operar}
        />
      )}
    </Seccion>
  );
}

function Ficha({ id, usuario, fecha, operar }: Props72 & { id: string }) {
  const ficha = useQuery({
    queryKey: clave72(usuario, 'ficha', id, fecha),
    queryFn: () => api.ficha(id, fecha),
    retry: false,
  });
  const r = ficha.data;
  if (!r) return <AvisoError error={ficha.error} />;
  const sobre = `${r.codigo} · ${r.titulo}`;
  const ruta = `/riesgos/${r.id}`;
  const abierto = r.estado === 'abierto';
  const admin = escribe(usuario) && abierto;
  return (
    <section aria-label={`Ficha ${r.codigo}`} className="space-y-3 border p-4">
      <h3 className="font-semibold">{sobre}</h3>
      <p className="text-sm">{r.descripcion}</p>
      <p className="text-sm">
        Alertas asociadas: {r.alertas.join(', ') || 'ninguna'}. Pólizas en vigor
        que lo cubren:{' '}
        {r.polizas
          .map(
            (p) =>
              `${p.numero} (${TIPO_SEGURO_LABELS[p.tipo]}, ${importe68(p.sumaCentimos)})`,
          )
          .join(', ') || 'ninguna'}
        .
      </p>
      <div className="flex flex-wrap gap-2">
        {admin && (
          <>
            <Boton
              onClick={() =>
                operar({
                  accion: 'evaluar',
                  ruta: `${ruta}/evaluaciones`,
                  sobre,
                })
              }
            >
              Evaluar
            </Boton>
            <Boton
              onClick={() =>
                operar({ accion: 'accion', ruta: `${ruta}/acciones`, sobre })
              }
            >
              Añadir acción
            </Boton>
            <Boton
              onClick={() =>
                operar({
                  accion: 'control',
                  ruta: '/controles',
                  sobre,
                  fijo: { riesgoId: r.id },
                })
              }
            >
              Crear control
            </Boton>
            <Boton
              onClick={() =>
                operar({
                  accion: 'editarRiesgo',
                  ruta,
                  version: r.version,
                  sobre,
                  inicial: {
                    titulo: r.titulo,
                    descripcion: r.descripcion,
                    responsableId: r.responsableId,
                    alertas: r.alertas.join(', '),
                    seguros: r.seguros.join(','),
                  },
                })
              }
            >
              Editar
            </Boton>
          </>
        )}
        {abierto && tieneRol(usuario.role, ROLES_OBRA) && (
          <Boton
            onClick={() =>
              operar({
                accion: 'materializar',
                ruta: `${ruta}/materializaciones`,
                sobre,
              })
            }
          >
            Ha ocurrido
          </Boton>
        )}
        {abierto && dirige(usuario) && (
          <Boton
            onClick={() =>
              operar({
                accion: 'cerrarRiesgo',
                ruta: `${ruta}/cerrar`,
                version: r.version,
                sobre,
              })
            }
          >
            Cerrar riesgo
          </Boton>
        )}
      </div>
      <Tabla
        etiqueta="Controles del riesgo"
        columnas={['Control', 'Responsable', 'Mitigación', 'Situación']}
      >
        {r.controles.map((c) => (
          <tr key={c.id} className="border-t">
            <td className="p-2">
              {c.codigo} · {c.nombre}
            </td>
            <td>{c.responsable}</td>
            <td>{pctBps(c.mitigacionPb)}</td>
            <td>{situacionControl(c)}</td>
          </tr>
        ))}
      </Tabla>
      <Tabla
        etiqueta="Plan de acción"
        columnas={[
          'Acción',
          'Responsable',
          'Fecha límite',
          'Estado',
          'Acciones',
        ]}
      >
        {r.acciones.map((a) => (
          <tr key={a.id} className="border-t">
            <td className="p-2">{a.descripcion}</td>
            <td>{a.responsable}</td>
            <td>{a.fechaLimite}</td>
            <td>
              {a.estado === 'pendiente'
                ? a.fechaLimite < fecha
                  ? '🟠 Pendiente, fuera de plazo'
                  : 'Pendiente'
                : `${a.estado === 'hecha' ? 'Hecha' : 'Cancelada'}: ${a.resultado ?? ''}`}
            </td>
            <td>
              {admin && a.estado === 'pendiente' && (
                <Boton
                  onClick={() =>
                    operar({
                      accion: 'cerrarAccion',
                      ruta: `/riesgos/acciones/${a.id}/cerrar`,
                      version: a.version,
                      sobre: `${a.descripcion} · ${a.responsable}`,
                    })
                  }
                >
                  Terminar
                </Boton>
              )}
            </td>
          </tr>
        ))}
      </Tabla>
      <Tabla
        etiqueta="Evaluaciones"
        columnas={[
          'Fecha',
          'Probabilidad',
          'Impacto',
          'Inherente',
          'Residual',
          'Justificación',
        ]}
      >
        {r.evaluaciones.map((e) => (
          <tr key={e.id} className="border-t">
            <td className="p-2">{e.fecha}</td>
            <td>{e.probabilidad}</td>
            <td>{e.impacto}</td>
            <td>{e.inherente}</td>
            <td>{puntuacion(e.residual, e.nivel)}</td>
            <td>{e.justificacion}</td>
          </tr>
        ))}
      </Tabla>
      <Tabla
        etiqueta="Materializaciones"
        columnas={['Fecha', 'Alerta', 'Impacto', 'Qué pasó']}
      >
        {r.materializaciones.map((m) => (
          <tr key={m.id} className="border-t">
            <td className="p-2">{m.fecha}</td>
            <td>{m.alerta ?? '—'}</td>
            <td>{importe68(m.impactoCentimos)}</td>
            <td>{m.descripcion}</td>
          </tr>
        ))}
      </Tabla>
    </section>
  );
}
